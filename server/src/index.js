const { env } = require("./config/env");
const { createApp } = require("./app");
const { logger } = require("./utils/logger");

const app = createApp();

app.listen(env.port, "0.0.0.0", () => {
  logger.info("server_started", {
    port: env.port,
    nodeEnv: env.nodeEnv,
  });
});
