import { useCallback, useEffect, useRef, useState } from "react";
import Button from "../components/Button";
import { apiRequest, uploadImageToStorage } from "../lib/api";
import { supabase } from "../lib/supabase";
import { useApp } from "../context/useApp";

export default function Profile() {
  const { user, refreshProfile, showToast } = useApp();
  const fileInputRef = useRef(null);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [location, setLocation] = useState("");
  const [avatarUrl, setAvatarUrl] = useState(null);
  const [email, setEmail] = useState("");
  const [itemsCount, setItemsCount] = useState(0);
  const [completedRepairs, setCompletedRepairs] = useState(0);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  const loadProfile = useCallback(async () => {
    if (!user) return;
    try {
      setLoading(true);
      setError("");
      const data = await apiRequest("/api/profiles/me");
      const p = data.profile;
      setName(p.name || "");
      setPhone(p.phone || "");
      setLocation(p.location || "");
      setAvatarUrl(p.avatar_url || null);
      setEmail(p.email || user.email || "");

      const [{ count: itemCount }, { count: doneCount }] = await Promise.all([
        supabase.from("items").select("id", { count: "exact", head: true }).eq("owner_id", user.id),
        supabase
          .from("repair_jobs")
          .select("id", { count: "exact", head: true })
          .eq("owner_id", user.id)
          .eq("status", "completed"),
      ]);
      setItemsCount(itemCount || 0);
      setCompletedRepairs(doneCount || 0);
    } catch (err) {
      setError(err.message || "Unable to load your profile.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    let active = true;
    async function init() {
      await Promise.resolve();
      if (active) await loadProfile();
    }
    init();
    return () => {
      active = false;
    };
  }, [loadProfile]);

  async function handleAvatarChange(e) {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    try {
      setUploading(true);
      setError("");
      const uploaded = await uploadImageToStorage(file, `avatars/${user.id}`);
      const res = await apiRequest("/api/profiles/me", {
        method: "PATCH",
        body: { avatarUrl: uploaded.storagePath },
      });
      setAvatarUrl(res.profile?.avatar_url || uploaded.previewUrl || null);
      await refreshProfile();
      showToast("Profile photo updated.", "success");
    } catch (err) {
      setError(err.message || "Unable to update photo.");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    try {
      setSaving(true);
      setError("");
      await apiRequest("/api/profiles/me", {
        method: "PATCH",
        body: {
          name: name.trim(),
          phone: phone.trim() || null,
          location: location.trim() || null,
        },
      });
      await refreshProfile();
      showToast("Profile saved.", "success");
    } catch (err) {
      setError(err.message || "Failed to save profile.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="empty-state"><h3>Loading profile...</h3></div>;

  return (
    <div style={{ maxWidth: 680 }}>
      <div className="page-head">
        <div>
          <h1>Profile & settings</h1>
          <p>Manage your account details and contact information.</p>
        </div>
      </div>

      <div className="profile-header">
        <div className="avatar-upload">
          <div
            className="avatar"
            style={
              avatarUrl
                ? { backgroundImage: `url(${avatarUrl})`, backgroundSize: "cover", backgroundPosition: "center" }
                : {}
            }
          />
          <button
            type="button"
            className="avatar-edit-btn"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
          >
            {uploading ? "Uploading..." : "Change photo"}
          </button>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            ref={fileInputRef}
            style={{ display: "none" }}
            onChange={handleAvatarChange}
          />
        </div>
        <div>
          <h3 style={{ marginBottom: 4 }}>{name || "Customer"}</h3>
          <p style={{ margin: 0, color: "var(--bark-soft)" }}>{email}</p>
        </div>
      </div>

      {error && <div className="rl-alert rl-alert-error">{error}</div>}

      <form onSubmit={handleSave} className="card" style={{ marginBottom: 24 }}>
        <div className="form-group">
          <label className="form-label" htmlFor="prof-name">Full name</label>
          <input id="prof-name" className="form-input" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="prof-phone">Phone (kept private)</label>
            <input id="prof-phone" className="form-input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91..." />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="prof-loc">Approximate city / area</label>
            <input id="prof-loc" className="form-input" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Mumbai, Maharashtra" />
          </div>
        </div>
        <Button type="submit" variant="primary" disabled={saving}>
          {saving ? "Saving..." : "Save changes"}
        </Button>
      </form>

      <div className="stat-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <div className="stat-card">
          <div className="num">{itemsCount}</div>
          <div className="label">Items reported</div>
        </div>
        <div className="stat-card">
          <div className="num">{completedRepairs}</div>
          <div className="label">Repairs completed</div>
        </div>
      </div>
    </div>
  );
}
