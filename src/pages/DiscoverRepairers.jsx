import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import Button from "../components/Button";
import { SkeletonRows } from "../components/Skeleton";
import { apiRequest, ITEM_CATEGORIES } from "../lib/api";

// Lightweight Leaflet map wrapper (no react-leaflet React 19 peer dependency conflicts)
function RepairerMap({ repairers, center }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current).setView([19.076, 72.8777], 11);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 18,
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    const mappable = repairers.filter(
      (r) => Number.isFinite(Number(r.latitude)) && Number.isFinite(Number(r.longitude))
    );

    mappable.forEach((r) => {
      const marker = L.circleMarker([Number(r.latitude), Number(r.longitude)], {
        radius: 9,
        fillColor: "#3F5D48",
        color: "#FFFFFF",
        weight: 2,
        opacity: 1,
        fillOpacity: 0.9,
      });
      const safeName = String(r.businessName || r.name).replace(/[<>&"']/g, "");
      const safeLoc = String(r.serviceLocation || "").replace(/[<>&"']/g, "");
      marker.bindPopup(
        `<div style="min-width:160px">
          <strong>${safeName}</strong><br/>
          <span style="font-size:12px;color:#5A4736">${safeLoc}</span><br/>
          ${r.avgRating > 0 ? `<span style="font-size:12px">★ ${r.avgRating.toFixed(1)}</span> · ` : ""}
          <span style="font-size:12px">${r.completedJobs} jobs</span><br/>
          <a href="/repairers/${encodeURIComponent(r.id)}" style="font-size:12px;color:#8B4830;font-weight:600">View profile →</a>
        </div>`
      );
      marker.addTo(layer);
    });

    if (mappable.length > 0) {
      const bounds = L.latLngBounds(
        mappable.map((r) => [Number(r.latitude), Number(r.longitude)])
      );
      map.fitBounds(bounds.pad(0.2), { maxZoom: 13 });
    } else {
      map.setView(center, 11);
    }
  }, [repairers, center]);

  return <div ref={containerRef} className="rl-map-container" aria-label="Repairer locations map" />;
}

export default function DiscoverRepairers() {
  const [repairers, setRepairers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [view, setView] = useState("list"); // "list" | "map"

  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [category, setCategory] = useState("all");
  const [minRating, setMinRating] = useState("0");
  const [maxDistance, setMaxDistance] = useState("");
  const [coords, setCoords] = useState(null); // { lat, lng }
  const [manualLat, setManualLat] = useState("");
  const [manualLng, setManualLng] = useState("");
  const [locNotice, setLocNotice] = useState("");

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(search), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        setLoading(true);
        setError("");
        const params = new URLSearchParams();
        if (debounced.trim()) params.set("q", debounced.trim());
        if (category !== "all") params.set("category", category);
        if (Number(minRating) > 0) params.set("minRating", minRating);
        if (coords) {
          params.set("lat", String(coords.lat));
          params.set("lng", String(coords.lng));
          if (maxDistance) params.set("maxDistanceKm", maxDistance);
        }

        const data = await apiRequest(`/api/repairers?${params.toString()}`, { auth: false });
        if (!cancelled) setRepairers(data.repairers || []);
      } catch (err) {
        if (!cancelled) setError(err.message || "Could not load repairers.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [debounced, category, minRating, coords, maxDistance]);

  function handleUseMyLocation() {
    if (!navigator.geolocation) {
      setLocNotice("Geolocation is unavailable in your browser. Enter coordinates manually below.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const next = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setCoords(next);
        setManualLat(next.lat.toFixed(4));
        setManualLng(next.lng.toFixed(4));
        setLocNotice("Distance sorting enabled using your approximate browser location.");
      },
      () => {
        setLocNotice("Location permission denied. You can enter coordinates manually (e.g. Mumbai: 19.0760, 72.8777).");
      }
    );
  }

  function applyManualCoords(e) {
    e.preventDefault();
    const lat = Number(manualLat);
    const lng = Number(manualLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    setCoords({ lat, lng });
    setLocNotice(`Showing distances from (${lat.toFixed(3)}, ${lng.toFixed(3)}).`);
  }

  const mappableCount = repairers.filter(
    (r) => r.latitude != null && r.longitude != null
  ).length;

  return (
    <div className="container" style={{ paddingTop: 32, paddingBottom: 64 }}>
      <div className="page-head">
        <div>
          <h1>Discover repairers</h1>
          <p>Browse independent local workshops by specialty, rating, and approximate distance.</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <Button variant={view === "list" ? "primary" : "secondary"} size="sm" onClick={() => setView("list")}>
            <i className="bi bi-list-ul" /> List
          </Button>
          <Button variant={view === "map" ? "primary" : "secondary"} size="sm" onClick={() => setView("map")}>
            <i className="bi bi-map" /> Map
          </Button>
        </div>
      </div>

      <div className="rl-filter-bar">
        <input
          className="form-input"
          type="search"
          placeholder="Search workshop, skill, or area..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select className="form-select" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="all">All categories</option>
          {ITEM_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select className="form-select" value={minRating} onChange={(e) => setMinRating(e.target.value)}>
          <option value="0">Any rating</option>
          <option value="4">4.0+ stars</option>
          <option value="4.5">4.5+ stars</option>
        </select>
        <select className="form-select" value={maxDistance} onChange={(e) => setMaxDistance(e.target.value)} disabled={!coords}>
          <option value="">Any distance</option>
          <option value="5">Within 5 km</option>
          <option value="15">Within 15 km</option>
          <option value="50">Within 50 km</option>
        </select>
      </div>

      <div className="card" style={{ marginBottom: 24, padding: 16 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <Button type="button" variant="secondary" size="sm" onClick={handleUseMyLocation}>
            <i className="bi bi-geo-alt" /> Use my location
          </Button>
          <form onSubmit={applyManualCoords} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input
              className="form-input"
              style={{ width: 130, padding: "7px 10px" }}
              type="number"
              step="any"
              placeholder="Lat (19.076)"
              value={manualLat}
              onChange={(e) => setManualLat(e.target.value)}
            />
            <input
              className="form-input"
              style={{ width: 130, padding: "7px 10px" }}
              type="number"
              step="any"
              placeholder="Lng (72.878)"
              value={manualLng}
              onChange={(e) => setManualLng(e.target.value)}
            />
            <Button type="submit" variant="ghost" size="sm">Apply</Button>
          </form>
        </div>
        {locNotice && <div className="form-hint" style={{ marginTop: 8 }}>{locNotice}</div>}
      </div>

      {error && <div className="rl-alert rl-alert-error">{error}</div>}

      {view === "map" && (
        <div style={{ marginBottom: 28 }}>
          <RepairerMap
            repairers={repairers}
            center={coords ? [coords.lat, coords.lng] : [19.076, 72.8777]}
          />
          {mappableCount === 0 && !loading && (
            <p className="form-hint" style={{ marginTop: 8 }}>
              No repairers have added map coordinates yet. Repairers can add approximate workshop coordinates in Profile & Settings.
            </p>
          )}
        </div>
      )}

      {loading ? (
        <SkeletonRows count={3} />
      ) : repairers.length === 0 ? (
        <div className="empty-state">
          <h3>No repairers match your filters</h3>
          <p>Try clearing filters or broadening your search distance.</p>
        </div>
      ) : (
        <div className="card-grid">
          {repairers.map((r) => (
            <Link key={r.id} to={`/repairers/${r.id}`} className="card rl-repairer-card">
              <div style={{ display: "flex", gap: 14, alignItems: "center", marginBottom: 14 }}>
                <div
                  className="avatar avatar-sm"
                  style={
                    r.avatarUrl
                      ? { backgroundImage: `url(${r.avatarUrl})`, backgroundSize: "cover", backgroundPosition: "center" }
                      : {}
                  }
                />
                <div>
                  <div className="row-title">{r.businessName}</div>
                  <div className="row-sub">{r.serviceLocation}</div>
                </div>
              </div>
              <p style={{ fontSize: "0.9rem", color: "var(--bark-soft)", marginBottom: 12 }}>
                {r.bio || r.specialty || "Local repair specialist"}
              </p>
              <div className="rl-meta-pills">
                <span>★ {r.avgRating > 0 ? r.avgRating.toFixed(1) : "New"}</span>
                <span>{r.completedJobs} jobs</span>
                {r.distanceKm != null && <span>{r.distanceKm} km away</span>}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
