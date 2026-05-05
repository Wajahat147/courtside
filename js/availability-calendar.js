// js/availability-calendar.js
// Renders a day's worth of time slots for a court and lets the user pick a range.
//
// Visualizes existing bookings as red blocks. Clickable slots in the increment
// granularity. Click a start slot, then click an end slot (or drag).
//
// Usage:
//   const cal = window.AvailabilityCalendar.create({
//     container: document.getElementById('calendar'),
//     courtId: 5,
//     date: '2026-05-01',
//     onSelect: ({startISO, endISO, durationMinutes}) => { ... }
//   });
//   cal.refresh();    // reload bookings
//   cal.setDate('2026-05-02');

(function () {
  'use strict';
  const { el, render, callFunction, formatTime12h, parseTimeStr } = window.Courtside;

  const PIXEL_PER_15MIN = 18;  // 15min slot = 18px tall

  function create(opts) {
    const { container, courtId } = opts;
    let date = opts.date;
    let onSelect = opts.onSelect || (() => {});
    let courtMeta = null;
    let bookings = [];
    let selStart = null;  // minutes from midnight
    let selEnd = null;

    if (!container) throw new Error('container required');
    if (!Number.isInteger(courtId)) throw new Error('courtId required');

    container.classList.add('availability-calendar');

    async function refresh() {
      render(container, el('div', { class: 'cal-loading' }, 'Loading availability...'));

      const result = await callFunction('get-availability', { court_id: courtId, date });
      if (!result || !result.success) {
        render(container, el('div', { class: 'cal-error' },
          (result && result.message) || 'Could not load availability'));
        return;
      }

      courtMeta = result.court;
      bookings = result.bookings;
      selStart = null; selEnd = null;
      draw();
    }

    function setDate(newDate) {
      date = newDate;
      refresh();
    }

    function draw() {
      const openMin = parseTimeStr(courtMeta.open_time);
      const closeMin = parseTimeStr(courtMeta.close_time);
      const inc = courtMeta.increment_minutes;
      const slots = [];

      // Build a list of slot objects: { startMin, endMin, status }
      // status: 'free' | 'booked' | 'past'
      const now = new Date();
      const isToday = date === todayInKarachi();

      // Convert each booking to minutes-of-day (Karachi)
      const bookedRanges = bookings.map(b => {
        const s = new Date(b.start);
        const e = new Date(b.end);
        return {
          startMin: dateToKarachiMinutes(s),
          endMin: dateToKarachiMinutes(e),
          status: b.status,
        };
      });

      for (let m = openMin; m + inc <= closeMin; m += inc) {
        let status = 'free';
        // Past?
        if (isToday && m < currentKarachiMinutes(now)) status = 'past';
        // Booked? (any booking range that overlaps this slot)
        for (const br of bookedRanges) {
          if (br.startMin < m + inc && br.endMin > m) {
            status = 'booked';
            break;
          }
        }
        slots.push({ startMin: m, endMin: m + inc, status });
      }

      // Render
      const header = el('div', { class: 'cal-header' }, [
        el('h4', {}, [courtMeta.name, ' — ', formatHumanDate(date)]),
        el('div', { class: 'cal-meta' }, [
          `Open ${formatHHMM(openMin)}–${formatHHMM(closeMin)}`,
          ' · ',
          `${courtMeta.increment_minutes}-min slots`,
          ' · ',
          `Min ${courtMeta.min_booking_minutes}m, max ${courtMeta.max_booking_minutes}m`,
        ]),
      ]);

      const grid = el('div', { class: 'cal-grid' });
      slots.forEach(slot => {
        const isSelStart = selStart === slot.startMin;
        const isInSelection = selStart != null && selEnd != null &&
          slot.startMin >= selStart && slot.endMin <= selEnd;
        const cls = ['cal-slot'];
        cls.push(`cal-${slot.status}`);
        if (isSelStart) cls.push('cal-sel-start');
        if (isInSelection) cls.push('cal-selected');

        const slotEl = el('button', {
          type: 'button',
          class: cls.join(' '),
          disabled: slot.status !== 'free',
          dataset: { startMin: slot.startMin, endMin: slot.endMin },
          'aria-label': `${formatHHMM(slot.startMin)} to ${formatHHMM(slot.endMin)} - ${slot.status}`,
          onclick: () => handleSlotClick(slot),
        }, formatHHMM(slot.startMin));
        grid.appendChild(slotEl);
      });

      const legend = el('div', { class: 'cal-legend' }, [
        legendItem('cal-free', 'Available'),
        legendItem('cal-booked', 'Booked'),
        legendItem('cal-past', 'Past'),
        legendItem('cal-selected', 'Your selection'),
      ]);

      const status = el('div', { class: 'cal-status', id: 'calStatus' });
      updateStatusEl(status);

      const clearBtn = el('button', {
        type: 'button',
        class: 'cal-clear-btn',
        onclick: () => { selStart = null; selEnd = null; draw(); onSelect(null); },
      }, 'Clear selection');

      render(container, [header, grid, legend, status, clearBtn]);
    }

    function handleSlotClick(slot) {
      if (slot.status !== 'free') return;

      // If nothing selected, this is the start
      if (selStart == null) {
        selStart = slot.startMin;
        selEnd = slot.endMin;
        draw();
        notifySelection();
        return;
      }

      // If clicking before current start, treat as new start
      if (slot.startMin < selStart) {
        selStart = slot.startMin;
        selEnd = slot.endMin;
        draw();
        notifySelection();
        return;
      }

      // If clicking the same starting slot, deselect
      if (slot.startMin === selStart && slot.endMin === selEnd) {
        selStart = null; selEnd = null; draw(); onSelect(null);
        return;
      }

      // Try to extend selection up to this slot, but check no booked slots in between
      const proposedEnd = slot.endMin;
      const hasBlock = bookings.some(b => {
        const bs = dateToKarachiMinutes(new Date(b.start));
        const be = dateToKarachiMinutes(new Date(b.end));
        return bs < proposedEnd && be > selStart;
      });
      if (hasBlock) {
        // Show error briefly
        showCalError('Cannot select across a booked slot');
        return;
      }

      const duration = proposedEnd - selStart;
      if (duration < courtMeta.min_booking_minutes) {
        showCalError(`Minimum booking is ${courtMeta.min_booking_minutes} minutes`);
        return;
      }
      if (duration > courtMeta.max_booking_minutes) {
        showCalError(`Maximum booking is ${courtMeta.max_booking_minutes} minutes`);
        return;
      }

      selEnd = proposedEnd;
      draw();
      notifySelection();
    }

    function notifySelection() {
      if (selStart == null || selEnd == null) {
        onSelect(null);
        return;
      }
      const startISO = buildIso(date, selStart);
      const endISO = buildIso(date, selEnd);
      onSelect({
        startISO,
        endISO,
        durationMinutes: selEnd - selStart,
        startMin: selStart,
        endMin: selEnd,
      });
    }

    function showCalError(msg) {
      const status = container.querySelector('#calStatus');
      if (!status) return;
      status.textContent = msg;
      status.classList.add('cal-status-error');
      setTimeout(() => {
        status.classList.remove('cal-status-error');
        updateStatusEl(status);
      }, 2500);
    }

    function updateStatusEl(statusEl) {
      if (selStart != null && selEnd != null) {
        statusEl.textContent = `Selected: ${formatHHMM(selStart)} – ${formatHHMM(selEnd)} (${selEnd - selStart} min)`;
      } else {
        statusEl.textContent = `Click a starting slot, then click an ending slot. Min ${courtMeta?.min_booking_minutes || 60} min.`;
      }
    }

    refresh();
    return { refresh, setDate };
  }

  function legendItem(cls, label) {
    return el('span', { class: 'cal-legend-item' }, [
      el('span', { class: `cal-legend-swatch ${cls}` }),
      ' ', label,
    ]);
  }
  function formatHHMM(mins) {
    const h = Math.floor(mins / 60), m = mins % 60;
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 || 12;
    return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
  }
  function formatHumanDate(dateStr) {
    const d = new Date(dateStr + 'T00:00:00+05:00');
    return new Intl.DateTimeFormat('en-PK', {
      timeZone: 'Asia/Karachi', weekday: 'long', month: 'short', day: 'numeric',
    }).format(d);
  }
  function buildIso(dateStr, mins) {
    const h = String(Math.floor(mins / 60)).padStart(2, '0');
    const m = String(mins % 60).padStart(2, '0');
    return new Date(`${dateStr}T${h}:${m}:00+05:00`).toISOString();
  }
  function todayInKarachi() {
    const now = new Date();
    const karachiStr = now.toLocaleString('en-CA', { timeZone: 'Asia/Karachi' });
    return karachiStr.split(',')[0];  // 'YYYY-MM-DD'
  }
  function currentKarachiMinutes(now) {
    const k = now.toLocaleString('en-US', { timeZone: 'Asia/Karachi', hour12: false });
    const t = k.split(', ')[1];  // 'HH:MM:SS'
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  }
  function dateToKarachiMinutes(d) {
    return currentKarachiMinutes(d);
  }

  window.AvailabilityCalendar = { create };
})();
