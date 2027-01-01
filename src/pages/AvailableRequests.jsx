import { useEffect, useState } from "react";
import Button from "../components/Button";
import Photo from "../components/Photo";
import StatusBadge from "../components/StatusBadge";
import { SkeletonRows } from "../components/Skeleton";
import { apiRequest, formatCurrency, formatDate, ITEM_CATEGORIES } from "../lib/api";
import { useApp } from "../context/useApp";

export default function AvailableRequests() {
  const { showToast } = useApp();
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [category, setCategory] = useState("all");
  const [maxBudget, setMaxBudget] = useState("");

  const [openForm, setOpenForm] = useState(null);
  const [amount, setAmount] = useState("");
  const [estimatedDays, setEstimatedDays] = useState("");
  const [partsCost, setPartsCost] = useState("");
  const [laborCost, setLaborCost] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(search), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        setLoading(true);
        setError("");
        const params = new URLSearchParams();
        if (debounced.trim()) params.set("q", debounced.trim());
        if (category !== "all") params.set("category", category);
        if (maxBudget) params.set("maxBudget", maxBudget);

        const data = await apiRequest(`/api/repair-requests/available?${params.toString()}`);
        if (!cancelled) setRequests(data.requests || []);
      } catch (err) {
        if (!cancelled) setError(err.message || "Could not load available requests.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [debounced, category, maxBudget]);

  function resetForm() {
    setOpenForm(null);
    setAmount("");
    setEstimatedDays("");
    setPartsCost("");
    setLaborCost("");
    setValidUntil("");
    setMessage("");
  }

  async function handleSubmitQuote(e, requestId) {
    e.preventDefault();
    if (!amount || Number(amount) <= 0) return;

    try {
      setSubmitting(true);
      setError("");
      const data = await apiRequest("/api/estimates", {
        method: "POST",
        body: {
          requestId,
          amount: Number(amount),
          estimatedDays: estimatedDays ? Number(estimatedDays) : undefined,
          partsCost: partsCost ? Number(partsCost) : null,
          laborCost: laborCost ? Number(laborCost) : null,
          validUntil: validUntil || null,
          message: message.trim(),
        },
      });

      setRequests((prev) =>
        prev.map((r) =>
          r.id === requestId
            ? { ...r, myEstimate: { id: data.estimate.id, amount: Number(amount), status: "pending" } }
            : r
        )
      );
      resetForm();
      showToast("Quotation submitted successfully!", "success");
    } catch (err) {
      setError(err.message || "Failed to submit quotation.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Available repair requests</h1>
          <p>Browse open opportunities and send transparent quotations.</p>
        </div>
      </div>

      <div className="rl-filter-bar">
        <input
          className="form-input"
          type="search"
          placeholder="Search items or areas..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select className="form-select" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="all">All categories</option>
          {ITEM_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <input
          className="form-input"
          type="number"
          min="0"
          placeholder="Max budget (₹)"
          value={maxBudget}
          onChange={(e) => setMaxBudget(e.target.value)}
        />
      </div>

      {error && <div className="rl-alert rl-alert-error">{error}</div>}

      {loading ? (
        <SkeletonRows count={4} />
      ) : requests.length === 0 ? (
        <div className="empty-state">
          <h3>No open requests match your filters</h3>
          <p>Check back soon or broaden your category and budget filters.</p>
        </div>
      ) : (
        <div className="row-list">
          {requests.map((req) => (
            <div key={req.id} className="card">
              <div className="row-card-main" style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
                <Photo src={req.image} alt={req.itemName} className="row-thumb" />
                <div style={{ flex: "1 1 260px" }}>
                  <div className="row-title">{req.itemName}</div>
                  <div className="row-sub">
                    {req.category} · Submitted {formatDate(req.createdAt)}
                    {req.approximateLocation ? ` · ${req.approximateLocation}` : ""}
                  </div>
                  <p style={{ margin: "8px 0 0", fontSize: "0.92rem" }}>{req.description}</p>
                  <div className="rl-meta-pills" style={{ marginTop: 8 }}>
                    {req.preferredBudget != null && (
                      <span>Budget: {formatCurrency(req.preferredBudget)}</span>
                    )}
                    {req.preferredDate && (
                      <span>Target: {formatDate(req.preferredDate)}</span>
                    )}
                  </div>
                </div>

                {req.myEstimate ? (
                  <div style={{ textAlign: "right" }}>
                    <StatusBadge status={req.myEstimate.status} />
                    <div className="row-sub" style={{ marginTop: 6 }}>
                      Your quote: {formatCurrency(req.myEstimate.amount)}
                    </div>
                  </div>
                ) : (
                  openForm !== req.id && (
                    <Button size="sm" variant="primary" onClick={() => setOpenForm(req.id)}>
                      Submit quotation
                    </Button>
                  )
                )}
              </div>

              {openForm === req.id && (
                <form
                  onSubmit={(e) => handleSubmitQuote(e, req.id)}
                  style={{ borderTop: "1px solid var(--border)", marginTop: 20, paddingTop: 20 }}
                >
                  <div className="form-row">
                    <div className="form-group">
                      <label className="form-label">Total estimate (₹) *</label>
                      <input className="form-input" type="number" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} required placeholder="2400" />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Est. completion (days)</label>
                      <input className="form-input" type="number" min="1" max="365" value={estimatedDays} onChange={(e) => setEstimatedDays(e.target.value)} placeholder="3" />
                    </div>
                  </div>
                  <div className="form-row">
                    <div className="form-group">
                      <label className="form-label">Parts cost ₹ (optional)</label>
                      <input className="form-input" type="number" min="0" value={partsCost} onChange={(e) => setPartsCost(e.target.value)} placeholder="1400" />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Labor cost ₹ (optional)</label>
                      <input className="form-input" type="number" min="0" value={laborCost} onChange={(e) => setLaborCost(e.target.value)} placeholder="1000" />
                    </div>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Valid until (optional)</label>
                    <input className="form-input" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Proposed repair description</label>
                    <textarea className="form-textarea" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Explain what you'll diagnose, repair, or replace." />
                  </div>
                  <div style={{ display: "flex", gap: 10 }}>
                    <Button type="submit" variant="primary" size="sm" disabled={submitting}>
                      {submitting ? "Sending..." : "Send quotation"}
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={resetForm}>
                      Cancel
                    </Button>
                  </div>
                </form>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
