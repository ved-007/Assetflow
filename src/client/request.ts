/** A timeout ends the browser wait. The server may still commit, so never replay writes here. */
export function sendRequest(url: string, options: RequestInit) {
  const timeout = options.body instanceof FormData ? 90_000 : 30_000;
  return fetch(url, { ...options, signal: options.signal ?? AbortSignal.timeout(timeout) });
}
