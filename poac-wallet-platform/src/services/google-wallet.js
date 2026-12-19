const crypto = require('node:crypto');
const fs = require('node:fs');
const { signJwt, sha256 } = require('../lib/crypto');

const WALLET_SCOPE = 'https://www.googleapis.com/auth/wallet_object.issuer';
const CLOUD_PLATFORM_SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
const IAM_CREDENTIALS_BASE = 'https://iamcredentials.googleapis.com/v1';
const API_BASE = 'https://walletobjects.googleapis.com/walletobjects/v1';

function parseServiceAccount(config) {
  const serviceAccountFile = config.googleWalletServiceAccountFile || config.GOOGLE_WALLET_SERVICE_ACCOUNT_FILE;
  const serviceAccountJson = config.GOOGLE_WALLET_SERVICE_ACCOUNT_JSON;
  if (!serviceAccountFile && !serviceAccountJson) {
    throw new Error('Google Wallet service-account JSON is not configured. Set GOOGLE_WALLET_SERVICE_ACCOUNT_FILE or GOOGLE_WALLET_SERVICE_ACCOUNT_JSON.');
  }

  let rawJson;
  if (serviceAccountFile) {
    try { rawJson = fs.readFileSync(serviceAccountFile, 'utf8'); }
    catch (error) {
      throw new Error(`Google Wallet service-account file could not be read: ${error.message}`);
    }
  } else {
    rawJson = serviceAccountJson;
  }

  let account;
  try { account = JSON.parse(rawJson); }
  catch { throw new Error('Google Wallet service-account credentials are not valid JSON.'); }
  if (!account.client_email || !/^\S+@\S+\.\S+$/.test(account.client_email) || !account.private_key || !account.project_id) {
    throw new Error('Google service-account JSON must include project_id, a valid client_email and private_key.');
  }
  account.private_key = account.private_key.replace(/\\n/g, '\n');
  if (account.private_key.includes('...') || !account.private_key.includes('BEGIN PRIVATE KEY')) {
    throw new Error('Google service-account private_key is still a placeholder or is not a PEM private key.');
  }
  try { crypto.createPrivateKey(account.private_key); } catch { throw new Error('Google service-account private_key is not a valid PEM private key.'); }
  if (!/^\d+$/.test(config.GOOGLE_WALLET_ISSUER_ID || '')) throw new Error('GOOGLE_WALLET_ISSUER_ID must be the numeric issuer ID from Google Wallet Console.');
  return account;
}

function makeIds(issuerId, tenantId, membershipId) {
  const tenant = sha256(String(tenantId)).slice(0, 12);
  const member = sha256(String(membershipId)).slice(0, 24);
  return {
    classId: `${issuerId}.poac_${tenant}`,
    objectId: `${issuerId}.member_${tenant}_${member}`
  };
}

function getGoogleWalletIdentity(config) {
  const serviceAccountFile = config.googleWalletServiceAccountFile || config.GOOGLE_WALLET_SERVICE_ACCOUNT_FILE;
  const serviceAccountJson = config.GOOGLE_WALLET_SERVICE_ACCOUNT_JSON;
  const hasExplicitKey = Boolean(serviceAccountFile || serviceAccountJson);

  if (hasExplicitKey) {
    const account = parseServiceAccount(config);
    return { account, serviceAccountEmail: account.client_email, authenticationMode: 'service-account-key' };
  }

  // Keyless production mode: Cloud Run supplies ADC from its attached service identity.
  const email = String(config.GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL || '').trim();
  if (!email || !/^\S+@\S+\.iam\.gserviceaccount\.com$/.test(email)) {
    throw new Error('Google Wallet credentials are not configured. On Cloud Run, attach the Wallet service account and set GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL; locally, use a protected service-account file.');
  }
  if (!/^\d+$/.test(config.GOOGLE_WALLET_ISSUER_ID || '')) {
    throw new Error('GOOGLE_WALLET_ISSUER_ID must be the numeric issuer ID from Google Wallet Console.');
  }
  return { account: null, serviceAccountEmail: email, authenticationMode: 'cloud-run-adc' };
}

async function createGoogleAuthClient(account) {
  const { GoogleAuth } = require('google-auth-library');
  const options = { scopes: [WALLET_SCOPE, CLOUD_PLATFORM_SCOPE] };
  if (account) options.credentials = account;
  const auth = new GoogleAuth(options);
  return auth.getClient();
}

async function getAccessToken(authClient) {
  const result = await authClient.getAccessToken();
  const token = typeof result === 'string' ? result : result?.token;
  if (!token) throw new Error('Google did not return an access token.');
  return token;
}

async function signGoogleWalletJwt(payload, identity, authClient) {
  // Local development can continue to use a protected JSON key. Production uses
  // the Google-managed key through Service Account Credentials API (no key file).
  if (identity.account?.private_key) return signJwt(payload, identity.account.private_key);

  const url = `${IAM_CREDENTIALS_BASE}/projects/-/serviceAccounts/${encodeURIComponent(identity.serviceAccountEmail)}:signJwt`;
  let response;
  try {
    response = await authClient.request({
      url,
      method: 'POST',
      data: { payload: JSON.stringify(payload) }
    });
  } catch (error) {
    const apiMessage = error?.response?.data?.error?.message || error.message;
    throw new Error(`Google Wallet JWT signing failed. Check that the Service Account Credentials API is enabled and the Cloud Run identity has roles/iam.serviceAccountTokenCreator on the signing service account. Details: ${apiMessage}`);
  }
  const signedJwt = response?.data?.signedJwt;
  if (!signedJwt || typeof signedJwt !== 'string') throw new Error('Google IAM Credentials API did not return a signed JWT.');
  return signedJwt;
}

async function createGoogleWalletContext(config) {
  const identity = getGoogleWalletIdentity(config);
  const authClient = await createGoogleAuthClient(identity.account);
  const token = await getAccessToken(authClient);
  return { ...identity, authClient, token };
}

async function walletRequest(token, path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  if (response.status === 404) return { notFound: true };
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Google Wallet API ${response.status}: ${body.slice(0, 1000)}`);
  }
  if (response.status === 204) return {};
  return response.json();
}

function localized(value, language = 'en-US') {
  return { defaultValue: { language, value } };
}

function buildClassBody(config, tenant, classId) {
  const logo = tenant.logo_url || config.GOOGLE_WALLET_PROGRAM_LOGO;
  let logoIsHttps = false;
  try { logoIsHttps = new URL(logo).protocol === 'https:'; } catch {}
  if (!logoIsHttps) throw new Error('A public HTTPS logo is required for GOOGLE_WALLET_PROGRAM_LOGO or the business logo_url.');
  return {
    id: classId,
    issuerName: config.GOOGLE_WALLET_ISSUER_NAME || 'POAC',
    programName: tenant.name,
    localizedProgramName: localized(tenant.name),
    programLogo: {
      sourceUri: { uri: logo },
      contentDescription: localized(`${tenant.name} loyalty logo`)
    }
  };
}

async function ensureClass({ config, token, tenant, ids }) {
  const existing = await walletRequest(token, `/loyaltyClass/${encodeURIComponent(ids.classId)}`);
  if (!existing.notFound) return existing;
  const body = buildClassBody(config, tenant, ids.classId);
  return walletRequest(token, '/loyaltyClass', { method: 'POST', body: JSON.stringify({ ...body, reviewStatus: 'UNDER_REVIEW' }) });
}

async function updateGoogleClass({ config, tenant }) {
  const authContext = await createGoogleWalletContext(config);
  const token = authContext.token;
  const ids = makeIds(config.GOOGLE_WALLET_ISSUER_ID, tenant.id, 'class');
  const existing = await walletRequest(token, `/loyaltyClass/${encodeURIComponent(ids.classId)}`);
  const body = buildClassBody(config, tenant, ids.classId);
  if (existing.notFound) {
    await walletRequest(token, '/loyaltyClass', { method: 'POST', body: JSON.stringify({ ...body, reviewStatus: 'UNDER_REVIEW' }) });
    return { created: true };
  }
  await walletRequest(token, `/loyaltyClass/${encodeURIComponent(ids.classId)}`, { method: 'PATCH', body: JSON.stringify(body) });
  return { updated: true };
}

function buildLoyaltyObject({ ids, membership, customer, program }) {
  const isVisitProgram = program?.earn_mode === 'visit';
  const cardBalance = isVisitProgram
    ? `${Number(membership.stamps_balance || 0)} / ${Number(program.max_stamps_per_card || 10)}`
    : String(membership.points_balance ?? 0);
  const balanceLabel = isVisitProgram ? 'Visits' : 'Points';
  return {
    id: ids.objectId,
    classId: ids.classId,
    state: 'ACTIVE',
    accountId: String(membership.card_number),
    accountName: customer.full_name,
    loyaltyPoints: {
      label: balanceLabel,
      balance: { string: cardBalance }
    },
    barcode: {
      type: 'QR_CODE',
      value: membership.qr_token,
      alternateText: membership.card_number
    }
  };
}

async function createOrUpdateGooglePass({ config, tenant, membership, customer, program, walletCard }) {
  const authContext = await createGoogleWalletContext(config);
  const token = authContext.token;
  const ids = makeIds(config.GOOGLE_WALLET_ISSUER_ID, tenant.id, membership.id);
  await ensureClass({ config, token, tenant, ids });
  const object = buildLoyaltyObject({ ids, membership, customer, program });
  const existing = await walletRequest(token, `/loyaltyObject/${encodeURIComponent(ids.objectId)}`);
  if (existing.notFound) {
    await walletRequest(token, '/loyaltyObject', { method: 'POST', body: JSON.stringify(object) });
  } else {
    await walletRequest(token, `/loyaltyObject/${encodeURIComponent(ids.objectId)}`, {
      method: 'PATCH', body: JSON.stringify({
        accountName: object.accountName,
        loyaltyPoints: object.loyaltyPoints,
        barcode: object.barcode,
        state: object.state
      })
    });
  }
  const savePayload = {
    iss: authContext.serviceAccountEmail,
    aud: 'google',
    typ: 'savetowallet',
    iat: Math.floor(Date.now() / 1000),
    origins: config.APP_URL ? [new URL(config.APP_URL).origin] : [],
    payload: { loyaltyObjects: [object] }
  };
  const signedJwt = await signGoogleWalletJwt(savePayload, authContext, authContext.authClient);
  return {
    classId: ids.classId,
    objectId: ids.objectId,
    saveUrl: `https://pay.google.com/gp/v/save/${signedJwt}`
  };
}

async function updateGooglePass({ config, tenant, membership, customer, program }) {
  const authContext = await createGoogleWalletContext(config);
  const token = authContext.token;
  const ids = makeIds(config.GOOGLE_WALLET_ISSUER_ID, tenant.id, membership.id);
  const object = buildLoyaltyObject({ ids, membership, customer, program });
  const existing = await walletRequest(token, `/loyaltyObject/${encodeURIComponent(ids.objectId)}`);
  if (existing.notFound) {
    await createOrUpdateGooglePass({ config, tenant, membership, customer, program, walletCard: null });
    return { created: true };
  }
  await walletRequest(token, `/loyaltyObject/${encodeURIComponent(ids.objectId)}`, {
    method: 'PATCH', body: JSON.stringify({
      accountName: object.accountName,
      loyaltyPoints: object.loyaltyPoints,
      barcode: object.barcode,
      state: object.state
    })
  });
  return { updated: true };
}

function googleReadiness(config) {
  try {
    const identity = getGoogleWalletIdentity(config);
    return {
      configured: true,
      issuerConfigured: true,
      serviceAccountConfigured: true,
      authenticationMode: identity.authenticationMode
    };
  } catch (error) {
    return { configured: false, reason: error.message };
  }
}

module.exports = {
  createOrUpdateGooglePass,
  updateGooglePass,
  updateGoogleClass,
  googleReadiness,
  makeIds,
  parseServiceAccount,
  getGoogleWalletIdentity,
  signGoogleWalletJwt,
  buildLoyaltyObject
};
