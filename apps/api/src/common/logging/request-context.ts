import { AsyncLocalStorage } from 'node:async_hooks';

interface RequestContext {
  readonly requestId: string;
}

// A context contains correlation metadata only, never a request or credential.
export const requestContext = new AsyncLocalStorage<RequestContext>();
