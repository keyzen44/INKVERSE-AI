/*
 * F6 — Creator monetisation: DISABLED until a payment provider is
 * configured AND the operator has acknowledged legal/tax requirements.
 *
 * This module is the interface + configuration surface only:
 *  - GET  /api/monetization/status         → provider, configured flags
 *    (booleans only — key material is never returned), and the blockers
 *    that keep payments disabled.
 *  - GET  /api/novels/:id/monetization     → per-story support settings.
 *  - PATCH /api/novels/:id/monetization/settings
 *    Stores the author's support intent. Enabling is REFUSED (400 with
 *    the blocker list) while any blocker remains.
 *  - POST /api/novels/:id/monetization/checkout-intent
 *    Without readiness: 503 payments_disabled. With the built-in sandbox
 *    provider: returns a clearly-labelled sandbox intent — no real money
 *    moves, and the validated body accepts NO card fields (unknown fields
 *    are rejected by validation), so raw card data can never be stored.
 *    A real provider (e.g. Stripe keys present) still returns
 *    provider_not_wired until the operator deliberately wires checkout.
 */
import crypto from 'node:crypto';
import { fail } from './security.js';
import { validateRequest } from './validation.js';

const uid = prefix => `${prefix}-${crypto.randomUUID()}`;
const nowIso = () => new Date().toISOString();

export function monetizationStatus(env = process.env) {
  const provider = String(env.INKVERSE_PAYMENTS_PROVIDER || 'none').trim().toLowerCase() || 'none';
  const stripeConfigured = Boolean(String(env.STRIPE_SECRET_KEY || '').trim());
  const legalTaxConfirmed = String(env.INKVERSE_LEGAL_TAX_CONFIRMED || '') === '1';
  const blockers = [];
  if (provider === 'none') blockers.push('No payment provider is configured (set INKVERSE_PAYMENTS_PROVIDER to sandbox or stripe).');
  if (provider === 'stripe' && !stripeConfigured) blockers.push('Stripe is selected but no secret key is configured (STRIPE_SECRET_KEY).');
  if (!['none', 'sandbox', 'stripe'].includes(provider)) blockers.push(`Unknown payment provider “${provider}” (expected none, sandbox, or stripe).`);
  if (!legalTaxConfirmed) blockers.push('Legal/tax review has not been acknowledged by the operator (INKVERSE_LEGAL_TAX_CONFIRMED=1). Payments must stay disabled until pricing, refunds, tax/VAT and payout terms are settled.');
  const configured = provider === 'sandbox' ? true : provider === 'stripe' ? stripeConfigured : false;
  const ready = configured && legalTaxConfirmed;
  return {
    provider,
    mode: provider === 'stripe' ? 'live' : provider === 'sandbox' ? 'sandbox' : 'none',
    configured,
    stripeConfigured,
    legalTaxConfirmed,
    ready,
    enabled: ready,
    blockers,
    note: ready && provider === 'sandbox'
      ? 'Sandbox mode is ready for testing only — no real charges are processed.'
      : ready
        ? 'Provider credentials detected; checkout wiring still needs deliberate operator enablement before real payments.'
        : 'Payments are disabled until every blocker above is resolved by the operator.',
  };
}

export function attachMonetization(app, store) {
  const branchOf = (store, req) => { const novel = store.novel(req.params.id); return { novel, branch: store.branch(novel, req.query.branchId || req.body?.branchId) }; };
  const touch = novel => { novel.updated = nowIso(); store.save(); };
  const route = fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);
  const settingsOf = novel => {
    novel.monetization ||= { supportIntent: false, message: '', updatedAt: null };
    return novel.monetization;
  };

  app.get('/api/monetization/status', route((req, res) => {
    res.json({ status: monetizationStatus() });
  }));

  app.get('/api/novels/:id/monetization', route((req, res) => {
    const { novel } = branchOf(store, req);
    res.json({ settings: settingsOf(novel), status: monetizationStatus() });
  }));

  app.patch('/api/novels/:id/monetization/settings', route((req, res) => {
    const { novel } = branchOf(store, req);
    const status = monetizationStatus();
    if (req.body.supportIntent === true && !status.ready) {
      throw fail(400, `Reader support cannot be enabled yet: ${status.blockers.join(' ')}`);
    }
    const settings = settingsOf(novel);
    if (req.body.supportIntent !== undefined) settings.supportIntent = req.body.supportIntent;
    if (req.body.message !== undefined) settings.message = req.body.message;
    settings.updatedAt = nowIso();
    touch(novel);
    res.json({ settings, status });
  }));

  app.post('/api/novels/:id/monetization/checkout-intent', route((req, res) => {
    const { novel } = branchOf(store, req);
    const settings = settingsOf(novel);
    const status = monetizationStatus();
    if (!settings.supportIntent) throw fail(403, 'Reader support is not enabled for this story.');
    if (!status.ready) {
      res.status(503).json({ error: 'payments_disabled', message: 'Payments are disabled for this deployment.', blockers: status.blockers, status });
      return;
    }
    if (status.provider === 'sandbox') {
      res.json({
        mode: 'sandbox',
        intentId: uid('sandbox_intent'),
        amountCents: req.body.amountCents || 500,
        currency: 'usd',
        note: 'Sandbox checkout intent only. No real money moves, and no card details are accepted or stored anywhere in this system.',
      });
      return;
    }
    res.status(503).json({
      error: 'provider_not_wired',
      message: 'A live payment provider is configured, but checkout wiring is deliberately not enabled in this build. Wire the provider server-side (never in the browser) and re-test in sandbox first.',
      status,
    });
  }));
}
