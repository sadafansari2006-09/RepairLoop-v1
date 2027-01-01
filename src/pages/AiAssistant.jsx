import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Button from "../components/Button";
import { apiRequest, ITEM_CATEGORIES } from "../lib/api";

export default function AiAssistant() {
  const navigate = useNavigate();
  const [status, setStatus] = useState(null);
  const [description, setDescription] = useState("");
  const [categoryHint, setCategoryHint] = useState("Electronics");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    apiRequest("/api/ai/status", { auth: false })
      .then(setStatus)
      .catch(() => setStatus({ configured: false }));
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    try {
      setLoading(true);
      setError("");
      setResult(null);
      const data = await apiRequest("/api/ai/diagnose", {
        method: "POST",
        body: { description: description.trim(), categoryHint },
      });
      setResult(data);
    } catch (err) {
      setError(err.message || "Could not get AI suggestions.");
    } finally {
      setLoading(false);
    }
  }

  function createRequestFromSuggestion() {
    const cat = result?.suggestion?.suggestedCategory || categoryHint;
    const params = new URLSearchParams({
      category: ITEM_CATEGORIES.includes(cat) ? cat : "Other",
      description: description.trim(),
    });
    navigate(`/create-item?${params.toString()}`);
  }

  return (
    <div style={{ maxWidth: 740 }}>
      <div className="page-head">
        <div>
          <h1>AI Repair Assistant <span className="row-sub" style={{ fontWeight: 400 }}>(Optional)</span></h1>
          <p>Get cautious preliminary suggestions before publishing a repair request.</p>
        </div>
      </div>

      <div className="rl-alert rl-alert-info" style={{ marginBottom: 20 }}>
        <strong>Important disclaimer:</strong> AI suggestions are preliminary and are <em>not</em> guaranteed diagnoses. Never attempt unsafe electrical or battery repairs.
      </div>

      {status && !status.configured && (
        <div className="card" style={{ marginBottom: 24 }}>
          <h3>External configuration required</h3>
          <p style={{ color: "var(--bark-soft)", marginBottom: 0 }}>
            Set <code>AI_API_KEY</code> in <code>server/.env</code> to enable AI-assisted triage. You can still publish repair requests directly from <strong>Report broken item</strong>.
          </p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="card" style={{ marginBottom: 24 }}>
        <div className="form-group">
          <label className="form-label" htmlFor="ai-cat">Category hint</label>
          <select id="ai-cat" className="form-select" value={categoryHint} onChange={(e) => setCategoryHint(e.target.value)}>
            {ITEM_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="ai-desc">Describe what happened *</label>
          <textarea
            id="ai-desc"
            className="form-textarea"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g. My bicycle chain slips whenever I pedal uphill and the rear gear makes a clicking sound."
            required
            minLength={10}
          />
        </div>
        {error && <div className="rl-alert rl-alert-error">{error}</div>}
        <Button type="submit" variant="primary" disabled={loading || !status?.configured}>
          {loading ? "Analyzing..." : "Get preliminary suggestions"}
        </Button>
      </form>

      {result?.suggestion && (
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>Preliminary suggestions</h3>
            <span className="badge badge-estimating">AI-generated</span>
          </div>
          <p><strong>Suggested category:</strong> {result.suggestion.suggestedCategory || categoryHint}</p>
          {Array.isArray(result.suggestion.likelyIssues) && (
            <div style={{ marginBottom: 14 }}>
              <strong>Possible issues to discuss with a repairer:</strong>
              <ul style={{ listStyle: "disc", paddingLeft: 20, marginTop: 6 }}>
                {result.suggestion.likelyIssues.map((issue, idx) => <li key={idx}>{issue}</li>)}
              </ul>
            </div>
          )}
          <p>
            <strong>Professional inspection recommended:</strong>{" "}
            {result.suggestion.professionalInspectionRecommended ? "Yes" : "Optional"}
            {result.suggestion.inspectionReason ? ` — ${result.suggestion.inspectionReason}` : ""}
          </p>
          {Array.isArray(result.suggestion.safeChecks) && result.suggestion.safeChecks.length > 0 && (
            <div style={{ marginBottom: 18 }}>
              <strong>Safe external checks:</strong>
              <ul style={{ listStyle: "disc", paddingLeft: 20, marginTop: 6 }}>
                {result.suggestion.safeChecks.map((check, idx) => <li key={idx}>{check}</li>)}
              </ul>
            </div>
          )}
          <Button variant="sage" size="sm" onClick={createRequestFromSuggestion}>
            Create repair request with these details
          </Button>
        </div>
      )}
    </div>
  );
}
