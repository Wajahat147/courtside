// js/auth.js — login + signup with Supabase Auth

(function () {
  'use strict';
  const C = window.Courtside;
  const { client, el, render, showToast, setLoading, isValidEmail } = C;

  const params = new URLSearchParams(window.location.search);
  const returnUrl = params.get('return') || 'index.html';
  const initialMode = params.get('mode') || 'login';  // 'login' | 'signup' | 'owner-signup'

  let mode = initialMode;

  async function init() {
    // If already logged in, bounce to return URL
    const { data: { user } } = await client.auth.getUser();
    if (user) {
      window.location.href = returnUrl;
      return;
    }
    drawForm();
  }

  function drawForm() {
    const container = document.getElementById('authForm');
    if (!container) return;

    const isSignup = mode === 'signup' || mode === 'owner-signup';
    const isOwnerSignup = mode === 'owner-signup';

    render(container, [
      el('div', { class: 'auth-tabs' }, [
        tabBtn('login', 'Sign in'),
        tabBtn('signup', 'Sign up'),
        tabBtn('owner-signup', 'List your venue'),
      ]),
      el('form', { id: 'authFormEl', novalidate: true }, [
        isOwnerSignup ? el('p', { class: 'auth-hint' },
          'Sign up as a venue owner to list your courts on Courtside.') : null,

        isSignup ? el('div', { class: 'form-group' }, [
          el('label', { for: 'fullName' }, 'Full name *'),
          el('input', { type: 'text', id: 'fullName', maxlength: '100', required: true, autocomplete: 'name' }),
        ]) : null,

        el('div', { class: 'form-group' }, [
          el('label', { for: 'authEmail' }, 'Email *'),
          el('input', { type: 'email', id: 'authEmail', maxlength: '254', required: true, autocomplete: 'email' }),
        ]),

        el('div', { class: 'form-group' }, [
          el('label', { for: 'authPassword' }, 'Password *'),
          el('input', {
            type: 'password', id: 'authPassword', minlength: '8', required: true,
            autocomplete: isSignup ? 'new-password' : 'current-password',
          }),
          isSignup ? el('small', { class: 'help' }, 'At least 8 characters') : null,
        ]),

        isOwnerSignup ? el('div', { class: 'form-group' }, [
          el('label', { for: 'ownerPhone' }, 'Phone *'),
          el('input', { type: 'tel', id: 'ownerPhone', maxlength: '20', required: true,
                        placeholder: '03XX-XXXXXXX', autocomplete: 'tel' }),
        ]) : null,

        isOwnerSignup ? el('div', { class: 'form-group' }, [
          el('label', { for: 'businessName' }, 'Business name (optional)'),
          el('input', { type: 'text', id: 'businessName', maxlength: '150' }),
        ]) : null,

        el('button', { type: 'submit', class: 'btn btn-primary btn-block' },
          isSignup ? 'Create account' : 'Sign in'),

        !isSignup ? el('p', { class: 'auth-link' }, [
          el('a', { href: '#', onclick: (e) => { e.preventDefault(); switchMode('signup'); } },
            "Don't have an account? Sign up"),
        ]) : null,
      ]),
    ]);

    document.getElementById('authFormEl').addEventListener('submit', handleSubmit);
  }

  function tabBtn(target, label) {
    return el('button', {
      type: 'button',
      class: `auth-tab${mode === target ? ' active' : ''}`,
      onclick: () => switchMode(target),
    }, label);
  }
  function switchMode(newMode) {
    mode = newMode;
    drawForm();
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const submitBtn = e.target.querySelector('button[type="submit"]');
    const reset = setLoading(submitBtn, 'Please wait...');

    const email = document.getElementById('authEmail').value.trim().toLowerCase();
    const password = document.getElementById('authPassword').value;

    if (!isValidEmail(email)) { reset(); return showToast('Invalid email', 'error'); }
    if (password.length < 8) { reset(); return showToast('Password too short', 'error'); }

    if (mode === 'login') {
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (error) { reset(); return showToast(error.message || 'Sign in failed', 'error'); }
      window.location.href = returnUrl;
      return;
    }

    // Signup paths
    const fullName = document.getElementById('fullName').value.trim();
    if (!fullName) { reset(); return showToast('Enter your full name', 'error'); }

    const { data, error } = await client.auth.signUp({
      email, password,
      options: {
        data: { full_name: fullName },
        emailRedirectTo: window.location.origin + '/auth.html?confirmed=1',
      },
    });
    if (error) { reset(); return showToast(error.message || 'Sign up failed', 'error'); }

    // Owner: create their owner_profile (after sign-in, since auth might require email confirm)
    if (mode === 'owner-signup' && data.user) {
      const phone = document.getElementById('ownerPhone').value.trim();
      const businessName = document.getElementById('businessName').value.trim();

      // If email confirmation is required, the session won't be active yet.
      // We'll create the profile in a callback when they confirm.
      // For now, store it in localStorage to apply after first sign-in.
      if (!data.session) {
        localStorage.setItem('pending_owner_profile', JSON.stringify({
          full_name: fullName, phone, business_name: businessName || null,
        }));
        showToast('Check your email to confirm your account, then sign in.', 'success');
        switchMode('login');
        return;
      }

      // Session is active immediately (email confirmation disabled in Supabase settings)
      const { error: profileErr } = await client.from('owner_profiles').insert({
        user_id: data.user.id,
        full_name: fullName,
        phone,
        business_name: businessName || null,
      });
      if (profileErr) {
        console.error(profileErr);
        showToast('Account created but profile setup failed. Please complete it from your dashboard.', 'warning');
      }
      window.location.href = 'owner-dashboard.html';
      return;
    }

    if (!data.session) {
      showToast('Check your email to confirm your account.', 'success');
      switchMode('login');
    } else {
      window.location.href = returnUrl;
    }
  }

  // After email confirmation, apply pending owner profile if any
  client.auth.onAuthStateChange(async (event, session) => {
    if (event === 'SIGNED_IN' && session) {
      const pending = localStorage.getItem('pending_owner_profile');
      if (pending) {
        try {
          const data = JSON.parse(pending);
          await client.from('owner_profiles').insert({
            user_id: session.user.id,
            ...data,
          });
        } catch (e) {
          console.error('Could not create owner profile:', e);
        } finally {
          localStorage.removeItem('pending_owner_profile');
        }
      }
    }
  });

  init();
})();
