export const OAUTH_INITIATION_POLICY = Symbol('OAUTH_INITIATION_POLICY');

export interface OAuthInitiationPolicy {
  readonly limit: number;
  readonly globalLimit: number;
  readonly windowMs: number;
  readonly maxPeers: number;
}

export const oauthInitiationPolicy: OAuthInitiationPolicy = Object.freeze({
  limit: 10,
  globalLimit: 50,
  windowMs: 60_000,
  maxPeers: 10_000,
});
