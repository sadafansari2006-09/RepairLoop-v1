const { env, validateBackendEnv } = require("./config/env");
const { createApp } = require("./app");
const { logger } = require("./utils/logger");

const envCheck = validateBackendEnv(env);
if (!envCheck.valid) {
  logger.error("invalid_environment", {
    nodeEnv: env.nodeEnv,
    errors: envCheck.errors,
  });
  if (env.isProd) {
    process.exit(1);
  }
}

const app = createApp();

app.listen(env.port, "0.0.0.0", () => {
  logger.info("server_started", {
    port: env.port,
    nodeEnv: env.nodeEnv,
  });
});
