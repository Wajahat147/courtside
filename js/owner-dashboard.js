// js/owner-dashboard.js — owner sees their venues and incoming bookings

(function () {
  'use strict';
  const C = window.Courtside;
  const {
    client, el, render, requireAuth, getUserRoles,
    showToast, formatPKR, formatDuration, formatDateTime,
  } = C;

  let user = null;
  let isVerifiedOwner = false;
  let venues = [];
  let activeTab = 'venues';

  async function init() {
    user = await requireAuth();
    if (!user) return;

    const roles = await getUserRoles();
    if (!roles.hasOwnerProfile) {
      // Redirect to complete owner profile
      const main = document.getElementById('ownerDashboard');
      render(main, [
        el('h1', {}, 'Become a venue owner'),
        el('p', {}, 'You need an owner profile to list venues. Please sign up as an owner.'),
        el('a', { class: 'btn btn-primary', href: 'auth.html?mode=owner-signup' }, 'Owner sign up'),
      ]);
      return;
    }

    isVerifiedOwner = roles.isVerifiedOwner;
    drawHeader();
    drawTabs();
    await drawTab();
  }

  function drawHeader() {
    const header = document.getElementById('dashboardHeader');
    if (!header) return;
    render(header, [
      el('h1', {}, 'Owner Dashboard'),
      el('p', { class: 'header-subtitle' }, [
        user.email,
        isVerifiedOwner
          ? el('span', { class: 'verified-badge' }, ' ✓ Verified owner')
          : el('span', { class: 'pending-badge' }, ' Pending verification'),
      ]),
      el('div', { class: 'header-actions' }, [
        el('a', { class: 'btn btn-primary', href: 'owner-create-venue.html' }, '+ Add new venue'),
      ]),
    ]);
  }

  function drawTabs() {
    const tabsEl = document.getElementById('dashboardTabs');
    if (!tabsEl) return;
    render(tabsEl, [
      tab('venues', 'My venues'),
      tab('bookings', 'Bookings'),
    ]);
  }
  function tab(target, label) {
    return el('button', {
      type: 'button',
      class: `dash-tab${activeTab === target ? ' active' : ''}`,
      onclick: () => { activeTab = target; drawTabs(); drawTab(); },
    }, label);
  }

  async function drawTab() {
    const content = document.getElementById('dashboardContent');
    if (!content) return;
    if (activeTab === 'venues') return loadVenues(content);
    if (activeTab === 'bookings') return loadBookings(content);
  }

  async function loadVenues(content) {
    render(content, el('p', { class: 'loading' }, 'Loading venues...'));

    const { data, error } = await client
      .from('venues')
      .select(`
        id, name, slug, status, rating, review_count, booking_count,
        cover_image_url, address, area, rejection_reason,
        city:cities(name),
        courts(id, name, is_active)
      `)
      .eq('owner_id', user.id)
      .order('created_at', { ascending: false });

    if (error) {
      console.error(error);
      render(content, el('p', { class: 'error' }, 'Could not load venues.'));
      return;
    }
    venues = data || [];

    if (venues.length === 0) {
      render(content, el('div', { class: 'empty-state' }, [
        el('p', {}, "You haven't listed any venues yet."),
        el('a', { class: 'btn btn-primary', href: 'owner-create-venue.html' }, 'Add your first venue'),
      ]));
      return;
    }

    render(content, el('div', { class: 'venue-mgmt-list' },
      venues.map(venueRow)));
  }

  function venueRow(v) {
    const courtCount = (v.courts || []).filter(c => c.is_active).length;
    return el('div', { class: 'venue-mgmt-row' }, [
      el('div', { class: 'venue-mgmt-info' }, [
        el('h3', {}, v.name),
        el('p', {}, `${v.area ? v.area + ', ' : ''}${v.city?.name || ''} · ${courtCount} active court${courtCount === 1 ? '' : 's'}`),
        el('div', { class: 'venue-mgmt-meta' }, [
          el('span', { class: `status-badge status-${v.status}` }, formatVenueStatus(v.status)),
          v.rating > 0 ? el('span', {}, `⭐ ${v.rating} (${v.review_count})`) : null,
          el('span', {}, `${v.booking_count} booking${v.booking_count === 1 ? '' : 's'}`),
        ]),
        v.status === 'rejected' && v.rejection_reason
          ? el('p', { class: 'rejection-reason' }, ['Reason: ', v.rejection_reason])
          : null,
      ]),
      el('div', { class: 'venue-mgmt-actions' }, [
        v.status === 'verified'
          ? el('a', { class: 'btn btn-outline', href: `venue.html?id=${v.id}` }, 'View public page')
          : null,
        // Edit / delete could go here. For brevity I omit edit-venue and let owner re-create.
        v.status === 'pending'
          ? el('button', { class: 'btn btn-danger-outline', onclick: () => deleteVenue(v.id) }, 'Withdraw')
          : null,
      ]),
    ]);
  }

  async function deleteVenue(id) {
    if (!confirm('Withdraw this venue listing? It will be permanently removed.')) return;
    const { error } = await client.from('venues').delete().eq('id', id);
    if (error) {
      console.error(error);
      return showToast('Could not delete. The venue may have existing bookings.', 'error');
    }
    showToast('Venue withdrawn', 'success');
    drawTab();
  }

  async function loadBookings(content) {
    render(content, el('p', { class: 'loading' }, 'Loading bookings...'));

    // Bookings for any court at any of this owner's venues
    const { data, error } = await client
      .from('bookings')
      .select(`
        id, time_range, player_name, player_phone, team_size, notes,
        duration_minutes, price_per_hour, amount, status,
        transaction_id, payment_screenshot_url, payment_method,
        cancelled_at, confirmed_at, created_at,
        court:courts!inner(id, name, venue:venues!inner(id, name, owner_id)),
        sport:sports(name, icon)
      `)
      .eq('court.venue.owner_id', user.id)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      console.error(error);
      render(content, el('p', { class: 'error' }, 'Could not load bookings.'));
      return;
    }
    if (!data || data.length === 0) {
      render(content, el('p', {}, 'No bookings yet.'));
      return;
    }
    render(content, el('div', { class: 'booking-mgmt-list' },
      data.map(ownerBookingRow)));
  }

  function ownerBookingRow(b) {
    const range = parseRange(b.time_range);
    const startD = range ? new Date(range.start) : null;
    const endD = range ? new Date(range.end) : null;
    const venue = b.court?.venue;

    return el('div', { class: 'booking-mgmt-row' }, [
      el('div', { class: 'booking-mgmt-info' }, [
        el('div', { class: 'booking-mgmt-header' }, [
          el('h4', {}, [venue?.name, ' — ', b.court?.name]),
          el('span', { class: `status-badge status-${b.status}` }, formatBookingStatus(b.status)),
        ]),
        el('div', { class: 'booking-mgmt-grid' }, [
          info('When', startD ? `${formatDateTime(startD)} → ${formatDateTime(endD)}` : '—'),
          info('Sport', `${b.sport?.icon || ''} ${b.sport?.name || ''}`.trim()),
          info('Duration', formatDuration(b.duration_minutes)),
          info('Player', `${b.player_name} (${b.player_phone})`),
          info('Amount', formatPKR(b.amount)),
          b.team_size ? info('Team size', String(b.team_size)) : null,
        ]),
        b.notes ? el('p', { class: 'booking-notes' }, ['Notes: ', b.notes]) : null,
        b.status === 'pending_verification' ? proofSection(b) : null,
      ]),
      el('div', { class: 'booking-mgmt-actions' }, ownerActions(b)),
    ]);
  }

  function info(k, v) {
    return el('div', { class: 'info-pair' }, [el('span', {}, k), el('span', {}, v)]);
  }

  function proofSection(b) {
    return el('div', { class: 'proof-section' }, [
      el('h5', {}, 'Payment proof'),
      b.transaction_id ? el('p', {}, [el('strong', {}, 'Transaction ID: '), b.transaction_id]) : null,
      b.payment_method ? el('p', {}, [el('strong', {}, 'Method: '), b.payment_method]) : null,
      b.payment_screenshot_url
        ? el('p', {}, el('a', { href: b.payment_screenshot_url, target: '_blank', rel: 'noopener' },
            'View screenshot →'))
        : el('p', {}, 'No screenshot attached'),
    ]);
  }

  function ownerActions(b) {
    const actions = [];
    if (b.status === 'pending_verification') {
      actions.push(el('button', {
        class: 'btn btn-success',
        onclick: () => updateBookingStatus(b.id, 'confirmed'),
      }, 'Confirm'));
      actions.push(el('button', {
        class: 'btn btn-danger',
        onclick: () => updateBookingStatus(b.id, 'rejected', true),
      }, 'Reject'));
    }
    if (b.status === 'confirmed') {
      const range = parseRange(b.time_range);
      const isPast = range && new Date(range.end) < new Date();
      if (isPast) {
        actions.push(el('button', {
          class: 'btn btn-outline',
          onclick: () => updateBookingStatus(b.id, 'no_show'),
        }, 'Mark no-show'));
      }
    }
    return actions;
  }

  async function updateBookingStatus(id, newStatus, requireReason = false) {
    let reason = null;
    if (requireReason) {
      reason = prompt('Reason for rejection (optional, will be visible to user):');
      if (reason === null) return;  // user cancelled
    }
    const update = { status: newStatus };
    if (newStatus === 'confirmed') update.confirmed_at = new Date().toISOString();
    if (newStatus === 'rejected') update.cancelled_at = new Date().toISOString();

    const { error } = await client.from('bookings').update(update).eq('id', id);
    if (error) {
      console.error(error);
      return showToast('Could not update. Try again.', 'error');
    }
    showToast('Updated', 'success');
    drawTab();
  }

  function parseRange(s) {
    if (!s) return null;
    const inner = String(s).slice(1, -1);
    const [start, end] = inner.split(',').map(x => x.trim().replace(/^"|"$/g, ''));
    return { start, end };
  }
  function formatVenueStatus(s) {
    return ({ pending: 'Pending review', verified: 'Verified', rejected: 'Rejected', suspended: 'Suspended' })[s] || s;
  }
  function formatBookingStatus(s) {
    return ({
      pending_payment: 'Awaiting payment', pending_verification: 'Verify payment',
      confirmed: 'Confirmed', cancelled: 'Cancelled', rejected: 'Rejected',
      completed: 'Completed', no_show: 'No-show',
    })[s] || s;
  }

  init();
})();
