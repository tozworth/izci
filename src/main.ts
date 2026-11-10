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

mount(App, {
  target: document.getElementById('app')!
});

void initializePlatformWindow().then(warmOptionsWindow).catch((error) => {
  console.error('Could not present desktop window.', error);
});
