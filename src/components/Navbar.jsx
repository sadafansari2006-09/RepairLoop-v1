import { useState } from "react";
import { NavLink, Link, useNavigate } from "react-router-dom";
import { useApp } from "../context/useApp";
import Button from "./Button";
import NotificationBell from "./NotificationBell";

export default function Navbar({ onToggleSidebar }) {
  const { role, session, logout, showToast } = useApp();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);

  async function handleLogout() {
    await logout();
    showToast("Logged out successfully.", "info");
    setMenuOpen(false);
    navigate("/");
  }

  return (
    <header className="navbar">
      <div className="navbar-inner">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {onToggleSidebar && (
            <button
              type="button"
              className="rl-icon-btn rl-mobile-only"
              aria-label="Toggle menu"
              onClick={onToggleSidebar}
            >
              <i className="bi bi-list" />
            </button>
          )}
          <Link to="/" className="brand">
            <svg className="brand-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M3 12l7-8 4 4-7 8-4-4z" />
              <path d="M13 8l4-4 4 4-4 4" />
              <path d="M6 18l3-3" />
            </svg>
            RepairLoop
          </Link>
        </div>

        <nav className={`nav-links ${menuOpen ? "open" : ""}`}>
          <NavLink to="/" end onClick={() => setMenuOpen(false)} className={({ isActive }) => (isActive ? "active" : "")}>Home</NavLink>
          <NavLink to="/how-it-works" onClick={() => setMenuOpen(false)} className={({ isActive }) => (isActive ? "active" : "")}>How it works</NavLink>
          <NavLink to="/repairers" onClick={() => setMenuOpen(false)} className={({ isActive }) => (isActive ? "active" : "")}>Find repairers</NavLink>
          <NavLink to="/about" onClick={() => setMenuOpen(false)} className={({ isActive }) => (isActive ? "active" : "")}>About</NavLink>
          {session && role === "customer" && (
            <NavLink to="/dashboard" onClick={() => setMenuOpen(false)} className={({ isActive }) => (isActive ? "active" : "")}>Dashboard</NavLink>
          )}
          {session && role === "repairer" && (
            <NavLink to="/repairer/dashboard" onClick={() => setMenuOpen(false)} className={({ isActive }) => (isActive ? "active" : "")}>Dashboard</NavLink>
          )}
        </nav>

        <div className="nav-actions">
          {session ? (
            <>
              <NotificationBell />
              <Button variant="ghost" onClick={handleLogout}>Log out</Button>
            </>
          ) : (
            <>
              <Button as={Link} to="/login" variant="ghost">Log in</Button>
              <Button as={Link} to="/register" variant="primary" size="sm">Get started</Button>
            </>
          )}
          {!onToggleSidebar && (
            <button
              type="button"
              className="rl-icon-btn rl-mobile-only"
              aria-label="Toggle navigation"
              onClick={() => setMenuOpen((o) => !o)}
            >
              <i className={`bi ${menuOpen ? "bi-x-lg" : "bi-list"}`} />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
