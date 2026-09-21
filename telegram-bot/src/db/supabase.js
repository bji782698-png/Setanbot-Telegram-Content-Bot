const { createClient } = require('@supabase/supabase-js');
const { supabaseUrl, supabaseServiceKey } = require('../config/env');

// Service-role client — bypasses RLS. The bot enforces authorization
// at the application layer (permission checks on every admin action).
const supabase = createClient(supabaseUrl, supabaseServiceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

module.exports = supabase;
