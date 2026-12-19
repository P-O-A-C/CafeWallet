const fs = require('node:fs');
const path = require('node:path');
const { PKPass } = require('passkit-generator');
const { hmacToken, sha256, safeEqualHex, randomToken } = require('../lib/crypto');

const TEMPLATE = path.resolve(__dirname, '../../apple/pass-template.pass');

function appleReadiness(config) {
  const required = [
    ['APPLE_PASS_TYPE_IDENTIFIER', config.APPLE_PASS_TYPE_IDENTIFIER],
    ['APPLE_TEAM_IDENTIFIER', config.APPLE_TEAM_IDENTIFIER],
    ['APPLE_WEB_SERVICE_URL (HTTPS)', config.APPLE_WEB_SERVICE_URL?.startsWith('https://') ? config.APPLE_WEB_SERVICE_URL : null],
    ['APPLE_WWDR_CERT_PATH', config.appleCertPaths.wwdr],
    ['APPLE_SIGNER_CERT_PATH', config.appleCertPaths.signerCert],
    ['APPLE_SIGNER_KEY_PATH', config.appleCertPaths.signerKey],
    ['APPLE_AUTH_SECRET', config.APPLE_AUTH_SECRET && config.APPLE_AUTH_SECRET.length >= 32 ? config.APPLE_AUTH_SECRET : null]
  ];
  const missing = required.filter(([, value]) => !value || (String(value).includes('example') || String(value).includes('YOUR'))).map(([name]) => name);
  const missingFiles = [config.appleCertPaths.wwdr, config.appleCertPaths.signerCert, config.appleCertPaths.signerKey]
    .filter((file) => !file || !fs.existsSync(file));
  return {
    configured: missing.length === 0 && missingFiles.length === 0,
    missing,
    missingFiles,
    updatesConfigured: Boolean(config.APPLE_WEB_SERVICE_URL?.startsWith('https://') && config.APPLE_APNS_KEY_PATH && config.APPLE_APNS_KEY_ID && config.APPLE_TEAM_ID && config.APPLE_TEAM_ID === config.APPLE_TEAM_IDENTIFIER && config.APPLE_PASS_TYPE_IDENTIFIER && fs.existsSync(config.APPLE_APNS_KEY_PATH))
  };
}

function getAppleAuthToken(config, serial) {
  return hmacToken(config.APPLE_AUTH_SECRET, `poac-wallet-apple:${serial}`);
}

function verifyAppleAuthToken(config, serial, suppliedHash) {
  const expectedHash = sha256(getAppleAuthToken(config, serial));
  return safeEqualHex(expectedHash, suppliedHash || '');
}

async function createApplePass({ config, tenant, membership, customer, program, walletCard }) {
  const readiness = appleReadiness(config);
  if (!readiness.configured) {
    const error = new Error(`Apple Wallet signing is not configured. Missing: ${[...readiness.missing, ...readiness.missingFiles].join(', ')}`);
    error.code = 'APPLE_NOT_CONFIGURED';
    throw error;
  }
  const serial = walletCard.apple_serial;
  const authToken = getAppleAuthToken(config, serial);
  const certificates = {
    wwdr: fs.readFileSync(config.appleCertPaths.wwdr),
    signerCert: fs.readFileSync(config.appleCertPaths.signerCert),
    signerKey: fs.readFileSync(config.appleCertPaths.signerKey),
    signerKeyPassphrase: config.APPLE_SIGNER_KEY_PASSPHRASE || undefined
  };
  const templatePass = path.join(TEMPLATE, 'pass.json');
  if (!fs.existsSync(templatePass)) throw new Error('Apple pass template is missing pass.json.');
  const modelBuffers = {};
  for (const entry of fs.readdirSync(TEMPLATE, { withFileTypes: true })) {
    if (entry.isFile()) modelBuffers[entry.name] = fs.readFileSync(path.join(TEMPLATE, entry.name));
  }
  // Fetch only explicitly trusted HTTPS asset hosts; do not let tenant data turn this into an SSRF proxy.
  if (tenant.logo_url) {
    const logoUrl = new URL(tenant.logo_url);
    if (logoUrl.protocol !== 'https:' || logoUrl.username || logoUrl.password) {
      throw new Error('Merchant logo URL must be an HTTPS URL without embedded credentials.');
    }
    if (!config.walletAssetHosts?.includes(logoUrl.hostname.toLowerCase())) {
      throw new Error('Merchant logo host is not allow-listed. Add its hostname to WALLET_ASSET_HOSTS.');
    }
    const response = await fetch(logoUrl, { redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`Could not fetch merchant logo (${response.status}).`);
    const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (contentType !== 'image/png') throw new Error('Apple Wallet merchant logo must be PNG.');
    const declaredLength = Number(response.headers.get('content-length') || 0);
    if (declaredLength > 1_500_000) throw new Error('Merchant logo exceeds the 1.5 MB limit.');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 1_500_000) throw new Error('Merchant logo exceeds the 1.5 MB limit.');
    modelBuffers['logo.png'] = bytes;
    modelBuffers['logo@2x.png'] = bytes;
  }
  const isVisitProgram = program?.earn_mode === 'visit';
  const primaryCardField = isVisitProgram
    ? { key: 'visits', label: 'الزيارات', value: `${Number(membership.stamps_balance || 0)} / ${Number(program.max_stamps_per_card || 10)}` }
    : { key: 'points', label: 'النقاط', value: Number(membership.points_balance || 0) };
  const pass = new PKPass(modelBuffers, certificates, {
    passTypeIdentifier: config.APPLE_PASS_TYPE_IDENTIFIER,
    teamIdentifier: config.APPLE_TEAM_IDENTIFIER,
    organizationName: tenant.name,
    description: `${tenant.name} loyalty card`,
    logoText: tenant.name,
    serialNumber: serial,
    backgroundColor: `rgb(${hexToRgb(tenant.primary_color || '#173F35').join(',')})`,
    foregroundColor: 'rgb(255,255,255)',
    labelColor: `rgb(${hexToRgb(tenant.accent_color || '#C9A65B').join(',')})`,
    webServiceURL: config.APPLE_WEB_SERVICE_URL,
    authenticationToken: authToken,
    storeCard: {
      primaryFields: [primaryCardField],
      secondaryFields: [
        { key: 'member', label: 'العميل', value: customer.full_name },
        { key: 'card', label: 'رقم العضوية', value: membership.card_number }
      ],
      auxiliaryFields: [{ key: 'business', label: 'الشركة', value: tenant.name }]
    }
  });
  pass.setBarcodes(membership.qr_token);
  return pass.getAsBuffer();
}

function hexToRgb(hex) {
  const value = /^#[0-9a-f]{6}$/i.test(hex) ? hex.slice(1) : '173F35';
  return [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16));
}

function createWalletCardSeed(membershipId) {
  return {
    membership_id: membershipId,
    apple_serial: randomToken(18),
    apple_auth_token_hash: null
  };
}

module.exports = {
  createApplePass,
  appleReadiness,
  getAppleAuthToken,
  verifyAppleAuthToken,
  createWalletCardSeed
};
