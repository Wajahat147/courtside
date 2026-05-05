# Courtside Migration Guide (v1 → v2)

This guide walks you through deploying the multi-sport Courtside platform on Supabase. Plan for a few hours of careful work the first time you do this. **Do this on a fresh Supabase project**, not on top of v1 — v2's schema is structurally different (venues + courts split, custom time ranges, real owner accounts, multi-sport) and a clean install is faster than migrating.

If you have real v1 data, see the appendix at the bottom for a rough import strategy. For a class-project rebuild with no production data, just use a new project.

---

## What's in this package

```
courtside-v2/
├── sql/
│   └── 01-schema.sql               # The whole schema, RLS, triggers, helpers
├── edge-functions/
│   ├── _shared.ts                  # Shared utils
│   ├── send-otp.ts                 # OTP send
│   ├── verify-otp.ts               # OTP verify
│   ├── create-booking.ts           # Create a booking (auth required)
│   ├── create-venue.ts             # Create venue + courts + pricing rules
│   ├── get-availability.ts         # Public — returns booked slots
│   └── get-price-quote.ts          # Pre-booking price preview
├── html/                           # 9 HTML pages
├── js/
│   ├── courtside-env.js            # Edit this with your keys
│   ├── courtside-utils.js          # Shared client utilities
│   ├── availability-calendar.js    # Custom calendar component
│   ├── availability-calendar.css   # Calendar styles
│   ├── venues.js                   # Browse venues
│   ├── venue-detail.js             # Single venue page
│   ├── book.js                     # Booking flow
│   ├── my-bookings.js              # User's bookings
│   ├── auth.js                     # Login/signup
│   ├── owner-dashboard.js          # Owner manages venues
│   ├── owner-create-venue.js       # Multi-step venue submission
│   └── admin.js                    # Admin panel
├── css/
│   └── courtside.css               # Main stylesheet
└── docs/
    └── MIGRATION_GUIDE.md          # This file
```

---

## Phase 1 — Create the Supabase project

1. Go to https://supabase.com/dashboard → **New project**.
2. Pick the region closest to Pakistan (Singapore is good).
3. Set a strong database password and **save it somewhere**.
4. Wait ~2 minutes for provisioning.

Get these from **Settings → API**:
- `Project URL` (looks like `https://abcdef.supabase.co`)
- `anon public` key
- `service_role` key (keep this secret, server-side only)

---

## Phase 2 — Run the schema

1. In Supabase: **SQL Editor → New query**.
2. Copy the entire contents of `sql/01-schema.sql` and paste.
3. Click **Run**.

You should see `Success. No rows returned`. Verify by checking **Database → Tables**:
- You should have 11 new tables: admin_users, cities, sports, owner_profiles, venues, courts, court_sports, pricing_rules, bookings, reviews, otp_verifications.
- `cities` should have 12 rows seeded (Islamabad, Rawalpindi, etc.).
- `sports` should have 10 rows seeded.

If you see errors about `btree_gist` extension, your project may need it explicitly enabled. Run separately:
```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;
```
Then re-run the schema.

---

## Phase 3 — Storage buckets

In Supabase: **Storage → Create bucket**.

1. **`venue-photos`** — Public bucket
   - Toggle **Public bucket** ON
   - Used for venue cover images and gallery
2. **`payment-proofs`** — Private bucket
   - Leave **Public bucket** OFF
   - Used for users' payment screenshots
   - Add this RLS policy via **Storage → Policies → payment-proofs**:

```sql
-- Users can upload to their own folder
CREATE POLICY "Users upload own payment proofs"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'payment-proofs'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

-- Users can read their own files
CREATE POLICY "Users read own payment proofs"
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'payment-proofs'
  AND (storage.foldername(name))[1] = auth.uid()::text
);
```

For owner/admin access to payment proofs, the client uses signed URLs (already implemented in my-bookings.js).

---

## Phase 4 — Edge Function secrets

In Supabase: **Project Settings → Edge Functions → Secrets**. Add:

| Secret | Value |
|---|---|
| `RESEND_API_KEY` | (from https://resend.com — free tier is fine for early testing) |
| `OTP_FROM_EMAIL` | `onboarding@resend.dev` (default sender) or your verified domain email |
| `APP_NAME` | `Courtside` |

`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are auto-populated by Supabase — **do not** add them manually.

> **OTP without Resend:** if you skip `RESEND_API_KEY`, OTPs will be logged to the function logs only. That's fine for local development but obviously not for production.

---

## Phase 5 — Deploy Edge Functions

You need the [Supabase CLI](https://supabase.com/docs/guides/cli). Install it if you haven't:

```bash
npm i -g supabase
```

Set up your local project:

```bash
mkdir courtside-server && cd courtside-server
supabase init
supabase login    # opens browser
supabase link --project-ref YOUR-PROJECT-REF   # find this in Settings → General
```

Create the function scaffolds and copy in the code:

```bash
supabase functions new send-otp
supabase functions new verify-otp
supabase functions new create-booking
supabase functions new create-venue
supabase functions new get-availability
supabase functions new get-price-quote
```

Then for each function:

1. Copy the matching file from `edge-functions/` into `supabase/functions/<name>/index.ts`
2. **Important:** the import path is `'../_shared/utils.ts'`. Create the shared file once:
   ```bash
   mkdir -p supabase/functions/_shared
   cp /path/to/courtside-v2/edge-functions/_shared.ts supabase/functions/_shared/utils.ts
   ```

Deploy them:

```bash
supabase functions deploy send-otp
supabase functions deploy verify-otp
supabase functions deploy create-booking
supabase functions deploy create-venue
supabase functions deploy get-availability
supabase functions deploy get-price-quote
```

Verify in the Supabase dashboard under **Edge Functions** — all six should appear with green status.

---

## Automation Scripts

To make the migration easier, we've added scripts to handle the repetitive parts of the setup.

### Server Setup (Phase 5)
Instead of manual folder creation and copying, you can run the provided PowerShell script (Windows):
```powershell
.\scripts\setup-server.ps1
```
This script will:
1. Create the `courtside-server` directory.
2. Run `supabase init`.
3. Create all function scaffolds.
4. Sync the code from `edge-functions/` into the `supabase/` directory.

### Data Migration (Appendix)
If you are migrating from v1, see `sql/02-migration-v1-v2.sql` for a template SQL script to move your grounds and bookings to the new schema.

---

## Phase 6 — Configure the client

1. Open `js/courtside-env.js` and fill in:

   ```javascript
   window.COURTSIDE_ENV = {
     SUPABASE_URL: 'https://YOUR-PROJECT.supabase.co',
     SUPABASE_ANON_KEY: 'eyJhbGc...',
     APP_NAME: 'Courtside',
     PAYMENT_ACCOUNT_NUMBER: '03XX-XXXXXXX',     // Your JazzCash/SadaPay number
     PAYMENT_ACCOUNT_TITLE: 'Your name',
     PAYMENT_METHOD_NAME: 'NayaPay/SadaPay',     // or whatever you use
   };
   ```

2. The `anon` key is safe to expose — RLS policies protect everything important. The `service_role` key must NEVER be in client code.

---

## Phase 7 — Authentication setup

In Supabase: **Authentication → Providers → Email**.

- **Confirm email**: For early testing turn this OFF (signup → instant session). For production turn it ON.
- **Site URL**: set to your deployed domain (e.g. `https://courtside.pk`) or `http://localhost:3000` for local.
- **Redirect URLs**: add `https://yoursite.com/auth.html?confirmed=1`

> If email confirmation is ON and a user is signing up as an owner, the owner profile creation is queued in localStorage and applied when they confirm. See `auth.js` `onAuthStateChange` handler.

---

## Phase 8 — Create your first admin

Sign up a normal user account through the UI, then in **SQL Editor**:

```sql
-- Find your user_id
SELECT id, email FROM auth.users;

-- Make them an admin
INSERT INTO admin_users (user_id) VALUES ('paste-uuid-here');
```

This admin can now access `admin.html`, approve venue submissions, and manage cities/sports.

---

## Phase 9 — Cron jobs (recommended)

Two scheduled tasks keep the database tidy. In **SQL Editor**:

```sql
-- Enable pg_cron if not already on
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Daily at 1am: mark past confirmed bookings as completed
SELECT cron.schedule(
  'complete-past-bookings',
  '0 1 * * *',
  $$ SELECT complete_past_bookings() $$
);

-- Hourly: clean up old expired OTPs
SELECT cron.schedule(
  'cleanup-otps',
  '0 * * * *',
  $$ SELECT cleanup_expired_otps() $$
);
```

These functions are already defined in the schema. Verify with:

```sql
SELECT * FROM cron.job;
```

---

## Phase 10 — Deploy the static files

The `html/`, `js/`, and `css/` folders form the entire frontend. Pick any static host:

- **Netlify:** drag-and-drop the folder. Done.
- **Vercel:** `vercel --prod`. Done.
- **Cloudflare Pages:** connect a Git repo. Done.
- **GitHub Pages:** push the folder, enable Pages, point to root.
- **A regular shared host:** upload via FTP. Make sure `.html` files are at the web root.

> **File layout note:** the HTML files reference `js/`, `css/`, etc. as siblings. Whatever you upload, make sure the directory structure is preserved exactly:
> ```
> /index.html
> /css/courtside.css
> /js/courtside-utils.js
> ...
> ```

---

## Phase 11 — Smoke test

Walk through this on the deployed site:

1. **As a player:**
   - Sign up → confirm email → sign in
   - Browse `venues.html` (will be empty at first)
   - Cannot book yet because there are no venues
2. **As an owner:**
   - Sign out
   - Sign up via "List your venue" → confirm email → sign in
   - Go to "List a venue", fill in the form, submit
3. **As an admin:**
   - Sign in as your admin user
   - Go to `admin.html` → Pending venues
   - Approve the venue you just created
4. **Back as a player:**
   - Sign out, sign in as the player again
   - Browse → see the venue → click → see courts → "Book this court"
   - Pick a date, drag a slot, fill details, confirm
   - "My bookings" → submit payment proof
5. **Back as owner:**
   - Owner dashboard → Bookings → confirm the booking

If all those work end-to-end, you're done. 🎉

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `function "create-booking" not found` | Edge Function not deployed | Run `supabase functions deploy create-booking` |
| RLS blocks reads | User signed in but missing role row | Check `owner_profiles` / `admin_users` table |
| `bookings_no_overlap` exclusion violation | Two users booked same slot in race | This is the constraint working as designed; show conflict error to user |
| OTP email not arriving | Resend domain not verified | Use `onboarding@resend.dev` as sender for testing |
| `btree_gist must be loaded` | Extension missing | `CREATE EXTENSION btree_gist;` |
| Owner sees "Please complete your owner profile" | Profile insert failed | Check `auth.js` localStorage fallback or insert manually |

---

## Appendix: Migrating real v1 data

If you have actual data in the v1 (football-only) system you want to preserve:

1. Run the v2 schema on a **new** project (not on top of v1).
2. Export v1 data as CSV (Supabase → Database → Tables → ⋯ → Export CSV).
3. For each old `grounds` row, decide:
   - Create one `venues` row + one `courts` row (1-to-1 mapping)
   - The court's `sport_ids` is `[<id of football>]`
   - One `pricing_rules` row with `price_per_hour = old_pricePerHour`
4. For each old `bookings` row:
   - Look up the new court_id
   - Build `time_range` as `[date+startTime, date+endTime)`
   - Map `bookings.user_id` to a real auth.user (need to invite/migrate users)
5. The cleanest approach: write a SQL migration script that pulls from v1's exported CSV via `\copy` into a temp table, then `INSERT INTO venues SELECT ...`.

For most v1 deployments (a few test rows), it's faster to just re-create the data manually as the first owner submits their venue.

---

## Security recap

- ✅ Server-side OTP, hashed, single-use, time-limited
- ✅ Real Supabase Auth — no passwords in JavaScript anywhere
- ✅ RLS on every table; owners isolated to their venues; users to their bookings
- ✅ Booking overlaps physically impossible at DB level (`bookings_no_overlap` exclusion constraint)
- ✅ All client DOM rendered through safe `el()` builder — no innerHTML on user data
- ✅ All input validated server-side in Edge Functions
- ✅ Edge Functions use service-role key, never exposed to the client
- ✅ Payment proofs in private bucket with per-user folder isolation
- ✅ Admin escalation requires manual SQL (no UI path)

---

## Future work / not implemented

These were considered but deliberately skipped to keep scope manageable:

- **Online payments (Stripe/JazzCash API):** schema has `stripe_payment_intent_id` and `online_payment_status` placeholders. Implementing requires merchant accounts and webhook handling.
- **Search by location radius:** lat/lng are stored on venues; can add Haversine queries later.
- **Recurring bookings** ("book every Tuesday at 6 PM").
- **Cancellation policies / partial refunds.**
- **In-app messaging between users and owners.**
- **Push notifications** when a booking is confirmed/rejected.
- **Mobile native apps** — current client is web-only.

The schema and Edge Functions have hooks for most of these, so adding them later won't require a rewrite.
