
'use strict';

/**
 * RADAR INVESTOR — PI NETWORK BACKEND
 * Express + Vercel Functions
 */

const express = require('express');

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);

/* =========================================
   ENVIRONMENT CONFIGURATION
========================================= */

const SANDBOX =
  String(process.env.SANDBOX || 'true').toLowerCase() === 'true';

const PI_API_BASE = (
  process.env.PI_API_BASE || 'https://api.minepi.com'
).replace(/\/+$/, '');

const PI_API_TIMEOUT_MS =
  Number(process.env.PI_API_TIMEOUT_MS || 10000);

const RATE_LIMIT_MAX =
  Number(process.env.RATE_LIMIT_MAX || 10);

const RATE_LIMIT_WINDOW_MS =
  Number(process.env.RATE_LIMIT_WINDOW_MS || 60000);

/* =========================================
   SECURITY HEADERS
========================================= */

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');

  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=()'
  );

  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' https://sdk.minepi.com https://*.minepi.com",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https:",
      "connect-src 'self' https://api.minepi.com https://*.minepi.com",
      "frame-src 'self' https://*.minepi.com",
      "base-uri 'self'",
      "form-action 'self'"
    ].join('; ')
  );

  next();
});

/* =========================================
   JSON BODY PARSER
========================================= */

app.use(express.json({
  limit: '16kb'
}));

/* =========================================
   RATE LIMITER
========================================= */

const requests = new Map();

function rateLimit(req, res, next) {
  const ip = req.ip || 'unknown';
  const now = Date.now();

  let data = requests.get(ip);

  if (!data || data.resetAt <= now) {
    data = {
      count: 0,
      resetAt: now + RATE_LIMIT_WINDOW_MS
    };
  }

  data.count++;
  requests.set(ip, data);

  if (data.count > RATE_LIMIT_MAX) {
    return res.status(429).json({
      ok: false,
      error: 'rate_limited'
    });
  }

  next();
}

/* =========================================
   PI SDK CONFIGURATION
========================================= */

app.get('/api/config', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  res.json({
    ok: true,
    appName: 'Radar Investor',
    sandbox: SANDBOX
  });
});

/* =========================================
   BACKEND HEALTH CHECK
========================================= */

app.get('/api/health', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  res.json({
    ok: true,
    service: 'radar-investor-pi',
    environment: SANDBOX ? 'sandbox' : 'production',
    time: new Date().toISOString()
  });
});

/* =========================================
   PI AUTHENTICATION VERIFICATION
========================================= */

app.post('/api/verify', rateLimit, async (req, res) => {

  const accessToken = req.body?.accessToken;

  if (
    typeof accessToken !== 'string' ||
    accessToken.length < 20 ||
    accessToken.length > 4096
  ) {
    return res.status(400).json({
      ok: false,
      error: 'invalid_request'
    });
  }

  try {
    const controller = new AbortController();

    const timeout = setTimeout(
      () => controller.abort(),
      PI_API_TIMEOUT_MS
    );

    let piResponse;

    try {
      /* PI API: GET /v2/me */

      piResponse = await fetch(`${PI_API_BASE}/v2/me`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json'
        },
        signal: controller.signal
      });

    } finally {
      clearTimeout(timeout);
    }

    /* DIAGNOSTIC: STATUS ONLY, NEVER LOG TOKEN */

    console.log(
      '[PI VERIFY] HTTP status:',
      piResponse.status
    );

    if (piResponse.status === 401) {
      return res.status(401).json({
        ok: false,
        error: 'invalid_token',
        piStatus: 401
      });
    }

    if (!piResponse.ok) {
      return res.status(502).json({
        ok: false,
        error: 'pi_api_error',
        piStatus: piResponse.status
      });
    }

    const user = await piResponse.json();

    if (!user || !user.uid) {
      return res.status(502).json({
        ok: false,
        error: 'invalid_pi_response'
      });
    }

    return res.status(200).json({
      ok: true,
      user: {
        uid: user.uid,
        username: user.username || null
      }
    });

  } catch (error) {

    const isTimeout = error.name === 'AbortError';

    console.error(
      '[PI VERIFY] Connection error:',
      isTimeout ? 'timeout' : 'unreachable'
    );

    return res.status(502).json({
      ok: false,
      error: isTimeout
        ? 'pi_api_timeout'
        : 'pi_api_unreachable'
    });
  }
});

/* =========================================
   INCOMPLETE PAYMENT CALLBACK
========================================= */

app.post(
  '/api/payments/incomplete',
  rateLimit,
  (req, res) => {

    const paymentId = req.body?.paymentId;

    if (
      typeof paymentId !== 'string' ||
      !paymentId.trim()
    ) {
      return res.status(400).json({
        ok: false,
        error: 'invalid_payment_id'
      });
    }

    // Saat ini hanya menerima notifikasi.
    // Belum melakukan approve atau complete.

    return res.status(200).json({
      ok: true,
      received: true
    });
  }
);

/* =========================================
   UNKNOWN API ROUTE
========================================= */

app.use((req, res) => {
  res.status(404).json({
    ok: false,
    error: 'not_found',
    path: req.path
  });
});

/* =========================================
   ERROR HANDLER
========================================= */

app.use((err, req, res, next) => {

  console.error(
    '[RADAR INVESTOR]',
    req.method,
    req.path,
    'server_error'
  );

  if (res.headersSent) {
    return next(err);
  }

  res.status(500).json({
    ok: false,
    error: 'server_error'
  });
});

/* =========================================
   EXPORT FOR VERCEL
========================================= */

module.exports = app;
