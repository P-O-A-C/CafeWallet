require('dotenv').config();
const path = require('node:path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { loadConfig } = require('./lib/config');
const { createSupabaseClients } = require('./lib/supabase');
const { makeApiRouter } = require('./routes/api');
const { makeAppleWebService } = require('./routes/apple-webservice');

const config = loadConfig();
const { publicClient, adminClient } = createSupabaseClients(config);
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
const supabaseOrigin = config.SUPABASE_URL ? new URL(config.SUPABASE_URL).origin : null;
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://cdn.jsdelivr.net'],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      connectSrc: ["'self'", ...(supabaseOrigin ? [supabaseOrigin, supabaseOrigin.replace(/^https:/, 'wss:')] : [])],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"]
    }
  }
}));
const corsOptions = {
  origin(origin, callback) {
    if (!origin || config.corsOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Origin is not allowed by CORS.'));
  },
  credentials: true
};
// Same-origin requests do not need CORS. Bypass the allow-list for the exact
// origin serving this request (important when the app itself is hosted on Back4app).
app.use((req, res, next) => {
  const origin = req.get('origin');
  if (!origin) return next();
  try {
    const parsed = new URL(origin);
    const requestHost = req.get('host');
    const requestProtocol = req.protocol;
    if (parsed.host === requestHost && parsed.protocol === `${requestProtocol}:`) return next();
  } catch {}
  return cors(corsOptions)(req, res, next);
});
app.use(express.json({ limit: '256kb' }));
app.use(express.urlencoded({ extended: false, limit: '32kb' }));

if (config.POAC_EDGE_TOKEN) {
  app.use((req, res, next) => {
    // The Cloudflare Worker keeps this value as a server-side secret. Do not expose it to browser code.
    if (req.path === '/health' || req.path === '/api/health') return next();
    if (req.get('x-poac-edge-token') !== config.POAC_EDGE_TOKEN) return res.status(403).json({ error: 'Request must pass through the configured POAC edge gateway.' });
    next();
  });
}

app.use(rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false }));
app.get('/health', (req, res) => res.json({ ok: true, service: 'poac-wallet-platform', version: '0.1.0' }));
const publicConfigHandler = (req, res) => res.set('Cache-Control', 'no-store').json({
  supabaseUrl: config.SUPABASE_URL || null,
  supabaseAnonKey: config.SUPABASE_ANON_KEY || null
});
app.get('/public-config', publicConfigHandler);
app.get('/api/public-config', publicConfigHandler);
app.use('/api', makeApiRouter({ config, adminClient, publicClient }));
app.use('/v1', makeAppleWebService({ config, adminClient }));
app.use(express.static(path.resolve(__dirname, '../public'), { index: 'index.html', maxAge: config.NODE_ENV === 'production' ? '1h' : 0 }));
app.use((req, res) => res.status(404).json({ error: 'Route not found.' }));
app.use((error, req, res, next) => {
  const status = error.status && Number.isInteger(error.status) ? error.status : 500;
  if (config.NODE_ENV !== 'test') console.error('[POAC WALLET]', error);
  res.status(status).json({
    error: status >= 500 && config.NODE_ENV === 'production' ? 'Internal server error.' : error.message,
    ...(config.NODE_ENV !== 'production' ? { details: error.details || error.hint || undefined } : {})
  });
});

if (require.main === module) {
  app.listen(config.PORT, () => console.log(`POAC WALLET API listening on ${config.PORT}`));
}

module.exports = { app };
