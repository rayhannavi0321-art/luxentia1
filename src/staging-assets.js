import { EMBEDDED_ASSETS } from './staging-assets.generated.js';

const CONTENT_TYPES = Object.freeze({
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
});

const decoded = new Map();
function assetBytes(encoded) {
  let bytes = decoded.get(encoded);
  if (!bytes) {
    const binary = atob(encoded);
    bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    decoded.set(encoded, bytes);
  }
  return bytes;
}

function lookupPath(url) {
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); }
  catch { return null; }
  if (pathname.includes('\\') || /[\u0000-\u001f\u007f]/.test(pathname)) return null;
  const parts = pathname.split('/');
  if (parts.some(part => part === '.' || part === '..')) return null;
  let key = `/${parts.filter(Boolean).join('/')}`;
  if (key === '/') key = '/index.html';
  if (Object.hasOwn(EMBEDDED_ASSETS, key)) return key;
  if (!/\.[^/]+$/.test(key) && Object.hasOwn(EMBEDDED_ASSETS, `${key}.html`)) return `${key}.html`;
  return null;
}

export function createEmbeddedAssets() {
  return Object.freeze({
    async fetch(request) {
      const method = request?.method || 'GET';
      if (method !== 'GET' && method !== 'HEAD') {
        return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' } });
      }
      let url;
      try { url = new URL(request.url); }
      catch { return new Response(null, { status: 400, headers: { 'Cache-Control': 'no-store' } }); }
      const key = lookupPath(url);
      if (!key) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store', 'Content-Length': '0' } });
      const bytes = assetBytes(EMBEDDED_ASSETS[key]);
      const extension = pathExtension(key);
      const headers = new Headers({
        'Cache-Control': 'public, max-age=0, must-revalidate',
        'Content-Length': String(bytes.byteLength),
        'Content-Type': CONTENT_TYPES[extension] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
      });
      return new Response(method === 'HEAD' ? null : bytes.slice(), { status: 200, headers });
    },
  });
}

function pathExtension(key) {
  const basename = key.slice(key.lastIndexOf('/') + 1);
  const dot = basename.lastIndexOf('.');
  return dot > 0 ? basename.slice(dot).toLowerCase() : '';
}
