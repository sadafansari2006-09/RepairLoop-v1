import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useApp } from "../context/useApp";
import Button from "../components/Button";
import { supabase } from "../lib/supabase";

export default function Register() {
  const { refreshProfile, showToast } = useApp();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const initialRole = searchParams.get("role") === "repairer" ? "repairer" : "customer";
  const [role, setRole] = useState(initialRole);
  const [name, setName] = useState("");
  const [shopName, setShopName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setError("");
    setSuccess("");

    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      setLoading(false);
      return;
    }

    try {
      const profileRole = role === "repairer" ? "repairer" : "owner";
      const { data, error: signUpError } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            name: name.trim(),
            role: profileRole,
            shop_name: role === "repairer" ? shopName.trim() : "",
          },
        },
      });

      if (signUpError) throw signUpError;
      if (!data.user) throw new Error("Account could not be created.");

      // Profile is created server-side by the `on_auth_user_created` database trigger
      // using raw_user_meta_data so clients cannot escalate roles via direct INSERT.
      if (data.session) {
        await refreshProfile();
        showToast("Account created! Welcome to RepairLoop.", "success");
        navigate(role === "repairer" ? "/repairer/dashboard" : "/dashboard", { replace: true });
      } else {
        setSuccess(
          "Account created! Please check your email inbox to confirm your address before logging in."
        );
      }
    } catch (err) {
      setError(err.message || "Registration failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-form">
      <Link to="/" className="brand">RepairLoop</Link>
      <h2>Create your account</h2>
      <p style={{ color: "var(--bark-soft)", marginBottom: 32 }}>
        Repair more, replace less — join as an item owner or repair specialist.
      </p>

      <form onSubmit={handleSubmit}>
        <div className="form-group">
          <label className="form-label" htmlFor="reg-role">I want to join as</label>
          <select
            id="reg-role"
            className="form-select"
            value={role}
            onChange={(e) => setRole(e.target.value)}
          >
            <option value="customer">A customer with items to repair</option>
            <option value="repairer">A repair professional / workshop</option>
          </select>
        </div>

        <div className="form-group">
          <label className="form-label" htmlFor="reg-name">Full name</label>
          <input
            id="reg-name"
            className="form-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your full name"
            required
          />
        </div>

        {role === "repairer" && (
          <div className="form-group">
            <label className="form-label" htmlFor="reg-shop">Workshop / business name (optional)</label>
            <input
              id="reg-shop"
              className="form-input"
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              placeholder="e.g. Shah & Sons Repairs"
            />
          </div>
        )}

        <div className="form-group">
          <label className="form-label" htmlFor="reg-email">Email</label>
          <input
            id="reg-email"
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
          <label className="form-label" htmlFor="reg-password">Password</label>
          <input
            id="reg-password"
            className="form-input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="At least 6 characters"
            autoComplete="new-password"
            minLength={6}
            required
          />
        </div>

        {error && <div className="rl-alert rl-alert-error" role="alert">{error}</div>}
        {success && <div className="rl-alert rl-alert-success" role="status">{success}</div>}

        <Button type="submit" variant="primary" block disabled={loading}>
          {loading ? "Creating account..." : "Create account"}
        </Button>
      </form>

      <div className="auth-switch">
        Already have an account? <Link to="/login">Log in</Link>
      </div>
    </div>
  );
}
