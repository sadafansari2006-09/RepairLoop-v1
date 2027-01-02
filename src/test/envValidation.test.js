import { describe, it, expect } from "vitest";
import {
  validateFrontendEnv,
  assertValidProductionEnv,
} from "../lib/envValidation";

const VALID_PROD_ENV = {
  VITE_SUPABASE_URL: "https://myproject123.supabase.co",
  VITE_SUPABASE_ANON_KEY: "public-anon-key-valid-length-123456",
  VITE_API_BASE_URL: "https://repairloop-v1.onrender.com",
};

describe("Production Frontend Environment Validation", () => {
  it("accepts valid HTTPS production environment variables", () => {
    const result = validateFrontendEnv(VALID_PROD_ENV, { isProduction: true });
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(() => assertValidProductionEnv(VALID_PROD_ENV)).not.toThrow();
  });

  it("rejects missing required variables", () => {
    const result = validateFrontendEnv({}, { isProduction: true });
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("VITE_SUPABASE_URL"))).toBe(true);
    expect(result.errors.some((e) => e.includes("VITE_SUPABASE_ANON_KEY"))).toBe(true);
    expect(result.errors.some((e) => e.includes("VITE_API_BASE_URL"))).toBe(true);
  });

  it("rejects placeholder Supabase URL and anon key", () => {
    const result = validateFrontendEnv(
      {
        VITE_SUPABASE_URL: "https://your-project-ref.supabase.co",
        VITE_SUPABASE_ANON_KEY: "your-supabase-anon-or-publishable-key",
        VITE_API_BASE_URL: "https://repairloop-v1.onrender.com",
      },
      { isProduction: true }
    );
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("VITE_SUPABASE_URL"))).toBe(true);
    expect(result.errors.some((e) => e.includes("VITE_SUPABASE_ANON_KEY"))).toBe(true);
  });

  it("rejects localhost and http:// URLs in production", () => {
    const result = validateFrontendEnv(
      {
        ...VALID_PROD_ENV,
        VITE_SUPABASE_URL: "http://myproject123.supabase.co",
        VITE_API_BASE_URL: "http://localhost:5000",
      },
      { isProduction: true }
    );
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("VITE_SUPABASE_URL"))).toBe(true);
    expect(result.errors.some((e) => e.includes("VITE_API_BASE_URL"))).toBe(true);
  });

  it("allows localhost API URL in development mode", () => {
    const result = validateFrontendEnv(
      {
        ...VALID_PROD_ENV,
        VITE_API_BASE_URL: "http://localhost:5000",
      },
      { isProduction: false }
    );
    expect(result.valid).toBe(true);
  });

  it("rejects Supabase secret keys, legacy service_role JWTs, and live Razorpay keys in frontend env", () => {
    const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" })).replace(/=/g, "");
    const servicePayload = btoa(JSON.stringify({ role: "service_role", ref: "synthetic" })).replace(/=/g, "");
    const serviceJwt = `${header}.${servicePayload}.signature_stub_not_real`;

    const result = validateFrontendEnv(
      {
        ...VALID_PROD_ENV,
        VITE_SUPABASE_ANON_KEY: "sb_secret_should_never_be_in_frontend",
        VITE_RAZORPAY_KEY_ID: "rzp_live_forbidden_key",
      },
      { isProduction: true }
    );
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("never a secret key"))).toBe(true);
    expect(result.errors.some((e) => e.includes("rzp_test_*"))).toBe(true);

    const jwtResult = validateFrontendEnv(
      {
        ...VALID_PROD_ENV,
        VITE_SUPABASE_ANON_KEY: serviceJwt,
      },
      { isProduction: true }
    );
    expect(jwtResult.valid).toBe(false);
    expect(jwtResult.errors.some((e) => e.includes("service_role"))).toBe(true);
    expect(jwtResult.errors.join(" ")).not.toContain(serviceJwt);
  });

  it("accepts a legacy Supabase anon JWT key", () => {
    const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" })).replace(/=/g, "");
    const anonPayload = btoa(JSON.stringify({ role: "anon", ref: "synthetic" })).replace(/=/g, "");
    const anonJwt = `${header}.${anonPayload}.signature_stub_not_real`;

    const result = validateFrontendEnv(
      {
        ...VALID_PROD_ENV,
        VITE_SUPABASE_ANON_KEY: anonJwt,
      },
      { isProduction: true }
    );
    expect(result.valid).toBe(true);
  });

  it("throws a clear error from assertValidProductionEnv when invalid", () => {
    expect(() =>
      assertValidProductionEnv({
        ...VALID_PROD_ENV,
        VITE_SUPABASE_URL: "https://your-project-ref.supabase.co",
      })
    ).toThrow(/VITE_SUPABASE_URL/);
  });
});
