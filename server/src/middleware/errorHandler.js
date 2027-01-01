const { logger } = require("../utils/logger");
const { env } = require("../config/env");

const notFoundHandler = (req, res) => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
    code: "NOT_FOUND",
  });
};

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  const statusCode = err.statusCode || 500;
  const code = err.code || "INTERNAL_ERROR";

  logger.error("request_error", {
    method: req.method,
    path: req.originalUrl,
    statusCode,
    code,
    error: err.message,
  });

  // Never leak internal error details on 5xx in production
  const message =
    statusCode >= 500 && env.isProd
      ? "An unexpected server error occurred."
      : err.message || "Request failed.";

  res.status(statusCode).json({
    success: false,
    message,
    code,
    ...(err.details ? { details: err.details } : {}),
  });
};

module.exports = { notFoundHandler, errorHandler };
