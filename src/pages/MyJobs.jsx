import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import StatusBadge from "../components/StatusBadge";
import Photo from "../components/Photo";
import { SkeletonRows } from "../components/Skeleton";
import { apiRequest, formatCurrency, formatDate } from "../lib/api";

export default function MyJobs() {
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  useEffect(() => {
    async function loadJobs() {
      try {
        setLoading(true);
        const data = await apiRequest("/api/repairer/jobs");
        setJobs(data.jobs || []);
      } catch (err) {
        setError(err.message || "Could not load your jobs.");
      } finally {
        setLoading(false);
      }
    }
    loadJobs();
  }, []);

  const filtered =
    statusFilter === "all" ? jobs : jobs.filter((j) => j.status === statusFilter);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>My jobs</h1>
          <p>Manage assigned repairs and update customers along the way.</p>
        </div>
        <select
          className="form-select"
          style={{ width: "auto", minWidth: 180 }}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="all">All statuses</option>
          <option value="assigned">Assigned</option>
          <option value="in_progress">In progress</option>
          <option value="ready_for_delivery">Ready for pickup</option>
          <option value="completed">Completed</option>
        </select>
      </div>

      {error && <div className="rl-alert rl-alert-error">{error}</div>}

      {loading ? (
        <SkeletonRows count={4} />
      ) : filtered.length === 0 ? (
        <div className="empty-state">
          <h3>No jobs found</h3>
          <p>Once a customer accepts your quotation, the assigned job appears here.</p>
        </div>
      ) : (
        <div className="row-list">
          {filtered.map((job) => (
            <Link key={job.id} to={`/repairer/jobs/${job.id}`} className="row-card">
              <div className="row-card-main">
                <Photo src={job.image} alt={job.itemName} className="row-thumb" />
                <div>
                  <div className="row-title">{job.itemName}</div>
                  <div className="row-sub">
                    {job.category} · {formatCurrency(job.agreedAmount)} · Since {formatDate(job.createdAt)}
                  </div>
                </div>
              </div>
              <StatusBadge status={job.status} />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
