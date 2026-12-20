/**
 * POAC WALLET Cloudflare Worker.
 * Static UI is served from the public/ assets binding. API and Apple web-service
 * requests are forwarded to the Node.js origin using a private edge token.
 */
const API_PATHS = [
  /^\/api(?:\/|$)/,
  /^\/v1(?:\/|$)/,
  /^\/public-config$/,
  /^\/health$/
];

function isApiRequest(pathname) {
  return API_PATHS.some((pattern) => pattern.test(pathname));
}

async function proxyToOrigin(request, env) {
  if (!env.POAC_API_ORIGIN || !env.POAC_EDGE_TOKEN) {
    return Response.json(
      { error: 'POAC Wallet API is not connected yet. Configure the API origin and edge token.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  let origin;
  try {
    origin = new URL(env.POAC_API_ORIGIN);
    if (origin.protocol !== 'https:') throw new Error('HTTPS is required');
  } catch {
    return Response.json({ error: 'POAC_API_ORIGIN must be a valid HTTPS URL.' }, { status: 503 });
  }

  const incoming = new URL(request.url);
  const target = new URL(`${incoming.pathname}${incoming.search}`, origin);
  const headers = new Headers(request.headers);
  headers.set('x-poac-edge-token', env.POAC_EDGE_TOKEN);
  headers.delete('host');

  const init = { method: request.method, headers, redirect: 'manual' };
  if (request.method !== 'GET' && request.method !== 'HEAD') init.body = request.body;

  const upstream = await fetch(new Request(target, init));
  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.set('x-content-type-options', 'nosniff');
  responseHeaders.set('referrer-policy', 'strict-origin-when-cross-origin');
  responseHeaders.set('cache-control', 'no-store');
  responseHeaders.delete('server');
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (isApiRequest(url.pathname)) {
      return proxyToOrigin(request, env);
    }

    if (!env.ASSETS) {
      return new Response('POAC WALLET static assets are not bound. Check wrangler.toml.', { status: 503 });
    }

    const assetResponse = await env.ASSETS.fetch(request);
    const headers = new Headers(assetResponse.headers);
    headers.set('x-content-type-options', 'nosniff');
    headers.set('referrer-policy', 'strict-origin-when-cross-origin');
    headers.delete('server');
    return new Response(assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers
    });
  }
};
