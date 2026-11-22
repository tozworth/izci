import type { PresetIcon } from '$lib/utils/preset-icons';
import type { NativeFileReference } from '$lib/services/platform-files-types';

export const STREAM_EXTENSIONS = ['mp3', 'wav', 'flac', 'ogg', 'opus'] as const;
export const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'mov', 'webm', 'mkv'] as const;
export const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'avif', 'jxl'] as const;
export const HIVELY_MODULE_EXTENSIONS = ['ahx', 'hvl'] as const;
export const MODULE_EXTENSIONS = [
  ...HIVELY_MODULE_EXTENSIONS,
  'mptm',
  'mod',
  's3m',
  'xm',
  'it',
  '667',
  '669',
  'amf',
  'ams',
  'c67',
  'cba',
  'dbm',
  'digi',
  'dmf',
  'dsm',
  'dsym',
  'dtm',
  'etx',
  'far',
  'fc',
  'fc13',
  'fc14',
  'fmt',
  'fst',
  'ftm',
  'imf',
  'ims',
  'ice',
  'j2b',
  'm15',
  'mdl',
  'med',
  'mms',
  'mt2',
  'mtm',
  'mus',
  'nst',
  'okt',
  'plm',
  'psm',
  'pt36',
  'ptm',
  'puma',
  'rtm',
  'sfx',
  'sfx2',
  'smod',
  'st26',
  'stk',
  'stm',
  'stx',
  'stp',
  'symmod',
  'tcb',
  'gmc',
  'gtk',
  'gt2',
  'ult',
  'unic',
  'wow',
  'xmf',
  'gdm',
  'mo3',
  'oxm',
  'umx',
  'xpk',
  'ppm',
  'mmcmp'
] as const;

export type TrackKind = 'stream' | 'module' | 'video' | 'image';
export type PlaybackState = 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';
export type PwaUpdateStatus = 'idle' | 'checking' | 'updating' | 'available' | 'updated' | 'up-to-date' | 'failed';
export type ModuleInterpolationFilter = 1 | 2 | 4 | 8;
export type RepeatMode = 'off' | 'one' | 'all';
export type PlaybackRestoreMode = 'disabled' | 'position' | 'position-and-state';
export type PlaybackTransitionMode = 'none' | 'fadeout' | 'crossfade';
export type SortDirection = 'asc' | 'desc';
export type LibraryColumnId =
  | 'title'
  | 'artist'
  | 'album'
  | 'discAndTrack'
  | 'folder'
  | 'format'
  | 'duration'
  | 'rating'
  | 'plays'
  | 'lastPlayed'
  | 'year'
  | 'bitrate'
  | 'fileSize';
export type LibraryViewId = 'favorites' | 'ratings' | 'allMedia' | 'songs' | 'images' | 'videos' | 'artists' | 'albums' | 'genres' | 'years' | 'formats' | 'folders';
export type LibraryGroupViewId = Exclude<LibraryViewId, 'favorites' | 'ratings' | 'allMedia' | 'songs' | 'images' | 'videos'>;
export type ColorTheme =
  | 'pale'
  | 'accented'
  | 'lights-out'
  | 'solarized'
  | 'nordic'
  | 'gruvbox'
  | 'dracula'
  | 'ember'
  | 'synthwave'
  | 'chameleon';
export type ColorScheme = 'light' | 'dark';
export type ColorThemeMode = 'system' | ColorScheme;
export type BackdropZoneId = 'left' | 'center' | 'right' | 'player' | 'nowPlaying';
export type BackdropZoneEffect = 'none' | 'artwork' | 'visualizer' | 'both';
export type BackdropZoneSettings = Record<BackdropZoneId, BackdropZoneEffect>;
export interface BackdropZoneArtworkSettings {
  blur: number;
  brightness: number;
}
export type BackdropZoneArtworkSettingsMap = Record<BackdropZoneId, BackdropZoneArtworkSettings>;
export type VisualizerStyle = 'wave' | 'bars' | 'mirror' | 'blocks' | 'triangles' | 'milkdrop';
export type VisualizerColorSource = 'theme' | 'artwork';
export type LyricsDisplayStyle = 'plain' | 'timestamped' | 'theater';
export type LyricsFontSizeSettings = Record<LyricsDisplayStyle, number>;
export type WorkspaceCollection = 'queue' | 'library';
export type WorkspaceTab = WorkspaceCollection | 'details' | 'lyrics' | 'patterns' | 'visualizer' | 'media' | 'chat';
export type WorkspaceTabFocusMode = 'off' | 'focus-only' | 'open-and-focus';
export type MediaTabKind = 'video' | 'image';
export type ContextualWorkspaceTab = Extract<WorkspaceTab, 'lyrics' | 'patterns'>;
export type ContextualTabAutomation = 'manual' | 'open' | 'open-close';
export type ContextualTabSettings = Record<ContextualWorkspaceTab, ContextualTabAutomation>;
export type WorkspacePanelId = 'left' | 'center' | 'right';
export const WORKSPACE_TABS: WorkspaceTab[] = [
  'queue',
  'library',
  'details',
  'lyrics',
  'patterns',
  'visualizer',
  'media',
  'chat'
];
export const WORKSPACE_PANEL_IDS: WorkspacePanelId[] = ['left', 'center', 'right'];
export interface WorkspaceResizeHandle {
  before: WorkspacePanelId;
  after: WorkspacePanelId;
}
export type ReplayGainMode = 'off' | 'track' | 'album';
export type RafAutoAmpMode = 'off' | 'reduce' | 'increase' | 'dynamic';
export type RafEffectType = 'auto-amp' | 'graphic-eq' | 'stereo-width' | 'crystalizer' | 'sloptimizer' | 'reverb' | 'pitch' | 'heat';
export type PatternRowNumberBase = 'hex' | 'decimal';
export type PatternColorScheme = 'conventional' | 'theme' | 'monochrome';

export interface PatternViewerSettings {
  fontSize: number;
  rowHeight: number;
  channelWidth: number;
  rowNumberBase: PatternRowNumberBase;
  colorScheme: PatternColorScheme;
  followPlayback: boolean;
  alwaysCenterActiveRow: boolean;
  smoothScroll: boolean;
  showChannelNames: boolean;
  highlightBeatRows: boolean;
}

interface ModulePatternOrder {
  name: string;
  pat: number;
}

interface ModulePattern {
  name: string;
  rows: string[][];
}

export interface ModulePatternSong {
  channels: string[];
  instruments: string[];
  samples: string[];
  orders: ModulePatternOrder[];
  patterns: ModulePattern[];
  numSubsongs: number;
  /** Transient pattern-entry times for the selected subsong, in playback order. */
  patternStartTimes?: number[];
}

export interface ModulePatternSnapshot {
  trackId: string | null;
  song: ModulePatternSong | null;
  order: number;
  pattern: number;
  row: number;
}

interface RafEffectBase {
  id: string;
  enabled: boolean;
  displayName?: string;
  /** Rack-level dry/wet balance for this effect, 0 (dry) to 100 (fully wet). Distinct from the Reverb effect's internal `mix`. */
  dryWet: number;
}

export interface RafAutoAmpSettings extends RafEffectBase {
  type: 'auto-amp';
  gainDb: number;
  mode: RafAutoAmpMode;
  targetDb: number;
  maximumReductionDb: number;
  maximumBoostDb: number;
  peakHoldSeconds: number;
  recoveryDbPerSecond: number;
  lookaheadMs: number;
}

export interface RafGraphicEqSettings extends RafEffectBase {
  type: 'graphic-eq';
  preampDb: number;
  bandGainsDb: number[];
}

export interface RafStereoWidthSettings extends RafEffectBase {
  type: 'stereo-width';
  widthDb: number;
}

export interface RafCrystalizerSettings extends RafEffectBase {
  type: 'crystalizer';
  bandIntensities: number[];
  bandMuted: boolean[];
  bandBypassed: boolean[];
}

export interface RafSloptimizerSettings extends RafEffectBase {
  type: 'sloptimizer';
  advanced: boolean;
  slop: number;
  customized: boolean;
  lowLiftDb: number;
  midLiftDb: number;
  highLiftDb: number;
  lowCrossoverHz: number;
  highCrossoverHz: number;
  density: number;
  speed: number;
  upwardRatio: number;
  upwardThresholdDb: number;
  upwardMaximumBoostDb: number;
  ceilingDb: number;
  /** Process mid and side separately, the side with its own Slop amount. */
  midSide: boolean;
  sideSlop: number;
}

export interface RafReverbSettings extends RafEffectBase {
  type: 'reverb';
  mix: number;
  roomSize: number;
  decaySeconds: number;
  preDelayMs: number;
  dampingHz: number;
}

export type RafPitchQuality = 'low-latency' | 'high-quality';

export interface RafPitchSettings extends RafEffectBase {
  type: 'pitch';
  semitones: number;
  /** Fine tune on top of `semitones`; the total shift stays within an octave. */
  cents: number;
  quality: RafPitchQuality;
  /** 0-100: how readily transients are re-anchored (sharp) instead of phase-locked (smooth). */
  sharpness: number;
  preserveFormants: boolean;
}

export interface RafHeatSettings extends RafEffectBase {
  type: 'heat';
  driveDb: number;
  outputDb: number;
  colorDb: number;
  asymmetry: number;
}

export type RafEffectSettings =
  | RafAutoAmpSettings
  | RafGraphicEqSettings
  | RafStereoWidthSettings
  | RafCrystalizerSettings
  | RafSloptimizerSettings
  | RafReverbSettings
  | RafPitchSettings
  | RafHeatSettings;

export interface RafRackSettings {
  enabled: boolean;
  effects: RafEffectSettings[];
}

export interface RafPresetSettings {
  effects: RafEffectSettings[];
}

export interface RafPreset {
  id: string;
  name: string;
  color?: LoadoutColor;
  icon?: PresetIcon;
  settings: RafPresetSettings;
}

export interface RafPresetState {
  presets: RafPreset[];
  selectedPresetId: string | null;
}

export interface ReplayGainMetadata {
  trackGainDb?: number;
  trackPeak?: number;
  albumGainDb?: number;
  albumPeak?: number;
}

export interface TrackMetadata {
  title?: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  genre?: string;
  year?: string;
  trackNumber?: string;
  discNumber?: string;
  composer?: string;
  embeddedMetadataLoaded?: boolean;
  trackerType?: string;
  originalType?: string;
  message?: string;
  duration?: number;
  bitrate?: number;
  channels?: number;
  tracks?: number;
  patterns?: number;
  instruments?: number;
  orders?: number;
  subsongs?: number;
  subsongNames?: string[];
  rows?: number;
  sampleRate?: number;
  width?: number;
  height?: number;
  playCount?: number;
  /** Epoch ms of the last time this track accrued a play. */
  lastPlayed?: number;
  replayGain?: ReplayGainMetadata;
}

export type ModuleRamping = 'off' | 'short' | 'normal' | 'long';

export interface ModulePlaybackSettings {
  repeatCount: number;
  stereoSeparation: number;
  panStrength: number;
  interpolationFilter: ModuleInterpolationFilter;
  ramping: ModuleRamping;
  hivelyRampingMs: number;
  tempoFactor: number;
  pitchFactor: number;
}

export interface MetadataSettings {
  inferFromFilename: boolean;
  playCountThresholdSeconds: number;
}

export interface TrackSettings {
  folderNestingLimit: number;
  verifyAddedFiles: boolean;
  deduplicateQueue: boolean;
  associatedFileAction: 'add' | 'replace';
  showFavoriteToggleInPlayerBar: boolean;
  enableRatings: boolean;
}

export interface MultiplayerSettings {
  multiplayerSignaling: 'builtin' | 'external';
  multiplayerBuiltinPort: number;
  multiplayerBuiltinPublicUrl: string;
  multiplayerBuiltinUpnp: boolean;
  multiplayerBuiltinIceUrls: string;
  multiplayerBuiltinAllowedOrigins: string;
  multiplayer: boolean;
  izciName: string;
  multiplayerServerEndpoint: string;
  multiplayerServerNoticeVersion: number;
  multiplayerServerForceRelay: boolean;
  multiplayerServerIceAck: string;
  multiplayerMotd: string;
  multiplayerChatHistoryLines: number;
  multiplayerWaitForClients: boolean;
  multiplayerSynchronizedPlayback: boolean;
  multiplayerSyncLeadTimeMs: number;
  multiplayerRestoreLastSession: boolean;
  multiplayerFreeplay: boolean;
  multiplayerStreamAudio: boolean;
  multiplayerFileTransferLimitMiB: number;
  multiplayerOpusBitrateKbps: number;
  multiplayerAudioBufferMs: number;
  multiplayerRenderCacheLimitMiB: number;
  multiplayerRenderDiskCacheEnabled: boolean;
  multiplayerRenderDiskCacheLimitMiB: number;
  multiplayerMaxListeners: number;
}

export interface LyricsSettings {
  displayStyle: LyricsDisplayStyle;
  autoScroll: boolean;
  fontSizes: LyricsFontSizeSettings;
  theaterDowntimeDots: boolean;
  theaterDowntimeThresholdSeconds: number;
  theaterSmoothScroll: boolean;
  autoTheaterInNowPlaying: boolean;
  autoFocusInNowPlaying: boolean;
}

export type LibraryNavigationStyle = 'tabbed' | 'list';

export interface AppearanceSettings {
  colorThemeMode: ColorThemeMode;
  lightColorTheme: ColorTheme;
  darkColorTheme: ColorTheme;
  accentedHue: number;
  accentedSaturation: number;
  chameleonHue: number;
  chameleonSaturation: number;
  synthwaveBackgroundBrightness: number;
  useArtworkPlayerColors: boolean;
  useNowPlayingArtworkPlayerColors: boolean;
  compactPlayerBar: boolean;
  libraryNavigationStyle: LibraryNavigationStyle;
  keepLibraryColumnsVisibleInNarrowLayout: boolean;
  keepEmptyWorkspacePanelsOpen: boolean;
  collapseSingleTabWorkspaceBar: boolean;
  alwaysShowUpNext: boolean;
  showLibraryAlbumArtworkBackdrop: boolean;
  showIdlePlayerQuips: boolean;
  fontFamily: string;
  backdropZones: BackdropZoneSettings;
  backdropZoneArtwork: BackdropZoneArtworkSettingsMap;
  contextualTabs: ContextualTabSettings;
  lyrics: LyricsSettings;
  nowPlayingViewActive: boolean;
  autoNowPlayingOnMaximized: boolean;
  nowPlayingPanelAutoHideDelaySeconds: number;
  nowPlayingFlyoutTransparency: number;
  showMultiplayerFloaters: boolean;
  multiplayerFloaterSize: number;
  multiplayerFloaterMotion: number;
  showTrackTitleInWindowTitle: boolean;
}

export interface PlaybackSettings {
  playbackRate: number;
  trueSpeed: boolean;
  restartCurrentTrackOnPrevious: boolean;
  focusQueueOnTrackChange: WorkspaceTabFocusMode;
  patternAwareSeek: boolean;
  transitionMode: PlaybackTransitionMode;
  gaplessPlayback: boolean;
  fadeDurationSeconds: number;
  manualTrackChangeFadePercent: number;
  logarithmicVolume: boolean;
  replayGainMode: ReplayGainMode;
  replayGainPreampDb: number;
  restoreMode: PlaybackRestoreMode;
  rememberProgressDurationIndex: number;
  enableRaf: boolean;
  showRafToggleInPlayerBar: boolean;
  keepRafActiveAfterPause: boolean;
  stopAfterTrack: boolean;
}

export interface VisualizerSettings {
  style: VisualizerStyle;
  colorSource: VisualizerColorSource;
  postRaf: boolean;
  height: number;
  transparency: number;
  frameRateLimit: number;
  normalizationStrength: number;
  triangleCount: number;
  triangleMinSize: number;
  triangleMaxSize: number;
  triangleBaseSpeed: number;
  triangleReactiveSpeed: number;
  triangleBeatSensitivity: number;
  triangleSyncOffsetMs: number;
  triangleKickResponse: number;
  triangleSnareResponse: number;
  triangleHatResponse: number;
  triangleBackgroundFlash: number;
  triangleBorderWidth: number;
  milkDropPreset: string;
  milkDropCyclePresets: boolean;
  milkDropCycleSeconds: number;
  milkDropBlendSeconds: number;
  milkDropResolution: number;
}

export type LoadoutType = 'file' | 'path' | 'type' | 'tags' | 'preset';
export type LoadoutCategory = 'playback' | 'raf' | 'appearance';
export type LoadoutColor =
  | 'white'
  | 'red'
  | 'orange'
  | 'amber'
  | 'lime'
  | 'green'
  | 'teal'
  | 'cyan'
  | 'blue'
  | 'indigo'
  | 'violet'
  | 'magenta';

export interface LoadoutTrackContext {
  name: string;
  path?: string;
  sourceFolderId?: string;
  extension: string;
  kind: TrackKind;
  size: number;
  lastModified: number;
  metadata?: TrackMetadata;
}

export type LoadoutTarget =
  | { type: 'file'; fileKey: string; fileName?: string }
  | { type: 'path'; folderId: string; folderName: string }
  | { type: 'type'; recognizedType: string }
  | { type: 'tags'; pattern: string }
  | { type: 'preset' };

export interface LoadoutPlaybackSettings {
  playbackRate: number;
  trueSpeed: boolean;
  replayGainMode: ReplayGainMode;
  modules: ModulePlaybackSettings;
}

interface LoadoutRafSettings {
  presetName: string;
  enabled: boolean;
}

export interface LoadoutAppearanceSettings {
  backdropZones: BackdropZoneSettings;
  visualizer: VisualizerSettings;
}

export interface LoadoutSettings {
  playback?: LoadoutPlaybackSettings;
  raf?: LoadoutRafSettings;
  appearance?: LoadoutAppearanceSettings;
}

export interface Loadout {
  id: string;
  name: string;
  color?: LoadoutColor;
  icon?: PresetIcon;
  target: LoadoutTarget;
  settings: LoadoutSettings;
  createdAt: number;
  updatedAt: number;
}

export interface LoadoutState {
  automaticEnabled: boolean;
  loadouts: Loadout[];
}

export interface TrackItem {
  id: string;
  file?: File;
  fileHandle?: FileSystemFileHandle;
  /** Disk-backed desktop association file, restored through the native shell. */
  nativeFile?: NativeFileReference;
  path?: string;
  sourceFolderId?: string;
  name: string;
  extension: string;
  kind: TrackKind;
  size: number;
  lastModified: number;
  objectUrl?: string;
  metadata?: TrackMetadata;
  /** App-owned half-star rating from 0.5 through 5. */
  rating?: number;
  /** Zero-based module subsong selected by a separated queue entry. */
  subsong?: number;
}

export interface TrackSelection {
  ids: string[];
  anchorId: string | null;
  focusId: string | null;
}

export interface PlaybackOptions {
  shuffle: boolean;
  repeatMode: RepeatMode;
}

export interface MenuActionItem {
  id: string;
  label: string;
  description?: string;
  icon?: string;
  iconColor?: string;
  shortcut?: string;
  checked?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
  attention?: boolean;
  /** Optional edit action shown at the trailing edge while the item is hovered. */
  editActionId?: string;
  contextActionId?: string;
  editLabel?: string;
  /** Optional removal action shown at the trailing edge while the item is hovered. */
  removeActionId?: string;
  removeLabel?: string;
  removeIcon?: string;
  children?: MenuActionItem[];
  colorPicker?: { id: string; label: string; color: string; checked?: boolean }[];
  iconPicker?: {
    value?: PresetIcon;
    defaultIcon: string;
    actionPrefix: string;
    color?: string;
  };
  ratingPicker?: {
    value: number;
    actionPrefix: string;
  };
}

export interface WindowMenuGroup {
  id: string;
  label: string;
  items: MenuActionItem[];
  icon?: string;
  application?: boolean;
  attention?: boolean;
}

export type WindowMenuSubtitleTone = 'muted' | 'success' | 'current' | 'warning';

export interface LibraryViewColumnState {
  width: number;
  visible: boolean;
}

export interface LibraryViewSortState {
  columnId: LibraryColumnId;
  direction: SortDirection;
}

export type LibraryBrowserLayout = 'list' | 'grid' | 'gallery';

export interface LibraryViewTableSettings {
  layout: LibraryBrowserLayout;
  tileSize: number;
  order: LibraryColumnId[];
  columns: Record<LibraryColumnId, LibraryViewColumnState>;
  sort: LibraryViewSortState;
}

export interface LibraryViewSettings {
  sidebarWidth: number | null;
  activeView: LibraryViewId;
  views: Record<LibraryViewId, LibraryViewTableSettings>;
  pinnedGroupKeys: Record<LibraryGroupViewId, string[]>;
  visibleViews: LibraryViewId[];
  searchQuery: string;
}

export interface WorkspacePanelLayoutSettings {
  leftFraction: number;
  centerFraction: number;
  rightFraction: number;
}

export type WorkspacePanelTabsSettings = Record<WorkspacePanelId, WorkspaceTab[]>;
export type WorkspacePanelActiveTabsSettings = Record<WorkspacePanelId, WorkspaceTab | null>;
export type WorkspaceTabPanelMemorySettings = Record<WorkspaceTab, WorkspacePanelId>;

export interface WorkspacePanelStateSettings {
  activeWorkspaceTab: WorkspaceTab;
  activeCollection: WorkspaceCollection;
  panels: WorkspacePanelTabsSettings;
  openPanels: WorkspacePanelId[];
  activeTabsByPanel: WorkspacePanelActiveTabsSettings;
  lastPanelByTab: WorkspaceTabPanelMemorySettings;
  tabbedTabOrder: WorkspaceTab[];
}

export interface WorkspaceJumpRequest {
  id: string;
  token: number;
}

export interface WorkspaceLibraryGroupRequest {
  view: LibraryGroupViewId;
  groupKey: string;
  trackId: string;
  token: number;
}

export interface PlaybackSnapshot {
  state: PlaybackState;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  backend: TrackKind | null;
  /** Zero-based active module subsong. Present only for module playback. */
  subsong?: number;
  subsongCount?: number;
  /** Buffered media ranges in seconds ([start, end]); download-ahead backends only. */
  buffered?: Array<[number, number]>;
  error?: string;
}

export type VideoFitMode = 'contain' | 'cover';

export interface VideoSettings {
  autoResizeWindow: boolean;
  autoEnterTheater: boolean;
  fitMode: VideoFitMode;
  imageZoom: number;
}

export type OdaLayout = 'waterfall';

export type OdaBrowserLayout = 'list' | 'grid' | 'gallery';

export type OdaBrowserMedium = 'music' | 'video' | 'image';

export type OdaBrowserLayouts = Record<OdaBrowserMedium, OdaBrowserLayout>;

export type OdaBrowserZoomLevels = Record<OdaBrowserMedium, Record<OdaBrowserLayout, number>>;

export type OdaHoldBackAction = 'none' | 'return-home';

export type OdaBackground = 'none' | 'custom';

export interface OdaSettings {
  /** Ten-foot home layout. Single value today; kept normalized for future layouts. */
  odaLayout: OdaLayout;
  odaEnterFullscreen: boolean;
  odaWrapNavigation: boolean;
  /** Presentation selected independently by each Oda library browser. */
  odaBrowserLayouts: OdaBrowserLayouts;
  /** Bounded item-size step selected independently for each browser/layout pair. */
  odaBrowserZoomLevels: OdaBrowserZoomLevels;
  /** Overscan / safe-area inset in percent of the viewport edge. */
  odaOverscanPercent: number;
  /** Oda shell background source. `custom` uses `odaBackgroundImage`. */
  odaBackground: OdaBackground;
  /** Bounded custom background image as a data URL, or null when none is chosen. */
  odaBackgroundImage: string | null;
  /** Custom background opacity in percent. */
  odaBackgroundOpacity: number;
  /** Multiplayer clients use the host's Oda background when one is available. */
  odaUseHostBackground: boolean;
  /** Idle time before the Oda screensaver starts. Zero disables it. */
  odaScreensaverDelayMinutes: number;
  /** Interval between burn-in-safe text relocations. Zero keeps text stationary. */
  odaScreensaverMoveIntervalMinutes: number;
  odaArrowRepeatInitialDelayMs: number;
  odaArrowRepeatIntervalMs: number;
  odaHoldBackAction: OdaHoldBackAction;
  odaHoldBackThresholdMs: number;
}
