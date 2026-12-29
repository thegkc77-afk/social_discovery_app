/**
 * Every network call needs a deadline. React Native's fetch has no default
 * timeout: a socket that goes quiet on a mobile network leaves the promise
 * pending until the OS tears the connection down, which is a minute or more.
 * A screen that waits on such a promise looks frozen, and the user reads the
 * eventual failure as "the server crashed" when the server was healthy all
 * along.
 */
export const REQUEST_TIMEOUT_MS = 12_000;

export class RequestTimeoutError extends Error {
  constructor(public readonly url: string, public readonly timeoutMs: number) {
    super(`No response from ${url} after ${timeoutMs / 1000}s. Check your connection and try again.`);
    this.name = 'RequestTimeoutError';
  }
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error: any) {
    // Some Android builds report an aborted fetch as a generic network error.
    if (error?.name === 'AbortError' || controller.signal.aborted) {
      throw new RequestTimeoutError(url, timeoutMs);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
