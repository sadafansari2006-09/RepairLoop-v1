import { useCallback, useEffect, useState } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import StatusBadge from "../components/StatusBadge";
import Button from "../components/Button";
import Photo from "../components/Photo";
import { apiRequest, formatCurrency, formatDate, formatDateTime } from "../lib/api";
import { useApp } from "../context/useApp";

const ALLOWED_NEXT = {
  assigned: [
    { status: "in_progress", label: "Start repair", variant: "secondary" },
  ],
  in_progress: [
    { status: "ready_for_delivery", label: "Mark ready for pickup", variant: "secondary" },
    { status: "completed", label: "Mark completed", variant: "sage" },
  ],
  ready_for_delivery: [
    { status: "completed", label: "Mark completed", variant: "sage" },
  ],
  completed: [],
  cancelled: [],
};

export default function JobDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { showToast } = useApp();

  const [job, setJob] = useState(null);
  const [item, setItem] = useState(null);
  const [estimate, setEstimate] = useState(null);
  const [customer, setCustomer] = useState(null);
  const [history, setHistory] = useState([]);

  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState("");

  const loadJob = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const data = await apiRequest(`/api/repairer/jobs/${id}`);
      setJob(data.job);
      setItem(data.item);
      setEstimate(data.estimate);
      setCustomer(data.customer);
      setHistory(data.history || []);
    } catch (err) {
      setError(err.message || "Could not load this job.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    let active = true;
    async function init() {
      await Promise.resolve();
      if (active) await loadJob();
    }
    init();
    return () => {
      active = false;
    };
  }, [loadJob]);

  async function updateStatus(nextStatus) {
    try {
      setUpdating(true);
      setError("");
      await apiRequest(`/api/repairer/jobs/${id}/status`, {
        method: "PATCH",
        body: {
          status: nextStatus,
          notes: notes.trim() || `Status updated to ${nextStatus.replace(/_/g, " ")}.`,
        },
      });
      setNotes("");
      showToast(`Job moved to ${nextStatus.replace(/_/g, " ")}.`, "success");
      await loadJob();
    } catch (err) {
      setError(err.message || "Could not update job status.");
    } finally {
      setUpdating(false);
    }
  }

  async function handleOpenChat() {
    try {
      const data = await apiRequest(`/api/conversations/for-job/${job.id}`, { method: "POST" });
      navigate(`/repairer/messages?c=${data.conversation.id}`);
    } catch (err) {
      showToast(err.message || "Could not open chat.", "error");
    }
  }

  if (loading) return <div className="empty-state"><h3>Loading job...</h3></div>;
  if (!job || !item) {
    return (
      <div className="empty-state">
        <h3>Job not found</h3>
        <p>{error}</p>
        <Button as={Link} to="/repairer/jobs" variant="secondary">Back to my jobs</Button>
      </div>
    );
  }

  const nextActions = ALLOWED_NEXT[job.status] || [];

  return (
    <div style={{ maxWidth: 920 }}>
      <Link to="/repairer/jobs" className="rl-back-link">← Back to my jobs</Link>

      <div className="page-head" style={{ marginTop: 12 }}>
        <div>
          <StatusBadge status={job.status} />
          <h1 style={{ marginTop: 10 }}>{item.item_name}</h1>
          <p>
            {item.category} · Assigned {formatDate(job.created_at)}
            {customer?.name ? ` · Customer: ${customer.name}` : ""}
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={handleOpenChat}>
          <i className="bi bi-chat-dots" /> Message customer
        </Button>
      </div>

      {error && <div className="rl-alert rl-alert-error">{error}</div>}

      <div className="hero-grid" style={{ gap: 36, marginBottom: 40, gridTemplateColumns: "0.8fr 1.2fr", alignItems: "start" }}>
        <Photo src={item.image_url} alt={item.item_name} />
        <div>
          <h3>Problem description</h3>
          <p>{item.description || "No description provided."}</p>
          {estimate && (
            <div className="card" style={{ marginTop: 16 }}>
              <div className="row-title">Accepted quotation</div>
              <div className="estimate-price" style={{ margin: "6px 0" }}>
                {formatCurrency(estimate.amount)}
              </div>
              <p style={{ margin: 0, fontSize: "0.9rem", color: "var(--bark-soft)" }}>
                {estimate.message || "No notes provided."}
              </p>
            </div>
          )}
        </div>
      </div>

      {nextActions.length > 0 && (
        <section className="card" style={{ marginBottom: 40 }}>
          <h2>Update repair progress</h2>
          <div className="form-group">
            <label className="form-label" htmlFor="status-notes">Progress note for customer (optional)</label>
            <input
              id="status-notes"
              className="form-input"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Ordered replacement charging port, testing tomorrow."
            />
          </div>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            {nextActions.map((act) => (
              <Button
                key={act.status}
                variant={act.variant}
                disabled={updating}
                onClick={() => updateStatus(act.status)}
              >
                {updating ? "Updating..." : act.label}
              </Button>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2>Status history</h2>
        {history.length === 0 ? (
          <p style={{ color: "var(--bark-soft)" }}>No recorded transitions yet.</p>
        ) : (
          <div className="timeline">
            {history.map((h) => (
              <div key={h.id} className="timeline-step done">
                <h4 style={{ textTransform: "capitalize" }}>{h.new_status.replace(/_/g, " ")}</h4>
                <div className="ts-date">
                  {formatDateTime(h.created_at)}
                  {h.notes ? ` — ${h.notes}` : ""}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
