const { createClient } = require('@supabase/supabase-js');

function createSupabaseClients(config) {
  if (!config.SUPABASE_URL || !config.SUPABASE_ANON_KEY) {
    return { publicClient: null, adminClient: null };
  }
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const publicClient = createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, options);
  const adminClient = config.SUPABASE_SERVICE_ROLE_KEY
    ? createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, options)
    : null;
  return { publicClient, adminClient };
}

function createUserClient(config, accessToken) {
  const { createClient } = require('@supabase/supabase-js');
  return createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } }
  });
}

module.exports = { createSupabaseClients, createUserClient };
