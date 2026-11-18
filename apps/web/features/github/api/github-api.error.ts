export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterSeconds?: number,
  ) {
    const messages: Record<number, string> = {
      401: 'Your session has expired. Sign in with GitHub again.',
      403: 'GitHub access denied. You must own the account or be an organization owner. Check the App permissions and installation status.',
      404: 'This workspace or installation is no longer available. Refresh connections.',
      409: 'The installation changed or is connected to another workspace. Refresh connections before retrying.',
      429: 'Too many requests. Wait before trying again.',
      502: 'GitHub is temporarily unavailable or the App credentials need attention. Your session has been preserved.',
      503: 'FlowPilot is temporarily unavailable. Try again shortly.',
    };
    super(
      messages[status] ?? 'Could not complete the request. Check your connection and try again.',
    );
  }
}

export function errorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Something went wrong. Please try again.';
  return error.retryAfterSeconds
    ? `${error.message} Retry in ${error.retryAfterSeconds} seconds.`
    : error.message;
}
