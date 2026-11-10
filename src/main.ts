import { mount } from 'svelte';
import '@material-symbols/font-400/outlined.css';
import App from './App.svelte';
import '$lib/styles/options-view.css';
import './app.css';
import { initializeTheme } from '$lib/services/theme';
import { initializeScrollbarVisibility } from '$lib/services/scrollbar-visibility';
import { registerAppServiceWorker } from '$lib/services/pwa-updates';
import { initializeLocalization } from '$lib/i18n';
import { initializeMobileDocument } from './mobile/mobile-device';
import { initLogging } from '$lib/services/logging';
import './mobile/mobile.css';
import './mobile/mobile-options.css';
import './oda/oda.css';
import { initializePlatformWindow } from '$platform';
import { warmOptionsWindow } from '$lib/services/window-manager';
import { setupFlaggedRealmBinding } from '$lib/services/libzci/realm-binding';
import { startCoreEndedAdvance } from '$lib/services/core-ended-advance';
import { startCoreTransportPlayback } from '$lib/services/core-transport-playback';
import { startCoreTransportPrep } from '$lib/services/core-transport-prep';
import { startIngestShareListener } from '$lib/services/ingest-share';
import { startLegacySettingsSync } from '$lib/services/legacy-settings-sync';
import { startTransportCheckpointSync } from '$lib/services/transport-checkpoint-sync';

if (import.meta.env.PROD) {
  void registerAppServiceWorker().catch(error => console.error('Could not register service worker.', error));
}

initializeTheme();
initializeMobileDocument();
initializeScrollbarVisibility({ overlayVertical: true });
initializeLocalization();
initLogging();

// Live libzci profile owner (A2, profile-only): disabled by default behind
// `?libzci-profile=1` so the worker chunk is emitted without cutting over
// persistence yet. Old queue/library stores remain the truth until cutover.
// The shared realm bootstrap elects one owner per profile (followers forward
// through the election channel) and publishes to the flagged singleton;
// popups opened from a flagged document carry the flag and join as followers.
setupFlaggedRealmBinding();

// Legacy Svelte settings editors stay the live UI: while the flag-gated profile is live,
// every legacy edit maps into the durable core settings row (A2f cutover, no boot push).
startLegacySettingsSync();

// Live transport position follows into the core queue load (checkpoint half of
// the transport loop; the Ended advance stays with the legacy controller).
startTransportCheckpointSync();

// Explicit core navigation (Play/Next/Previous from any realm) materializes
// the new current occurrence into the main transport (play half of the loop),
// while the prep coordinator stages the following occurrence ahead of Ended
// so the handoff can commit it instead of reloading.
// Foreign ingest batches register locally first so the executor can resolve
// them, then nudge a retry for snapshots that arrived before the files.
const coreTransport = startCoreTransportPlayback();
const corePrep = startCoreTransportPrep();
startIngestShareListener({ onRegistered: () => { coreTransport.recheck(); corePrep.recheck(); } });

// Core-driven Ended advances the core queue (legacy yields these tracks);
// the executor above materializes the next occurrence back into transport.
startCoreEndedAdvance();

mount(App, {
  target: document.getElementById('app')!
});

void initializePlatformWindow().then(warmOptionsWindow).catch((error) => {
  console.error('Could not present desktop window.', error);
});
