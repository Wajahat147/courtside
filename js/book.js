// js/book.js — book a court using the availability calendar

(function () {
  'use strict';
  const C = window.Courtside;
  const {
    client, el, render, callFunction, requireAuth, isValidPhone,
    showToast, setLoading, formatPKR, formatDuration, formatDateTime,
  } = C;

  const params = new URLSearchParams(window.location.search);
  const courtId = parseInt(params.get('court'), 10);

  if (!Number.isInteger(courtId) || courtId <= 0) {
    document.body.innerHTML = '<p style="padding:2rem;text-align:center">Invalid court.</p>';
    return;
  }

  let user = null;
  let court = null;
  let venue = null;
  let availableSports = [];
  let selectedSportId = null;
  let selectedRange = null;   // {startISO, endISO, durationMinutes}
  let priceQuote = null;      // {price_per_hour, amount}
  let calendar = null;

  async function init() {
    // Require auth
    user = await requireAuth();
    if (!user) return;

    // Load court info
    const { data, error } = await client
      .from('courts')
      .select(`
        *,
        venue:venues!inner(id, name, status, address, city:cities(name)),
        court_sports(sport:sports(id, name, icon, slug))
      `)
      .eq('id', courtId)
      .eq('is_active', true)
      .maybeSingle();

    if (error || !data || data.venue?.status !== 'verified') {
      document.body.innerHTML = '<p style="padding:2rem;text-align:center">Court not available.</p>';
      return;
    }
    court = data;
    venue = Array.isArray(court.venue) ? court.venue[0] : court.venue;
    availableSports = (court.court_sports || []).map(cs => cs.sport).filter(Boolean);

    if (availableSports.length === 0) {
      document.body.innerHTML = '<p style="padding:2rem;text-align:center">This court has no configured sports.</p>';
      return;
    }
    selectedSportId = availableSports[0].id;

    drawHeader();
    drawSportPicker();
    drawDatePicker();
    drawCalendar();
    drawDetailsForm();
    updateConfirmButton();
  }

  function drawHeader() {
    const headerEl = document.getElementById('bookHeader');
    if (!headerEl) return;
    render(headerEl, [
      el('h1', {}, `Book ${court.name}`),
      el('p', { class: 'book-venue-info' }, [
        venue.name, ' — 📍 ', venue.address, ', ', venue.city?.name || '',
      ]),
    ]);
  }

  function drawSportPicker() {
    const container = document.getElementById('sportPicker');
    if (!container) return;
    if (availableSports.length === 1) {
      // Just show a label, no need to choose
      render(container, el('p', { class: 'single-sport' },
        ['Sport: ', availableSports[0].icon || '', ' ', availableSports[0].name]));
      return;
    }
    render(container, [
      el('label', {}, 'Choose sport'),
      el('div', { class: 'sport-toggle' }, availableSports.map(s => {
        return el('button', {
          type: 'button',
          class: `sport-btn${s.id === selectedSportId ? ' active' : ''}`,
          onclick: () => {
            selectedSportId = s.id;
            drawSportPicker();
            // Re-quote in case price differs by sport
            if (selectedRange) requestQuote();
          },
        }, [s.icon || '', ' ', s.name]);
      })),
    ]);
  }

  function drawDatePicker() {
    const dateInput = document.getElementById('bookDate');
    if (!dateInput) return;
    const today = todayInKarachi();
    dateInput.min = today;
    if (!dateInput.value) dateInput.value = today;
    dateInput.addEventListener('change', () => {
      if (calendar) calendar.setDate(dateInput.value);
      selectedRange = null;
      priceQuote = null;
      drawSummary();
      updateConfirmButton();
    });
  }

  function drawCalendar() {
    const calContainer = document.getElementById('calendarContainer');
    if (!calContainer) return;
    const date = document.getElementById('bookDate').value;
    calendar = window.AvailabilityCalendar.create({
      container: calContainer,
      courtId,
      date,
      onSelect: (range) => {
        selectedRange = range;
        if (range) {
          requestQuote();
        } else {
          priceQuote = null;
          drawSummary();
          updateConfirmButton();
        }
      },
    });
  }

  async function requestQuote() {
    if (!selectedRange) return;
    const result = await callFunction('get-price-quote', {
      court_id: courtId,
      sport_id: selectedSportId,
      start_time: selectedRange.startISO,
      end_time: selectedRange.endISO,
    });
    if (result && result.success) {
      priceQuote = result;
    } else {
      priceQuote = null;
      if (result?.message) showToast(result.message, 'error');
    }
    drawSummary();
    updateConfirmButton();
  }

  function drawDetailsForm() {
    const detailsEl = document.getElementById('detailsForm');
    if (!detailsEl) return;

    // Pre-fill name from auth user metadata if available
    const fullName = user.user_metadata?.full_name || '';
    render(detailsEl, [
      el('div', { class: 'form-group' }, [
        el('label', { for: 'playerName' }, 'Player name *'),
        el('input', { type: 'text', id: 'playerName', maxlength: '100', required: true, value: fullName }),
      ]),
      el('div', { class: 'form-group' }, [
        el('label', { for: 'playerPhone' }, 'Phone *'),
        el('input', {
          type: 'tel', id: 'playerPhone', maxlength: '20', required: true,
          placeholder: '03XX-XXXXXXX',
        }),
      ]),
      el('div', { class: 'form-group' }, [
        el('label', { for: 'teamSize' }, 'Team size (optional)'),
        el('input', { type: 'number', id: 'teamSize', min: '1', max: '100' }),
      ]),
      el('div', { class: 'form-group' }, [
        el('label', { for: 'notes' }, 'Notes (optional)'),
        el('textarea', { id: 'notes', maxlength: '500', rows: '2' }),
      ]),
    ]);
  }

  function drawSummary() {
    const summary = document.getElementById('bookSummary');
    if (!summary) return;
    if (!selectedRange || !priceQuote) {
      render(summary, el('p', { class: 'summary-empty' }, 'Pick a time to see your total.'));
      return;
    }
    render(summary, [
      el('h3', {}, 'Booking summary'),
      summaryRow('Court', court.name),
      summaryRow('Sport', availableSports.find(s => s.id === selectedSportId)?.name || ''),
      summaryRow('Start', formatDateTime(new Date(selectedRange.startISO))),
      summaryRow('End', formatDateTime(new Date(selectedRange.endISO))),
      summaryRow('Duration', formatDuration(selectedRange.durationMinutes)),
      summaryRow('Rate', `${formatPKR(priceQuote.price_per_hour)}/hr`),
      el('div', { class: 'summary-total' }, [
        el('span', {}, 'Total'),
        el('span', {}, formatPKR(priceQuote.amount)),
      ]),
    ]);
  }
  function summaryRow(k, v) {
    return el('div', { class: 'summary-row' }, [el('span', {}, k), el('span', {}, v)]);
  }

  function updateConfirmButton() {
    const btn = document.getElementById('confirmBookingBtn');
    if (!btn) return;
    btn.disabled = !(selectedRange && priceQuote);
  }

  document.getElementById('bookingForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!selectedRange || !priceQuote) {
      showToast('Please select a time first', 'warning');
      return;
    }

    const name = document.getElementById('playerName').value.trim();
    const phone = document.getElementById('playerPhone').value.trim();
    const teamSizeRaw = document.getElementById('teamSize').value;
    const notes = document.getElementById('notes').value.trim();

    if (!name) return showToast('Enter your name', 'error');
    if (!isValidPhone(phone)) return showToast('Enter a valid phone number', 'error');

    let teamSize = null;
    if (teamSizeRaw) {
      const n = parseInt(teamSizeRaw, 10);
      if (!Number.isInteger(n) || n < 1 || n > 100) return showToast('Team size 1–100', 'error');
      teamSize = n;
    }

    const submitBtn = document.getElementById('confirmBookingBtn');
    const reset = setLoading(submitBtn, 'Confirming...');

    const result = await callFunction('create-booking', {
      court_id: courtId,
      sport_id: selectedSportId,
      start_time: selectedRange.startISO,
      end_time: selectedRange.endISO,
      player_name: name,
      player_phone: phone,
      team_size: teamSize,
      notes: notes || null,
    });

    if (!result || !result.success) {
      reset();
      showToast(result?.message || 'Booking failed', 'error');
      // If conflict, refresh calendar
      if (/already booked|just taken/i.test(result?.message || '')) {
        if (calendar) calendar.refresh();
      }
      return;
    }

    // Success — redirect to my bookings page
    showToast('Booking confirmed! Redirecting...', 'success');
    setTimeout(() => {
      window.location.href = `my-bookings.html?new=${result.booking.id}`;
    }, 1200);
  });

  function todayInKarachi() {
    const now = new Date();
    return now.toLocaleString('en-CA', { timeZone: 'Asia/Karachi' }).split(',')[0];
  }

  init();
})();
