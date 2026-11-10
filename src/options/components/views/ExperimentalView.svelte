<script lang="ts">
  import { t } from 'svelte-i18n';
  import {
    flaggedBindingRole,
    flaggedProfileObservation,
    queryFlaggedCatalog,
    queryFlaggedRoots
  } from '$lib/services/libzci/flagged-observation';
  import { flaggedRestore, refreshFlaggedRestore } from '$lib/services/libzci/flagged-restore';
  import { ingestAndPlanRestore } from '$lib/services/libzci/ingest-sources';
  import { shareIngestedBatch } from '$lib/services/ingest-share';
  import { addFlaggedRoot, beginFlaggedScan, cancelFlaggedScan, removeFlaggedRoot } from '$lib/services/libzci/flagged-scan';
  import {
    clearFlaggedQueue,
    clearFlaggedQueueAll,
    favoriteFlaggedMedia,
    moveFlaggedOccurrence,
    nextFlaggedTrack,
    playFlaggedOccurrence,
    previousFlaggedTrack,
    queueFlaggedNext,
    rateFlaggedMedia,
    removeFlaggedOccurrence,
    reportFlaggedPosition,
    shuffleFlaggedQueue
  } from '$lib/services/libzci/flagged-queue';
  import {
    cycleFlaggedRepeat,
    setFlaggedPlayCountThreshold,
    setFlaggedReplayGain,
    setFlaggedVolume,
    toggleFlaggedMute,
    toggleFlaggedRestart,
    toggleFlaggedShuffle
  } from '$lib/services/libzci/flagged-settings';
  import { removeFlaggedMedia } from '$lib/services/libzci/flagged-catalog-remove';
  import { addFlaggedFiles } from '$lib/services/libzci/flagged-catalog-add';
  import { FILE_INPUT_ACCEPT } from '$lib/services/import-controller';
  import { filesystem } from '$platform';
  import { toSvelteRating } from '$lib/services/libzci/catalog-snapshot';
  import {
    addFlaggedBookmark,
    queryFlaggedArtwork,
    queryFlaggedBookmarks,
    queryFlaggedImageSequence,
    queryFlaggedLyrics,
    queryFlaggedRendition,
    removeFlaggedBookmark
  } from '$lib/services/libzci/flagged-details';
  import { queryFlaggedGroups } from '$lib/services/libzci/flagged-browse';
  import type { CoreCatalogGroupBy } from '$lib/services/libzci/catalog-groups';
  import type { CoreCatalogCollection, CoreCatalogSort } from '$lib/services/libzci/catalog-query';

  type RootsState =
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'ready'; rows: { id: number; displayPath: string }[] }
    | { status: 'error'; message: string };

  let roots: RootsState = { status: 'idle' };
  type FolderState =
    | { status: 'idle' }
    | { status: 'working' }
    | { status: 'done'; rootId: number | null }
    | { status: 'error'; message: string };
  let folder: FolderState = { status: 'idle' };
  let scanToken: string | null = null;
  let scanWorking = false;
  let scanError: string | null = null;
  let removingId: number | null = null;
  let prevScanState = 'idle';
  let queueWorking = false;
  let queueError: string | null = null;
  let checkpointPosition = '1';

  type IngestState =
    | { status: 'idle' }
    | { status: 'working' }
    | { status: 'done'; added: number }
    | { status: 'error'; message: string };

  let ingest: IngestState = { status: 'idle' };

  type CatalogState =
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'ready'; rows: { id: number; title: string; artist: string; favorite: boolean; rating: number | undefined; mediaKind: string; playCount: number }[]; total: number }
    | { status: 'error'; message: string };

  let catalog: CatalogState = { status: 'idle' };
  let libSearch = '';
  let libCollection: CoreCatalogCollection = 'library';
  let libSort: CoreCatalogSort = 'title';
  let libDescending = false;
  let libOffset = 0;
  const LIB_PAGE = 5;

  async function handleIngestFiles(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement | null;
    const files = [...(input?.files ?? [])];
    if (input) input.value = '';
    if (files.length === 0 || ingest.status === 'working') return;
    ingest = { status: 'working' };
    try {
      const { outcome, request } = await ingestAndPlanRestore(files);
      ingest = { status: 'done', added: outcome.appended.length };
      // Other realms (main transport) resolve through their own registries:
      // share the batch so explicit core navigation can materialize there.
      shareIngestedBatch(request, files);
    } catch (error) {
      ingest = { status: 'error', message: error instanceof Error ? error.message : String(error) };
    }
  }

  type AddLibraryState =
    | { status: 'idle' }
    | { status: 'working' }
    | { status: 'done'; added: number; total: number }
    | { status: 'error'; message: string };

  let addLibrary: AddLibraryState = { status: 'idle' };
  let verifyUnknown = true;

  async function handleAddLibraryFiles(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement | null;
    const files = [...(input?.files ?? [])];
    if (input) input.value = '';
    if (files.length === 0 || addLibrary.status === 'working') return;
    addLibrary = { status: 'working' };
    try {
      const outcome = await addFlaggedFiles(files, [], verifyUnknown);
      addLibrary = { status: 'done', added: outcome.media.length, total: files.length };
      catalog = { status: 'idle' };
      roots = { status: 'idle' };
    } catch (error) {
      addLibrary = { status: 'error', message: error instanceof Error ? error.message : String(error) };
    }
  }

  async function handleAddFolder(): Promise<void> {
    if (folder.status === 'working') return;
    if (!filesystem.supportsFolderPicker()) {
      folder = { status: 'error', message: 'Folder picker needs File System Access' };
      return;
    }
    folder = { status: 'working' };
    scanError = null;
    try {
      const picked = await filesystem.pickFolder();
      if (!picked) {
        folder = { status: 'idle' };
        return;
      }
      const outcome = await addFlaggedRoot((picked as { handle: unknown }).handle, { libraryMode: 'manual', verifyAddedFiles: false });
      folder = { status: 'done', rootId: outcome.root };
      roots = { status: 'idle' };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        folder = { status: 'idle' };
        return;
      }
      folder = { status: 'error', message: error instanceof Error ? error.message : String(error) };
    }
  }
  async function handleBeginScan(rootId: number): Promise<void> {
    if (scanWorking) return;
    scanWorking = true;
    scanError = null;
    try {
      const plan = await beginFlaggedScan(rootId);
      scanToken = plan.token;
    } catch (error) {
      scanError = error instanceof Error ? error.message : String(error);
    } finally {
      scanWorking = false;
    }
  }
  async function handleCancelScan(): Promise<void> {
    if (!scanToken || scanWorking) return;
    scanWorking = true;
    scanError = null;
    try {
      await cancelFlaggedScan(scanToken);
      scanToken = null;
    } catch (error) {
      scanError = error instanceof Error ? error.message : String(error);
    } finally {
      scanWorking = false;
    }
  }
  async function handleRemoveRoot(rootId: number): Promise<void> {
    if (removingId !== null) return;
    removingId = rootId;
    scanError = null;
    try {
      await removeFlaggedRoot(rootId);
      roots = { status: 'idle' };
    } catch (error) {
      scanError = error instanceof Error ? error.message : String(error);
    } finally {
      removingId = null;
    }
  }
  async function runQueueAction(action: () => Promise<unknown>): Promise<void> {
    if (queueWorking) return;
    queueWorking = true;
    queueError = null;
    try {
      await action();
    } catch (error) {
      queueError = error instanceof Error ? error.message : String(error);
    } finally {
      queueWorking = false;
    }
  }
  function handlePlay(occurrence: number): Promise<void> {
    return runQueueAction(() => playFlaggedOccurrence(occurrence));
  }
  function handleNext(): Promise<void> {
    return runQueueAction(() => nextFlaggedTrack());
  }
  function handlePrevious(): Promise<void> {
    const position = observation.queue?.positionSeconds ?? 0;
    return runQueueAction(() => previousFlaggedTrack(position));
  }
  function handleRemoveOccurrence(occurrence: number): Promise<void> {
    return runQueueAction(() => removeFlaggedOccurrence(occurrence));
  }
  function handleMoveOccurrence(occurrence: number, delta: -1 | 1): Promise<void> {
    const rows = observation.queue?.rows ?? [];
    const index = rows.findIndex((row) => row.occurrenceId === occurrence);
    if (index < 0) return Promise.resolve();
    const target = Math.min(rows.length - 1, Math.max(0, index + delta));
    if (target === index) return Promise.resolve();
    return runQueueAction(() => moveFlaggedOccurrence(occurrence, target));
  }
  function handleShuffle(): Promise<void> {
    const order = observation.queue?.rows.map((row) => row.occurrenceId) ?? [];
    return runQueueAction(() => shuffleFlaggedQueue(order));
  }
  function handleQueueNext(occurrence: number): Promise<void> {
    return runQueueAction(() => queueFlaggedNext(occurrence));
  }
  function handleClearQueued(): Promise<void> {
    return runQueueAction(() => clearFlaggedQueue());
  }
  function handleCheckpoint(): Promise<void> {
    const position = Number(checkpointPosition);
    if (!Number.isFinite(position) || position < 0) return Promise.resolve();
    return runQueueAction(() =>
      reportFlaggedPosition(position, null).then(() => {
        refreshFlaggedRestore();
      })
    );
  }
  function handleClearAll(): Promise<void> {
    const order = observation.queue?.rows.map((row) => row.occurrenceId) ?? [];
    return runQueueAction(() => clearFlaggedQueueAll(order));
  }
  let settingsVolume = '0.8';
  function handleSetVolume(): Promise<void> {
    const volume = Number(settingsVolume);
    if (!Number.isFinite(volume)) return Promise.resolve();
    return runQueueAction(() => setFlaggedVolume(volume));
  }
  function handleToggleMute(): Promise<void> {
    return runQueueAction(() => toggleFlaggedMute());
  }
  function handleToggleShuffle(): Promise<void> {
    return runQueueAction(() => toggleFlaggedShuffle());
  }
  function handleCycleRepeat(): Promise<void> {
    return runQueueAction(() => cycleFlaggedRepeat());
  }
  function handleToggleRestart(): Promise<void> {
    return runQueueAction(() => toggleFlaggedRestart());
  }
  let replayGainMode = 'track';
  let replayGainPreamp = '0';
  let playCountThreshold = '30';
  function handleSetReplayGain(): Promise<void> {
    const preamp = Number(replayGainPreamp);
    if (!Number.isFinite(preamp)) return Promise.resolve();
    const mode = replayGainMode === 'track' || replayGainMode === 'album' ? replayGainMode : 'off';
    return runQueueAction(() => setFlaggedReplayGain(mode, preamp));
  }
  function handleSetPlayCountThreshold(): Promise<void> {
    const threshold = Math.round(Number(playCountThreshold));
    if (!Number.isSafeInteger(threshold)) return Promise.resolve();
    return runQueueAction(() => setFlaggedPlayCountThreshold(threshold));
  }
  type GroupsState =
    | { status: 'idle' }
    | { status: 'loading'; by: CoreCatalogGroupBy }
    | { status: 'ready'; by: CoreCatalogGroupBy; groups: { key: string; count: number }[]; total: number }
    | { status: 'error'; message: string };
  let groups: GroupsState = { status: 'idle' };
  async function handleGroups(by: CoreCatalogGroupBy): Promise<void> {
    if (queueWorking || groups.status === 'loading') return;
    queueWorking = true;
    queueError = null;
    groups = { status: 'loading', by };
    try {
      const page = await queryFlaggedGroups(by, { collection: 'all', search: '', sort: 'title', descending: false, offset: 0, limit: 100 });
      groups = {
        status: 'ready',
        by,
        groups: page.groups.map((group) => ({ key: group.key.join(' / ') || '—', count: group.count })),
        total: page.total
      };
    } catch (error) {
      groups = { status: 'error', message: error instanceof Error ? error.message : String(error) };
    } finally {
      queueWorking = false;
    }
  }
  function handleFavorite(media: number, favorite: boolean): Promise<void> {
    queueError = null;
    return runQueueAction(() => favoriteFlaggedMedia(media, favorite).then(() => {
      catalog = { status: 'idle' };
    }));
  }
  function handleRate(media: number, value: string): Promise<void> {
    const rating = value === '' ? undefined : Number(value);
    if (rating !== undefined && !(rating >= 0.5 && rating <= 5)) return Promise.resolve();
    queueError = null;
    return runQueueAction(() => rateFlaggedMedia(media, rating).then(() => {
      catalog = { status: 'idle' };
    }));
  }
  function handleRemoveMedia(media: number): Promise<void> {
    queueError = null;
    return runQueueAction(() => removeFlaggedMedia([media]).then(() => {
      catalog = { status: 'idle' };
    }));
  }
  function refreshLibrary(offset: number): void {
    libOffset = Math.max(0, offset);
    catalog = { status: 'idle' };
  }
  function handleLibrarySearch(): void {
    refreshLibrary(0);
  }
  function handleLibraryClearSearch(): void {
    libSearch = '';
    refreshLibrary(0);
  }
  function handleLibraryCollection(value: string): void {
    if (value === 'library' || value === 'favorites' || value === 'all') libCollection = value;
    refreshLibrary(0);
  }
  function handleLibrarySort(value: string): void {
    if (value === 'title' || value === 'artist' || value === 'album' || value === 'rating' || value === 'play_count' || value === 'path') libSort = value;
    refreshLibrary(0);
  }
  function handleLibraryDirection(): void {
    libDescending = !libDescending;
    refreshLibrary(0);
  }
  function handleLibraryPrev(): void {
    refreshLibrary(libOffset - LIB_PAGE);
  }
  function handleLibraryNext(): void {
    refreshLibrary(libOffset + LIB_PAGE);
  }
  type DetailsBookmark = { id: number; position: number; label: string };
  type DetailsState =
    | { status: 'idle' }
    | { status: 'loading'; media: number }
    | {
      status: 'ready';
      media: number;
      lyrics: string[];
      lyricsError: string | null;
      artworkUrl: string | null;
      artworkError: string | null;
      renditionUrl: string | null;
      renditionCache: string | null;
      renditionError: string | null;
      bookmarks: DetailsBookmark[];
      sequenceTotal: number | null;
      sequenceError: string | null;
    }
    | { status: 'error'; media: number | null; message: string };
  let details: DetailsState = { status: 'idle' };
  let detailsMediaInput = '';
  let detailsKind = 'audio';
  let bookmarkPosition = '0';
  let bookmarkLabel = '';
  function revokeDetailsUrls(): void {
    if (details.status !== 'ready') return;
    if (details.artworkUrl) URL.revokeObjectURL(details.artworkUrl);
    if (details.renditionUrl) URL.revokeObjectURL(details.renditionUrl);
  }
  async function handleLoadDetails(media: number, mediaKind: string): Promise<void> {
    if (!Number.isSafeInteger(media) || media <= 0) return;
    if (details.status === 'loading') return;
    revokeDetailsUrls();
    detailsKind = mediaKind;
    details = { status: 'loading', media };
    try {
      const [lyrics, artwork, bookmarks] = await Promise.all([
        queryFlaggedLyrics(media),
        queryFlaggedArtwork(media),
        queryFlaggedBookmarks(media)
      ]);
      let renditionUrl: string | null = null;
      let renditionCache: string | null = null;
      let renditionError: string | null = null;
      try {
        const rendition = await queryFlaggedRendition(media, mediaKind === 'image' ? 'image' : 'artwork', 256);
        renditionUrl = URL.createObjectURL(new Blob([rendition.png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
        renditionCache = rendition.cache ?? null;
      } catch (error) {
        renditionError = error instanceof Error ? error.message : String(error);
      }
      let sequenceTotal: number | null = null;
      let sequenceError: string | null = null;
      try {
        const sequence = await queryFlaggedImageSequence({ collection: 'all' });
        sequenceTotal = sequence.media.length;
      } catch (error) {
        sequenceError = error instanceof Error ? error.message : String(error);
      }
      const artworkUrl = artwork
        ? URL.createObjectURL(new Blob([artwork.bytes as Uint8Array<ArrayBuffer>], { type: artwork.info.mime }))
        : null;
      details = {
        status: 'ready',
        media,
        lyrics: lyrics?.lines.map((line) => line.text) ?? [],
        lyricsError: null,
        artworkUrl,
        artworkError: null,
        renditionUrl,
        renditionCache,
        renditionError,
        bookmarks: bookmarks.map((entry) => ({ id: entry.id, position: entry.position_seconds, label: entry.label })),
        sequenceTotal,
        sequenceError
      };
    } catch (error) {
      details = { status: 'error', media, message: error instanceof Error ? error.message : String(error) };
    }
  }
  function handleLoadDetailsInput(): Promise<void> {
    const media = Number(detailsMediaInput);
    if (!Number.isSafeInteger(media) || media <= 0) return Promise.resolve();
    return handleLoadDetails(media, 'audio');
  }
  function handleDetailsFromRow(row: { id: number; mediaKind: string }): Promise<void> {
    detailsMediaInput = String(row.id);
    return handleLoadDetails(row.id, row.mediaKind);
  }
  async function handleAddBookmark(): Promise<void> {
    if (details.status !== 'ready' && details.status !== 'error') return;
    const media = details.media;
    if (media === null || media <= 0) return;
    const position = Number(bookmarkPosition);
    if (!Number.isFinite(position) || position < 0) return;
    try {
      await addFlaggedBookmark(media, position, bookmarkLabel);
      bookmarkLabel = '';
      catalog = { status: 'idle' };
      await handleLoadDetails(media, detailsKind);
    } catch (error) {
      queueError = error instanceof Error ? error.message : String(error);
    }
  }
  async function handleRemoveBookmark(id: number): Promise<void> {
    if (details.status !== 'ready') return;
    const media = details.media;
    try {
      await removeFlaggedBookmark(id);
      catalog = { status: 'idle' };
      await handleLoadDetails(media, detailsKind);
    } catch (error) {
      queueError = error instanceof Error ? error.message : String(error);
    }
  }
  $: role = $flaggedBindingRole;
  $: observation = $flaggedProfileObservation;
  $: restore = $flaggedRestore;
  $: if (role === 'off' && roots.status !== 'idle') {
    roots = { status: 'idle' };
  }
  $: if (role === 'off' && catalog.status !== 'idle') {
    catalog = { status: 'idle' };
  }
  $: if (role === 'off' && (scanToken !== null || prevScanState !== 'idle')) {
    scanToken = null;
    prevScanState = 'idle';
  }
  $: if (role === 'off' && details.status !== 'idle') {
    revokeDetailsUrls();
    details = { status: 'idle' };
    detailsMediaInput = '';
    bookmarkLabel = '';
  }
  $: if (role === 'off' && groups.status !== 'idle') {
    groups = { status: 'idle' };
  }
  $: if (role === 'off' && addLibrary.status !== 'idle') {
    addLibrary = { status: 'idle' };
  }
  $: if (role !== 'off' && catalog.status === 'idle') {
    catalog = { status: 'loading' };
    queryFlaggedCatalog({ collection: libCollection, search: libSearch, sort: libSort, descending: libDescending, offset: libOffset, limit: LIB_PAGE }).then(
      (page) => {
        catalog = {
          status: 'ready',
          rows: page.rows.map((row) => ({
            id: row.id,
            title: row.metadata.title.trim() || row.source.display_path || `media #${row.id}`,
            artist: row.metadata.artist,
            favorite: row.facts.favorite,
            rating: toSvelteRating(row.facts.rating),
            mediaKind: row.kind,
            playCount: Math.max(0, Math.trunc(row.facts.play_count))
          })),
          total: page.total
        };
      },
      (error) => {
        catalog = { status: 'error', message: error instanceof Error ? error.message : String(error) };
      }
    );
  }
  $: if (role !== 'off' && roots.status === 'idle') {
    roots = { status: 'loading' };
    queryFlaggedRoots().then(
      (rows) => {
        roots = { status: 'ready', rows: rows.map((row) => ({ id: row.id, displayPath: row.config.source.display_path })) };
      },
      (error) => {
        roots = { status: 'error', message: error instanceof Error ? error.message : String(error) };
      }
    );
  }

  $: if (role !== 'off' && prevScanState === 'scanning' && observation.scan.state !== 'scanning') {
    catalog = { status: 'idle' };
    roots = { status: 'idle' };
    scanToken = null;
  }
  $: prevScanState = observation.scan.state;
  $: roleLabel =
    role === 'owner'
      ? $t('options.experimental.roleOwner', { default: 'Owner' })
      : role === 'follower'
        ? $t('options.experimental.roleFollower', { default: 'Follower' })
        : $t('options.experimental.roleOff', { default: 'Off' });
  $: accessLabel = observation.access || $t('options.experimental.none', { default: '—' });
  $: queueLabel =
    observation.queue === null
      ? $t('options.experimental.none', { default: '—' })
      : `rev ${observation.queue.revision} · ${observation.queue.rows.length} items`;
  $: catalogLabel =
    observation.catalog === null
      ? $t('options.experimental.none', { default: '—' })
      : `rev ${observation.catalog.revision} · ${observation.catalog.total} entries`;
  $: scanLabel = observation.scan.detail
    ? `${observation.scan.state} · ${observation.scan.detail}`
    : observation.scan.state;
  $: rootsLabel =
    roots.status === 'ready'
      ? `${roots.rows.length}`
      : roots.status === 'error'
        ? roots.message
        : roots.status === 'loading'
          ? $t('options.experimental.rootsLoading', { default: 'Loading…' })
          : $t('options.experimental.none', { default: '—' });
  $: restoreLabel =
    restore.status === 'ready'
      ? restore.plan.action === 'play'
        ? restore.plan.positionSeconds > 0
          ? $t('options.experimental.restorePlayAt', {
            default: 'Play {name} from {position}s',
            values: { name: restore.plan.file.name, position: Math.round(restore.plan.positionSeconds * 10) / 10 }
          })
          : $t('options.experimental.restorePlay', { default: 'Play {name}', values: { name: restore.plan.file.name } })
        : restore.plan.action === 'wait'
          ? $t('options.experimental.restoreWait', { default: 'Waiting' })
          : restore.plan.action === 're-add'
            ? $t('options.experimental.restoreReAdd', { default: 'Re-add files' })
            : restore.plan.action === 'grant-and-retry'
              ? $t('options.experimental.restoreGrantRetry', { default: 'Grant access and retry' })
              : $t('options.experimental.restoreSelectTrack', { default: 'Select a track' })
      : restore.status === 'error'
        ? restore.message
        : restore.status === 'restoring'
          ? $t('options.experimental.restoring', { default: 'Restoring…' })
          : $t('options.experimental.none', { default: '—' });
  $: ingestLabel =
    ingest.status === 'done'
      ? $t('options.experimental.ingestDone', { default: 'Added {count}', values: { count: ingest.added } })
      : ingest.status === 'error'
        ? ingest.message
        : ingest.status === 'working'
          ? $t('options.experimental.ingesting', { default: 'Ingesting…' })
          : $t('options.experimental.none', { default: '—' });
  $: folderLabel =
    folder.status === 'done'
      ? $t('options.experimental.folderAdded', { default: 'Added root {id}', values: { id: folder.rootId ?? '—' } })
      : folder.status === 'error'
        ? folder.message
        : folder.status === 'working'
          ? $t('options.experimental.addingFolder', { default: 'Adding…' })
          : $t('options.experimental.none', { default: '—' });
  $: scanActionLabel = scanError ?? $t('options.experimental.none', { default: '—' });
  $: queueErrorLabel = queueError ?? $t('options.experimental.none', { default: '—' });
</script>

{#if role === 'off'}
<article class="view">
  <p class="no-experiments">{$t('options.experimental.empty', { default: 'No experiments' })}</p>
</article>
{:else}
<article class="view">
  <h2 class="inspector-title">{$t('options.experimental.liveProfile', { default: 'Live profile (libzci)' })}</h2>
  <dl class="inspector-facts">
    <div><dt>{$t('options.experimental.role', { default: 'Role' })}</dt><dd>{roleLabel}</dd></div>
    <div><dt>{$t('options.experimental.access', { default: 'Access' })}</dt><dd>{accessLabel}</dd></div>
    <div><dt>{$t('options.experimental.queue', { default: 'Queue' })}</dt><dd>{queueLabel}</dd></div>
    <div><dt>{$t('options.experimental.catalog', { default: 'Catalog' })}</dt><dd>{catalogLabel}</dd></div>
    <div><dt>{$t('options.experimental.scan', { default: 'Scan' })}</dt><dd>{scanLabel}</dd></div>
    <div><dt>{$t('options.experimental.roots', { default: 'Managed roots' })}</dt><dd>{rootsLabel}</dd></div>
    <div><dt>{$t('options.experimental.restore', { default: 'Restore' })}</dt><dd>{restoreLabel}</dd></div>
    <div><dt>{$t('options.experimental.ingest', { default: 'Ingest' })}</dt><dd><span>{ingestLabel}</span> <input class="ingest-input" type="file" multiple accept={FILE_INPUT_ACCEPT} disabled={ingest.status === 'working'} on:change={(event) => void handleIngestFiles(event)} /></dd></div>
  </dl>
  <h2 class="inspector-title library-title">{$t('options.experimental.managedFolders', { default: 'Managed folders' })}</h2>
  <p class="folder-row"><button type="button" disabled={folder.status === 'working'} on:click={() => void handleAddFolder()}>{$t('options.experimental.addFolder', { default: 'Add folder' })}</button> <span>{folderLabel}</span></p>
  {#if roots.status === 'ready'}
  <ul class="library-rows">
      {#each roots.rows as root}
    <li><span class="row-title">{root.displayPath}</span> <span class="row-artist">#{root.id}</span> <button type="button" disabled={scanWorking || removingId !== null || observation.scan.state === 'scanning'} on:click={() => void handleBeginScan(root.id)}>{$t('options.experimental.beginScan', { default: 'Scan' })}</button> <button type="button" disabled={removingId !== null || scanWorking || observation.scan.state === 'scanning'} on:click={() => void handleRemoveRoot(root.id)}>{removingId === root.id ? $t('options.experimental.removingFolder', { default: 'Removing…' }) : $t('options.experimental.removeFolder', { default: 'Remove' })}</button></li>
      {/each}
      {#if roots.rows.length === 0}
    <li class="row-empty">{$t('options.experimental.noFolders', { default: 'No managed folders yet' })}</li>
      {/if}
  </ul>
    {#if observation.scan.state === 'scanning' || scanToken}
  <p class="folder-row"><button type="button" disabled={scanWorking || !scanToken} on:click={() => void handleCancelScan()}>{$t('options.experimental.cancelScan', { default: 'Cancel scan' })}</button> <span>{scanActionLabel}</span></p>
    {/if}
  {:else if roots.status === 'error'}
  <p class="row-error" role="alert">{roots.status === 'error' ? roots.message : ''}</p>
  {:else}
  <p class="row-loading">{$t('options.experimental.rootsLoading', { default: 'Loading…' })}</p>
  {/if}
  <h2 class="inspector-title library-title">{$t('options.experimental.queueConsole', { default: 'Queue console' })}</h2>
  <p class="folder-row">
    <button type="button" disabled={queueWorking} on:click={() => void handlePrevious()}>{$t('options.experimental.previousTrack', { default: 'Previous' })}</button>
    <button type="button" disabled={queueWorking} on:click={() => void handleNext()}>{$t('options.experimental.nextTrack', { default: 'Next' })}</button>
    <button type="button" disabled={queueWorking || (observation.queue?.rows.length ?? 0) < 2} on:click={() => void handleShuffle()}>{$t('options.experimental.shuffleQueue', { default: 'Shuffle' })}</button>
    <button type="button" disabled={queueWorking || (observation.queue?.rows.length ?? 0) === 0} on:click={() => void handleClearAll()}>{$t('options.experimental.clearQueue', { default: 'Clear queue' })}</button>
    <span>{queueErrorLabel}</span>
  </p>
  <p class="folder-row">
    <label class="row-artist">{$t('options.experimental.bookmarkPosition', { default: 'Position (s)' })}
      <input type="number" min="0" step="0.1" bind:value={checkpointPosition} disabled={queueWorking || observation.queue === null} />
    </label>
    <button type="button" disabled={queueWorking || observation.queue === null} on:click={() => void handleCheckpoint()}>{$t('options.experimental.checkpoint', { default: 'Checkpoint' })}</button>
    <span class="row-artist">{$t('options.experimental.livePosition', { default: 'Live' })}: {observation.queue === null ? '—' : `${Math.round(observation.queue.positionSeconds * 10) / 10}s`}</span>
  </p>
  {#if observation.queue === null}
  <p class="row-loading">{$t('options.experimental.none', { default: '—' })}</p>
  {:else}
  <ul class="library-rows">
      {#each observation.queue.rows as row, index}
    <li>
      <span class="row-title">{row.title}</span>
      <span class="row-artist">#{row.occurrenceId}</span>{#if row.isCurrent} <span class="row-artist">{$t('options.experimental.currentTrack', { default: '(current)' })}</span>{/if}
      <button type="button" disabled={queueWorking} on:click={() => void handlePlay(row.occurrenceId)}>{$t('options.experimental.play', { default: 'Play' })}</button>
      <button type="button" disabled={queueWorking} on:click={() => void handleQueueNext(row.occurrenceId)}>{$t('options.experimental.queueNext', { default: 'Queue next' })}</button>
      <button type="button" disabled={queueWorking || index === 0} on:click={() => void handleMoveOccurrence(row.occurrenceId, -1)}>{$t('options.experimental.moveUp', { default: 'Move up' })}</button>
      <button type="button" disabled={queueWorking || index === (observation.queue?.rows.length ?? 1) - 1} on:click={() => void handleMoveOccurrence(row.occurrenceId, 1)}>{$t('options.experimental.moveDown', { default: 'Move down' })}</button>
      <button type="button" disabled={queueWorking} on:click={() => void handleRemoveOccurrence(row.occurrenceId)}>{$t('options.experimental.remove', { default: 'Remove' })}</button>
    </li>
      {/each}
      {#if observation.queue.rows.length === 0}
    <li class="row-empty">{$t('options.experimental.queueEmpty', { default: 'Queue is empty' })}</li>
      {/if}
  </ul>
  {#if observation.queue.upNext.length > 0}
  <p class="folder-row">
    <span class="row-artist">{$t('options.experimental.upNext', { default: 'Up next' })}:</span>
      {#each observation.queue.upNext as id}
    <span class="row-artist">#{id}</span>
      {/each}
    <button type="button" disabled={queueWorking} on:click={() => void handleClearQueued()}>{$t('options.experimental.clearQueued', { default: 'Clear queued' })}</button>
  </p>
  {/if}
  {/if}
  <h2 class="inspector-title library-title">{$t('options.experimental.settingsConsole', { default: 'Settings console' })}</h2>
  {#if observation.queue?.settings}
  <dl class="inspector-facts">
    <div><dt>{$t('options.experimental.shuffleLabel', { default: 'Shuffle' })}</dt><dd>{observation.queue?.settings?.shuffle ? 'on' : 'off'}</dd></div>
    <div><dt>{$t('options.experimental.repeatLabel', { default: 'Repeat' })}</dt><dd>{observation.queue?.settings?.repeat}</dd></div>
    <div><dt>{$t('options.experimental.volumeLabel', { default: 'Volume' })}</dt><dd>{observation.queue?.settings?.volume}</dd></div>
    <div><dt>{$t('options.experimental.muteLabel', { default: 'Mute' })}</dt><dd>{observation.queue?.settings?.mute ? 'on' : 'off'}</dd></div>
    <div><dt>{$t('options.experimental.restartLabel', { default: 'Restart on Previous' })}</dt><dd>{(observation.queue?.settings?.previous_restart_seconds ?? 600) < 600 ? 'on' : 'off'}</dd></div>
    <div><dt>{$t('options.experimental.replayGainLabel', { default: 'ReplayGain' })}</dt><dd>{observation.queue?.settings?.replay_gain.mode} ({observation.queue?.settings?.replay_gain.preamp_db} dB)</dd></div>
    <div><dt>{$t('options.experimental.playCountThresholdLabel', { default: 'Play-count threshold' })}</dt><dd>{observation.queue?.settings?.play_counts.threshold_seconds}s</dd></div>
  </dl>
  <p class="folder-row">
    <label class="row-artist">{$t('options.experimental.volumeLabel', { default: 'Volume' })}
      <input type="number" min="0" max="1" step="0.05" bind:value={settingsVolume} disabled={queueWorking || !observation.queue?.settings} />
    </label>
    <button type="button" disabled={queueWorking || !observation.queue?.settings} on:click={() => void handleSetVolume()}>{$t('options.experimental.setVolume', { default: 'Set volume' })}</button>
    <button type="button" disabled={queueWorking || !observation.queue?.settings} on:click={() => void handleToggleMute()}>{$t('options.experimental.toggleMute', { default: 'Toggle mute' })}</button>
  </p>
  <p class="folder-row">
    <button type="button" disabled={queueWorking || !observation.queue?.settings} on:click={() => void handleToggleShuffle()}>{$t('options.experimental.toggleShuffle', { default: 'Toggle shuffle' })}</button>
    <button type="button" disabled={queueWorking || !observation.queue?.settings} on:click={() => void handleCycleRepeat()}>{$t('options.experimental.cycleRepeat', { default: 'Cycle repeat' })}</button>
    <button type="button" disabled={queueWorking || !observation.queue?.settings} on:click={() => void handleToggleRestart()}>{$t('options.experimental.toggleRestart', { default: 'Toggle restart' })}</button>
  </p>
  <p class="folder-row">
    <label class="row-artist">{$t('options.experimental.replayGainLabel', { default: 'ReplayGain' })}
      <select bind:value={replayGainMode} disabled={queueWorking || !observation.queue?.settings}>
        <option value="off">{$t('options.experimental.replayGainOff', { default: 'Off' })}</option>
        <option value="track">{$t('options.experimental.replayGainTrack', { default: 'Track' })}</option>
        <option value="album">{$t('options.experimental.replayGainAlbum', { default: 'Album' })}</option>
      </select>
    </label>
    <label class="row-artist">{$t('options.experimental.preampLabel', { default: 'Preamp (dB)' })}
      <input type="number" min="-12" max="12" step="0.5" bind:value={replayGainPreamp} disabled={queueWorking || !observation.queue?.settings} />
    </label>
    <button type="button" disabled={queueWorking || !observation.queue?.settings} on:click={() => void handleSetReplayGain()}>{$t('options.experimental.setReplayGain', { default: 'Set ReplayGain' })}</button>
  </p>
  <p class="folder-row">
    <label class="row-artist">{$t('options.experimental.playCountThresholdLabel', { default: 'Play-count threshold' })}
      <input type="number" min="1" max="3600" step="1" bind:value={playCountThreshold} disabled={queueWorking || !observation.queue?.settings} />
    </label>
    <button type="button" disabled={queueWorking || !observation.queue?.settings} on:click={() => void handleSetPlayCountThreshold()}>{$t('options.experimental.setPlayCountThreshold', { default: 'Set threshold' })}</button>
  </p>
  {:else}
  <p class="row-loading">{$t('options.experimental.settingsUnpublished', { default: 'Settings not published yet' })}</p>
  {/if}
  {#if catalog.status !== 'idle'}
  <h2 class="inspector-title library-title">{$t('options.experimental.library', { default: 'Library' })}</h2>
  <p class="folder-row">
    <label class="row-artist">{$t('options.experimental.librarySearch', { default: 'Search' })}
      <input type="search" bind:value={libSearch} disabled={queueWorking} maxlength="1024" />
    </label>
    <button type="button" disabled={queueWorking} on:click={() => handleLibrarySearch()}>{$t('options.experimental.load', { default: 'Load' })}</button>
    <button type="button" disabled={queueWorking} on:click={() => handleLibraryClearSearch()}>{$t('options.experimental.clearRating', { default: 'Clear' })}</button>
  </p>
  <p class="folder-row">
    <label class="row-artist">{$t('options.experimental.libraryCollection', { default: 'Collection' })}
      <select value={libCollection} disabled={queueWorking} on:change={(event) => handleLibraryCollection((event.currentTarget as HTMLSelectElement).value)}>
        <option value="library">{$t('options.experimental.library', { default: 'Library' })}</option>
        <option value="favorites">{$t('options.experimental.favoritesCollection', { default: 'Favorites' })}</option>
        <option value="all">{$t('options.experimental.allCollection', { default: 'All' })}</option>
      </select>
    </label>
    <label class="row-artist">{$t('options.experimental.librarySort', { default: 'Sort' })}
      <select value={libSort} disabled={queueWorking} on:change={(event) => handleLibrarySort((event.currentTarget as HTMLSelectElement).value)}>
        <option value="title">{$t('options.experimental.sortTitle', { default: 'Title' })}</option>
        <option value="artist">{$t('options.experimental.sortArtist', { default: 'Artist' })}</option>
        <option value="album">{$t('options.experimental.sortAlbum', { default: 'Album' })}</option>
        <option value="rating">{$t('options.experimental.sortRating', { default: 'Rating' })}</option>
        <option value="play_count">{$t('options.experimental.sortPlayCount', { default: 'Plays' })}</option>
        <option value="path">{$t('options.experimental.sortPath', { default: 'Path' })}</option>
      </select>
    </label>
    <button type="button" disabled={queueWorking} on:click={() => handleLibraryDirection()}>{libDescending ? '↓' : '↑'}</button>
  </p>
    {#if catalog.status === 'ready'}
  <p class="folder-row">
    <span class="row-artist">{$t('options.experimental.libraryTotal', { default: '{total} entries', values: { total: catalog.total } })}</span>
    <button type="button" disabled={queueWorking || libOffset === 0} on:click={() => handleLibraryPrev()}>{$t('options.experimental.previousTrack', { default: 'Previous' })}</button>
    <button type="button" disabled={queueWorking || catalog.rows.length < LIB_PAGE} on:click={() => handleLibraryNext()}>{$t('options.experimental.nextTrack', { default: 'Next' })}</button>
  </p>
  <ul class="library-rows">
      {#each catalog.rows as row}
    <li>
      <span class="row-title">{row.title}</span>{#if row.artist} <span class="row-artist">{row.artist}</span>{/if}
      <span class="row-artist">{$t('options.experimental.playCountLabel', { default: '{count} plays', values: { count: row.playCount } })}</span>
      <button type="button" disabled={queueWorking} on:click={() => void handleFavorite(row.id, !row.favorite)}>{row.favorite ? $t('options.experimental.unfavorite', { default: 'Unfavorite' }) : $t('options.experimental.favorite', { default: 'Favorite' })}</button>
      <button type="button" disabled={queueWorking} on:click={() => void handleDetailsFromRow(row)}>{$t('options.experimental.details', { default: 'Details' })}</button>
      <button type="button" disabled={queueWorking} on:click={() => void handleRemoveMedia(row.id)}>{$t('options.experimental.remove', { default: 'Remove' })}</button>
      <label class="row-artist">{$t('options.experimental.ratingLabel', { default: 'Rating' })}
        <select disabled={queueWorking} value={row.rating?.toString() ?? ''} on:change={(event) => void handleRate(row.id, (event.currentTarget as HTMLSelectElement).value)}>
          <option value="">{$t('options.experimental.clearRating', { default: 'Clear' })}</option>
          <option value="5">5</option>
          <option value="4.5">4.5</option>
          <option value="4">4</option>
          <option value="3.5">3.5</option>
          <option value="3">3</option>
          <option value="2.5">2.5</option>
          <option value="2">2</option>
          <option value="1.5">1.5</option>
          <option value="1">1</option>
          <option value="0.5">0.5</option>
        </select>
      </label>
    </li>
      {/each}
      {#if catalog.rows.length === 0}
    <li class="row-empty">{$t('options.experimental.libraryEmpty', { default: 'No library entries yet' })}</li>
      {/if}
  </ul>
    {:else if catalog.status === 'error'}
  <p class="row-error" role="alert">{catalog.message}</p>
    {:else}
  <p class="row-loading">{$t('options.experimental.libraryLoading', { default: 'Loading library…' })}</p>
    {/if}
  {/if}
  <h2 class="inspector-title library-title">{$t('options.experimental.detailsConsole', { default: 'Details' })}</h2>
  <p class="folder-row">
    <label class="row-artist">{$t('options.experimental.mediaId', { default: 'Media ID' })}
      <input type="number" min="1" step="1" bind:value={detailsMediaInput} disabled={details.status === 'loading'} />
    </label>
    <button type="button" disabled={details.status === 'loading'} on:click={() => void handleLoadDetailsInput()}>{$t('options.experimental.load', { default: 'Load' })}</button>
  </p>
  {#if details.status === 'ready'}
  <dl class="inspector-facts">
    <div><dt>{$t('options.experimental.lyrics', { default: 'Lyrics' })}</dt><dd>{#if details.lyrics.length === 0}{$t('options.experimental.noLyrics', { default: 'No lyrics' })}{:else}{#each details.lyrics as line}<span>{line}</span><br />{/each}{/if}</dd></div>
    <div><dt>{$t('options.experimental.artwork', { default: 'Artwork' })}</dt><dd>{#if details.artworkUrl}<img class="details-img" src={details.artworkUrl} alt="" />{:else}{$t('options.experimental.noArtwork', { default: 'No artwork' })}{/if}</dd></div>
    <div><dt>{$t('options.experimental.rendition', { default: 'Rendition' })}</dt><dd>{#if details.renditionUrl}<img class="details-img" src={details.renditionUrl} alt="" />{#if details.renditionCache}<span class="row-artist">({details.renditionCache})</span>{/if}{:else if details.renditionError}<span class="row-error">{details.renditionError}</span>{:else}<span class="row-loading">{$t('options.experimental.none', { default: '—' })}</span>{/if}</dd></div>
    <div><dt>{$t('options.experimental.bookmarks', { default: 'Bookmarks' })}</dt><dd>
      {#if details.bookmarks.length === 0}{$t('options.experimental.noBookmarks', { default: 'No bookmarks' })}
      {:else}
      <ul class="library-rows">
          {#each details.bookmarks as bookmark}
        <li><span class="row-title">{bookmark.label || `t=${bookmark.position}`}</span> <span class="row-artist">{bookmark.position}s</span> <button type="button" disabled={queueWorking} on:click={() => void handleRemoveBookmark(bookmark.id)}>{$t('options.experimental.remove', { default: 'Remove' })}</button></li>
          {/each}
      </ul>
      {/if}
      <span class="folder-row">
        <label class="row-artist">{$t('options.experimental.bookmarkPosition', { default: 'Position (s)' })}
          <input type="number" min="0" step="0.1" bind:value={bookmarkPosition} disabled={queueWorking} />
        </label>
        <label class="row-artist">{$t('options.experimental.bookmarkLabel', { default: 'Label' })}
          <input type="text" bind:value={bookmarkLabel} disabled={queueWorking} maxlength="120" />
        </label>
        <button type="button" disabled={queueWorking} on:click={() => void handleAddBookmark()}>{$t('options.experimental.addBookmark', { default: 'Add bookmark' })}</button>
      </span>
    </dd></div>
    <div><dt>{$t('options.experimental.imageSequence', { default: 'Image sequence' })}</dt><dd>{#if details.sequenceTotal === null}<span class="row-error">{details.sequenceError}</span>{:else}{details.sequenceTotal}{/if}</dd></div>
  </dl>
  {:else if details.status === 'loading'}
  <p class="row-loading">{$t('options.experimental.rootsLoading', { default: 'Loading…' })}</p>
  {:else if details.status === 'error'}
  <p class="row-error" role="alert">{details.message}</p>
  {/if}
  <h2 class="inspector-title library-title">{$t('options.experimental.groupsConsole', { default: 'Groups' })}</h2>
  <p class="folder-row">
    <button type="button" disabled={queueWorking} on:click={() => void handleGroups('artist')}>{$t('options.experimental.groupByArtist', { default: 'Artists' })}</button>
    <button type="button" disabled={queueWorking} on:click={() => void handleGroups('album')}>{$t('options.experimental.groupByAlbum', { default: 'Albums' })}</button>
    <button type="button" disabled={queueWorking} on:click={() => void handleGroups('genre')}>{$t('options.experimental.groupByGenre', { default: 'Genres' })}</button>
    <button type="button" disabled={queueWorking} on:click={() => void handleGroups('kind')}>{$t('options.experimental.groupByKind', { default: 'Media kinds' })}</button>
  </p>
  {#if groups.status === 'ready'}
  <ul class="library-rows">
      {#each groups.groups as group}
    <li><span class="row-title">{group.key}</span> <span class="row-artist">{group.count}</span></li>
      {/each}
      {#if groups.groups.length === 0}
    <li class="row-empty">{$t('options.experimental.groupsEmpty', { default: 'No groups yet' })}</li>
      {/if}
  </ul>
  {:else if groups.status === 'error'}
  <p class="row-error" role="alert">{groups.message}</p>
  {:else if groups.status === 'loading'}
  <p class="row-loading">{$t('options.experimental.rootsLoading', { default: 'Loading…' })}</p>
  {/if}
  <h2 class="inspector-title library-title">{$t('options.experimental.addToLibrary', { default: 'Add to library' })}</h2>
  <p class="folder-row">
    <label class="row-artist">{$t('options.experimental.verifyUnknown', { default: 'Verify unknown extensions' })}
      <input type="checkbox" bind:checked={verifyUnknown} disabled={addLibrary.status === 'working'} />
    </label>
    <input class="ingest-input" type="file" multiple accept={FILE_INPUT_ACCEPT} disabled={addLibrary.status === 'working'} on:change={(event) => void handleAddLibraryFiles(event)} />
  </p>
  {#if addLibrary.status === 'done'}
  <p class="folder-row"><span>{$t('options.experimental.addFilesDone', { default: 'Added {added} of {total}', values: { added: addLibrary.added, total: addLibrary.total } })}</span></p>
  {:else if addLibrary.status === 'error'}
  <p class="row-error" role="alert">{addLibrary.message}</p>
  {:else if addLibrary.status === 'working'}
  <p class="row-loading">{$t('options.experimental.addingFiles', { default: 'Adding…' })}</p>
  {/if}
</article>
{/if}

<style>
  .no-experiments {
    margin: 2rem 0;
    color: var(--muted);
    text-align: center;
  }
  .inspector-title {
    margin: 0 0 0.5rem;
    font-size: 1rem;
  }
  .inspector-facts {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.25rem 1rem;
    margin: 0;
  }
  .inspector-facts > div {
    display: contents;
  }
  .inspector-facts dt {
    color: var(--muted);
  }
  .inspector-facts dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .ingest-input {
    display: block;
    margin-top: 0.25rem;
    font-size: 0.85rem;
    max-width: 100%;
  }
  .library-title {
    margin-top: 1rem;
  }
  .library-rows {
    margin: 0;
    padding-left: 1.1rem;
    display: grid;
    gap: 0.15rem;
  }
  .row-artist,
  .row-empty,
  .row-loading {
    color: var(--muted);
  }
  .row-error {
    color: var(--danger);
  }
  .folder-row {
    display: flex;
    gap: 0.5rem;
    align-items: baseline;
    margin: 0.5rem 0;
  }
  .details-img {
    display: block;
    max-width: 256px;
    margin: 0.25rem 0;
  }
</style>
