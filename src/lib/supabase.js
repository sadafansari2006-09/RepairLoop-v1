import { createClient } from "@supabase/supabase-js";
import { validateSupabaseEnv } from "./envValidation";

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || "").trim();

// NOTE: Only the public anon/publishable key is ever used in frontend code.
// Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.local or Render env vars.
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || "").trim();

const configErrors = validateSupabaseEnv(
  {
    VITE_SUPABASE_URL: supabaseUrl,
    VITE_SUPABASE_ANON_KEY: supabaseAnonKey,
  },
  { isProduction: import.meta.env.PROD }
);

if (configErrors.length > 0) {
  const message = `Invalid Supabase frontend configuration:\n- ${configErrors.join("\n- ")}`;
  if (import.meta.env.PROD) {
    throw new Error(message);
  }
  console.warn(message);
}

export const isSupabaseConfigured = configErrors.length === 0;

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;
