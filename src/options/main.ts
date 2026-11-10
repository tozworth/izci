import { initializePlatformWindow } from '$platform';
import '@material-symbols/font-400/outlined.css';
import { mount } from 'svelte';
import OptionsApp from './OptionsApp.svelte';
import '$lib/styles/app/menus.css';
import '$lib/styles/options-view.css';
import '../mobile/mobile-options.css';
import { initializeTheme } from '$lib/services/theme';
import { initializePopupWindowSizePersistence } from '$lib/services/popup-window-state';
import { initializeScrollbarVisibility } from '$lib/services/scrollbar-visibility';
import { initializeLocalization } from '$lib/i18n';
import { registerAppServiceWorker } from '$lib/services/pwa-updates';
import { initializeMobileDocument } from '../mobile/mobile-device';
import { initLogging } from '$lib/services/logging';
import { setupFlaggedRealmBinding } from '$lib/services/libzci/realm-binding';

if (import.meta.env.PROD) {
  registerAppServiceWorker();
}

initializeTheme();
initializeMobileDocument();
initializeScrollbarVisibility();
initializeLocalization();
initLogging();
initializePopupWindowSizePersistence('options');

// Join the flag-gated profile election when the opener carried
// `?libzci-profile=1`: second documents follow the main-window owner instead
// of booting flag-off. No-op without the flag.
setupFlaggedRealmBinding();

mount(OptionsApp, {
  target: document.getElementById('app')!
});

void initializePlatformWindow().catch((error) => {
  console.error('Could not present window.', error);
});
