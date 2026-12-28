import { getApiBaseUrl } from '../config/api';

// A single cheap GET /health, run before a login request. It separates "the
// backend is not there / not answering" from "the backend answered with an
// error", so a failure names the URL it tried instead of surfacing as a bare
// timeout. The budget has to survive a serverless cold start plus a sleeping
// free-tier database, which is why it matches the auth request timeout rather
// than the few seconds a warm server needs.
const PROBE_TIMEOUT_MS = 20000;

const CLOUD_HOST = /(?:^|\.)(?:onrender\.com|fly\.dev|herokuapp\.com|railway\.app|vercel\.app)$/i;
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|10\.0\.2\.2|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/i;

export type BackendProbe =
  | { reachable: true; baseUrl: string; ms: number }
  | { reachable: false; baseUrl: string; detail: string };

function hostOf(baseUrl: string): string {
  return baseUrl.replace(/^https?:\/\//i, '').split(/[/:]/)[0].toLowerCase();
}

export function backendUrlHint(baseUrl: string): string {
  const host = hostOf(baseUrl);
  if (CLOUD_HOST.test(host)) {
    return `The server can take up to half a minute to wake after it has been idle. Open ${baseUrl}/health in a browser, wait for it to answer, then try again.`;
  }
  if (LOCAL_HOST.test(host)) {
    return `Is the API running? Start it with "npm run dev" in the server folder, then open ${baseUrl}/health in a browser.`;
  }
  return `Open ${baseUrl}/health in a browser to check the API, and confirm EXPO_PUBLIC_API_URL points at the backend you meant.`;
}

export async function probeBackend(): Promise<BackendProbe> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    return {
      reachable: false,
      baseUrl: '',
      detail: 'Backend API URL is not configured. Set EXPO_PUBLIC_API_URL.',
    };
  }

  const url = `${baseUrl}/health`;
  const startedAt = Date.now();
  const controller = new AbortController();
  // On some Android builds an aborted fetch rejects with a generic network
  // error rather than an AbortError, so the timeout is tracked here as well;
  // otherwise a slow cold start reads as "Could not connect".
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, PROBE_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        reachable: false,
        baseUrl,
        detail: `${url} answered HTTP ${res.status}. ${backendUrlHint(baseUrl)}`,
      };
    }
    return { reachable: true, baseUrl, ms: Date.now() - startedAt };
  } catch (error: any) {
    const aborted = timedOut || error?.name === 'AbortError';
    return {
      reachable: false,
      baseUrl,
      detail: aborted
        ? `No answer from ${url} within ${PROBE_TIMEOUT_MS / 1000}s. ${backendUrlHint(baseUrl)}`
        : `Could not connect to ${url}. ${backendUrlHint(baseUrl)}`,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
