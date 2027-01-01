const { z } = require("zod");
const { ITEM_CATEGORIES, JOB_STATUSES } = require("../utils/constants");

const uuidSchema = z.string().uuid("Invalid identifier format.");

const optionalUrl = z
  .string()
  .url("Must be a valid URL.")
  .refine((u) => /^https?:\/\//i.test(u), "URL must use http or https.")
  .nullable()
  .optional();

// Accepts either a safe private Storage path ("<uid>/<file>.jpg" / "avatars/<uid>/<file>.png")
// or an http(s) URL (legacy compatibility); rejects traversal or arbitrary schemes.
const optionalImageRef = z
  .string()
  .trim()
  .max(500)
  .refine((v) => {
    if (v.includes("..") || v.includes("\\")) return false;
    if (/^https?:\/\//i.test(v)) return true;
    return /^(avatars\/)?[0-9a-fA-F-]{8,64}\/[0-9a-zA-Z._-]{1,120}$/.test(v);
  }, "Invalid image path or URL.")
  .nullable()
  .optional();

const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  location: z.string().trim().max(160).nullable().optional(),
  bio: z.string().trim().max(1000).nullable().optional(),
  avatarUrl: optionalImageRef,
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
});

const updateRepairerProfileSchema = z.object({
  businessName: z.string().trim().min(2).max(160).optional(),
  bio: z.string().trim().max(2000).nullable().optional(),
  specializations: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  serviceCategories: z
    .array(z.enum(ITEM_CATEGORIES))
    .max(10)
    .optional(),
  yearsExperience: z.coerce.number().int().min(0).max(80).optional(),
  serviceLocation: z.string().trim().max(160).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  serviceRadiusKm: z.coerce.number().int().min(1).max(500).optional(),
  isAvailable: z.boolean().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  name: z.string().trim().min(2).max(120).optional(),
});

const createItemSchema = z.object({
  itemName: z.string().trim().min(2, "Item name must be at least 2 characters.").max(140),
  category: z.enum(ITEM_CATEGORIES),
  brand: z.string().trim().max(80).nullable().optional(),
  description: z.string().trim().min(5, "Please describe the item and issue.").max(2000),
  damageDescription: z.string().trim().max(2000).nullable().optional(),
  estimatedValue: z.coerce.number().min(0).max(10000000).nullable().optional(),
  estimatedWeightKg: z.coerce.number().min(0).max(5000).nullable().optional(),
  imageUrl: optionalImageRef,
  images: z
    .array(
      z.object({
        storagePath: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .refine((v) => !v.includes("..") && !v.includes("\\"), "Invalid storage path."),
        publicUrl: optionalImageRef,
      })
    )
    .max(8)
    .optional(),
});

const updateItemSchema = createItemSchema.partial().refine(
  (obj) => Object.keys(obj).length > 0,
  "Provide at least one field to update."
);

const addItemImageSchema = z.object({
  storagePath: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine((v) => !v.includes("..") && !v.includes("\\"), "Invalid storage path."),
  publicUrl: optionalImageRef,
});

const createRepairRequestSchema = z.object({
  itemId: uuidSchema,
  requirements: z.string().trim().max(2000).nullable().optional(),
  preferredBudget: z.coerce.number().min(0).max(10000000).nullable().optional(),
  preferredDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Preferred date must be YYYY-MM-DD.")
    .nullable()
    .optional(),
  approximateLocation: z.string().trim().max(160).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
});

const updateRepairRequestSchema = createRepairRequestSchema
  .omit({ itemId: true })
  .partial()
  .extend({ status: z.enum(["draft", "open"]).optional() });

const createEstimateSchema = z.object({
  requestId: uuidSchema,
  amount: z.coerce.number().positive("Amount must be greater than zero.").max(10000000),
  estimatedDays: z.coerce.number().int().min(1).max(365).optional(),
  message: z.string().trim().max(2000).optional(),
  partsCost: z.coerce.number().min(0).max(10000000).nullable().optional(),
  laborCost: z.coerce.number().min(0).max(10000000).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  validUntil: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Valid-until date must be YYYY-MM-DD.")
    .nullable()
    .optional(),
});

const acceptEstimateSchema = z.object({
  requestId: uuidSchema,
  estimateId: uuidSchema,
});

const updateJobStatusSchema = z.object({
  status: z.enum(JOB_STATUSES),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const sendMessageSchema = z.object({
  body: z.string().trim().min(1, "Message cannot be empty.").max(4000),
});

const createPaymentOrderSchema = z.object({
  jobId: uuidSchema,
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
});

const verifyPaymentSchema = z.object({
  paymentId: uuidSchema,
  razorpayOrderId: z.string().trim().min(1).max(120),
  razorpayPaymentId: z.string().trim().min(1).max(120),
  razorpaySignature: z.string().trim().min(1).max(256),
});

const createReviewSchema = z.object({
  jobId: uuidSchema,
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().max(2000).optional(),
});

const aiDiagnoseSchema = z.object({
  description: z.string().trim().min(10, "Please describe the problem in at least 10 characters.").max(2000),
  categoryHint: z.string().trim().max(80).optional(),
  imageUrl: optionalUrl,
});

module.exports = {
  uuidSchema,
  updateProfileSchema,
  updateRepairerProfileSchema,
  createItemSchema,
  updateItemSchema,
  addItemImageSchema,
  createRepairRequestSchema,
  updateRepairRequestSchema,
  createEstimateSchema,
  acceptEstimateSchema,
  updateJobStatusSchema,
  sendMessageSchema,
  createPaymentOrderSchema,
  verifyPaymentSchema,
  createReviewSchema,
  aiDiagnoseSchema,
};
