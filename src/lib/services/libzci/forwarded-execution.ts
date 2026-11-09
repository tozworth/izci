import type { CoreOwnerClient, OwnerOutgoingMessage } from './owner-client';
import { ownerMessageForForwardedRequest } from './forwarded-request';

/**
 * Owner-side execution of forwarded follower requests.
 *
 * Followers own no worker; the owner document executes their validated
 * `OwnerOutgoingMessage`s through its local worker via
 * `CoreOwnerClient.forward` (which preserves the follower's core `request`
 * id for `WebProfile.request` idempotency) and returns the raw worker result
 * for the election `result` envelope. Followers revalidate per channel in
 * their method continuations, so results pass through unvalidated here.
 * Channel wiring (intercepting `profile:*` election requests) stays future
 * work; this module pins the pure execution without touching channels,
 * workers, or storage.
 */

export type ForwardingOwnerClient = Pick<CoreOwnerClient, 'forward'>;

/** Execute one forwarded `(action, args)` and wrap the outcome for `result`. */
export async function executeForwardedRequest(
  client: ForwardingOwnerClient,
  action: unknown,
  args: unknown
): Promise<{ value?: unknown; error?: string }> {
  try {
    const message = ownerMessageForForwardedRequest(action, args) as OwnerOutgoingMessage;
    const value = await client.forward(message);
    return { value };
  } catch (error) {
    const detail = (error as { message?: unknown })?.message;
    return { error: String(detail ?? error) };
  }
}
