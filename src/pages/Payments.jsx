import { useEffect, useState } from "react";
import StatusBadge from "../components/StatusBadge";
import { SkeletonRows } from "../components/Skeleton";
import { apiRequest, formatCurrency, formatDateTime } from "../lib/api";

export default function Payments() {
  const [payments, setPayments] = useState([]);
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [migrationRequired, setMigrationRequired] = useState(false);

  useEffect(() => {
    async function load() {
      try {
        setLoading(true);
        const [cfg, list] = await Promise.all([
          apiRequest("/api/payments/config", { auth: false }),
          apiRequest("/api/payments"),
        ]);
        setConfig(cfg);
        setPayments(list.payments || []);
        setMigrationRequired(Boolean(list.migrationRequired));
      } catch (err) {
        setError(err.message || "Could not load payment history.");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Payments (Test Mode)</h1>
          <p>Razorpay test-mode transaction history. No real money is ever charged.</p>
        </div>
        <span className="badge badge-estimating">TEST MODE ONLY</span>
      </div>

      {config && !config.configured && (
        <div className="rl-alert rl-alert-info">
          <strong>Configuration pending:</strong> {config.message} Add <code>RAZORPAY_KEY_ID</code> (<code>rzp_test_*</code>) and <code>RAZORPAY_KEY_SECRET</code> to <code>server/.env</code> to enable test checkout.
        </div>
      )}

      {migrationRequired && (
        <div className="rl-alert rl-alert-info">
          Apply <code>supabase/migrations/001_repairloop_schema.sql</code> in Supabase SQL Editor to enable persistent payment tracking.
        </div>
      )}

      {error && <div className="rl-alert rl-alert-error">{error}</div>}

      {loading ? (
        <SkeletonRows count={3} />
      ) : payments.length === 0 ? (
        <div className="empty-state">
          <h3>No test transactions yet</h3>
          <p>Once you start a test checkout from an assigned repair request, records appear here.</p>
        </div>
      ) : (
        <div className="row-list">
          {payments.map((p) => (
            <div key={p.id} className="row-card" style={{ flexWrap: "wrap" }}>
              <div>
                <div className="row-title">
                  {formatCurrency(p.amount_paise / 100)} <span className="row-sub">(TEST)</span>
                </div>
                <div className="row-sub">
                  Order: {p.provider_order_id || "—"} · {formatDateTime(p.created_at)}
                </div>
              </div>
              <StatusBadge status={p.status} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
