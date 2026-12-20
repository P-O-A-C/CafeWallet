const API_BASE = (window.POAC_API_BASE || (location.hostname.endsWith('github.io') ? 'https://cafewallet-80xbv1d6.back4.app' : location.origin)).replace(/\/+$/, '');
const params = new URLSearchParams(location.search);
const context = { tenant_id: params.get('tenant'), branch_id: params.get('branch'), program_id: params.get('program') };
const $ = (id) => document.getElementById(id);
const showError = (message) => { $('formStatus').textContent = message; $('formStatus').classList.remove('hidden'); $('formStatus').classList.add('error'); };
if (!context.tenant_id || !context.branch_id || !context.program_id) { $('submitBtn').disabled = true; showError('رابط التسجيل غير مكتمل. ارجع إلى الموظف واطلب منه عرض QR التسجيل مرة أخرى.'); }
$('enrollForm').addEventListener('submit', async (event) => {
  event.preventDefault(); $('formStatus').classList.add('hidden'); $('submitBtn').disabled = true; $('submitBtn').textContent = 'جارٍ إنشاء الكارت...';
  try {
    const payload = { ...context, full_name: $('fullName').value.trim(), phone: $('phone').value.trim(), birth_date: $('birthDate').value || null };
    const response = await fetch(`${API_BASE}/api/public/enroll`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const result = await response.json(); if (!response.ok) throw new Error(result.error || 'تعذر إكمال التسجيل.');
    $('cardCustomerName').textContent = result.customer.full_name;
    $('cardNumber').textContent = result.membership.card_number;
    $('cupsGrid').innerHTML = Array.from({ length: 10 }, (_, i) => `<div class="cup"><span>☕</span><small>${i + 1}</small></div>`).join('');
    if (!window.QRCode?.toCanvas) throw new Error('تم إنشاء الكارت، لكن تعذر تحميل مولّد QR. أعد تحميل الصفحة أو تواصل مع الموظف.');
    await window.QRCode.toCanvas($('customerQr'), result.membership.qr_token, { width: 190, margin: 2, errorCorrectionLevel: 'H', color: { dark: '#173f35', light: '#ffffff' } });
    $('formPanel').classList.add('hidden'); $('cardPanel').classList.remove('hidden'); window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (error) { showError(error.message); $('submitBtn').disabled = false; $('submitBtn').textContent = 'تسجيل وإنشاء كارت الولاء'; }
});
