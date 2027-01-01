import { useEffect, useState } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import Button from "../components/Button";
import { apiRequest, ITEM_CATEGORIES } from "../lib/api";
import { useApp } from "../context/useApp";

export default function EditItem() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { showToast } = useApp();

  const [itemName, setItemName] = useState("");
  const [category, setCategory] = useState(ITEM_CATEGORIES[0]);
  const [brand, setBrand] = useState("");
  const [description, setDescription] = useState("");
  const [damageDescription, setDamageDescription] = useState("");
  const [estimatedValue, setEstimatedValue] = useState("");
  const [estimatedWeightKg, setEstimatedWeightKg] = useState("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    async function load() {
      try {
        const data = await apiRequest(`/api/items/${id}`);
        const item = data.item;
        setItemName(item.item_name || "");
        setCategory(item.category || ITEM_CATEGORIES[0]);
        setBrand(item.brand || "");
        setDescription(item.description || "");
        setDamageDescription(item.damage_description || "");
        setEstimatedValue(item.estimated_value ?? "");
        setEstimatedWeightKg(item.estimated_weight_kg ?? "");
      } catch (err) {
        setError(err.message || "Could not load item.");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [id]);

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await apiRequest(`/api/items/${id}`, {
        method: "PATCH",
        body: {
          itemName: itemName.trim(),
          category,
          brand: brand.trim() || null,
          description: description.trim(),
          damageDescription: damageDescription.trim() || null,
          estimatedValue: estimatedValue !== "" ? Number(estimatedValue) : null,
          estimatedWeightKg: estimatedWeightKg !== "" ? Number(estimatedWeightKg) : null,
        },
      });
      showToast("Item updated.", "success");
      navigate(`/items/${id}`);
    } catch (err) {
      setError(err.message || "Failed to update item.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="empty-state"><h3>Loading item...</h3></div>;

  return (
    <div style={{ maxWidth: 680 }}>
      <div className="page-head">
        <div>
          <h1>Edit item</h1>
          <p>Update details for this item.</p>
        </div>
        <Button as={Link} to={`/items/${id}`} variant="secondary" size="sm">Cancel</Button>
      </div>

      <form onSubmit={handleSubmit} className="card">
        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="edit-name">Item name *</label>
            <input id="edit-name" className="form-input" value={itemName} onChange={(e) => setItemName(e.target.value)} required />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="edit-brand">Brand</label>
            <input id="edit-brand" className="form-input" value={brand} onChange={(e) => setBrand(e.target.value)} />
          </div>
        </div>
        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="edit-cat">Category</label>
            <select id="edit-cat" className="form-select" value={category} onChange={(e) => setCategory(e.target.value)}>
              {ITEM_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="edit-value">Est. replacement value ₹</label>
            <input id="edit-value" className="form-input" type="number" min="0" value={estimatedValue} onChange={(e) => setEstimatedValue(e.target.value)} />
          </div>
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="edit-desc">Description *</label>
          <textarea id="edit-desc" className="form-textarea" value={description} onChange={(e) => setDescription(e.target.value)} required />
        </div>
        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="edit-damage">Damage description</label>
            <input id="edit-damage" className="form-input" value={damageDescription} onChange={(e) => setDamageDescription(e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="edit-weight">Weight (kg)</label>
            <input id="edit-weight" className="form-input" type="number" min="0" step="0.1" value={estimatedWeightKg} onChange={(e) => setEstimatedWeightKg(e.target.value)} />
          </div>
        </div>

        {error && <div className="rl-alert rl-alert-error">{error}</div>}

        <Button type="submit" variant="primary" disabled={saving}>
          {saving ? "Saving..." : "Save changes"}
        </Button>
      </form>
    </div>
  );
}
