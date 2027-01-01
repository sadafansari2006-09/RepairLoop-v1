const { AppError } = require("../utils/errors");

const validate = (schema, source = "body") => (req, res, next) => {
  const result = schema.safeParse(req[source]);
  if (!result.success) {
    const details = result.error.issues.map((issue) => ({
      field: issue.path.join(".") || source,
      message: issue.message,
    }));
    return next(
      new AppError(400, details[0]?.message || "Invalid request data", "VALIDATION_ERROR", details)
    );
  }
  req[source] = result.data;
  next();
};

module.exports = { validate };
