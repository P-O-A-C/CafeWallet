const express = require('express');
const { safeEqualHex, sha256 } = require('../lib/crypto');
const { createApplePass } = require('../services/apple-wallet');

function makeAppleWebService({ config, adminClient }) {
  const router = express.Router();
  const passType = config.APPLE_PASS_TYPE_IDENTIFIER;
  if (!adminClient) {
    router.use((req, res) => res.status(503).json({ error: 'Supabase service role key is not configured for Apple Wallet web-service operations.' }));
    return router;
  }

  function appleAuthorization(req) {
    const header = req.get('authorization') || '';
    return header.startsWith('ApplePass ') ? header.slice('ApplePass '.length) : '';
  }

  async function getPass(serialNumber) {
    const { data, error } = await adminClient.from('poac_wallet_cards').select('*').eq('apple_serial', serialNumber).maybeSingle();
    if (error) throw error;
    return data;
  }

  async function authorizePass(req, res, next) {
    try {
      const card = await getPass(req.params.serialNumber);
      if (!card || !passType || req.params.passTypeIdentifier !== passType) return res.sendStatus(404);
      const supplied = appleAuthorization(req);
      if (!supplied || !safeEqualHex(sha256(supplied), card.apple_auth_token_hash)) {
        return res.sendStatus(401);
      }
      req.walletCard = card;
      next();
    } catch (error) { next(error); }
  }

  // Register a device for a pass update. Apple calls this after a pass is added.
  router.post('/devices/:deviceLibraryIdentifier/registrations/:passTypeIdentifier/:serialNumber', authorizePass, async (req, res, next) => {
    try {
      const pushToken = req.body?.pushToken;
      if (typeof pushToken !== 'string' || !/^[a-f0-9]{32,}$/i.test(pushToken)) {
        return res.status(400).json({ error: 'A valid pushToken is required.' });
      }
      const deviceId = req.params.deviceLibraryIdentifier;
      const { error: deviceError } = await adminClient.from('poac_wallet_apple_devices').upsert({
        device_library_identifier: deviceId,
        push_token: pushToken,
        updated_at: new Date().toISOString()
      }, { onConflict: 'device_library_identifier' });
      if (deviceError) throw deviceError;
      const { data: existing, error: lookupError } = await adminClient.from('poac_wallet_apple_registrations')
        .select('serial_number').eq('device_library_identifier', deviceId)
        .eq('pass_type_identifier', passType).eq('serial_number', req.walletCard.apple_serial).maybeSingle();
      if (lookupError) throw lookupError;
      if (existing) return res.sendStatus(304);
      const { error } = await adminClient.from('poac_wallet_apple_registrations').insert({
        device_library_identifier: deviceId,
        pass_type_identifier: passType,
        serial_number: req.walletCard.apple_serial
      });
      if (error) throw error;
      return res.sendStatus(201);
    } catch (error) { next(error); }
  });

  router.delete('/devices/:deviceLibraryIdentifier/registrations/:passTypeIdentifier/:serialNumber', authorizePass, async (req, res, next) => {
    try {
      const { error } = await adminClient.from('poac_wallet_apple_registrations').delete()
        .eq('device_library_identifier', req.params.deviceLibraryIdentifier)
        .eq('pass_type_identifier', passType)
        .eq('serial_number', req.walletCard.apple_serial);
      if (error) throw error;
      const { count, error: countError } = await adminClient.from('poac_wallet_apple_registrations')
        .select('*', { count: 'exact', head: true }).eq('device_library_identifier', req.params.deviceLibraryIdentifier);
      if (countError) throw countError;
      if (!count) {
        const { error: deviceError } = await adminClient.from('poac_wallet_apple_devices').delete()
          .eq('device_library_identifier', req.params.deviceLibraryIdentifier);
        if (deviceError) throw deviceError;
      }
      return res.sendStatus(200);
    } catch (error) { next(error); }
  });

  router.get('/devices/:deviceLibraryIdentifier/registrations/:passTypeIdentifier', async (req, res, next) => {
    try {
      if (!passType || req.params.passTypeIdentifier !== passType) return res.sendStatus(404);
      const deviceId = req.params.deviceLibraryIdentifier;
      // Apple uses the device library identifier as the shared secret for this endpoint.
      const { data: device, error: deviceError } = await adminClient.from('poac_wallet_apple_devices')
        .select('device_library_identifier').eq('device_library_identifier', deviceId).maybeSingle();
      if (deviceError) throw deviceError;
      if (!device) return res.sendStatus(401);
      const { data: regs, error } = await adminClient.from('poac_wallet_apple_registrations')
        .select('serial_number').eq('device_library_identifier', deviceId).eq('pass_type_identifier', passType);
      if (error) throw error;
      if (!regs?.length) return res.sendStatus(204);
      const serials = regs.map((item) => item.serial_number);
      const previous = req.query.passesUpdatedSince;
      let query = adminClient.from('poac_wallet_cards').select('apple_serial,apple_updated_at').in('apple_serial', serials);
      if (previous && /^\d+$/.test(String(previous))) {
        query = query.gt('apple_updated_at', new Date(Number(previous)).toISOString());
      }
      const { data: changed, error: changedError } = await query;
      if (changedError) throw changedError;
      if (!changed?.length) return res.sendStatus(204);
      return res.json({ serialNumbers: changed.map((item) => item.apple_serial), lastUpdated: String(Date.now()) });
    } catch (error) { next(error); }
  });

  router.get('/passes/:passTypeIdentifier/:serialNumber', authorizePass, async (req, res, next) => {
    try {
      const { data: membership, error: membershipError } = await adminClient.from('poac_wallet_memberships')
        .select('*').eq('id', req.walletCard.membership_id).single();
      if (membershipError) throw membershipError;
      const [{ data: tenant, error: tenantError }, { data: customer, error: customerError }] = await Promise.all([
        adminClient.from('poac_wallet_tenants').select('*').eq('id', membership.tenant_id).single(),
        adminClient.from('poac_wallet_customers').select('*').eq('tenant_id', membership.tenant_id).eq('id', membership.customer_id).single()
      ]);
      if (tenantError) throw tenantError;
      if (customerError) throw customerError;
      const buffer = await createApplePass({ config, tenant, membership, customer, walletCard: req.walletCard });
      res.set({ 'Content-Type': 'application/vnd.apple.pkpass', 'Content-Disposition': `attachment; filename="${req.walletCard.apple_serial}.pkpass"`, 'Last-Modified': new Date(req.walletCard.apple_updated_at).toUTCString() });
      return res.status(200).send(buffer);
    } catch (error) { next(error); }
  });

  router.post('/log', (req, res) => res.sendStatus(200));
  return router;
}

module.exports = { makeAppleWebService };
