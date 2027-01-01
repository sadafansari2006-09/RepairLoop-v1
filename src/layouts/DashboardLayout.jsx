import { useState } from "react";
import { Outlet } from "react-router-dom";
import Navbar from "../components/Navbar";
import Sidebar from "../components/Sidebar";
import ProtectedRoute from "../components/ProtectedRoute";

export default function DashboardLayout({ role = "customer" }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <ProtectedRoute allowedRole={role}>
      <div>
        <Navbar onToggleSidebar={() => setSidebarOpen((o) => !o)} />
        <div className="dashboard-shell">
          <Sidebar
            role={role}
            mobileOpen={sidebarOpen}
            onClose={() => setSidebarOpen(false)}
          />
          <main className="dashboard-main">
            <Outlet />
          </main>
        </div>
      </div>
    </ProtectedRoute>
  );
}
