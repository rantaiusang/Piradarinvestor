'use strict';

/* =====================================================================
   RADAR INVESTOR — Pi Network dApp (frontend logic)
   ---------------------------------------------------------------------
   Alur:
   1. Pi SDK diinisialisasi (Pi.init) dengan konfigurasi dari backend.
   2. Pengguna menekan "Login with Pi" → Pi.authenticate (dialog resmi
      Pi Network muncul di Pi Browser).
   3. accessToken dikirim via POST ke backend (/api/verify).
      Token HANYA berada di memori — tidak disimpan, tidak di URL,
      tidak di localStorage, tidak di log.
   4. Backend memvalidasi token ke Pi Platform API resmi (/v2/me).
   5. Valid → redirect otomatis ke website utama Radar Investor.
      Gagal → pesan error + tombol Coba Lagi (TANPA redirect).
   Tidak ada login palsu / simulasi — semuanya memakai Pi SDK resmi.
   ===================================================================== */

const CONFIG = {
  /* URL backend. Kosongkan ('') jika backend & frontend satu domain
     (skema standar). Contoh terpisah: 'https://api.pi.radarinvestor.com' */
  API_URL: '',

  /* Tujuan redirect SETELAH autentikasi berhasil & terverifikasi backend. */
  REDIRECT_URL: 'https://www.radarinvestor.com',

  /* Jeda singkat agar pengguna sempat melihat status sukses. */
  REDIRECT_DELAY_MS: 2500,

  /* Izin (scope) yang diminta — prinsip izin minimal.
     Aplikasi ini hanya autentikasi, jadi 'username' cukup.
     Tambahkan 'payments' HANYA jika fitur pembayaran Pi diaktifkan. */
  SCOPES: ['username'],

  /* Batas waktu request frontend (ms). */
  FETCH_TIMEOUT_MS: 15000,
};

/* ---------- Referensi elemen DOM ---------- */
const $ = (id) => document.getElementById(id);
const ui = {
  sdk:  $('status-sdk'),
  net:  $('status-net'),
  api:  $('status-api'),
  auth: $('status-auth'),
  banner: $('banner-browser'),
  panels: {
    idle:    $('panel-idle'),
    loading: $('panel-loading'),
    success: $('panel-success'),
    error:   $('panel-error'),
  },
  btnLogin: $('btn-login'),
  btnRetry: $('btn-retry'),
  loadingText: $('loading-text'),
  errorMsg: $('error-msg'),
  userName: $('user-name'),
  countdown: $('redirect-countdown'),
  manualLink: $('btn-manual'),
};

/* ---------- State ---------- */
let piReady = false;
let busy = false;
let redirectTimer = null;
let sandboxMode = true; // diperbarui dari /api/config

/* ---------- Util ---------- */
function fetchWithTimeout(url, options = {}, timeoutMs = CONFIG.FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal })
    .finally(() => clearTimeout(timer));
}

function setPill(node, text, kind) {
  node.textContent = text;
  node.className = kind ? 'pill ' + kind : 'pill';
}

function showPanel(name) {
  Object.keys(ui.panels).forEach((key) => {
    ui.panels[key].classList.toggle('hidden', key !== name);
  });
}

function setLoadingText(text) { ui.loadingText.textContent = text; }

function showError(message) {
  ui.errorMsg.textContent = message;
  showPanel('error');
}

function resetToIdle() {
  if (redirectTimer) { clearInterval(redirectTimer); redirectTimer = null; }
  setPill(ui.auth, 'belum login');
  showPanel('idle');
}

/* ---------- Pesan error ramah pengguna (Bahasa Indonesia) ---------- */
function friendlyError(err) {
  const raw = err instanceof Error ? err.message : String(err || '');
  const m = raw.toLowerCase();
  if (m.includes('cancel'))                return 'Proses autentikasi dibatalkan sebelum selesai. Akun Anda tidak berubah — silakan coba lagi.';
  if (m.includes('invalid_request'))       return 'Permintaan autentikasi tidak valid. Muat ulang halaman dan coba lagi.';
  if (m.includes('invalid_token'))         return 'Token autentikasi tidak valid atau sudah kedaluwarsa. Silakan coba lagi.';
  if (m.includes('pi_api_unreachable'))    return 'Server sedang tidak dapat menghubungi Pi Network. Coba beberapa saat lagi.';
  if (m.includes('rate_limited'))          return 'Terlalu banyak percobaan dalam waktu singkat. Tunggu sebentar, lalu coba lagi.';
  if (m.includes('timeout') || m.includes('abort')) return 'Koneksi lambat atau terputus. Periksa jaringan Anda dan coba lagi.';
  if (m.includes('network') || m.includes('fetch')) return 'Koneksi ke server terganggu. Periksa internet Anda dan coba lagi.';
  if (m.includes('empty_access_token'))    return 'Pi Network tidak mengembalikan token autentikasi. Silakan coba lagi.';
  if (m.includes('http_5'))                return 'Terjadi gangguan pada server. Coba lagi beberapa saat.';
  if (raw) return 'Autentikasi gagal: ' + raw;
  return 'Autentikasi gagal karena kesalahan yang tidak diketahui. Silakan coba lagi.';
}

/* ---------- Status koneksi internet ---------- */
function updateConnection() {
  if (navigator.onLine) setPill(ui.net, 'online', 'ok');
  else                  setPill(ui.net, 'offline', 'bad');
  ui.btnLogin.disabled = !(piReady && navigator.onLine);
}

/* ---------- Deteksi Pi Browser (indikatif, bukan pemblokiran) ---------- */
function looksLikePiBrowser() {
  const ua = (navigator.userAgent || '').toLowerCase();
  return ua.includes('pibrowser') || ua.includes('pi browser');
}

/* ---------- Inisialisasi Pi SDK ---------- */
async function initPi() {
  if (typeof window.Pi === 'undefined') {
    setPill(ui.sdk, 'gagal dimuat', 'bad');
    showError('Pi SDK tidak termuat. Pastikan Anda membuka aplikasi ini melalui Pi Browser dengan koneksi internet aktif, lalu muat ulang halaman.');
    return false;
  }
  try {
    const res = await fetchWithTimeout(CONFIG.API_URL + '/api/config', { method: 'GET' });
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data.sandbox === 'boolean') sandboxMode = data.sandbox;
    }
  } catch (_) {
    /* /api/config gagal dijangkau → pakai default sandbox (aman utk development) */
  }
  try {
    window.Pi.init({ version: '2.0', sandbox: sandboxMode });
    piReady = true;
    setPill(ui.sdk, sandboxMode ? 'siap · sandbox' : 'siap', 'ok');
    return true;
  } catch (err) {
    setPill(ui.sdk, 'gagal inisialisasi', 'bad');
    showError(friendlyError(err));
    return false;
  }
}

/* ---------- Cek kesehatan backend ---------- */
async function checkBackend() {
  setPill(ui.api, 'mengecek…', 'busy');
  try {
    const res = await fetchWithTimeout(CONFIG.API_URL + '/api/health', { method: 'GET' });
    if (!res.ok) throw new Error('http_' + res.status);
    setPill(ui.api, 'terhubung', 'ok');
  } catch (_) {
    setPill(ui.api, 'tidak terjangkau', 'bad');
  }
}

/* ---------- Callback wajib SDK: pembayaran belum selesai ----------
   Aplikasi ini TIDAK memproses pembayaran. Handler tetap wajib ada
   sesuai kontrak Pi SDK; data minimal diteruskan ke backend dicatat. */
function onIncompletePaymentFound(payment) {
  const identifier = payment && payment.identifier;
  if (!identifier) return;
  fetchWithTimeout(CONFIG.API_URL + '/api/payments/incomplete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier }),
  }).catch(() => {});
}

/* ---------- Verifikasi token ke backend ---------- */
async function verifyOnBackend(accessToken) {
  try {
    const res = await fetchWithTimeout(CONFIG.API_URL + '/api/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessToken }), // via body POST, BUKAN URL
    });
    let data = null;
    try { data = await res.json(); } catch (_) { /* respons non-JSON */ }
    if (res.ok && data && data.ok === true) {
      return { ok: true, user: data.user || null };
    }
    return { ok: false, error: (data && data.error) || 'http_' + res.status };
  } catch (err) {
    const aborted = err && (err.name === 'AbortError' ||
      String(err.message || '').toLowerCase().includes('abort'));
    return { ok: false, error: aborted ? 'timeout' : 'network' };
  }
}

/* ---------- Alur login utama ---------- */
async function handleLogin() {
  if (busy) return;
  if (!piReady) {
    showError('Pi SDK belum siap. Muat ulang halaman melalui Pi Browser, lalu coba lagi.');
    return;
  }
  if (!navigator.onLine) {
    showError('Perangkat sedang offline. Sambungkan internet, lalu coba lagi.');
    return;
  }

  busy = true;
  setPill(ui.auth, 'memproses…', 'busy');
  showPanel('loading');
  setLoadingText('Menunggu konfirmasi di jendela Pi Network…');

  try {
    /* LANGKAH 1 — Autentikasi resmi Pi Network.
       Dialog izin Pi Network muncul secara native di Pi Browser. */
    const auth = await window.Pi.authenticate(CONFIG.SCOPES, onIncompletePaymentFound);
    const accessToken = auth && auth.accessToken;
    if (!accessToken) throw new Error('empty_access_token');

    /* LANGKAH 2 — Verifikasi token di backend (token tetap di memori). */
    setLoadingText('Memverifikasi autentikasi di server…');
    const result = await verifyOnBackend(accessToken);
    if (!result.ok) throw new Error(result.error || 'verify_failed');

    /* LANGKAH 3 — Sukses: tampilkan status + redirect otomatis.
       Redirect HANYA terjadi setelah backend menyatakan token valid. */
    const username = result.user && result.user.username;
    setPill(ui.auth, username ? 'berhasil · @' + username : 'berhasil', 'ok');
    ui.userName.textContent = username ? ', @' + username : '';
    ui.manualLink.href = CONFIG.REDIRECT_URL;
    showPanel('success');
    startRedirectCountdown();
  } catch (err) {
    /* GAGAL: tidak ada redirect — tampilkan pesan + tombol Coba Lagi. */
    setPill(ui.auth, 'gagal', 'bad');
    showError(friendlyError(err));
  } finally {
    busy = false;
  }
}

function startRedirectCountdown() {
  let remaining = Math.round(CONFIG.REDIRECT_DELAY_MS / 1000);
  const render = () => { ui.countdown.textContent = '(' + remaining + ')'; };
  render();
  redirectTimer = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      clearInterval(redirectTimer);
      redirectTimer = null;
      window.location.replace(CONFIG.REDIRECT_URL); // satu-satunya titik redirect
    } else {
      render();
    }
  }, 1000);
}

/* ---------- Boot ---------- */
async function boot() {
  window.addEventListener('online', updateConnection);
  window.addEventListener('offline', updateConnection);
  updateConnection();

  if (!looksLikePiBrowser()) ui.banner.classList.remove('hidden');

  ui.btnLogin.addEventListener('click', handleLogin);
  ui.btnRetry.addEventListener('click', resetToIdle);

  await initPi();
  checkBackend();
  updateConnection(); // aktifkan tombol bila SDK siap & online
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
