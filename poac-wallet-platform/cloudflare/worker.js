/** Cloudflare Worker edge gateway. The origin API remains a Node.js service
 * because Apple .pkpass signing and APNs use Node crypto/files and HTTP/2.
 * Store both values with `wrangler secret put`; never expose them to a browser.
 */
export default {
  async fetch(request, env) {
    if (!env.POAC_API_ORIGIN || !env.POAC_EDGE_TOKEN) {
      return new Response('POAC edge gateway is not configured.', { status: 503 });
    }
    const incoming = new URL(request.url);
    const origin = new URL(env.POAC_API_ORIGIN);
    const target = new URL(`${incoming.pathname}${incoming.search}`, origin);
    const headers = new Headers(request.headers);
    headers.set('x-poac-edge-token', env.POAC_EDGE_TOKEN);
    headers.delete('host');
    const init = {
      method: request.method,
      headers,
      redirect: 'manual'
    };
    if (request.method !== 'GET' && request.method !== 'HEAD') init.body = request.body;
    const upstream = await fetch(new Request(target, init));
    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.set('x-content-type-options', 'nosniff');
    responseHeaders.set('referrer-policy', 'strict-origin-when-cross-origin');
    responseHeaders.delete('server');
    return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: responseHeaders });
  }
};
