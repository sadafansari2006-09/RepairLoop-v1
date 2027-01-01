const ITEM_CATEGORIES = [
  "Electronics",
  "Bicycle",
  "Camera",
  "Furniture",
  "Clothing & Textiles",
  "Appliances",
  "Appliance", // backward compatibility with existing DB rows
  "Other",
];

// Typical conservative reference product masses (kg) ONLY used as fallback
// when user does not enter an explicit estimated_weight_kg.
// Source basis: EPA / WRAP / consumer appliance average shipping weights (lower bound estimates).
const ESTIMATED_CATEGORY_WEIGHT_KG = {
  Electronics: 1.5,
  Bicycle: 13.0,
  Camera: 0.7,
  Furniture: 12.0,
  "Clothing & Textiles": 0.6,
  Appliances: 6.5,
  Appliance: 6.5,
  Other: 1.5,
};

const REPAIR_REQUEST_STATUSES = [
  "draft",
  "open",
  "quoted",
  "assigned",
  "in_progress",
  "ready_for_delivery",
  "completed",
  "cancelled",
];

const JOB_STATUSES = [
  "assigned",
  "in_progress",
  "ready_for_delivery",
  "completed",
  "cancelled",
];

// Controlled repair job state machine
const REPAIRER_TRANSITIONS = {
  assigned: ["in_progress", "ready_for_delivery"],
  in_progress: ["ready_for_delivery", "completed"],
  ready_for_delivery: ["completed"],
  completed: [],
  cancelled: [],
};

const CUSTOMER_COMPLETION_ALLOWED_FROM = ["ready_for_delivery", "in_progress"];

const CANCELLABLE_REQUEST_STATUSES = ["draft", "open", "quoted"];

const ACTIVE_JOB_STATUSES = ["assigned", "in_progress", "ready_for_delivery"];

const normalizeRole = (role) => {
  if (role === "repairer") return "repairer";
  return "owner"; // Treat 'owner' and 'customer' equivalently
};

const canTransitionJobStatus = (fromStatus, toStatus) => {
  if (fromStatus === toStatus) return false;
  const allowed = REPAIRER_TRANSITIONS[fromStatus] || [];
  return allowed.includes(toStatus);
};

const parsePagination = (query, defaultLimit = 20, maxLimit = 100) => {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(
    maxLimit,
    Math.max(1, Number.parseInt(query.limit, 10) || defaultLimit)
  );
  const from = (page - 1) * limit;
  const to = from + limit - 1;
  return { page, limit, from, to };
};

// Haversine great-circle distance in kilometers
const haversineKm = (lat1, lon1, lat2, lon2) => {
  const raw = [lat1, lon1, lat2, lon2];
  if (raw.some((v) => v === null || v === undefined || v === "")) return null;
  const nums = raw.map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return null;

  const [aLat, aLon, bLat, bLon] = nums;
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(aLat)) *
      Math.cos(toRad(bLat)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
};

module.exports = {
  ITEM_CATEGORIES,
  ESTIMATED_CATEGORY_WEIGHT_KG,
  REPAIR_REQUEST_STATUSES,
  JOB_STATUSES,
  REPAIRER_TRANSITIONS,
  CUSTOMER_COMPLETION_ALLOWED_FROM,
  CANCELLABLE_REQUEST_STATUSES,
  ACTIVE_JOB_STATUSES,
  normalizeRole,
  canTransitionJobStatus,
  parsePagination,
  haversineKm,
};
