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
import { createProfileBinding, isProfileBindingEnabled } from '$lib/services/libzci/profile-binding';
import { createElectedProfileBinding, type ElectedBinding } from '$lib/services/libzci/elected-binding';
import { spawnProfileOwnerWorker } from '$lib/services/libzci/profile-owner';
import type { ProfileBinding } from '$lib/services/libzci/profile-binding';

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
// Behind the flag, the elected binding holds one Web Lock per profile so two
// documents cannot split-brain OPFS/SQLite; only the elected owner spawns the
// worker, followers fail fast until request forwarding lands. When election
// APIs are unavailable, fall back to the direct binding (today's behavior).
type FlaggedBinding = ElectedBinding | ProfileBinding | null;
let flaggedBinding: FlaggedBinding = null;
if (isProfileBindingEnabled()) {
  const locks = (navigator as Navigator & { locks?: { request: (...args: never[]) => Promise<void> } }).locks;
  const channelAvailable = typeof BroadcastChannel !== 'undefined';
  if (locks && channelAvailable) {
    void createElectedProfileBinding({
      profile: 'default',
      createChannel: (name) => {
        const channel = new BroadcastChannel(name);
        return {
          postMessage: (message: unknown) => channel.postMessage(message),
          set onmessage(handler: ((message: unknown) => void) | null) {
            channel.onmessage = handler ? (event) => handler(event.data) : null;
          },
          close: () => channel.close()
        };
      },
      locks: locks as never,
      spawnWorker: (name) => spawnProfileOwnerWorker(name),
      onError: (error) => console.error('libzci profile binding failed.', error)
    })
      .then((binding) => {
        flaggedBinding = binding;
      })
      .catch((error) => {
        console.error('libzci elected binding failed; falling back to direct binding.', error);
        try {
          flaggedBinding = createProfileBinding('default');
        } catch (fallbackError) {
          console.error('libzci profile binding failed.', fallbackError);
        }
      });
  } else {
    try {
      flaggedBinding = createProfileBinding('default');
    } catch (error) {
      console.error('libzci profile binding failed.', error);
    }
  }
  addEventListener(
    'pagehide',
    () => {
      try {
        flaggedBinding?.close();
      } catch {
        // Best effort: terminating below still releases local requests.
      }
    },
    { once: true }
  );
}

mount(App, {
  target: document.getElementById('app')!
});

void initializePlatformWindow().then(warmOptionsWindow).catch((error) => {
  console.error('Could not present desktop window.', error);
});
