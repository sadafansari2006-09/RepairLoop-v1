const PLACEHOLDER_PATTERNS = [
  /your-project-ref/i,
  /your-supabase/i,
  /your-app/i,
  /your-api/i,
  /placeholder/i,
  /changeme/i,
  /example\.com/i,
  /xxx/i,
  /<[^>]+>/,
];

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "[::1]"]);

function hasPlaceholder(value) {
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(value));
}

function getJwtRoleClaim(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const json = globalThis.atob(padded);
    const payload = JSON.parse(json);
    return typeof payload?.role === "string" ? payload.role : null;
  } catch {
    return null;
  }
}

function validateHttpsUrl(name, rawValue, { allowLocal = false } = {}) {
  const value = String(rawValue || "").trim();
  if (!value) {
    return `${name} is missing.`;
  }
  if (hasPlaceholder(value)) {
    return `${name} contains a placeholder value.`;
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return `${name} must be a valid URL.`;
  }

  if (!allowLocal && parsed.protocol !== "https:") {
    return `${name} must use https:// in production.`;
  }

  if (allowLocal && !["http:", "https:"].includes(parsed.protocol)) {
    return `${name} must use http:// or https://.`;
  }

  if (!allowLocal && LOCAL_HOSTS.has(parsed.hostname.toLowerCase())) {
    return `${name} must not point to localhost or loopback in production.`;
  }

  return null;
}

export function validateApiBaseUrl(rawValue, { isProduction = true } = {}) {
  return validateHttpsUrl("VITE_API_BASE_URL", rawValue, {
    allowLocal: !isProduction,
  });
}

export function validateSupabaseEnv(env = {}, { isProduction = true } = {}) {
  const errors = [];

  const supabaseUrlError = validateHttpsUrl(
    "VITE_SUPABASE_URL",
    env.VITE_SUPABASE_URL,
    { allowLocal: !isProduction }
  );
  if (supabaseUrlError) errors.push(supabaseUrlError);

  const anonKey = String(env.VITE_SUPABASE_ANON_KEY || "").trim();
  if (!anonKey) {
    errors.push("VITE_SUPABASE_ANON_KEY is missing.");
  } else if (hasPlaceholder(anonKey)) {
    errors.push("VITE_SUPABASE_ANON_KEY contains a placeholder value.");
  } else if (anonKey.startsWith("sb_secret_")) {
    errors.push(
      "VITE_SUPABASE_ANON_KEY must be a public anon/publishable key, never a secret key."
    );
  } else if (
    (() => {
      const role = getJwtRoleClaim(anonKey);
      return Boolean(role && role !== "anon");
    })()
  ) {
    errors.push(
      "VITE_SUPABASE_ANON_KEY must be a public anon/publishable key, never a privileged JWT role key (e.g. service_role)."
    );
  } else if (anonKey.length < 20) {
    errors.push("VITE_SUPABASE_ANON_KEY looks too short to be valid.");
  }

  return errors;
}

export function validateFrontendEnv(env = {}, { isProduction = true } = {}) {
  const errors = [...validateSupabaseEnv(env, { isProduction })];

  const apiBaseError = validateApiBaseUrl(env.VITE_API_BASE_URL, {
    isProduction,
  });
  if (apiBaseError) errors.push(apiBaseError);

  const razorpayKey = String(env.VITE_RAZORPAY_KEY_ID || "").trim();
  if (razorpayKey && razorpayKey.startsWith("rzp_live_")) {
    errors.push(
      "VITE_RAZORPAY_KEY_ID must not be a live key. Only test mode (rzp_test_*) is permitted."
    );
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function assertValidProductionEnv(env = {}) {
  const result = validateFrontendEnv(env, { isProduction: true });
  if (!result.valid) {
    throw new Error(
      `Invalid production frontend environment configuration:\n- ${result.errors.join("\n- ")}`
    );
  }
}
