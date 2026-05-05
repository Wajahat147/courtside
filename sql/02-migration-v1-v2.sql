-- ============================================================================
-- COURTSIDE V1 TO V2 DATA MIGRATION TEMPLATE
-- Use this script as a starting point if you have v1 data to preserve.
-- This assumes you have exported your v1 tables as CSVs.
-- ============================================================================

-- 1. Create temporary tables to hold v1 data
CREATE TEMP TABLE v1_grounds (
  id int,
  name text,
  location text,
  price_per_hour numeric,
  owner_id uuid,
  city text,
  image_url text
);

CREATE TEMP TABLE v1_bookings (
  id int,
  ground_id int,
  user_id uuid,
  booking_date date,
  start_time time,
  end_time time,
  status text,
  player_name text,
  player_phone text
);

-- 2. Load your data (uncomment and adjust paths if running via psql)
-- \copy v1_grounds FROM 'grounds_v1.csv' WITH (FORMAT csv, HEADER true);
-- \copy v1_bookings FROM 'bookings_v1.csv' WITH (FORMAT csv, HEADER true);

-- 3. Migrate Grounds to Venues + Courts
-- Since v1 had a 1-to-1 ground model, we create a Venue + a Court for each.

INSERT INTO venues (owner_id, name, city_id, address, cover_image_url, status)
SELECT 
  v1.owner_id,
  v1.name,
  (SELECT id FROM cities WHERE name = v1.city LIMIT 1), -- Attempt to match city
  v1.location,
  v1.image_url,
  'verified' -- Assume old grounds are verified
FROM v1_grounds v1;

-- Now create the courts for these venues
INSERT INTO courts (venue_id, name, is_active)
SELECT 
  v2.id,
  'Main Court', -- Default name
  true
FROM venues v2
JOIN v1_grounds v1 ON v2.name = v1.name; -- Simple match for mapping

-- 4. Create default pricing rules
INSERT INTO pricing_rules (court_id, price_per_hour, priority, label)
SELECT 
  c.id,
  v1.price_per_hour,
  0,
  'Standard Rate'
FROM courts c
JOIN venues v ON c.venue_id = v.id
JOIN v1_grounds v1 ON v.name = v1.name;

-- 5. Migrate Bookings
-- v2 uses tstzrange, so we combine date + time.
-- We also need to map ground_id -> court_id.

INSERT INTO bookings (
  court_id, 
  sport_id, 
  user_id, 
  time_range, 
  player_name, 
  player_phone, 
  amount, 
  price_per_hour, 
  duration_minutes, 
  status
)
SELECT 
  c.id,
  (SELECT id FROM sports WHERE slug = 'football' LIMIT 1), -- v1 was football only
  v1.user_id,
  tstzrange(
    (v1.booking_date::text || ' ' || v1.start_time::text)::timestamptz AT TIME ZONE 'Asia/Karachi',
    (v1.booking_date::text || ' ' || v1.end_time::text)::timestamptz AT TIME ZONE 'Asia/Karachi'
  ),
  v1.player_name,
  v1.player_phone,
  (EXTRACT(EPOCH FROM (v1.end_time - v1.start_time)) / 3600) * v1.price_per_hour, -- calculated amount
  v1.price_per_hour,
  EXTRACT(EPOCH FROM (v1.end_time - v1.start_time)) / 60, -- duration in minutes
  CASE 
    WHEN v1.status = 'confirmed' THEN 'confirmed'
    WHEN v1.status = 'pending' THEN 'pending_verification'
    ELSE 'cancelled'
  END
FROM v1_bookings v1
JOIN v1_grounds g1 ON v1.ground_id = g1.id
JOIN venues v2 ON v2.name = g1.name
JOIN courts c ON c.venue_id = v2.id;

-- 6. Cleanup
-- DROP TABLE v1_grounds;
-- DROP TABLE v1_bookings;

-- NOTE: This is a template. You will need to adjust column names based on your exact v1 export.
