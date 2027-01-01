const express = require("express");
const { env, isAiConfigured } = require("../config/env");
const { asyncHandler, AppError } = require("../utils/errors");
const { validate } = require("../middleware/validate");
const { aiLimiter } = require("../middleware/rateLimit");
const { aiDiagnoseSchema } = require("../validators/schemas");
const { ITEM_CATEGORIES } = require("../utils/constants");

function createAiRouter({ requireAuth }) {
  const router = express.Router();

  router.get("/ai/status", (req, res) => {
    res.json({
      success: true,
      configured: isAiConfigured(),
      model: isAiConfigured() ? env.aiModel : null,
      disclaimer:
        "AI suggestions are preliminary and informational only — always rely on a qualified repair professional for diagnosis and safety.",
    });
  });

  router.post(
    "/ai/diagnose",
    requireAuth,
    aiLimiter,
    validate(aiDiagnoseSchema),
    asyncHandler(async (req, res) => {
      if (!isAiConfigured()) {
        throw new AppError(
          503,
          "AI Repair Assistant is not configured yet. Set AI_API_KEY on the backend to enable it.",
          "CONFIG_MISSING"
        );
      }

      const { description, categoryHint } = req.body;
      const prompt = [
        "You are a cautious preliminary repair triage assistant for RepairLoop.",
        `Allowed categories: ${ITEM_CATEGORIES.filter((c) => c !== "Appliance").join(", ")}.`,
        "Return STRICT JSON with keys: suggestedCategory (string), likelyIssues (array of 2-4 concise strings), professionalInspectionRecommended (boolean), inspectionReason (string), safeChecks (array of 1-3 harmless non-disassembly checks only — NEVER advise opening mains-powered devices, batteries, or dangerous repairs).",
        `Category hint: ${categoryHint || "None"}`,
        `Problem description: ${description}`,
      ].join("\n");

      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        env.aiModel
      )}:generateContent?key=${encodeURIComponent(env.aiApiKey)}`;

      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.2,
          },
        }),
      });

      if (!response.ok) {
        throw new AppError(502, "AI provider returned an error. Please try again later.", "AI_ERROR");
      }

      const data = await response.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
      let parsed;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = {
          suggestedCategory: categoryHint || "Other",
          likelyIssues: ["Could not parse structured suggestions. Please consult a repairer."],
          professionalInspectionRecommended: true,
          inspectionReason: "Professional assessment recommended.",
          safeChecks: [],
        };
      }

      res.json({
        success: true,
        aiGenerated: true,
        disclaimer:
          "Preliminary AI-generated suggestion — NOT a guaranteed diagnosis. Do not attempt unsafe or high-voltage repairs.",
        suggestion: parsed,
      });
    })
  );

  return router;
}

module.exports = { createAiRouter };
