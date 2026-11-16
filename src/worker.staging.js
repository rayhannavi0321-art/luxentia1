import app from './worker.js';
import { createEmbeddedAssets } from './staging-assets.js';

const STAGING_HOST = 'luxentia-staging.luxentia-staging.workers.dev';
const STAGING_HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Luxentia-Environment': 'synthetic-staging',
  'X-Content-Type-Options': 'nosniff',
};
const EMPTY_SITEMAP = '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>';

function stagingResponse(response) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(STAGING_HEADERS)) headers.set(name, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function staticRoute(request, body, contentType) {
  return new Response(request.method === 'HEAD' ? null : body, {
    headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' },
  });
}

function controlPath(pathname) {
  try { return decodeURIComponent(pathname); }
  catch { return pathname; }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.hostname !== STAGING_HOST || env?.LUXENTIA_STAGING !== 'synthetic-only') {
      return stagingResponse(new Response('Staging boundary is not configured.', { status: 503 }));
    }
    const pathname = controlPath(url.pathname);
    if (pathname === '/robots.txt') {
      return stagingResponse(staticRoute(request, 'User-agent: *\nDisallow: /\n', 'text/plain; charset=utf-8'));
    }
    if (pathname === '/sitemap.xml') {
      return stagingResponse(staticRoute(request, EMPTY_SITEMAP, 'application/xml; charset=utf-8'));
    }

    // Dashboard module uploads may omit Wrangler's static Assets binding. Keep
    // the normal binding untouched whenever it is actually present.
    const appEnv = env.ASSETS == null ? { ...env, ASSETS: createEmbeddedAssets() } : env;
    return stagingResponse(await app.fetch(request, appEnv, ctx));
  },
};
