import type { PreviousSession } from './session.types.js';

// Internal handoff after single-use consumption; never return this object over HTTP.
export interface ConsumedOAuthCallback {
  readonly stateHash: string;
  readonly verifierEncrypted: Uint8Array;
  readonly code: string | undefined;
  readonly error: string | undefined;
  readonly previousSession: PreviousSession | undefined;
}
