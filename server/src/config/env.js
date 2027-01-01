const dotenv = require("dotenv");

dotenv.config();

const parseOrigins = (value) => {
  const defaults = [
    "http://localhost:5173",
    "http://localhost:4173",
    "http://127.0.0.1:5173",
    "https://repairloop-frontend.onrender.com",
  ];

  if (!value) return defaults;

  const extra = value
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  return [...new Set([...defaults, ...extra])];
};

const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || "development",
  isProd: process.env.NODE_ENV === "production",
  supabaseUrl: process.env.SUPABASE_URL || "",
  // Supports standard SUPABASE_SERVICE_ROLE_KEY as well as existing SUPABASE_SECRET_KEY
  supabaseServiceKey:
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    "",
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY || "",
  allowedOrigins: parseOrigins(process.env.FRONTEND_URL),
  razorpayKeyId: process.env.RAZORPAY_KEY_ID || "",
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET || "",
  aiApiKey: process.env.AI_API_KEY || "",
  aiModel: process.env.AI_MODEL || "gemini-2.5-flash",
};

const isRazorpayConfigured = () =>
  Boolean(env.razorpayKeyId && env.razorpayKeySecret);

const isAiConfigured = () => Boolean(env.aiApiKey);

module.exports = { env, isRazorpayConfigured, isAiConfigured };
