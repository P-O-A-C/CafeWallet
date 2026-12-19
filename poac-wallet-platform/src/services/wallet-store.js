const { randomToken, sha256 } = require('../lib/crypto');
const { getAppleAuthToken } = require('./apple-wallet');

async function loadMembershipContext(adminClient, membershipId) {
  const { data: membership, error: membershipError } = await adminClient
    .from('poac_wallet_memberships').select('*').eq('id', membershipId).single();
  if (membershipError) throw membershipError;
  const [{ data: tenant, error: tenantError }, { data: customer, error: customerError }, { data: program, error: programError }] = await Promise.all([
    adminClient.from('poac_wallet_tenants').select('*').eq('id', membership.tenant_id).single(),
    adminClient.from('poac_wallet_customers').select('*').eq('tenant_id', membership.tenant_id).eq('id', membership.customer_id).single(),
    adminClient.from('poac_wallet_loyalty_programs').select('*').eq('tenant_id', membership.tenant_id).eq('id', membership.program_id).single()
  ]);
  if (tenantError) throw tenantError;
  if (customerError) throw customerError;
  if (programError) throw programError;
  return { membership, tenant, customer, program };
}

async function getOrCreateWalletCard({ config, adminClient, tenant, membership }) {
  const { data: existing, error: lookupError } = await adminClient
    .from('poac_wallet_cards').select('*').eq('tenant_id', tenant.id).eq('membership_id', membership.id).maybeSingle();
  if (lookupError) throw lookupError;
  if (existing) return existing;
  const appleSerial = randomToken(18);
  const authToken = getAppleAuthToken(config, appleSerial);
  const { data, error } = await adminClient.from('poac_wallet_cards').insert({
    tenant_id: tenant.id,
    membership_id: membership.id,
    google_class_id: null,
    google_object_id: null,
    apple_serial: appleSerial,
    apple_auth_token_hash: sha256(authToken)
  }).select('*').single();
  if (!error) return data;
  // Two customer taps can race to create the same wallet record; recover from the unique constraint.
  if (error.code === '23505') {
    const { data: raced, error: racedError } = await adminClient.from('poac_wallet_cards')
      .select('*').eq('tenant_id', tenant.id).eq('membership_id', membership.id).maybeSingle();
    if (racedError) throw racedError;
    if (raced) return raced;
  }
  throw error;
}

async function updateWalletCard({ adminClient, walletCard, patch }) {
  const { data, error } = await adminClient.from('poac_wallet_cards').update(patch).eq('id', walletCard.id).select('*').single();
  if (error) throw error;
  return data;
}

module.exports = { loadMembershipContext, getOrCreateWalletCard, updateWalletCard };
