import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const API_BASE = (window.POAC_API_BASE || (location.hostname.endsWith('github.io') ? 'https://cafewallet-91d59bjl.back4.app' : location.origin)).replace(/\/+$/, '');
const $ = (id) => document.getElementById(id);
let supabase;
let session;
let me;
let activeTenant;
let activeProgram;
let pendingVisitKey = null;
let pendingVisitIdentity = null;
let walletCapabilities = null;
let activeVisitReward = null;
let selectedStaffMembership = null;
let latestIssuedVoucher = null;
let pendingVisitRedeemKey = null;
let pendingVisitRedeemIdentity = null;
let staffActivityRows = [];
let staffActivityMetrics = { points_earned: 0, points_redeemed: 0, visits: 0, customers: 0 };
let staffActivityDaily = [];

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (session?.access_token) headers.set('Authorization', `Bearer ${session.access_token}`);
  if (activeTenant) headers.set('x-poac-tenant-id', activeTenant);
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${API_BASE}/api${path}`, { ...options, headers });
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
  const accountPhone = me.user.phone || me.profile?.phone || '';
  $('headerUser').textContent = accountPhone;
  $('currentUserChip').textContent = accountPhone || 'حساب موثق';
  $('userSummary').textContent = `مرحباً ${me.profile?.full_name || accountPhone || 'بك'} — ${me.businesses.length} شركة مرتبطة بحسابك`;
  if (me.platformRole === 'super_admin') { $('platformPanel').classList.remove('hidden'); await loadPlatformTenants(); }
  $('tenantAccessPanel').classList.toggle('hidden', !me.businesses.length);
  const select = $('tenantSelect');
  select.innerHTML = '<option value="">اختر شركة</option>' + me.businesses.map((item) => `<option value="${esc(item.tenant_id)}">${esc(item.poac_wallet_tenants?.name || item.tenant_id)} — ${esc(item.role)}</option>`).join('');
  try {
    walletCapabilities = await api('/wallet/status');
    const status = walletCapabilities;
    $('walletStatus').textContent = `Google: ${status.google.configured ? 'الإعدادات موجودة' : 'بانتظار إعداد الحساب'} | Apple: ${status.apple.configured ? 'الإعدادات موجودة' : 'بانتظار الشهادات'} | تحديث Apple: ${status.appleUpdates.configured ? 'جاهز' : 'بانتظار APNs'}`;
  } catch (error) {
    walletCapabilities = null;
    $('walletStatus').textContent = `تعذر قراءة حالة المحافظ: ${error.message}`;
  }
  await loadCustomerMemberships();
  if (me.businesses.length === 1) {
    select.value = me.businesses[0].tenant_id;
    await loadTenant(me.businesses[0].tenant_id);
  }
}
function safeHex(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? value : fallback;
}
function renderCardStamps(balance, max, stampImageUrl = '') {
  const safeImageUrl = /^https:\/\//i.test(String(stampImageUrl || '')) ? esc(stampImageUrl) : '';
  return Array.from({ length: max }, (_, index) => {
    const filled = index < balance;
    const content = filled && safeImageUrl
      ? `<img src="${safeImageUrl}" alt="" loading="lazy" decoding="async">`
      : (filled ? '✓' : index + 1);
    return `<span class="card-stamp ${filled ? 'filled' : ''}">${content}</span>`;
  }).join('');
}
async function paintCustomerQrs(root) {
  const boxes = [...root.querySelectorAll('[data-wallet-qr], [data-voucher-qr], [data-staff-voucher-qr]')];
  for (const box of boxes) {
    const token = box.dataset.walletQr || box.dataset.voucherQr || box.dataset.staffVoucherQr || '';
    const canvas = box.querySelector('canvas');
    if (!token || !canvas || !window.QRCode?.toCanvas) {
      box.innerHTML = '<span class="qr-fallback">رمز QR سيظهر هنا</span>';
      continue;
    }
    try {
      await window.QRCode.toCanvas(canvas, token, { width: 82, margin: 0, errorCorrectionLevel: 'M', color: { dark: '#173f35', light: '#ffffff' } });
    } catch {
      box.innerHTML = '<span class="qr-fallback">تعذر إنشاء QR على هذا الجهاز</span>';
    }
  }
}
async function loadCustomerMemberships() {
  const target = $('customerMemberships');
  try {
    const result = await api('/customer/memberships');
    const memberships = result.memberships || [];
    let customerVouchers = [];
    try { customerVouchers = (await api('/customer/vouchers')).vouchers || []; } catch { customerVouchers = []; }
    const vouchersByMembership = new Map();
    for (const voucher of customerVouchers) {
      const entries = vouchersByMembership.get(voucher.membership_id) || [];
      entries.push(voucher); vouchersByMembership.set(voucher.membership_id, entries);
    }
    const isCustomerOnly = !me?.businesses?.length && !me?.platformRole;
    $('customerPortal').classList.toggle('hidden', !memberships.length && !isCustomerOnly);
    if (!memberships.length) {
      target.innerHTML = '<div class="panel"><h2>لا توجد بطاقات مرتبطة بحسابك حتى الآن</h2><p class="muted">عند انضمامك إلى برنامج ولاء لدى إحدى شركات POAC ستظهر بطاقتك الرقمية هنا.</p></div>';
      return;
    }
    target.innerHTML = memberships.map((m) => {
      const tenant = m.poac_wallet_tenants || {};
      const program = m.poac_wallet_loyalty_programs || {};
      const customer = m.poac_wallet_customers || {};
      const isVisit = program.earn_mode === 'visit';
      const max = Math.max(1, Math.min(20, Number(program.max_stamps_per_card || 10)));
      const balance = Math.max(0, Math.min(max, Number(m.stamps_balance || 0)));
      const primary = safeHex(tenant.primary_color, '#173f35');
      const accent = safeHex(tenant.accent_color, '#c9a65b');
      const businessName = tenant.name || 'POAC Business';
      const initial = [...businessName.trim()][0] || 'P';
      const progressLabel = isVisit ? `${balance} / ${max}` : `${Number(m.points_balance || 0).toLocaleString('en-US')} نقطة`;
      const titleLabel = isVisit ? 'بطاقة زيارات' : 'بطاقة نقاط';
      const progress = isVisit ? `<div class="card-stamp-label"><span>تقدم الزيارات</span><strong>${balance} من ${max}</strong></div><div class="card-stamps">${renderCardStamps(balance,max,tenant.stamp_image_url)}</div><div class="card-progress-track"><div class="card-progress-fill" style="width:${Math.round((balance/max)*100)}%"></div></div>` : `<div class="card-stamp-label"><span>رصيد نقاط الولاء</span><strong>${progressLabel}</strong></div>`;
      const visitMessage = isVisit
        ? (balance >= max ? 'اكتملت الزيارات المطلوبة. راجع الفرع لمعرفة المكافأة.' : balance === 0 ? 'ابدأ رحلتك بأول زيارة إلى الفرع.' : `باقي ${max-balance} زيارة لإكمال البطاقة.`)
        : 'استخدم بطاقتك عند كل عملية شراء.';
      const active = m.status === 'active';
      const googleReady = Boolean(walletCapabilities?.google?.configured);
      const appleReady = Boolean(walletCapabilities?.apple?.configured);
      const logoHtml = tenant.logo_url && /^https:\/\//i.test(tenant.logo_url)
        ? `<img src="${esc(tenant.logo_url)}" alt="" style="width:100%;height:100%;object-fit:contain;border-radius:inherit">`
        : esc(initial);
      const voucherHtml = (vouchersByMembership.get(m.id) || []).map((voucher) => {
        const statusLabel = voucher.status === 'used' ? 'تم استلام الهدية' : voucher.status === 'expired' ? 'منتهية الصلاحية' : voucher.status === 'cancelled' ? 'ملغاة' : 'جاهزة للصرف';
        const statusClass = voucher.status === 'used' ? 'used' : voucher.status === 'expired' ? 'expired' : '';
        const expiry = voucher.voucher_expires_at ? new Date(voucher.voucher_expires_at).toLocaleDateString('ar-EG') : 'بدون تاريخ انتهاء';
        return `<div class="customer-voucher"><div class="row" style="justify-content:space-between;align-items:center"><b>قسيمة مكافأتك</b><span class="voucher-status ${statusClass}">${statusLabel}</span></div><b>${esc(voucher.reward_title_snapshot || 'مكافأة الزيارات')}</b><div class="voucher-code">${esc(voucher.voucher_code)}</div><div class="voucher-meta">${esc(voucher.reward_description_snapshot || '')}<br>صالحة حتى: ${esc(expiry)}</div><div class="qr-box" data-voucher-qr="${esc(voucher.voucher_code)}"><canvas width="82" height="82" aria-label="رمز قسيمة المكافأة"></canvas></div></div>`;
      }).join('');
      return `<article class="wallet-entry">
        <div class="digital-card" style="--card-primary:${primary};--card-accent:${accent}">
          <div class="digital-card-top"><div class="business-lockup"><span class="business-logo">${logoHtml}</span><div><strong>${esc(businessName)}</strong><small>LOYALTY MEMBERSHIP · POAC</small></div></div><span class="card-status">${active ? 'عضوية نشطة' : 'عضوية غير نشطة'}</span></div>
          <div class="card-customer"><small>مرحباً بك</small><strong>${esc(customer.full_name || me?.profile?.full_name || 'عضو الشركة')}</strong></div>
          <div class="card-progress-value"><strong>${isVisit ? `${balance}<small style="font-size:15px;color:#dce6e0">/${max}</small>` : Number(m.points_balance || 0).toLocaleString('en-US')}</strong><span>${isVisit ? 'زيارة مسجلة' : 'نقطة ولاء'}</span></div>
          ${progress}
          <div class="wallet-card-lower"><div class="wallet-card-note"><strong>${esc(titleLabel)}</strong>${esc(visitMessage)}<br>أظهر رمز QR للموظف عند الزيارة.</div><div class="qr-box" data-wallet-qr="${esc(m.qr_token || '')}"><canvas width="82" height="82" aria-label="رمز عضوية العميل"></canvas></div></div>
          <div class="card-foot"><span>رقم العضوية</span><b dir="ltr">${esc(m.card_number || '—')}</b></div>
        </div>
        <div class="wallet-actions"><button class="google-btn" data-customer-google="${esc(m.id)}" ${!active || !googleReady ? 'disabled' : ''}>＋ Google Wallet</button><button class="apple-btn" data-customer-apple="${esc(m.id)}" ${!active || !appleReady ? 'disabled' : ''}>＋ Apple Wallet</button></div>
        <p class="wallet-footnote">${!active ? 'هذه العضوية غير نشطة حالياً.' : (!googleReady || !appleReady) ? 'إضافة البطاقة إلى المحافظ ستتفعّل بعد اكتمال إعدادات حسابات Google وApple.' : 'يمكنك حفظ البطاقة في محفظة هاتفك بعد تفعيل صلاحية الإصدار.'}</p>
        ${voucherHtml ? `<div class="customer-vouchers">${voucherHtml}</div>` : ''}
      </article>`;
    }).join('');
    await paintCustomerQrs(target);
  } catch (error) {
    $('customerPortal').classList.toggle('hidden', !me?.businesses?.length);
    target.innerHTML = `<div class="panel"><p class="muted">تعذر تحميل البطاقات: ${esc(error.message)}</p></div>`;
  }
}
async function loadPlatformTenants() {
  try {
    const result = await api('/platform/tenants');
    const platformTenants = result.tenants || [];
    const currentStaffTenant = $('platformStaffTenantSelect')?.value || '';
    if ($('platformStaffTenantSelect')) {
      $('platformStaffTenantSelect').innerHTML = '<option value="">اختر الشركة</option>' + platformTenants
        .filter((tenant) => tenant.status === 'active')
        .map((tenant) => `<option value="${esc(tenant.id)}">${esc(tenant.name)} — ${esc(tenant.slug)}</option>`).join('');
      if (platformTenants.some((tenant) => tenant.id === currentStaffTenant && tenant.status === 'active')) $('platformStaffTenantSelect').value = currentStaffTenant;
    }
    $('platformTenants').innerHTML = platformTenants.map((tenant) => {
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
  const stampPreview = $('brandingStampPreview');
  if (tenant.stamp_image_url) {
    stampPreview.src = tenant.stamp_image_url;
    stampPreview.classList.remove('hidden');
  } else {
    stampPreview.removeAttribute('src');
    stampPreview.classList.add('hidden');
  }
  $('brandingPrimary').value = tenant.primary_color || '#173F35';
  $('brandingAccent').value = tenant.accent_color || '#C9A65B';
  $('brandingLanguage').value = tenant.default_language || 'ar';
}

async function uploadStampImage() {
  const button = $('uploadStampImageBtn');
  const file = $('brandingStampImage').files?.[0];
  try {
    if (!file) throw new Error('اختر صورة أيقونة أولاً.');
    if (!['image/png','image/jpeg','image/webp'].includes(file.type)) throw new Error('الصيغ المدعومة: PNG أو JPG أو WebP.');
    if (file.size > 8 * 1024 * 1024) throw new Error('حجم الصورة الأصلية يجب ألا يتجاوز 8 ميجابايت.');
    button.disabled = true;
    button.textContent = 'جارٍ تجهيز الصورة ورفعها...';
    const image = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 256;
    const ctx = canvas.getContext('2d');
    const scale = Math.min(220 / image.width, 220 / image.height);
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    ctx.clearRect(0, 0, 256, 256);
    ctx.drawImage(image, Math.round((256 - width) / 2), Math.round((256 - height) / 2), width, height);
    image.close?.();
    const blob = await new Promise((resolve, reject) => canvas.toBlob(
      (value) => value ? resolve(value) : reject(new Error('تعذر تحويل الصورة.')),
      'image/webp', 0.84
    ));
    if (blob.size > 180 * 1024) throw new Error('تعذر ضغط الصورة إلى الحجم المسموح. جرّب صورة أبسط.');
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
      reader.readAsDataURL(blob);
    });
    const result = await api('/business/stamp-image', {
      method: 'POST',
      body: JSON.stringify({ data_url: dataUrl })
    });
    const preview = $('brandingStampPreview');
    preview.src = result.stamp_image_url;
    preview.classList.remove('hidden');
    $('brandingStampImage').value = '';
    showStatus('brandingStatus', 'تم رفع الأيقونة وحفظها. ستظهر داخل دوائر الزيارات المكتملة في بطاقة العميل.');
    await loadCustomerMemberships();
  } catch (error) {
    showStatus('brandingStatus', error.message || 'تعذر رفع الأيقونة.', true);
  } finally {
    button.disabled = false;
    button.textContent = 'رفع أيقونة الزيارات';
  }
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
function renderStaffChart(targetId, daily, key, variant = '') {
  const target = $(targetId);
  if (!target) return;
  const values = daily.map((item) => Number(item[key] || 0));
  const max = Math.max(1, ...values);
  target.innerHTML = daily.map((item, index) => {
    const value = values[index];
    const height = value > 0 ? Math.max(5, Math.round((value / max) * 100)) : 0;
    const date = new Date(`${item.date}T12:00:00Z`);
    const label = Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('ar-EG', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    return `<div class="staff-chart-day" title="${esc(label)}: ${value.toLocaleString('en-US')}"><div class="staff-chart-track"><div class="staff-chart-fill ${variant}" style="height:${height}%"></div></div><b>${value.toLocaleString('en-US')}</b><small>${esc(label)}</small></div>`;
  }).join('');
}
function renderStaffVisitHistory() {
  const query = ($('staffHistorySearch')?.value || '').trim().toLocaleLowerCase('ar');
  const filtered = staffActivityRows.filter((item) => {
    const name = String(item.customer_name || '').toLocaleLowerCase('ar');
    const phone = String(item.customer_phone || '').toLowerCase();
    const card = String(item.card_number || '').toLowerCase();
    return !query || name.includes(query) || phone.includes(query) || card.includes(query);
  });
  $('staffVisitHistoryRows').innerHTML = filtered.length ? filtered.map((item) => {
    const isVisit = item.kind === 'visit';
    const amount = Number(item.amount || 0);
    const valueText = isVisit
      ? `+${amount.toLocaleString('en-US')} زيارة`
      : `${amount > 0 ? '+' : ''}${amount.toLocaleString('en-US')} نقطة`;
    const operation = isVisit ? 'تسجيل زيارة' : item.kind === 'redeem' ? 'صرف نقاط' : item.kind === 'reversal' ? 'عكس معاملة' : item.kind === 'adjustment' ? 'تعديل رصيد' : 'نقاط مكتسبة';
    const balance = item.earn_mode === 'visit'
      ? `${Number(item.stamps_balance || 0).toLocaleString('en-US')} / ${Number(item.max_stamps_per_card || 10)}`
      : `${Number(item.points_balance || 0).toLocaleString('en-US')} نقطة`;
    return `<tr><td>${esc(formatTransactionDate(item.created_at))}</td><td class="visit-customer">${esc(item.customer_name || '—')}</td><td class="visit-phone" dir="ltr">${esc(item.customer_phone || '—')}</td><td>${esc(item.branch_name || '—')}</td><td>${esc(item.program_name || 'برنامج الولاء')}</td><td>${operation}</td><td class="visit-balance ${amount < 0 ? 'negative' : 'positive'}">${esc(valueText)}</td><td>${esc(balance)}</td></tr>`;
  }).join('') : `<tr><td colspan="8" class="empty-row">${staffActivityRows.length ? 'لا توجد نتائج مطابقة للبحث.' : 'لا توجد نقاط أو زيارات مسجلة حتى الآن.'}</td></tr>`;
  $('staffVisitHistoryMeta').textContent = `عدد العمليات المعروضة: ${filtered.length} من ${staffActivityRows.length} · أحدث العمليات أولاً (حتى ${staffActivityLimitLabel}).`;
  const metrics = staffActivityMetrics || {};
  $('staffActivityStats').innerHTML = [
    ['النقاط المكتسبة – 7 أيام', metrics.points_earned || 0],
    ['النقاط المصروفة – 7 أيام', metrics.points_redeemed || 0],
    ['الزيارات – 7 أيام', metrics.visits || 0],
    ['عملاء في السجل', metrics.customers || 0]
  ].map(([label, value]) => `<div class="metric"><span>${label}</span><b>${Number(value).toLocaleString('en-US')}</b></div>`).join('');
  renderStaffChart('staffPointsChart', staffActivityDaily, 'points_earned');
  renderStaffChart('staffVisitsChart', staffActivityDaily, 'visits', 'visits');
}
const staffActivityLimitLabel = 400;
async function loadStaffVisitHistory() {
  if (!activeTenant) return;
  const branchId = $('staffHistoryBranchSelect')?.value || '';
  const query = new URLSearchParams({ limit: String(staffActivityLimitLabel) });
  if (branchId) query.set('branch_id', branchId);
  $('staffVisitHistoryMeta').textContent = 'جارٍ تحميل سجل النقاط والزيارات...';
  try {
    const result = await api(`/staff/activity?${query.toString()}`);
    staffActivityRows = result.activities || [];
    staffActivityMetrics = result.metrics || { points_earned: 0, points_redeemed: 0, visits: 0, customers: 0 };
    staffActivityDaily = result.daily || [];
    renderStaffVisitHistory();
    hideStatus('staffVisitHistoryStatus');
  } catch (error) {
    staffActivityRows = [];
    staffActivityMetrics = { points_earned: 0, points_redeemed: 0, visits: 0, customers: 0 };
    staffActivityDaily = [];
    renderStaffVisitHistory();
    showStatus('staffVisitHistoryStatus', `تعذر تحميل سجل النقاط والزيارات: ${error.message}`, true);
  }
}

async function loadTenant(tenantId) {
  activeTenant = tenantId; $('businessPanel').classList.remove('hidden');
  $('staffMemberPanel').classList.add('hidden'); $('staffMemberEmpty').classList.remove('hidden');
  $('staffMemberDetails').innerHTML = ''; $('qrTokenInput').value = ''; $('visitMembership').value = '';
  hideStatus('scanStatus'); hideStatus('visitStatus');
  const business = me.businesses.find((item) => item.tenant_id === tenantId);
  const role = business?.role || '';
  const isEmployee = ['staff','cashier'].includes(role);
  const canUseStaffTools = ['owner','manager','staff','cashier'].includes(role);
  const canManageBusiness = ['owner','manager'].includes(role);
  const canViewBusiness = ['owner','manager','staff','cashier','analyst'].includes(role);
  $('staffWorkspace').classList.toggle('hidden', !canUseStaffTools);
  $('staffActions').classList.toggle('hidden', !canUseStaffTools);
  $('staffVisitHistoryPanel').classList.toggle('hidden', !canUseStaffTools);
  $('businessAdminWorkspace').classList.toggle('hidden', !canManageBusiness);
  $('teamPanel')?.classList.toggle('hidden', !canManageBusiness);
  $('brandingPanel')?.classList.toggle('hidden', !canManageBusiness);
  $('staffBusinessLabel').textContent = `${business?.poac_wallet_tenants?.name || 'الشركة المحددة'} · ${isEmployee ? 'مساحة الموظف: تسجيل العملاء ومتابعة النقاط والزيارات' : 'إدارة النشاط ومتابعة عمليات الموظفين'}`;
  const managerRoleOption = document.querySelector('#teamRole option[value="manager"]');
  if (managerRoleOption) managerRoleOption.disabled = role !== 'owner';
  const [summary, programs, memberships, branches] = await Promise.all([
    api('/business/summary'), api('/business/programs'), api('/business/memberships'), api('/business/branches')
  ]);
  activeProgram = (programs.programs || []).find((program) => program.is_active) || (programs.programs || [])[0] || null;
  const visitMode = activeProgram?.earn_mode === 'visit';
  activeVisitReward = null;
  if (visitMode && activeProgram?.id) {
    const visitRewardResult = await api(`/business/visit-reward?program_id=${encodeURIComponent(activeProgram.id)}`);
    activeVisitReward = visitRewardResult.reward || null;
  }
  $('visitRewardSettingsPanel')?.classList.toggle('hidden', !(canManageBusiness && visitMode));
  if (canManageBusiness && visitMode) {
    $('visitRewardTitle').value = activeVisitReward?.title || '';
    $('visitRewardDescription').value = activeVisitReward?.description || '';
    $('visitRewardValidityDays').value = activeVisitReward?.voucher_validity_days || 30;
    hideStatus('visitRewardSettingsStatus');
  }
  $('visitPanel')?.classList.toggle('hidden', !visitMode);
  $('staffVisitHistoryPanel')?.classList.toggle('hidden', !canUseStaffTools);
  $('recordSalePanel')?.classList.toggle('hidden', visitMode);
  $('awardPointsPanel')?.classList.toggle('hidden', visitMode);
  $('rewardPanel')?.classList.toggle('hidden', visitMode);
  const previousBranch = $('visitBranchSelect').value;
  const previousEnrollBranch = $('enrollBranchSelect').value;
  const branchOptions = (branches.branches || []).map((branch) => `<option value="${esc(branch.id)}">${esc(branch.name)}</option>`).join('');
  $('visitBranchSelect').innerHTML = '<option value="">اختر الفرع</option>' + branchOptions;
  $('enrollBranchSelect').innerHTML = '<option value="">اختر الفرع لعرض QR التسجيل</option>' + branchOptions;
  $('staffHistoryBranchSelect').innerHTML = '<option value="">كل الفروع</option>' + branchOptions;
  $('saleBranchSelect').innerHTML = '<option value="">اختر الفرع</option>' + branchOptions;
  const defaultBranch = (branches.branches || []).some((branch) => branch.id === previousBranch) ? previousBranch : (branches.branches || [])[0]?.id || '';
  const enrollBranch = (branches.branches || []).some((branch) => branch.id === previousEnrollBranch) ? previousEnrollBranch : defaultBranch;
  $('visitBranchSelect').value = defaultBranch;
  $('saleBranchSelect').value = defaultBranch;
  $('enrollBranchSelect').value = enrollBranch;
  $('enrollQrWrap').classList.add('hidden');
  await renderEnrollmentQr();
  $('staffActionTitle').textContent = visitMode ? 'تسجيل الزيارة' : 'تسجيل عملية البيع';
  $('staffProgramBadge').textContent = `${business?.poac_wallet_tenants?.name || 'الشركة'} · ${activeProgram?.name || 'برنامج الولاء'}`;
  $('staffActionDescription').textContent = visitMode
    ? `كل زيارة تمنح العميل ${Number(activeProgram?.stamps_per_visit || 1)} نقطة زيارة، والبطاقة تكتمل عند ${Number(activeProgram?.max_stamps_per_card || 10)} زيارات.`
    : 'سجّل عملية البيع بعد التأكد من بطاقة العميل.';
  const balanceMetric = visitMode ? ['الزيارات المسجلة', summary.outstandingStamps] : ['النقاط المتداولة', summary.outstandingPoints];
  $('metrics').innerHTML = [['العملاء',summary.customers],['العضويات',summary.memberships],['الفروع',summary.branches],balanceMetric].map(([label,value]) => `<div class="metric"><span>${label}</span><b>${Number(value).toLocaleString('en-US')}</b></div>`).join('');
  $('programSelect').innerHTML = (programs.programs || []).map((p) => `<option value="${esc(p.id)}">${esc(p.name)}${p.earn_mode === 'visit' ? ` — ${Number(p.stamps_per_visit || 1)} نقطة/زيارة · ${Number(p.max_stamps_per_card || 10)} نقاط` : ''}</option>`).join('');
  if (canUseStaffTools) await loadStaffVisitHistory();
  else { staffActivityRows = []; staffActivityDaily = []; staffActivityMetrics = { points_earned: 0, points_redeemed: 0, visits: 0, customers: 0 }; }
  $('memberships').innerHTML = (memberships.memberships || []).map((m) => {
    const program = m.poac_wallet_loyalty_programs || activeProgram || {};
    const progress = program.earn_mode === 'visit'
      ? `الزيارات ${Number(m.stamps_balance || 0)} / ${Number(program.max_stamps_per_card || 10)}`
      : `النقاط ${Number(m.points_balance || 0)}`;
    const action = program.earn_mode === 'visit'
      ? `<button data-fill-visit="${esc(m.id)}" class="secondary">تسجيل زيارة</button>`
      : `<button data-fill-membership="${esc(m.id)}" class="secondary">اختيار لإضافة نقاط</button>`;
    return `<div class="item"><div><b>${esc(m.card_number)}</b><small>ID: ${esc(m.id)} · ${progress}</small></div>${action}</div>`;
  }).join('') || '<div class="muted">لا توجد عضويات بعد.</div>';
  if (canManageBusiness) { await Promise.all([loadTeam(), loadBranding()]); }
}
function renderStaffVoucher(voucher) {
  const status = voucher.voucher_status || voucher.status || 'issued';
  const statusLabel = status === 'used' ? 'تم تسليم الهدية' : status === 'expired' ? 'انتهت صلاحية القسيمة' : 'القسيمة جاهزة للصرف';
  const expires = voucher.voucher_expires_at ? new Date(voucher.voucher_expires_at).toLocaleDateString('ar-EG') : 'بدون تاريخ انتهاء';
  return `<section class="voucher-ticket print-voucher"><div><h4>قسيمة مكافأة ${esc(me?.businesses?.find((item) => item.tenant_id === activeTenant)?.poac_wallet_tenants?.name || 'الشركة')}</h4><b>${esc(voucher.reward_title || voucher.reward_title_snapshot || 'مكافأة بطاقة الزيارات')}</b><div class="voucher-meta">العميل: ${esc(voucher.customer_name || 'عضو الشركة')}</div><div class="voucher-code">${esc(voucher.voucher_code)}</div><div class="voucher-meta">${esc(voucher.reward_description || voucher.reward_description_snapshot || '')}<br>رقم البطاقة: ${esc(voucher.card_cycle || '—')}<br>صالحة حتى: ${esc(expires)}<br>الحالة: ${statusLabel}</div></div><div class="voucher-qr" data-staff-voucher-qr="${esc(voucher.voucher_code)}"><canvas width="86" height="86"></canvas></div></section><div class="voucher-buttons"><button type="button" class="secondary" data-copy-voucher="${esc(voucher.voucher_code)}">نسخ كود الفاوتشر</button><button type="button" class="secondary" data-print-voucher>طباعة الفاوتشر</button>${status === 'issued' ? `<button type="button" class="gold" data-use-voucher="${esc(voucher.redemption_id)}">تأكيد تسليم الهدية للعميل</button>` : `<span class="voucher-status ${status === 'used' ? 'used' : status === 'expired' ? 'expired' : ''}">${statusLabel}</span>`}</div>`;
}

function formatCustomerDate(value) {
  if (!value) return 'غير مسجل';
  const text = String(value).slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : text;
}
function formatTransactionDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' });
}
function renderStaffMember(m) {
  const customer = m.customer || {};
  const program = m.program || {};
  const isVisit = program.earn_mode === 'visit';
  const max = Math.max(1, Math.min(20, Number(program.max_stamps_per_card || 10)));
  const balance = Math.max(0, Math.min(max, Number(m.stamps_balance || 0)));
  const name = customer.full_name || 'عميل POAC WALLET';
  const initial = [...name][0] || 'ع';
  selectedStaffMembership = m;
  const progress = isVisit
    ? `<div class="staff-progress"><div class="progress-top"><span>تقدم بطاقة الزيارات</span><strong>${balance} / ${max}</strong></div><div class="stamp-grid">${Array.from({length:max},(_,i)=>`<span class="stamp ${i<balance?'filled':''}">${i<balance?'✓':i+1}</span>`).join('')}</div></div>`
    : `<div class="staff-progress"><div class="progress-top"><span>رصيد النقاط الحالي</span><strong>${Number(m.points_balance || 0).toLocaleString('en-US')} نقطة</strong></div></div>`;
  const canRedeemVisit = isVisit && balance >= max && Boolean(activeVisitReward?.id) && m.status === 'active';
  const visitRewardAction = isVisit ? `<div class="visit-reward-action"><h4>مكافأة إكمال البطاقة</h4><p>${activeVisitReward?.title ? `المكافأة الحالية: <b>${esc(activeVisitReward.title)}</b>.` : 'لم يحدد مدير الشركة الهدية بعد.'} ${balance >= max ? 'اكتمل عدد الزيارات المطلوب ويمكن إصدار قسيمة فريدة.' : `باقي ${max - balance} زيارة لاستحقاق المكافأة.`}</p><button id="redeemVisitCardBtn" data-membership-id="${esc(m.id)}" class="gold" ${canRedeemVisit && $('visitBranchSelect')?.value ? '' : 'disabled'}>إصدار الفاوتشر وصرف مكافأة الزيارات</button><small>${!activeVisitReward ? 'اطلب من مدير الشركة تحديد الهدية من إعدادات مكافأة الزيارات.' : balance >= max ? 'سيتم إصدار كود قسيمة خاص بالعميل وبدء دورة جديدة من الزيارات.' : 'زر الصرف يتفعل تلقائياً بعد إكمال البطاقة.'}</small></div>` : '';
  const serverLatestVoucher = (m.vouchers || [])[0] || null;
  const localVoucher = latestIssuedVoucher?.membership_id === m.id ? latestIssuedVoucher : null;
  const selectedVoucher = localVoucher || (serverLatestVoucher ? {
    ...serverLatestVoucher,
    redemption_id: serverLatestVoucher.id,
    reward_title: serverLatestVoucher.reward_title_snapshot,
    reward_description: serverLatestVoucher.reward_description_snapshot,
    voucher_status: serverLatestVoucher.status
  } : null);
  const voucherHtml = isVisit && selectedVoucher ? renderStaffVoucher({ ...selectedVoucher, customer_name: customer.full_name || '' }) : '';
  const displayPoints = isVisit ? Number(m.stamps_balance || 0) : Number(m.points_balance || 0);
  const history = Array.isArray(m.history) ? m.history : [];
  const historyHtml = history.length ? `
    <section class="staff-history"><div class="section-heading"><div><h3>تاريخ المعاملات والزيارات</h3><p class="muted">آخر ${history.length} عملية مسجلة</p></div></div>
    <div class="staff-history-list">${history.map((item) => {
      const isVisitEntry = item.kind === 'visit';
      const points = Number(item.points_delta || 0);
      const sign = points > 0 ? '+' : '';
      const amount = isVisitEntry ? `${points} زيارة` : `${sign}${points} نقطة`;
      const title = isVisitEntry ? item.description : (item.description || (item.kind === 'redeem' ? 'صرف نقاط' : 'معاملة نقاط'));
      return `<div class="staff-history-row"><div><b>${esc(title)}</b><small>${esc(formatTransactionDate(item.created_at))} · الفرع: ${esc(item.branch_name || '—')}</small></div><strong class="${points < 0 ? 'negative' : 'positive'}">${esc(amount)}</strong></div>`;
    }).join('')}</div></section>` : '<div class="staff-history empty-history"><h3>تاريخ المعاملات والزيارات</h3><p class="muted">لا توجد معاملات مسجلة لهذا العميل حتى الآن.</p></div>';
  $('staffMemberDetails').innerHTML = `
    <div class="matched-member"><span class="member-avatar">${esc(initial)}</span><div><h3>${esc(name)}</h3><p>رقم الهاتف: <b dir="ltr">${esc(customer.phone || 'غير مسجل')}</b></p><p>تاريخ الميلاد: ${esc(formatCustomerDate(customer.birth_date))}</p><p>رقم العضوية: ${esc(m.card_number || '—')}</p></div><span class="tag">${m.status === 'active' ? 'نشطة' : 'غير نشطة'}</span></div>
    <div class="staff-customer-summary"><div><span>${isVisit ? 'زيارات البطاقة' : 'رصيد النقاط الحالي'}</span><b>${displayPoints.toLocaleString('en-US')}${isVisit ? ` / ${max}` : ''}</b></div><div><span>${isVisit ? 'دورة البطاقة' : 'حالة العضوية'}</span><b>${isVisit ? `رقم ${Number(m.visit_card_cycle || 1)}` : (m.status === 'active' ? 'نشطة' : 'غير نشطة')}</b></div><div><span>برنامج الولاء</span><b>${esc(program.name || (isVisit ? 'بطاقة زيارات' : 'برنامج نقاط'))}</b></div></div>
    ${progress}${visitRewardAction}${historyHtml}${voucherHtml}`;
  const staffVoucherQr = $('staffMemberDetails').querySelector('[data-staff-voucher-qr]');
  if (staffVoucherQr && window.QRCode?.toCanvas) window.QRCode.toCanvas(staffVoucherQr.querySelector('canvas'), staffVoucherQr.dataset.staffVoucherQr, { width: 86, margin: 0, errorCorrectionLevel: 'M' }).catch(() => {});
  $('staffMemberPanel').classList.remove('hidden');
  $('staffMemberEmpty').classList.add('hidden');
  $('visitMembership').value = m.id;
  $('saleMembership').value = m.id;
  $('awardMembership').value = m.id;
  $('redeemMembership').value = m.id;
  $('staffActions').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
async function lookupStaffQr(identifier) {
  const search = String(identifier || '').trim();
  if (!search) throw new Error('اكتب رقم الهاتف أو امسح QR العميل أولاً.');
  $('qrTokenInput').value = search;
  const result = await api('/staff/lookup-qr', { method: 'POST', body: JSON.stringify({ search }) });
  const m = result.membership;
  renderStaffMember(m);
  const balanceText = m.program?.earn_mode === 'visit'
    ? `الزيارات ${m.stamps_balance} / ${m.program.max_stamps_per_card}`
    : `${m.points_balance} نقطة`;
  showStatus('scanStatus', `تم العثور على ${m.customer?.full_name || 'العميل'} · ${m.customer?.phone || ''} · ${balanceText}.`);
  return m;
}

async function renderEnrollmentQr() {
  const branchId = $('enrollBranchSelect')?.value;
  const canvas = $('enrollQrCanvas');
  const programId = activeProgram?.id;
  if (!branchId || !programId || !activeTenant) {
    $('enrollQrWrap').classList.add('hidden');
    return;
  }
  const url = new URL(`${API_BASE}/enroll.html`);
  url.searchParams.set('tenant', activeTenant);
  url.searchParams.set('branch', branchId);
  url.searchParams.set('program', programId);
  $('enrollQrLink').value = url.toString();
  $('enrollQrWrap').classList.remove('hidden');
  if (!window.QRCode?.toCanvas) {
    showStatus('enrollQrStatus', 'تعذر تحميل مولّد QR. استخدم رابط التسجيل الظاهر أسفل الرمز مؤقتاً.', true);
    return;
  }
  try {
    await window.QRCode.toCanvas(canvas, url.toString(), { width: 210, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#173f35', light: '#ffffff' } });
    hideStatus('enrollQrStatus');
  } catch (error) {
    showStatus('enrollQrStatus', `تعذر إنشاء رمز التسجيل: ${error.message}`, true);
  }
}
$('enrollBranchSelect').addEventListener('change', () => { $('visitBranchSelect').value = $('enrollBranchSelect').value; renderEnrollmentQr().catch((error) => showStatus('enrollQrStatus', error.message, true)); });
$('copyEnrollLinkBtn').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('enrollQrLink').value); showStatus('enrollQrStatus', 'تم نسخ رابط تسجيل العميل.'); }
  catch { showStatus('enrollQrStatus', 'تعذر النسخ تلقائياً. يمكنك تحديد الرابط ونسخه.', true); }
});

$('assignStaffBtn').addEventListener('click', async () => {
  const tenantId = $('platformStaffTenantSelect').value;
  const email = $('platformStaffEmail').value.trim();
  try {
    if (!tenantId) throw new Error('اختر الشركة أولاً.');
    const body = email ? { email } : { use_current_account: true };
    const result = await api(`/platform/tenants/${encodeURIComponent(tenantId)}/staff`, {
      method: 'POST', body: JSON.stringify(body)
    });
    const assignedLabel = result.assignedCurrentUser ? 'تم تعيين حسابك الحالي' : `تم تعيين ${result.member.email || email}`;
    showStatus('platformStaffStatus', `${assignedLabel} بصلاحية Staff في ${result.tenant.name}. ${result.member.status === 'active' ? 'الصلاحية مفعّلة.' : ''}`);
    if (result.assignedCurrentUser) {
      await refreshMe();
      $('tenantSelect').value = tenantId;
      await loadTenant(tenantId);
    }
  } catch (error) { showStatus('platformStaffStatus', error.message, true); }
});
$('refreshStaffHistoryBtn').addEventListener('click', loadStaffVisitHistory);
$('staffHistorySearch').addEventListener('input', renderStaffVisitHistory);
$('staffHistoryBranchSelect').addEventListener('change', loadStaffVisitHistory);

$('refreshTenantsBtn').addEventListener('click', loadPlatformTenants);
$('saveBrandingBtn').addEventListener('click', saveBranding);
$('uploadStampImageBtn')?.addEventListener('click', uploadStampImage);
$('inviteTeamBtn').addEventListener('click', async () => {
  try {
    const result = await api('/business/team', { method: 'POST', body: JSON.stringify({ email: $('teamEmail').value.trim(), role: $('teamRole').value }) });
    showStatus('teamStatus', `تم إرسال الدعوة وتعيين الصلاحية: ${result.member.role}`);
    await loadTeam();
  } catch (error) { showStatus('teamStatus', error.message, true); }
});
$('lookupQrBtn').addEventListener('click', async () => {
  try { await lookupStaffQr($('qrTokenInput').value); }
  catch (error) {
    $('staffMemberPanel').classList.add('hidden'); $('staffMemberEmpty').classList.remove('hidden');
    showStatus('scanStatus', error.message, true);
  }
});
$('qrTokenInput').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); $('lookupQrBtn').click(); } });

let activeQrStream = null;
let activeHtml5Qr = null;
let html5QrLibraryPromise = null;
async function ensureHtml5QrLibrary() {
  if (window.Html5Qrcode) return;
  if (!html5QrLibraryPromise) {
    const scannerUrl = window.POAC_QR_SCANNER_URL || 'https://cafewallet.pointofattractioncustomers.workers.dev/assets/html5-qrcode.min.js?v=2.3.8';
    html5QrLibraryPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = scannerUrl;
      script.async = true;
      script.onload = () => window.Html5Qrcode
        ? resolve()
        : reject(new Error('تم تنزيل ملف الماسح لكن لم يتم تشغيل المكتبة.'));
      script.onerror = () => reject(new Error('تعذر تحميل مكتبة الماسح من بوابة POAC.'));
      document.head.appendChild(script);
    }).catch((error) => {
      html5QrLibraryPromise = null;
      throw error;
    });
  }
  await html5QrLibraryPromise;
}
async function stopQrCamera() {
  if (activeHtml5Qr) {
    try { if (activeHtml5Qr.isScanning) await activeHtml5Qr.stop(); } catch {}
    try { await activeHtml5Qr.clear(); } catch {}
    activeHtml5Qr = null;
  }
  const video = $('qrVideo');
  if (activeQrStream) activeQrStream.getTracks().forEach((track) => track.stop());
  activeQrStream = null;
  if (video) { video.srcObject = null; video.classList.add('hidden'); }
  $('qrReader')?.classList.add('hidden');
  $('cameraPlaceholder').classList.remove('hidden');
  $('stopScanBtn').classList.add('hidden');
}
$('startScanBtn').addEventListener('click', async () => {
  const video = $('qrVideo');
  $('stopScanBtn').classList.remove('hidden');
  $('cameraPlaceholder').classList.add('hidden');
  try {
    // Load the scanner only when an employee actually opens the camera.
    // The Cloudflare Worker serves it from a POAC-controlled same-origin asset endpoint.
    let scannerLibraryError = null;
    if (!window.Html5Qrcode) {
      try { await ensureHtml5QrLibrary(); }
      catch (error) { scannerLibraryError = error; }
    }
    // Preferred scanner: works across a wider range of supported mobile and desktop browsers.
    if (window.Html5Qrcode) {
      const reader = $('qrReader');
      reader.classList.remove('hidden');
      activeHtml5Qr = new window.Html5Qrcode('qrReader', { verbose: false });
      await activeHtml5Qr.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 220, height: 220 }, aspectRatio: 1 },
        async (decodedText) => {
          $('qrTokenInput').value = decodedText;
          await stopQrCamera();
          try { await lookupStaffQr(decodedText); }
          catch (error) { showStatus('scanStatus', error.message, true); }
        },
        () => {}
      );
      showStatus('scanStatus', 'الكاميرا تعمل. وجّهها إلى QR الموجود على بطاقة العميل.');
      return;
    }
    // Native browser fallback if the hosted scanner library cannot be reached.
    if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) {
      const libraryMessage = scannerLibraryError ? ` تعذر تحميل المكتبة: ${scannerLibraryError.message}.` : '';
      throw new Error(`لا يتوفر قارئ QR بالكاميرا في هذا المتصفح.${libraryMessage} استخدم حقل رمز البطاقة اليدوي أو افتح الصفحة في متصفح يدعم الكاميرا.`);
    }
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    activeQrStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
    video.srcObject = activeQrStream; video.classList.remove('hidden'); $('stopScanBtn').classList.remove('hidden'); await video.play();
    showStatus('scanStatus', 'الكاميرا تعمل. وجّهها إلى QR الموجود على بطاقة العميل.');
    const scan = async () => {
      if (!video.srcObject) return;
      try {
        const codes = await detector.detect(video);
        if (codes.length && codes[0].rawValue) {
          const token = codes[0].rawValue;
          $('qrTokenInput').value = token;
          await stopQrCamera();
          try { await lookupStaffQr(token); } catch (error) { showStatus('scanStatus', error.message, true); }
          return;
        }
      } catch (error) { showStatus('scanStatus', error.message, true); }
      if (video.srcObject) requestAnimationFrame(scan);
    };
    requestAnimationFrame(scan);
  } catch (error) {
    await stopQrCamera();
    showStatus('scanStatus', `تعذر تشغيل الكاميرا: ${error.message}`, true);
  }
});
$('stopScanBtn').addEventListener('click', () => { stopQrCamera(); });

async function submitLogin() {
  const button = $('loginBtn');
  try {
    if (!supabase) throw new Error('خدمة الدخول لم تجهز بعد. أعد تحميل الصفحة بعد التأكد من اتصال السيرفر.');
    const email = $('email').value.trim();
    const password = $('password').value;
    if (!email || !password) throw new Error('اكتب البريد الإلكتروني وكلمة المرور أولاً.');
    button.disabled = true;
    button.textContent = 'جارٍ التحقق من بيانات الدخول...';
    showStatus('loginStatus', 'جارٍ تسجيل الدخول...');
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    if (!data?.session?.access_token) throw new Error('تم قبول الطلب لكن لم يتم إنشاء جلسة دخول. حاول مرة أخرى.');
    session = data.session;
    await refreshMe();
    hideStatus('loginStatus');
  } catch (error) {
    showStatus('loginStatus', error?.message || 'تعذر تسجيل الدخول. راجع اتصال الشبكة وحاول مرة أخرى.', true);
  } finally {
    button.disabled = false;
    button.textContent = 'دخول إلى الحساب';
  }
}
$('loginBtn')?.addEventListener('click', submitLogin);
$('email')?.addEventListener('keydown', (event) => { if (event.key === 'Enter') submitLogin(); });
$('password')?.addEventListener('keydown', (event) => { if (event.key === 'Enter') submitLogin(); });

$('logoutBtn').addEventListener('click', async () => { stopQrCamera(); await supabase.auth.signOut(); session = null; location.reload(); });
$('refreshCustomerCardsBtn').addEventListener('click', async () => { await loadCustomerMemberships(); });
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
    $('awardMembership').value = m.id; $('visitMembership').value = m.id; $('saleMembership').value = m.id; $('redeemMembership').value = m.id; await loadTenant(activeTenant);
  } catch (error) { showStatus('newMembership',error.message,true); }
});
$('awardBtn').addEventListener('click', async () => {
  try {
    const key = `ui-${crypto.randomUUID()}`;
    const result = await api('/staff/award-points',{method:'POST',body:JSON.stringify({membership_id:$('awardMembership').value.trim(),points:Number($('awardPoints').value),reason:$('awardReason').value.trim(),idempotency_key:key})});
    showStatus('appStatus',`تم تسجيل النقاط. الرصيد: ${result.result.points_balance}. حالة مزامنة المحافظ: ${JSON.stringify(result.walletSync || {})}`); await loadTenant(activeTenant);
  } catch (error) { showStatus('appStatus',error.message,true); }
});
$('recordVisitBtn').addEventListener('click', async () => {
  const button = $('recordVisitBtn');
  try {
    const membership_id = $('visitMembership').value.trim();
    const branch_id = $('visitBranchSelect').value;
    if (!membership_id) throw new Error('امسح QR العميل أو أدخل رقم العضوية أولاً.');
    if (!branch_id) throw new Error('اختر الفرع الذي تمت فيه الزيارة.');
    const identity = `${membership_id}:${branch_id}`;
    if (pendingVisitIdentity !== identity) {
      pendingVisitIdentity = identity;
      pendingVisitKey = `visit-${crypto.randomUUID()}`;
    }
    button.disabled = true;
    const result = await api('/staff/record-visit', { method: 'POST', body: JSON.stringify({
      membership_id, branch_id, idempotency_key: pendingVisitKey
    }) });
    const data = result.result;
    pendingVisitKey = null;
    pendingVisitIdentity = null;
    showStatus('visitStatus', data.duplicate
      ? `الزيارة مسجلة بالفعل. رصيد الكارت ${data.stamp_balance} / ${data.max_stamps}.`
      : `تم تسجيل الزيارة بنجاح. رصيد الكارت ${data.stamp_balance} / ${data.max_stamps}.${data.card_complete ? ' اكتمل عدد الزيارات المطلوب؛ راجع سياسة المكافأة المعتمدة.' : ''}`);
    const scanToken = $('qrTokenInput').value.trim();
    await loadTenant(activeTenant);
    if (scanToken) await lookupStaffQr(scanToken);
  } catch (error) { showStatus('visitStatus', error.message, true); }
  finally { button.disabled = false; }
});
$('recordSaleBtn').addEventListener('click', async () => {
  try {
    const result = await api('/staff/record-sale',{method:'POST',body:JSON.stringify({membership_id:$('saleMembership').value.trim() || $('awardMembership').value.trim(),amount:Number($('saleAmount').value),sale_reference:$('saleReference').value.trim(),branch_id:$('saleBranchSelect').value || null,idempotency_key:`sale-${crypto.randomUUID()}`})});
    showStatus('saleStatus',`تم تسجيل البيع. النقاط المضافة: ${result.result.points_awarded}. الرصيد: ${result.result.points_balance}.`);
    await loadTenant(activeTenant);
  } catch(error) { showStatus('saleStatus',error.message,true); }
});
$('visitBranchSelect').addEventListener('change', () => {
  const button = $('redeemVisitCardBtn');
  if (button && selectedStaffMembership) {
    const max = Number(selectedStaffMembership.program?.max_stamps_per_card || 10);
    const balance = Number(selectedStaffMembership.stamps_balance || 0);
    button.disabled = !(balance >= max && activeVisitReward?.id && selectedStaffMembership.status === 'active' && $('visitBranchSelect').value);
  }
});

$('saveVisitRewardBtn').addEventListener('click', async () => {
  try {
    if (!activeProgram?.id || activeProgram.earn_mode !== 'visit') throw new Error('برنامج الزيارات غير محدد.');
    const result = await api('/business/visit-reward', { method: 'POST', body: JSON.stringify({
      program_id: activeProgram.id,
      title: $('visitRewardTitle').value.trim(),
      description: $('visitRewardDescription').value.trim(),
      voucher_validity_days: Number($('visitRewardValidityDays').value || 30)
    }) });
    activeVisitReward = result.reward;
    showStatus('visitRewardSettingsStatus', `تم حفظ المكافأة: ${activeVisitReward.title}. صلاحية القسيمة ${activeVisitReward.voucher_validity_days} يوم.`);
    if (selectedStaffMembership) renderStaffMember(selectedStaffMembership);
  } catch (error) { showStatus('visitRewardSettingsStatus', error.message, true); }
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
  const fillVisit = event.target.closest('[data-fill-visit]');
  const tenantStatus = event.target.closest('[data-tenant-status]');
  const saveSubscription = event.target.closest('[data-save-subscription]');
  const teamUser = event.target.closest('[data-team-user]');
  const redeemVisitCard = event.target.closest('#redeemVisitCardBtn');
  const useVoucher = event.target.closest('[data-use-voucher]');
  const copyVoucher = event.target.closest('[data-copy-voucher]');
  const printVoucher = event.target.closest('[data-print-voucher]');
  try {
    if (redeemVisitCard) {
      const membership_id = redeemVisitCard.dataset.membershipId;
      const branch_id = $('visitBranchSelect').value;
      if (!branch_id) throw new Error('اختر الفرع قبل إصدار القسيمة.');
      if (pendingVisitRedeemIdentity !== membership_id) { pendingVisitRedeemIdentity = membership_id; pendingVisitRedeemKey = `visit-redeem-${crypto.randomUUID()}`; }
      redeemVisitCard.disabled = true;
      const result = await api('/staff/redeem-visit-card', { method: 'POST', body: JSON.stringify({ membership_id, branch_id, idempotency_key: pendingVisitRedeemKey }) });
      pendingVisitRedeemKey = null;
      pendingVisitRedeemIdentity = null;
      latestIssuedVoucher = { ...result.result, membership_id, customer_name: selectedStaffMembership?.customer?.full_name || '' };
      const token = selectedStaffMembership?.qr_token || $('qrTokenInput').value.trim();
      if (token) await lookupStaffQr(token);
      showStatus('visitStatus', `تم إصدار الفاوتشر ${latestIssuedVoucher.voucher_code} بنجاح. تم بدء كارت جديد للعميل من 0 / 10. مزامنة المحفظة: ${JSON.stringify(result.walletSync || {})}`);
      return;
    }
    if (useVoucher) {
      const branch_id = $('visitBranchSelect').value;
      if (!branch_id) throw new Error('اختر الفرع قبل تأكيد تسليم الهدية.');
      const result = await api('/staff/use-visit-voucher', { method: 'POST', body: JSON.stringify({ redemption_id: useVoucher.dataset.useVoucher, branch_id }) });
      if (latestIssuedVoucher) latestIssuedVoucher = { ...latestIssuedVoucher, voucher_status: result.result.voucher_status };
      if (selectedStaffMembership) {
        const updatedVouchers = (selectedStaffMembership.vouchers || []).map((voucher) => voucher.id === result.result.redemption_id ? { ...voucher, status: result.result.voucher_status } : voucher);
        selectedStaffMembership = { ...selectedStaffMembership, vouchers: updatedVouchers };
        renderStaffMember(selectedStaffMembership);
      }
      showStatus('visitStatus', result.result.voucher_status === 'used' ? 'تم تأكيد تسليم الهدية وتحديث حالة الفاوتشر إلى مستخدم.' : 'القسيمة لم تعد صالحة للصرف.');
      return;
    }
    if (copyVoucher) {
      await navigator.clipboard.writeText(copyVoucher.dataset.copyVoucher);
      showStatus('visitStatus', 'تم نسخ كود الفاوتشر.');
      return;
    }
    if (printVoucher) { window.print(); return; }
    if (fill) { $('awardMembership').value = fill.dataset.fillMembership; $('redeemMembership').value = fill.dataset.fillMembership; $('saleMembership').value = fill.dataset.fillMembership; }
    if (fillVisit) { $('visitMembership').value = fillVisit.dataset.fillVisit; $('visitBranchSelect').focus(); }
    if (tenantStatus) { await api(`/platform/tenants/${tenantStatus.dataset.tenantStatus}`, {method:'PATCH',body:JSON.stringify({status:tenantStatus.dataset.nextStatus})}); await loadPlatformTenants(); }
    if (saveSubscription) { const status = document.querySelector(`[data-subscription-status="${CSS.escape(saveSubscription.dataset.saveSubscription)}"]`).value; await api(`/platform/subscriptions/${saveSubscription.dataset.saveSubscription}`,{method:'PATCH',body:JSON.stringify({status})}); await loadPlatformTenants(); }
    if (teamUser) { await api(`/business/team/${teamUser.dataset.teamUser}`,{method:'PATCH',body:JSON.stringify({status:teamUser.dataset.nextStatus})}); await loadTeam(); }
    if (google) { const result=await api(`/wallet/${google.dataset.customerGoogle}/google-link`); location.href = result.saveUrl; }
    if (apple) { const response=await fetch(`${API_BASE}/api/wallet/${apple.dataset.customerApple}/apple-pass`,{headers:{Authorization:`Bearer ${session.access_token}`}}); if(!response.ok) throw new Error((await response.json()).error || 'Apple pass failed'); const blob=await response.blob(); const url=URL.createObjectURL(blob); const a=document.createElement('a');a.href=url;a.download='POAC-WALLET.pkpass';a.click();setTimeout(()=>URL.revokeObjectURL(url),1500); }
  } catch(error) { showStatus('appStatus',error.message,true); }
});

async function init() {
  showStatus('loginStatus', 'جارٍ الاتصال بخدمة الدخول...');
  let response = await fetch(`${API_BASE}/api/public-config`, { cache: 'no-store' });
  if (response.status === 404) response = await fetch(`${API_BASE}/public-config`, { cache: 'no-store' });
  const cfg = await response.json();
  if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) { showStatus('loginStatus','أكمل إعداد SUPABASE_URL وSUPABASE_ANON_KEY في ملف البيئة ثم أعد تشغيل الخادم.',true); return; }
  supabase = createClient(cfg.supabaseUrl,cfg.supabaseAnonKey);
  hideStatus('loginStatus');
  const { data } = await supabase.auth.getSession();
  session = data.session;
  if (session) { try { await refreshMe(); } catch (error) { showStatus('appStatus',error.message,true); } }
}
init().catch((error)=>showStatus('loginStatus',error.message,true));
