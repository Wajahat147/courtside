-- ============================================================================
-- FINAL DATA MIGRATION: MYSQL V1 -> SUPABASE V2
-- This script maps your specific MySQL dump data to the new schema.
-- ============================================================================

-- 1. Create temporary tables for your MySQL data
CREATE TEMP TABLE v1_ground (
  Ground_ID int,
  Ground_Name text,
  Location text,
  Capacity int,
  Surface_Type text,
  Status text
);

CREATE TEMP TABLE v1_ground_manager (
  Manager_ID int,
  Full_Name text,
  Phone text,
  Ground_ID int,
  Hire_Date date
);

CREATE TEMP TABLE v1_player (
  Player_ID int,
  Full_Name text,
  Phone text,
  Email text,
  CNIC text,
  Date_of_Birth date,
  City text
);

CREATE TEMP TABLE v1_reservation (
  Reservation_ID int,
  Player_ID int,
  Ground_ID int,
  Res_Date date,
  Start_Time time,
  End_Time time,
  Status text,
  Total_Amount numeric
);

-- 2. SEED DATA (Extracted from your MySQL dump)
-- Grounds
INSERT INTO v1_ground (Ground_ID, Ground_Name, Location, Capacity, Surface_Type, Status) VALUES
(1,'Ayub Park Football Arena','Ayub Park, Rawalpindi',22,'Grass','Active'),
(2,'F-9 Sports Complex','F-9 Park, Islamabad',18,'Turf','Active'),
(3,'Jinnah Sports Stadium','Liaquat Bagh, Rawalpindi',30,'Grass','Active'),
(4,'Pindi Football Ground','Saddar, Rawalpindi',14,'Artificial','Active'),
(5,'Islamabad Club Pitch','Murree Road, Islamabad',20,'Grass','Under Maintenance'),
(6,'Bahria Sports Arena','Bahria Town, Rawalpindi',16,'Turf','Active');

-- Managers
INSERT INTO v1_ground_manager (Manager_ID, Full_Name, Phone, Ground_ID, Hire_Date) VALUES
(1,'Kamran Akmal','03121111111',1,'2023-01-15'),
(2,'Shoaib Malik','03122222222',2,'2022-06-20'),
(3,'Junaid Jamshed','03123333333',3,'2024-03-10'),
(4,'Waseem Akram','03124444444',4,'2023-09-05'),
(5,'Rashid Latif','03125555555',5,'2024-01-12'),
(6,'Misbah Ul Haq','03126666666',6,'2023-11-30');

-- Players (partial list for mapping)
INSERT INTO v1_player (Player_ID, Full_Name, Phone, Email, CNIC, City) VALUES
(1,'Ahmed Raza','03001234567','ahmed.raza@gmail.com','37405-1234567-1','Rawalpindi'),
(2,'Bilal Khan','03015551212','bilal.khan@yahoo.com','61101-7654321-3','Islamabad'),
(3,'Hassan Ali','03227778899','hassan.ali@gmail.com','37405-1111222-5','Rawalpindi');

-- 3. MIGRATE DATA TO V2
-- NOTE: We assume you have at least one valid user in auth.users to act as the owner/placeholder.
-- Change this UUID to your actual admin/owner UUID.
DO $$
DECLARE
  v_placeholder_user_id uuid := (SELECT id FROM auth.users LIMIT 1);
  v_football_id smallint := (SELECT id FROM sports WHERE slug = 'football');
BEGIN
  IF v_placeholder_user_id IS NULL THEN
    RAISE EXCEPTION 'No user found in auth.users. Please sign up at least one user first.';
  END IF;

  -- Ensure owners exist in owner_profiles
  -- We'll map v1 managers to this placeholder or you can create real ones.
  -- For this script, we'll just ensure the placeholder is an owner.
  INSERT INTO owner_profiles (user_id, full_name, phone)
  VALUES (v_placeholder_user_id, 'System Migrator', '0000000000')
  ON CONFLICT DO NOTHING;

  -- Migrate Grounds to Venues
  INSERT INTO venues (owner_id, name, city_id, address, status)
  SELECT 
    v_placeholder_user_id,
    v1.Ground_Name,
    (SELECT id FROM cities WHERE name ILIKE '%' || v1.City_Name || '%' LIMIT 1),
    v1.Location,
    'verified'
  FROM (
    SELECT Ground_Name, Location, CASE WHEN Location ILIKE '%Islamabad%' THEN 'Islamabad' ELSE 'Rawalpindi' END as City_Name FROM v1_ground
  ) v1;

  -- Migrate Grounds to Courts
  INSERT INTO courts (venue_id, name, surface, capacity, is_active)
  SELECT 
    v.id,
    'Main Court',
    CASE 
      WHEN LOWER(v1.Surface_Type) = 'artificial' THEN 'astroturf'
      ELSE LOWER(v1.Surface_Type) 
    END,
    v1.Capacity,
    TRUE
  FROM venues v
  JOIN v1_ground v1 ON v.name = v1.Ground_Name;

  -- Link Courts to Football
  INSERT INTO court_sports (court_id, sport_id)
  SELECT c.id, v_football_id
  FROM courts c;

  -- Migrate Reservations to Bookings
  -- Since v2 bookings require a real user_id, we use the placeholder.
  -- In production, you would map v1_player.Email to auth.users.email.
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
    v_football_id,
    v_placeholder_user_id,
    tstzrange(
      (v1.Res_Date::text || ' ' || v1.Start_Time::text)::timestamptz AT TIME ZONE 'Asia/Karachi',
      (v1.Res_Date::text || ' ' || v1.End_Time::text)::timestamptz AT TIME ZONE 'Asia/Karachi'
    ),
    p1.Full_Name,
    p1.Phone,
    v1.Total_Amount,
    3000, -- Default rate if unknown
    EXTRACT(EPOCH FROM (v1.End_Time - v1.Start_Time)) / 60,
    CASE 
      WHEN v1.Status = 'Confirmed' THEN 'confirmed'
      WHEN v1.Status = 'Completed' THEN 'completed'
      WHEN v1.Status = 'Cancelled' THEN 'cancelled'
      ELSE 'pending_verification'
    END
  FROM v1_reservation v1
  JOIN v1_ground g1 ON v1.Ground_ID = g1.Ground_ID
  JOIN v1_player p1 ON v1.Player_ID = p1.Player_ID
  JOIN venues v2 ON v2.name = g1.Ground_Name
  JOIN courts c ON c.venue_id = v2.id;

END $$;

-- CLEANUP
DROP TABLE v1_ground;
DROP TABLE v1_ground_manager;
DROP TABLE v1_player;
DROP TABLE v1_reservation;
