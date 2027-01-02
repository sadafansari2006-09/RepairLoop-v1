import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import StatusBadge from "../components/StatusBadge";
import Button from "../components/Button";
import Photo from "../components/Photo";
import ConfirmModal from "../components/ConfirmModal";
import { apiRequest, formatCurrency, formatDate, formatDateTime } from "../lib/api";
import { useApp } from "../context/useApp";

const TIMELINE_STEPS = [
  { key: "open", label: "Request published" },
  { key: "quoted", label: "Quotations received" },
  { key: "assigned", label: "Repairer assigned" },
  { key: "in_progress", label: "Repair in progress" },
  { key: "ready_for_delivery", label: "Ready for pickup / delivery" },
  { key: "completed", label: "Completed" },
];

const STEP_ORDER = Object.fromEntries(TIMELINE_STEPS.map((s, i) => [s.key, i]));

function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export default function RepairRequestDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { showToast, profile } = useApp();

  const [request, setRequest] = useState(null);
  const [item, setItem] = useState(null);
  const [estimates, setEstimates] = useState([]);
  const [job, setJob] = useState(null);
  const [history, setHistory] = useState([]);
  const [review, setReview] = useState(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionLoading, setActionLoading] = useState(false);

  const [acceptTarget, setAcceptTarget] = useState(null);
  const [showCancelModal, setShowCancelModal] = useState(false);

  const [payConfig, setPayConfig] = useState(null);
  const [paying, setPaying] = useState(false);
  const [jobPaid, setJobPaid] = useState(false);
  const paymentAttemptKeyRef = useRef(null);

  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [submittingReview, setSubmittingReview] = useState(false);

  const loadRequest = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const data = await apiRequest(`/api/repair-requests/${id}`);
      setRequest(data.request);
      setItem(data.item);
      setEstimates(data.estimates || []);
      setJob(data.job || null);
      setHistory(data.history || []);
      setReview(data.review || null);
      if (data.job?.id) {
        apiRequest("/api/payments")
          .then((payData) => {
            const paid = (payData.payments || []).some(
              (p) => p.job_id === data.job.id && p.status === "paid"
            );
            setJobPaid(paid);
          })
          .catch(() => {});
      } else {
        setJobPaid(false);
      }
    } catch (err) {
      setError(err.message || "Could not load repair request.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    let active = true;
    async function init() {
      await Promise.resolve();
      if (active) await loadRequest();
    }
    init();
    apiRequest("/api/payments/config", { auth: false })
      .then((cfg) => { if (active) setPayConfig(cfg); })
      .catch(() => { if (active) setPayConfig({ configured: false }); });
    return () => {
      active = false;
    };
  }, [loadRequest]);

  async function handleAcceptQuotation() {
    if (!acceptTarget) return;
    try {
      setActionLoading(true);
      await apiRequest("/api/repair-jobs", {
        method: "POST",
        body: { requestId: request.id, estimateId: acceptTarget.id },
      });
      setAcceptTarget(null);
      showToast("Quotation accepted! Repairer has been assigned.", "success");
      await loadRequest();
    } catch (err) {
      setError(err.message || "Could not accept quotation.");
    } finally {
      setActionLoading(false);
    }
  }

  async function handleRejectQuotation(estimateId) {
    try {
      setActionLoading(true);
      await apiRequest(`/api/estimates/${estimateId}/reject`, { method: "PATCH" });
      showToast("Quotation declined.", "info");
      await loadRequest();
    } catch (err) {
      setError(err.message || "Could not decline quotation.");
    } finally {
      setActionLoading(false);
    }
  }

  async function handleCancelRequest() {
    try {
      setActionLoading(true);
      await apiRequest(`/api/repair-requests/${request.id}/cancel`, {
        method: "POST",
        body: { reason: "Cancelled by customer" },
      });
      setShowCancelModal(false);
      showToast("Repair request cancelled.", "info");
      await loadRequest();
    } catch (err) {
      setError(err.message || "Could not cancel request.");
    } finally {
      setActionLoading(false);
    }
  }

  async function handleConfirmCompletion() {
    if (!job) return;
    try {
      setActionLoading(true);
      await apiRequest(`/api/repair-jobs/${job.id}/confirm-completion`, {
        method: "POST",
        body: { notes: "Customer confirmed the repair is complete." },
      });
      showToast("Repair marked completed! You can now leave a review.", "success");
      await loadRequest();
    } catch (err) {
      setError(err.message || "Could not confirm completion.");
    } finally {
      setActionLoading(false);
    }
  }

  async function handleOpenChat() {
    if (!job) return;
    try {
      const data = await apiRequest(`/api/conversations/for-job/${job.id}`, { method: "POST" });
      navigate(`/messages?c=${data.conversation.id}`);
    } catch (err) {
      showToast(err.message || "Could not open conversation.", "error");
    }
  }

  async function handleTestPayment() {
    if (!job || jobPaid) return;
    try {
      setPaying(true);
      if (!paymentAttemptKeyRef.current) {
        paymentAttemptKeyRef.current = `rl-pay-${job.id}-${crypto.randomUUID()}`;
      }
      const idempotencyKey = paymentAttemptKeyRef.current;
      const orderRes = await apiRequest("/api/payments/orders", {
        method: "POST",
        body: { jobId: job.id, idempotencyKey },
      });

      const ok = await loadRazorpayScript();
      if (!ok) throw new Error("Could not load Razorpay checkout script.");

      const rzp = new window.Razorpay({
        key: orderRes.keyId,
        amount: orderRes.order.amount,
        currency: orderRes.order.currency,
        name: "RepairLoop (TEST MODE)",
        description: `Test payment for ${item?.item_name || "repair"}`,
        order_id: orderRes.order.id,
        prefill: { name: profile?.name || "", email: profile?.email || "" },
        theme: { color: "#A85B3C" },
        handler: async (resp) => {
          try {
            await apiRequest("/api/payments/verify", {
              method: "POST",
              body: {
                paymentId: orderRes.payment.id,
                razorpayOrderId: resp.razorpay_order_id,
                razorpayPaymentId: resp.razorpay_payment_id,
                razorpaySignature: resp.razorpay_signature,
              },
            });
            paymentAttemptKeyRef.current = null;
            setJobPaid(true);
            showToast("Test-mode payment verified successfully!", "success");
          } catch (vErr) {
            showToast(vErr.message || "Payment verification failed.", "error");
          }
        },
        modal: {
          ondismiss: () => {
            paymentAttemptKeyRef.current = null;
            apiRequest(`/api/payments/${orderRes.payment.id}/status`, {
              method: "POST",
              body: { status: "cancelled" },
            }).catch(() => {});
            showToast("Payment checkout cancelled.", "info");
          },
        },
      });

      rzp.on("payment.failed", () => {
        paymentAttemptKeyRef.current = null;
        apiRequest(`/api/payments/${orderRes.payment.id}/status`, {
          method: "POST",
          body: { status: "failed" },
        }).catch(() => {});
        showToast("Test payment failed.", "error");
      });

      rzp.open();
    } catch (err) {
      if (err.code === "ALREADY_PAID") {
        paymentAttemptKeyRef.current = null;
        setJobPaid(true);
      } else if (err.code === "PAYMENT_ATTEMPT_CLOSED") {
        paymentAttemptKeyRef.current = null;
      }
      showToast(err.message || "Payment could not be started.", "error");
    } finally {
      setPaying(false);
    }
  }

  async function handleSubmitReview(e) {
    e.preventDefault();
    if (!job) return;
    try {
      setSubmittingReview(true);
      const data = await apiRequest("/api/reviews", {
        method: "POST",
        body: { jobId: job.id, rating, comment: comment.trim() },
      });
      setReview(data.review);
      showToast("Thank you for reviewing this repair!", "success");
    } catch (err) {
      showToast(err.message || "Could not submit review.", "error");
    } finally {
      setSubmittingReview(false);
    }
  }

  if (loading) return <div className="empty-state"><h3>Loading repair request...</h3></div>;
  if (!request || !item) {
    return (
      <div className="empty-state">
        <h3>Request not found</h3>
        <p>{error || "This repair request could not be found."}</p>
        <Button as={Link} to="/repair-requests" variant="secondary">Back to requests</Button>
      </div>
    );
  }

  const canCancel = ["draft", "open", "quoted"].includes(request.status);
  const canAccept = ["open", "quoted"].includes(request.status);
  const canConfirmComplete = job && ["ready_for_delivery", "in_progress"].includes(job.status);
  const currentIdx = STEP_ORDER[request.status] ?? (estimates.length > 0 ? 1 : 0);

  return (
    <div style={{ maxWidth: 960 }}>
      <Link to="/repair-requests" className="rl-back-link">← Back to repair requests</Link>

      <div className="page-head" style={{ marginTop: 12 }}>
        <div>
          <StatusBadge status={request.status} />
          <h1 style={{ marginTop: 10 }}>{item.item_name}</h1>
          <p>
            {item.category} · Submitted {formatDate(request.created_at)}
            {request.approximate_location ? ` · ${request.approximate_location}` : ""}
          </p>
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {job && (
            <Button variant="secondary" size="sm" onClick={handleOpenChat}>
              <i className="bi bi-chat-dots" /> Message repairer
            </Button>
          )}
          {canConfirmComplete && (
            <Button variant="sage" size="sm" onClick={handleConfirmCompletion} disabled={actionLoading}>
              Confirm completed
            </Button>
          )}
          {canCancel && (
            <Button variant="ghost" size="sm" onClick={() => setShowCancelModal(true)}>
              Cancel request
            </Button>
          )}
        </div>
      </div>

      {error && <div className="rl-alert rl-alert-error">{error}</div>}

      <div className="hero-grid" style={{ gap: 36, marginBottom: 40, gridTemplateColumns: "0.75fr 1.25fr", alignItems: "start" }}>
        <Photo src={item.image_url} alt={item.item_name} />
        <div>
          <h3>Problem description</h3>
          <p>{item.description || "No description provided."}</p>
          {request.requirements && (
            <p style={{ color: "var(--bark-soft)" }}>
              <strong>Requirements:</strong> {request.requirements}
            </p>
          )}
          <div className="rl-meta-pills">
            {request.preferred_budget != null && (
              <span>Budget: {formatCurrency(request.preferred_budget)}</span>
            )}
            {request.preferred_date && (
              <span>Target date: {formatDate(request.preferred_date)}</span>
            )}
          </div>

          {job && (
            <div className="card" style={{ marginTop: 20 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <div className="row-title">Assigned repair job</div>
                  <div className="row-sub">
                    Agreed amount: <strong>{formatCurrency(job.agreed_amount || estimates.find((e) => e.status === "accepted")?.amount || 0)}</strong>
                  </div>
                </div>
                <StatusBadge status={job.status} />
              </div>
              {jobPaid ? (
                <div style={{ marginTop: 14, display: "flex", alignItems: "center", gap: 8 }}>
                  <StatusBadge status="paid" />
                  <span className="row-sub">Test-mode payment completed.</span>
                </div>
              ) : payConfig?.configured ? (
                <div style={{ marginTop: 14 }}>
                  <Button variant="primary" size="sm" onClick={handleTestPayment} disabled={paying}>
                    {paying ? "Opening checkout..." : "Pay now (Razorpay Test Mode)"}
                  </Button>
                </div>
              ) : (
                <p style={{ fontSize: "0.82rem", color: "var(--bark-soft)", margin: "12px 0 0" }}>
                  Test-mode online checkout awaits Razorpay API keys (<code>RAZORPAY_KEY_ID</code> / <code>RAZORPAY_KEY_SECRET</code>).
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      <section style={{ marginBottom: 48 }}>
        <h2>Quotations ({estimates.length})</h2>
        {estimates.length === 0 ? (
          <div className="empty-state">
            <h3>Waiting for quotations</h3>
            <p>Repairers browsing open requests can submit their price and turnaround estimate here.</p>
          </div>
        ) : (
          <div>
            {estimates.map((est) => (
              <div
                key={est.id}
                className={`estimate-card ${est.status === "accepted" ? "chosen" : ""}`}
                style={{ flexWrap: "wrap" }}
              >
                <div style={{ flex: "1 1 320px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                    <Link
                      to={`/repairers/${est.repairer_id}`}
                      className="row-title"
                      style={{ color: "var(--clay-dark)", textDecoration: "underline" }}
                    >
                      {est.repairer?.shop_name || est.repairer?.name || "Repair specialist"}
                    </Link>
                    {est.repairer?.rating > 0 && (
                      <span className="row-sub">★ {Number(est.repairer.rating).toFixed(1)}</span>
                    )}
                    <StatusBadge status={est.status} />
                  </div>
                  <div className="row-sub" style={{ marginTop: 4 }}>
                    Submitted {formatDate(est.created_at)}
                    {est.estimated_days ? ` · Est. ${est.estimated_days} day(s)` : ""}
                    {est.valid_until ? ` · Valid until ${formatDate(est.valid_until)}` : ""}
                  </div>
                  <p style={{ margin: "10px 0 0", maxWidth: "56ch" }}>
                    {est.message || "No proposal message provided."}
                  </p>
                  {(est.parts_cost != null || est.labor_cost != null) && (
                    <div className="rl-meta-pills" style={{ marginTop: 8 }}>
                      {est.parts_cost != null && <span>Parts: {formatCurrency(est.parts_cost)}</span>}
                      {est.labor_cost != null && <span>Labor: {formatCurrency(est.labor_cost)}</span>}
                    </div>
                  )}
                </div>

                <div style={{ textAlign: "right", flexShrink: 0 }}>
                  <div className="estimate-price">{formatCurrency(est.amount)}</div>
                  {canAccept && est.status === "pending" && (
                    <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
                      <Button variant="ghost" size="sm" onClick={() => handleRejectQuotation(est.id)} disabled={actionLoading}>
                        Decline
                      </Button>
                      <Button variant="primary" size="sm" onClick={() => setAcceptTarget(est)} disabled={actionLoading}>
                        Accept quotation
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section style={{ marginBottom: 48 }}>
        <h2>Repair timeline</h2>
        {request.status === "cancelled" ? (
          <div className="rl-alert rl-alert-error">This repair request was cancelled.</div>
        ) : (
          <div className="timeline">
            {TIMELINE_STEPS.map((step, idx) => {
              const state =
                request.status === "completed" || idx < currentIdx
                  ? "done"
                  : idx === currentIdx
                  ? "current"
                  : "";
              const histEntry = history.find((h) => h.new_status === step.key);
              return (
                <div key={step.key} className={`timeline-step ${state}`}>
                  <h4>{step.label}</h4>
                  {histEntry && (
                    <div className="ts-date">
                      {formatDateTime(histEntry.created_at)}
                      {histEntry.notes ? ` — ${histEntry.notes}` : ""}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {job && job.status === "completed" && (
        <section className="card">
          <h2>Your review</h2>
          {review ? (
            <div>
              <div style={{ fontSize: "1.2rem", color: "#B87A1E", marginBottom: 6 }}>
                {"★".repeat(review.rating)}{"☆".repeat(5 - review.rating)}
              </div>
              <p style={{ marginBottom: 4 }}>{review.comment || "No written comment."}</p>
              <div className="row-sub">Submitted {formatDate(review.created_at)}</div>
            </div>
          ) : (
            <form onSubmit={handleSubmitReview}>
              <p style={{ color: "var(--bark-soft)" }}>
                How was your repair experience? Your rating updates the repairer's public score.
              </p>
              <div className="form-group">
                <label className="form-label">Rating</label>
                <div className="rl-star-picker">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`rl-star ${n <= rating ? "active" : ""}`}
                      onClick={() => setRating(n)}
                      aria-label={`Rate ${n} stars`}
                    >
                      ★
                    </button>
                  ))}
                </div>
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="review-comment">Comment (optional)</label>
                <textarea
                  id="review-comment"
                  className="form-textarea"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Share how the repair went..."
                />
              </div>
              <Button type="submit" variant="primary" disabled={submittingReview}>
                {submittingReview ? "Submitting..." : "Submit review"}
              </Button>
            </form>
          )}
        </section>
      )}

      <ConfirmModal
        open={Boolean(acceptTarget)}
        title="Accept this quotation?"
        message={
          acceptTarget
            ? `Accepting ${formatCurrency(acceptTarget.amount)} assigns this repairer and automatically declines other pending quotations.`
            : ""
        }
        confirmLabel="Accept & assign"
        loading={actionLoading}
        onConfirm={handleAcceptQuotation}
        onCancel={() => setAcceptTarget(null)}
      />

      <ConfirmModal
        open={showCancelModal}
        title="Cancel repair request?"
        message="This closes the request and declines any pending quotations."
        confirmLabel="Cancel request"
        danger
        loading={actionLoading}
        onConfirm={handleCancelRequest}
        onCancel={() => setShowCancelModal(false)}
      />
    </div>
  );
}
