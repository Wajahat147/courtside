// js/admin.js — admin panel: pending venues, all bookings, manage cities/sports/admins

(function () {
  'use strict';
  const C = window.Courtside;
  const {
    client, el, render, requireAuth, getUserRoles, showToast, setLoading,
    formatPKR, formatDateTime, formatDuration, getCities, getSports,
  } = C;

  let user = null;
  let activeTab = 'pending';

  async function init() {
    user = await requireAuth();
    if (!user) return;
    const roles = await getUserRoles();
    if (!roles.isAdmin) {
      const main = document.getElementById('adminPanel');
      render(main, [
        el('h1', {}, 'Access denied'),
        el('p', {}, 'You must be an admin to access this page.'),
        el('a', { class: 'btn btn-primary', href: 'index.html' }, 'Go home'),
      ]);
      return;
    }
    drawHeader();
    drawTabs();
    drawTab();
  }

  function drawHeader() {
    const h = document.getElementById('adminHeader');
    if (!h) return;
    render(h, [
      el('h1', {}, 'Admin Panel'),
      el('p', { class: 'admin-user' }, user.email),
    ]);
  }

  function drawTabs() {
    const tabsEl = document.getElementById('adminTabs');
    if (!tabsEl) return;
    render(tabsEl, [
      tab('pending', 'Pending venues'),
      tab('venues', 'All venues'),
      tab('bookings', 'All bookings'),
      tab('reference', 'Cities & sports'),
      tab('admins', 'Admin users'),
    ]);
  }
  function tab(target, label) {
    return el('button', {
      type: 'button',
      class: `admin-tab${activeTab === target ? ' active' : ''}`,
      onclick: () => { activeTab = target; drawTabs(); drawTab(); },
    }, label);
  }

  function drawTab() {
    const c = document.getElementById('adminContent');
    if (!c) return;
    if (activeTab === 'pending') return loadPendingVenues(c);
    if (activeTab === 'venues') return loadAllVenues(c);
    if (activeTab === 'bookings') return loadAllBookings(c);
    if (activeTab === 'reference') return loadReference(c);
    if (activeTab === 'admins') return loadAdmins(c);
  }

  // ---- PENDING VENUES ----
  async function loadPendingVenues(content) {
    render(content, el('p', { class: 'loading' }, 'Loading...'));
    const { data, error } = await client.from('venues')
      .select(`
        *, city:cities(name, province),
        owner:owner_profiles(full_name, phone, business_name, is_verified),
        courts(id, name, court_sports(sport:sports(name)), pricing_rules(price_per_hour))
      `)
      .eq('status', 'pending')
      .order('created_at', { ascending: true });

    if (error) {
      console.error(error);
      render(content, el('p', { class: 'error' }, 'Could not load venues.'));
      return;
    }
    if (!data || data.length === 0) {
      render(content, el('p', {}, 'No pending venues 🎉'));
      return;
    }
    render(content, data.map(pendingVenueRow));
  }

  function pendingVenueRow(v) {
    const owner = Array.isArray(v.owner) ? v.owner[0] : v.owner;
    return el('div', { class: 'admin-venue-row' }, [
      el('h3', {}, v.name),
      el('p', { class: 'admin-meta' }, [
        `${v.area ? v.area + ', ' : ''}${v.city?.name || ''}, ${v.city?.province || ''} · `,
        `${(v.courts || []).length} courts`,
      ]),
      el('p', {}, [el('strong', {}, 'Address: '), v.address]),
      v.description ? el('p', {}, [el('strong', {}, 'Description: '), v.description]) : null,
      v.contact_phone ? el('p', {}, [el('strong', {}, 'Phone: '), v.contact_phone]) : null,
      el('div', { class: 'owner-info' }, [
        el('h4', {}, 'Owner'),
        el('p', {}, [
          (owner?.business_name ? owner.business_name + ' · ' : ''),
          owner?.full_name || '—', ' · ', owner?.phone || '—',
          owner?.is_verified ? el('span', { class: 'verified-tag' }, ' ✓ Verified') : null,
        ]),
      ]),
      el('details', {}, [
        el('summary', {}, `Courts (${(v.courts || []).length})`),
        ...((v.courts || []).map(c => {
          const sportList = (c.court_sports || []).map(cs => cs.sport?.name).filter(Boolean).join(', ');
          const minPrice = (c.pricing_rules || []).length > 0
            ? Math.min(...c.pricing_rules.map(r => Number(r.price_per_hour)))
            : null;
          return el('p', { class: 'court-line' }, [
            el('strong', {}, c.name), ' — ', sportList,
            minPrice != null ? ` from ${formatPKR(minPrice)}/hr` : '',
          ]);
        })),
      ]),
      el('div', { class: 'admin-actions' }, [
        el('button', { class: 'btn btn-success', onclick: () => updateVenueStatus(v.id, 'verified') },
          '✓ Approve & publish'),
        el('button', { class: 'btn btn-danger', onclick: () => rejectVenue(v.id) },
          '✗ Reject'),
      ]),
    ]);
  }

  async function updateVenueStatus(id, status, reason) {
    const update = { status };
    if (reason) update.rejection_reason = reason;
    const { error } = await client.from('venues').update(update).eq('id', id);
    if (error) {
      console.error(error);
      return showToast('Update failed', 'error');
    }
    showToast(`Venue ${status}`, 'success');
    drawTab();
  }
  async function rejectVenue(id) {
    const reason = prompt('Reason for rejection (will be shown to owner):');
    if (!reason) return;
    await updateVenueStatus(id, 'rejected', reason);
  }

  // ---- ALL VENUES ----
  async function loadAllVenues(content) {
    render(content, el('p', { class: 'loading' }, 'Loading...'));
    const { data, error } = await client.from('venues')
      .select('id, name, status, rating, review_count, booking_count, city:cities(name)')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) {
      console.error(error);
      render(content, el('p', { class: 'error' }, 'Could not load.'));
      return;
    }
    render(content, [
      el('table', { class: 'admin-table' }, [
        el('thead', {}, el('tr', {}, [
          el('th', {}, 'Name'),
          el('th', {}, 'City'),
          el('th', {}, 'Status'),
          el('th', {}, 'Rating'),
          el('th', {}, 'Bookings'),
          el('th', {}, 'Actions'),
        ])),
        el('tbody', {}, data.map(v => el('tr', {}, [
          el('td', {}, v.name),
          el('td', {}, v.city?.name || '—'),
          el('td', {}, el('span', { class: `status-badge status-${v.status}` }, v.status)),
          el('td', {}, v.rating > 0 ? `⭐ ${v.rating} (${v.review_count})` : '—'),
          el('td', {}, String(v.booking_count)),
          el('td', {}, [
            v.status === 'verified'
              ? el('button', { class: 'btn-link', onclick: () => updateVenueStatus(v.id, 'suspended') }, 'Suspend')
              : null,
            v.status === 'suspended'
              ? el('button', { class: 'btn-link', onclick: () => updateVenueStatus(v.id, 'verified') }, 'Reinstate')
              : null,
          ]),
        ]))),
      ]),
    ]);
  }

  // ---- ALL BOOKINGS ----
  async function loadAllBookings(content) {
    render(content, el('p', { class: 'loading' }, 'Loading...'));
    const { data, error } = await client.from('bookings')
      .select(`
        id, time_range, status, amount, player_name, player_phone,
        court:courts(name, venue:venues(name)),
        sport:sports(name)
      `)
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) {
      console.error(error);
      render(content, el('p', { class: 'error' }, 'Could not load.'));
      return;
    }
    render(content, el('table', { class: 'admin-table' }, [
      el('thead', {}, el('tr', {}, [
        el('th', {}, 'When'), el('th', {}, 'Venue/Court'), el('th', {}, 'Sport'),
        el('th', {}, 'Player'), el('th', {}, 'Amount'), el('th', {}, 'Status'),
      ])),
      el('tbody', {}, data.map(b => {
        const r = parseRange(b.time_range);
        return el('tr', {}, [
          el('td', {}, r ? formatDateTime(new Date(r.start)) : '—'),
          el('td', {}, [b.court?.venue?.name || '—', ' / ', b.court?.name || '—']),
          el('td', {}, b.sport?.name || '—'),
          el('td', {}, [b.player_name, ' ', el('span', { class: 'phone' }, `(${b.player_phone})`)]),
          el('td', {}, formatPKR(b.amount)),
          el('td', {}, el('span', { class: `status-badge status-${b.status}` }, b.status)),
        ]);
      })),
    ]));
  }

  // ---- REFERENCE DATA (cities + sports) ----
  async function loadReference(content) {
    render(content, el('p', { class: 'loading' }, 'Loading...'));
    const [cities, sports] = await Promise.all([
      client.from('cities').select('*').order('display_order').order('name'),
      client.from('sports').select('*').order('display_order').order('name'),
    ]);

    render(content, [
      el('div', { class: 'ref-section' }, [
        el('h3', {}, 'Cities'),
        el('p', { class: 'help' },
          'Toggle active to hide a city from the public listing without deleting it.'),
        el('table', { class: 'admin-table' }, [
          el('thead', {}, el('tr', {}, [
            el('th', {}, 'Name'), el('th', {}, 'Province'),
            el('th', {}, 'Order'), el('th', {}, 'Active'), el('th', {}, ''),
          ])),
          el('tbody', {}, (cities.data || []).map(c => el('tr', {}, [
            el('td', {}, c.name), el('td', {}, c.province),
            el('td', {}, String(c.display_order)),
            el('td', {}, el('input', {
              type: 'checkbox', checked: c.is_active,
              onchange: (e) => toggleCity(c.id, e.target.checked),
            })),
            el('td', {}, ''),
          ]))),
        ]),
        el('h4', {}, 'Add city'),
        addCityForm(),
      ]),
      el('div', { class: 'ref-section' }, [
        el('h3', {}, 'Sports'),
        el('table', { class: 'admin-table' }, [
          el('thead', {}, el('tr', {}, [
            el('th', {}, 'Slug'), el('th', {}, 'Name'),
            el('th', {}, 'Icon'), el('th', {}, 'Active'),
          ])),
          el('tbody', {}, (sports.data || []).map(s => el('tr', {}, [
            el('td', {}, s.slug), el('td', {}, s.name), el('td', {}, s.icon || ''),
            el('td', {}, el('input', {
              type: 'checkbox', checked: s.is_active,
              onchange: (e) => toggleSport(s.id, e.target.checked),
            })),
          ]))),
        ]),
        el('h4', {}, 'Add sport'),
        addSportForm(),
      ]),
    ]);
  }

  function addCityForm() {
    return el('form', {
      class: 'inline-form',
      onsubmit: async (e) => {
        e.preventDefault();
        const name = e.target.cityName.value.trim();
        const province = e.target.cityProvince.value.trim();
        if (!name || !province) return;
        const { error } = await client.from('cities').insert({ name, province });
        if (error) return showToast(error.message, 'error');
        showToast('City added', 'success'); drawTab();
      },
    }, [
      el('input', { name: 'cityName', placeholder: 'City name', required: true }),
      el('input', { name: 'cityProvince', placeholder: 'Province', required: true }),
      el('button', { type: 'submit', class: 'btn btn-primary' }, 'Add'),
    ]);
  }

  function addSportForm() {
    return el('form', {
      class: 'inline-form',
      onsubmit: async (e) => {
        e.preventDefault();
        const slug = e.target.sportSlug.value.trim();
        const name = e.target.sportName.value.trim();
        const icon = e.target.sportIcon.value.trim();
        if (!slug || !name) return;
        const { error } = await client.from('sports').insert({ slug, name, icon: icon || null });
        if (error) return showToast(error.message, 'error');
        showToast('Sport added', 'success'); drawTab();
      },
    }, [
      el('input', { name: 'sportSlug', placeholder: 'slug (e.g. pickleball)', required: true }),
      el('input', { name: 'sportName', placeholder: 'Name', required: true }),
      el('input', { name: 'sportIcon', placeholder: 'Icon (emoji)', maxlength: '4' }),
      el('button', { type: 'submit', class: 'btn btn-primary' }, 'Add'),
    ]);
  }

  async function toggleCity(id, isActive) {
    await client.from('cities').update({ is_active: isActive }).eq('id', id);
  }
  async function toggleSport(id, isActive) {
    await client.from('sports').update({ is_active: isActive }).eq('id', id);
  }

  // ---- ADMINS ----
  async function loadAdmins(content) {
    render(content, [
      el('h3', {}, 'Admin users'),
      el('p', { class: 'help' },
        'To add a new admin, look up their user_id in Supabase auth.users and run:'),
      el('code', { class: 'sql-snippet' }, "INSERT INTO admin_users (user_id) VALUES ('uuid-here');"),
      el('p', {}, 'This is intentionally manual to prevent accidental admin escalation from the UI.'),
      el('h4', {}, 'Current admins'),
      el('div', { id: 'currentAdmins' }, 'Loading...'),
    ]);

    const { data } = await client.from('admin_users').select('user_id, created_at');
    const adminEl = document.getElementById('currentAdmins');
    if (!data || data.length === 0) {
      render(adminEl, el('p', {}, 'None'));
      return;
    }
    render(adminEl, el('ul', {}, data.map(a => el('li', {}, [
      el('code', {}, a.user_id), ' — added ', new Date(a.created_at).toLocaleDateString(),
    ]))));
  }

  function parseRange(s) {
    if (!s) return null;
    const inner = String(s).slice(1, -1);
    const [start, end] = inner.split(',').map(x => x.trim().replace(/^"|"$/g, ''));
    return { start, end };
  }

  init();
})();
