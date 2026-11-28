
'use strict';

/* =====================================================================
   RADAR INVESTOR — PI NETWORK dAPP
   Frontend Authentication
   ===================================================================== */

const CONFIG = {
  API_URL: '',
  REDIRECT_URL: 'https://www.radarinvestor.com',
  REDIRECT_DELAY_MS: 2500,
  SCOPES: ['username'],
  FETCH_TIMEOUT_MS: 15000
};

/* =========================================================
   DOM ELEMENTS
========================================================= */

const $ = (id) => document.getElementById(id);

const ui = {
  sdk: $('status-sdk'),
  net: $('status-net'),
  api: $('status-api'),
  auth: $('status-auth'),

  banner: $('banner-browser'),

  panels: {
    idle: $('panel-idle'),
    loading: $('panel-loading'),
    success: $('panel-success'),
    error: $('panel-error')
  },

  btnLogin: $('btn-login'),
  btnRetry: $('btn-retry'),

  loadingText: $('loading-text'),
  errorMsg: $('error-msg'),
  userName: $('user-name'),
  countdown: $('redirect-countdown'),
  manualLink: $('btn-manual')
};

/* =========================================================
   STATE
========================================================= */

let piReady = false;
let busy = false;
let redirectTimer = null;
let sandboxMode = true;

/* =========================================================
   API URL
========================================================= */

function apiUrl(path) {
  return CONFIG.API_URL.replace(/\/+$/, '') + path;
}

/* =========================================================
   FETCH WITH TIMEOUT
========================================================= */

async function fetchWithTimeout(
  url,
  options = {},
  timeoutMs = CONFIG.FETCH_TIMEOUT_MS
) {
  const controller = new AbortController();

  const timer = setTimeout(
    () => controller.abort(),
    timeoutMs
  );

  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}

/* =========================================================
   UI HELPERS
========================================================= */

function setPill(node, text, kind = '') {
  if (!node) return;

  node.textContent = text;
  node.className = kind ? 'pill ' + kind : 'pill';
}

function showPanel(name) {
  Object.entries(ui.panels).forEach(([key, node]) => {
    if (node) {
      node.classList.toggle('hidden', key !== name);
    }
  });
}

function setLoadingText(text) {
  if (ui.loadingText) {
    ui.loadingText.textContent = text;
  }
}

function showError(message) {
  if (ui.errorMsg) {
    ui.errorMsg.textContent = message;
  }

  showPanel('error');
}

function clearRedirect() {
  if (redirectTimer) {
    clearInterval(redirectTimer);
    redirectTimer = null;
  }
}

function resetToIdle() {
  clearRedirect();

  setPill(ui.auth, 'belum login');
  showPanel('idle');

  if (ui.btnLogin) {
    ui.btnLogin.disabled = !(piReady && navigator.onLine);
  }
}

/* =========================================================
   ERROR HANDLER
========================================================= */

function friendlyError(err) {
  const raw = err instanceof Error
    ? err.message
    : String(err || '');

  const message = raw.toLowerCase();

  if (message.includes('cancel')) {
    return 'Autentikasi dibatalkan. Silakan coba lagi.';
  }

  if (message.includes('invalid_request')) {
    return 'Permintaan autentikasi tidak valid. Muat ulang aplikasi.';
  }

  if (message.includes('invalid_token')) {
    return 'Token Pi tidak valid atau sudah kedaluwarsa. Silakan login kembali.';
  }

  if (message.includes('pi_api_timeout')) {
    return 'Pi Network membutuhkan waktu terlalu lama untuk merespons.';
  }

  if (message.includes('pi_api_unreachable')) {
    return 'Server tidak dapat terhubung ke Pi Network.';
  }

  if (message.includes('pi_api_error')) {
    return 'Pi Network mengalami gangguan saat memverifikasi akun.';
  }

  if (message.includes('rate_limited')) {
    return 'Terlalu banyak percobaan. Tunggu sebentar sebelum mencoba lagi.';
  }

  if (message.includes('timeout') || message.includes('abort')) {
    return 'Koneksi terlalu lambat atau terputus. Periksa internet Anda.';
  }

  if (message.includes('network') || message.includes('fetch')) {
    return 'Tidak dapat terhubung ke server. Periksa koneksi internet.';
  }

  if (message.includes('empty_access_token')) {
    return 'Pi Network tidak memberikan token autentikasi.';
  }

  if (message.includes('http_5')) {
    return 'Server sedang mengalami gangguan. Coba kembali beberapa saat lagi.';
  }

  if (raw) {
    return 'Autentikasi gagal: ' + raw;
  }

  return 'Terjadi kesalahan yang tidak diketahui. Silakan coba lagi.';
}

/* =========================================================
   INTERNET CONNECTION
========================================================= */

function updateConnection() {
  const online = navigator.onLine;

  setPill(
    ui.net,
    online ? 'online' : 'offline',
    online ? 'ok' : 'bad'
  );

  if (ui.btnLogin) {
    ui.btnLogin.disabled = !(piReady && online && !busy);
  }
}

/* =========================================================
   PI BROWSER DETECTION
========================================================= */

function looksLikePiBrowser() {
  const ua = (navigator.userAgent || '').toLowerCase();

  return (
    ua.includes('pibrowser') ||
    ua.includes('pi browser')
  );
}

/* =========================================================
   INITIALIZE PI SDK
========================================================= */

async function initPi() {
  if (typeof window.Pi === 'undefined') {
    setPill(ui.sdk, 'gagal dimuat', 'bad');

    showError(
      'Pi SDK tidak ditemukan. Buka aplikasi melalui Pi Browser dan muat ulang halaman.'
    );

    return false;
  }

  try {
    const response = await fetchWithTimeout(
      apiUrl('/api/config'),
      { method: 'GET' }
    );

    if (!response.ok) {
      throw new Error('config_http_' + response.status);
    }

    const data = await response.json();

    if (typeof data.sandbox !== 'boolean') {
      throw new Error('invalid_config');
    }

    sandboxMode = data.sandbox;

  } catch (error) {
    setPill(ui.api, 'konfigurasi gagal', 'bad');

    showError(
      'Konfigurasi backend tidak dapat dimuat. Periksa server Radar Investor.'
    );

    return false;
  }

  try {
    window.Pi.init({
      version: '2.0',
      sandbox: sandboxMode
    });

    piReady = true;

    setPill(
      ui.sdk,
      sandboxMode ? 'siap · sandbox' : 'siap · production',
      'ok'
    );

    return true;

  } catch (error) {
    piReady = false;

    setPill(ui.sdk, 'gagal inisialisasi', 'bad');

    showError(friendlyError(error));

    return false;
  }
}

/* =========================================================
   BACKEND HEALTH CHECK
========================================================= */

async function checkBackend() {
  setPill(ui.api, 'mengecek…', 'busy');

  try {
    const response = await fetchWithTimeout(
      apiUrl('/api/health'),
      { method: 'GET' }
    );

    if (!response.ok) {
      throw new Error('http_' + response.status);
    }

    const data = await response.json();

    if (!data.ok) {
      throw new Error('backend_unavailable');
    }

    setPill(ui.api, 'terhubung', 'ok');

    return true;

  } catch (error) {
    setPill(ui.api, 'tidak terjangkau', 'bad');

    return false;
  }
}

/* =========================================================
   INCOMPLETE PAYMENT CALLBACK
========================================================= */

/*
  Callback resmi dari Pi.authenticate.

  Catatan:
  - Aplikasi saat ini hanya meminta scope username.
  - Callback ini hanya meneruskan ID pembayaran tertunda.
  - Backend saat ini hanya menerima pemberitahuan.
  - Belum melakukan approve atau complete pembayaran.
*/

async function onIncompletePaymentFound(payment) {
  try {
    if (
      !payment ||
      typeof payment.identifier !== 'string' ||
      !payment.identifier
    ) {
      console.warn('Incomplete payment: identifier tidak ditemukan');
      return;
    }

    const response = await fetchWithTimeout(
      apiUrl('/api/payments/incomplete'),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          paymentId: payment.identifier
        })
      }
    );

    if (!response.ok) {
      console.warn(
        'Incomplete payment callback ditolak:',
        response.status
      );

      return;
    }

    console.info('Incomplete payment notification diterima backend');

  } catch (error) {
    console.warn('Incomplete payment callback gagal dikirim');
  }
}

/* =========================================================
   VERIFY ACCESS TOKEN
========================================================= */

async function verifyOnBackend(accessToken) {
  try {
    const response = await fetchWithTimeout(
      apiUrl('/api/verify'),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          accessToken: accessToken
        })
      }
    );

    let data = null;

    try {
      data = await response.json();
    } catch (_) {
      return {
        ok: false,
        error: 'invalid_server_response'
      };
    }

    if (response.ok && data && data.ok === true) {
      return {
        ok: true,
        user: data.user || null
      };
    }

    return {
      ok: false,
      error: data?.error || 'http_' + response.status
    };

  } catch (error) {
    const timeout =
      error.name === 'AbortError';

    return {
      ok: false,
      error: timeout ? 'timeout' : 'network'
    };
  }
}

/* =========================================================
   LOGIN PROCESS
========================================================= */

async function handleLogin() {
  if (busy) return;

  if (!piReady) {
    showError(
      'Pi SDK belum siap. Muat ulang aplikasi melalui Pi Browser.'
    );

    return;
  }

  if (!navigator.onLine) {
    showError(
      'Perangkat sedang offline. Sambungkan internet terlebih dahulu.'
    );

    return;
  }

  busy = true;

  if (ui.btnLogin) {
    ui.btnLogin.disabled = true;
  }

  setPill(ui.auth, 'memproses…', 'busy');

  showPanel('loading');

  setLoadingText(
    'Menunggu konfirmasi autentikasi Pi Network…'
  );

  try {
    /* STEP 1: Pi Authentication */

    const auth = await window.Pi.authenticate(
      CONFIG.SCOPES,
      onIncompletePaymentFound
    );

    const accessToken = auth?.accessToken;

    if (
      typeof accessToken !== 'string' ||
      !accessToken
    ) {
      throw new Error('empty_access_token');
    }

    /* STEP 2: Backend Verification */

    setLoadingText(
      'Memverifikasi identitas melalui Pi Network…'
    );

    const result = await verifyOnBackend(accessToken);

    if (!result.ok) {
      throw new Error(result.error);
    }

    /* STEP 3: Authentication Success */

    const username = result.user?.username || '';

    setPill(
      ui.auth,
      'berhasil',
      'ok'
    );

    if (ui.userName) {
      ui.userName.textContent = username
        ? ', @' + username
        : '';
    }

    if (ui.manualLink) {
      ui.manualLink.href = CONFIG.REDIRECT_URL;
    }

    showPanel('success');

    startRedirectCountdown();

  } catch (error) {
    setPill(ui.auth, 'gagal', 'bad');

    showError(friendlyError(error));

  } finally {
    busy = false;

    if (ui.btnLogin) {
      ui.btnLogin.disabled = !(piReady && navigator.onLine);
    }
  }
}

/* =========================================================
   SUCCESS REDIRECT
========================================================= */

function startRedirectCountdown() {
  clearRedirect();

  let remaining = Math.ceil(
    CONFIG.REDIRECT_DELAY_MS / 1000
  );

  function render() {
    if (ui.countdown) {
      ui.countdown.textContent = '(' + remaining + ')';
    }
  }

  render();

  redirectTimer = setInterval(() => {
    remaining--;

    if (remaining <= 0) {
      clearRedirect();

      window.location.replace(
        CONFIG.REDIRECT_URL
      );

      return;
    }

    render();

  }, 1000);
}

/* =========================================================
   APPLICATION BOOT
========================================================= */

async function boot() {
  window.addEventListener(
    'online',
    updateConnection
  );

  window.addEventListener(
    'offline',
    updateConnection
  );

  updateConnection();

  if (
    ui.banner &&
    !looksLikePiBrowser()
  ) {
    ui.banner.classList.remove('hidden');
  }

  if (ui.btnLogin) {
    ui.btnLogin.addEventListener(
      'click',
      handleLogin
    );
  }

  if (ui.btnRetry) {
    ui.btnRetry.addEventListener(
      'click',
      resetToIdle
    );
  }

  await initPi();

  await checkBackend();

  updateConnection();
}

/* =========================================================
   START
========================================================= */

if (document.readyState === 'loading') {
  document.addEventListener(
    'DOMContentLoaded',
    boot
  );
} else {
  boot();
}
