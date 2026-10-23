const errorMessage =
  'TEST_DATABASE_URL must target flowpilot_test as flowpilot_test on localhost:5433, ' +
  'with a password, no URL options, and a different target from DATABASE_URL.';

export function assertTestDatabaseUrl(value: string | undefined, developmentUrl?: string): string {
  try {
    if (!value) throw new Error();
    const url = new URL(value);
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      url.port !== '5433' ||
      url.username !== 'flowpilot_test' ||
      url.pathname !== '/flowpilot_test' ||
      !url.password ||
      url.password.startsWith('REPLACE_') ||
      url.search ||
      url.hash
    ) {
      throw new Error();
    }
    decodeURIComponent(url.password);
    if (developmentUrl) {
      const dev = new URL(developmentUrl);
      const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(dev.hostname);
      if (localHost && dev.port === url.port && dev.pathname === url.pathname) throw new Error();
    }
    return value;
  } catch {
    throw new Error(errorMessage);
  }
}
