import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import StatusBadge from "../components/StatusBadge";
import Photo from "../components/Photo";
import Button from "../components/Button";
import ConfirmModal from "../components/ConfirmModal";
import { SkeletonRows } from "../components/Skeleton";
import { apiRequest, formatCurrency, formatDate } from "../lib/api";
import { useApp } from "../context/useApp";

export default function MyQuotations() {
  const { showToast } = useApp();
  const [estimates, setEstimates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [withdrawTarget, setWithdrawTarget] = useState(null);
  const [withdrawing, setWithdrawing] = useState(false);

  useEffect(() => {
    async function load() {
      try {
        setLoading(true);
        const data = await apiRequest("/api/estimates/mine");
        setEstimates(data.estimates || []);
      } catch (err) {
        setError(err.message || "Could not load quotations.");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  async function handleWithdraw() {
    if (!withdrawTarget) return;
    try {
      setWithdrawing(true);
      await apiRequest(`/api/estimates/${withdrawTarget.id}`, { method: "DELETE" });
      setEstimates((prev) => prev.filter((e) => e.id !== withdrawTarget.id));
      setWithdrawTarget(null);
      showToast("Quotation withdrawn.", "info");
    } catch (err) {
      showToast(err.message || "Could not withdraw quotation.", "error");
    } finally {
      setWithdrawing(false);
    }
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>My quotations</h1>
          <p>Track every quotation you've submitted to customers.</p>
        </div>
        <Button as={Link} to="/repairer/requests" variant="primary">Browse requests</Button>
      </div>

      {error && <div className="rl-alert rl-alert-error">{error}</div>}

      {loading ? (
        <SkeletonRows count={3} />
      ) : estimates.length === 0 ? (
        <div className="empty-state">
          <h3>No quotations yet</h3>
          <p>Submit a quotation on any open request to get started.</p>
          <Button as={Link} to="/repairer/requests" variant="primary">Browse open requests</Button>
        </div>
      ) : (
        <div className="row-list">
          {estimates.map((est) => (
            <div key={est.id} className="row-card" style={{ flexWrap: "wrap" }}>
              <div className="row-card-main">
                <Photo src={est.image} alt={est.itemName} className="row-thumb" />
                <div>
                  <div className="row-title">{est.itemName}</div>
                  <div className="row-sub">
                    {est.category} · {formatCurrency(est.amount)}
                    {est.estimated_days ? ` · ${est.estimated_days}d` : ""} · {formatDate(est.created_at)}
                  </div>
                </div>
              </div>
              <div className="row-side">
                <StatusBadge status={est.status} />
                {est.status === "pending" && (
                  <Button variant="ghost" size="sm" onClick={() => setWithdrawTarget(est)}>
                    Withdraw
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmModal
        open={Boolean(withdrawTarget)}
        title="Withdraw quotation?"
        message="This removes your pending quotation from the customer's request."
        confirmLabel="Withdraw"
        danger
        loading={withdrawing}
        onConfirm={handleWithdraw}
        onCancel={() => setWithdrawTarget(null)}
      />
    </div>
  );
}
