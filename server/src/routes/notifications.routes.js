const express = require("express");
const { asyncHandler, AppError, isMissingRelationError } = require("../utils/errors");

function createNotificationsRouter({ requireAuth }) {
  const router = express.Router();

  router.get(
    "/notifications",
    requireAuth,
    asyncHandler(async (req, res) => {
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
      const { data, error } = await req.supabase
        .from("notifications")
        .select("*")
        .eq("user_id", req.user.id)
        .order("created_at", { ascending: false })
        .limit(limit);

      if (error) {
        if (isMissingRelationError(error)) {
          return res.json({
            success: true,
            notifications: [],
            unreadCount: 0,
            migrationRequired: true,
          });
        }
        throw new AppError(500, "Failed to load notifications.", "DB_ERROR");
      }

      const notifications = data || [];
      const unreadCount = notifications.filter((n) => !n.is_read).length;

      res.json({ success: true, notifications, unreadCount });
    })
  );

  router.patch(
    "/notifications/read-all",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { error } = await req.supabase
        .from("notifications")
        .update({ is_read: true })
        .eq("user_id", req.user.id)
        .eq("is_read", false);

      if (error && !isMissingRelationError(error)) {
        throw new AppError(500, "Failed to update notifications.", "DB_ERROR");
      }
      res.json({ success: true });
    })
  );

  router.patch(
    "/notifications/:id/read",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { data, error } = await req.supabase
        .from("notifications")
        .update({ is_read: true })
        .eq("id", id)
        .eq("user_id", req.user.id)
        .select()
        .maybeSingle();

      if (error && !isMissingRelationError(error)) {
        throw new AppError(500, "Failed to mark notification read.", "DB_ERROR");
      }
      res.json({ success: true, notification: data || null });
    })
  );

  return router;
}

module.exports = { createNotificationsRouter };
