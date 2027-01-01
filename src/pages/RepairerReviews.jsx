import { useEffect, useState } from "react";
import { SkeletonRows } from "../components/Skeleton";
import { apiRequest, formatDate } from "../lib/api";
import { useApp } from "../context/useApp";

export default function RepairerReviews() {
  const { user } = useApp();
  const [reviews, setReviews] = useState([]);
  const [avgRating, setAvgRating] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [migrationRequired, setMigrationRequired] = useState(false);

  useEffect(() => {
    if (!user) return;
    async function load() {
      try {
        setLoading(true);
        const data = await apiRequest(`/api/repairers/${user.id}/reviews`, { auth: false });
        setReviews(data.reviews || []);
        setAvgRating(Number(data.avgRating || 0));
        setMigrationRequired(Boolean(data.migrationRequired));
      } catch (err) {
        setError(err.message || "Could not load reviews.");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [user]);

  return (
    <div style={{ maxWidth: 820 }}>
      <div className="page-head">
        <div>
          <h1>Ratings & reviews</h1>
          <p>Feedback submitted by customers after completed repairs.</p>
        </div>
      </div>

      <div className="stat-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <div className="stat-card">
          <div className="num">{avgRating > 0 ? avgRating.toFixed(1) : "—"}</div>
          <div className="label">Average rating</div>
        </div>
        <div className="stat-card">
          <div className="num">{reviews.length}</div>
          <div className="label">Total reviews</div>
        </div>
      </div>

      {migrationRequired && (
        <div className="rl-alert rl-alert-info">
          Apply <code>supabase/migrations/001_repairloop_schema.sql</code> in Supabase SQL Editor to enable customer reviews.
        </div>
      )}
      {error && <div className="rl-alert rl-alert-error">{error}</div>}

      {loading ? (
        <SkeletonRows count={3} />
      ) : reviews.length === 0 ? (
        <div className="empty-state">
          <h3>No reviews yet</h3>
          <p>Completed jobs reviewed by customers will appear here automatically.</p>
        </div>
      ) : (
        <div className="row-list">
          {reviews.map((rev) => (
            <div key={rev.id} className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <strong>{rev.customerName}</strong>
                <span style={{ color: "#B87A1E" }}>
                  {"★".repeat(rev.rating)}{"☆".repeat(5 - rev.rating)}
                </span>
              </div>
              <p style={{ marginBottom: 6 }}>{rev.comment || "Rated without comment."}</p>
              <div className="row-sub">
                {rev.category ? `${rev.category} · ` : ""}{formatDate(rev.createdAt)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
