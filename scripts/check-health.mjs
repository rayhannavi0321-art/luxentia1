const supplied = process.env.HEALTH_URL || 'http://127.0.0.1:8787/api/health';
let target;
try { target = new URL(supplied); } catch { throw new Error('HEALTH_URL must be a valid absolute URL.'); }
const localHosts = new Set(['127.0.0.1', 'localhost', '::1']);
if (!localHosts.has(target.hostname) && process.env.ALLOW_NONLOCAL_HEALTHCHECK !== '1') {
  throw new Error('Refusing a non-local health check. Set ALLOW_NONLOCAL_HEALTHCHECK=1 only for an explicitly approved monitoring check.');
}
if (target.pathname === '/') target.pathname = '/api/health';
const started = performance.now();
try {
  const response = await fetch(target, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  const body = await response.json();
  const elapsed = Math.round(performance.now() - started);
  if (!response.ok || body?.ok !== true || body?.database !== 'connected') {
    console.error(`UNHEALTHY ${response.status} in ${elapsed}ms: ${JSON.stringify(body)}`);
    process.exit(1);
  }
  console.log(`HEALTHY ${body.service} phase ${body.phase || 'unknown'} · D1 connected · ${elapsed}ms`);
} catch (error) {
  console.error(`UNHEALTHY: ${error.message || 'health request failed'}`);
  process.exit(1);
}
