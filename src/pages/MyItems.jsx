import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import ItemCard from "../components/ItemCard";
import Button from "../components/Button";
import { SkeletonGrid } from "../components/Skeleton";
import { apiRequest, ITEM_CATEGORIES } from "../lib/api";
import { supabase } from "../lib/supabase";
import { useApp } from "../context/useApp";

export default function MyItems() {
  const { user } = useApp();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [status, setStatus] = useState("all");

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    async function loadItems() {
      try {
        setLoading(true);
        setError("");

        const params = new URLSearchParams();
        if (debouncedSearch.trim()) params.set("q", debouncedSearch.trim());
        if (category !== "all") params.set("category", category);
        if (status !== "all") params.set("status", status);

        try {
          const data = await apiRequest(`/api/items?${params.toString()}`);
          if (!cancelled) setItems(data.items || []);
        } catch {
          // Graceful direct-Supabase fallback if local backend isn't running
          let q = supabase.from("items").select("*").eq("owner_id", user.id);
          if (category !== "all") q = q.eq("category", category);
          if (status !== "all") q = q.eq("status", status);
          const { data, error: supErr } = await q.order("id", { ascending: false });
          if (supErr) throw supErr;
          let rows = data || [];
          if (debouncedSearch.trim()) {
            const term = debouncedSearch.trim().toLowerCase();
            rows = rows.filter((i) =>
              `${i.item_name} ${i.description}`.toLowerCase().includes(term)
            );
          }
          if (!cancelled) setItems(rows);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || "Could not load your items.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadItems();
    return () => {
      cancelled = true;
    };
  }, [user, debouncedSearch, category, status]);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>My items</h1>
          <p>Everything you've reported, searchable and organized in one place.</p>
        </div>
        <Button as={Link} to="/create-item" variant="primary">
          Report broken item
        </Button>
      </div>

      <div className="rl-filter-bar">
        <input
          className="form-input"
          type="search"
          placeholder="Search items by name or description..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select className="form-select" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="all">All categories</option>
          {ITEM_CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select className="form-select" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="all">All statuses</option>
          <option value="open">Open</option>
          <option value="quoted">Quoted</option>
          <option value="assigned">Assigned</option>
          <option value="in_progress">In progress</option>
          <option value="ready_for_delivery">Ready for pickup</option>
          <option value="completed">Completed</option>
        </select>
      </div>

      {error && <div className="rl-alert rl-alert-error">{error}</div>}

      {loading ? (
        <SkeletonGrid count={3} />
      ) : items.length === 0 ? (
        <div className="empty-state">
          <h3>No items found</h3>
          <p>
            {search || category !== "all" || status !== "all"
              ? "Try adjusting your search or filters."
              : "Add a damaged item and local repairers will send you quotations."}
          </p>
          <Button as={Link} to="/create-item" variant="primary">Report broken item</Button>
        </div>
      ) : (
        <div className="card-grid">
          {items.map((item) => (
            <ItemCard
              key={item.id}
              item={{
                id: item.id,
                name: item.item_name,
                category: item.category,
                description: item.description,
                image: item.image_url || undefined,
                status: item.status,
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
