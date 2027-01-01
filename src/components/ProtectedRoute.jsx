import { Navigate, useLocation } from "react-router-dom";
import { useApp } from "../context/useApp";

export default function ProtectedRoute({ allowedRole, children }) {
  const { session, role, authLoading } = useApp();
  const location = useLocation();

  if (authLoading) {
    return (
      <div className="rl-center-loader">
        <div className="rl-spinner" aria-label="Loading session" />
        <p>Checking your session...</p>
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (allowedRole && role && role !== allowedRole) {
    const fallback = role === "repairer" ? "/repairer/dashboard" : "/dashboard";
    return <Navigate to={fallback} replace />;
  }

  return children;
}
