import { ApiError } from './github-api.error';

export async function readApiResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const raw = response.headers.get('Retry-After');
    const seconds = raw && /^\d+$/.test(raw) ? Number(raw) : undefined;
    throw new ApiError(
      response.status,
      seconds && Number.isSafeInteger(seconds) ? seconds : undefined,
    );
  }
  if (response.status === 204) return undefined as T;
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError(503);
  }
}
