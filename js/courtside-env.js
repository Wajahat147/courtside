// js/courtside-env.js
// Environment configuration. NEVER commit real keys to git.

window.COURTSIDE_ENV = {
  // --- Supabase (anon key is safe to expose, RLS protects data) ---
  SUPABASE_URL: 'https://axgbvkawxseeaonktzra.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF4Z2J2a2F3eHNlZWFvbmt0enJhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjUwMjQ5MjksImV4cCI6MjA4MDYwMDkyOX0.c2r5ChRoDP6NI7uQZ5ffNFGC5jz5ib_W6j0CibO8yug',

  // --- App identity ---
  APP_NAME: 'Courtside',

  // --- Manual payment details (shown to users at checkout) ---
  // Leave blank to hide payment section ("owner will contact you" instead)
  PAYMENT_ACCOUNT_NUMBER: '',
  PAYMENT_ACCOUNT_TITLE: '',
  PAYMENT_METHOD_NAME: 'NayaPay/SadaPay',
};
