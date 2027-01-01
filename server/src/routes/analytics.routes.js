const express = require("express");
const { asyncHandler, AppError } = require("../utils/errors");
const { ESTIMATED_CATEGORY_WEIGHT_KG } = require("../utils/constants");

function createAnalyticsRouter({ requireAuth }) {
  const router = express.Router();

  // Sustainability Impact & Spending Analytics (built from real DB rows only!)
  router.get(
    "/analytics/sustainability",
    requireAuth,
    asyncHandler(async (req, res) => {
      const rangeDays = Number(req.query.rangeDays) || 0; // 0 = all time
      const roleColumn = req.user.role === "repairer" ? "repairer_id" : "owner_id";

      let jobsQuery = req.supabase
        .from("repair_jobs")
        .select("*")
        .eq(roleColumn, req.user.id)
        .eq("status", "completed")
        .order("created_at", { ascending: true });

      if (rangeDays > 0) {
        const since = new Date(Date.now() - rangeDays * 86400000).toISOString();
        jobsQuery = jobsQuery.gte("created_at", since);
      }

      const { data: jobs, error: jErr } = await jobsQuery;
      if (jErr) throw new AppError(500, "Failed to load analytics data.", "DB_ERROR");

      const completedJobs = jobs || [];
      const requestIds = [...new Set(completedJobs.map((j) => j.request_id))];

      const [{ data: requests }, { data: estimates }] = await Promise.all([
        requestIds.length
          ? req.supabase.from("repair_requests").select("id, item_id, created_at").in("id", requestIds)
          : { data: [] },
        requestIds.length
          ? req.supabase
              .from("estimates")
              .select("request_id, amount, status")
              .eq("status", "accepted")
              .in("request_id", requestIds)
          : { data: [] },
      ]);

      const itemIds = [...new Set((requests || []).map((r) => r.item_id).filter(Boolean))];
      const { data: items } = itemIds.length
        ? await req.supabase.from("items").select("*").in("id", itemIds)
        : { data: [] };

      const categoryMap = {};
      const monthMap = {};
      let totalRepairSpend = 0;
      let totalReplacementValueKnown = 0;
      let moneySavedKnown = 0;
      let itemsWithReplacementValue = 0;
      let wasteAvoidedMeasuredKg = 0;
      let wasteAvoidedEstimatedKg = 0;
      let itemsWithExplicitWeight = 0;

      for (const job of completedJobs) {
        const reqRow = (requests || []).find((r) => r.id === job.request_id);
        const item = (items || []).find((i) => i.id === reqRow?.item_id);
        const est = (estimates || []).find((e) => e.request_id === job.request_id);
        const category = item?.category || "Other";
        const cost = Number(job.agreed_amount ?? est?.amount ?? 0);

        totalRepairSpend += cost;

        // Only calculate money saved when a user-provided replacement/purchase value exists!
        if (item?.estimated_value != null && Number(item.estimated_value) > 0) {
          const val = Number(item.estimated_value);
          totalReplacementValueKnown += val;
          moneySavedKnown += Math.max(0, val - cost);
          itemsWithReplacementValue += 1;
        }

        // Track explicit vs reference-category estimated weight separately (full honesty!)
        if (item?.estimated_weight_kg != null && Number(item.estimated_weight_kg) > 0) {
          wasteAvoidedMeasuredKg += Number(item.estimated_weight_kg);
          itemsWithExplicitWeight += 1;
        } else {
          wasteAvoidedEstimatedKg += ESTIMATED_CATEGORY_WEIGHT_KG[category] ?? 1.5;
        }

        if (!categoryMap[category]) {
          categoryMap[category] = { category, count: 0, spend: 0 };
        }
        categoryMap[category].count += 1;
        categoryMap[category].spend += cost;

        const dt = new Date(job.completed_at || job.created_at);
        const monthKey = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
        const monthLabel = dt.toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
        if (!monthMap[monthKey]) {
          monthMap[monthKey] = { key: monthKey, month: monthLabel, repairs: 0, spend: 0 };
        }
        monthMap[monthKey].repairs += 1;
        monthMap[monthKey].spend += cost;
      }

      const monthlyActivity = Object.values(monthMap).sort((a, b) => a.key.localeCompare(b.key));
      const byCategory = Object.values(categoryMap).sort((a, b) => b.count - a.count);

      res.json({
        success: true,
        summary: {
          totalCompletedRepairs: completedJobs.length,
          totalRepairSpend: Math.round(totalRepairSpend),
          estimatedMoneySaved:
            itemsWithReplacementValue > 0 ? Math.round(moneySavedKnown) : null,
          totalReplacementValueKnown: Math.round(totalReplacementValueKnown),
          itemsWithReplacementValue,
          estimatedWasteAvoidedKg: Math.round((wasteAvoidedMeasuredKg + wasteAvoidedEstimatedKg) * 10) / 10,
          measuredWeightKg: Math.round(wasteAvoidedMeasuredKg * 10) / 10,
          categoryFallbackWeightKg: Math.round(wasteAvoidedEstimatedKg * 10) / 10,
          itemsWithExplicitWeight,
        },
        byCategory,
        monthlyActivity,
        methodology: {
          moneySaved:
            "Computed ONLY for items where the owner supplied an estimated purchase/replacement value: max(0, estimated_value - agreed_repair_cost). No guessed savings are added.",
          wasteAvoided:
            "Combines owner-supplied item weights with conservative lower-bound category reference masses (Electronics 1.5 kg, Appliances 6.5 kg, Bicycle 13 kg, Furniture 12 kg, Camera 0.7 kg, Clothing 0.6 kg, Other 1.5 kg). Always labeled as estimated.",
          carbonClaims:
            "Exact CO2e savings are intentionally omitted because lifecycle emission factors vary widely by brand, region, and energy mix.",
        },
      });
    })
  );

  return router;
}

module.exports = { createAnalyticsRouter };
