/**
 * Every network call needs a deadline. React Native's fetch has no default
 * timeout: a socket that goes quiet on a mobile network leaves the promise
 * pending until the OS tears the connection down, which is a minute or more.
 * A screen that waits on such a promise looks frozen, and the user reads the
 * eventual failure as "the server crashed" when the server was healthy all
 * along.
 *
 * The budget is 30s rather than a few seconds because a request from a phone in
 * India reaches a function in Washington and then a database in another region;
 * a slow but working request was being cut off at 12s and reported as "could
 * not reach VibeMatch".
 */
export const REQUEST_TIMEOUT_MS = 30_000;

export class RequestTimeoutError extends Error {
  constructor(public readonly url: string, public readonly timeoutMs: number) {
    super(`No response from ${url} after ${timeoutMs / 1000}s. Check your connection and try again.`);
    this.name = 'RequestTimeoutError';
  }
}

/** Methods a second attempt can repeat without changing anything twice. */
const SAFE_METHODS = new Set(['GET', 'HEAD']);

/**
 * Fetch with a deadline, and one retry for a read.
 *
 * A read that failed on the network never reached the server, so sending it
 * again is safe and turns a dropped mobile connection into a slow success
 * instead of a dead screen. Writes are never retried: a repeated POST could
 * send the same message or like twice.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const attempts = SAFE_METHODS.has(method) ? 2 : 1;
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } catch (error: any) {
      // Some Android builds report an aborted fetch as a generic network error.
      lastError = error?.name === 'AbortError' || controller.signal.aborted
        ? new RequestTimeoutError(url, timeoutMs)
        : error;
      if (attempt === attempts) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError;
}
