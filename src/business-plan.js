export const BUSINESS_PLANS = Object.freeze([
  Object.freeze({
    id: 'free_profile',
    name: 'Free Profile',
    priceLabel: 'Pricing not set',
    features: Object.freeze(['Approved business profile and listing', 'Up to three moderated host-proposed photos', 'Your existing host inbox remains available']),
  }),
  Object.freeze({
    id: 'featured_profile',
    name: 'Featured Profile',
    priceLabel: 'Pricing not set',
    features: Object.freeze(['Up to six moderated host-proposed photos', 'Moderated video link and featured story', 'Consent-based aggregate listing-view analytics']),
  }),
  Object.freeze({
    id: 'concierge_partner',
    name: 'Concierge Partner',
    priceLabel: 'Pricing not set',
    features: Object.freeze(['Featured Profile features', 'Draft inquiry-lead concept; the existing host inbox remains available to every approved host', 'No plan-based lead priority or lead-volume promise is enabled']),
  }),
]);

export function isFeaturedPlan(tier) {
  return tier === 'featured_profile' || tier === 'concierge_partner';
}

export function hasFeaturedEntitlement(plan, env, request) {
  return localMockBillingEnabled(env, request)
    && isFeaturedPlan(plan?.plan_tier)
    && plan?.subscription_status === 'mock_active'
    && plan?.billing_mode === 'local_mock';
}

export function localMockBillingEnabled(env = {}, request) {
  if (env.BUSINESS_BILLING_MODE !== 'local_mock' || !request) return false;
  try {
    const hostname = new URL(request.url).hostname.toLowerCase();
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1';
  } catch {
    return false;
  }
}

export async function readBusinessPlan(env, partnerId) {
  const row = await env.DB.prepare(`SELECT plan_tier, subscription_status, billing_mode, updated_at
    FROM business_plan_subscriptions WHERE partner_id = ?`).bind(partnerId).first();
  return row || { plan_tier: 'free_profile', subscription_status: 'free', billing_mode: 'none', updated_at: null };
}
