/** Keep third-party analysis libraries on the app origin, including across redirects. */
export function sameOriginFetch(fetchResource: typeof fetch, workerUrl: string): typeof fetch {
  const origin = new URL(workerUrl).origin;
  return async (resource, options) => {
    const url = new URL(resource instanceof Request ? resource.url : String(resource), workerUrl);
    if (url.origin !== origin) throw new TypeError('Analysis only reads resources from the app origin.');
    return fetchResource(resource, { ...options, mode: 'same-origin', redirect: 'error' });
  };
}
