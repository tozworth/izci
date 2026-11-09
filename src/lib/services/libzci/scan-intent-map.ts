import { SCAN_MAX_ID, SCAN_MAX_TOKEN } from './scan-roots';

/**
 * Scan-execution intent dispatcher for the A2 Svelte adoption.
 *
 * Library UI starts/cancels/finishes managed scans while core owns them as
 * `begin_scan`/`cancel_scan`/`finish_scan` owner calls (root-id and token
 * validation live in `owner-client.ts` plus the `scan-roots` bounds; launch
 * ordering lives in `scan-launch.ts`; staging budgets live in
 * `scan-batch.ts`). The builders already pin each shape, but scan buttons
 * had no single agreement on which owner call serves which UI action —
 * future wiring could drift on token/root validation or mix manual and
 * launch paths (manual scans preempt the launch queue and supersede live
 * runs worker-side; the document must agree on which call serves which
 * button).
 *
 * - `beginScan` (a managed root id) → `beginScan(root)`;
 * - `cancelScan` (the active scan token) → `cancelScan(token)`;
 * - `finishScan` (a completed scan token) → `finishScan(token)`.
 *
 * Pure: no posting, no enumeration, no workers, no SQL. Validation mirrors
 * the owner-client bounds so malformed intents throw before touching the
 * 32-request table. Not wired into production yet.
 */

export type ScanIntent =
  | { readonly action: 'beginScan'; readonly rootId: number }
  | { readonly action: 'cancelScan'; readonly token: string }
  | { readonly action: 'finishScan'; readonly token: string };

export type ScanCall =
  | { readonly method: 'beginScan'; readonly root: number }
  | { readonly method: 'cancelScan'; readonly token: string }
  | { readonly method: 'finishScan'; readonly token: string };

function checkRootId(rootId: number): void {
  if (!Number.isSafeInteger(rootId) || rootId <= 0 || rootId > SCAN_MAX_ID) {
    throw new Error(`Invalid scan root id: ${String(rootId)}`);
  }
}

function checkToken(token: string): void {
  if (typeof token !== 'string' || token.length === 0 || token.length > SCAN_MAX_TOKEN || token.includes('\0')) {
    throw new Error('Invalid scan token: expected 1..128 chars without NUL');
  }
}

/** Map one scan-execution intent to its validated owner call. */
export function planScanCall(intent: ScanIntent): ScanCall {
  switch (intent.action) {
    case 'beginScan':
      checkRootId(intent.rootId);
      return { method: 'beginScan', root: intent.rootId };
    case 'cancelScan':
      checkToken(intent.token);
      return { method: 'cancelScan', token: intent.token };
    case 'finishScan':
      checkToken(intent.token);
      return { method: 'finishScan', token: intent.token };
    default:
      throw new Error(`Invalid scan intent: ${String((intent as { action?: unknown }).action)}`);
  }
}
