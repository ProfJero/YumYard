// functions/_middleware.js — block repo-internal files from being served & harden API responses.
const BLOCKED = [/^\/functions(\/|$)/, /^\/tests(\/|$)/, /^\/\.wrangler(\/|$)/, /^\/\.git(\/|$)/, /^\/node_modules(\/|$)/,
  /^\/firestore\.rules$/, /^\/firebase\.json$/, /^\/\.firebaserc$/, /^\/package(-lock)?\.json$/, /^\/[^/]+\.md$/, /^\/\.dev\.vars/, /^\/wrangler\.(toml|json|jsonc)$/];

export async function onRequest({ request, next }) {
  const { pathname } = new URL(request.url);
  if (BLOCKED.some((re) => re.test(pathname))) {
    return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
  }
  const res = await next();
  if (pathname.startsWith('/api/')) {
    const h = new Headers(res.headers);
    h.set('X-Content-Type-Options', 'nosniff');
    h.set('Cache-Control', h.get('Cache-Control') || 'no-store');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  }
  return res;
}
