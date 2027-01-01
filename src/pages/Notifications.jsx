import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Button from "../components/Button";
import { SkeletonRows } from "../components/Skeleton";
import { apiRequest, formatDateTime } from "../lib/api";

export default function Notifications() {
  const navigate = useNavigate();
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [migrationRequired, setMigrationRequired] = useState(false);

  useEffect(() => {
    async function load() {
      try {
        setLoading(true);
        const data = await apiRequest("/api/notifications?limit=60");
        setNotifications(data.notifications || []);
        setMigrationRequired(Boolean(data.migrationRequired));
      } catch (err) {
        setError(err.message || "Could not load notifications.");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  async function markAllRead() {
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    await apiRequest("/api/notifications/read-all", { method: "PATCH" }).catch(() => {});
  }

  async function openNotification(n) {
    if (!n.is_read) {
      setNotifications((prev) =>
        prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x))
      );
      await apiRequest(`/api/notifications/${n.id}/read`, { method: "PATCH" }).catch(() => {});
    }
    if (n.link) navigate(n.link);
  }

  const unread = notifications.filter((n) => !n.is_read).length;

  return (
    <div style={{ maxWidth: 780 }}>
      <div className="page-head">
        <div>
          <h1>Notifications</h1>
          <p>Updates on quotations, jobs, messages, reviews, and test payments.</p>
        </div>
        {unread > 0 && (
          <Button variant="secondary" size="sm" onClick={markAllRead}>
            Mark all as read
          </Button>
        )}
      </div>

      {migrationRequired && (
        <div className="rl-alert rl-alert-info">
          Apply <code>supabase/migrations/001_repairloop_schema.sql</code> in Supabase SQL Editor to enable persistent notifications.
        </div>
      )}
      {error && <div className="rl-alert rl-alert-error">{error}</div>}

      {loading ? (
        <SkeletonRows count={4} />
      ) : notifications.length === 0 ? (
        <div className="empty-state">
          <h3>No notifications yet</h3>
          <p>Real-time activity alerts will appear here as repairs progress.</p>
        </div>
      ) : (
        <div className="row-list">
          {notifications.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => openNotification(n)}
              className={`row-card rl-notif-row ${n.is_read ? "" : "unread"}`}
            >
              <div style={{ textAlign: "left" }}>
                <div className="row-title">{n.title}</div>
                {n.body && <div className="row-sub" style={{ marginTop: 2 }}>{n.body}</div>}
                <div className="form-hint">{formatDateTime(n.created_at)}</div>
              </div>
              {!n.is_read && <span className="rl-unread-pill">New</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
