import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { apiRequest, formatDateTime } from "../lib/api";
import { supabase } from "../lib/supabase";
import { useApp } from "../context/useApp";

export default function NotificationBell() {
  const { user, role } = useApp();
  const navigate = useNavigate();
  const ref = useRef(null);

  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    async function load() {
      try {
        const data = await apiRequest("/api/notifications?limit=10");
        if (!cancelled) {
          setNotifications(data.notifications || []);
          setUnreadCount(data.unreadCount || 0);
        }
      } catch {
        // Silent fail if backend unreachable or migration not applied yet
      }
    }

    load();

    // Realtime subscription for instant in-app notifications
    const channel = supabase
      .channel(`notifications:${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          setNotifications((prev) => [payload.new, ...prev].slice(0, 10));
          setUnreadCount((c) => c + 1);
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [user]);

  useEffect(() => {
    function handleOutside(e) {
      if (ref.current && !ref.current.contains(e.target)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  async function markOneRead(n) {
    setOpen(false);
    if (!n.is_read) {
      setNotifications((prev) =>
        prev.map((item) => (item.id === n.id ? { ...item, is_read: true } : item))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
      apiRequest(`/api/notifications/${n.id}/read`, { method: "PATCH" }).catch(() => {});
    }
    if (n.link) navigate(n.link);
  }

  async function markAllRead() {
    setNotifications((prev) => prev.map((item) => ({ ...item, is_read: true })));
    setUnreadCount(0);
    apiRequest("/api/notifications/read-all", { method: "PATCH" }).catch(() => {});
  }

  if (!user) return null;

  const allPath = role === "repairer" ? "/repairer/notifications" : "/notifications";

  return (
    <div className="rl-notif-wrap" ref={ref}>
      <button
        type="button"
        className="rl-notif-btn"
        aria-label={`Notifications (${unreadCount} unread)`}
        onClick={() => setOpen((o) => !o)}
      >
        <i className="bi bi-bell" />
        {unreadCount > 0 && <span className="rl-notif-dot">{unreadCount > 9 ? "9+" : unreadCount}</span>}
      </button>

      {open && (
        <div className="rl-notif-menu">
          <div className="rl-notif-head">
            <strong>Notifications</strong>
            {unreadCount > 0 && (
              <button type="button" className="rl-link-btn" onClick={markAllRead}>
                Mark all read
              </button>
            )}
          </div>
          {notifications.length === 0 ? (
            <div className="rl-notif-empty">You're all caught up.</div>
          ) : (
            <div className="rl-notif-list">
              {notifications.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  className={`rl-notif-item ${n.is_read ? "" : "unread"}`}
                  onClick={() => markOneRead(n)}
                >
                  <div className="rl-notif-title">{n.title}</div>
                  {n.body && <div className="rl-notif-body">{n.body}</div>}
                  <div className="rl-notif-time">{formatDateTime(n.created_at)}</div>
                </button>
              ))}
            </div>
          )}
          <Link to={allPath} className="rl-notif-footer" onClick={() => setOpen(false)}>
            View all notifications
          </Link>
        </div>
      )}
    </div>
  );
}
