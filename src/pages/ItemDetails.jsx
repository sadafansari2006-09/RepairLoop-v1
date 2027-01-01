import { useEffect, useState } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import StatusBadge from "../components/StatusBadge";
import Button from "../components/Button";
import Photo from "../components/Photo";
import ConfirmModal from "../components/ConfirmModal";
import { apiRequest, formatCurrency, formatDate } from "../lib/api";
import { useApp } from "../context/useApp";

export default function ItemDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { showToast } = useApp();

  const [item, setItem] = useState(null);
  const [requests, setRequests] = useState([]);
  const [activeImage, setActiveImage] = useState(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [creatingReq, setCreatingReq] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function loadItem() {
      try {
        setLoading(true);
        setError("");
        const data = await apiRequest(`/api/items/${id}`);
        if (cancelled) return;
        setItem(data.item);
        setRequests(data.requests || []);
        setActiveImage(data.item?.images?.[0]?.public_url || data.item?.image_url || null);
      } catch (err) {
        if (!cancelled) setError(err.message || "Unable to load this item.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadItem();
    return () => {
      cancelled = true;
    };
  }, [id]);

  async function handleRequestRepair() {
    try {
      setCreatingReq(true);
      setError("");
      const data = await apiRequest("/api/repair-requests", {
        method: "POST",
        body: { itemId: item.id },
      });
      showToast("Repair request published!", "success");
      navigate(`/repair-requests/${data.request.id}`);
    } catch (err) {
      setError(err.message || "Failed to create repair request.");
    } finally {
      setCreatingReq(false);
    }
  }

  async function handleDeleteItem() {
    try {
      setDeleting(true);
      await apiRequest(`/api/items/${item.id}`, { method: "DELETE" });
      showToast("Item deleted.", "info");
      navigate("/my-items", { replace: true });
    } catch (err) {
      setError(err.message || "Could not delete item.");
      setShowDelete(false);
    } finally {
      setDeleting(false);
    }
  }

  if (loading) return <div className="empty-state"><h3>Loading item...</h3></div>;

  if (!item) {
    return (
      <div className="empty-state">
        <h3>Item not found</h3>
        <p>{error || "This item does not exist or you don't have access."}</p>
        <Button as={Link} to="/my-items" variant="secondary">Back to my items</Button>
      </div>
    );
  }

  const gallery =
    item.images && item.images.length > 0
      ? item.images.map((i) => i.public_url)
      : item.image_url
      ? [item.image_url]
      : [];

  const activeRequest = requests.find((r) =>
    ["open", "quoted", "assigned", "in_progress", "ready_for_delivery"].includes(r.status)
  );

  return (
    <div style={{ maxWidth: 960 }}>
      <Link to="/my-items" className="rl-back-link">← Back to my items</Link>

      <div className="hero-grid" style={{ gap: 40, marginTop: 16, marginBottom: 40, alignItems: "start" }}>
        <div>
          <Photo src={activeImage} alt={item.item_name} className="photo-generic" />
          {gallery.length > 1 && (
            <div className="upload-thumbs" style={{ marginTop: 12 }}>
              {gallery.map((url, idx) => (
                <button
                  key={url}
                  type="button"
                  onClick={() => setActiveImage(url)}
                  className={`rl-gallery-thumb ${activeImage === url ? "active" : ""}`}
                >
                  <img src={url} alt={`${item.item_name} ${idx + 1}`} className="upload-thumb-img" />
                </button>
              ))}
            </div>
          )}
        </div>

        <div>
          <StatusBadge status={item.status} />
          <h1 style={{ marginTop: 12, fontSize: "2.2rem" }}>{item.item_name}</h1>
          <p style={{ color: "var(--bark-soft)", marginBottom: 18 }}>
            {item.category}
            {item.brand ? ` · ${item.brand}` : ""}
            {item.created_at ? ` · Added ${formatDate(item.created_at)}` : ""}
          </p>

          <p>{item.description}</p>
          {item.damage_description && (
            <p style={{ color: "var(--bark-soft)" }}>
              <strong>Damage notes:</strong> {item.damage_description}
            </p>
          )}
          {(item.estimated_value != null || item.estimated_weight_kg != null) && (
            <div className="rl-meta-pills">
              {item.estimated_value != null && (
                <span>Est. replacement: {formatCurrency(item.estimated_value)}</span>
              )}
              {item.estimated_weight_kg != null && (
                <span>Weight: {item.estimated_weight_kg} kg</span>
              )}
            </div>
          )}

          {error && <div className="rl-alert rl-alert-error" style={{ marginTop: 16 }}>{error}</div>}

          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 24 }}>
            {activeRequest ? (
              <Button as={Link} to={`/repair-requests/${activeRequest.id}`} variant="primary">
                View active repair request
              </Button>
            ) : (
              <Button onClick={handleRequestRepair} variant="primary" disabled={creatingReq}>
                {creatingReq ? "Publishing..." : "Publish repair request"}
              </Button>
            )}
            <Button as={Link} to={`/items/${item.id}/edit`} variant="secondary">
              Edit item
            </Button>
            <Button variant="ghost" onClick={() => setShowDelete(true)}>
              Delete
            </Button>
          </div>
        </div>
      </div>

      {requests.length > 0 && (
        <section>
          <h2>Repair history for this item</h2>
          <div className="row-list">
            {requests.map((r) => (
              <Link key={r.id} to={`/repair-requests/${r.id}`} className="row-card">
                <div>
                  <div className="row-title">Request #{r.id.slice(0, 8)}</div>
                  <div className="row-sub">Submitted {formatDate(r.created_at)}</div>
                </div>
                <StatusBadge status={r.status} />
              </Link>
            ))}
          </div>
        </section>
      )}

      <ConfirmModal
        open={showDelete}
        title="Delete this item?"
        message="This permanently removes the item. Items linked to active repair jobs cannot be deleted."
        confirmLabel="Delete item"
        danger
        loading={deleting}
        onConfirm={handleDeleteItem}
        onCancel={() => setShowDelete(false)}
      />
    </div>
  );
}
