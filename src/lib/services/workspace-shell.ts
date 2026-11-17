import { get, writable } from 'svelte/store';
import type {
  WorkspacePanelDefinition,
  WorkspacePanelProps,
  WorkspaceTabDefinition,
  WorkspaceTabMoveDetail
} from '$lib/components/workspace/types';
import {
  getWideContentWidth,
  resolveResponsiveWorkspacePanels,
  resolveResizedPanelLayout,
  resolveWidePanelWidths
} from '$lib/services/workspace-layout';
import { libraryStore, queueStore } from '$lib/stores/queue';
import {
  buildSelectAllSelection,
  emptySelection,
  normalizeSelection,
  resolveSelectSelection
} from '$lib/stores/queue-selection';
import { workspacePanelLayout } from '$lib/stores/workspace-panel-layout';
import { libraryViewSettings } from '$lib/stores/library-view-settings';
import {
  getDefaultWorkspacePanelForTab,
  workspacePanelState
} from '$lib/stores/workspace-panel-state';
import type {
  MenuActionItem,
  TrackItem,
  RepeatMode,
  TrackSelection,
  WorkspaceCollection,
  WorkspaceJumpRequest,
  WorkspaceLibraryGroupRequest,
  WorkspacePanelActiveTabsSettings,
  WorkspacePanelId,
  WorkspacePanelLayoutSettings,
  WorkspacePanelStateSettings,
  WorkspacePanelTabsSettings,
  WorkspaceResizeHandle,
  WorkspaceTab,
  WorkspaceTabFocusMode,
  WorkspaceTabPanelMemorySettings
} from '$lib/types';
import { WORKSPACE_PANEL_IDS } from '$lib/types';
import { getOtherWorkspaceCollection } from '$lib/services/workspace-actions';
import { moveDockTab } from '$lib/services/dock-layout';
import {
  getFlaggedProfileStore,
  onFlaggedBindingChange
} from '$lib/services/libzci/flagged-binding';
import { toQueuePanelItems } from '$lib/services/libzci/queue-panel-feed';
import { parseCoreDrivenTrackId } from '$lib/services/libzci/queue-track-adapter';
import { playingFactsForOccurrence, type PlayingCoreFacts } from '$lib/services/libzci/catalog-source';
import { CATALOG_QUERY_MAX_PAGE } from '$lib/services/libzci/catalog-query';
import { queryFlaggedCatalogAll } from '$lib/services/libzci/flagged-observation';
import { cancelFlaggedScan } from '$lib/services/libzci/flagged-scan';
import { logWarning } from '$lib/services/logging';
import { toUpNextPanelItems } from '$lib/services/libzci/upnext-panel-feed';
import { toLibraryPanelItems, toFavoritesPanelItems, LIBRARY_DRIVEN_TRACK_ID_PREFIX } from '$lib/services/libzci/library-panel-feed';
import type { QueueSnapshotRow } from '$lib/services/libzci/queue-snapshot';
import type { CatalogSnapshotRow } from '$lib/services/libzci/catalog-snapshot';
import type { CoreScanObservation } from '$lib/services/libzci/scan-observation';

type TrackCollectionStore = typeof queueStore;

type PanelResizeState = {
  handle: WorkspaceResizeHandle;
  startX: number;
  startLayout: WorkspacePanelLayoutSettings;
  visiblePanels: WorkspacePanelId[];
};

interface WorkspaceShellInputs {
  innerWidth: number;
  queueItems: TrackItem[];
  libraryItems: TrackItem[];
  favoriteItems: TrackItem[];
  collectionsReady: boolean;
  queueSelectionIds: string[];
  librarySelectionIds: string[];
  librarySelectionAnchorId: string | null;
  favoriteSelectionIds: string[];
  favoriteSelectionAnchorId: string | null;
  favoritePlayingId: string | null;
  playingTrackId: string | null;
  shuffleEnabled: boolean;
  repeatMode: RepeatMode;
  keepEmptyWorkspacePanelsOpen: boolean;
  readOnly?: boolean;
}

interface CreateWorkspaceShellControllerOptions {
  getQueueContextActions: (ids: string[]) => MenuActionItem[];
  getLibraryContextActions: (ids: string[]) => MenuActionItem[];
  collectionSelection?: {
    clear: (collection: WorkspaceCollection) => void;
    select: (
      collection: WorkspaceCollection,
      id: string,
      options?: { range?: boolean; toggle?: boolean }
    ) => void;
    set: (collection: WorkspaceCollection, selection: TrackSelection) => void;
    selectAll: (collection: WorkspaceCollection) => void;
  };
}

export interface WorkspaceShellState {
  activeCollection: WorkspaceCollection;
  activeWorkspaceTab: WorkspaceTab;
  isDetailsPanelVisible: boolean;
  isLyricsPanelVisible: boolean;
  isPatternsPanelVisible: boolean;
  isRightPanelVisible: boolean;
  isCompactWorkspace: boolean;
  isResizing: boolean;
  collapsedWorkspacePanels: WorkspacePanelId[];
  widePanelWidths: Record<WorkspacePanelId, number>;
  visibleWorkspacePanels: WorkspacePanelId[];
  workspacePanels: WorkspacePanelDefinition[];
  workspaceTabs: WorkspaceTabDefinition[];
  queuePanelProps: WorkspacePanelProps;
  libraryPanelProps: WorkspacePanelProps;
  upNextItems: TrackItem[] | null;
  playingCoreFacts: PlayingCoreFacts | null;
  playingCoreFavoriteItemId: string | null;
  queueJumpRequest: WorkspaceJumpRequest | null;
  libraryGroupRequest: WorkspaceLibraryGroupRequest | null;
}

const allWorkspaceTabs: Record<WorkspaceTab, WorkspaceTabDefinition> = {
  queue: { id: 'queue', icon: 'queue_music', label: 'Queue' },
  library: { id: 'library', icon: 'library_music', label: 'Library' },
  details: { id: 'details', icon: 'info', label: 'Details' },
  lyrics: { id: 'lyrics', icon: 'lyrics', label: 'Lyrics' },
  patterns: { id: 'patterns', icon: 'view_timeline', label: 'Patterns' },
  visualizer: { id: 'visualizer', icon: 'graphic_eq', label: 'Visualizer' },
  media: { id: 'media', icon: 'movie', label: 'Media', closeable: false },
  chat: { id: 'chat', icon: 'chat', label: 'Chat' }
};

function isWorkspaceCollection(tab: WorkspaceTab): tab is WorkspaceCollection {
  return tab === 'queue' || tab === 'library';
}

function isWorkspaceTabOpen(settings: WorkspacePanelStateSettings, tab: WorkspaceTab): boolean {
  return WORKSPACE_PANEL_IDS.some((panelId) => settings.panels[panelId].includes(tab));
}

function clonePanels(panels: WorkspacePanelTabsSettings): WorkspacePanelTabsSettings {
  return {
    left: [...panels.left],
    center: [...panels.center],
    right: [...panels.right]
  };
}

function cloneActiveTabs(
  activeTabsByPanel: WorkspacePanelActiveTabsSettings
): WorkspacePanelActiveTabsSettings {
  return {
    left: activeTabsByPanel.left,
    center: activeTabsByPanel.center,
    right: activeTabsByPanel.right
  };
}

function cloneLastPanelByTab(
  lastPanelByTab: WorkspaceTabPanelMemorySettings
): WorkspaceTabPanelMemorySettings {
  return {
    queue: lastPanelByTab.queue,
    library: lastPanelByTab.library,
    details: lastPanelByTab.details,
    lyrics: lastPanelByTab.lyrics,
    patterns: lastPanelByTab.patterns,
    visualizer: lastPanelByTab.visualizer,
    media: lastPanelByTab.media,
    chat: lastPanelByTab.chat
  };
}

function clonePanelState(settings: WorkspacePanelStateSettings): WorkspacePanelStateSettings {
  return {
    ...settings,
    panels: clonePanels(settings.panels),
    openPanels: [...settings.openPanels],
    activeTabsByPanel: cloneActiveTabs(settings.activeTabsByPanel),
    lastPanelByTab: cloneLastPanelByTab(settings.lastPanelByTab),
    tabbedTabOrder: [...settings.tabbedTabOrder]
  };
}

function getWorkspacePanelForTab(
  settings: WorkspacePanelStateSettings,
  tab: WorkspaceTab
): WorkspacePanelId {
  for (const panelId of WORKSPACE_PANEL_IDS) {
    if (settings.panels[panelId].includes(tab)) {
      return panelId;
    }
  }

  return settings.lastPanelByTab[tab] ?? getDefaultWorkspacePanelForTab(tab);
}

function getOpenTabs(settings: WorkspacePanelStateSettings): WorkspaceTab[] {
  const tabs: WorkspaceTab[] = [];

  for (const panelId of WORKSPACE_PANEL_IDS) {
    tabs.push(...settings.panels[panelId]);
  }

  return tabs;
}

function getFirstOpenTab(settings: WorkspacePanelStateSettings): WorkspaceTab | null {
  for (const tab of settings.tabbedTabOrder) {
    if (isWorkspaceTabOpen(settings, tab)) {
      return tab;
    }
  }

  return getOpenTabs(settings)[0] ?? null;
}

function normalizeTabbedOrder(settings: WorkspacePanelStateSettings): WorkspaceTab[] {
  const openTabs = new Set(getOpenTabs(settings));
  const order = settings.tabbedTabOrder.filter((tab) => openTabs.has(tab));

  for (const tab of getOpenTabs(settings)) {
    if (!order.includes(tab)) {
      order.push(tab);
    }
  }

  return order;
}

function normalizePanelActivity(
  settings: WorkspacePanelStateSettings,
  preferredActiveTab?: WorkspaceTab
): WorkspacePanelStateSettings {
  const activeTabsByPanel = cloneActiveTabs(settings.activeTabsByPanel);

  for (const panelId of WORKSPACE_PANEL_IDS) {
    const activeTab = activeTabsByPanel[panelId];
    activeTabsByPanel[panelId] =
      activeTab && settings.panels[panelId].includes(activeTab)
        ? activeTab
        : settings.panels[panelId][0] ?? null;
  }

  const tabbedTabOrder = normalizeTabbedOrder({
    ...settings,
    activeTabsByPanel
  });
  const requestedActiveTab = preferredActiveTab ?? settings.activeWorkspaceTab;
  const activeWorkspaceTab = isWorkspaceTabOpen(settings, requestedActiveTab)
    ? requestedActiveTab
    : getFirstOpenTab({ ...settings, activeTabsByPanel, tabbedTabOrder }) ??
      requestedActiveTab;
  const activeCollection = isWorkspaceCollection(activeWorkspaceTab)
    ? activeWorkspaceTab
    : settings.activeCollection;

  return {
    ...settings,
    activeWorkspaceTab,
    activeCollection,
    activeTabsByPanel,
    tabbedTabOrder
  };
}

function ensurePanelOpen(
  settings: WorkspacePanelStateSettings,
  panelId: WorkspacePanelId
): void {
  if (!settings.openPanels.includes(panelId)) {
    settings.openPanels.push(panelId);
  }

  settings.openPanels = WORKSPACE_PANEL_IDS.filter((id) => settings.openPanels.includes(id));
}

function collapseEmptyPanels(
  settings: WorkspacePanelStateSettings,
  keepEmptyWorkspacePanelsOpen: boolean
): void {
  if (keepEmptyWorkspacePanelsOpen) {
    settings.openPanels = WORKSPACE_PANEL_IDS.filter((panelId) =>
      settings.openPanels.includes(panelId) || settings.panels[panelId].length > 0
    );
    return;
  }

  settings.openPanels = WORKSPACE_PANEL_IDS.filter(
    (panelId) => settings.panels[panelId].length > 0
  );
}

function getVisibleWorkspacePanels(
  settings: WorkspacePanelStateSettings,
  keepEmptyWorkspacePanelsOpen: boolean
): WorkspacePanelId[] {
  if (keepEmptyWorkspacePanelsOpen) {
    const openPanels = new Set(settings.openPanels);

    return WORKSPACE_PANEL_IDS.filter(
      (panelId) => openPanels.has(panelId) || settings.panels[panelId].length > 0
    );
  }

  return WORKSPACE_PANEL_IDS.filter((panelId) => settings.panels[panelId].length > 0);
}

function buildWorkspacePanels(
  settings: WorkspacePanelStateSettings,
  logicalVisiblePanels: WorkspacePanelId[],
  visiblePanels: WorkspacePanelId[],
  collapsedPanels: WorkspacePanelId[]
): WorkspacePanelDefinition[] {
  const visiblePanelSet = new Set(visiblePanels);
  const logicalVisiblePanelSet = new Set(logicalVisiblePanels);
  const collapsedPanelSet = new Set(collapsedPanels);
  const mergeSourcePanelSet = new Set<WorkspacePanelId>(collapsedPanels);

  if (logicalVisiblePanelSet.has('center')) {
    mergeSourcePanelSet.add('center');
  }

  const mergedTabs = normalizeTabbedOrder(settings).filter((tab) =>
    mergeSourcePanelSet.has(getWorkspacePanelForTab(settings, tab))
  );
  const mergedActiveTab = mergedTabs.includes(settings.activeWorkspaceTab)
    ? settings.activeWorkspaceTab
    : settings.activeTabsByPanel.center && mergedTabs.includes(settings.activeTabsByPanel.center)
      ? settings.activeTabsByPanel.center
      : mergedTabs[0] ?? null;

  return WORKSPACE_PANEL_IDS.map((panelId) => {
    const isMergeHost = panelId === 'center' && collapsedPanels.length > 0;
    const tabs = isMergeHost ? mergedTabs : settings.panels[panelId];
    const activeTab = isMergeHost ? mergedActiveTab : settings.activeTabsByPanel[panelId];

    return {
      id: panelId,
      tabs: tabs.map((tab) => allWorkspaceTabs[tab]),
      activeTab,
      backdropPanelId: activeTab ? getWorkspacePanelForTab(settings, activeTab) : panelId,
      isOpen: visiblePanelSet.has(panelId),
      isResponsiveCollapsed: collapsedPanelSet.has(panelId)
    };
  });
}

function buildWorkspaceTabs(settings: WorkspacePanelStateSettings): WorkspaceTabDefinition[] {
  return settings.tabbedTabOrder
    .filter((tab) => isWorkspaceTabOpen(settings, tab))
    .map((tab) => allWorkspaceTabs[tab]);
}

function createQueuePanelProps(
  getQueueContextActions: (ids: string[]) => MenuActionItem[]
): WorkspacePanelProps {
  return {
    items: [],
    selectedIds: [],
    playingId: null,
    jumpToItemRequest: null,
    panelTitle: 'Queue',
    regionLabel: 'Queue',
    shuffleEnabled: false,
    repeatMode: 'off',
    getContextMenuActions: getQueueContextActions
  };
}

function createLibraryPanelProps(
  getLibraryContextActions: (ids: string[]) => MenuActionItem[]
): WorkspacePanelProps {
  return {
    items: [],
    collectionsReady: false,
    selectedIds: [],
    selectionAnchorId: null,
    playingId: null,
    panelTitle: 'Library',
    regionLabel: 'Library',
    layout: 'columns',
    showShuffleControl: false,
    showRepeatControl: false,
    showSearchControl: true,
    getContextMenuActions: getLibraryContextActions
  };
}

function createInitialState(
  getQueueContextActions: (ids: string[]) => MenuActionItem[],
  getLibraryContextActions: (ids: string[]) => MenuActionItem[]
): WorkspaceShellState {
  const savedPanelState = workspacePanelState.getSnapshot();
  const logicalVisiblePanels = getVisibleWorkspacePanels(savedPanelState, false);
  const responsivePanels = resolveResponsiveWorkspacePanels(0, logicalVisiblePanels);
  const visibleWorkspacePanels = responsivePanels.visiblePanels;

  return {
    activeCollection: savedPanelState.activeCollection,
    activeWorkspaceTab: savedPanelState.activeWorkspaceTab,
    isDetailsPanelVisible: isWorkspaceTabOpen(savedPanelState, 'details'),
    isLyricsPanelVisible: isWorkspaceTabOpen(savedPanelState, 'lyrics'),
    isPatternsPanelVisible: isWorkspaceTabOpen(savedPanelState, 'patterns'),
    isRightPanelVisible: logicalVisiblePanels.includes('right'),
    isCompactWorkspace: responsivePanels.collapsedPanels.length > 0 && visibleWorkspacePanels.length === 1,
    isResizing: false,
    collapsedWorkspacePanels: responsivePanels.collapsedPanels,
    widePanelWidths: resolveWidePanelWidths(workspacePanelLayout.getSnapshot(), 0, {
      visiblePanels: visibleWorkspacePanels
    }),
    visibleWorkspacePanels,
    workspacePanels: buildWorkspacePanels(
      savedPanelState,
      logicalVisiblePanels,
      visibleWorkspacePanels,
      responsivePanels.collapsedPanels
    ),
    workspaceTabs: buildWorkspaceTabs(savedPanelState),
    queueJumpRequest: null,
    libraryGroupRequest: null,
    queuePanelProps: createQueuePanelProps(getQueueContextActions),
    libraryPanelProps: createLibraryPanelProps(getLibraryContextActions),
    upNextItems: null,
    playingCoreFacts: null,
    playingCoreFavoriteItemId: null
  };
}

export function createWorkspaceShellController({
  getQueueContextActions,
  getLibraryContextActions,
  collectionSelection
}: CreateWorkspaceShellControllerOptions) {
  let panelLayout = workspacePanelLayout.getSnapshot();
  let savedPanelState = workspacePanelState.getSnapshot();
  let resizeState: PanelResizeState | null = null;
  let lastInputs: WorkspaceShellInputs | null = null;
  // Flag-gated core queue/library feeds (A2 shell cutover, part 1: read). Non-null
  // while a live profile binding publishes snapshots; the panels then
  // render core rows instead of the legacy collections. Multiplayer clients keep
  // their remote feed through the `readOnly` gate below.
  let coreQueueItems: TrackItem[] | null = null;
  let coreUpNextItems: TrackItem[] | null = null;
  let coreLibraryItems: TrackItem[] | null = null;
  let coreFavoriteItems: TrackItem[] | null = null;
  // Live scan observation behind the flag (A2 scan visibility). The library
  // header renders progress/failure from it; cleared with the feeds on
  // binding loss so a stale scan never sticks to the panel.
  let coreScanState: CoreScanObservation | null = null;
  // Token of the picker-triggered scan started from this realm, paired with
  // its root. The header offers cancel only while the live observation still
  // shows that same root scanning (a finished, failed, or foreign scan is
  // never cancelled with a stale token); cleared with the feeds on binding
  // loss. Mirrors the inspector single-token behavior.
  let coreScanToken: { token: string; root: number } | null = null;
  // Raw snapshot rows behind the mapped feeds above: the playing-track facts
  // join (occurrence -> source key -> catalog media) needs source keys and
  // facts the display items drop. Retained alongside the mapped feeds and
  // cleared with them on binding loss.
  let coreQueueSnapshotRows: QueueSnapshotRow[] | null = null;
  let coreCatalogSnapshotRows: CatalogSnapshotRow[] | null = null;
  // Flag-gated core selection (A2 shell cutover, part 3: selection). Legacy
  // stores resolve selection against their own (empty-in-flag-mode) item
  // lists, so single clicks never stick and select-all stays empty behind the
  // flag. While a core feed drives a panel, selection resolves against the
  // core items here instead; the favorites view keeps its legacy selection
  // until its own slice follows. Session-local: reset on binding loss.
  let coreQueueSelection: TrackSelection = { ...emptySelection };
  let coreLibrarySelection: TrackSelection = { ...emptySelection };
  let coreFavoritesSelection: TrackSelection = { ...emptySelection };
  // Catalog page freshness behind the flag (A2 shell cutover, catalog
  // foundation). Nothing else in the main realm issues catalog pages — the
  // inspector queries from its own realm — so without a refresh driver the
  // core library/favorites panels, now-playing facts, and catalog-joined
  // appends would stay empty behind the flag. Tracks the last catalog
  // revision a refresh was issued for; edge-triggered, so steady snapshots
  // never re-fire and a failed refresh retries on the next revision.
  let lastCatalogRefreshRevision: number | null = null;
  let catalogRefreshInFlight = false;
  let unsubscribeFlaggedQueue: (() => void) | null = null;
  let state = createInitialState(getQueueContextActions, getLibraryContextActions);
  let libraryGroupRequestToken = 0;
  const store = writable(state);

  function publishState(): void {
    store.set(state);
  }

  function isSameSavedPanelState(
    a: WorkspacePanelStateSettings,
    b: WorkspacePanelStateSettings
  ): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function persistPanelState(nextPanelState: WorkspacePanelStateSettings): void {
    const normalizedPanelState = normalizePanelActivity(nextPanelState);

    if (isSameSavedPanelState(savedPanelState, normalizedPanelState)) {
      return;
    }

    savedPanelState = workspacePanelState.set(normalizedPanelState);
    recomputeDerivedState();
  }

  function applySavedPanelState(nextPanelState: WorkspacePanelStateSettings): void {
    savedPanelState = nextPanelState;
    recomputeDerivedState();
  }

  function getCollectionStore(collection: WorkspaceCollection): TrackCollectionStore {
    return collection === 'library' ? libraryStore : queueStore;
  }

  function getSelectionIds(collection: WorkspaceCollection): string[] {
    if (isCoreCollectionActive(collection)) {
      return coreSelectionFor(collection).ids;
    }
    if (!lastInputs) {
      return [];
    }

    return collection === 'library' ? lastInputs.librarySelectionIds : lastInputs.queueSelectionIds;
  }

  /** True while the panel renders core rows (flag live, snapshot landed, not remote). */
  function isCoreCollectionActive(collection: WorkspaceCollection): boolean {
    if (!lastInputs || lastInputs.readOnly) return false;
    return collection === 'queue' ? coreQueueItems !== null : coreLibraryItems !== null;
  }

  function coreItemsFor(collection: WorkspaceCollection): TrackItem[] {
    if (collection === 'queue') return coreQueueItems ?? [];
    return coreLibraryItems ?? [];
  }

  function coreSelectionFor(collection: WorkspaceCollection): TrackSelection {
    return collection === 'queue' ? coreQueueSelection : coreLibrarySelection;
  }

  /** True while the favorites view renders core rows (same gate as the feed). */
  function isCoreFavoritesActive(): boolean {
    if (!lastInputs || lastInputs.readOnly) return false;
    return coreFavoriteItems !== null;
  }

  /**
   * Favorite/rating facts for the playing track when it is a core-driven
   * occurrence (now-playing bar read path). Null while the flag is off,
   * read-only, nothing is playing, the playing track is legacy (video), or
   * the occurrence has no catalog media — callers fall back to the legacy
   * favorite join in all of those cases.
   */
  function resolvePlayingCoreFacts(): PlayingCoreFacts | null {
    if (!lastInputs || lastInputs.readOnly) return null;
    const occurrence = lastInputs.playingTrackId
      ? parseCoreDrivenTrackId(lastInputs.playingTrackId)
      : null;
    if (occurrence === null) return null;
    return playingFactsForOccurrence(coreQueueSnapshotRows, coreCatalogSnapshotRows, occurrence);
  }

  /**
   * Favorite-panel id for the playing track when it is a favorited core
   * occurrence (`libzci-media-<media>`). Null while the flag is off,
   * read-only, nothing is playing, the playing track is legacy, unfavorited,
   * or unmapped — callers fall back to the legacy favorite join in all of
   * those cases, so the favorites view keeps its exact legacy highlight.
   */
  function resolvePlayingCoreFavoriteItemId(): string | null {
    const facts = resolvePlayingCoreFacts();
    if (!facts || !facts.favorite) return null;
    return `${LIBRARY_DRIVEN_TRACK_ID_PREFIX}${facts.media}`;
  }

  /**
   * Request the live library collection across pages when its revision moves
   * past the loaded snapshot. One 500-row page would silently drop tracks
   * past the first page from panels, search, and grouping; the paged read
   * pushes a single merged page into the shared facade, so the panels
   * refresh from observation. Fires at most once per revision (plus one
   * re-check after an in-flight refresh settles, for mutations that landed
   * mid-flight); a failed refresh warns and retries on the next revision
   * instead of stalling.
   */
  function maybeRefreshCatalog(catalogRevision: number | null): void {
    if (lastInputs?.readOnly) return;
    if (catalogRevision === null || catalogRevision === lastCatalogRefreshRevision || catalogRefreshInFlight) {
      return;
    }
    const store = getFlaggedProfileStore();
    if (!store) return;
    if ((get(store.observation).catalog?.revision ?? null) === catalogRevision) {
      lastCatalogRefreshRevision = catalogRevision;
      return;
    }
    lastCatalogRefreshRevision = catalogRevision;
    catalogRefreshInFlight = true;
    void queryFlaggedCatalogAll(
      {
        collection: 'library',
        search: '',
        sort: 'title',
        descending: false,
        offset: 0,
        limit: CATALOG_QUERY_MAX_PAGE
      },
      catalogRevision
    )
      .catch((error: unknown) => {
        logWarning('library', 'Core catalog refresh failed', { error: String(error) });
      })
      .finally(() => {
        catalogRefreshInFlight = false;
        const latest = getFlaggedProfileStore();
        maybeRefreshCatalog(latest ? get(latest.observation).queue?.catalogRevision ?? null : null);
      });
  }

  function setCoreSelection(collection: WorkspaceCollection, selection: TrackSelection): void {
    if (collection === 'queue') coreQueueSelection = selection;
    else coreLibrarySelection = selection;
  }

  function clearSelection(collection: WorkspaceCollection): void {
    if (isCoreCollectionActive(collection)) {
      if (coreSelectionFor(collection).ids.length === 0) {
        return;
      }
      setCoreSelection(collection, { ...emptySelection });
      return;
    }
    if (getSelectionIds(collection).length === 0) {
      return;
    }

    if (collectionSelection) {
      collectionSelection.clear(collection);
      return;
    }

    getCollectionStore(collection).setSelection({
      ids: [],
      anchorId: null,
      focusId: null
    });
  }

  function clearOtherSelection(collection: WorkspaceCollection): void {
    clearSelection(getOtherWorkspaceCollection(collection));
  }

  function updateActiveWorkspaceTab(tab: WorkspaceTab): void {
    const nextPanelState = clonePanelState(savedPanelState);
    const panelId = getWorkspacePanelForTab(nextPanelState, tab);

    if (!isWorkspaceTabOpen(nextPanelState, tab)) {
      nextPanelState.panels[panelId].push(tab);
      nextPanelState.lastPanelByTab[tab] = panelId;
      ensurePanelOpen(nextPanelState, panelId);
    }

    nextPanelState.activeTabsByPanel[panelId] = tab;
    persistPanelState(normalizePanelActivity(nextPanelState, tab));
  }

  function recomputeDerivedState(): void {
    if (!lastInputs) {
      return;
    }

    if (getSelectionIds('queue').length > 0 && getSelectionIds('library').length > 0) {
      clearSelection(getOtherWorkspaceCollection(state.activeCollection));
    }

    const viewportWidth =
      lastInputs.innerWidth > 0
        ? lastInputs.innerWidth
        : typeof window !== 'undefined'
          ? window.innerWidth
          : 0;
    const logicalVisiblePanels = getVisibleWorkspacePanels(
      savedPanelState,
      lastInputs.keepEmptyWorkspacePanelsOpen
    );
    const responsivePanels = resolveResponsiveWorkspacePanels(viewportWidth, logicalVisiblePanels);
    const visibleWorkspacePanels = responsivePanels.visiblePanels;

    if (
      resizeState &&
      (!visibleWorkspacePanels.includes(resizeState.handle.before) ||
        !visibleWorkspacePanels.includes(resizeState.handle.after))
    ) {
      resizeState = null;
    }

    const wideContentWidth = getWideContentWidth(viewportWidth, {
      visiblePanels: visibleWorkspacePanels
    });
    const widePanelWidths = resolveWidePanelWidths(panelLayout, wideContentWidth, {
      visiblePanels: visibleWorkspacePanels
    });

    state = {
      ...state,
      activeCollection: savedPanelState.activeCollection,
      activeWorkspaceTab: savedPanelState.activeWorkspaceTab,
      isDetailsPanelVisible: isWorkspaceTabOpen(savedPanelState, 'details'),
      isLyricsPanelVisible: isWorkspaceTabOpen(savedPanelState, 'lyrics'),
      isPatternsPanelVisible: isWorkspaceTabOpen(savedPanelState, 'patterns'),
      isRightPanelVisible: logicalVisiblePanels.includes('right'),
      isCompactWorkspace:
        responsivePanels.collapsedPanels.length > 0 && visibleWorkspacePanels.length === 1,
      isResizing: Boolean(resizeState),
      collapsedWorkspacePanels: responsivePanels.collapsedPanels,
      widePanelWidths,
      visibleWorkspacePanels,
      workspacePanels: buildWorkspacePanels(
        savedPanelState,
        logicalVisiblePanels,
        visibleWorkspacePanels,
        responsivePanels.collapsedPanels
      ),
      workspaceTabs: buildWorkspaceTabs(savedPanelState),
      queuePanelProps: {
        items: lastInputs.readOnly || coreQueueItems === null ? lastInputs.queueItems : coreQueueItems,
        selectedIds: isCoreCollectionActive('queue') ? coreQueueSelection.ids : lastInputs.queueSelectionIds,
        keyboardActive: savedPanelState.activeCollection === 'queue',
        playingId: lastInputs.playingTrackId,
        jumpToItemRequest: state.queueJumpRequest,
        panelTitle: 'Queue',
        regionLabel: 'Queue',
        shuffleEnabled: lastInputs.shuffleEnabled,
        repeatMode: lastInputs.repeatMode,
        readOnly: lastInputs.readOnly,
        getContextMenuActions: getQueueContextActions
      },
      libraryPanelProps: {
        items: lastInputs.readOnly || coreLibraryItems === null ? lastInputs.libraryItems : coreLibraryItems,
        collectionsReady: lastInputs.collectionsReady,
        selectedIds: isCoreCollectionActive('library') ? coreLibrarySelection.ids : lastInputs.librarySelectionIds,
        keyboardActive: savedPanelState.activeCollection === 'library',
        selectionAnchorId: isCoreCollectionActive('library') ? coreLibrarySelection.anchorId : lastInputs.librarySelectionAnchorId,
        playingId: null,
        favoriteItems: lastInputs.readOnly || coreFavoriteItems === null ? lastInputs.favoriteItems : coreFavoriteItems,
        favoriteSelectedIds: isCoreFavoritesActive() ? coreFavoritesSelection.ids : lastInputs.favoriteSelectionIds,
        favoriteSelectionAnchorId: isCoreFavoritesActive() ? coreFavoritesSelection.anchorId : lastInputs.favoriteSelectionAnchorId,
        favoritePlayingId: resolvePlayingCoreFavoriteItemId() ?? lastInputs.favoritePlayingId,
        panelTitle: 'Library',
        regionLabel: 'Library',
        layout: 'columns',
        showShuffleControl: false,
        showRepeatControl: false,
        showSearchControl: true,
        libraryGroupRequest: state.libraryGroupRequest,
        readOnly: lastInputs.readOnly,
        scanState: lastInputs.readOnly ? null : coreScanState,
        scanCancellable: !lastInputs.readOnly
          && coreScanState?.state === 'scanning'
          && coreScanToken !== null
          && coreScanToken.root === coreScanState.root,
        getContextMenuActions: getLibraryContextActions
      },
      upNextItems: lastInputs.readOnly || coreUpNextItems === null ? null : coreUpNextItems,
      playingCoreFacts: resolvePlayingCoreFacts(),
      playingCoreFavoriteItemId: resolvePlayingCoreFavoriteItemId()
    };
    publishState();
  }

  const unsubscribePanelLayout = workspacePanelLayout.subscribe((value) => {
    panelLayout = value;
    recomputeDerivedState();
  });
  const unsubscribePanelState = workspacePanelState.subscribe((value) => {
    if (isSameSavedPanelState(value, savedPanelState)) {
      savedPanelState = value;
      return;
    }

    applySavedPanelState(value);
  });

  function attachFlaggedQueueFeed(): void {
    if (unsubscribeFlaggedQueue) {
      unsubscribeFlaggedQueue();
      unsubscribeFlaggedQueue = null;
    }
    const store = getFlaggedProfileStore();
    if (!store) {
      if (coreQueueItems !== null || coreLibraryItems !== null || coreFavoriteItems !== null || coreUpNextItems !== null || coreQueueSnapshotRows !== null || coreCatalogSnapshotRows !== null || coreScanState !== null || coreScanToken !== null || lastCatalogRefreshRevision !== null) {
        coreQueueItems = null;
        coreLibraryItems = null;
        coreFavoriteItems = null;
        coreUpNextItems = null;
        coreQueueSnapshotRows = null;
        coreCatalogSnapshotRows = null;
        coreScanState = null;
        coreScanToken = null;
        lastCatalogRefreshRevision = null;
        catalogRefreshInFlight = false;
        coreQueueSelection = { ...emptySelection };
        coreLibrarySelection = { ...emptySelection };
        coreFavoritesSelection = { ...emptySelection };
        recomputeDerivedState();
      }
      return;
    }
    unsubscribeFlaggedQueue = store.observation.subscribe((observation) => {
      // No snapshot yet: keep the legacy feed until the first one
      // lands (an empty core queue/library maps to empty items, never legacy).
      const next = observation.queue ? toQueuePanelItems(observation.queue.rows, observation.catalog?.rows ?? null) : null;
      coreQueueItems = next;
      coreQueueSnapshotRows = observation.queue?.rows ?? null;
      coreCatalogSnapshotRows = observation.catalog?.rows ?? null;
      coreUpNextItems = observation.queue ? toUpNextPanelItems(observation.queue.upNext, observation.queue.rows, observation.catalog?.rows ?? null) : null;
      coreLibraryItems = observation.catalog ? toLibraryPanelItems(observation.catalog.rows) : null;
      coreFavoriteItems = observation.catalog ? toFavoritesPanelItems(observation.catalog.rows) : null;
      coreScanState = observation.scan ?? null;
      if (coreScanToken !== null && (observation.scan?.state !== 'scanning' || observation.scan.root !== coreScanToken.root)) {
        coreScanToken = null;
      }
      maybeRefreshCatalog(observation.queue?.catalogRevision ?? null);
      recomputeDerivedState();
    });
  }

  attachFlaggedQueueFeed();
  const detachFlaggedQueueFeed = onFlaggedBindingChange(() => {
    attachFlaggedQueueFeed();
  });

  return {
    subscribe: store.subscribe,
    getSnapshot(): WorkspaceShellState {
      return state;
    },
    sync(inputs: WorkspaceShellInputs): void {
      lastInputs = inputs;
      recomputeDerivedState();
    },
    syncQueueItems(queueItems: TrackItem[]): void {
      if (!lastInputs || lastInputs.queueItems === queueItems) {
        return;
      }

      lastInputs = { ...lastInputs, queueItems };
      recomputeDerivedState();
    },
    noteScanToken(token: string, root: number): void {
      if (lastInputs?.readOnly) {
        return;
      }

      if (typeof token !== 'string' || token.length === 0 || !Number.isSafeInteger(root) || root <= 0) {
        return;
      }

      coreScanToken = { token, root };
      recomputeDerivedState();
    },
    cancelScan(): void {
      const pending = coreScanToken;
      const store = getFlaggedProfileStore();

      if (lastInputs?.readOnly || !pending || !store) {
        coreScanToken = null;
        recomputeDerivedState();
        return;
      }

      coreScanToken = null;
      recomputeDerivedState();
      void cancelFlaggedScan(pending.token).catch((error: unknown) => {
        logWarning('library', 'Core scan cancel failed', { error: String(error) });
      });
    },
    clearSelection,
    selectTrack(
      collection: WorkspaceCollection,
      id: string,
      options?: { range?: boolean; toggle?: boolean; focus?: WorkspaceTabFocusMode }
    ): void {
      const { focus = 'open-and-focus', ...selectionOptions } = options ?? {};
      clearOtherSelection(collection);
      if (focus === 'open-and-focus'
        || (focus === 'focus-only' && isWorkspaceTabOpen(savedPanelState, collection))) {
        updateActiveWorkspaceTab(collection);
      }
      if (isCoreCollectionActive(collection)) {
        setCoreSelection(
          collection,
          resolveSelectSelection(coreItemsFor(collection), coreSelectionFor(collection), id, selectionOptions)
        );
        recomputeDerivedState();
        return;
      }
      if (collectionSelection) {
        collectionSelection.select(collection, id, selectionOptions);
        return;
      }
      getCollectionStore(collection).select(id, selectionOptions);
    },
    setCollectionSelection(collection: WorkspaceCollection, nextSelection: TrackSelection): void {
      clearOtherSelection(collection);
      updateActiveWorkspaceTab(collection);
      if (isCoreCollectionActive(collection)) {
        setCoreSelection(collection, normalizeSelection(coreItemsFor(collection), nextSelection));
        recomputeDerivedState();
        return;
      }
      if (collectionSelection) {
        collectionSelection.set(collection, nextSelection);
        return;
      }
      getCollectionStore(collection).setSelection(nextSelection);
    },
    selectAllTracks(collection: WorkspaceCollection): void {
      clearOtherSelection(collection);
      updateActiveWorkspaceTab(collection);
      if (isCoreCollectionActive(collection)) {
        setCoreSelection(collection, buildSelectAllSelection(coreItemsFor(collection)));
        recomputeDerivedState();
        return;
      }
      if (collectionSelection) {
        collectionSelection.selectAll(collection);
        return;
      }
      getCollectionStore(collection).selectAll();
    },
    isCoreFavoritesActive(): boolean {
      return isCoreFavoritesActive();
    },
    selectFavoriteTrack(
      id: string,
      options?: { range?: boolean; toggle?: boolean }
    ): void {
      if (!isCoreFavoritesActive() || !coreFavoriteItems) return;
      coreFavoritesSelection = resolveSelectSelection(coreFavoriteItems, coreFavoritesSelection, id, options ?? {});
      recomputeDerivedState();
    },
    setFavoriteSelection(nextSelection: TrackSelection): void {
      if (!isCoreFavoritesActive() || !coreFavoriteItems) return;
      coreFavoritesSelection = normalizeSelection(coreFavoriteItems, nextSelection);
      recomputeDerivedState();
    },
    selectAllFavoriteTracks(): void {
      if (!isCoreFavoritesActive() || !coreFavoriteItems) return;
      coreFavoritesSelection = buildSelectAllSelection(coreFavoriteItems);
      recomputeDerivedState();
    },
    focusCollection(collection: WorkspaceCollection): void {
      if (state.activeCollection === collection && state.activeWorkspaceTab === collection) {
        return;
      }

      updateActiveWorkspaceTab(collection);
    },
    setActiveWorkspaceTab(tab: WorkspaceTab): void {
      updateActiveWorkspaceTab(tab);
    },
    showWorkspaceTab(tab: WorkspaceTab, targetPanelId?: WorkspacePanelId): void {
      const nextPanelState = clonePanelState(savedPanelState);
      const panelId =
        targetPanelId ??
        nextPanelState.lastPanelByTab[tab] ??
        getDefaultWorkspacePanelForTab(tab);

      if (!nextPanelState.panels[panelId].includes(tab)) {
        for (const existingPanelId of WORKSPACE_PANEL_IDS) {
          nextPanelState.panels[existingPanelId] = nextPanelState.panels[existingPanelId].filter(
            (panelTab) => panelTab !== tab
          );
        }

        nextPanelState.panels[panelId].push(tab);
      }

      nextPanelState.lastPanelByTab[tab] = panelId;
      nextPanelState.activeTabsByPanel[panelId] = tab;
      ensurePanelOpen(nextPanelState, panelId);

      if (!nextPanelState.tabbedTabOrder.includes(tab)) {
        nextPanelState.tabbedTabOrder.push(tab);
      }

      persistPanelState(normalizePanelActivity(nextPanelState, tab));
    },
    closeWorkspaceTab(tab: WorkspaceTab): void {
      if (!isWorkspaceTabOpen(savedPanelState, tab)) {
        return;
      }

      const nextPanelState = clonePanelState(savedPanelState);
      const panelId = getWorkspacePanelForTab(nextPanelState, tab);
      const tabIndex = nextPanelState.panels[panelId].indexOf(tab);

      nextPanelState.panels[panelId] = nextPanelState.panels[panelId].filter(
        (panelTab) => panelTab !== tab
      );
      nextPanelState.tabbedTabOrder = nextPanelState.tabbedTabOrder.filter(
        (panelTab) => panelTab !== tab
      );
      nextPanelState.lastPanelByTab[tab] = panelId;
      nextPanelState.activeTabsByPanel[panelId] =
        nextPanelState.panels[panelId][Math.min(tabIndex, nextPanelState.panels[panelId].length - 1)] ??
        null;

      collapseEmptyPanels(
        nextPanelState,
        lastInputs?.keepEmptyWorkspacePanelsOpen === true
      );

      persistPanelState(normalizePanelActivity(nextPanelState));
    },
    moveWorkspaceTab(detail: WorkspaceTabMoveDetail): void {
      if (!isWorkspaceTabOpen(savedPanelState, detail.tabId) || !detail.targetPanelId) {
        return;
      }

      if (
        state.collapsedWorkspacePanels.length > 0 &&
        detail.sourcePanelId === 'center' &&
        detail.targetPanelId === 'center'
      ) {
        this.moveTabbedWorkspaceTab(detail);
        return;
      }

      const nextPanelState = clonePanelState(savedPanelState);
      const sourcePanelId = getWorkspacePanelForTab(nextPanelState, detail.tabId);
      const targetPanelId = detail.targetPanelId;

      if (
        sourcePanelId === targetPanelId &&
        detail.targetTabId === detail.tabId &&
        detail.position !== 'end'
      ) {
        return;
      }

      nextPanelState.panels = moveDockTab(nextPanelState.panels, WORKSPACE_PANEL_IDS, {
        tabId: detail.tabId,
        sourceZoneId: sourcePanelId,
        targetZoneId: targetPanelId,
        targetTabId: detail.targetTabId,
        position: detail.position
      });
      nextPanelState.activeTabsByPanel[targetPanelId] = detail.tabId;
      nextPanelState.lastPanelByTab[detail.tabId] = targetPanelId;
      ensurePanelOpen(nextPanelState, targetPanelId);
      collapseEmptyPanels(
        nextPanelState,
        lastInputs?.keepEmptyWorkspacePanelsOpen === true
      );

      persistPanelState(normalizePanelActivity(nextPanelState, detail.tabId));
    },
    moveTabbedWorkspaceTab(detail: WorkspaceTabMoveDetail): void {
      if (!isWorkspaceTabOpen(savedPanelState, detail.tabId)) {
        return;
      }

      const nextPanelState = clonePanelState(savedPanelState);
      const order = normalizeTabbedOrder(nextPanelState).filter((tab) => tab !== detail.tabId);
      let insertIndex = order.length;

      if (detail.targetTabId && detail.targetTabId !== detail.tabId) {
        const targetIndex = order.indexOf(detail.targetTabId);

        if (targetIndex >= 0) {
          insertIndex = detail.position === 'before' ? targetIndex : targetIndex + 1;
        }
      }

      order.splice(insertIndex, 0, detail.tabId);
      nextPanelState.tabbedTabOrder = order;
      persistPanelState(normalizePanelActivity(nextPanelState, detail.tabId));
    },
    showQueueTrack(id: string): void {
      this.showWorkspaceTab('queue');
      this.selectTrack('queue', id);
      state = {
        ...state,
        queueJumpRequest: {
          id,
          token: (state.queueJumpRequest?.token ?? 0) + 1
        }
      };
      publishState();
    },
    showLibraryGroup(target: Omit<WorkspaceLibraryGroupRequest, 'token'>): void {
      libraryGroupRequestToken += 1;
      state = {
        ...state,
        libraryGroupRequest: {
          ...target,
          token: libraryGroupRequestToken
        }
      };
      recomputeDerivedState();
      libraryViewSettings.setActiveView(target.view);
      this.showWorkspaceTab('library');
      recomputeDerivedState();
    },
    clearLibraryGroupRequest(token: number): void {
      if (state.libraryGroupRequest?.token !== token) return;
      state = { ...state, libraryGroupRequest: null };
      recomputeDerivedState();
    },
    showTrackDetails(): void {
      this.showWorkspaceTab('details');
    },
    closeTrackDetails(): void {
      this.closeWorkspaceTab('details');
    },
    showTrackLyrics(): void {
      this.showWorkspaceTab('lyrics');
    },
    closeTrackLyrics(): void {
      this.closeWorkspaceTab('lyrics');
    },
    beginPanelResize(event: PointerEvent, handle: WorkspaceResizeHandle): void {
      if (
        !state.visibleWorkspacePanels.includes(handle.before) ||
        !state.visibleWorkspacePanels.includes(handle.after)
      ) {
        return;
      }

      event.preventDefault();
      resizeState = {
        handle,
        startX: event.clientX,
        startLayout: panelLayout,
        visiblePanels: [...state.visibleWorkspacePanels]
      };
      recomputeDerivedState();
    },
    handleWideWorkspaceResizeStart(detail: {
      event: PointerEvent;
      handle: WorkspaceResizeHandle;
    }): void {
      this.beginPanelResize(detail.event, detail.handle);
    },
    handlePanelResizeMove(event: PointerEvent): void {
      if (!resizeState || !lastInputs) {
        return;
      }

      const viewportWidth =
        lastInputs.innerWidth > 0
          ? lastInputs.innerWidth
          : typeof window !== 'undefined'
            ? window.innerWidth
            : 0;
      const wideContentWidth = getWideContentWidth(viewportWidth, {
        visiblePanels: resizeState.visiblePanels
      });

      workspacePanelLayout.set(
        resolveResizedPanelLayout({
          handle: resizeState.handle,
          startLayout: resizeState.startLayout,
          delta: event.clientX - resizeState.startX,
          contentWidth: wideContentWidth,
          visiblePanels: resizeState.visiblePanels
        })
      );
    },
    endPanelResize(): void {
      if (!resizeState) {
        return;
      }

      resizeState = null;
      recomputeDerivedState();
    },
    destroy(): void {
      unsubscribePanelLayout();
      unsubscribePanelState();
      if (unsubscribeFlaggedQueue) unsubscribeFlaggedQueue();
      detachFlaggedQueueFeed();
    }
  };
}
