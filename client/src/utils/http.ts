/**
 * Every network call needs a deadline. React Native's fetch has no default
 * timeout: a socket that goes quiet on a mobile network leaves the promise
 * pending until the OS tears the connection down, which is a minute or more.
 * A screen that waits on such a promise looks frozen, and the user reads the
 * eventual failure as "the server crashed" when the server was healthy all
 * along.
 *
 * The budget for a read is 30s rather than a few seconds because a request from
 * a phone in India reaches a function in Washington and then a database in
 * another region; a slow but working request was being cut off at 12s and
 * reported as "could not reach VibeMatch".
 *
 * A write that can safely repeat gets a shorter budget and one retry. The
 * failure this is for is a connection that goes quiet: nothing answers, no
 * error comes back, and the only signal is the clock. A like that was tapped
 * while the phone was between networks waited the full 30s and then said
 * "check your connection"; two attempts of 6s and 12s end that in a few seconds
 * with a message that says what happened.
 */
export const REQUEST_TIMEOUT_MS = 30_000;

/** A repeatable write's first attempt, then its one retry. */
export const WRITE_TIMEOUT_MS = 6_000;
export const WRITE_RETRY_TIMEOUT_MS = 12_000;

export class RequestTimeoutError extends Error {
  constructor(public readonly url: string, public readonly timeoutMs: number, detail?: string) {
    super(detail ?? `No response from ${url} after ${timeoutMs / 1000}s. Check your connection and try again.`);
    this.name = 'RequestTimeoutError';
  }
}

/** Methods a second attempt can repeat without changing anything twice. */
const SAFE_METHODS = new Set(['GET', 'HEAD']);

/**
 * Writes that leave the same state when they run twice: a DELETE of a like, a
 * PUT of a read flag, a DELETE of a session. The second call is not a second
 * effect. A POST is deliberately not here - repeating it can send the same
 * message or like twice.
 */
const REPEATABLE_WRITES = new Set(['DELETE', 'PUT', 'PATCH']);

const WRITE_NOT_DELIVERED =
  'Could not reach VibeMatch to finish that. The connection dropped before the server answered, so it may not have gone through. Check your connection and try again.';

/**
 * Fetch with a deadline, and a retry where a retry is safe.
 *
 * A read that failed on the network never reached the server, so sending it
 * again is safe and turns a dropped mobile connection into a slow success
 * instead of a dead screen. A repeatable write is retried once for the same
 * reason. A POST is never retried.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const isRead = SAFE_METHODS.has(method);
  const isRepeatableWrite = REPEATABLE_WRITES.has(method);
  const budgets = isRead
    ? [timeoutMs, timeoutMs]
    : isRepeatableWrite
      ? [WRITE_TIMEOUT_MS, WRITE_RETRY_TIMEOUT_MS]
      : [timeoutMs];
  let lastError: unknown;

  for (let attempt = 1; attempt <= budgets.length; attempt += 1) {
    const budget = budgets[attempt - 1];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), budget);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } catch (error: any) {
      // Some Android builds report an aborted fetch as a generic network error.
      const timedOut = error?.name === 'AbortError' || controller.signal.aborted;
      if (timedOut) {
        lastError = new RequestTimeoutError(url, budget, isRepeatableWrite ? WRITE_NOT_DELIVERED : undefined);
      } else if (isRepeatableWrite) {
        // A repeatable write that never got an answer is the case this retry
        // exists for; the raw "Network request failed" says nothing useful.
        lastError = new Error(WRITE_NOT_DELIVERED);
      } else {
        lastError = error;
      }
      if (attempt === budgets.length) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError;
}
