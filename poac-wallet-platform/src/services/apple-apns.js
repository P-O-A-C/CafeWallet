const fs = require('node:fs');
const http2 = require('node:http2');
const { signEs256Jwt } = require('../lib/crypto');

function apnsReadiness(config) {
  const keyExists = Boolean(config.appleCertPaths.apnsKey && fs.existsSync(config.appleCertPaths.apnsKey));
  return {
    configured: Boolean(keyExists && config.APPLE_APNS_KEY_ID && config.APPLE_TEAM_ID && config.APPLE_TEAM_ID === config.APPLE_TEAM_IDENTIFIER && config.APPLE_PASS_TYPE_IDENTIFIER && config.APPLE_WEB_SERVICE_URL?.startsWith('https://')),
    keyExists,
    keyIdConfigured: Boolean(config.APPLE_APNS_KEY_ID),
    teamIdConfigured: Boolean(config.APPLE_TEAM_ID),
    environment: config.APPLE_APNS_ENV
  };
}

function sendWalletPush({ config, pushToken }) {
  const readiness = apnsReadiness(config);
  if (!readiness.configured) return Promise.resolve({ sent: false, reason: 'APNs is not configured.' });
  if (!/^[a-f0-9]{32,}$/i.test(pushToken || '')) return Promise.resolve({ sent: false, reason: 'Invalid APNs device token.' });

  const key = fs.readFileSync(config.appleCertPaths.apnsKey, 'utf8');
  const jwt = signEs256Jwt({}, key, config.APPLE_APNS_KEY_ID, config.APPLE_TEAM_ID);
  const host = config.APPLE_APNS_ENV === 'sandbox' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';

  return new Promise((resolve) => {
    const client = http2.connect(host);
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      client.close();
      resolve(result);
    };
    client.on('error', (error) => finish({ sent: false, reason: error.message }));
    client.setTimeout(10000, () => finish({ sent: false, reason: 'APNs connection timed out.' }));
    const request = client.request({
      ':method': 'POST',
      ':path': `/3/device/${pushToken}`,
      authorization: `bearer ${jwt}`,
      'apns-topic': config.APPLE_PASS_TYPE_IDENTIFIER,
      'apns-push-type': 'background',
      'apns-priority': '5',
      'content-type': 'application/json'
    });
    let responseBody = '';
    let status = 0;
    request.on('response', (headers) => { status = Number(headers[':status'] || 0); });
    request.setEncoding('utf8');
    request.on('data', (chunk) => { responseBody += chunk; });
    request.on('end', () => finish({ sent: status === 200, status, reason: status === 200 ? undefined : responseBody.slice(0, 500) }));
    request.on('error', (error) => finish({ sent: false, reason: error.message }));
    request.end('{}');
  });
}

async function notifyAppleDevices({ config, adminClient, serialNumber }) {
  const { data: registrations, error } = await adminClient
    .from('poac_wallet_apple_registrations')
    .select('device_library_identifier')
    .eq('serial_number', serialNumber);
  if (error) throw error;
  if (!registrations?.length) return { sent: 0, registered: 0 };
  const ids = [...new Set(registrations.map((row) => row.device_library_identifier))];
  const { data: devices, error: devicesError } = await adminClient
    .from('poac_wallet_apple_devices')
    .select('push_token')
    .in('device_library_identifier', ids);
  if (devicesError) throw devicesError;
  const results = await Promise.all((devices || []).map(({ push_token }) => sendWalletPush({ config, pushToken: push_token })));
  // Remove stale device tokens reported by APNs so future balance changes do not keep retrying them.
  for (let index = 0; index < results.length; index += 1) {
    const result = results[index];
    if (result.status === 410 || /BadDeviceToken|Unregistered/.test(result.reason || '')) {
      const staleToken = devices[index].push_token;
      const { data: matchingDevices } = await adminClient.from('poac_wallet_apple_devices').select('device_library_identifier').eq('push_token', staleToken);
      const staleIds = (matchingDevices || []).map((item) => item.device_library_identifier);
      if (staleIds.length) {
        await adminClient.from('poac_wallet_apple_registrations').delete().in('device_library_identifier', staleIds);
        await adminClient.from('poac_wallet_apple_devices').delete().in('device_library_identifier', staleIds);
      }
    }
  }
  return { sent: results.filter((item) => item.sent).length, registered: ids.length, results };
}

module.exports = { apnsReadiness, sendWalletPush, notifyAppleDevices };
