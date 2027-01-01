const { isMissingRelationError } = require("../utils/errors");
const { logger } = require("../utils/logger");

async function recordStatusHistory(supabase, entry) {
  try {
    const {
      requestId,
      jobId = null,
      previousStatus = null,
      newStatus,
      changedBy = null,
      notes = null,
    } = entry;

    if (!requestId || !newStatus) return null;

    const { data, error } = await supabase
      .from("repair_status_history")
      .insert([
        {
          request_id: requestId,
          job_id: jobId,
          previous_status: previousStatus,
          new_status: newStatus,
          changed_by: changedBy,
          notes,
        },
      ])
      .select()
      .maybeSingle();

    if (error) {
      if (isMissingRelationError(error)) {
        logger.warn("status_history_table_missing", { requestId, newStatus });
        return null;
      }
      logger.error("status_history_insert_failed", { error: error.message });
      return null;
    }

    return data;
  } catch (err) {
    logger.error("status_history_exception", { error: err.message });
    return null;
  }
}

module.exports = { recordStatusHistory };
