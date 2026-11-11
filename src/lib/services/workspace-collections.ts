import { appInstallService } from '$lib/services/app-install';
import { logWarning } from '$lib/services/logging';
import { playerController } from '$lib/services/player-controller';
import { imageSession } from './image-session';
import {
  buildLibraryContextActions,
  buildFavoritesContextActions,
  buildQueueContextActions,
  buildUpNextContextActions,
  buildSelectedWorkspaceTracks,
  getEquivalentFavoriteIds,
  getEquivalentLibraryIds,
  favoritesHaveAllTracks,
  libraryHasAllTracks,
  resolveTrackLibraryNavigationAction
} from '$lib/services/workspace-actions';
import type { TrackLibraryNavigationTarget } from '$lib/services/library-navigation';
import { favoritesStore, libraryStore, queueStore } from '$lib/stores/queue';
import { get } from 'svelte/store';
import { getFlaggedProfileStore } from '$lib/services/libzci/flagged-binding';
import { favoriteFlaggedMedia, appendFlaggedSources, moveFlaggedOccurrence, rateFlaggedMedia, removeFlaggedOccurrence } from '$lib/services/libzci/flagged-queue';
import { removeFlaggedMedia } from '$lib/services/libzci/flagged-catalog-remove';
import { addFlaggedFiles } from '$lib/services/libzci/flagged-catalog-add';
import { CORE_DRIVEN_TRACK_ID_PREFIX, parseCoreDrivenTrackId } from '$lib/services/libzci/queue-track-adapter';
import { parseCoreOccurrenceIds } from '$lib/services/libzci/queue-panel-feed';
import { LIBRARY_DRIVEN_TRACK_ID_PREFIX, parseCoreMediaIds } from '$lib/services/libzci/library-panel-feed';
import { catalogAppendSources, mediaIdsForOccurrences } from '$lib/services/libzci/catalog-source';
import type { CatalogSnapshotRow } from '$lib/services/libzci/catalog-snapshot';
import { tryCoreFavoritesContextAction } from '$lib/services/libzci/favorites-panel-actions';
import { upNext } from '$lib/stores/up-next';
import { trackSettings } from '$lib/stores/track-settings';
import { normalizeTrackRating, parseTrackRatingAction } from '$lib/services/track-ratings';
import type {
  MenuActionItem,
  TrackItem,
  WorkspaceCollection
} from '$lib/types';
import {
  buildTrackItems,
  buildSeparatedSubsongItems,
  cloneTrackItems,
  getTrackIdentity
} from '$lib/utils/files';

interface WorkspaceCollectionState {
  queueItems: TrackItem[];
  libraryItems: TrackItem[];
  favoriteItems: TrackItem[];
  queueSelectionIds: string[];
  librarySelectionIds: string[];
  favoriteSelectionIds: string[];
  playingTrack: TrackItem | null;
}

interface WorkspaceCollectionHandlers {
  focusCollection: (collection: WorkspaceCollection) => void;
  selectTrack: (collection: WorkspaceCollection, id: string) => void;
  showTrackDetails: () => void;
  showTrackLyrics: () => void;
  showLibraryGroup: (target: TrackLibraryNavigationTarget) => void;
  playQueue: () => void;
}

interface CreateWorkspaceCollectionsControllerOptions {
  getState: () => WorkspaceCollectionState;
  handlers: WorkspaceCollectionHandlers;
}

export function createWorkspaceCollectionsController({
  getState,
  handlers
}: CreateWorkspaceCollectionsControllerOptions) {
  function cleanupRemovedItems(items: TrackItem[]): void {
    for (const item of items) {
      if (item.objectUrl) {
        URL.revokeObjectURL(item.objectUrl);
      }
    }
  }

  async function copyTrackFilenames(tracks: TrackItem[]): Promise<void> {
    const filenames = tracks.map((track) => track.name).filter(Boolean);
    if (filenames.length === 0) {
      return;
    }

    try {
      await navigator.clipboard.writeText(filenames.join('\n'));
    } catch (error) {
      logWarning('files', 'Failed to copy filenames to clipboard', { error });
    }
  }

  function addFiles(files: FileList | File[], target: WorkspaceCollection): TrackItem[] {
    const nextItems = buildTrackItems(files);
    if (target === 'queue') {
      const images = nextItems.filter((item) => item.kind === 'image');
      if (images.length > 0) void imageSession.open(images[0], images);
    }

    if (nextItems.length === 0) {
      return [];
    }

    appInstallService.markEngaged();
    return (target === 'library' ? libraryStore : queueStore).add(nextItems);
  }

  /**
   * Wait for the live catalog snapshot to contain every added media id
   * (bounded — the worker publishes the new page right after the add
   * outcome, but a slow snapshot round-trip must not stall the action).
   * Resolves the ready rows, or `null` on timeout/binding loss so callers
   * can still finish (added files stay in the library either way).
   */
  function waitForCatalogMedia(mediaIds: number[], timeoutMs: number): Promise<CatalogSnapshotRow[] | null> {
    return new Promise((resolve) => {
      const ready = (rows: CatalogSnapshotRow[] | null): CatalogSnapshotRow[] | null => {
        if (!rows) return null;
        const byMedia = new Set(rows.map((row) => row.mediaId));
        return mediaIds.every((media) => byMedia.has(media)) ? rows : null;
      };
      const store = getFlaggedProfileStore();
      if (!store) {
        resolve(null);
        return;
      }
      const initial = ready(get(store.observation).catalog?.rows ?? null);
      if (initial) {
        resolve(initial);
        return;
      }
      let unsubscribe: () => void = () => undefined;
      const timer = setTimeout(() => {
        unsubscribe();
        const latest = getFlaggedProfileStore();
        resolve(ready(latest ? get(latest.observation).catalog?.rows ?? null : null));
      }, timeoutMs);
      unsubscribe = store.observation.subscribe((observation) => {
        const rows = ready(observation.catalog?.rows ?? null);
        if (!rows) return;
        clearTimeout(timer);
        unsubscribe();
        resolve(rows);
      });
    });
  }

  /**
   * Route picker/drag-drop file adds through the core catalog while the flag
   * is live (mirroring the inspector Add flow): the worker probes and adds
   * every file, then the library target selects the first added entry (or
   * focuses when something is already selected) while the queue target
   * appends the new entries as occurrences first and selects the first
   * appended one. Picked files become library members either way (manual-add
   * semantics, like the inspector flow). Queue-target images still open the
   * viewer instead (images never queue); folder drops keep the legacy
   * managed-folder path until the roots cutover. Failures warn and stay
   * handled: posts are fire-and-forget from UI dispatch, and the shared
   * observation reconciles the panels on success.
   */
  async function routeCoreAddFiles(fileArray: File[], target: WorkspaceCollection): Promise<void> {
    appInstallService.markEngaged();
    const items = buildTrackItems(fileArray);
    const audioItems = items.filter((item) => item.kind !== 'image');
    if (target === 'queue') {
      const images = items.filter((item) => item.kind === 'image');
      if (images.length > 0) void imageSession.open(images[0]!, images);
    }
    const addable = audioItems
      .map((item) => item.file)
      .filter((file): file is File => file instanceof File);
    if (addable.length === 0) {
      handlers.focusCollection(target);
      return;
    }
    const outcome = await addFlaggedFiles(addable, []);
    if (target === 'library') {
      if (outcome.media.length > 0 && getState().librarySelectionIds.length === 0) {
        handlers.selectTrack('library', `${LIBRARY_DRIVEN_TRACK_ID_PREFIX}${outcome.media[0]}`);
      } else {
        handlers.focusCollection('library');
      }
      return;
    }
    const rows = await waitForCatalogMedia(outcome.media, 5000);
    const sources = catalogAppendSources(rows, outcome.media);
    if (!sources) {
      handlers.focusCollection('queue');
      return;
    }
    const outcomes = await appendFlaggedSources(sources);
    const appended = outcomes.flatMap((entry) => entry.appended);
    if (appended.length > 0 && getState().queueSelectionIds.length === 0) {
      handlers.selectTrack('queue', `${CORE_DRIVEN_TRACK_ID_PREFIX}${appended[0]}`);
    } else {
      handlers.focusCollection('queue');
    }
  }

  function handleAddFiles(files: FileList | File[], target: WorkspaceCollection): void {
    const fileArray = Array.isArray(files) ? [...files] : Array.from(files);
    if (
      fileArray.length > 0 &&
      fileArray.every((file) => file instanceof File) &&
      getFlaggedProfileStore()
    ) {
      void routeCoreAddFiles(fileArray, target).catch((error: unknown) =>
        reportCoreFailure('add-files', error)
      );
      return;
    }
    const nextItems = addFiles(files, target);
    const state = getState();
    const selectedIds =
      target === 'library'
        ? state.librarySelectionIds
        : state.queueSelectionIds;

    if (nextItems.length > 0 && selectedIds.length === 0) {
      handlers.selectTrack(target, nextItems[0].id);
    } else {
      handlers.focusCollection(target);
    }
  }

  function reportCoreFailure(actionId: string, error: unknown): void {
    logWarning('library', `Core ${actionId} failed`, { error: String(error) });
  }

  function removeTrackItems(ids: string[]): void {
    if (ids.length === 0) {
      return;
    }

    // Flag-gated core queue rows remove through core (Oda, keyboard Delete).
    // Core owns removal-unload, so the legacy path below is skipped.
    const occurrences = parseCoreOccurrenceIds(ids);
    if (occurrences) {
      const store = getFlaggedProfileStore();
      if (store) {
        void (async () => {
          for (const occurrence of occurrences) {
            await removeFlaggedOccurrence(occurrence);
          }
        })().catch((error: unknown) => reportCoreFailure('remove', error));
        return;
      }
    }

    const removedSet = new Set(ids);
    const removedItems = queueStore.remove(ids);

    if (getState().playingTrack && removedSet.has(getState().playingTrack!.id)) {
      playerController.unload();
    }

    cleanupRemovedItems(removedItems);
  }

  function removeLibraryItems(ids: string[]): void {
    // Flag-gated core catalog rows remove through core (keyboard Delete).
    const mediaIds = parseCoreMediaIds(ids);
    if (mediaIds && getFlaggedProfileStore()) {
      void removeFlaggedMedia(mediaIds).catch((error: unknown) => reportCoreFailure('remove', error));
      return;
    }
    if (ids.length > 0) {
      cleanupRemovedItems(libraryStore.remove(ids));
    }
  }

  function moveQueueTrack(id: string, direction: -1 | 1): boolean {
    // Flag-gated core rows reorder through core (Oda flyout); the target
    // index resolves against the live core order.
    const occurrence = parseCoreDrivenTrackId(id);
    if (occurrence !== null) {
      const store = getFlaggedProfileStore();
      const order = store ? get(store.observation).queue?.rows.map((row) => row.occurrenceId) ?? null : null;
      if (order) {
        const index = order.indexOf(occurrence);
        const target = index + direction;
        if (index >= 0 && target >= 0 && target < order.length) {
          void moveFlaggedOccurrence(occurrence, target).catch((error: unknown) => reportCoreFailure('move', error));
          return true;
        }
        return false;
      }
    }
    return queueStore.moveBy(id, direction);
  }

  function getQueueContextActions(ids: string[], sendToChat = false): MenuActionItem[] {
    const { queueItems, libraryItems } = getState();
    return buildQueueContextActions(
      queueItems,
      libraryItems,
      ids,
      getState().favoriteItems,
      trackSettings.getSnapshot().enableRatings,
      sendToChat
    );
  }

  function getLibraryContextActions(ids: string[], sendToChat = false): MenuActionItem[] {
    const { libraryItems, favoriteItems } = getState();
    return buildLibraryContextActions(
      libraryItems,
      favoriteItems,
      ids,
      trackSettings.getSnapshot().enableRatings,
      sendToChat
    );
  }

  function getFavoriteContextActions(ids: string[], sendToChat = false): MenuActionItem[] {
    const { favoriteItems, libraryItems } = getState();
    return buildFavoritesContextActions(
      favoriteItems,
      libraryItems,
      ids,
      trackSettings.getSnapshot().enableRatings,
      sendToChat
    );
  }

  function getUpNextContextActions(ids: string[], sendToChat = false): MenuActionItem[] {
    const { queueItems, libraryItems, favoriteItems } = getState();
    return buildUpNextContextActions(
      queueItems,
      libraryItems,
      ids,
      favoriteItems,
      trackSettings.getSnapshot().enableRatings,
      sendToChat
    );
  }

  function queueTracksFromQueue(tracks: TrackItem[], position: 'front' | 'end'): void {
    if (tracks.length === 0) return;
    upNext.add(tracks, position);
  }

  function queueTracksFromCollection(tracks: TrackItem[], position: 'front' | 'end'): void {
    tracks = tracks.filter((item) => item.kind !== 'image');
    if (tracks.length === 0) return;

    const addedItems = queueStore.add(cloneTrackItems(tracks));
    const queuedItems = tracks
      .map((track, index) => addedItems[index] ?? queueStore.findEquivalent(track))
      .filter((item): item is TrackItem => item !== null);

    upNext.add(queuedItems, position);
  }

  /**
   * Route core-occurrence tracks through the live catalog, returning the
   * remainder for the legacy path. Flag-gated core occurrences (now-playing
   * bar, mixed panel selections) favorite per the live catalog state —
   * all-favorited clears, otherwise favorites — mirroring the queue panel
   * dispatcher. Without a live binding, or when nothing maps, everything
   * stays on the legacy path.
   */
  function routeCoreFavoriteTracks(tracks: TrackItem[]): TrackItem[] {
    const occurrences: number[] = [];
    const legacy: TrackItem[] = [];
    for (const track of tracks) {
      const occurrence = parseCoreDrivenTrackId(track.id);
      if (occurrence === null) legacy.push(track);
      else occurrences.push(occurrence);
    }
    if (occurrences.length === 0) return tracks;
    const store = getFlaggedProfileStore();
    const observation = store ? get(store.observation) : null;
    const queueRows = observation?.queue?.rows ?? null;
    const catalogRows = observation?.catalog?.rows ?? null;
    const mediaIds = mediaIdsForOccurrences(queueRows, catalogRows, occurrences);
    if (!mediaIds) return tracks;
    const favoriteByMedia = new Map((catalogRows ?? []).map((row) => [row.mediaId, row.favorite]));
    const target = mediaIds.every((media) => favoriteByMedia.get(media) === true) ? false : true;
    void (async () => {
      for (const media of mediaIds) {
        await favoriteFlaggedMedia(media, target);
      }
    })().catch((error: unknown) => reportCoreFailure('toggle-favorite', error));
    return legacy;
  }

  /**
   * Route core-occurrence tracks through the live catalog, returning the
   * remainder for the legacy path (same agreement as the favorite route
   * above, without polarity: the parsed rating applies per media).
   */
  function routeCoreRateTracks(tracks: TrackItem[], rating: number | undefined): TrackItem[] {
    const occurrences: number[] = [];
    const legacy: TrackItem[] = [];
    for (const track of tracks) {
      const occurrence = parseCoreDrivenTrackId(track.id);
      if (occurrence === null) legacy.push(track);
      else occurrences.push(occurrence);
    }
    if (occurrences.length === 0) return tracks;
    const store = getFlaggedProfileStore();
    const observation = store ? get(store.observation) : null;
    const mediaIds = mediaIdsForOccurrences(
      observation?.queue?.rows ?? null,
      observation?.catalog?.rows ?? null,
      occurrences
    );
    if (!mediaIds) return tracks;
    void (async () => {
      for (const media of mediaIds) {
        await rateFlaggedMedia(media, rating);
      }
    })().catch((error: unknown) => reportCoreFailure('rate', error));
    return legacy;
  }

  function rateTracks(tracks: TrackItem[], value: number | undefined): void {
    const rating = normalizeTrackRating(value);
    const remaining = routeCoreRateTracks(tracks, rating);
    if (remaining.length === 0) {
      return;
    }
    const identities = new Set(remaining.map((track) => getTrackIdentity(track)));

    for (const { items, store } of [
      { items: getState().queueItems, store: queueStore },
      { items: getState().libraryItems, store: libraryStore },
      { items: getState().favoriteItems, store: favoritesStore }
    ]) {
      for (const item of items) {
        if (identities.has(getTrackIdentity(item))) {
          store.updateRating(item.id, rating);
        }
      }
    }
  }

  function handleRatingAction(actionId: string, tracks: TrackItem[]): boolean {
    const action = parseTrackRatingAction(actionId);
    if (!action.matched || !trackSettings.getSnapshot().enableRatings) return false;
    rateTracks(tracks, action.rating);
    return true;
  }

  function handleLibraryNavigationAction(actionId: string, tracks: TrackItem[]): boolean {
    if (tracks.length !== 1) return false;

    const target = resolveTrackLibraryNavigationAction(
      actionId,
      tracks[0],
      getState().libraryItems
    );
    if (!target) return false;

    handlers.showLibraryGroup(target);
    return true;
  }

  function incrementLibraryPlayCount(libraryItemId: string): void {
    const item = getState().libraryItems.find((entry) => entry.id === libraryItemId);
    const currentPlayCount = item?.metadata?.playCount ?? 0;
    const nextPlayCount = Number.isFinite(currentPlayCount)
      ? Math.max(0, Math.floor(currentPlayCount)) + 1
      : 1;

    libraryStore.updateMetadata(libraryItemId, { playCount: nextPlayCount });
  }

  function recordLibraryLastPlayed(libraryItemId: string): void {
    libraryStore.updateMetadata(libraryItemId, { lastPlayed: Date.now() });
  }

  function resetLibraryPlayCounts(ids: string[]): void {
    for (const id of ids) {
      libraryStore.updateMetadata(id, { playCount: 0, lastPlayed: undefined });
    }
  }

  function addFavoriteTracks(tracks: TrackItem[]): TrackItem[] {
    return favoritesStore.add(cloneTrackItems(tracks));
  }

  function removeFavoriteTracks(tracks: TrackItem[]): void {
    const ids = getEquivalentFavoriteIds(getState().favoriteItems, tracks);
    cleanupRemovedItems(favoritesStore.remove(ids));
  }

  function toggleFavoriteTracks(tracks: TrackItem[]): void {
    const remaining = routeCoreFavoriteTracks(tracks);
    if (remaining.length === 0) {
      return;
    }
    if (favoritesHaveAllTracks(getState().favoriteItems, remaining)) {
      removeFavoriteTracks(remaining);
      return;
    }

    addFavoriteTracks(remaining);
  }

  function handleQueueContextAction(actionId: string, ids: string[]): void {
    if (actionId === 'randomize-queue') {
      queueStore.randomize();
      return;
    }

    const { queueItems, libraryItems, librarySelectionIds } = getState();
    const tracks = buildSelectedWorkspaceTracks(queueItems, ids);

    if (tracks.length === 0) {
      return;
    }

    if (handleRatingAction(actionId, tracks)) return;

    if (handleLibraryNavigationAction(actionId, tracks)) return;

    if (actionId === 'track-details') {
      handlers.showTrackDetails();
    } else if (actionId === 'track-lyrics') {
      handlers.showTrackLyrics();
    } else if (actionId === 'play-next') {
      queueTracksFromQueue(tracks, 'front');
    } else if (actionId === 'copy-filename') {
      void copyTrackFilenames(tracks);
    } else if (actionId === 'toggle-library') {
      if (libraryHasAllTracks(libraryItems, tracks)) {
        removeLibraryItems(getEquivalentLibraryIds(libraryItems, tracks));
        return;
      }

      const addedItems = libraryStore.add(cloneTrackItems(tracks));
      if (addedItems.length > 0 && librarySelectionIds.length === 0) {
        handlers.selectTrack('library', addedItems[0].id);
      }
    } else if (actionId === 'toggle-favorite') {
      toggleFavoriteTracks(tracks);
    } else if (actionId === 'separate-subsongs' && tracks.length === 1) {
      const track = tracks[0];
      const playingTrack = getState().playingTrack;
      const activeSubsong = playingTrack?.id === track.id ? playingTrack.subsong ?? 0 : 0;
      queueStore.replaceItem(track.id, buildSeparatedSubsongItems(track, activeSubsong));
    } else if (actionId === 'remove') {
      removeTrackItems(ids);
    }
  }

  function handleLibraryContextAction(actionId: string, ids: string[]): void {
    const selected = buildSelectedWorkspaceTracks(getState().libraryItems, ids);
    const queueAction = ['add-to-queue', 'replace-queue', 'shuffle-play', 'play-next'].includes(actionId);
    const tracks = queueAction ? selected.filter((item) => item.kind !== 'image') : selected;

    if (tracks.length === 0) {
      return;
    }

    if (handleRatingAction(actionId, tracks)) return;

    if (handleLibraryNavigationAction(actionId, tracks)) return;

    if (actionId === 'track-details') {
      handlers.showTrackDetails();
    } else if (actionId === 'track-lyrics') {
      handlers.showTrackLyrics();
    } else if (actionId === 'play-next') {
      queueTracksFromCollection(tracks, 'front');
    } else if (actionId === 'copy-filename') {
      void copyTrackFilenames(tracks);
    } else if (actionId === 'toggle-favorite') {
      toggleFavoriteTracks(tracks);
    } else if (actionId === 'add-to-queue') {
      const addedItems = queueStore.add(cloneTrackItems(tracks));
      if (addedItems.length > 0) {
        handlers.selectTrack('queue', addedItems[0].id);
      }
    } else if (actionId === 'replace-queue') {
      const { removedItems, addedItems } = queueStore.replaceAll(cloneTrackItems(tracks));
      cleanupRemovedItems(removedItems);
      playerController.unload();
      if (addedItems.length > 0) {
        handlers.selectTrack('queue', addedItems[0].id);
      }
    } else if (actionId === 'shuffle-play') {
      const { removedItems, addedItems } = queueStore.replaceAll(cloneTrackItems(tracks));
      cleanupRemovedItems(removedItems);
      playerController.unload();
      queueStore.setShuffleEnabled(true);
      if (addedItems.length > 0) {
        handlers.playQueue();
      }
    } else if (actionId === 'reset-play-count') {
      resetLibraryPlayCounts(ids);
    } else if (actionId === 'remove') {
      removeLibraryItems(ids);
    }
  }

  function handleFavoriteContextAction(actionId: string, ids: string[]): void {
    // Flag-gated core favorites rows act through core (keyboard Delete in the
    // favorites view); everything else keeps the legacy collections path below.
    if (actionId === 'remove-favorite' && tryCoreFavoritesContextAction(actionId, ids)) {
      return;
    }
    const selected = buildSelectedWorkspaceTracks(getState().favoriteItems, ids);
    const queueAction = ['add-to-queue', 'replace-queue', 'play-next'].includes(actionId);
    const tracks = queueAction ? selected.filter((item) => item.kind !== 'image') : selected;

    if (tracks.length === 0) {
      return;
    }

    if (handleRatingAction(actionId, tracks)) return;

    if (handleLibraryNavigationAction(actionId, tracks)) return;

    if (actionId === 'track-details') {
      handlers.showTrackDetails();
    } else if (actionId === 'track-lyrics') {
      handlers.showTrackLyrics();
    } else if (actionId === 'play-next') {
      queueTracksFromCollection(tracks, 'front');
    } else if (actionId === 'add-to-queue') {
      const addedItems = queueStore.add(cloneTrackItems(tracks));
      if (addedItems.length > 0) handlers.selectTrack('queue', addedItems[0].id);
    } else if (actionId === 'replace-queue') {
      const { removedItems, addedItems } = queueStore.replaceAll(cloneTrackItems(tracks));
      cleanupRemovedItems(removedItems);
      playerController.unload();
      if (addedItems.length > 0) handlers.selectTrack('queue', addedItems[0].id);
    } else if (actionId === 'remove-favorite') {
      cleanupRemovedItems(favoritesStore.remove(ids));
    }
  }

  function handleUpNextContextAction(actionId: string, ids: string[]): void {
    if (actionId === 'remove-from-up-next') {
      upNext.remove(ids);
      return;
    }

    handleQueueContextAction(actionId, ids);
  }

  return {
    cleanupRemovedItems,
    handleAddFiles,
    removeTrackItems,
    removeLibraryItems,
    moveQueueTrack,
    getQueueContextActions,
    getLibraryContextActions,
    getFavoriteContextActions,
    getUpNextContextActions,
    copyTrackFilenames,
    incrementLibraryPlayCount,
    recordLibraryLastPlayed,
    handleQueueContextAction,
    handleLibraryContextAction,
    handleFavoriteContextAction,
    handleUpNextContextAction,
    toggleFavoriteTracks,
    rateTracks
  };
}

interface SyncPlayingTrackMetadataDeps {
  isMultiplayerClient: boolean;
  libraryItems: TrackItem[];
  favoriteItems: TrackItem[];
  notifyCurrentTrackChanged(track: TrackItem | null): void;
}

/**
 * Applies a newly current track's metadata to the queue and library/favorites
 * collections (identity-matched), mirroring the playing track in the
 * collections. Client-mode (remote playback) updates are skipped.
 */
export function syncPlayingTrackMetadata(track: TrackItem | null, deps: SyncPlayingTrackMetadataDeps): void {
  if (deps.isMultiplayerClient) return;
  deps.notifyCurrentTrackChanged(track);

  if (!track?.metadata) {
    return;
  }

  queueStore.updateMetadata(track.id, track.metadata);

  const playingIdentity = getTrackIdentity(track);

  for (const item of deps.libraryItems) {
    if (getTrackIdentity(item) === playingIdentity) {
      libraryStore.updateMetadata(item.id, track.metadata);
    }
  }

  for (const item of deps.favoriteItems) {
    if (getTrackIdentity(item) === playingIdentity) {
      favoritesStore.updateMetadata(item.id, track.metadata);
    }
  }
}
