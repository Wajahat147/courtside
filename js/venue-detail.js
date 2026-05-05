// js/venue-detail.js — show venue details with all its courts; user picks a court → goes to booking

(function () {
  'use strict';
  const C = window.Courtside;
  const { client, el, render, safeImageUrl, formatPKR, formatDuration } = C;

  const params = new URLSearchParams(window.location.search);
  const venueId = parseInt(params.get('id'), 10);

  if (!Number.isInteger(venueId) || venueId <= 0) {
    document.body.innerHTML = '<p style="text-align:center;padding:2rem">Invalid venue.</p>';
    return;
  }

  async function init() {
    const main = document.getElementById('venueDetail');
    if (!main) return;
    render(main, el('p', { class: 'loading' }, 'Loading venue...'));

    try {
      const { data: venue, error } = await client
        .from('venues')
        .select(`
          *,
          city:cities(id, name, province),
          courts(
            id, name, surface, is_indoor, has_lights, dimensions, capacity,
            min_booking_minutes, max_booking_minutes, booking_increment_minutes,
            open_time, close_time, is_active, image_url,
            court_sports(sport:sports(id, slug, name, icon)),
            pricing_rules(price_per_hour, sport_id, days_of_week, start_time, end_time, label, priority)
          )
        `)
        .eq('id', venueId)
        .eq('status', 'verified')
        .single();

      if (error || !venue) {
        render(main, el('p', { class: 'error' }, 'Venue not found.'));
        return;
      }
      drawVenue(main, venue);
    } catch (err) {
      console.error(err);
      render(main, el('p', { class: 'error' }, 'Could not load venue.'));
    }
  }

  function drawVenue(main, v) {
    const activeCourts = (v.courts || []).filter(c => c.is_active);

    render(main, [
      // ---- HERO ----
      el('section', { class: 'venue-hero' }, [
        el('div', {
          class: 'venue-hero-bg',
          style: { backgroundImage: `url('${CSS.escape(safeImageUrl(v.cover_image_url))}')` },
        }),
        el('div', { class: 'venue-hero-overlay' }),
        el('div', { class: 'venue-hero-content container' }, [
          el('h1', {}, v.name),
          el('p', { class: 'venue-hero-loc' }, [
            '📍 ', v.area ? `${v.area}, ` : '', v.city?.name || '', ', ', v.city?.province || '',
          ]),
          v.rating > 0
            ? el('p', { class: 'venue-hero-rating' }, `⭐ ${v.rating} (${v.review_count} review${v.review_count === 1 ? '' : 's'})`)
            : null,
        ]),
      ]),

      // ---- DETAILS ----
      el('section', { class: 'venue-section container' }, [
        v.description ? el('div', { class: 'venue-description' }, [
          el('h3', {}, 'About'),
          el('p', {}, v.description),
        ]) : null,

        v.amenities?.length > 0 ? el('div', { class: 'venue-amenities' }, [
          el('h3', {}, 'Amenities'),
          el('div', { class: 'amenity-list' },
            v.amenities.map(a => el('span', { class: 'amenity' }, formatAmenity(a)))),
        ]) : null,

        el('div', { class: 'venue-info-grid' }, [
          infoCard('🕐', 'Hours', `${v.default_open_time?.slice(0,5)} – ${v.default_close_time?.slice(0,5)} daily`),
          v.contact_phone ? infoCard('📞', 'Phone', v.contact_phone) : null,
          v.contact_email ? infoCard('✉️', 'Email', v.contact_email) : null,
          infoCard('🏟️', 'Address', v.address),
        ]),
      ]),

      // ---- COURTS ----
      el('section', { class: 'venue-section container' }, [
        el('h2', {}, `Courts (${activeCourts.length})`),
        activeCourts.length === 0
          ? el('p', {}, 'No courts available right now.')
          : el('div', { class: 'court-list' }, activeCourts.map(c => courtCard(c, v))),
      ]),
    ]);
  }

  function courtCard(c, v) {
    const sportList = (c.court_sports || []).map(cs => cs.sport).filter(Boolean);
    const minPrice = Math.min(...(c.pricing_rules || []).map(r => Number(r.price_per_hour)));

    return el('div', { class: 'court-card' }, [
      c.image_url ? el('img', {
        class: 'court-image',
        src: safeImageUrl(c.image_url),
        alt: c.name,
        loading: 'lazy',
        onerror: (e) => { e.target.style.display = 'none'; },
      }) : null,
      el('div', { class: 'court-body' }, [
        el('h3', {}, c.name),
        el('div', { class: 'court-sports' },
          sportList.map(s => el('span', { class: 'sport-badge' }, [s.icon || '', ' ', s.name]))),
        el('div', { class: 'court-attrs' }, [
          c.surface ? attr('Surface', c.surface) : null,
          attr('Type', c.is_indoor ? 'Indoor' : 'Outdoor'),
          c.has_lights ? attr('Lights', 'Yes') : null,
          c.dimensions ? attr('Size', c.dimensions) : null,
          c.capacity ? attr('Capacity', `${c.capacity} players`) : null,
        ]),
        el('div', { class: 'court-pricing' }, [
          `From ${formatPKR(minPrice)}/hr`,
        ]),
        el('div', { class: 'court-booking-info' }, [
          `Bookings ${formatDuration(c.min_booking_minutes)}–${formatDuration(c.max_booking_minutes)}, in ${c.booking_increment_minutes}-min increments`,
        ]),
        el('div', { class: 'court-actions' }, [
          el('a', {
            class: 'btn btn-primary',
            href: `book.html?court=${c.id}`,
          }, 'Book this court'),
        ]),
      ]),
    ]);
  }

  function attr(label, value) {
    return el('div', { class: 'attr' }, [
      el('span', { class: 'attr-label' }, label),
      el('span', { class: 'attr-value' }, value),
    ]);
  }
  function infoCard(icon, label, value) {
    return el('div', { class: 'info-card' }, [
      el('span', { class: 'info-icon' }, icon),
      el('div', {}, [
        el('strong', {}, label),
        el('p', {}, value),
      ]),
    ]);
  }
  function formatAmenity(a) {
    const map = {
      parking: '🅿️ Parking', wifi: '📶 WiFi', cafe: '☕ Cafe',
      changing_rooms: '🚿 Changing Rooms', wudu_area: '🕌 Wudu Area',
      ac: '❄️ AC', lights: '💡 Lights', security: '🔒 Security',
      water: '💧 Water', first_aid: '🩹 First Aid',
    };
    return map[a] || a;
  }

  init();
})();
