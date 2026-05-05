// js/venues.js — browse and filter venues

(function () {
  'use strict';
  const C = window.Courtside;
  const { client, el, render, safeImageUrl, getCities, getSports, formatPKR } = C;

  let allVenues = [];
  let cities = [];
  let sports = [];

  async function init() {
    [cities, sports] = await Promise.all([getCities(), getSports()]);
    populateFilters();
    await loadVenues();

    document.getElementById('applyFilters')?.addEventListener('click', applyFilters);
    document.getElementById('resetFilters')?.addEventListener('click', () => {
      document.querySelectorAll('#filterCity, #filterSport, #filterPrice').forEach(s => s.value = '');
      const search = document.getElementById('searchVenue');
      if (search) search.value = '';
      displayVenues(allVenues);
    });
    document.getElementById('searchVenue')?.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') applyFilters();
    });
  }

  function populateFilters() {
    const cityEl = document.getElementById('filterCity');
    if (cityEl) {
      render(cityEl, [
        el('option', { value: '' }, 'All cities'),
        ...cities.map(c => el('option', { value: c.id }, `${c.name}, ${c.province}`)),
      ]);
    }
    const sportEl = document.getElementById('filterSport');
    if (sportEl) {
      render(sportEl, [
        el('option', { value: '' }, 'All sports'),
        ...sports.map(s => el('option', { value: s.id }, `${s.icon || ''} ${s.name}`.trim())),
      ]);
    }
  }

  async function loadVenues() {
    const list = document.getElementById('venuesList');
    if (!list) return;
    render(list, el('p', { class: 'loading' }, 'Loading venues...'));

    try {
      // Pull verified venues + their courts + court_sports (for sport filtering)
      const { data, error } = await client
        .from('venues')
        .select(`
          id, slug, name, description, address, area, latitude, longitude,
          cover_image_url, rating, review_count, booking_count,
          city:cities(id, name, province),
          courts(
            id, name, is_active,
            court_sports(sport:sports(id, slug, name, icon)),
            pricing_rules(price_per_hour)
          )
        `)
        .eq('status', 'verified')
        .order('booking_count', { ascending: false });

      if (error) throw error;
      allVenues = (data || []).map(enhanceVenue);
      displayVenues(allVenues);
    } catch (err) {
      console.error(err);
      render(list, el('p', { class: 'error' },
        'Could not load venues. Please refresh.'));
    }
  }

  function enhanceVenue(v) {
    // Extract minimum price across all courts/rules
    let minPrice = Infinity;
    const sportSet = new Set();
    (v.courts || []).filter(c => c.is_active).forEach(c => {
      (c.court_sports || []).forEach(cs => {
        if (cs.sport) sportSet.add(cs.sport.id);
      });
      (c.pricing_rules || []).forEach(r => {
        if (r.price_per_hour < minPrice) minPrice = r.price_per_hour;
      });
    });
    v._minPrice = minPrice === Infinity ? null : Number(minPrice);
    v._sportIds = Array.from(sportSet);
    v._activeCourtCount = (v.courts || []).filter(c => c.is_active).length;
    return v;
  }

  function displayVenues(venues) {
    const list = document.getElementById('venuesList');
    const noResults = document.getElementById('noResults');
    if (!list) return;

    if (!venues || venues.length === 0) {
      render(list, null);
      if (noResults) noResults.style.display = 'block';
      return;
    }
    if (noResults) noResults.style.display = 'none';
    render(list, venues.map(venueCard));
  }

  function venueCard(v) {
    const sportBadges = (v._sportIds || []).slice(0, 4).map(sid => {
      const s = sports.find(x => x.id === sid);
      if (!s) return null;
      return el('span', { class: 'sport-badge' }, [s.icon || '', ' ', s.name]);
    }).filter(Boolean);

    return el('a', {
      class: 'venue-card',
      href: `venue.html?id=${encodeURIComponent(v.id)}`,
    }, [
      el('img', {
        class: 'venue-cover',
        src: safeImageUrl(v.cover_image_url),
        alt: v.name,
        loading: 'lazy',
        onerror: (e) => { e.target.src = 'https://placehold.co/600x400?text=No+Image'; },
      }),
      el('div', { class: 'venue-body' }, [
        el('h3', { class: 'venue-name' }, v.name),
        el('p', { class: 'venue-location' }, [
          '📍 ', v.area ? `${v.area}, ` : '', v.city?.name || '',
        ]),
        el('div', { class: 'venue-sports' }, sportBadges),
        el('div', { class: 'venue-meta' }, [
          v._minPrice != null
            ? el('span', { class: 'venue-price' }, ['from ', formatPKR(v._minPrice), '/hr'])
            : null,
          el('span', { class: 'venue-courts' }, `${v._activeCourtCount} court${v._activeCourtCount === 1 ? '' : 's'}`),
          v.rating > 0
            ? el('span', { class: 'venue-rating' }, `⭐ ${v.rating} (${v.review_count})`)
            : null,
        ]),
      ]),
    ]);
  }

  function applyFilters() {
    const search = (document.getElementById('searchVenue')?.value || '').toLowerCase().trim();
    const cityId = document.getElementById('filterCity')?.value;
    const sportId = document.getElementById('filterSport')?.value;
    const priceRange = document.getElementById('filterPrice')?.value;

    let filtered = allVenues;
    if (search) {
      filtered = filtered.filter(v =>
        v.name.toLowerCase().includes(search) ||
        (v.area || '').toLowerCase().includes(search) ||
        (v.address || '').toLowerCase().includes(search)
      );
    }
    if (cityId) filtered = filtered.filter(v => String(v.city?.id) === String(cityId));
    if (sportId) filtered = filtered.filter(v => (v._sportIds || []).map(String).includes(String(sportId)));
    if (priceRange) {
      if (priceRange === '5000+') {
        filtered = filtered.filter(v => v._minPrice != null && v._minPrice >= 5000);
      } else {
        const [min, max] = priceRange.split('-').map(Number);
        if (!isNaN(min) && !isNaN(max)) {
          filtered = filtered.filter(v => v._minPrice != null && v._minPrice >= min && v._minPrice <= max);
        }
      }
    }
    displayVenues(filtered);
  }

  init();
})();
