import { useEffect, useState } from "react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import { apiRequest, formatCurrency } from "../lib/api";
import { useApp } from "../context/useApp";

const COLORS = ["#3F5D48", "#A85B3C", "#3D6180", "#7FA070", "#C4AF8B", "#6E93AC"];

export default function Sustainability() {
  const { role } = useApp();
  const [rangeDays, setRangeDays] = useState("0");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        setLoading(true);
        setError("");
        const res = await apiRequest(`/api/analytics/sustainability?rangeDays=${rangeDays}`);
        if (!cancelled) setData(res);
      } catch (err) {
        if (!cancelled) setError(err.message || "Could not load sustainability analytics.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [rangeDays]);

  const s = data?.summary;
  const byCat = data?.byCategory || [];
  const monthly = data?.monthlyActivity || [];
  const isRepairer = role === "repairer";

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{isRepairer ? "Earnings & impact analytics" : "Sustainability impact"}</h1>
          <p>Built exclusively from completed repair records in your account.</p>
        </div>
        <select
          className="form-select"
          style={{ width: "auto", minWidth: 160 }}
          value={rangeDays}
          onChange={(e) => setRangeDays(e.target.value)}
        >
          <option value="0">All time</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
          <option value="365">Last 12 months</option>
        </select>
      </div>

      {error && <div className="rl-alert rl-alert-error">{error}</div>}

      {loading ? (
        <div className="empty-state"><h3>Calculating metrics from completed repairs...</h3></div>
      ) : !s || s.totalCompletedRepairs === 0 ? (
        <div className="empty-state">
          <h3>No completed repairs in this range</h3>
          <p>Charts and estimated impact metrics appear automatically once repairs are marked completed.</p>
        </div>
      ) : (
        <>
          <div className="stat-grid">
            <div className="stat-card">
              <div className="num">{s.totalCompletedRepairs}</div>
              <div className="label">Completed repairs</div>
            </div>
            <div className="stat-card">
              <div className="num">{formatCurrency(s.totalRepairSpend)}</div>
              <div className="label">{isRepairer ? "Repair value delivered" : "Repair expenditure"}</div>
            </div>
            <div className="stat-card">
              <div className="num">
                {s.estimatedMoneySaved != null ? formatCurrency(s.estimatedMoneySaved) : "—"}
              </div>
              <div className="label">
                Est. money saved* ({s.itemsWithReplacementValue} item{s.itemsWithReplacementValue === 1 ? "" : "s"} with value)
              </div>
            </div>
            <div className="stat-card">
              <div className="num">{s.estimatedWasteAvoidedKg} kg</div>
              <div className="label">Est. waste avoided*</div>
            </div>
          </div>

          <div className="rl-chart-grid">
            <div className="card">
              <h3>Monthly repair activity</h3>
              <div style={{ width: "100%", height: 260 }}>
                <ResponsiveContainer>
                  <LineChart data={monthly}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E4D6BF" />
                    <XAxis dataKey="month" />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Line type="monotone" dataKey="repairs" stroke="#3F5D48" strokeWidth={2.5} name="Repairs" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card">
              <h3>{isRepairer ? "Monthly repair value (₹)" : "Monthly expenditure (₹)"}</h3>
              <div style={{ width: "100%", height: 260 }}>
                <ResponsiveContainer>
                  <BarChart data={monthly}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E4D6BF" />
                    <XAxis dataKey="month" />
                    <YAxis />
                    <Tooltip formatter={(v) => formatCurrency(v)} />
                    <Bar dataKey="spend" fill="#A85B3C" radius={[4, 4, 0, 0]} name="Amount (₹)" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card" style={{ gridColumn: "1 / -1" }}>
              <h3>Repairs by category</h3>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 20, alignItems: "center" }}>
                <div style={{ width: "100%", height: 240 }}>
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie data={byCat} dataKey="count" nameKey="category" outerRadius={90} label>
                        {byCat.map((entry, idx) => (
                          <Cell key={entry.category} fill={COLORS[idx % COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="row-list">
                  {byCat.map((c, idx) => (
                    <div key={c.category} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
                      <span>
                        <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: "50%", background: COLORS[idx % COLORS.length], marginRight: 8 }} />
                        {c.category}
                      </span>
                      <strong>{c.count} ({formatCurrency(c.spend)})</strong>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="card" style={{ marginTop: 24 }}>
            <h4>* Methodology & transparency note</h4>
            <p className="form-hint" style={{ maxWidth: "none" }}>
              <strong>Money saved:</strong> {data.methodology.moneySaved}
            </p>
            <p className="form-hint" style={{ maxWidth: "none" }}>
              <strong>Waste avoided (estimated):</strong> {data.methodology.wasteAvoided}{" "}
              (Measured: {s.measuredWeightKg} kg · Category fallback: {s.categoryFallbackWeightKg} kg.)
            </p>
            <p className="form-hint" style={{ maxWidth: "none", marginBottom: 0 }}>
              <strong>Carbon emissions:</strong> {data.methodology.carbonClaims}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
