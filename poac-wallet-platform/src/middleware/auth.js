const { createUserClient } = require('../lib/supabase');

function requireSupabase(config) {
  return async (req, res, next) => {
    if (!config.SUPABASE_URL || !config.SUPABASE_ANON_KEY) {
      return res.status(503).json({ error: 'Supabase is not configured on the server.' });
    }
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return res.status(401).json({ error: 'Authentication required.' });
    try {
      const client = createUserClient(config, token);
      const { data, error } = await client.auth.getUser(token);
      if (error || !data.user) return res.status(401).json({ error: 'Invalid or expired session.' });
      req.user = data.user;
      req.accessToken = token;
      req.supabase = client;
      next();
    } catch (error) {
      next(error);
    }
  };
}

function requireTenantRole(...roles) {
  return async (req, res, next) => {
    const tenantId = req.get('x-poac-tenant-id') || req.params.tenantId || req.body.tenant_id;
    if (!tenantId) return res.status(400).json({ error: 'x-poac-tenant-id is required.' });
    try {
      const { data, error } = await req.supabase
        .from('poac_wallet_tenant_members')
        .select('tenant_id, role, status')
        .eq('tenant_id', tenantId)
        .eq('user_id', req.user.id)
        .eq('status', 'active')
        .maybeSingle();
      if (error) throw error;
      if (!data || (roles.length && !roles.includes(data.role))) {
        return res.status(403).json({ error: 'You do not have permission for this business.' });
      }
      const { data: tenant, error: tenantError } = await req.supabase
        .from('poac_wallet_tenants').select('status').eq('id', tenantId).maybeSingle();
      if (tenantError) throw tenantError;
      if (!tenant || tenant.status !== 'active') {
        return res.status(403).json({ error: 'This business is suspended or unavailable.' });
      }
      const { data: subscriptionActive, error: subscriptionError } = await req.supabase.rpc('poac_wallet_is_tenant_subscription_active', { p_tenant_id: tenantId });
      if (subscriptionError) throw subscriptionError;
      if (!subscriptionActive) return res.status(403).json({ error: 'This business subscription is not active. Contact POAC.' });
      req.tenantId = tenantId;
      req.tenantRole = data.role;
      next();
    } catch (error) {
      next(error);
    }
  };
}

module.exports = { requireSupabase, requireTenantRole };
