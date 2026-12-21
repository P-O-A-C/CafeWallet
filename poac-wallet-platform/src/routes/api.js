const express = require('express');
const { randomBytes } = require('node:crypto');
const { rateLimit } = require('express-rate-limit');
const { requireSupabase, requireTenantRole } = require('../middleware/auth');
const { appleReadiness, createApplePass } = require('../services/apple-wallet');
const { googleReadiness, createOrUpdateGooglePass, updateGooglePass, updateGoogleClass } = require('../services/google-wallet');
const { apnsReadiness, notifyAppleDevices } = require('../services/apple-apns');
const { loadMembershipContext, getOrCreateWalletCard, updateWalletCard } = require('../services/wallet-store');

function makeApiRouter({ config, adminClient }) {
  const router = express.Router();
  const auth = requireSupabase(config);
  const publicEnrollmentLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'محاولات تسجيل كثيرة. حاول مرة أخرى بعد قليل.' } });

  // Public browser configuration; only the Supabase URL and publishable/anon key are exposed.
  router.get('/public-config', (req, res) => res.set('Cache-Control', 'no-store').json({
    supabaseUrl: config.SUPABASE_URL || null,
    supabaseAnonKey: config.SUPABASE_ANON_KEY || null
  }));

  // Public read-only context for a company/branch/program-specific enrollment QR.
  router.get('/public/enrollment-info', async (req, res, next) => {
    try {
      if (!adminClient) return res.status(503).json({ error: 'Customer enrollment is not configured on the server.' });
      const tenantId = String(req.query.tenant || '').trim();
      const branchId = String(req.query.branch || '').trim();
      const programId = String(req.query.program || '').trim();
      if (!tenantId || !branchId || !programId) return res.status(400).json({ error: 'رابط التسجيل غير مكتمل.' });
      const [{ data: tenant, error: tenantError }, { data: branch, error: branchError }, { data: program, error: programError }] = await Promise.all([
        adminClient.from('poac_wallet_tenants').select('id,name,status,primary_color,accent_color,logo_url').eq('id', tenantId).maybeSingle(),
        adminClient.from('poac_wallet_branches').select('id,name,tenant_id,is_active').eq('id', branchId).eq('tenant_id', tenantId).maybeSingle(),
        adminClient.from('poac_wallet_loyalty_programs').select('id,name,tenant_id,is_active,earn_mode,max_stamps_per_card').eq('id', programId).eq('tenant_id', tenantId).maybeSingle()
      ]);
      if (tenantError) throw tenantError;
      if (branchError) throw branchError;
      if (programError) throw programError;
      if (!tenant || tenant.status !== 'active' || !branch || !branch.is_active || !program || !program.is_active) {
        return res.status(404).json({ error: 'رابط التسجيل غير صالح أو الشركة/الفرع/البرنامج غير متاح.' });
      }
      const { data: subscriptionActive, error: subscriptionError } = await adminClient.rpc('poac_wallet_is_tenant_subscription_active', { p_tenant_id: tenantId });
      if (subscriptionError) throw subscriptionError;
      if (!subscriptionActive) return res.status(403).json({ error: 'برنامج الولاء غير متاح حالياً. راجع الموظف.' });
      return res.set('Cache-Control', 'no-store').json({
        tenant: { id: tenant.id, name: tenant.name, primary_color: tenant.primary_color, accent_color: tenant.accent_color, logo_url: tenant.logo_url },
        branch: { id: branch.id, name: branch.name },
        program: { id: program.id, name: program.name, earn_mode: program.earn_mode || 'purchase', max_stamps_per_card: program.max_stamps_per_card || 10 }
      });
    } catch (error) { next(error); }
  });

  // Public customer enrollment from a staff-generated, branch-specific QR code.
  // No OTP is used; the phone number is treated as unverified contact information.
  router.post('/public/enroll', publicEnrollmentLimiter, async (req, res, next) => {
    try {
      if (!adminClient) return res.status(503).json({ error: 'Customer enrollment is not configured on the server.' });
      const { tenant_id, branch_id, program_id, full_name, phone, birth_date } = req.body || {};
      const name = String(full_name || '').trim();
      const normalizedPhone = String(phone || '').replace(/[\s().-]/g, '');
      if (!tenant_id || !branch_id || !program_id) return res.status(400).json({ error: 'رابط التسجيل غير مكتمل. اطلب QR جديداً من الموظف.' });
      if (name.length < 2 || name.length > 100) return res.status(400).json({ error: 'اكتب اسم العميل بشكل صحيح.' });
      if (!/^\+?[0-9]{8,15}$/.test(normalizedPhone)) return res.status(400).json({ error: 'رقم الهاتف غير صحيح.' });
      if (birth_date) {
        const birth = new Date(`${birth_date}T00:00:00Z`);
        const validDate = /^\d{4}-\d{2}-\d{2}$/.test(String(birth_date)) && !Number.isNaN(birth.getTime()) && birth.toISOString().slice(0, 10) === birth_date && birth <= new Date();
        if (!validDate) return res.status(400).json({ error: 'تاريخ الميلاد غير صحيح.' });
      }
      const [{ data: tenant, error: tenantError }, { data: branch, error: branchError }, { data: program, error: programError }] = await Promise.all([
        adminClient.from('poac_wallet_tenants').select('id,name,status').eq('id', tenant_id).maybeSingle(),
        adminClient.from('poac_wallet_branches').select('id,tenant_id,is_active').eq('id', branch_id).eq('tenant_id', tenant_id).maybeSingle(),
        adminClient.from('poac_wallet_loyalty_programs').select('id,tenant_id,name,earn_mode,max_stamps_per_card,is_active').eq('id', program_id).eq('tenant_id', tenant_id).maybeSingle()
      ]);
      if (tenantError) throw tenantError; if (branchError) throw branchError; if (programError) throw programError;
      if (!tenant || tenant.status !== 'active' || !branch || !branch.is_active || !program || !program.is_active) {
        return res.status(404).json({ error: 'رابط التسجيل غير صالح أو البرنامج غير متاح.' });
      }
      const { data: subscriptionActive, error: subscriptionError } = await adminClient.rpc('poac_wallet_is_tenant_subscription_active', { p_tenant_id: tenant_id });
      if (subscriptionError) throw subscriptionError;
      if (!subscriptionActive) return res.status(403).json({ error: 'برنامج الولاء غير متاح حالياً. راجع الموظف.' });
      const { data: existing, error: existingError } = await adminClient.from('poac_wallet_customers')
        .select('id').eq('tenant_id', tenant_id).eq('phone', normalizedPhone).maybeSingle();
      if (existingError) throw existingError;
      if (existing) return res.status(409).json({ error: 'رقم الهاتف مسجل بالفعل. اعرض كارتك الحالي على الموظف.' });

      const { data: customer, error: customerError } = await adminClient.from('poac_wallet_customers').insert({
        tenant_id, full_name: name, phone: normalizedPhone, birth_date: birth_date || null
      }).select('id,full_name,phone,birth_date').single();
      if (customerError) {
        if (customerError.code === '23505') return res.status(409).json({ error: 'رقم الهاتف مسجل بالفعل. اعرض كارتك الحالي على الموظف.' });
        throw customerError;
      }
      const cardNumber = `POAC-${Date.now().toString(36).toUpperCase()}-${randomBytes(3).toString('hex').toUpperCase()}`;
      const qrToken = randomBytes(32).toString('base64url');
      const { data: membership, error: membershipError } = await adminClient.from('poac_wallet_memberships').insert({
        tenant_id, program_id, customer_id: customer.id, card_number: cardNumber, qr_token: qrToken,
        points_balance: 0, stamps_balance: 0, status: 'active'
      }).select('id,card_number,qr_token,stamps_balance,status').single();
      if (membershipError) {
        await adminClient.from('poac_wallet_customers').delete().eq('id', customer.id).eq('tenant_id', tenant_id);
        if (membershipError.code === '23505') return res.status(409).json({ error: 'هذا العميل لديه كارت مسجل بالفعل.' });
        throw membershipError;
      }
      return res.status(201).json({ customer, membership, program: { name: program.name, earn_mode: program.earn_mode || 'purchase', max_stamps_per_card: program.max_stamps_per_card || 10 }, business_name: tenant.name });
    } catch (error) { next(error); }
  });

  router.get('/health', (req, res) => res.json({ ok: true, name: 'POAC WALLET API', version: '0.1.0' }));
  router.get('/wallet/status', (req, res) => res.json({
    google: googleReadiness(config),
    apple: appleReadiness(config),
    appleUpdates: apnsReadiness(config),
    databaseConfigured: Boolean(config.SUPABASE_URL && config.SUPABASE_SERVICE_ROLE_KEY)
  }));

  router.get('/me', auth, async (req, res, next) => {
    try {
      const [{ data: profile, error: profileError }, { data: memberships, error: membersError }, { data: platformAdmin }] = await Promise.all([
        req.supabase.from('poac_wallet_profiles').select('*').eq('user_id', req.user.id).maybeSingle(),
        req.supabase.from('poac_wallet_tenant_members').select('tenant_id,role,status,poac_wallet_tenants(name,slug,status)').eq('user_id', req.user.id),
        req.supabase.from('poac_wallet_platform_admins').select('role').eq('user_id', req.user.id).maybeSingle()
      ]);
      if (profileError) throw profileError;
      if (membersError) throw membersError;
      return res.json({ user: { id: req.user.id, phone: req.user.phone || null }, profile, businesses: memberships || [], platformRole: platformAdmin?.role || null });
    } catch (error) { next(error); }
  });

  router.get('/platform/tenants', auth, async (req, res, next) => {
    try {
      const { data: platformAdmin, error: checkError } = await req.supabase.from('poac_wallet_platform_admins')
        .select('role').eq('user_id', req.user.id).maybeSingle();
      if (checkError) throw checkError;
      if (!platformAdmin || !['super_admin','billing','support'].includes(platformAdmin.role)) return res.sendStatus(403);
      if (!adminClient) return res.status(503).json({ error: 'Supabase service role key is not configured.' });
      const [{ data: tenants, error: tenantsError }, { data: subscriptions, error: subscriptionsError }] = await Promise.all([
        adminClient.from('poac_wallet_tenants').select('id,name,slug,status,created_at').order('created_at', { ascending: false }),
        adminClient.from('poac_wallet_subscriptions').select('tenant_id,plan_name,status,starts_at,ends_at,amount,currency,notes')
      ]);
      if (tenantsError) throw tenantsError;
      if (subscriptionsError) throw subscriptionsError;
      const byTenant = new Map((subscriptions || []).map((item) => [item.tenant_id, item]));
      return res.json({ tenants: (tenants || []).map((tenant) => ({ ...tenant, subscription: byTenant.get(tenant.id) || null })) });
    } catch (error) { next(error); }
  });

  // POAC Super Admin creates businesses; subscriptions are manual and remain controlled by POAC.
  router.post('/platform/tenants', auth, async (req, res, next) => {
    try {
      const { data: platformAdmin, error: checkError } = await req.supabase.from('poac_wallet_platform_admins')
        .select('role').eq('user_id', req.user.id).maybeSingle();
      if (checkError) throw checkError;
      if (!platformAdmin || platformAdmin.role !== 'super_admin') return res.sendStatus(403);
      if (!adminClient) return res.status(503).json({ error: 'Supabase service role key is not configured.' });
      const { name, slug, owner_email, program_name } = req.body || {};
      if (!name || String(name).trim().length < 2 || !/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(String(slug || '').toLowerCase()) || !/^\S+@\S+\.\S+$/.test(String(owner_email || ''))) {
        return res.status(400).json({ error: 'A business name, valid lowercase slug (3-50 characters) and owner email are required.' });
      }
      const invite = await adminClient.auth.admin.inviteUserByEmail(String(owner_email).trim());
      if (invite.error) throw invite.error;
      const ownerId = invite.data?.user?.id;
      if (!ownerId) throw new Error('Supabase did not return the invited owner user.');
      const { data: tenant, error: tenantError } = await req.supabase.rpc('poac_wallet_platform_create_tenant', {
        p_name: String(name).trim(), p_slug: String(slug).toLowerCase(), p_owner_user_id: ownerId, p_program_name: program_name || null
      });
      if (tenantError) throw tenantError;
      return res.status(201).json({ tenant, owner_invited: true, subscription: 'trial' });
    } catch (error) { next(error); }
  });

  // A platform super admin may assign an existing account to a business as Staff.
  // Existing Owner/Manager roles are protected from accidental demotion.
  router.post('/platform/tenants/:tenantId/staff', auth, async (req, res, next) => {
    try {
      const { data: platformAdmin, error: checkError } = await req.supabase.from('poac_wallet_platform_admins')
        .select('role').eq('user_id', req.user.id).maybeSingle();
      if (checkError) throw checkError;
      if (!platformAdmin || platformAdmin.role !== 'super_admin') return res.sendStatus(403);
      if (!adminClient) return res.status(503).json({ error: 'Supabase service role key is not configured.' });

      const tenantId = req.params.tenantId;
      const email = String(req.body?.email || '').trim().toLowerCase();
      const useCurrentAccount = req.body?.use_current_account === true && !email;
      if (!useCurrentAccount && !/^\S+@\S+\.\S+$/.test(email)) {
        return res.status(400).json({ error: 'اكتب بريد حساب الموظف أو اختر تعيين الحساب الحالي.' });
      }

      const { data: tenant, error: tenantError } = await adminClient.from('poac_wallet_tenants')
        .select('id,name,status').eq('id', tenantId).maybeSingle();
      if (tenantError) throw tenantError;
      if (!tenant || tenant.status !== 'active') return res.status(404).json({ error: 'الشركة غير موجودة أو غير مفعّلة.' });

      let targetUser = req.user;
      if (!useCurrentAccount) {
        let found = null;
        for (let page = 1; page <= 20 && !found; page += 1) {
          const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage: 1000 });
          if (error) throw error;
          const users = data?.users || [];
          found = users.find((user) => String(user.email || '').toLowerCase() === email) || null;
          if (users.length < 1000) break;
        }
        if (!found) return res.status(404).json({ error: 'لا يوجد حساب مسجل بهذا البريد. أنشئ حساب مصطفى أولاً ثم أعد تعيين الصلاحية.' });
        targetUser = found;
      }

      const { data: currentMember, error: currentMemberError } = await adminClient.from('poac_wallet_tenant_members')
        .select('user_id,role,status').eq('tenant_id', tenantId).eq('user_id', targetUser.id).maybeSingle();
      if (currentMemberError) throw currentMemberError;
      if (currentMember && ['owner','manager'].includes(currentMember.role)) {
        return res.status(409).json({ error: `هذا الحساب لديه بالفعل صلاحية ${currentMember.role}، ولم يتم تغييرها.` });
      }

      const { data: member, error: memberError } = await adminClient.from('poac_wallet_tenant_members').upsert({
        tenant_id: tenantId, user_id: targetUser.id, role: 'staff', status: 'active'
      }, { onConflict: 'tenant_id,user_id' }).select('tenant_id,user_id,role,status,created_at').single();
      if (memberError) throw memberError;

      const targetEmail = targetUser.email || email || null;
      const { error: auditError } = await adminClient.from('poac_wallet_audit_logs').insert({
        tenant_id: tenantId, actor_user_id: req.user.id, action: 'team.member_assigned_staff',
        entity_type: 'tenant_member', entity_id: targetUser.id,
        metadata: { role: 'staff', email: targetEmail, assigned_current_account: targetUser.id === req.user.id }
      });
      // Assignment is already committed; do not report failure solely because audit logging failed.
      if (auditError) console.error('[POAC WALLET] Staff assignment audit log failed:', auditError.message);

      return res.status(200).json({
        tenant: { id: tenant.id, name: tenant.name },
        member: { ...member, email: targetEmail },
        assignedCurrentUser: targetUser.id === req.user.id
      });
    } catch (error) { next(error); }
  });

  router.get('/business/summary', auth, requireTenantRole('owner','manager','staff','cashier','analyst'), async (req, res, next) => {
    try {
      const [customers, memberships, branches, rewards] = await Promise.all([
        req.supabase.from('poac_wallet_customers').select('id', { count: 'exact', head: true }).eq('tenant_id', req.tenantId),
        req.supabase.from('poac_wallet_memberships').select('id,points_balance,stamps_balance', { count: 'exact' }).eq('tenant_id', req.tenantId),
        req.supabase.from('poac_wallet_branches').select('id', { count: 'exact', head: true }).eq('tenant_id', req.tenantId),
        req.supabase.from('poac_wallet_rewards').select('id', { count: 'exact', head: true }).eq('tenant_id', req.tenantId)
      ]);
      for (const result of [customers,memberships,branches,rewards]) if (result.error) throw result.error;
      const totalPoints = (memberships.data || []).reduce((sum, row) => sum + Number(row.points_balance || 0), 0);
      const totalStamps = (memberships.data || []).reduce((sum, row) => sum + Number(row.stamps_balance || 0), 0);
      return res.json({ customers: customers.count || 0, memberships: memberships.count || 0, branches: branches.count || 0, rewards: rewards.count || 0, outstandingPoints: totalPoints, outstandingStamps: totalStamps });
    } catch (error) { next(error); }
  });

  router.get('/business/programs', auth, requireTenantRole('owner','manager','staff','cashier','analyst'), async (req, res, next) => {
    try {
      const { data, error } = await req.supabase.from('poac_wallet_loyalty_programs').select('id,name,currency,points_per_unit,earn_mode,stamps_per_visit,max_stamps_per_card,is_active').eq('tenant_id', req.tenantId).order('created_at');
      if (error) throw error;
      return res.json({ programs: data || [] });
    } catch (error) { next(error); }
  });

  router.get('/business/memberships', auth, requireTenantRole('owner','manager','staff','cashier','analyst'), async (req, res, next) => {
    try {
      const { data, error } = await req.supabase.from('poac_wallet_memberships')
        .select('id,card_number,points_balance,stamps_balance,status,customer_id,program_id,poac_wallet_loyalty_programs(earn_mode,stamps_per_visit,max_stamps_per_card)')
        .eq('tenant_id', req.tenantId).order('created_at', { ascending: false }).limit(100);
      if (error) throw error;
      return res.json({ memberships: data || [] });
    } catch (error) { next(error); }
  });

  router.post('/business/programs', auth, requireTenantRole('owner','manager'), async (req, res, next) => {
    try {
      const { name, currency, points_per_unit } = req.body || {};
      if (!name || !Number.isFinite(Number(points_per_unit || 1)) || Number(points_per_unit || 1) <= 0) return res.status(400).json({ error: 'Program name and positive points_per_unit are required.' });
      const { data, error } = await req.supabase.from('poac_wallet_loyalty_programs').insert({ tenant_id: req.tenantId, name, currency: currency || 'EGP', points_per_unit: Number(points_per_unit || 1) }).select('*').single();
      if (error) throw error;
      return res.status(201).json({ program: data });
    } catch (error) { next(error); }
  });

  router.get('/business/branding', auth, requireTenantRole('owner','manager'), async (req, res, next) => {
    try {
      const { data, error } = await req.supabase.from('poac_wallet_tenants')
        .select('id,name,logo_url,stamp_image_url,primary_color,accent_color,default_language')
        .eq('id', req.tenantId).single();
      if (error) throw error;
      return res.json({ tenant: data });
    } catch (error) { next(error); }
  });


  // Upload a small tenant-specific stamp icon used inside completed visit circles.
  router.post('/business/stamp-image', auth, requireTenantRole('owner','manager'), async (req, res, next) => {
    try {
      if (!adminClient) return res.status(503).json({ error: 'Supabase service role key is not configured.' });
      const dataUrl = String(req.body?.data_url || '');
      const match = dataUrl.match(/^data:(image\/webp|image\/png|image\/jpeg);base64,([A-Za-z0-9+/=]+)$/);
      if (!match) return res.status(400).json({ error: 'ملف الصورة غير صالح. ارفع PNG أو JPG أو WebP.' });
      const contentType = match[1];
      const bytes = Buffer.from(match[2], 'base64');
      if (!bytes.length || bytes.length > 180 * 1024) return res.status(413).json({ error: 'حجم الأيقونة بعد الضغط يجب ألا يتجاوز 180 كيلوبايت.' });
      const extension = contentType === 'image/webp' ? 'webp' : contentType === 'image/png' ? 'png' : 'jpg';
      const objectPath = `${req.tenantId}/visit-stamp.${extension}`;
      const { error: uploadError } = await adminClient.storage.from('poac-wallet-assets').upload(objectPath, bytes, {
        contentType, upsert: true, cacheControl: '3600'
      });
      if (uploadError) throw uploadError;
      const { data: publicData } = adminClient.storage.from('poac-wallet-assets').getPublicUrl(objectPath);
      const stamp_image_url = publicData?.publicUrl;
      if (!stamp_image_url) throw new Error('تعذر إنشاء رابط عام للصورة.');
      const { error: updateError } = await adminClient.from('poac_wallet_tenants')
        .update({ stamp_image_url }).eq('id', req.tenantId);
      if (updateError) throw updateError;
      await adminClient.from('poac_wallet_audit_logs').insert({
        tenant_id: req.tenantId, actor_user_id: req.user.id,
        action: 'business.stamp_image_updated', entity_type: 'tenant',
        entity_id: req.tenantId, metadata: { stamp_image_url, content_type: contentType, size_bytes: bytes.length }
      });
      return res.json({ stamp_image_url });
    } catch (error) { next(error); }
  });

  router.patch('/business/branding', auth, requireTenantRole('owner','manager'), async (req, res, next) => {
    try {
      if (!adminClient) return res.status(503).json({ error: 'Supabase service role key is not configured.' });
      const { name, logo_url, primary_color, accent_color, default_language } = req.body || {};
      const patch = {};
      if (name !== undefined) {
        if (String(name).trim().length < 2 || String(name).trim().length > 80) return res.status(400).json({ error: 'Business name must be between 2 and 80 characters.' });
        patch.name = String(name).trim();
      }
      if (logo_url !== undefined) {
        if (logo_url === null || logo_url === '') patch.logo_url = null;
        else {
          let parsed;
          try { parsed = new URL(String(logo_url)); } catch { return res.status(400).json({ error: 'Logo URL is invalid.' }); }
          if (parsed.protocol !== 'https:' || !config.walletAssetHosts?.includes(parsed.hostname.toLowerCase())) {
            return res.status(400).json({ error: 'Logo must be HTTPS and hosted on APP_URL, SUPABASE_URL or a hostname listed in WALLET_ASSET_HOSTS.' });
          }
          patch.logo_url = parsed.toString();
        }
      }
      for (const [key, value] of [['primary_color', primary_color], ['accent_color', accent_color]]) {
        if (value !== undefined) {
          if (!/^#[0-9a-f]{6}$/i.test(String(value))) return res.status(400).json({ error: `${key} must be a six-digit HEX color.` });
          patch[key] = String(value);
        }
      }
      if (default_language !== undefined) {
        if (!['ar','en'].includes(default_language)) return res.status(400).json({ error: 'default_language must be ar or en.' });
        patch.default_language = default_language;
      }
      if (!Object.keys(patch).length) return res.status(400).json({ error: 'No branding fields were supplied.' });
      const { data: tenant, error } = await adminClient.from('poac_wallet_tenants').update(patch)
        .eq('id', req.tenantId).select('id,name,logo_url,stamp_image_url,primary_color,accent_color,default_language').single();
      if (error) throw error;
      await adminClient.from('poac_wallet_audit_logs').insert({ tenant_id: req.tenantId, actor_user_id: req.user.id, action: 'business.branding_updated', entity_type: 'tenant', entity_id: req.tenantId, metadata: patch });
      const sync = { googleClass: null, appleDevices: null };
      if (googleReadiness(config).configured) {
        try { sync.googleClass = await updateGoogleClass({ config, tenant }); }
        catch (syncError) { sync.googleClass = { updated: false, error: syncError.message }; }
      } else sync.googleClass = { updated: false, reason: 'Google Wallet credentials are not configured.' };
      const { data: cards, error: cardsError } = await adminClient.from('poac_wallet_cards')
        .select('membership_id,google_object_id,apple_serial').eq('tenant_id', req.tenantId);
      if (cardsError) throw cardsError;
      const updatedAt = new Date().toISOString();
      const { error: timestampError } = await adminClient.from('poac_wallet_cards').update({ apple_updated_at: updatedAt }).eq('tenant_id', req.tenantId);
      if (timestampError) throw timestampError;
      if (apnsReadiness(config).configured) {
        const notifications = await Promise.all((cards || []).map((card) => notifyAppleDevices({ config, adminClient, serialNumber: card.apple_serial }).catch((pushError) => ({ sent: 0, error: pushError.message }))));
        sync.appleDevices = { registered: notifications.reduce((sum, item) => sum + Number(item.registered || 0), 0), sent: notifications.reduce((sum, item) => sum + Number(item.sent || 0), 0) };
      } else sync.appleDevices = { sent: 0, reason: 'APNs credentials are not configured.' };
      return res.json({ tenant, walletSync: sync });
    } catch (error) { next(error); }
  });

  router.get('/business/branches', auth, requireTenantRole('owner','manager','staff','cashier','analyst'), async (req, res, next) => {
    try {
      const { data, error } = await req.supabase.from('poac_wallet_branches')
        .select('id,name,address,is_active').eq('tenant_id', req.tenantId)
        .eq('is_active', true).order('name');
      if (error) throw error;
      return res.json({ branches: data || [] });
    } catch (error) { next(error); }
  });

  router.post('/business/branches', auth, requireTenantRole('owner','manager'), async (req, res, next) => {
    try {
      const { name, address, phone } = req.body || {};
      if (!name) return res.status(400).json({ error: 'Branch name is required.' });
      const { data, error } = await req.supabase.from('poac_wallet_branches').insert({ tenant_id: req.tenantId, name, address: address || null, phone: phone || null }).select('*').single();
      if (error) throw error;
      return res.status(201).json({ branch: data });
    } catch (error) { next(error); }
  });

  router.post('/business/rewards', auth, requireTenantRole('owner','manager'), async (req, res, next) => {
    try {
      const { title, description, points_cost, quantity_limit } = req.body || {};
      if (!title || !Number.isInteger(Number(points_cost)) || Number(points_cost) <= 0 || (quantity_limit != null && (!Number.isInteger(Number(quantity_limit)) || Number(quantity_limit) < 0))) return res.status(400).json({ error: 'title, positive points_cost and an optional non-negative integer quantity_limit are required.' });
      const { data, error } = await req.supabase.from('poac_wallet_rewards').insert({ tenant_id: req.tenantId, title, description: description || null, points_cost: Number(points_cost), quantity_limit: quantity_limit == null ? null : Number(quantity_limit) }).select('*').single();
      if (error) throw error;
      return res.status(201).json({ reward: data });
    } catch (error) { next(error); }
  });

  // Visit-card reward is configured by the business owner/manager, then issued by staff only at 10/10.
  router.get('/business/visit-reward', auth, requireTenantRole('owner','manager','staff','cashier','analyst'), async (req, res, next) => {
    try {
      const programId = String(req.query.program_id || '').trim();
      if (!programId) return res.status(400).json({ error: 'program_id is required.' });
      const { data, error } = await req.supabase.from('poac_wallet_rewards')
        .select('id,tenant_id,program_id,title,description,reward_mode,voucher_validity_days,is_active,created_at')
        .eq('tenant_id', req.tenantId).eq('program_id', programId)
        .eq('reward_mode', 'visit_card').eq('is_active', true).maybeSingle();
      if (error) throw error;
      return res.json({ reward: data || null });
    } catch (error) { next(error); }
  });

  router.post('/business/visit-reward', auth, requireTenantRole('owner','manager'), async (req, res, next) => {
    try {
      const { program_id, title, description, voucher_validity_days } = req.body || {};
      if (!program_id || !title || String(title).trim().length < 2 || String(title).trim().length > 100) return res.status(400).json({ error: 'program_id and a reward title between 2 and 100 characters are required.' });
      if (description && String(description).length > 500) return res.status(400).json({ error: 'description must be 500 characters or fewer.' });
      const days = Number(voucher_validity_days ?? 30);
      if (!Number.isInteger(days) || days < 1 || days > 365) return res.status(400).json({ error: 'voucher_validity_days must be between 1 and 365.' });
      const { data: program, error: programError } = await req.supabase.from('poac_wallet_loyalty_programs')
        .select('id,earn_mode').eq('tenant_id', req.tenantId).eq('id', program_id).maybeSingle();
      if (programError) throw programError;
      if (!program || program.earn_mode !== 'visit') return res.status(404).json({ error: 'Visit loyalty program not found in the selected business.' });
      const { data, error } = await req.supabase.rpc('poac_wallet_set_visit_card_reward', {
        p_program_id: program_id,
        p_title: String(title).trim(),
        p_description: description ? String(description).trim() : null,
        p_voucher_validity_days: days
      });
      if (error) throw error;
      return res.status(201).json({ reward: data });
    } catch (error) { next(error); }
  });

  router.post('/business/customers', auth, requireTenantRole('owner','manager','staff','cashier'), async (req, res, next) => {
    try {
      const { full_name, phone, email, program_id } = req.body || {};
      if (!full_name || !phone || !program_id) return res.status(400).json({ error: 'full_name, phone and program_id are required.' });
      const { data, error } = await req.supabase.rpc('poac_wallet_create_customer_membership', {
        p_tenant_id: req.tenantId,
        p_program_id: program_id,
        p_full_name: full_name,
        p_phone: phone,
        p_email: email || null
      });
      if (error) throw error;
      return res.status(201).json(data);
    } catch (error) { next(error); }
  });

  router.get('/business/team', auth, requireTenantRole('owner','manager'), async (req, res, next) => {
    try {
      if (!adminClient) return res.status(503).json({ error: 'Supabase service role key is not configured.' });
      const { data, error } = await adminClient.from('poac_wallet_tenant_members')
        .select('user_id,role,status,created_at').eq('tenant_id', req.tenantId).order('created_at');
      if (error) throw error;
      const members = await Promise.all((data || []).map(async (member) => {
        const { data: authUser } = await adminClient.auth.admin.getUserById(member.user_id);
        return { ...member, email: authUser?.user?.email || null };
      }));
      return res.json({ members });
    } catch (error) { next(error); }
  });

  router.post('/business/team', auth, requireTenantRole('owner','manager'), async (req, res, next) => {
    try {
      if (!adminClient) return res.status(503).json({ error: 'Supabase service role key is not configured.' });
      const { email, role } = req.body || {};
      const allowedForOwner = ['manager','staff','cashier','marketer','analyst'];
      const allowedForManager = ['staff','cashier','marketer','analyst'];
      const allowed = req.tenantRole === 'owner' ? allowedForOwner : allowedForManager;
      if (!email || !/^\S+@\S+\.\S+$/.test(email) || !allowed.includes(role)) {
        return res.status(400).json({ error: 'A valid email and an allowed non-owner team role are required.' });
      }
      const invite = await adminClient.auth.admin.inviteUserByEmail(email);
      if (invite.error) throw invite.error;
      const userId = invite.data?.user?.id;
      if (!userId) throw new Error('Supabase did not return the invited team member.');
      const { data, error } = await adminClient.from('poac_wallet_tenant_members').upsert({
        tenant_id: req.tenantId, user_id: userId, role, status: 'active'
      }, { onConflict: 'tenant_id,user_id' }).select('user_id,role,status,created_at').single();
      if (error) throw error;
      await adminClient.from('poac_wallet_audit_logs').insert({
        tenant_id: req.tenantId, actor_user_id: req.user.id, action: 'team.member_invited',
        entity_type: 'tenant_member', entity_id: userId, metadata: { role, email }
      });
      return res.status(201).json({ member: data, invitationSent: true });
    } catch (error) { next(error); }
  });

  router.patch('/business/team/:userId', auth, requireTenantRole('owner','manager'), async (req, res, next) => {
    try {
      if (!adminClient) return res.status(503).json({ error: 'Supabase service role key is not configured.' });
      const { status } = req.body || {};
      if (!['active','suspended'].includes(status)) return res.status(400).json({ error: 'status must be active or suspended.' });
      const { data: target, error: targetError } = await adminClient.from('poac_wallet_tenant_members')
        .select('user_id,role').eq('tenant_id', req.tenantId).eq('user_id', req.params.userId).maybeSingle();
      if (targetError) throw targetError;
      if (!target || target.role === 'owner' || target.user_id === req.user.id) return res.status(403).json({ error: 'This team member cannot be changed by this action.' });
      if (req.tenantRole === 'manager' && target.role === 'manager') return res.sendStatus(403);
      const { data, error } = await adminClient.from('poac_wallet_tenant_members')
        .update({ status }).eq('tenant_id', req.tenantId).eq('user_id', req.params.userId)
        .select('user_id,role,status').single();
      if (error) throw error;
      await adminClient.from('poac_wallet_audit_logs').insert({
        tenant_id: req.tenantId, actor_user_id: req.user.id, action: `team.member_${status}`,
        entity_type: 'tenant_member', entity_id: target.user_id
      });
      return res.json({ member: data });
    } catch (error) { next(error); }
  });

  router.post('/staff/lookup-qr', auth, requireTenantRole('owner','manager','staff','cashier'), async (req, res, next) => {
    try {
      const raw = String(req.body?.qr_token || req.body?.search || req.body?.identifier || '').trim();
      if (!raw || raw.length > 256) return res.status(400).json({ error: 'أدخل رقم الهاتف أو امسح QR العميل أولاً.' });

      // QR token, membership UUID, or printed card number.
      const membershipSelect = 'id,tenant_id,customer_id,program_id,card_number,qr_token,points_balance,stamps_balance,visit_card_cycle,status';
      let membership = null;
      const directLookups = [];
      if (raw.length >= 24) directLookups.push(['qr_token', raw]);
      if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(raw)) directLookups.push(['id', raw]);
      if (/^[a-z0-9-]{4,40}$/i.test(raw)) directLookups.push(['card_number', raw]);
      for (const [column, value] of directLookups) {
        const result = await req.supabase.from('poac_wallet_memberships').select(membershipSelect)
          .eq('tenant_id', req.tenantId).eq(column, value).maybeSingle();
        if (result.error) throw result.error;
        if (result.data) { membership = result.data; break; }
      }

      // If no card identifier matched, resolve the customer's phone in this tenant.
      if (!membership) {
        const normalizedPhone = raw.replace(/[\s().-]/g, '');
        const digitsOnly = normalizedPhone.replace(/\D/g, '');
        if (digitsOnly.length < 8 || digitsOnly.length > 15) {
          return res.status(404).json({ error: 'لم نعثر على عميل بهذا الرقم أو رمز البطاقة.' });
        }
        const phoneVariants = [normalizedPhone, normalizedPhone.replace(/^\+/, ''), `+${digitsOnly}`];
        // Support Egyptian local (01xxxxxxxxx) and international (+201xxxxxxxxx) input.
        if (digitsOnly.startsWith('20') && digitsOnly.length === 12) phoneVariants.push(`0${digitsOnly.slice(2)}`);
        if (digitsOnly.startsWith('0') && digitsOnly.length === 11) phoneVariants.push(`+20${digitsOnly.slice(1)}`);
        const uniquePhoneVariants = [...new Set(phoneVariants)];
        let customer = null;
        for (const phone of uniquePhoneVariants) {
          const result = await req.supabase.from('poac_wallet_customers')
            .select('id,full_name,phone,birth_date').eq('tenant_id', req.tenantId).eq('phone', phone).maybeSingle();
          if (result.error) throw result.error;
          if (result.data) { customer = result.data; break; }
        }
        if (!customer) return res.status(404).json({ error: 'لم نعثر على عميل بهذا الرقم أو رمز البطاقة.' });
        const result = await req.supabase.from('poac_wallet_memberships').select(membershipSelect)
          .eq('tenant_id', req.tenantId).eq('customer_id', customer.id).maybeSingle();
        if (result.error) throw result.error;
        membership = result.data;
        if (!membership) return res.status(404).json({ error: 'تم العثور على العميل ولكن لا توجد له عضوية في هذا النشاط.' });
      }

      const [customerResult, programResult, vouchersResult, transactionsResult, visitsResult] = await Promise.all([
        req.supabase.from('poac_wallet_customers').select('full_name,phone,birth_date').eq('tenant_id', req.tenantId).eq('id', membership.customer_id).maybeSingle(),
        req.supabase.from('poac_wallet_loyalty_programs').select('name,earn_mode,stamps_per_visit,max_stamps_per_card').eq('tenant_id', req.tenantId).eq('id', membership.program_id).maybeSingle(),
        req.supabase.from('poac_wallet_redemptions').select('id,membership_id,voucher_code,status,created_at,used_at,voucher_expires_at,reward_title_snapshot,reward_description_snapshot,card_cycle').eq('tenant_id', req.tenantId).eq('membership_id', membership.id).not('voucher_code', 'is', null).order('created_at', { ascending: false }).limit(10),
        req.supabase.from('poac_wallet_loyalty_transactions').select('id,entry_type,points_delta,reason,created_at,branch_id').eq('tenant_id', req.tenantId).eq('membership_id', membership.id).order('created_at', { ascending: false }).limit(50),
        req.supabase.from('poac_wallet_visit_stamps').select('id,stamp_number,stamps_added,created_at,branch_id').eq('tenant_id', req.tenantId).eq('membership_id', membership.id).order('created_at', { ascending: false }).limit(50)
      ]);
      for (const result of [customerResult, programResult, vouchersResult, transactionsResult, visitsResult]) {
        if (result.error) throw result.error;
      }

      const branchIds = [...new Set([
        ...(transactionsResult.data || []).map((item) => item.branch_id),
        ...(visitsResult.data || []).map((item) => item.branch_id)
      ].filter(Boolean))];
      let branchNames = new Map();
      if (branchIds.length) {
        const { data: branchRows, error: branchesError } = await req.supabase.from('poac_wallet_branches')
          .select('id,name').eq('tenant_id', req.tenantId).in('id', branchIds);
        if (branchesError) throw branchesError;
        branchNames = new Map((branchRows || []).map((branch) => [branch.id, branch.name]));
      }
      const transactionHistory = (transactionsResult.data || []).map((item) => ({
        id: item.id, kind: item.entry_type, points_delta: Number(item.points_delta),
        description: item.reason || 'معاملة نقاط', created_at: item.created_at,
        branch_name: branchNames.get(item.branch_id) || '—'
      }));
      const visitHistory = (visitsResult.data || []).map((item) => ({
        id: item.id, kind: 'visit', points_delta: Number(item.stamps_added),
        description: `زيارة رقم ${item.stamp_number}`, created_at: item.created_at,
        branch_name: branchNames.get(item.branch_id) || '—'
      }));
      const history = [...transactionHistory, ...visitHistory]
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 100);

      return res.json({ membership: {
        ...membership,
        customer: customerResult.data || null,
        program: programResult.data || null,
        vouchers: vouchersResult.data || [],
        history
      } });
    } catch (error) { next(error); }
  });

  async function assertMembershipAccess(req, membershipId) {
    const { data, error } = await req.supabase.from('poac_wallet_memberships').select('id,tenant_id,customer_id')
      .eq('id', membershipId).maybeSingle();
    if (error) throw error;
    if (!data) {
      const missing = new Error('Membership not found or access denied.');
      missing.status = 404;
      throw missing;
    }
    return data;
  }

  router.get('/wallet/:membershipId/google-link', auth, async (req, res, next) => {
    try {
      await assertMembershipAccess(req, req.params.membershipId);
      if (!adminClient) return res.status(503).json({ error: 'Supabase service role key is not configured.' });
      const context = await loadMembershipContext(adminClient, req.params.membershipId);
      const walletCard = await getOrCreateWalletCard({ config, adminClient, tenant: context.tenant, membership: context.membership });
      const result = await createOrUpdateGooglePass({ config, ...context, walletCard });
      await updateWalletCard({ adminClient, walletCard, patch: { google_class_id: result.classId, google_object_id: result.objectId } });
      return res.json({ provider: 'google', saveUrl: result.saveUrl, classId: result.classId, objectId: result.objectId });
    } catch (error) { next(error); }
  });

  router.get('/wallet/:membershipId/apple-pass', auth, async (req, res, next) => {
    try {
      await assertMembershipAccess(req, req.params.membershipId);
      if (!adminClient) return res.status(503).json({ error: 'Supabase service role key is not configured.' });
      const context = await loadMembershipContext(adminClient, req.params.membershipId);
      const walletCard = await getOrCreateWalletCard({ config, adminClient, tenant: context.tenant, membership: context.membership });
      const buffer = await createApplePass({ config, ...context, walletCard });
      res.set({ 'Content-Type': 'application/vnd.apple.pkpass', 'Content-Disposition': `attachment; filename="${walletCard.apple_serial}.pkpass"` });
      return res.send(buffer);
    } catch (error) { next(error); }
  });

  async function syncWallets(membershipId) {
    if (!adminClient) return { skipped: true, reason: 'Supabase admin client unavailable' };
    const context = await loadMembershipContext(adminClient, membershipId);
    const { data: walletCard, error } = await adminClient.from('poac_wallet_cards').select('*').eq('membership_id', membershipId).maybeSingle();
    if (error) throw error;
    if (!walletCard) return { noCardIssued: true };
    const results = {};
    if (walletCard.google_object_id && googleReadiness(config).configured) {
      try { results.google = await updateGooglePass({ config, ...context }); }
      catch (error) { results.google = { updated: false, error: error.message }; }
    }
    const updatedAt = new Date().toISOString();
    const { error: updateError } = await adminClient.from('poac_wallet_cards').update({ apple_updated_at: updatedAt }).eq('id', walletCard.id);
    if (updateError) throw updateError;
    if (apnsReadiness(config).configured) {
      try { results.apple = await notifyAppleDevices({ config, adminClient, serialNumber: walletCard.apple_serial }); }
      catch (error) { results.apple = { sent: false, error: error.message }; }
    } else {
      results.apple = { sent: false, reason: 'APNs credentials are not configured.' };
    }
    return results;
  }

  // Unified staff activity ledger: points transactions and visit stamps, scoped to the selected tenant.
  // Uses the authenticated tenant client so tenant membership and RLS remain enforced.
  router.get('/staff/activity', auth, requireTenantRole('owner','manager','staff','cashier'), async (req, res, next) => {
    try {
      const requestedLimit = Number.parseInt(String(req.query.limit || '400'), 10);
      const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(1000, requestedLimit)) : 400;
      const branchId = String(req.query.branch_id || '').trim();
      let transactionsQuery = req.supabase.from('poac_wallet_loyalty_transactions')
        .select('id,membership_id,branch_id,entry_type,points_delta,reason,created_at')
        .eq('tenant_id', req.tenantId).order('created_at', { ascending: false }).limit(limit);
      let visitsQuery = req.supabase.from('poac_wallet_visit_stamps')
        .select('id,membership_id,branch_id,stamp_number,stamps_added,created_at,card_cycle')
        .eq('tenant_id', req.tenantId).order('created_at', { ascending: false }).limit(limit);
      if (branchId) {
        transactionsQuery = transactionsQuery.eq('branch_id', branchId);
        visitsQuery = visitsQuery.eq('branch_id', branchId);
      }
      const [transactionsResult, visitsResult] = await Promise.all([transactionsQuery, visitsQuery]);
      if (transactionsResult.error) throw transactionsResult.error;
      if (visitsResult.error) throw visitsResult.error;

      const sourceRows = [
        ...(transactionsResult.data || []).map((row) => ({ ...row, activity_kind: 'transaction' })),
        ...(visitsResult.data || []).map((row) => ({ ...row, activity_kind: 'visit' }))
      ].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, limit);
      if (!sourceRows.length) {
        const daily = Array.from({ length: 7 }, (_, index) => {
          const date = new Date(); date.setUTCHours(0, 0, 0, 0); date.setUTCDate(date.getUTCDate() - (6 - index));
          return { date: date.toISOString().slice(0, 10), points_earned: 0, points_redeemed: 0, visits: 0 };
        });
        return res.json({ activities: [], metrics: { points_earned: 0, points_redeemed: 0, visits: 0, customers: 0 }, daily, limit });
      }

      const membershipIds = [...new Set(sourceRows.map((row) => row.membership_id).filter(Boolean))];
      const branchIds = [...new Set(sourceRows.map((row) => row.branch_id).filter(Boolean))];
      const { data: memberships, error: membershipsError } = await req.supabase.from('poac_wallet_memberships')
        .select('id,customer_id,program_id,points_balance,stamps_balance,card_number')
        .eq('tenant_id', req.tenantId).in('id', membershipIds);
      if (membershipsError) throw membershipsError;
      const customerIds = [...new Set((memberships || []).map((row) => row.customer_id).filter(Boolean))];
      const programIds = [...new Set((memberships || []).map((row) => row.program_id).filter(Boolean))];
      const [customersResult, branchesResult, programsResult] = await Promise.all([
        customerIds.length ? req.supabase.from('poac_wallet_customers').select('id,full_name,phone').eq('tenant_id', req.tenantId).in('id', customerIds) : Promise.resolve({ data: [], error: null }),
        branchIds.length ? req.supabase.from('poac_wallet_branches').select('id,name').eq('tenant_id', req.tenantId).in('id', branchIds) : Promise.resolve({ data: [], error: null }),
        programIds.length ? req.supabase.from('poac_wallet_loyalty_programs').select('id,name,earn_mode,max_stamps_per_card').eq('tenant_id', req.tenantId).in('id', programIds) : Promise.resolve({ data: [], error: null })
      ]);
      for (const result of [customersResult, branchesResult, programsResult]) if (result.error) throw result.error;
      const membershipById = new Map((memberships || []).map((row) => [row.id, row]));
      const customerById = new Map((customersResult.data || []).map((row) => [row.id, row]));
      const branchById = new Map((branchesResult.data || []).map((row) => [row.id, row.name]));
      const programById = new Map((programsResult.data || []).map((row) => [row.id, row]));
      const activities = sourceRows.map((row) => {
        const membership = membershipById.get(row.membership_id) || {};
        const customer = customerById.get(membership.customer_id) || {};
        const program = programById.get(membership.program_id) || {};
        const isVisit = row.activity_kind === 'visit';
        return {
          id: row.id,
          kind: isVisit ? 'visit' : row.entry_type,
          created_at: row.created_at,
          customer_name: customer.full_name || '—',
          customer_phone: customer.phone || '—',
          branch_name: branchById.get(row.branch_id) || '—',
          branch_id: row.branch_id || null,
          program_name: program.name || 'برنامج الولاء',
          earn_mode: program.earn_mode || 'purchase',
          amount: isVisit ? Number(row.stamps_added || 1) : Number(row.points_delta || 0),
          unit: isVisit ? 'زيارة' : 'نقطة',
          description: isVisit ? `زيارة رقم ${Number(row.stamp_number || 0)}` : (row.reason || (row.entry_type === 'redeem' ? 'صرف نقاط' : 'معاملة نقاط')),
          current_balance: Number(isVisit ? membership.stamps_balance || 0 : membership.points_balance || 0),
          points_balance: Number(membership.points_balance || 0),
          stamps_balance: Number(membership.stamps_balance || 0),
          max_stamps_per_card: Number(program.max_stamps_per_card || 10),
          card_number: membership.card_number || '—'
        };
      });

      const today = new Date(); today.setUTCHours(0, 0, 0, 0);
      const firstDay = new Date(today); firstDay.setUTCDate(firstDay.getUTCDate() - 6);
      const dailyMap = new Map();
      for (let index = 0; index < 7; index += 1) {
        const date = new Date(firstDay); date.setUTCDate(date.getUTCDate() + index);
        const key = date.toISOString().slice(0, 10);
        dailyMap.set(key, { date: key, points_earned: 0, points_redeemed: 0, visits: 0 });
      }
      const metrics = { points_earned: 0, points_redeemed: 0, visits: 0, customers: 0 };
      const recentCustomerIds = new Set();
      const membershipCustomerMap = new Map((memberships || []).map((row) => [row.id, row.customer_id]));
      for (const row of sourceRows) {
        const key = new Date(row.created_at).toISOString().slice(0, 10);
        const day = dailyMap.get(key);
        if (membershipCustomerMap.has(row.membership_id)) recentCustomerIds.add(membershipCustomerMap.get(row.membership_id));
        if (!day) continue;
        if (row.activity_kind === 'visit') {
          const value = Number(row.stamps_added || 1); day.visits += value; metrics.visits += value;
        } else if (Number(row.points_delta) > 0) {
          day.points_earned += Number(row.points_delta); metrics.points_earned += Number(row.points_delta);
        } else if (Number(row.points_delta) < 0) {
          day.points_redeemed += Math.abs(Number(row.points_delta)); metrics.points_redeemed += Math.abs(Number(row.points_delta));
        }
      }
      metrics.customers = recentCustomerIds.size;
      return res.json({ activities, metrics, daily: [...dailyMap.values()], limit });
    } catch (error) { next(error); }
  });

  // Tenant-scoped visit ledger for the employee workspace. Customer details and balances
  // are fetched through the authenticated tenant-scoped client so existing RLS remains active.
  router.get('/staff/visit-history', auth, requireTenantRole('owner','manager','staff','cashier'), async (req, res, next) => {
    try {
      const requestedLimit = Number.parseInt(String(req.query.limit || '250'), 10);
      const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(500, requestedLimit)) : 250;
      let visitsQuery = req.supabase.from('poac_wallet_visit_stamps')
        .select('id,membership_id,branch_id,stamp_number,stamps_added,created_at,card_cycle')
        .eq('tenant_id', req.tenantId)
        .order('created_at', { ascending: false })
        .limit(limit);
      const branchId = String(req.query.branch_id || '').trim();
      if (branchId) visitsQuery = visitsQuery.eq('branch_id', branchId);
      const { data: visitRows, error: visitsError } = await visitsQuery;
      if (visitsError) throw visitsError;
      if (!visitRows?.length) return res.json({ visits: [], limit });

      const membershipIds = [...new Set(visitRows.map((row) => row.membership_id).filter(Boolean))];
      const branchIds = [...new Set(visitRows.map((row) => row.branch_id).filter(Boolean))];
      const { data: memberships, error: membershipsError } = await req.supabase.from('poac_wallet_memberships')
        .select('id,customer_id,program_id,points_balance,stamps_balance,card_number')
        .eq('tenant_id', req.tenantId).in('id', membershipIds);
      if (membershipsError) throw membershipsError;
      const customerIds = [...new Set((memberships || []).map((row) => row.customer_id).filter(Boolean))];
      const programIds = [...new Set((memberships || []).map((row) => row.program_id).filter(Boolean))];
      const [customersResult, branchesResult, programsResult] = await Promise.all([
        customerIds.length ? req.supabase.from('poac_wallet_customers').select('id,full_name,phone').eq('tenant_id', req.tenantId).in('id', customerIds) : Promise.resolve({ data: [], error: null }),
        branchIds.length ? req.supabase.from('poac_wallet_branches').select('id,name').eq('tenant_id', req.tenantId).in('id', branchIds) : Promise.resolve({ data: [], error: null }),
        programIds.length ? req.supabase.from('poac_wallet_loyalty_programs').select('id,earn_mode,max_stamps_per_card').eq('tenant_id', req.tenantId).in('id', programIds) : Promise.resolve({ data: [], error: null })
      ]);
      for (const result of [customersResult, branchesResult, programsResult]) if (result.error) throw result.error;

      const membershipById = new Map((memberships || []).map((row) => [row.id, row]));
      const customerById = new Map((customersResult.data || []).map((row) => [row.id, row]));
      const branchById = new Map((branchesResult.data || []).map((row) => [row.id, row.name]));
      const programById = new Map((programsResult.data || []).map((row) => [row.id, row]));
      const visits = visitRows.map((visit) => {
        const membership = membershipById.get(visit.membership_id) || {};
        const customer = customerById.get(membership.customer_id) || {};
        const program = programById.get(membership.program_id) || {};
        return {
          id: visit.id,
          created_at: visit.created_at,
          customer_name: customer.full_name || '—',
          customer_phone: customer.phone || '—',
          branch_name: branchById.get(visit.branch_id) || '—',
          card_number: membership.card_number || '—',
          stamp_number: Number(visit.stamp_number || 0),
          stamps_added: Number(visit.stamps_added || 1),
          current_balance: Number(program.earn_mode === 'visit' ? membership.stamps_balance || 0 : membership.points_balance || 0),
          points_balance: Number(membership.points_balance || 0),
          max_stamps_per_card: Number(program.max_stamps_per_card || 10),
          earn_mode: program.earn_mode || 'visit'
        };
      });
      return res.json({ visits, limit });
    } catch (error) { next(error); }
  });

  router.post('/staff/record-visit', auth, requireTenantRole('owner','manager','staff','cashier'), async (req, res, next) => {
    try {
      const { membership_id, branch_id, idempotency_key } = req.body || {};
      if (!membership_id || !branch_id || !idempotency_key) {
        return res.status(400).json({ error: 'membership_id, branch_id and idempotency_key are required.' });
      }
      const { data, error } = await req.supabase.rpc('poac_wallet_record_visit', {
        p_membership_id: membership_id,
        p_branch_id: branch_id,
        p_idempotency_key: idempotency_key
      });
      if (error) throw error;
      let walletSync = null;
      try { walletSync = await syncWallets(membership_id); }
      catch (syncError) { walletSync = { error: syncError.message, visitWasSaved: true }; }
      return res.json({ result: data, walletSync });
    } catch (error) { next(error); }
  });

  router.post('/staff/redeem-visit-card', auth, requireTenantRole('owner','manager','staff','cashier'), async (req, res, next) => {
    try {
      const { membership_id, branch_id, idempotency_key } = req.body || {};
      if (!membership_id || !branch_id || !idempotency_key) return res.status(400).json({ error: 'membership_id, branch_id and idempotency_key are required.' });
      const { data: membership, error: membershipError } = await req.supabase.from('poac_wallet_memberships')
        .select('id').eq('tenant_id', req.tenantId).eq('id', membership_id).maybeSingle();
      if (membershipError) throw membershipError;
      if (!membership) return res.status(404).json({ error: 'Membership not found in the selected business.' });
      const { data, error } = await req.supabase.rpc('poac_wallet_redeem_visit_card', {
        p_membership_id: membership_id,
        p_branch_id: branch_id,
        p_idempotency_key: idempotency_key
      });
      if (error) throw error;
      let walletSync = null;
      try { walletSync = await syncWallets(membership_id); }
      catch (syncError) { walletSync = { error: syncError.message, voucherWasIssued: true }; }
      return res.json({ result: data, walletSync });
    } catch (error) { next(error); }
  });

  router.post('/staff/use-visit-voucher', auth, requireTenantRole('owner','manager','staff','cashier'), async (req, res, next) => {
    try {
      const { redemption_id, branch_id } = req.body || {};
      if (!redemption_id || !branch_id) return res.status(400).json({ error: 'redemption_id and branch_id are required.' });
      const { data: redemption, error: redemptionError } = await req.supabase.from('poac_wallet_redemptions')
        .select('id').eq('tenant_id', req.tenantId).eq('id', redemption_id).not('voucher_code', 'is', null).maybeSingle();
      if (redemptionError) throw redemptionError;
      if (!redemption) return res.status(404).json({ error: 'Voucher not found in the selected business.' });
      const { data, error } = await req.supabase.rpc('poac_wallet_mark_visit_voucher_used', {
        p_redemption_id: redemption_id,
        p_branch_id: branch_id
      });
      if (error) throw error;
      return res.json({ result: data });
    } catch (error) { next(error); }
  });

  router.post('/staff/record-sale', auth, requireTenantRole('owner','manager','staff','cashier'), async (req, res, next) => {
    try {
      const { membership_id, amount, sale_reference, idempotency_key, branch_id } = req.body || {};
      if (!membership_id || !Number.isFinite(Number(amount)) || Number(amount) <= 0 || !idempotency_key) {
        return res.status(400).json({ error: 'membership_id, positive amount and idempotency_key are required.' });
      }
      const { data, error } = await req.supabase.rpc('poac_wallet_record_sale_and_award_points', {
        p_membership_id: membership_id,
        p_amount: Number(amount),
        p_sale_reference: sale_reference || null,
        p_idempotency_key: idempotency_key,
        p_branch_id: branch_id || null
      });
      if (error) throw error;
      let walletSync = null;
      try { walletSync = await syncWallets(membership_id); }
      catch (syncError) { walletSync = { error: syncError.message, saleWasSaved: true }; }
      return res.json({ result: data, walletSync });
    } catch (error) { next(error); }
  });

  router.post('/staff/award-points', auth, requireTenantRole('owner','manager','staff','cashier'), async (req, res, next) => {
    try {
      const { membership_id, points, reason, idempotency_key, branch_id } = req.body || {};
      if (!membership_id || !Number.isInteger(Number(points)) || Number(points) <= 0 || !idempotency_key) {
        return res.status(400).json({ error: 'membership_id, positive integer points and idempotency_key are required.' });
      }
      const { data, error } = await req.supabase.rpc('poac_wallet_award_points', {
        p_membership_id: membership_id,
        p_points: Number(points),
        p_reason: reason || 'Purchase points',
        p_idempotency_key: idempotency_key,
        p_branch_id: branch_id || null
      });
      if (error) throw error;
      let walletSync = null;
      try { walletSync = await syncWallets(membership_id); }
      catch (syncError) { walletSync = { error: syncError.message, ledgerWasSaved: true }; }
      return res.json({ result: data, walletSync });
    } catch (error) { next(error); }
  });

  router.post('/staff/redeem-reward', auth, requireTenantRole('owner','manager','staff','cashier'), async (req, res, next) => {
    try {
      const { membership_id, reward_id, idempotency_key, branch_id } = req.body || {};
      if (!membership_id || !reward_id || !idempotency_key) return res.status(400).json({ error: 'membership_id, reward_id and idempotency_key are required.' });
      const { data, error } = await req.supabase.rpc('poac_wallet_redeem_reward', {
        p_membership_id: membership_id,
        p_reward_id: reward_id,
        p_idempotency_key: idempotency_key,
        p_branch_id: branch_id || null
      });
      if (error) throw error;
      let walletSync = null;
      try { walletSync = await syncWallets(membership_id); }
      catch (syncError) { walletSync = { error: syncError.message, redemptionWasSaved: true }; }
      return res.json({ result: data, walletSync });
    } catch (error) { next(error); }
  });

  router.post('/customer/claim-memberships', auth, async (req, res, next) => {
    try {
      const { data, error } = await req.supabase.rpc('poac_wallet_claim_customer_memberships');
      if (error) throw error;
      return res.json({ linkedMemberships: Number(data || 0) });
    } catch (error) { next(error); }
  });

  router.patch('/platform/tenants/:tenantId', auth, async (req, res, next) => {
    try {
      const { data: platformAdmin, error: checkError } = await req.supabase.from('poac_wallet_platform_admins')
        .select('role').eq('user_id', req.user.id).maybeSingle();
      if (checkError) throw checkError;
      if (!platformAdmin || platformAdmin.role !== 'super_admin') return res.sendStatus(403);
      if (!adminClient) return res.status(503).json({ error: 'Supabase service role key is not configured.' });
      const { status } = req.body || {};
      if (!['active','suspended','archived'].includes(status)) return res.status(400).json({ error: 'status must be active, suspended or archived.' });
      const { data, error } = await adminClient.from('poac_wallet_tenants').update({ status }).eq('id', req.params.tenantId).select('id,name,slug,status').single();
      if (error) throw error;
      return res.json({ tenant: data });
    } catch (error) { next(error); }
  });

  router.patch('/platform/subscriptions/:tenantId', auth, async (req, res, next) => {
    try {
      const { data: platformAdmin, error: checkError } = await req.supabase.from('poac_wallet_platform_admins')
        .select('role').eq('user_id', req.user.id).maybeSingle();
      if (checkError) throw checkError;
      if (!platformAdmin || !['super_admin','billing'].includes(platformAdmin.role)) return res.sendStatus(403);
      if (!adminClient) return res.status(503).json({ error: 'Supabase service role key is not configured.' });
      const allowed = ['trial','active','past_due','suspended','cancelled'];
      const { status, plan_name, ends_at, amount, notes } = req.body || {};
      if (status && !allowed.includes(status)) return res.status(400).json({ error: 'Invalid subscription status.' });
      const patch = { updated_by: req.user.id, updated_at: new Date().toISOString() };
      for (const key of ['status','plan_name','ends_at','amount','notes']) if (req.body?.[key] !== undefined) patch[key] = req.body[key];
      const { data, error } = await adminClient.from('poac_wallet_subscriptions').update(patch).eq('tenant_id', req.params.tenantId).select('*').single();
      if (error) throw error;
      return res.json({ subscription: data });
    } catch (error) { next(error); }
  });

  router.get('/customer/memberships', auth, async (req, res, next) => {
    try {
      // Resolve only customer profiles explicitly linked to this authenticated user.
      // Tenant staff can read tenant memberships under their own RLS policy, so this
      // additional owner filter prevents this customer-facing endpoint from returning
      // every member (or their QR tokens) to a staff/owner account.
      const { data: ownCustomers, error: customerError } = await req.supabase
        .from('poac_wallet_customers').select('id').eq('auth_user_id', req.user.id);
      if (customerError) throw customerError;
      const customerIds = (ownCustomers || []).map((customer) => customer.id);
      if (!customerIds.length) return res.json({ memberships: [] });
      const { data, error } = await req.supabase.from('poac_wallet_memberships')
        .select('id,tenant_id,customer_id,card_number,qr_token,points_balance,stamps_balance,status,poac_wallet_customers(full_name,phone),poac_wallet_tenants(name,slug,logo_url,stamp_image_url,primary_color,accent_color),poac_wallet_loyalty_programs(name,earn_mode,stamps_per_visit,max_stamps_per_card)')
        .in('customer_id', customerIds);
      if (error) throw error;
      return res.json({ memberships: data || [] });
    } catch (error) { next(error); }
  });

  router.get('/customer/vouchers', auth, async (req, res, next) => {
    try {
      const { data: ownCustomers, error: customerError } = await req.supabase
        .from('poac_wallet_customers').select('id').eq('auth_user_id', req.user.id);
      if (customerError) throw customerError;
      const customerIds = (ownCustomers || []).map((customer) => customer.id);
      if (!customerIds.length) return res.json({ vouchers: [] });
      const { data: memberships, error: membershipError } = await req.supabase
        .from('poac_wallet_memberships').select('id').in('customer_id', customerIds);
      if (membershipError) throw membershipError;
      const membershipIds = (memberships || []).map((membership) => membership.id);
      if (!membershipIds.length) return res.json({ vouchers: [] });
      const { data: redemptions, error: redemptionError } = await req.supabase
        .from('poac_wallet_redemptions')
        .select('id,membership_id,voucher_code,status,created_at,used_at,voucher_expires_at,reward_title_snapshot,reward_description_snapshot,card_cycle')
        .in('membership_id', membershipIds).not('voucher_code', 'is', null)
        .order('created_at', { ascending: false }).limit(50);
      if (redemptionError) throw redemptionError;
      return res.json({ vouchers: redemptions || [] });
    } catch (error) { next(error); }
  });

  return router;
}

module.exports = { makeApiRouter };
