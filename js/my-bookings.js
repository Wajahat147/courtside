// js/my-bookings.js — list user's bookings, allow cancel + payment proof submission

(function () {
  'use strict';
  const C = window.Courtside;
  const {
    client, env, el, render, requireAuth, showToast, setLoading,
    formatPKR, formatDuration, formatDateTime, safeImageUrl,
  } = C;

  let user = null;
  let bookings = [];

  async function init() {
    user = await requireAuth();
    if (!user) return;
    await loadBookings();
  }

  async function loadBookings() {
    const list = document.getElementById('bookingsList');
    if (!list) return;
    render(list, el('p', { class: 'loading' }, 'Loading your bookings...'));

    try {
      const { data, error } = await client
        .from('bookings')
        .select(`
          id, time_range, player_name, player_phone, team_size, notes,
          duration_minutes, price_per_hour, amount, status,
          transaction_id, payment_screenshot_url, payment_method,
          cancelled_at, confirmed_at, created_at,
          court:courts(id, name, image_url, venue:venues(id, name, address, city:cities(name))),
          sport:sports(name, icon)
        `)
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });

      if (error) throw error;
      bookings = data || [];
      drawBookings();
    } catch (err) {
      console.error(err);
      render(list, el('p', { class: 'error' }, 'Could not load bookings.'));
    }
  }

  function drawBookings() {
    const list = document.getElementById('bookingsList');
    if (!list) return;
    if (bookings.length === 0) {
      render(list, el('div', { class: 'empty-state' }, [
        el('p', {}, 'No bookings yet.'),
        el('a', { class: 'btn btn-primary', href: 'venues.html' }, 'Browse venues'),
      ]));
      return;
    }
    render(list, bookings.map(bookingCard));
  }

  function bookingCard(b) {
    const venue = b.court?.venue;
    const range = parseRange(b.time_range);
    const startDate = range ? new Date(range.start) : null;
    const endDate = range ? new Date(range.end) : null;

    const statusClass = `status-${b.status}`;
    const statusLabel = formatStatus(b.status);
    const isPast = endDate && endDate < new Date();
    const canCancel = !isPast && ['pending_payment', 'pending_verification', 'confirmed'].includes(b.status);
    const canPayProof = b.status === 'pending_payment';

    return el('div', { class: 'booking-card' }, [
      el('div', { class: 'booking-card-header' }, [
        el('div', {}, [
          el('h3', {}, b.court?.name || 'Court'),
          el('p', { class: 'venue-line' }, [
            venue?.name || '', ' — ', venue?.city?.name || '',
          ]),
        ]),
        el('span', { class: `status-badge ${statusClass}` }, statusLabel),
      ]),

      el('div', { class: 'booking-card-body' }, [
        startDate ? row('When', formatDateTime(startDate) + ' → ' + formatDateTime(endDate)) : null,
        row('Sport', `${b.sport?.icon || ''} ${b.sport?.name || ''}`.trim()),
        row('Duration', formatDuration(b.duration_minutes)),
        row('Player', `${b.player_name} (${b.player_phone})`),
        b.team_size ? row('Team size', String(b.team_size)) : null,
        b.notes ? row('Notes', b.notes) : null,
        row('Total', formatPKR(b.amount), 'amount'),
      ]),

      // Payment proof section
      canPayProof ? paymentSection(b) : null,
      b.status === 'pending_verification' ? el('div', { class: 'pending-verification-note' },
        '✓ Payment proof submitted. The venue owner will verify it shortly.') : null,

      // Actions
      el('div', { class: 'booking-actions' }, [
        canCancel ? el('button', {
          class: 'btn btn-secondary',
          onclick: () => cancelBooking(b.id),
        }, 'Cancel booking') : null,
      ]),
    ]);
  }

  function row(k, v, extraClass) {
    return el('div', { class: `info-row ${extraClass || ''}` }, [
      el('span', { class: 'info-label' }, k),
      el('span', { class: 'info-value' }, v),
    ]);
  }

  function paymentSection(b) {
    const acctNum = env.PAYMENT_ACCOUNT_NUMBER;
    const acctTitle = env.PAYMENT_ACCOUNT_TITLE;
    const method = env.PAYMENT_METHOD_NAME;

    return el('div', { class: 'payment-section' }, [
      el('h4', {}, 'Payment required'),
      acctNum ? el('div', { class: 'payment-details' }, [
        el('p', {}, [el('strong', {}, 'Amount: '), formatPKR(b.amount)]),
        el('p', {}, [el('strong', {}, 'Method: '), method]),
        el('p', {}, [el('strong', {}, 'Account: '), acctNum]),
        acctTitle ? el('p', {}, [el('strong', {}, 'Title: '), acctTitle]) : null,
        el('p', { class: 'payment-instructions' },
          `Send ${formatPKR(b.amount)} to the account above, then submit your transaction details below.`),
      ]) : el('p', {}, 'Please contact the venue owner to arrange payment.'),

      el('form', { class: 'payment-proof-form', onsubmit: (e) => submitProof(e, b.id) }, [
        el('div', { class: 'form-group' }, [
          el('label', { for: `txn-${b.id}` }, 'Transaction ID *'),
          el('input', { type: 'text', id: `txn-${b.id}`, name: 'txn', required: true,
                        maxlength: '100', placeholder: 'TXN ID from your transfer' }),
        ]),
        el('div', { class: 'form-group' }, [
          el('label', { for: `screenshot-${b.id}` }, 'Screenshot (optional)'),
          el('input', { type: 'file', id: `screenshot-${b.id}`, name: 'screenshot', accept: 'image/*' }),
        ]),
        el('div', { class: 'form-group' }, [
          el('label', { for: `method-${b.id}` }, 'Method'),
          el('select', { id: `method-${b.id}`, name: 'method' }, [
            el('option', { value: 'jazzcash' }, 'JazzCash'),
            el('option', { value: 'easypaisa' }, 'EasyPaisa'),
            el('option', { value: 'nayapay' }, 'NayaPay'),
            el('option', { value: 'sadapay' }, 'SadaPay'),
            el('option', { value: 'bank_transfer' }, 'Bank Transfer'),
          ]),
        ]),
        el('button', { type: 'submit', class: 'btn btn-primary' }, 'Submit payment proof'),
      ]),
    ]);
  }

  async function submitProof(e, bookingId) {
    e.preventDefault();
    const submitBtn = e.target.querySelector('button[type="submit"]');
    const reset = setLoading(submitBtn, 'Submitting...');

    const txn = e.target.querySelector(`#txn-${bookingId}`).value.trim();
    const file = e.target.querySelector(`#screenshot-${bookingId}`).files[0];
    const method = e.target.querySelector(`#method-${bookingId}`).value;

    if (!txn || txn.length < 3) {
      reset(); return showToast('Enter a valid transaction ID', 'error');
    }

    let screenshotUrl = null;
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        reset(); return showToast('Image must be under 5MB', 'error');
      }
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
      const path = `${user.id}/${bookingId}-${Date.now()}.${ext}`;
      const { error: uploadErr } = await client.storage
        .from('payment-proofs')
        .upload(path, file, { upsert: false });
      if (uploadErr) {
        console.error(uploadErr);
        reset(); return showToast('Could not upload screenshot', 'error');
      }
      // Get a signed URL for the owner/admin to view
      const { data: urlData } = await client.storage
        .from('payment-proofs')
        .createSignedUrl(path, 60 * 60 * 24 * 30);  // 30 days
      screenshotUrl = urlData?.signedUrl || null;
    }

    const { error } = await client.from('bookings').update({
      transaction_id: txn,
      payment_screenshot_url: screenshotUrl,
      payment_method: method,
      status: 'pending_verification',
    }).eq('id', bookingId);

    if (error) {
      console.error(error);
      reset(); return showToast('Could not submit. Try again.', 'error');
    }

    showToast('Payment proof submitted! Awaiting verification.', 'success');
    await loadBookings();
  }

  async function cancelBooking(id) {
    if (!confirm('Cancel this booking? This cannot be undone.')) return;
    const { error } = await client.from('bookings').update({
      status: 'cancelled',
      cancelled_at: new Date().toISOString(),
    }).eq('id', id);
    if (error) {
      console.error(error);
      return showToast('Could not cancel. Try again.', 'error');
    }
    showToast('Booking cancelled', 'success');
    await loadBookings();
  }

  function parseRange(rangeStr) {
    if (!rangeStr) return null;
    const inner = String(rangeStr).slice(1, -1);
    const [start, end] = inner.split(',').map(s => s.trim().replace(/^"|"$/g, ''));
    return { start, end };
  }

  function formatStatus(s) {
    const map = {
      pending_payment: 'Awaiting payment',
      pending_verification: 'Verifying payment',
      confirmed: 'Confirmed',
      cancelled: 'Cancelled',
      rejected: 'Rejected',
      completed: 'Completed',
      no_show: 'No-show',
    };
    return map[s] || s;
  }

  init();
})();
