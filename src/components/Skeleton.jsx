export function SkeletonGrid({ count = 3 }) {
  return (
    <div className="card-grid" aria-busy="true">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="rl-skeleton-card">
          <div className="rl-skeleton rl-skeleton-img" />
          <div className="rl-skeleton-body">
            <div className="rl-skeleton rl-skeleton-line" style={{ width: "65%" }} />
            <div className="rl-skeleton rl-skeleton-line" style={{ width: "40%" }} />
            <div className="rl-skeleton rl-skeleton-line" style={{ width: "90%" }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function SkeletonRows({ count = 4 }) {
  return (
    <div className="row-list" aria-busy="true">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="row-card">
          <div className="row-card-main" style={{ width: "100%" }}>
            <div className="rl-skeleton" style={{ width: 56, height: 56, borderRadius: 6 }} />
            <div style={{ flex: 1 }}>
              <div className="rl-skeleton rl-skeleton-line" style={{ width: "45%" }} />
              <div className="rl-skeleton rl-skeleton-line" style={{ width: "30%" }} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
