const path = require('node:path');
const { z } = require('zod');

const optionalUrl = z.string().url().optional();
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  APP_URL: optionalUrl,
  SUPABASE_URL: optionalUrl,
  SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  POAC_EDGE_TOKEN: z.string().optional(),
  GOOGLE_WALLET_ISSUER_ID: z.string().optional(),
  GOOGLE_WALLET_SERVICE_ACCOUNT_JSON: z.string().optional(),
  GOOGLE_WALLET_SERVICE_ACCOUNT_FILE: z.string().optional(),
  GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL: z.string().email().optional(),
  GOOGLE_WALLET_PROGRAM_LOGO: optionalUrl,
  GOOGLE_WALLET_ISSUER_NAME: z.string().default('POAC'),
  WALLET_ASSET_HOSTS: z.string().optional(),
  APPLE_PASS_TYPE_IDENTIFIER: z.string().optional(),
  APPLE_TEAM_IDENTIFIER: z.string().optional(),
  APPLE_WWDR_CERT_PATH: z.string().optional(),
  APPLE_SIGNER_CERT_PATH: z.string().optional(),
  APPLE_SIGNER_KEY_PATH: z.string().optional(),
  APPLE_SIGNER_KEY_PASSPHRASE: z.string().optional(),
  APPLE_AUTH_SECRET: z.string().optional(),
  APPLE_WEB_SERVICE_URL: optionalUrl,
  APPLE_APNS_KEY_PATH: z.string().optional(),
  APPLE_APNS_KEY_ID: z.string().optional(),
  APPLE_TEAM_ID: z.string().optional(),
  APPLE_APNS_ENV: z.enum(['sandbox', 'production']).default('production'),
  CORS_ORIGINS: z.string().default('http://localhost:8787')
});

function loadConfig(env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((item) => `${item.path.join('.')}: ${item.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  const value = parsed.data;
  return {
    ...value,
    googleWalletServiceAccountFile: value.GOOGLE_WALLET_SERVICE_ACCOUNT_FILE
      ? path.resolve(value.GOOGLE_WALLET_SERVICE_ACCOUNT_FILE)
      : undefined,
    appleCertPaths: {
      wwdr: value.APPLE_WWDR_CERT_PATH && path.resolve(value.APPLE_WWDR_CERT_PATH),
      signerCert: value.APPLE_SIGNER_CERT_PATH && path.resolve(value.APPLE_SIGNER_CERT_PATH),
      signerKey: value.APPLE_SIGNER_KEY_PATH && path.resolve(value.APPLE_SIGNER_KEY_PATH),
      apnsKey: value.APPLE_APNS_KEY_PATH && path.resolve(value.APPLE_APNS_KEY_PATH)
    },
    corsOrigins: [...new Set(value.CORS_ORIGINS.split(',').map((item) => item.trim()).filter(Boolean).map((item) => {
      try { return new URL(item).origin; } catch { return ''; }
    }).filter(Boolean))],
    walletAssetHosts: [
      ...(value.WALLET_ASSET_HOSTS || '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean),
      ...(value.APP_URL ? [new URL(value.APP_URL).hostname.toLowerCase()] : []),
      ...(value.SUPABASE_URL ? [new URL(value.SUPABASE_URL).hostname.toLowerCase()] : [])
    ]
  };
}

module.exports = { loadConfig };
