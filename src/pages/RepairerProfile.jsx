import { useCallback, useEffect, useRef, useState } from "react";
import Button from "../components/Button";
import { apiRequest, ITEM_CATEGORIES, uploadImageToStorage } from "../lib/api";
import { supabase } from "../lib/supabase";
import { useApp } from "../context/useApp";

export default function RepairerProfile() {
  const { user, refreshProfile, showToast } = useApp();
  const fileInputRef = useRef(null);

  const [name, setName] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [bio, setBio] = useState("");
  const [specializations, setSpecializations] = useState("");
  const [serviceCategories, setServiceCategories] = useState([]);
  const [yearsExperience, setYearsExperience] = useState(0);
  const [serviceLocation, setServiceLocation] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [serviceRadiusKm, setServiceRadiusKm] = useState(15);
  const [isAvailable, setIsAvailable] = useState(true);
  const [phone, setPhone] = useState("");
  const [avatarUrl, setAvatarUrl] = useState(null);
  const [rating, setRating] = useState(0);
  const [completedJobs, setCompletedJobs] = useState(0);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!user) return;
    try {
      setLoading(true);
      const data = await apiRequest("/api/profiles/me");
      const p = data.profile;
      const rp = data.repairerProfile;
      setName(p.name || "");
      setPhone(p.phone || "");
      setAvatarUrl(p.avatar_url || null);
      setBusinessName(rp?.business_name || p.shop_name || "");
      setBio(rp?.bio || "");
      setSpecializations((rp?.specializations || (p.specialty ? [p.specialty] : [])).join(", "));
      setServiceCategories(rp?.service_categories || []);
      setYearsExperience(rp?.years_experience ?? 0);
      setServiceLocation(rp?.service_location || p.location || "");
      setLatitude(rp?.latitude ?? "");
      setLongitude(rp?.longitude ?? "");
      setServiceRadiusKm(rp?.service_radius_km ?? 15);
      setIsAvailable(rp?.is_available ?? true);
      setRating(Number(rp?.avg_rating ?? p.rating ?? 0));

      const { count } = await supabase
        .from("repair_jobs")
        .select("id", { count: "exact", head: true })
        .eq("repairer_id", user.id)
        .eq("status", "completed");
      setCompletedJobs(count || 0);
    } catch (err) {
      setError(err.message || "Could not load repairer profile.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    let active = true;
    async function init() {
      await Promise.resolve();
      if (active) await load();
    }
    init();
    return () => {
      active = false;
    };
  }, [load]);

  function toggleCategory(cat) {
    setServiceCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  }

  async function handleAvatarChange(e) {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    try {
      setUploading(true);
      const uploaded = await uploadImageToStorage(file, `avatars/${user.id}`);
      const res = await apiRequest("/api/profiles/me", {
        method: "PATCH",
        body: { avatarUrl: uploaded.storagePath },
      });
      setAvatarUrl(res.profile?.avatar_url || uploaded.previewUrl || null);
      await refreshProfile();
      showToast("Workshop photo updated.", "success");
    } catch (err) {
      setError(err.message || "Photo upload failed.");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  function handleUseLocation() {
    if (!navigator.geolocation) {
      showToast("Geolocation is not supported by your browser.", "error");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatitude(pos.coords.latitude.toFixed(5));
        setLongitude(pos.coords.longitude.toFixed(5));
        showToast("Approximate workshop coordinates captured.", "success");
      },
      () => showToast("Location permission denied. You can enter coordinates manually.", "info")
    );
  }

  async function handleSave(e) {
    e.preventDefault();
    try {
      setSaving(true);
      setError("");
      const specs = specializations
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await apiRequest("/api/repairers/me", {
        method: "PUT",
        body: {
          name: name.trim(),
          businessName: businessName.trim() || undefined,
          bio: bio.trim() || null,
          specializations: specs,
          serviceCategories,
          yearsExperience: Number(yearsExperience) || 0,
          serviceLocation: serviceLocation.trim() || null,
          latitude: latitude !== "" ? Number(latitude) : null,
          longitude: longitude !== "" ? Number(longitude) : null,
          serviceRadiusKm: Number(serviceRadiusKm) || 15,
          isAvailable,
          phone: phone.trim() || null,
        },
      });
      await refreshProfile();
      if (res.migrationRequired) {
        showToast(res.message, "info");
      } else {
        showToast("Workshop profile saved!", "success");
      }
    } catch (err) {
      setError(err.message || "Could not save profile.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="empty-state"><h3>Loading repairer profile...</h3></div>;

  return (
    <div style={{ maxWidth: 740 }}>
      <div className="page-head">
        <div>
          <h1>Repairer profile & settings</h1>
          <p>This information helps customers discover and trust your workshop.</p>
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
          <h3 style={{ marginBottom: 4 }}>{businessName || name || "Repair Workshop"}</h3>
          <p style={{ margin: 0, color: "var(--bark-soft)" }}>
            ★ {rating > 0 ? rating.toFixed(1) : "No ratings yet"} · {completedJobs} completed jobs
          </p>
        </div>
      </div>

      {error && <div className="rl-alert rl-alert-error">{error}</div>}

      <form onSubmit={handleSave} className="card">
        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="rep-name">Contact name *</label>
            <input id="rep-name" className="form-input" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="rep-shop">Business / workshop name</label>
            <input id="rep-shop" className="form-input" value={businessName} onChange={(e) => setBusinessName(e.target.value)} />
          </div>
        </div>

        <div className="form-group">
          <label className="form-label" htmlFor="rep-bio">Business description</label>
          <textarea id="rep-bio" className="form-textarea" value={bio} onChange={(e) => setBio(e.target.value)} placeholder="Describe your repair services, workshop, and approach." />
        </div>

        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="rep-specs">Specializations (comma-separated)</label>
            <input id="rep-specs" className="form-input" value={specializations} onChange={(e) => setSpecializations(e.target.value)} placeholder="Laptops, Soldering, Brakes" />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="rep-exp">Years of experience</label>
            <input id="rep-exp" className="form-input" type="number" min="0" max="80" value={yearsExperience} onChange={(e) => setYearsExperience(e.target.value)} />
          </div>
        </div>

        <div className="form-group">
          <label className="form-label">Service categories</label>
          <div className="rl-chip-group">
            {ITEM_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                className={`rl-chip ${serviceCategories.includes(cat) ? "active" : ""}`}
                onClick={() => toggleCategory(cat)}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="rep-loc">Service area / city</label>
            <input id="rep-loc" className="form-input" value={serviceLocation} onChange={(e) => setServiceLocation(e.target.value)} placeholder="e.g. Andheri West, Mumbai" />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="rep-radius">Service radius (km)</label>
            <input id="rep-radius" className="form-input" type="number" min="1" max="500" value={serviceRadiusKm} onChange={(e) => setServiceRadiusKm(e.target.value)} />
          </div>
        </div>

        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="rep-lat">Approx. Latitude (for map)</label>
            <input id="rep-lat" className="form-input" type="number" step="any" value={latitude} onChange={(e) => setLatitude(e.target.value)} placeholder="19.0760" />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="rep-lng">Approx. Longitude (for map)</label>
            <input id="rep-lng" className="form-input" type="number" step="any" value={longitude} onChange={(e) => setLongitude(e.target.value)} placeholder="72.8777" />
          </div>
        </div>

        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 20 }}>
          <Button type="button" variant="secondary" size="sm" onClick={handleUseLocation}>
            <i className="bi bi-geo-alt" /> Use current coordinates
          </Button>
          <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
            <input type="checkbox" checked={isAvailable} onChange={(e) => setIsAvailable(e.target.checked)} />
            Available for new repair requests
          </label>
        </div>

        <Button type="submit" variant="primary" disabled={saving}>
          {saving ? "Saving..." : "Save workshop profile"}
        </Button>
      </form>
    </div>
  );
}
