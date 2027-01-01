import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import StatusBadge from "../components/StatusBadge";
import Photo from "../components/Photo";
import Button from "../components/Button";
import { SkeletonRows } from "../components/Skeleton";
import { apiRequest, formatDate, ITEM_CATEGORIES } from "../lib/api";

export default function RepairRequests() {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [category, setCategory] = useState("all");
  const [status, setStatus] = useState("all");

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
        if (status !== "all") params.set("status", status);

        const data = await apiRequest(`/api/repair-requests?${params.toString()}`);
        if (!cancelled) setRequests(data.requests || []);
      } catch (err) {
        if (!cancelled) setError(err.message || "Could not load repair requests.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [debounced, category, status]);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Repair requests</h1>
          <p>Compare quotations, track repair progress, and review completed jobs.</p>
        </div>
        <Button as={Link} to="/create-item" variant="primary">New repair request</Button>
      </div>

      <div className="rl-filter-bar">
        <input
          className="form-input"
          type="search"
          placeholder="Search requests..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select className="form-select" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="all">All categories</option>
          {ITEM_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select className="form-select" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="all">All statuses</option>
          <option value="open">Open</option>
          <option value="quoted">Quoted</option>
          <option value="assigned">Assigned</option>
          <option value="in_progress">In progress</option>
          <option value="ready_for_delivery">Ready for pickup</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>

      {error && <div className="rl-alert rl-alert-error">{error}</div>}

      {loading ? (
        <SkeletonRows count={4} />
      ) : requests.length === 0 ? (
        <div className="empty-state">
          <h3>No repair requests found</h3>
          <p>Once you report a damaged item, its repair request will appear here.</p>
          <Button as={Link} to="/create-item" variant="primary">Report broken item</Button>
        </div>
      ) : (
        <div className="row-list">
          {requests.map((request) => (
            <Link key={request.id} to={`/repair-requests/${request.id}`} className="row-card">
              <div className="row-card-main">
                <Photo src={request.image} alt={request.itemName} className="row-thumb" />
                <div>
                  <div className="row-title">{request.itemName}</div>
                  <div className="row-sub">
                    {request.category} · Submitted {formatDate(request.created_at)}
                  </div>
                </div>
              </div>
              <div className="row-side">
                <span className="row-sub">
                  {request.estimateCount} quotation{request.estimateCount === 1 ? "" : "s"}
                </span>
                <StatusBadge status={request.status} />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
