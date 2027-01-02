import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { assertValidProductionEnv } from "./src/lib/envValidation.js";

function validateProdEnvPlugin() {
  return {
    name: "repairloop-validate-prod-env",
    config(_, { command, mode }) {
      if (command !== "build" || mode !== "production") return;
      const loaded = loadEnv(mode, globalThis.process.cwd(), "VITE_");
      const merged = {
        ...loaded,
        VITE_SUPABASE_URL:
          globalThis.process.env.VITE_SUPABASE_URL || loaded.VITE_SUPABASE_URL,
        VITE_SUPABASE_ANON_KEY:
          globalThis.process.env.VITE_SUPABASE_ANON_KEY ||
          loaded.VITE_SUPABASE_ANON_KEY,
        VITE_API_BASE_URL:
          globalThis.process.env.VITE_API_BASE_URL || loaded.VITE_API_BASE_URL,
        VITE_RAZORPAY_KEY_ID:
          globalThis.process.env.VITE_RAZORPAY_KEY_ID ||
          loaded.VITE_RAZORPAY_KEY_ID,
      };
      assertValidProductionEnv(merged);
    },
  };
}

export default defineConfig({
  plugins: [react(), validateProdEnvPlugin()],
  test: {
    environment: "happy-dom",
    globals: true,
    setupFiles: "./src/test/setup.js",
    include: ["src/**/*.{test,spec}.{js,jsx}"],
  },
});
