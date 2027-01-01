import { createClient } from "@supabase/supabase-js";

const supabaseUrl =
  import.meta.env.VITE_SUPABASE_URL ||
  "https://glfaoyzekgkjieipmuce.supabase.co";

// NOTE: Only the public anon/publishable key is ever used in frontend code.
// Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env / Vercel env vars.
const supabaseAnonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  "sb_publishable_2WGu7Qfn37RtQrml6HSk4A_dJVNT8JY";

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
