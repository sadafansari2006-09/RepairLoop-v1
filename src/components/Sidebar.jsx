import { NavLink } from "react-router-dom";

const customerLinks = [
  { to: "/dashboard", label: "Dashboard", icon: "bi-grid" },
  { to: "/my-items", label: "My items", icon: "bi-box-seam" },
  { to: "/create-item", label: "Report broken item", icon: "bi-plus-circle" },
  { to: "/repair-requests", label: "Repair requests", icon: "bi-wrench-adjustable" },
  { to: "/repairers", label: "Discover repairers", icon: "bi-geo-alt" },
  { to: "/messages", label: "Messages", icon: "bi-chat-dots" },
  { to: "/notifications", label: "Notifications", icon: "bi-bell" },
  { to: "/payments", label: "Payments", icon: "bi-credit-card" },
  { to: "/sustainability", label: "Impact analytics", icon: "bi-graph-up-arrow" },
  { to: "/ai-assistant", label: "AI assistant", icon: "bi-stars" },
  { to: "/profile", label: "Profile & settings", icon: "bi-person" },
];

const repairerLinks = [
  { to: "/repairer/dashboard", label: "Dashboard", icon: "bi-grid" },
  { to: "/repairer/requests", label: "Available requests", icon: "bi-inbox" },
  { to: "/repairer/quotations", label: "My quotations", icon: "bi-receipt" },
  { to: "/repairer/jobs", label: "My jobs", icon: "bi-tools" },
  { to: "/repairer/messages", label: "Messages", icon: "bi-chat-dots" },
  { to: "/repairer/notifications", label: "Notifications", icon: "bi-bell" },
  { to: "/repairer/earnings", label: "Earnings & analytics", icon: "bi-graph-up-arrow" },
  { to: "/repairer/reviews", label: "Ratings & reviews", icon: "bi-star" },
  { to: "/repairer/profile", label: "Profile & settings", icon: "bi-shop" },
];

export default function Sidebar({ role = "customer", mobileOpen = false, onClose }) {
  const links = role === "repairer" ? repairerLinks : customerLinks;
  return (
    <>
      {mobileOpen && (
        <div
          className="rl-sidebar-backdrop"
          onClick={onClose}
          aria-hidden="true"
        />
      )}
      <aside className={`sidebar ${mobileOpen ? "mobile-open" : ""}`}>
        <div className="sidebar-group">
          <div className="sidebar-label">
            {role === "repairer" ? "Repairer workspace" : "Customer menu"}
          </div>
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end
              onClick={onClose}
              className={({ isActive }) => `sidebar-link${isActive ? " active" : ""}`}
            >
              <i className={`bi ${link.icon}`} />
              <span>{link.label}</span>
            </NavLink>
          ))}
        </div>
      </aside>
    </>
  );
}
