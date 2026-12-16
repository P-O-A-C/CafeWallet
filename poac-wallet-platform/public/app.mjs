import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const $ = (id) => document.getElementById(id);
let supabase;
let session;
let me;
let activeTenant;

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (session?.access_token) headers.set('Authorization', `Bearer ${session.access_token}`);
  if (activeTenant) headers.set('x-poac-tenant-id', activeTenant);
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(`/api${path}`, { ...options, headers });
  const type = response.headers.get('content-type') || '';
  const payload = type.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
  return payload;
}
function showStatus(id, message, isError = false) {
  const node = $(id); node.textContent = message; node.classList.remove('hidden','error'); if (isError) node.classList.add('error');
}
function hideStatus(id) { $(id).classList.add('hidden'); }
function esc(value) { return String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
async function refreshMe() {
  me = await api('/me');
  $('loginPanel').classList.add('hidden'); $('appPanel').classList.remove('hidden');
  $('headerUser').textContent = me.user.email || '';
  $('userSummary').textContent = `مرحباً ${me.profile?.full_name || me.user.email} — ${me.businesses.length} شركة مرتبطة بحسابك`;
  if (me.platformRole === 'super_admin') { $('platformPanel').classList.remove('hidden'); await loadPlatformTenants(); }
  const select = $('tenantSelect');
  select.innerHTML = '<option value="">اختر شركة</option>' + me.businesses.map((item) => `<option value="${esc(item.tenant_id)}">${esc(item.tenants?.name || item.tenant_id)} — ${esc(item.role)}</option>`).join('');
  await loadCustomerMemberships();
  const status = await api('/wallet/status');
  $('walletStatus').textContent = `Google: ${status.google.configured ? 'إعدادات موجودة' : 'غير مكتمل'} | Apple: ${status.apple.configured ? 'الشهادات موجودة' : 'غير مكتمل'} | تحديث Apple: ${status.appleUpdates.configured ? 'جاهز للإرسال' : 'ينقص APNs'}`;
}
async function loadCustomerMemberships() {
  try {
    const result = await api('/customer/memberships');
    const target = $('customerMemberships');
    if (!result.memberships.length) { target.innerHTML = '<div class="muted">لا توجد عضويات مرتبطة بحساب العميل الحالي.</div>'; return; }
    target.innerHTML = result.memberships.map((m) => `<div class="item"><div><b>${esc(m.tenants?.name || 'POAC Business')}</b><small>الكارت: ${esc(m.card_number)} · النقاط: ${Number(m.points_balance)}</small></div><button data-customer-apple="${esc(m.id)}" class="secondary">Apple</button><button data-customer-google="${esc(m.id)}">Google</button></div>`).join('');
  } catch { $('customerMemberships').innerHTML = '<div class="muted">هذه القائمة متاحة لحساب العميل الذي لديه عضوية.</div>'; }
}
async function loadPlatformTenants() {
  try {
    const result = await api('/platform/tenants');
    $('platformTenants').innerHTML = (result.tenants || []).map((tenant) => {
      const subscription = tenant.subscription || {};
      const suspended = tenant.status !== 'active';
      return `<div class="item"><div><b>${esc(tenant.name)}</b><small>${esc(tenant.slug)} · حالة الشركة: ${esc(tenant.status)} · الاشتراك: ${esc(subscription.status || 'غير مسجل')} · الخطة: ${esc(subscription.plan_name || '—')}</small></div><div class="row"><button class="secondary" data-tenant-status="${esc(tenant.id)}" data-next-status="${suspended ? 'active' : 'suspended'}">${suspended ? 'إعادة تفعيل' : 'تعليق'}</button><select data-subscription-status="${esc(tenant.id)}"><option value="trial" ${subscription.status === 'trial' ? 'selected' : ''}>تجريبي</option><option value="active" ${subscription.status === 'active' ? 'selected' : ''}>نشط</option><option value="past_due" ${subscription.status === 'past_due' ? 'selected' : ''}>متأخر</option><option value="suspended" ${subscription.status === 'suspended' ? 'selected' : ''}>موقوف</option><option value="cancelled" ${subscription.status === 'cancelled' ? 'selected' : ''}>ملغي</option></select><button data-save-subscription="${esc(tenant.id)}">حفظ الاشتراك</button></div></div>`;
    }).join('') || '<div class="muted">لا توجد شركات بعد.</div>';
  } catch (error) { showStatus('appStatus', error.message, true); }
}
async function loadBranding() {
  const result = await api('/business/branding');
  const tenant = result.tenant || {};
  $('brandingName').value = tenant.name || '';
  $('brandingLogo').value = tenant.logo_url || '';
  $('brandingPrimary').value = tenant.primary_color || '#173F35';
  $('brandingAccent').value = tenant.accent_color || '#C9A65B';
  $('brandingLanguage').value = tenant.default_language || 'ar';
}
async function saveBranding() {
  try {
    const result = await api('/business/branding', { method: 'PATCH', body: JSON.stringify({
      name: $('brandingName').value.trim(),
      logo_url: $('brandingLogo').value.trim() || null,
      primary_color: $('brandingPrimary').value.trim(),
      accent_color: $('brandingAccent').value.trim(),
      default_language: $('brandingLanguage').value
    }) });
    const sync = result.walletSync || {};
    const google = sync.googleClass?.updated || sync.googleClass?.created ? 'تم تحديث قالب Google' : `Google: ${sync.googleClass?.reason || sync.googleClass?.error || 'غير مهيأ بعد'}`;
    const apple = sync.appleDevices?.sent ? `أُرسلت ${sync.appleDevices.sent} إشعارات Apple` : `Apple: ${sync.appleDevices?.reason || 'لا توجد أجهزة مسجلة أو APNs غير مهيأ'}`;
    showStatus('brandingStatus', `تم حفظ هوية النشاط. ${google}. ${apple}`);
    await loadTenant(activeTenant);
  } catch (error) { showStatus('brandingStatus', error.message, true); }
}

async function loadTeam() {
  const result = await api('/business/team');
  $('teamMembers').innerHTML = (result.members || []).map((member) => `<div class="item"><div><b>${esc(member.email || member.user_id)}</b><small>${esc(member.role)} · ${esc(member.status)}</small></div>${member.status === 'active' && member.role !== 'owner' ? `<button class="secondary" data-team-user="${esc(member.user_id)}" data-next-status="suspended">إيقاف</button>` : member.status === 'suspended' ? `<button data-team-user="${esc(member.user_id)}" data-next-status="active">تفعيل</button>` : ''}</div>`).join('') || '<div class="muted">لا يوجد أعضاء فريق مسجلون.</div>';
}
async function loadTenant(tenantId) {
  activeTenant = tenantId; $('businessPanel').classList.remove('hidden');
  const business = me.businesses.find((item) => item.tenant_id === tenantId);
  const canManageTeam = ['owner','manager'].includes(business?.role);
  $('teamPanel')?.classList.toggle('hidden', !canManageTeam);
  $('brandingPanel')?.classList.toggle('hidden', !canManageTeam);
  const managerRoleOption = document.querySelector('#teamRole option[value="manager"]');
  if (managerRoleOption) managerRoleOption.disabled = business?.role !== 'owner';
  const [summary, programs, memberships] = await Promise.all([
    api('/business/summary'), api('/business/programs'), api('/business/memberships')
  ]);
  $('metrics').innerHTML = [['العملاء',summary.customers],['العضويات',summary.memberships],['الفروع',summary.branches],['النقاط المتداولة',summary.outstandingPoints]].map(([label,value]) => `<div class="metric"><span>${label}</span><b>${Number(value).toLocaleString('en-US')}</b></div>`).join('');
  $('programSelect').innerHTML = (programs.programs || []).map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  $('memberships').innerHTML = (memberships.memberships || []).map((m) => `<div class="item"><div><b>${esc(m.card_number)}</b><small>ID: ${esc(m.id)} · النقاط ${Number(m.points_balance)}</small></div><button data-fill-membership="${esc(m.id)}" class="secondary">اختيار لإضافة نقاط</button></div>`).join('') || '<div class="muted">لا توجد عضويات بعد.</div>';
  if (canManageTeam) { await Promise.all([loadTeam(), loadBranding()]); }
}

$('refreshTenantsBtn').addEventListener('click', loadPlatformTenants);
$('saveBrandingBtn').addEventListener('click', saveBranding);
$('inviteTeamBtn').addEventListener('click', async () => {
  try {
    const result = await api('/business/team', { method: 'POST', body: JSON.stringify({ email: $('teamEmail').value.trim(), role: $('teamRole').value }) });
    showStatus('teamStatus', `تم إرسال الدعوة وتعيين الصلاحية: ${result.member.role}`);
    await loadTeam();
  } catch (error) { showStatus('teamStatus', error.message, true); }
});
$('lookupQrBtn').addEventListener('click', async () => {
  try {
    const result = await api('/staff/lookup-qr', { method: 'POST', body: JSON.stringify({ qr_token: $('qrTokenInput').value.trim() }) });
    const m = result.membership;
    $('awardMembership').value = m.id; $('saleMembership').value = m.id; $('redeemMembership').value = m.id;
    showStatus('scanStatus', `تم العثور على ${m.customer?.full_name || 'العميل'} · البطاقة ${m.card_number} · الرصيد ${m.points_balance} نقطة.`);
  } catch (error) { showStatus('scanStatus', error.message, true); }
});
$('startScanBtn').addEventListener('click', async () => {
  const video = $('qrVideo');
  if (!('BarcodeDetector' in window)) { showStatus('scanStatus', 'المتصفح لا يدعم مسح QR بالكاميرا هنا. استخدم قارئ QR خارجي والصق القيمة في الحقل.', true); return; }
  try {
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
    video.srcObject = stream; video.classList.remove('hidden'); await video.play();
    showStatus('scanStatus', 'وجه الكاميرا إلى QR الخاص بكارت العميل.');
    const scan = async () => {
      if (!video.srcObject) return;
      try {
        const codes = await detector.detect(video);
        if (codes.length && codes[0].rawValue) {
          $('qrTokenInput').value = codes[0].rawValue;
          stream.getTracks().forEach((track) => track.stop()); video.srcObject = null; video.classList.add('hidden');
          $('lookupQrBtn').click(); return;
        }
      } catch (error) { showStatus('scanStatus', error.message, true); }
      if (video.srcObject) requestAnimationFrame(scan);
    };
    requestAnimationFrame(scan);
  } catch (error) { showStatus('scanStatus', `تعذر تشغيل الكاميرا: ${error.message}`, true); }
});

$('sendOtpBtn').addEventListener('click', async () => {
  try {
    const phone = $('phoneLogin').value.trim();
    if (!phone.startsWith('+')) throw new Error('اكتب رقم الهاتف بصيغة دولية، مثل +20.');
    const { error } = await supabase.auth.signInWithOtp({ phone });
    if (error) throw error;
    showStatus('loginStatus','تم إرسال رمز التحقق إذا كان مزود SMS مضبوطاً في Supabase.');
  } catch (error) { showStatus('loginStatus',error.message,true); }
});
$('verifyOtpBtn').addEventListener('click', async () => {
  try {
    const phone = $('phoneLogin').value.trim();
    const token = $('phoneOtp').value.trim();
    const { data, error } = await supabase.auth.verifyOtp({ phone, token, type: 'sms' });
    if (error) throw error;
    session = data.session;
    const claim = await api('/customer/claim-memberships',{method:'POST',body:JSON.stringify({})});
    await refreshMe();
    showStatus('appStatus',`تم تسجيل الدخول وربط ${claim.linkedMemberships} عضوية برقم الهاتف الموثق.`);
  } catch (error) { showStatus('loginStatus',error.message,true); }
});
$('loginBtn').addEventListener('click', async () => {
  try {
    showStatus('loginStatus','جارٍ تسجيل الدخول...');
    const { data, error } = await supabase.auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value });
    if (error) throw error;
    session = data.session; await refreshMe(); hideStatus('loginStatus');
  } catch (error) { showStatus('loginStatus', error.message, true); }
});
$('logoutBtn').addEventListener('click', async () => { await supabase.auth.signOut(); session = null; location.reload(); });
$('tenantSelect').addEventListener('change', async (event) => {
  try { if (!event.target.value) { $('businessPanel').classList.add('hidden'); activeTenant = null; return; } await loadTenant(event.target.value); }
  catch (error) { showStatus('appStatus',error.message,true); }
});
$('createTenantBtn').addEventListener('click', async () => {
  try {
    const result = await api('/platform/tenants',{method:'POST',body:JSON.stringify({name:$('tenantName').value.trim(),slug:$('tenantSlug').value.trim(),owner_email:$('ownerEmail').value.trim()})});
    showStatus('appStatus',`تم إنشاء ${result.tenant.name} وإرسال دعوة المالك.`); await refreshMe();
  } catch (error) { showStatus('appStatus',error.message,true); }
});
$('addCustomerBtn').addEventListener('click', async () => {
  try {
    const result = await api('/business/customers',{method:'POST',body:JSON.stringify({full_name:$('customerName').value.trim(),phone:$('customerPhone').value.trim(),program_id:$('programSelect').value})});
    const m = result.membership;
    $('newMembership').textContent = `تم إنشاء العميل. Membership ID: ${m.id} — Card: ${m.card_number}`; $('newMembership').classList.remove('hidden');
    $('awardMembership').value = m.id; await loadTenant(activeTenant);
  } catch (error) { showStatus('newMembership',error.message,true); }
});
$('awardBtn').addEventListener('click', async () => {
  try {
    const key = `ui-${crypto.randomUUID()}`;
    const result = await api('/staff/award-points',{method:'POST',body:JSON.stringify({membership_id:$('awardMembership').value.trim(),points:Number($('awardPoints').value),reason:$('awardReason').value.trim(),idempotency_key:key})});
    showStatus('appStatus',`تم تسجيل النقاط. الرصيد: ${result.result.points_balance}. حالة مزامنة المحافظ: ${JSON.stringify(result.walletSync || {})}`); await loadTenant(activeTenant);
  } catch (error) { showStatus('appStatus',error.message,true); }
});
$('recordSaleBtn').addEventListener('click', async () => {
  try {
    const result = await api('/staff/record-sale',{method:'POST',body:JSON.stringify({membership_id:$('saleMembership').value.trim() || $('awardMembership').value.trim(),amount:Number($('saleAmount').value),sale_reference:$('saleReference').value.trim(),idempotency_key:`sale-${crypto.randomUUID()}`})});
    showStatus('saleStatus',`تم تسجيل البيع. النقاط المضافة: ${result.result.points_awarded}. الرصيد: ${result.result.points_balance}.`);
    await loadTenant(activeTenant);
  } catch(error) { showStatus('saleStatus',error.message,true); }
});
$('addBranchBtn').addEventListener('click', async () => {
  try { const result=await api('/business/branches',{method:'POST',body:JSON.stringify({name:$('branchName').value.trim(),address:$('branchAddress').value.trim()})}); showStatus('branchStatus',`تمت إضافة الفرع: ${result.branch.name}`); await loadTenant(activeTenant); }
  catch(error){showStatus('branchStatus',error.message,true);}
});
$('addRewardBtn').addEventListener('click', async () => {
  try { const result=await api('/business/rewards',{method:'POST',body:JSON.stringify({title:$('rewardTitle').value.trim(),points_cost:Number($('rewardCost').value)})}); $('rewardId').value=result.reward.id; showStatus('rewardStatus',`تم حفظ المكافأة: ${result.reward.title} — ID: ${result.reward.id}`); }
  catch(error){showStatus('rewardStatus',error.message,true);}
});
$('redeemBtn').addEventListener('click', async () => {
  try {
    const result = await api('/staff/redeem-reward',{method:'POST',body:JSON.stringify({membership_id:$('redeemMembership').value.trim() || $('awardMembership').value.trim(),reward_id:$('rewardId').value.trim(),idempotency_key:`redeem-${crypto.randomUUID()}`})});
    showStatus('rewardStatus',`تم تسجيل صرف المكافأة. الرصيد: ${result.result.points_balance}.`);
    await loadTenant(activeTenant);
  } catch(error) { showStatus('rewardStatus',error.message,true); }
});

document.addEventListener('click', async (event) => {
  const apple = event.target.closest('[data-customer-apple]');
  const google = event.target.closest('[data-customer-google]');
  const fill = event.target.closest('[data-fill-membership]');
  const tenantStatus = event.target.closest('[data-tenant-status]');
  const saveSubscription = event.target.closest('[data-save-subscription]');
  const teamUser = event.target.closest('[data-team-user]');
  try {
    if (fill) { $('awardMembership').value = fill.dataset.fillMembership; $('redeemMembership').value = fill.dataset.fillMembership; $('saleMembership').value = fill.dataset.fillMembership; }
    if (tenantStatus) { await api(`/platform/tenants/${tenantStatus.dataset.tenantStatus}`, {method:'PATCH',body:JSON.stringify({status:tenantStatus.dataset.nextStatus})}); await loadPlatformTenants(); }
    if (saveSubscription) { const status = document.querySelector(`[data-subscription-status="${CSS.escape(saveSubscription.dataset.saveSubscription)}"]`).value; await api(`/platform/subscriptions/${saveSubscription.dataset.saveSubscription}`,{method:'PATCH',body:JSON.stringify({status})}); await loadPlatformTenants(); }
    if (teamUser) { await api(`/business/team/${teamUser.dataset.teamUser}`,{method:'PATCH',body:JSON.stringify({status:teamUser.dataset.nextStatus})}); await loadTeam(); }
    if (google) { const result=await api(`/wallet/${google.dataset.customerGoogle}/google-link`); location.href = result.saveUrl; }
    if (apple) { const response=await fetch(`/api/wallet/${apple.dataset.customerApple}/apple-pass`,{headers:{Authorization:`Bearer ${session.access_token}`}}); if(!response.ok) throw new Error((await response.json()).error || 'Apple pass failed'); const blob=await response.blob(); const url=URL.createObjectURL(blob); const a=document.createElement('a');a.href=url;a.download='POAC-WALLET.pkpass';a.click();setTimeout(()=>URL.revokeObjectURL(url),1500); }
  } catch(error) { showStatus('appStatus',error.message,true); }
});

async function init() {
  const response = await fetch('/public-config');
  const cfg = await response.json();
  if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) { showStatus('loginStatus','أكمل إعداد SUPABASE_URL وSUPABASE_ANON_KEY في ملف البيئة ثم أعد تشغيل الخادم.',true); return; }
  supabase = createClient(cfg.supabaseUrl,cfg.supabaseAnonKey);
  const { data } = await supabase.auth.getSession();
  session = data.session;
  if (session) { try { await refreshMe(); } catch (error) { showStatus('appStatus',error.message,true); } }
}
init().catch((error)=>showStatus('loginStatus',error.message,true));
