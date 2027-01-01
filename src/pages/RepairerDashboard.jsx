import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import StatusBadge from "../components/StatusBadge";
import Button from "../components/Button";
import Photo from "../components/Photo";
import { SkeletonRows } from "../components/Skeleton";
import { apiRequest, formatCurrency, formatDate } from "../lib/api";
import { useApp } from "../context/useApp";

export default function RepairerDashboard() {
  const { profile } = useApp();
  const [available, setAvailable] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [estimates, setEstimates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        setLoading(true);
        setError("");
        const [availRes, jobsRes, estRes] = await Promise.all([
          apiRequest("/api/repair-requests/available"),
          apiRequest("/api/repairer/jobs"),
          apiRequest("/api/estimates/mine"),
        ]);
        if (cancelled) return;
        setAvailable(availRes.requests || []);
        setJobs(jobsRes.jobs || []);
        setEstimates(estRes.estimates || []);
      } catch (err) {
        if (!cancelled) setError(err.message || "Could not load repairer dashboard.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <div>
        <div className="page-head"><div><h1>Repairer dashboard</h1><p>Loading your workspace...</p></div></div>
        <SkeletonRows count={4} />
      </div>
    );
  }

  if (error) {
    return <div className="empty-state"><h3>Could not load dashboard</h3><p>{error}</p></div>;
  }

  const activeJobs = jobs.filter((j) =>
    ["assigned", "in_progress", "ready_for_delivery"].includes(j.status)
  );
  const completedJobs = jobs.filter((j) => j.status === "completed");
  const totalEarnings = completedJobs.reduce((sum, j) => sum + Number(j.agreedAmount || 0), 0);
  const acceptedCount = estimates.filter((e) => e.status === "accepted").length;
  const firstName = profile?.name?.split(" ")[0] || "there";

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Welcome back, {firstName}</h1>
          <p>{profile?.shop_name || "Repairer workspace"} · Real-time job overview</p>
        </div>
        <Button as={Link} to="/repairer/requests" variant="primary">
          Browse open requests
        </Button>
      </div>

      <div className="stat-grid">
        <div className="stat-card">
          <div className="num">{available.length}</div>
          <div className="label">Available requests</div>
        </div>
        <div className="stat-card">
          <div className="num">{estimates.length}</div>
          <div className="label">Quotations ({acceptedCount} accepted)</div>
        </div>
        <div className="stat-card">
          <div className="num">{activeJobs.length}</div>
          <div className="label">Active jobs</div>
        </div>
        <div className="stat-card">
          <div className="num">{formatCurrency(totalEarnings)}</div>
          <div className="label">Completed value (test)</div>
        </div>
      </div>

      <div className="stat-grid" style={{ gridTemplateColumns: "repeat(2, 1fr)", marginBottom: 36 }}>
        <div className="stat-card">
          <div className="num">{completedJobs.length}</div>
          <div className="label">Jobs completed</div>
        </div>
        <div className="stat-card">
          <div className="num">{profile?.rating > 0 ? Number(profile.rating).toFixed(1) : "—"}</div>
          <div className="label">Average rating</div>
        </div>
      </div>

      <div className="section-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", maxWidth: "none", marginBottom: 18 }}>
        <h2 style={{ margin: 0 }}>Active jobs</h2>
        {jobs.length > 0 && <Link to="/repairer/jobs" className="rl-inline-link">All jobs →</Link>}
      </div>

      {activeJobs.length === 0 ? (
        <div className="empty-state" style={{ marginBottom: 36 }}>
          <h3>No active jobs</h3>
          <p>Submit quotations on available requests to start winning repair jobs.</p>
          <Button as={Link} to="/repairer/requests" variant="secondary">View available requests</Button>
        </div>
      ) : (
        <div className="row-list" style={{ marginBottom: 36 }}>
          {activeJobs.slice(0, 4).map((job) => (
            <Link key={job.id} to={`/repairer/jobs/${job.id}`} className="row-card">
              <div className="row-card-main">
                <Photo src={job.image} alt={job.itemName} className="row-thumb" />
                <div>
                  <div className="row-title">{job.itemName}</div>
                  <div className="row-sub">
                    {job.category} · {formatCurrency(job.agreedAmount)} · {formatDate(job.createdAt)}
                  </div>
                </div>
              </div>
              <StatusBadge status={job.status} />
            </Link>
          ))}
        </div>
      )}

      <div className="section-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", maxWidth: "none", marginBottom: 18 }}>
        <h2 style={{ margin: 0 }}>New repair opportunities</h2>
        {available.length > 0 && <Link to="/repairer/requests" className="rl-inline-link">See all →</Link>}
      </div>

      {available.length === 0 ? (
        <div className="empty-state">
          <h3>No open requests right now</h3>
          <p>New requests from item owners will appear here automatically.</p>
        </div>
      ) : (
        <div className="row-list">
          {available.slice(0, 4).map((req) => (
            <Link key={req.id} to="/repairer/requests" className="row-card">
              <div className="row-card-main">
                <Photo src={req.image} alt={req.itemName} className="row-thumb" />
                <div>
                  <div className="row-title">{req.itemName}</div>
                  <div className="row-sub">
                    {req.category}
                    {req.approximateLocation ? ` · ${req.approximateLocation}` : ""}
                    {req.preferredBudget ? ` · Budget ${formatCurrency(req.preferredBudget)}` : ""}
                  </div>
                </div>
              </div>
              <StatusBadge status={req.myEstimate ? "quoted" : req.status} />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
