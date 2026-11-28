'use strict';

/* =====================================================================
   RADAR INVESTOR — Backend (Node.js + Express)
   ---------------------------------------------------------------------
   Tugas:
   1. Menyajikan file frontend dari ../public (satu domain).
   2. GET  /api/config  → flag sandbox untuk Pi.init (single source of truth).
   3. GET  /api/health  → health check (status pill "Backend" di UI).
   4. POST /api/verify  → MEMVALIDASI accessToken pengguna ke Pi Platform API
                          RESMI:  POST {PI_API_BASE}/v2/me
                                  Authorization: Bearer <accessToken>
                          2xx → token valid  → { ok: true, user }
                          4xx → token invalid → 401 { ok: false }
   5. POST /api/payments/incomplete → penerima data minimal dari callback SDK.

   KEAMANAN TOKEN:
   - accessToken dikirim via POST body (bukan URL / query string).
   - TIDAK disimpan ke database/file, TIDAK dicetak ke log,
     TIDAK diteruskan ke pihak mana pun selain Pi Platform API.
   ===================================================================== */

require('dotenv').config();
const express = require('express');
const path = require('path');

/* ---------- Konfigurasi (environment variables) ---------- */
const PORT = Number(process.env.PORT || 3000);
const SANDBOX = String(process.env.SANDBOX ?? 'true').trim().toLowerCase() === 'true';
const PI_API_BASE = (process.env.PI_API_BASE || 'https://api.minepi.com').replace(/\/+$/, '');
const PI_API_TIMEOUT_MS = Number(process.env.PI_API_TIMEOUT_MS || 10000);
const RATE_LIMIT_MAX = Number(process.env.RATE_LIMIT_MAX || 10);
const RATE_LIMIT_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS || 60000);
const ALLOWED_ORIGINS = String(process.env.ALLOWED_ORIGINS || '')
  .split(',').map((s) => s.trim()).filter(Boolean);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const app = express();
app.set('trust proxy', 1);      // agar req.ip benar di belakang proxy (Render/Nginx)
app.disable('x-powered-by');

/* ---------- Security headers ---------- */
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' https://sdk.minepi.com https://*.minepi.com",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      `connect-src 'self' https://*.minepi.com ${ALLOWED_ORIGINS.join(' ')}`.trim(),
      "frame-src 'self' https://*.minepi.com",
      "frame-ancestors 'self' https://*.minepi.com",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ')
  );
  next();
});

/* ---------- CORS sederhana (hanya origin yang di-whitelist) ---------- */
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (req.method === 'OPTIONS') {
    if (origin && (ALLOWED_ORIGINS.length === 0 || ALLOWED_ORIGINS.includes(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    return res.status(204).end();
  }
  if (origin) {
    if (ALLOWED_ORIGINS.length === 0 || ALLOWED_ORIGINS.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    } else {
      return res.status(403).json({ ok: false, error: 'origin_not_allowed' });
    }
  }
  next();
});

/* ---------- Body parser (kecil; cukup untuk { accessToken }) ---------- */
app.use(express.json({ limit: '16kb' }));

/* ---------- Rate limit sederhana berbasis memori ---------- */
const hits = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [ip, bucket] of hits) if (bucket.resetAt <= now) hits.delete(ip);
}, RATE_LIMIT_WINDOW_MS).unref();

function rateLimit(req, res, next) {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const bucket = hits.get(key);
  if (!bucket || bucket.resetAt <= now) {
    hits.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return next();
  }
  bucket.count += 1;
  if (bucket.count > RATE_LIMIT_MAX) {
    res.setHeader('Retry-After', Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)));
    return res.status(429).json({ ok: false, error: 'rate_limited' });
  }
  return next();
}

/* ---------- File statis frontend ---------- */
app.use(express.static(PUBLIC_DIR, {
  index: 'index.html',
  maxAge: '1h',
  setHeaders(res, filePath) {
    // validation-key.txt harus selalu segar saat diverifikasi Pi Developer Portal
    if (filePath.endsWith('validation-key.txt')) res.setHeader('Cache-Control', 'no-store');
  },
}));

/* ================= API ================= */

/* Konfigurasi SDK untuk frontend.
   sandbox WAJIB sama dengan status app di Pi Developer Portal,
   jika tidak, token yang diterima akan ditolak oleh /v2/me. */
app.get('/api/config', (req, res) => {
  res.json({ ok: true, appName: 'Radar Investor', sandbox: SANDBOX });
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'radar-investor-pi',
    sandbox: SANDBOX,
    time: new Date().toISOString(),
  });
});

/* Validasi token pengguna ke Pi Platform API (resmi).
   Respons Pi: 2xx → { uid, username }; 4xx → token tidak valid.
   CATATAN KEAMANAN: accessToken TIDAK pernah dicatat/di-log di sini. */
app.post('/api/verify', rateLimit, async (req, res) => {
  const accessToken = req.body ? req.body.accessToken : undefined;
  if (typeof accessToken !== 'string' || accessToken.length < 20 || accessToken.length > 4096) {
    return res.status(400).json({ ok: false, error: 'invalid_request' });
  }
  try {
    const piRes = await fetch(`${PI_API_BASE}/v2/me`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(PI_API_TIMEOUT_MS),
    });
    if (!piRes.ok) {
      return res.status(401).json({ ok: false, error: 'invalid_token' });
    }
    const me = await piRes.json();
    return res.json({
      ok: true,
      user: { uid: me.uid ?? null, username: me.username ?? null },
    });
  } catch (err) {
    return res.status(502).json({ ok: false, error: 'pi_api_unreachable' });
  }
});

/* Callback wajib SDK (onIncompletePaymentFound).
   Aplikasi ini belum memproses pembayaran Pi;
   data dicatat minimal tanpa detail sensitif. */
app.post('/api/payments/incomplete', rateLimit, (req, res) => {
  res.json({ ok: true });
});

/* ---------- 404 & error handler ---------- */
app.use((req, res) => res.status(404).json({ ok: false, error: 'not_found' }));

app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  /* PENTING: JANGAN pernah mencetak req.body — bisa berisi accessToken. */
  console.error(`[radar-investor] ${req.method} ${req.originalUrl} :: ${err.message}`);
  res.status(err.status || 500).json({ ok: false, error: 'server_error' });
});

app.listen(PORT, () => {
  console.log('=================================================');
  console.log('  RADAR INVESTOR — Pi dApp');
  console.log(`  Berjalan di : http://localhost:${PORT}`);
  console.log(`  Mode SDK    : ${SANDBOX ? 'SANDBOX (pengembangan)' : 'MAINNET (produksi)'}`);
  console.log('  Token tidak disimpan & tidak dicatat. OK.');
  console.log('=================================================');
});
