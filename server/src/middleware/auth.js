const { AppError } = require("../utils/errors");
const { normalizeRole } = require("../utils/constants");

function createAuthMiddleware(getSupabase) {
  const requireAuth = async (req, res, next) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return next(new AppError(401, "Authentication required", "UNAUTHORIZED"));
      }

      const token = authHeader.slice(7).trim();
      if (!token) {
        return next(new AppError(401, "Authentication token missing", "UNAUTHORIZED"));
      }

      const supabase = getSupabase();
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser(token);

      if (userError || !user) {
        return next(
          new AppError(401, "Invalid or expired authentication token", "INVALID_TOKEN")
        );
      }

      const { data: profile } = await supabase
        .from("profiles")
        .select("id, name, email, role")
        .eq("id", user.id)
        .maybeSingle();

      req.user = {
        id: user.id,
        email: profile?.email || user.email,
        name: profile?.name || user.email?.split("@")[0] || "User",
        role: normalizeRole(profile?.role),
        rawRole: profile?.role || "owner",
      };
      req.supabase = supabase;
      next();
    } catch (err) {
      next(err);
    }
  };

  const optionalAuth = async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      req.user = null;
      req.supabase = getSupabase();
      return next();
    }
    return requireAuth(req, res, next);
  };

  const requireRole = (...allowedRoles) => {
    const normalized = allowedRoles.map(normalizeRole);
    return (req, res, next) => {
      if (!req.user) {
        return next(new AppError(401, "Authentication required", "UNAUTHORIZED"));
      }
      if (!normalized.includes(req.user.role)) {
        return next(
          new AppError(
            403,
            "You do not have permission to perform this action.",
            "FORBIDDEN"
          )
        );
      }
      next();
    };
  };

  return { requireAuth, optionalAuth, requireRole };
}

module.exports = { createAuthMiddleware };
