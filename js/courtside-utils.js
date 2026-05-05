// js/courtside-utils.js
// Core utilities for the Courtside platform.
// Load order on every page: supabase-js CDN → courtside-env.js → courtside-utils.js → page script.

(function () {
  'use strict';

  const DEFAULT_ENV = {
    SUPABASE_URL: '',
    SUPABASE_ANON_KEY: '',
    APP_NAME: 'Courtside',
    PAYMENT_ACCOUNT_NUMBER: '',
    PAYMENT_ACCOUNT_TITLE: '',
    PAYMENT_METHOD_NAME: 'NayaPay/SadaPay',
  };
  const ENV = Object.assign({}, DEFAULT_ENV, window.COURTSIDE_ENV || {});

  if (!window.supabase || typeof window.supabase.createClient !== 'function') {
    console.error('[Courtside] Supabase CDN not loaded');
    return;
  }

  const client = window.supabase.createClient(ENV.SUPABASE_URL, ENV.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  window.supabaseClient = client;

  // =========================================================================
  // SAFE DOM BUILDER
  // =========================================================================
  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const key in attrs) {
        const val = attrs[key];
        if (val == null || val === false) continue;
        if (key === 'class') node.className = val;
        else if (key === 'style' && typeof val === 'object') Object.assign(node.style, val);
        else if (key.startsWith('on') && typeof val === 'function') {
          node.addEventListener(key.slice(2).toLowerCase(), val);
        } else if (key === 'dataset' && typeof val === 'object') {
          Object.assign(node.dataset, val);
        } else if (val === true) {
          node.setAttribute(key, '');
        } else {
          node.setAttribute(key, val);
        }
      }
    }
    appendChildren(node, children);
    return node;
  }
  function appendChildren(parent, children) {
    if (children == null) return;
    if (Array.isArray(children)) children.forEach(c => appendChildren(parent, c));
    else if (children instanceof Node) parent.appendChild(children);
    else parent.appendChild(document.createTextNode(String(children)));
  }
  function clearNode(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function render(container, children) { clearNode(container); appendChildren(container, children); }

  // =========================================================================
  // SAFETY HELPERS
  // =========================================================================
  function safeImageUrl(url, fallback) {
    fallback = fallback || 'https://placehold.co/600x400/f39c12/white?text=No+Image';
    if (!url || typeof url !== 'string') return fallback;
    const t = url.trim();
    return /^https?:\/\//i.test(t) ? t : fallback;
  }
  function safeHref(url) {
    if (!url || typeof url !== 'string') return '#';
    const t = url.trim();
    return /^(https?:|mailto:|tel:)/i.test(t) ? t : '#';
  }

  // =========================================================================
  // VALIDATORS
  // =========================================================================
  function isValidEmail(e) {
    return typeof e === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length <= 254;
  }
  function isValidPhone(p) {
    if (typeof p !== 'string') return false;
    return /^(\+?\d{7,15})$/.test(p.replace(/[\s\-()]/g, ''));
  }
  function isFutureOrToday(dateStr) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
    const d = new Date(dateStr);
    const today = new Date(); today.setHours(0,0,0,0);
    return !isNaN(d.getTime()) && d >= today;
  }

  // =========================================================================
  // EDGE FUNCTION CALLER
  // =========================================================================
  async function callFunction(name, payload) {
    const { data, error } = await client.functions.invoke(name, { body: payload });
    if (error) {
      let msg = error.message || 'Request failed';
      if (error.context && typeof error.context.text === 'function') {
        try {
          const t = await error.context.text();
          const p = JSON.parse(t);
          if (p && p.message) msg = p.message;
        } catch (_) { /* */ }
      }
      return { success: false, message: msg };
    }
    return data;
  }

  // =========================================================================
  // UI HELPERS
  // =========================================================================
  function showToast(message, type) {
    type = type || 'info';
    const bg = { success:'#27ae60', error:'#e74c3c', info:'#3498db', warning:'#f39c12' }[type] || '#333';
    const toast = el('div', {
      role: 'status', 'aria-live': 'polite',
      style: {
        position: 'fixed', top: '20px', right: '20px', background: bg, color: 'white',
        padding: '12px 20px', borderRadius: '8px', boxShadow: '0 4px 12px rgba(0,0,0,0.2)',
        zIndex: '10000', maxWidth: '360px', fontFamily: 'system-ui, sans-serif', fontSize: '14px',
      },
    }, message);
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 4000);
  }
  function setLoading(btn, loadingText) {
    if (!btn) return () => {};
    const orig = btn.textContent;
    const origDis = btn.disabled;
    btn.disabled = true;
    if (loadingText) btn.textContent = loadingText;
    return () => { btn.disabled = origDis; btn.textContent = orig; };
  }

  // =========================================================================
  // AUTH HELPERS
  // =========================================================================
  async function getCurrentUser() {
    const { data: { user } } = await client.auth.getUser();
    return user;
  }
  async function getUserRoles() {
    // Returns { user, isAdmin, isOwner, hasOwnerProfile }
    const user = await getCurrentUser();
    if (!user) return { user: null, isAdmin: false, isOwner: false, hasOwnerProfile: false };

    const [adminQ, profileQ] = await Promise.all([
      client.from('admin_users').select('user_id').eq('user_id', user.id).maybeSingle(),
      client.from('owner_profiles').select('user_id, is_verified').eq('user_id', user.id).maybeSingle(),
    ]);
    return {
      user,
      isAdmin: !!adminQ.data,
      hasOwnerProfile: !!profileQ.data,
      isOwner: !!profileQ.data,
      isVerifiedOwner: !!profileQ.data?.is_verified,
    };
  }
  async function requireAuth(redirectTo) {
    const user = await getCurrentUser();
    if (!user) {
      const ret = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.href = `auth.html?return=${ret}`;
      return null;
    }
    return user;
  }

  // =========================================================================
  // REFERENCE DATA (cities, sports) - cached in memory
  // =========================================================================
  let _citiesCache = null;
  let _sportsCache = null;
  async function getCities() {
    if (_citiesCache) return _citiesCache;
    const { data } = await client.from('cities')
      .select('id, name, province')
      .order('display_order')
      .order('name');
    _citiesCache = data || [];
    return _citiesCache;
  }
  async function getSports() {
    if (_sportsCache) return _sportsCache;
    const { data } = await client.from('sports')
      .select('id, slug, name, icon')
      .order('display_order')
      .order('name');
    _sportsCache = data || [];
    return _sportsCache;
  }

  // =========================================================================
  // DATE/TIME FORMATTING (Karachi-aware)
  // =========================================================================
  const TZ = 'Asia/Karachi';
  function formatTime12h(date) {
    return new Intl.DateTimeFormat('en-PK', {
      timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: true,
    }).format(date);
  }
  function formatDate(date) {
    return new Intl.DateTimeFormat('en-PK', {
      timeZone: TZ, weekday: 'short', year: 'numeric', month: 'short', day: 'numeric',
    }).format(date);
  }
  function formatDateTime(date) {
    return `${formatDate(date)} · ${formatTime12h(date)}`;
  }
  function formatPKR(amount) {
    return 'PKR ' + Number(amount).toLocaleString('en-PK', { maximumFractionDigits: 2 });
  }
  function formatDuration(minutes) {
    const h = Math.floor(minutes / 60), m = minutes % 60;
    if (h && m) return `${h}h ${m}m`;
    if (h) return `${h}h`;
    return `${m}m`;
  }
  // Parse "HH:MM" or "HH:MM:SS" -> minutes from midnight
  function parseTimeStr(t) {
    const [h, m] = String(t).split(':').map(Number);
    return h * 60 + m;
  }
  // Build an ISO timestamp for "date YYYY-MM-DD" + "HH:MM" in Karachi
  function buildKarachiTimestamp(dateStr, timeStr) {
    // Karachi is UTC+5 year-round (no DST)
    return new Date(`${dateStr}T${timeStr}:00+05:00`).toISOString();
  }

  window.Courtside = {
    env: ENV, client,
    el, render, clearNode, appendChildren,
    safeImageUrl, safeHref,
    isValidEmail, isValidPhone, isFutureOrToday,
    callFunction, showToast, setLoading,
    getCurrentUser, getUserRoles, requireAuth,
    getCities, getSports,
    formatTime12h, formatDate, formatDateTime, formatPKR, formatDuration,
    parseTimeStr, buildKarachiTimestamp,
    TZ,
  };
  console.log('[Courtside] Utilities ready');
})();
