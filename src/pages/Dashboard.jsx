import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import ItemCard from "../components/ItemCard";
import StatusBadge from "../components/StatusBadge";
import Button from "../components/Button";
import Photo from "../components/Photo";
import { SkeletonRows } from "../components/Skeleton";
import { supabase } from "../lib/supabase";
import { useApp } from "../context/useApp";
import { formatDate } from "../lib/api";

export default function Dashboard() {
  const { user, profile } = useApp();
  const [items, setItems] = useState([]);
  const [requests, setRequests] = useState([]);
  const [pendingQuotes, setPendingQuotes] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    async function loadDashboard() {
      try {
        setLoading(true);
        setError("");

        const [{ data: itemData, error: itemErr }, { data: requestData, error: reqErr }] =
          await Promise.all([
            supabase
              .from("items")
              .select("*")
              .eq("owner_id", user.id)
              .order("id", { ascending: false }),
            supabase
              .from("repair_requests")
              .select("*")
              .eq("owner_id", user.id)
              .order("created_at", { ascending: false }),
          ]);

        if (itemErr) throw itemErr;
        if (reqErr) throw reqErr;
        if (cancelled) return;

        setItems(itemData || []);

        const reqs = requestData || [];
        if (reqs.length === 0) {
          setRequests([]);
          setPendingQuotes(0);
          return;
        }

        const requestIds = reqs.map((r) => r.id);
        const { data: estData } = await supabase
          .from("estimates")
          .select("id, request_id, status")
          .in("request_id", requestIds);

        const allEsts = estData || [];
        setPendingQuotes(allEsts.filter((e) => e.status === "pending").length);

        const formatted = reqs.map((req) => {
          const item = (itemData || []).find((i) => i.id === req.item_id);
          const estCount = allEsts.filter((e) => e.request_id === req.id).length;
          return {
            id: req.id,
            itemName: item?.item_name || "Unknown item",
            category: item?.category || "Other",
            image: item?.image_url || undefined,
            status: req.status,
            createdAt: req.created_at,
            estimateCount: estCount,
          };
        });

        setRequests(formatted);
      } catch (err) {
        if (!cancelled) setError(err.message || "Could not load dashboard.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadDashboard();
    return () => {
      cancelled = true;
    };
  }, [user]);

  if (loading) {
    return (
      <div>
        <div className="page-head">
          <div>
            <h1>Dashboard</h1>
            <p>Loading your repair activity...</p>
          </div>
        </div>
        <SkeletonRows count={4} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="empty-state">
        <h3>Could not load dashboard</h3>
        <p>{error}</p>
      </div>
    );
  }

  const activeRequests = requests.filter((r) =>
    ["open", "quoted", "assigned", "in_progress", "ready_for_delivery"].includes(r.status)
  );
  const ongoingRepairs = requests.filter((r) =>
    ["assigned", "in_progress", "ready_for_delivery"].includes(r.status)
  );
  const completed = requests.filter((r) => r.status === "completed");
  const firstName = profile?.name?.split(" ")[0] || user?.email?.split("@")[0] || "there";

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Welcome back, {firstName}</h1>
          <p>Here's a live overview of your items, quotations, and repairs.</p>
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <Button as={Link} to="/repairers" variant="secondary">
            Find repairers
          </Button>
          <Button as={Link} to="/create-item" variant="primary">
            Report broken item
          </Button>
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat-card">
          <div className="num">{items.length}</div>
          <div className="label">Total items</div>
        </div>
        <div className="stat-card">
          <div className="num">{activeRequests.length}</div>
          <div className="label">Active requests</div>
        </div>
        <div className="stat-card">
          <div className="num">{pendingQuotes}</div>
          <div className="label">Pending quotations</div>
        </div>
        <div className="stat-card">
          <div className="num">{completed.length}</div>
          <div className="label">Completed repairs</div>
        </div>
      </div>

      {ongoingRepairs.length > 0 && (
        <div className="rl-callout" style={{ marginBottom: 32 }}>
          <div>
            <strong>{ongoingRepairs.length} ongoing repair{ongoingRepairs.length > 1 ? "s" : ""}</strong>
            <p style={{ margin: "4px 0 0", fontSize: "0.9rem", color: "var(--bark-soft)" }}>
              Track progress, message your repairer, or confirm completion when ready.
            </p>
          </div>
          <Button as={Link} to="/repair-requests" variant="sage" size="sm">
            Track repairs
          </Button>
        </div>
      )}

      <div className="section-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", maxWidth: "none", marginBottom: 20 }}>
        <h2 style={{ margin: 0 }}>Your items</h2>
        {items.length > 0 && (
          <Link to="/my-items" className="rl-inline-link">View all →</Link>
        )}
      </div>

      {items.length === 0 ? (
        <div className="empty-state">
          <h3>No items yet</h3>
          <p>Add your first damaged item to publish a repair request and receive quotations.</p>
          <Button as={Link} to="/create-item" variant="primary">Report broken item</Button>
        </div>
      ) : (
        <div className="card-grid">
          {items.slice(0, 3).map((item) => (
            <ItemCard
              key={item.id}
              item={{
                ...item,
                name: item.item_name,
                image: item.image_url,
              }}
            />
          ))}
        </div>
      )}

      <div className="section-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", maxWidth: "none", margin: "44px 0 20px" }}>
        <h2 style={{ margin: 0 }}>Recent repair requests</h2>
        {requests.length > 0 && (
          <Link to="/repair-requests" className="rl-inline-link">View all →</Link>
        )}
      </div>

      {requests.length === 0 ? (
        <div className="empty-state">
          <h3>No repair requests yet</h3>
          <p>Publish a request from any item to start comparing quotations from local repairers.</p>
        </div>
      ) : (
        <div className="row-list">
          {requests.slice(0, 5).map((req) => (
            <Link key={req.id} to={`/repair-requests/${req.id}`} className="row-card">
              <div className="row-card-main">
                <Photo src={req.image} alt={req.itemName} className="row-thumb" />
                <div>
                  <div className="row-title">{req.itemName}</div>
                  <div className="row-sub">
                    {req.category} · {req.estimateCount} quotation{req.estimateCount === 1 ? "" : "s"} · {formatDate(req.createdAt)}
                  </div>
                </div>
              </div>
              <div className="row-side">
                <StatusBadge status={req.status} />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
