import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import Button from "../components/Button";
import { apiRequest, formatDate } from "../lib/api";

export default function PublicRepairerProfile() {
  const { id } = useParams();
  const [repairer, setRepairer] = useState(null);
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    async function load() {
      try {
        setLoading(true);
        const data = await apiRequest(`/api/repairers/${id}`, { auth: false });
        setRepairer(data.repairer);
        setReviews(data.reviews || []);
      } catch (err) {
        setError(err.message || "Could not load repairer profile.");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [id]);

  if (loading) return <div className="container section"><div className="empty-state"><h3>Loading profile...</h3></div></div>;
  if (error || !repairer) {
    return (
      <div className="container section">
        <div className="empty-state">
          <h3>Repairer not found</h3>
          <p>{error}</p>
          <Button as={Link} to="/repairers" variant="secondary">Back to repairers</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="container" style={{ maxWidth: 860, paddingTop: 32, paddingBottom: 64 }}>
      <Link to="/repairers" className="rl-back-link">← Back to repairers</Link>

      <div className="profile-header" style={{ marginTop: 20 }}>
        <div
          className="avatar"
          style={
            repairer.avatarUrl
              ? { backgroundImage: `url(${repairer.avatarUrl})`, backgroundSize: "cover", backgroundPosition: "center" }
              : {}
          }
        />
        <div>
          <h1 style={{ fontSize: "2rem", marginBottom: 4 }}>{repairer.businessName}</h1>
          <p style={{ margin: 0, color: "var(--bark-soft)" }}>
            {repairer.name} · {repairer.serviceLocation}
            {repairer.memberSince ? ` · Repairing since ${repairer.memberSince}` : ""}
          </p>
        </div>
      </div>

      <div className="stat-grid" style={{ gridTemplateColumns: "repeat(3, 1fr)" }}>
        <div className="stat-card">
          <div className="num">{repairer.avgRating > 0 ? repairer.avgRating.toFixed(1) : "—"}</div>
          <div className="label">Average rating ({repairer.reviewCount} reviews)</div>
        </div>
        <div className="stat-card">
          <div className="num">{repairer.completedJobs}</div>
          <div className="label">Completed repairs</div>
        </div>
        <div className="stat-card">
          <div className="num">{repairer.yearsExperience ?? "—"}</div>
          <div className="label">Years experience</div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 32 }}>
        <h3>About this workshop</h3>
        <p>{repairer.bio || "No workshop description provided yet."}</p>
        {repairer.specializations?.length > 0 && (
          <div className="rl-meta-pills">
            {repairer.specializations.map((s) => <span key={s}>{s}</span>)}
          </div>
        )}
        <p className="form-hint" style={{ marginTop: 14, marginBottom: 0 }}>
          Service radius: approx. {repairer.serviceRadiusKm} km · Status:{" "}
          {repairer.isAvailable ? "Accepting requests" : "Currently unavailable"}
        </p>
      </div>

      <section>
        <h2>Customer reviews ({reviews.length})</h2>
        {reviews.length === 0 ? (
          <div className="empty-state">
            <h3>No reviews yet</h3>
            <p>Reviews appear here after customers complete repairs with this workshop.</p>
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
                <p style={{ marginBottom: 6 }}>{rev.comment || "Rated without written comment."}</p>
                <div className="row-sub">
                  {rev.category ? `${rev.category} · ` : ""}{formatDate(rev.createdAt)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
