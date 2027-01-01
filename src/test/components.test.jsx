import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
    },
    storage: {
      from: vi.fn(),
    },
  },
}));

import StatusBadge from "../components/StatusBadge";
import Button from "../components/Button";
import ConfirmModal from "../components/ConfirmModal";
import { formatCurrency, validateImageFile } from "../lib/api";
import ProtectedRoute from "../components/ProtectedRoute";
import { AppContext } from "../context/useApp";

describe("RepairLoop UI & Helpers", () => {
  it("renders StatusBadge labels accurately across repair lifecycle", () => {
    const { rerender } = render(<StatusBadge status="open" />);
    expect(screen.getByText("Open")).toBeInTheDocument();

    rerender(<StatusBadge status="quoted" />);
    expect(screen.getByText("Quoted")).toBeInTheDocument();

    rerender(<StatusBadge status="ready_for_delivery" />);
    expect(screen.getByText("Ready for pickup")).toBeInTheDocument();

    rerender(<StatusBadge status="paid" />);
    expect(screen.getByText("Paid (Test)")).toBeInTheDocument();
  });

  it("renders Button variants and disabled state", () => {
    const { container } = render(<Button variant="sage" disabled>Submit</Button>);
    const btn = container.querySelector("button");
    expect(btn).toBeDisabled();
    expect(btn.textContent).toBe("Submit");
    expect(btn.className).toContain("btn-sage");
  });

  it("shows ConfirmModal content when open and hides when closed", () => {
    const { rerender, container } = render(
      <ConfirmModal open={false} title="Delete item?" message="Sure?" onConfirm={() => {}} onCancel={() => {}} />
    );
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    rerender(
      <ConfirmModal open title="Delete item?" message="Sure?" onConfirm={() => {}} onCancel={() => {}} />
    );
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    expect(screen.getByText("Delete item?")).toBeInTheDocument();
  });

  it("validates image file types and 5MB size limit", () => {
    const good = new File(["ok"], "photo.jpg", { type: "image/jpeg" });
    expect(validateImageFile(good)).toBeNull();

    const badType = new File(["bad"], "doc.pdf", { type: "application/pdf" });
    expect(validateImageFile(badType)).toMatch(/JPG, PNG, WebP, or GIF/);

    const tooBig = { type: "image/png", size: 6 * 1024 * 1024 };
    expect(validateImageFile(tooBig)).toMatch(/5 MB/);
  });

  it("formats INR currency cleanly", () => {
    expect(formatCurrency(2400)).toBe("₹2,400");
    expect(formatCurrency(0)).toBe("₹0");
  });

  it("redirects unauthenticated users from ProtectedRoute", () => {
    const { container } = render(
      <AppContext.Provider value={{ session: null, role: null, authLoading: false }}>
        <MemoryRouter initialEntries={["/dashboard"]}>
          <Routes>
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute allowedRole="customer">
                  <div>Secret Dashboard</div>
                </ProtectedRoute>
              }
            />
            <Route path="/login" element={<div>Login Page</div>} />
          </Routes>
        </MemoryRouter>
      </AppContext.Provider>
    );
    expect(container.textContent).not.toContain("Secret Dashboard");
    expect(container.textContent).toContain("Login Page");
  });

  it("redirects mismatched roles from ProtectedRoute to their own dashboard", () => {
    const { container } = render(
      <AppContext.Provider value={{ session: { user: { id: "1" } }, role: "customer", authLoading: false }}>
        <MemoryRouter initialEntries={["/repairer/dashboard"]}>
          <Routes>
            <Route
              path="/repairer/dashboard"
              element={
                <ProtectedRoute allowedRole="repairer">
                  <div>Repairer Workspace</div>
                </ProtectedRoute>
              }
            />
            <Route path="/dashboard" element={<div>Customer Dashboard</div>} />
          </Routes>
        </MemoryRouter>
      </AppContext.Provider>
    );
    expect(container.textContent).not.toContain("Repairer Workspace");
    expect(container.textContent).toContain("Customer Dashboard");
  });

  it("allows matching authenticated role inside ProtectedRoute", () => {
    const { container } = render(
      <AppContext.Provider value={{ session: { user: { id: "1" } }, role: "repairer", authLoading: false }}>
        <MemoryRouter initialEntries={["/repairer/dashboard"]}>
          <ProtectedRoute allowedRole="repairer">
            <div>Repairer Workspace</div>
          </ProtectedRoute>
        </MemoryRouter>
      </AppContext.Provider>
    );
    expect(container.textContent).toContain("Repairer Workspace");
  });
});
