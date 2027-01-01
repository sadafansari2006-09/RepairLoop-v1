import { useState, useRef, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import Button from "../components/Button";
import { useApp } from "../context/useApp";
import {
  apiRequest,
  ITEM_CATEGORIES,
  uploadImageToStorage,
  validateImageFile,
} from "../lib/api";

const MAX_PHOTOS = 5;

export default function CreateItem() {
  const { user, showToast } = useApp();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const fileInputRef = useRef(null);

  const preCategory = searchParams.get("category");
  const initialCat = ITEM_CATEGORIES.includes(preCategory) ? preCategory : ITEM_CATEGORIES[0];

  const [name, setName] = useState(searchParams.get("name") || "");
  const [category, setCategory] = useState(initialCat);
  const [brand, setBrand] = useState("");
  const [description, setDescription] = useState(searchParams.get("description") || "");
  const [damageDescription, setDamageDescription] = useState("");
  const [estimatedValue, setEstimatedValue] = useState("");
  const [estimatedWeightKg, setEstimatedWeightKg] = useState("");

  // Optional immediate repair request fields
  const [publishNow, setPublishNow] = useState(true);
  const [preferredBudget, setPreferredBudget] = useState("");
  const [preferredDate, setPreferredDate] = useState("");
  const [approximateLocation, setApproximateLocation] = useState("");

  // Multiple photos with previews
  const [photos, setPhotos] = useState([]); // { file, preview }
  const [uploadProgress, setUploadProgress] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    return () => {
      photos.forEach((p) => URL.revokeObjectURL(p.preview));
    };
  }, [photos]);

  function handleFileChange(e) {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const remaining = MAX_PHOTOS - photos.length;
    if (remaining <= 0) {
      setError(`You can upload up to ${MAX_PHOTOS} photos per item.`);
      return;
    }

    const added = [];
    for (const file of files.slice(0, remaining)) {
      const validationErr = validateImageFile(file);
      if (validationErr) {
        setError(validationErr);
        return;
      }
      added.push({ file, preview: URL.createObjectURL(file) });
    }

    setError("");
    setPhotos((prev) => [...prev, ...added]);
    e.target.value = "";
  }

  function removePhoto(index) {
    setPhotos((prev) => {
      const removed = prev[index];
      if (removed) URL.revokeObjectURL(removed.preview);
      return prev.filter((_, i) => i !== index);
    });
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!user) return;
    setLoading(true);
    setError("");
    setUploadProgress(0);

    try {
      const uploadedImages = [];
      for (let i = 0; i < photos.length; i += 1) {
        const uploaded = await uploadImageToStorage(photos[i].file, user.id);
        uploadedImages.push(uploaded);
        setUploadProgress(Math.round(((i + 1) / photos.length) * 100));
      }

      const itemRes = await apiRequest("/api/items", {
        method: "POST",
        body: {
          itemName: name.trim(),
          category,
          brand: brand.trim() || null,
          description: description.trim(),
          damageDescription: damageDescription.trim() || null,
          estimatedValue: estimatedValue ? Number(estimatedValue) : null,
          estimatedWeightKg: estimatedWeightKg ? Number(estimatedWeightKg) : null,
          imageUrl: uploadedImages[0]?.storagePath || null,
          images: uploadedImages.map(({ storagePath }) => ({
            storagePath,
            publicUrl: storagePath,
          })),
        },
      });

      const createdItem = itemRes.item;
      if (!createdItem) throw new Error("Item was not returned by server.");

      if (publishNow) {
        const reqRes = await apiRequest("/api/repair-requests", {
          method: "POST",
          body: {
            itemId: createdItem.id,
            requirements: damageDescription.trim() || null,
            preferredBudget: preferredBudget ? Number(preferredBudget) : null,
            preferredDate: preferredDate || null,
            approximateLocation: approximateLocation.trim() || null,
          },
        });
        showToast("Item added and repair request published!", "success");
        navigate(`/repair-requests/${reqRes.request.id}`);
      } else {
        showToast("Item saved to My Items.", "success");
        navigate(`/items/${createdItem.id}`);
      }
    } catch (err) {
      setError(err.message || "Could not submit your item.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ maxWidth: 720 }}>
      <div className="page-head">
        <div>
          <h1>Report a damaged item</h1>
          <p>Add photos and details so local repairers can send accurate quotations.</p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="card">
        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="item-name">Item name *</label>
            <input
              id="item-name"
              className="form-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Dell Inspiron 15 Laptop"
              required
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="item-brand">Brand (optional)</label>
            <input
              id="item-brand"
              className="form-input"
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
              placeholder="e.g. Dell, Sony, Hero"
            />
          </div>
        </div>

        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="item-cat">Category *</label>
            <select
              id="item-cat"
              className="form-select"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {ITEM_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="item-value">Est. replacement value ₹ (optional)</label>
            <input
              id="item-value"
              className="form-input"
              type="number"
              min="0"
              value={estimatedValue}
              onChange={(e) => setEstimatedValue(e.target.value)}
              placeholder="Used for real savings analytics"
            />
          </div>
        </div>

        <div className="form-group">
          <label className="form-label" htmlFor="item-desc">Item & problem description *</label>
          <textarea
            id="item-desc"
            className="form-textarea"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe what is broken, when it started, and any helpful context."
            required
          />
        </div>

        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="item-damage">Specific damage / requirements (optional)</label>
            <input
              id="item-damage"
              className="form-input"
              value={damageDescription}
              onChange={(e) => setDamageDescription(e.target.value)}
              placeholder="e.g. Screen cracked, hinge loose"
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="item-weight">Approx. weight in kg (optional)</label>
            <input
              id="item-weight"
              className="form-input"
              type="number"
              min="0"
              step="0.1"
              value={estimatedWeightKg}
              onChange={(e) => setEstimatedWeightKg(e.target.value)}
              placeholder="Improves waste-avoided estimate"
            />
          </div>
        </div>

        <div className="form-group">
          <label className="form-label">Damage photos (up to {MAX_PHOTOS}, JPG/PNG/WebP/GIF, max 5 MB each)</label>
          <div
            className="upload-box"
            role="button"
            tabIndex={0}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => e.key === "Enter" && fileInputRef.current?.click()}
          >
            <i className="bi bi-cloud-arrow-up" style={{ fontSize: "1.6rem", display: "block", marginBottom: 6 }} />
            {photos.length === 0
              ? "Click to upload damaged item photos"
              : `${photos.length} / ${MAX_PHOTOS} photo(s) selected — click to add more`}
          </div>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            multiple
            ref={fileInputRef}
            onChange={handleFileChange}
            style={{ display: "none" }}
          />
          {photos.length > 0 && (
            <div className="upload-thumbs">
              {photos.map((p, idx) => (
                <div key={p.preview} className="rl-thumb-wrap">
                  <img src={p.preview} alt={`Preview ${idx + 1}`} className="upload-thumb-img" />
                  <button
                    type="button"
                    className="rl-thumb-remove"
                    aria-label="Remove photo"
                    onClick={() => removePhoto(idx)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
          {loading && photos.length > 0 && uploadProgress > 0 && (
            <div className="rl-progress">
              <div className="rl-progress-bar" style={{ width: `${uploadProgress}%` }} />
            </div>
          )}
        </div>

        <hr className="divider" style={{ margin: "24px 0" }} />

        <div className="form-group">
          <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={publishNow}
              onChange={(e) => setPublishNow(e.target.checked)}
            />
            Publish a repair request right away
          </label>
        </div>

        {publishNow && (
          <div className="form-row">
            <div className="form-group">
              <label className="form-label" htmlFor="req-budget">Preferred budget ₹ (optional)</label>
              <input
                id="req-budget"
                className="form-input"
                type="number"
                min="0"
                value={preferredBudget}
                onChange={(e) => setPreferredBudget(e.target.value)}
                placeholder="e.g. 2500"
              />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="req-date">Preferred date (optional)</label>
              <input
                id="req-date"
                className="form-input"
                type="date"
                value={preferredDate}
                onChange={(e) => setPreferredDate(e.target.value)}
              />
            </div>
            <div className="form-group" style={{ gridColumn: "1 / -1" }}>
              <label className="form-label" htmlFor="req-loc">Approximate area / city (never exposes exact address)</label>
              <input
                id="req-loc"
                className="form-input"
                value={approximateLocation}
                onChange={(e) => setApproximateLocation(e.target.value)}
                placeholder="e.g. Bandra West, Mumbai"
              />
            </div>
          </div>
        )}

        {error && <div className="rl-alert rl-alert-error" role="alert">{error}</div>}

        <Button type="submit" variant="primary" disabled={loading}>
          {loading
            ? uploadProgress > 0 && uploadProgress < 100
              ? `Uploading photos (${uploadProgress}%)...`
              : "Saving..."
            : publishNow
            ? "Save item & publish request"
            : "Save item"}
        </Button>
      </form>
    </div>
  );
}
