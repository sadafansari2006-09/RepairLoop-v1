const express = require("express");
const { asyncHandler } = require("../utils/errors");
const { isRazorpayConfigured, isAiConfigured } = require("../config/env");

function createHealthRouter(getSupabase) {
  const router = express.Router();

  router.get("/health", (req, res) => {
    res.json({
      success: true,
      message: "RepairLoop backend is running.",
      timestamp: new Date().toISOString(),
      integrations: {
        razorpayTestMode: isRazorpayConfigured(),
        aiAssistant: isAiConfigured(),
      },
    });
  });

  // Safe connectivity check: NEVER returns user rows or PII
  router.get(
    "/test-supabase",
    asyncHandler(async (req, res) => {
      const supabase = getSupabase();
      const { error } = await supabase
        .from("profiles")
        .select("id", { count: "exact", head: true });

      if (error) {
        return res.status(503).json({
          success: false,
          message: "Supabase connectivity check failed.",
        });
      }

      res.json({
        success: true,
        message: "Supabase connection successful.",
      });
    })
  );

  return router;
}

module.exports = { createHealthRouter };
