// js/owner-create-venue.js — multi-step form: venue details → courts (repeater) → pricing rules per court → submit

(function () {
  'use strict';
  const C = window.Courtside;
  const {
    client, el, render, requireAuth, getUserRoles, callFunction,
    showToast, setLoading, getCities, getSports, formatPKR,
  } = C;

  let user = null;
  let cities = [];
  let sports = [];

  // The form state
  const state = {
    venue: {
      name: '', description: '', city_id: null, address: '', area: '',
      latitude: null, longitude: null,
      contact_phone: '', contact_email: '',
      default_open_time: '06:00', default_close_time: '23:00',
      amenities: [],
      cover_image_url: '',
    },
    courts: [makeBlankCourt()],
  };

  function makeBlankCourt() {
    return {
      name: '', sport_ids: [], surface: '', is_indoor: false, has_lights: true,
      dimensions: '', capacity: null,
      min_booking_minutes: 60, max_booking_minutes: 240, booking_increment_minutes: 30,
      pricing_rules: [makeBlankRule()],
    };
  }
  function makeBlankRule() {
    return {
      price_per_hour: 1000,
      sport_id: null, days_of_week: null,
      start_time: '', end_time: '',
      priority: 0, label: '',
    };
  }

  const AMENITIES = [
    { id: 'parking', label: '🅿️ Parking' },
    { id: 'changing_rooms', label: '🚿 Changing rooms' },
    { id: 'wudu_area', label: '🕌 Wudu area' },
    { id: 'cafe', label: '☕ Cafe' },
    { id: 'wifi', label: '📶 WiFi' },
    { id: 'ac', label: '❄️ AC' },
    { id: 'lights', label: '💡 Floodlights' },
    { id: 'security', label: '🔒 Security' },
    { id: 'water', label: '💧 Water' },
    { id: 'first_aid', label: '🩹 First aid' },
  ];
  const SURFACES = ['grass', 'turf', 'astroturf', 'concrete', 'clay', 'wood', 'rubber', 'sand', 'other'];

  async function init() {
    user = await requireAuth();
    if (!user) return;

    const roles = await getUserRoles();
    if (!roles.hasOwnerProfile) {
      const main = document.getElementById('venueForm');
      render(main, el('p', {}, 'Please complete owner signup first. → '), el('a', { href: 'auth.html?mode=owner-signup' }, 'Owner sign up'));
      return;
    }

    [cities, sports] = await Promise.all([getCities(), getSports()]);
    drawForm();
  }

  function drawForm() {
    const formEl = document.getElementById('venueForm');
    if (!formEl) return;

    render(formEl, [
      // ---- VENUE DETAILS ----
      section('1. Venue details', [
        twoCol([
          formField('Venue name *', textInput('vName', state.venue.name, v => state.venue.name = v)),
          formField('City *', citySelect()),
        ]),
        formField('Address *',
          textInput('vAddress', state.venue.address, v => state.venue.address = v)),
        twoCol([
          formField('Area/locality', textInput('vArea', state.venue.area, v => state.venue.area = v, 'DHA Phase 5, Bahria Town, etc.')),
          formField('Phone', textInput('vPhone', state.venue.contact_phone, v => state.venue.contact_phone = v, '03XX-XXXXXXX')),
        ]),
        formField('Description',
          textareaInput('vDesc', state.venue.description, v => state.venue.description = v, 'Tell players what makes this venue great...')),
        formField('Cover image URL',
          textInput('vCover', state.venue.cover_image_url, v => state.venue.cover_image_url = v, 'https://...')),
        twoCol([
          formField('Opens at',
            timeInput('vOpen', state.venue.default_open_time, v => state.venue.default_open_time = v)),
          formField('Closes at',
            timeInput('vClose', state.venue.default_close_time, v => state.venue.default_close_time = v)),
        ]),
        amenitiesField(),
      ]),

      // ---- COURTS (REPEATER) ----
      section('2. Courts', [
        el('p', { class: 'help' }, 'Add at least one court. Each court can be booked independently.'),
        el('div', { id: 'courtsContainer' },
          state.courts.map((c, i) => courtForm(c, i))),
        el('button', {
          type: 'button',
          class: 'btn btn-outline',
          onclick: () => { state.courts.push(makeBlankCourt()); drawForm(); },
        }, '+ Add another court'),
      ]),

      // ---- SUBMIT ----
      el('div', { class: 'submit-section' }, [
        el('button', { type: 'button', class: 'btn btn-primary btn-large', onclick: submit },
          'Submit venue for review'),
        el('p', { class: 'submit-help' },
          'Your venue will be reviewed by our team within 24-48 hours before going live.'),
      ]),
    ]);
  }

  function section(title, body) {
    return el('section', { class: 'form-section' }, [el('h2', {}, title), ...body]);
  }
  function twoCol(cols) {
    return el('div', { class: 'form-row two-col' }, cols);
  }
  function formField(label, input) {
    return el('div', { class: 'form-group' }, [
      el('label', {}, label),
      input,
    ]);
  }
  function textInput(id, value, onChange, placeholder) {
    return el('input', {
      type: 'text', id, value: value || '', maxlength: '500',
      placeholder: placeholder || '',
      oninput: (e) => onChange(e.target.value),
    });
  }
  function textareaInput(id, value, onChange, placeholder) {
    const ta = el('textarea', {
      id, rows: '4', maxlength: '5000',
      placeholder: placeholder || '',
      oninput: (e) => onChange(e.target.value),
    }, value || '');
    return ta;
  }
  function timeInput(id, value, onChange) {
    return el('input', {
      type: 'time', id, value: value || '',
      oninput: (e) => onChange(e.target.value),
    });
  }
  function numberInput(id, value, onChange, min, max, step) {
    return el('input', {
      type: 'number', id, value: value ?? '',
      min: min ?? '', max: max ?? '', step: step ?? '1',
      oninput: (e) => {
        const v = e.target.value;
        onChange(v === '' ? null : Number(v));
      },
    });
  }

  function citySelect() {
    const sel = el('select', {
      id: 'vCity', required: true,
      onchange: (e) => { state.venue.city_id = parseInt(e.target.value, 10) || null; },
    }, [
      el('option', { value: '' }, 'Select a city'),
      ...cities.map(c => el('option', {
        value: c.id,
        selected: state.venue.city_id === c.id,
      }, `${c.name}, ${c.province}`)),
    ]);
    return sel;
  }

  function amenitiesField() {
    return el('div', { class: 'form-group' }, [
      el('label', {}, 'Amenities'),
      el('div', { class: 'checkbox-grid' }, AMENITIES.map(a =>
        el('label', { class: 'checkbox-pill' }, [
          el('input', {
            type: 'checkbox',
            checked: state.venue.amenities.includes(a.id),
            onchange: (e) => {
              if (e.target.checked) {
                if (!state.venue.amenities.includes(a.id)) state.venue.amenities.push(a.id);
              } else {
                state.venue.amenities = state.venue.amenities.filter(x => x !== a.id);
              }
            },
          }),
          ' ', a.label,
        ])
      )),
    ]);
  }

  // ---- COURT FORM ----
  function courtForm(c, idx) {
    return el('div', { class: 'court-form-card' }, [
      el('div', { class: 'court-form-header' }, [
        el('h3', {}, `Court ${idx + 1}`),
        state.courts.length > 1
          ? el('button', {
              type: 'button', class: 'btn-remove',
              onclick: () => { state.courts.splice(idx, 1); drawForm(); },
            }, '× Remove')
          : null,
      ]),

      formField('Court name *',
        textInput(`court-${idx}-name`, c.name, v => c.name = v, 'Court 1, Main Pitch, etc.')),

      formField('Sports allowed *', sportPicker(c)),

      twoCol([
        formField('Surface', surfaceSelect(c, idx)),
        formField('Type',
          el('select', {
            onchange: e => c.is_indoor = e.target.value === 'indoor',
          }, [
            el('option', { value: 'outdoor', selected: !c.is_indoor }, 'Outdoor'),
            el('option', { value: 'indoor', selected: c.is_indoor }, 'Indoor'),
          ])),
      ]),

      twoCol([
        formField('Dimensions',
          textInput(`court-${idx}-dim`, c.dimensions, v => c.dimensions = v, '40m x 20m')),
        formField('Capacity (max players)',
          numberInput(`court-${idx}-cap`, c.capacity, v => c.capacity = v, 1, 200)),
      ]),

      el('h4', {}, 'Booking rules'),
      el('div', { class: 'form-row three-col' }, [
        formField('Min booking (mins)',
          numberInput(`court-${idx}-min`, c.min_booking_minutes, v => c.min_booking_minutes = v, 30, 480, 15)),
        formField('Max booking (mins)',
          numberInput(`court-${idx}-max`, c.max_booking_minutes, v => c.max_booking_minutes = v, 30, 1440, 15)),
        formField('Slot increment',
          el('select', {
            onchange: e => c.booking_increment_minutes = parseInt(e.target.value, 10),
          }, [15, 30, 60].map(m =>
            el('option', { value: m, selected: c.booking_increment_minutes === m }, `${m} min`)))),
      ]),

      el('h4', {}, 'Pricing'),
      el('p', { class: 'help' },
        'Add at least one rule (the default rate). Add more for weekend, peak hours, or sport-specific pricing.'),
      el('div', { class: 'pricing-rules' },
        c.pricing_rules.map((r, ri) => pricingRuleForm(c, r, idx, ri))),
      el('button', {
        type: 'button', class: 'btn btn-outline btn-sm',
        onclick: () => { c.pricing_rules.push(makeBlankRule()); drawForm(); },
      }, '+ Add pricing rule'),
    ]);
  }

  function sportPicker(c) {
    return el('div', { class: 'sport-picker-grid' },
      sports.map(s => {
        const checked = c.sport_ids.includes(s.id);
        return el('label', { class: `sport-pill${checked ? ' active' : ''}` }, [
          el('input', {
            type: 'checkbox', checked,
            onchange: (e) => {
              if (e.target.checked) {
                if (!c.sport_ids.includes(s.id)) c.sport_ids.push(s.id);
              } else {
                c.sport_ids = c.sport_ids.filter(x => x !== s.id);
              }
              drawForm();
            },
          }),
          ' ', s.icon || '', ' ', s.name,
        ]);
      })
    );
  }

  function surfaceSelect(c, idx) {
    return el('select', {
      onchange: e => c.surface = e.target.value || null,
    }, [
      el('option', { value: '', selected: !c.surface }, '—'),
      ...SURFACES.map(s =>
        el('option', { value: s, selected: c.surface === s }, s)),
    ]);
  }

  // ---- PRICING RULE FORM ----
  function pricingRuleForm(c, r, courtIdx, ruleIdx) {
    return el('div', { class: 'pricing-rule-form' }, [
      el('div', { class: 'rule-header' }, [
        el('span', {}, `Rule ${ruleIdx + 1}`),
        c.pricing_rules.length > 1
          ? el('button', {
              type: 'button', class: 'btn-remove-sm',
              onclick: () => { c.pricing_rules.splice(ruleIdx, 1); drawForm(); },
            }, '×')
          : null,
      ]),

      twoCol([
        formField('Price per hour (PKR) *',
          numberInput(`rule-${courtIdx}-${ruleIdx}-price`, r.price_per_hour, v => r.price_per_hour = v, 0, 1000000, 50)),
        formField('Label (optional)',
          textInput(`rule-${courtIdx}-${ruleIdx}-label`, r.label, v => r.label = v, 'e.g. Weekend rate')),
      ]),

      el('div', { class: 'form-group' }, [
        el('label', {}, 'Sport (leave blank = all sports)'),
        el('select', {
          onchange: e => r.sport_id = e.target.value ? parseInt(e.target.value, 10) : null,
        }, [
          el('option', { value: '', selected: !r.sport_id }, 'All sports on this court'),
          ...c.sport_ids.map(sid => {
            const s = sports.find(x => x.id === sid);
            if (!s) return null;
            return el('option', { value: sid, selected: r.sport_id === sid }, s.name);
          }).filter(Boolean),
        ]),
      ]),

      el('div', { class: 'form-group' }, [
        el('label', {}, 'Days of week (leave all unchecked = every day)'),
        el('div', { class: 'dow-row' }, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, dow) => {
          const list = r.days_of_week || [];
          const checked = list.includes(dow);
          return el('label', { class: `dow-pill${checked ? ' active' : ''}` }, [
            el('input', {
              type: 'checkbox', checked,
              onchange: (e) => {
                if (!r.days_of_week) r.days_of_week = [];
                if (e.target.checked) {
                  if (!r.days_of_week.includes(dow)) r.days_of_week.push(dow);
                } else {
                  r.days_of_week = r.days_of_week.filter(x => x !== dow);
                }
                if (r.days_of_week.length === 0) r.days_of_week = null;
                drawForm();
              },
            }),
            ' ', d,
          ]);
        })),
      ]),

      twoCol([
        formField('Time from (leave blank = all day)',
          timeInput(`rule-${courtIdx}-${ruleIdx}-from`, r.start_time, v => r.start_time = v)),
        formField('Time until',
          timeInput(`rule-${courtIdx}-${ruleIdx}-to`, r.end_time, v => r.end_time = v)),
      ]),

      formField('Priority (higher = wins)',
        numberInput(`rule-${courtIdx}-${ruleIdx}-pri`, r.priority, v => r.priority = v ?? 0, 0, 100)),
    ]);
  }

  // ---- SUBMIT ----
  async function submit(e) {
    const submitBtn = e.target;
    const reset = setLoading(submitBtn, 'Submitting...');

    // Validation
    if (!state.venue.name.trim()) { reset(); return showToast('Enter venue name', 'error'); }
    if (!state.venue.city_id) { reset(); return showToast('Choose a city', 'error'); }
    if (!state.venue.address.trim() || state.venue.address.length < 5) {
      reset(); return showToast('Enter a valid address', 'error');
    }

    for (let i = 0; i < state.courts.length; i++) {
      const c = state.courts[i];
      if (!c.name.trim()) { reset(); return showToast(`Court ${i+1}: enter a name`, 'error'); }
      if (c.sport_ids.length === 0) { reset(); return showToast(`Court ${i+1}: select at least one sport`, 'error'); }
      if (c.pricing_rules.length === 0) { reset(); return showToast(`Court ${i+1}: add at least one pricing rule`, 'error'); }
      for (const r of c.pricing_rules) {
        if (typeof r.price_per_hour !== 'number' || r.price_per_hour < 0) {
          reset(); return showToast(`Court ${i+1}: invalid price`, 'error');
        }
      }
    }

    // Build payload — strip empty optional strings
    const payload = {
      ...state.venue,
      description: state.venue.description.trim() || null,
      area: state.venue.area.trim() || null,
      contact_phone: state.venue.contact_phone.trim() || null,
      contact_email: state.venue.contact_email.trim() || null,
      cover_image_url: state.venue.cover_image_url.trim() || null,
      courts: state.courts.map(c => ({
        ...c,
        surface: c.surface || null,
        dimensions: c.dimensions.trim() || null,
        pricing_rules: c.pricing_rules.map(r => ({
          ...r,
          start_time: r.start_time || null,
          end_time: r.end_time || null,
          label: r.label.trim() || null,
        })),
      })),
    };

    const result = await callFunction('create-venue', payload);
    reset();

    if (!result || !result.success) {
      return showToast(result?.message || 'Failed to create venue', 'error');
    }

    showToast('Venue submitted! Awaiting review.', 'success');
    setTimeout(() => { window.location.href = 'owner-dashboard.html'; }, 1200);
  }

  init();
})();
