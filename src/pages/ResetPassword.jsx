import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Button from "../components/Button";
import { supabase } from "../lib/supabase";
import { useApp } from "../context/useApp";

export default function ResetPassword() {
  const navigate = useNavigate();
  const { showToast } = useApp();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const { error: updateErr } = await supabase.auth.updateUser({ password });
      if (updateErr) throw updateErr;
      showToast("Password updated successfully. Please log in.", "success");
      navigate("/login", { replace: true });
    } catch (err) {
      setError(
        err.message ||
          "Could not update password. Make sure you opened this page from your reset email link."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-form">
      <Link to="/" className="brand">RepairLoop</Link>
      <h2>Set a new password</h2>
      <p style={{ color: "var(--bark-soft)", marginBottom: 28 }}>
        Choose a strong password for your RepairLoop account.
      </p>

      <form onSubmit={handleSubmit}>
        <div className="form-group">
          <label className="form-label" htmlFor="new-password">New password</label>
          <input
            id="new-password"
            className="form-input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={6}
            required
          />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="confirm-password">Confirm password</label>
          <input
            id="confirm-password"
            className="form-input"
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            minLength={6}
            required
          />
        </div>

        {error && <div className="rl-alert rl-alert-error" role="alert">{error}</div>}

        <Button type="submit" variant="primary" block disabled={loading}>
          {loading ? "Updating..." : "Update password"}
        </Button>
      </form>

      <div className="auth-switch">
        <Link to="/login">Back to log in</Link>
      </div>
    </div>
  );
}
