/**
 * Shared async timeout for the A2 Svelte adoption.
 *
 * Owner-channel posts and transport loads have no protocol timeout: a hung
 * worker or stalled engine link would pend forever, freezing queues behind
 * it (every bridge serializes through a tail promise). Racing against a
 * timer converts hangs into visible errors. The timer clears on settle
 * either way, and the wrapped promise's late settlement stays handled so it
 * never surfaces as an unhandled rejection.
 */

/** Race `promise` against a timeout; the timeout rejects, never resolves. */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  const budget = Number.isFinite(ms) && ms >= 0 ? ms : 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const quieted = promise.then(
    (value) => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      return value;
    },
    (error: unknown) => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      throw error;
    }
  );
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timer = null;
      reject(new Error(`${label} timed out after ${budget}ms`));
    }, budget);
  });
  return Promise.race([quieted, timeout]);
}
