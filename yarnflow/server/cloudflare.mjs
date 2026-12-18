// Cloudflare Worker for the published app: static files come from dist (wrangler.jsonc assets);
// only /api/* reaches this code. Signed-in scanner calls go to TEXPILOT_API_URL; a hosted
// service can use the optional TEXPILOT_API_TOKEN secret. No stand-in results are generated. Every other /api/*
// route is the shared inventory, accounts and sign-in, on the D1 database bound as DB.
import { inventoryApi, signedIn } from './inventory.mjs';
import { forwardToScanner } from './scanner-proxy.mjs';
import { creditAlertsScheduled } from './sales.mjs';
import { remindersScheduled } from './notify.mjs';
import { purchasingScheduled } from './procurement.mjs';
import { monitoringScheduled } from './qc-monitoring.mjs';
import { trackingScheduled } from './tracking.mjs';

/**
 * Every /api answer: the browser must not guess a type (nosniff), and a JSON answer is never cached
 * (no-store), whichever handler made it, including the scanner's answers and the early refusals below.
 * Files (photos, invoices) keep their own Cache-Control, or get no-store when they set none.
 */
export function apiHeaders(response) {
  const answer = new Response(response.body, response);
  answer.headers.set('X-Content-Type-Options', 'nosniff');
  if (!answer.headers.has('Cache-Control') || /json/i.test(answer.headers.get('Content-Type') ?? '')) answer.headers.set('Cache-Control', 'no-store');
  return answer;
}

export default {
  async fetch(request, env) {
    return apiHeaders(await api(request, env));
  },
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(Promise.all([purchasingScheduled(env), remindersScheduled(env), creditAlertsScheduled(env), trackingScheduled(env), monitoringScheduled(env)]));
  },
};

async function api(request, env) {
  // A preview build can talk to its own scanner (PREVIEW_SCANNER_URL, an https address set only on
  // the preview upload), so a scanner built from a branch is tried without touching the live one.
  if (env.PREVIEW_SCANNER_URL?.startsWith('https://')) env = { ...env, TEXPILOT_API_URL: env.PREVIEW_SCANNER_URL };
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/v1/')) return inventoryApi(request, env);
  // Same rule as every other save: a scan is sent only from this site's own pages, never from another site
  // riding on the sign-in cookie (the cookie is SameSite=Strict too; this is the second lock).
  if (!['GET', 'HEAD'].includes(request.method) && (request.headers.get('Origin') !== url.origin || request.headers.get('Sec-Fetch-Site') === 'cross-site'))
    return Response.json({ error: 'Open Yarnflow directly before scanning.' }, { status: 403 });
  // Scanning needs no permission, but it does need a signed-in person.
  if (!await signedIn(request, env)) return Response.json({ error: 'Sign in with your name and PIN to scan.' }, { status: 401 });
  if (!env.TEXPILOT_API_URL) return Response.json({ error: 'The TexPilot scanner is not connected to this site yet.' }, { status: 503 });
  try {
    return await forwardToScanner(request, env);
  } catch {
    return Response.json({ error: 'The TexPilot scanner could not be reached. Please try again shortly.' }, { status: 502 });
  }
}
