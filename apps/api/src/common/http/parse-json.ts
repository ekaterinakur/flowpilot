// Node 24 exposes the original primitive token to revivers. Recover integers before
// their rounded Number representation can cross the GitHub ID boundary.
export function parseJsonWithBigInt(text: string): unknown {
  return JSON.parse(text, (_key: string, value: unknown, context?: { source: string }) => {
    if (
      typeof value === 'number' &&
      !Number.isSafeInteger(value) &&
      context &&
      /^-?\d+$/.test(context.source)
    ) {
      return BigInt(context.source);
    }
    return value;
  }) as unknown;
}
