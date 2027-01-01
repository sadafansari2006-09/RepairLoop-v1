import { useState } from "react";
import { Link } from "react-router-dom";
import Button from "../components/Button";
import { supabase } from "../lib/supabase";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const redirectTo = `${window.location.origin}/reset-password`;
      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo,
      });
      if (resetErr) throw resetErr;
      setSent(true);
    } catch (err) {
      setError(err.message || "Could not send password reset email.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-form">
      <Link to="/" className="brand">RepairLoop</Link>
      <h2>Reset your password</h2>
      <p style={{ color: "var(--bark-soft)", marginBottom: 28 }}>
        Enter your account email and we'll send you a secure reset link.
      </p>

      {sent ? (
        <div className="rl-alert rl-alert-success">
          If an account exists for <strong>{email}</strong>, a password reset link has been sent. Please check your inbox.
        </div>
      ) : (
        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label className="form-label" htmlFor="forgot-email">Email</label>
            <input
              id="forgot-email"
              className="form-input"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              required
            />
          </div>

          {error && <div className="rl-alert rl-alert-error" role="alert">{error}</div>}

          <Button type="submit" variant="primary" block disabled={loading}>
            {loading ? "Sending link..." : "Send reset link"}
          </Button>
        </form>
      )}

      <div className="auth-switch">
        Remembered your password? <Link to="/login">Back to log in</Link>
      </div>
    </div>
  );
}
