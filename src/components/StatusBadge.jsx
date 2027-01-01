const LABELS = {
  draft: "Draft",
  active: "Active",
  open: "Open",
  quoted: "Quoted",
  estimating: "Estimating",
  assigned: "Assigned",
  in_progress: "In progress",
  ready_for_delivery: "Ready for pickup",
  completed: "Completed",
  cancelled: "Cancelled",
  pending: "Pending",
  accepted: "Accepted",
  rejected: "Rejected",
  created: "Created",
  paid: "Paid (Test)",
  failed: "Failed",
};

export default function StatusBadge({ status }) {
  const key = String(status || "open").toLowerCase();
  return (
    <span className={`badge badge-${key}`}>
      {LABELS[key] ?? key.replace(/_/g, " ")}
    </span>
  );
}
