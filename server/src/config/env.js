const dotenv = require("dotenv");

dotenv.config();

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

const PROD_DEFAULT_ORIGINS = ["https://repairloop-frontend.onrender.com"];
const DEV_DEFAULT_ORIGINS = [
  "http://localhost:5173",
  "http://localhost:4173",
  "http://127.0.0.1:5173",
  ...PROD_DEFAULT_ORIGINS,
];

const hasPlaceholder = (value) =>
  PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(String(value || "")));

const parseOrigins = (value, isProd = process.env.NODE_ENV === "production") => {
  const defaults = isProd ? [...PROD_DEFAULT_ORIGINS] : [...DEV_DEFAULT_ORIGINS];

  if (!value) return defaults;

  const extra = value
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean)
    .filter((origin) => {
      if (!isProd) return true;
      try {
        const parsed = new URL(origin);
        return !LOCAL_HOSTS.has(parsed.hostname.toLowerCase());
      } catch {
        return false;
      }
    });

  return [...new Set([...defaults, ...extra])];
};

const isProd = process.env.NODE_ENV === "production";

const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || "development",
  isProd,
  supabaseUrl: (process.env.SUPABASE_URL || "").trim(),
  // Supports standard SUPABASE_SERVICE_ROLE_KEY as well as existing SUPABASE_SECRET_KEY
  supabaseServiceKey: (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    ""
  ).trim(),
  supabaseAnonKey: (process.env.SUPABASE_ANON_KEY || "").trim(),
  allowedOrigins: parseOrigins(process.env.FRONTEND_URL, isProd),
  razorpayKeyId: (process.env.RAZORPAY_KEY_ID || "").trim(),
  razorpayKeySecret: (process.env.RAZORPAY_KEY_SECRET || "").trim(),
  aiApiKey: (process.env.AI_API_KEY || "").trim(),
  aiModel: (process.env.AI_MODEL || "gemini-2.5-flash").trim(),
};

const validateBackendEnv = (targetEnv = env) => {
  const errors = [];

  if (!targetEnv.supabaseUrl) {
    errors.push("SUPABASE_URL is missing.");
  } else if (hasPlaceholder(targetEnv.supabaseUrl)) {
    errors.push("SUPABASE_URL contains a placeholder value.");
  } else {
    try {
      const parsed = new URL(targetEnv.supabaseUrl);
      if (targetEnv.isProd && parsed.protocol !== "https:") {
        errors.push("SUPABASE_URL must use https:// in production.");
      }
      if (targetEnv.isProd && LOCAL_HOSTS.has(parsed.hostname.toLowerCase())) {
        errors.push("SUPABASE_URL must not point to localhost in production.");
      }
    } catch {
      errors.push("SUPABASE_URL must be a valid URL.");
    }
  }

  if (!targetEnv.supabaseServiceKey) {
    errors.push(
      "SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEY is missing."
    );
  } else if (hasPlaceholder(targetEnv.supabaseServiceKey)) {
    errors.push(
      "SUPABASE_SERVICE_ROLE_KEY/SUPABASE_SECRET_KEY contains a placeholder value."
    );
  }

  if (targetEnv.razorpayKeyId && targetEnv.razorpayKeyId.startsWith("rzp_live_")) {
    errors.push(
      "Live Razorpay keys (rzp_live_*) are forbidden. Use TEST MODE keys (rzp_test_*) only."
    );
  }

  if (
    (targetEnv.razorpayKeyId && !targetEnv.razorpayKeySecret) ||
    (!targetEnv.razorpayKeyId && targetEnv.razorpayKeySecret)
  ) {
    errors.push(
      "Both RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be set together."
    );
  }

  return { valid: errors.length === 0, errors };
};

const isRazorpayConfigured = () =>
  Boolean(env.razorpayKeyId && env.razorpayKeySecret);

const isAiConfigured = () => Boolean(env.aiApiKey);

module.exports = {
  env,
  parseOrigins,
  validateBackendEnv,
  isRazorpayConfigured,
  isAiConfigured,
};
