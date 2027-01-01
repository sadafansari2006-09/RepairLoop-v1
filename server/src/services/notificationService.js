const { isMissingRelationError } = require("../utils/errors");
const { logger } = require("../utils/logger");

async function createNotification(supabase, payload) {
  try {
    const { userId, type, title, body = null, link = null, metadata = {} } = payload;
    if (!userId || !type || !title) return null;

    const { data, error } = await supabase
      .from("notifications")
      .insert([
        {
          user_id: userId,
          type,
          title,
          body,
          link,
          metadata,
          is_read: false,
        },
      ])
      .select()
      .maybeSingle();

    if (error) {
      if (isMissingRelationError(error)) {
        logger.warn("notifications_table_missing", { type });
        return null;
      }
      logger.error("notification_insert_failed", { error: error.message, type });
      return null;
    }

    return data;
  } catch (err) {
    logger.error("notification_exception", { error: err.message });
    return null;
  }
}

module.exports = { createNotification };
