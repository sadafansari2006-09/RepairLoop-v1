import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useApp } from "../context/useApp";
import Button from "../components/Button";
import { supabase } from "../lib/supabase";

export default function Login() {
  const { refreshProfile, showToast } = useApp();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setError("");

    try {
      const { data, error: loginError } =
        await supabase.auth.signInWithPassword({ email, password });

      if (loginError) throw loginError;
      if (!data.user) throw new Error("Login failed. User not found.");

      const profile = await refreshProfile();
      const userRole = profile?.role === "repairer" ? "repairer" : "customer";
      const target =
        location.state?.from ||
        (userRole === "repairer" ? "/repairer/dashboard" : "/dashboard");

      showToast(`Welcome back${profile?.name ? `, ${profile.name.split(" ")[0]}` : ""}!`, "success");
      navigate(target, { replace: true });
    } catch (err) {
      setError(
        err.message || "Login failed. Please check your email and password."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-form">
      <Link to="/" className="brand">RepairLoop</Link>
      <h2>Welcome back</h2>
      <p style={{ color: "var(--bark-soft)", marginBottom: 32 }}>
        Log in to manage your items, quotations, and repairs.
      </p>

      <form onSubmit={handleSubmit}>
        <div className="form-group">
          <label className="form-label" htmlFor="login-email">Email</label>
          <input
            id="login-email"
            className="form-input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            autoComplete="email"
            required
          />
        </div>

        <div className="form-group">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <label className="form-label" htmlFor="login-password" style={{ marginBottom: 8 }}>Password</label>
            <Link to="/forgot-password" style={{ fontSize: "0.82rem", color: "var(--clay-dark)", marginBottom: 8 }}>
              Forgot password?
            </Link>
          </div>
          <input
            id="login-password"
            className="form-input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            autoComplete="current-password"
            required
          />
        </div>

        {error && (
          <div className="rl-alert rl-alert-error" role="alert">
            {error}
          </div>
        )}

        <Button type="submit" variant="primary" block disabled={loading}>
          {loading ? "Logging in..." : "Log in"}
        </Button>
      </form>

      <div className="auth-switch">
        New to RepairLoop? <Link to="/register">Create an account</Link>
      </div>
    </div>
  );
}
