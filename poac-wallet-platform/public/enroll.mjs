const FALLBACK_API = 'https://cafewallet-80g7zmgp.back4.app';
const API_BASE = (window.POAC_API_BASE || (location.hostname.endsWith('back4.app') ? location.origin : FALLBACK_API)).replace(/\/+$/, '');
const params = new URLSearchParams(location.search);
const context = { tenant_id: params.get('tenant'), branch_id: params.get('branch'), program_id: params.get('program') };
const $ = (id) => document.getElementById(id);
let enrollmentInfo = null;
const safeColor = (value, fallback) => /^#[0-9a-f]{6}$/i.test(String(value || '')) ? value : fallback;
const showError = (message) => { $('formStatus').textContent = message; $('formStatus').classList.remove('hidden'); $('formStatus').classList.add('error'); };
function applyBranding(tenant, program) {
  const name = tenant?.name || 'POAC WALLET';
  const green = safeColor(tenant?.primary_color, '#173f35');
  const gold = safeColor(tenant?.accent_color, '#c9a65b');
  document.documentElement.style.setProperty('--green', green);
  document.documentElement.style.setProperty('--gold', gold);
  document.title = `${name} | كارت الولاء`;
  $('businessBrand').textContent = name;
  $('cardBusinessBrand').textContent = name;
  $('cardBusinessName').textContent = name;
  $('enrollSubtitle').textContent = `${program?.name || 'برنامج الولاء'} · ${$('branchLabel')?.textContent || ''}`.replace(/\s*·\s*$/, '');
}
async function loadEnrollmentInfo() {
  if (!context.tenant_id || !context.branch_id || !context.program_id) {
    $('submitBtn').disabled = true;
    showError('رابط التسجيل غير مكتمل. ارجع إلى الموظف واطلب منه عرض QR التسجيل مرة أخرى.');
    return;
  }
  const query = new URLSearchParams({ tenant: context.tenant_id, branch: context.branch_id, program: context.program_id });
  const response = await fetch(`${API_BASE}/api/public/enrollment-info?${query.toString()}`, { cache: 'no-store' });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'رابط التسجيل غير متاح حالياً.');
  enrollmentInfo = result;
  applyBranding(result.tenant, result.program);
  $('enrollSubtitle').textContent = `${result.program.name} · ${result.branch.name}`;
}
loadEnrollmentInfo().catch((error) => { $('submitBtn').disabled = true; showError(error.message); });
$('enrollForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('formStatus').classList.add('hidden');
  $('submitBtn').disabled = true;
  $('submitBtn').textContent = 'جارٍ إنشاء الكارت...';
  try {
    if (!enrollmentInfo) throw new Error('بيانات الشركة لم تُحمّل بعد. أعد تحميل الصفحة.');
    const payload = { ...context, full_name: $('fullName').value.trim(), phone: $('phone').value.trim(), birth_date: $('birthDate').value || null };
    const response = await fetch(`${API_BASE}/api/public/enroll`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'تعذر إكمال التسجيل.');
    applyBranding(enrollmentInfo.tenant, result.program || enrollmentInfo.program);
    $('cardCustomerName').textContent = result.customer.full_name;
    $('cardNumber').textContent = result.membership.card_number;
    const isVisit = (result.program?.earn_mode || enrollmentInfo.program.earn_mode) === 'visit';
    if (isVisit) {
      const max = Math.max(1, Math.min(30, Number(result.program?.max_stamps_per_card || enrollmentInfo.program.max_stamps_per_card || 10)));
      $('cardProgramDescription').textContent = `${result.program?.name || enrollmentInfo.program.name} · اجمع ${max} زيارات للحصول على المكافأة`;
      $('cupsGrid').classList.remove('hidden');
      $('cupsGrid').innerHTML = Array.from({ length: max }, (_, i) => `<div class="cup"><span>•</span><small>${i + 1}</small></div>`).join('');
    } else {
      $('cardProgramDescription').textContent = `${result.program?.name || enrollmentInfo.program.name} · اجمع نقاطًا مع كل عملية شراء`;
      $('cupsGrid').classList.add('hidden');
      $('cupsGrid').innerHTML = '';
    }
    if (!window.QRCode?.toCanvas) throw new Error('تم إنشاء الكارت، لكن تعذر تحميل مولّد QR. أعد تحميل الصفحة أو تواصل مع الموظف.');
    await window.QRCode.toCanvas($('customerQr'), result.membership.qr_token, { width: 190, margin: 2, errorCorrectionLevel: 'H', color: { dark: safeColor(enrollmentInfo.tenant.primary_color, '#173f35'), light: '#ffffff' } });
    $('formPanel').classList.add('hidden');
    $('cardPanel').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (error) {
    showError(error.message);
    $('submitBtn').disabled = false;
    $('submitBtn').textContent = 'تسجيل وإنشاء كارت الولاء';
  }
});
