const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { env } = require("./config/env");
const { getSupabase: defaultGetSupabase } = require("./config/supabase");
const { createAuthMiddleware } = require("./middleware/auth");
const { apiLimiter } = require("./middleware/rateLimit");
const { notFoundHandler, errorHandler } = require("./middleware/errorHandler");
const { AppError } = require("./utils/errors");
const { logger } = require("./utils/logger");

const { createHealthRouter } = require("./routes/health.routes");
const { createProfileRouter } = require("./routes/profile.routes");
const { createItemsRouter } = require("./routes/items.routes");
const { createRequestsRouter } = require("./routes/requests.routes");
const { createEstimatesRouter } = require("./routes/estimates.routes");
const { createJobsRouter } = require("./routes/jobs.routes");
const { createMessagesRouter } = require("./routes/messages.routes");
const { createNotificationsRouter } = require("./routes/notifications.routes");
const { createPaymentsRouter } = require("./routes/payments.routes");
const { createReviewsRouter } = require("./routes/reviews.routes");
const { createAnalyticsRouter } = require("./routes/analytics.routes");
const { createAiRouter } = require("./routes/ai.routes");

function createApp({ getSupabase = defaultGetSupabase } = {}) {
  const app = express();

  app.set("trust proxy", 1);

  // Security headers
  app.use(helmet());

  // Strict CORS allowlist
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true); // curl / server-to-server / healthchecks
        const normalized = origin.replace(/\/+$/, "");
        if (env.allowedOrigins.includes(normalized)) {
          return callback(null, true);
        }
        return callback(
          new AppError(
            403,
            `Origin not allowed by CORS: ${origin}`,
            "CORS_FORBIDDEN"
          )
        );
      },
      credentials: true,
    })
  );

  // Bounded body size
  app.use(express.json({ limit: "1mb" }));

  // Structured request logging (skips headers/tokens)
  app.use((req, res, next) => {
    const start = Date.now();
    res.on("finish", () => {
      logger.info("http_request", {
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Date.now() - start,
      });
    });
    next();
  });

  // Global rate limit on /api
  app.use("/api", apiLimiter);

  const auth = createAuthMiddleware(getSupabase);
  const deps = { ...auth, getSupabase };

  // Mount API routes
  app.use("/api", createHealthRouter(getSupabase));
  app.use("/api", createProfileRouter(deps));
  app.use("/api", createItemsRouter(deps));
  app.use("/api", createRequestsRouter(deps));
  app.use("/api", createEstimatesRouter(deps));
  app.use("/api", createJobsRouter(deps));
  app.use("/api", createMessagesRouter(deps));
  app.use("/api", createNotificationsRouter(deps));
  app.use("/api", createPaymentsRouter(deps));
  app.use("/api", createReviewsRouter(deps));
  app.use("/api", createAnalyticsRouter(deps));
  app.use("/api", createAiRouter(deps));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
