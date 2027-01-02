import { supabase } from "./supabase";
import { validateApiBaseUrl } from "./envValidation";

const RAW_BASE = (
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.DEV ? "http://localhost:5000" : "")
).trim();

const apiBaseError = validateApiBaseUrl(RAW_BASE, {
  isProduction: import.meta.env.PROD,
});

if (apiBaseError && import.meta.env.PROD) {
  throw new Error(`Invalid API configuration: ${apiBaseError}`);
}

export const API_BASE_URL = RAW_BASE.replace(/\/+$/, "");

export async function apiRequest(path, options = {}) {
  const { auth = true, headers = {}, body, ...rest } = options;
  const reqHeaders = { ...headers };

  if (body !== undefined && !(body instanceof FormData)) {
    reqHeaders["Content-Type"] = reqHeaders["Content-Type"] || "application/json";
  }

  if (auth) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.access_token) {
      const err = new Error("Please log in to continue.");
      err.status = 401;
      err.code = "UNAUTHORIZED";
      throw err;
    }
    reqHeaders.Authorization = `Bearer ${session.access_token}`;
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...rest,
    headers: reqHeaders,
    body:
      body !== undefined && !(body instanceof FormData)
        ? JSON.stringify(body)
        : body,
  });

  let data = null;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }

  if (!response.ok) {
    const err = new Error(
      data?.message || `Request failed with status ${response.status}`
    );
    err.status = response.status;
    err.code = data?.code;
    err.details = data?.details;
    throw err;
  }

  return data;
}

export const ALLOWED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
];

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export function validateImageFile(file) {
  if (!file) return "No file selected.";
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    return "Only JPG, PNG, WebP, or GIF images are allowed.";
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return "Image must be 5 MB or smaller.";
  }
  return null;
}

export async function uploadImageToStorage(file, folder) {
  const validationError = validateImageFile(file);
  if (validationError) throw new Error(validationError);

  const extMap = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
  };
  const ext = extMap[file.type] || "jpg";
  const path = `${folder}/${crypto.randomUUID()}.${ext}`;

  const { error } = await supabase.storage
    .from("repair-images")
    .upload(path, file, {
      contentType: file.type,
      upsert: false,
    });

  if (error) {
    throw new Error(`Upload failed: ${error.message}`);
  }

  // Private bucket: store canonical storagePath and return a short-lived signed preview URL
  const { data: signedData } = await supabase.storage
    .from("repair-images")
    .createSignedUrl(path, 3600);

  return {
    storagePath: path,
    publicUrl: path,
    previewUrl: signedData?.signedUrl || null,
  };
}

export const ITEM_CATEGORIES = [
  "Electronics",
  "Bicycle",
  "Camera",
  "Furniture",
  "Clothing & Textiles",
  "Appliances",
  "Other",
];

export function formatCurrency(amount) {
  const num = Number(amount || 0);
  return `₹${num.toLocaleString("en-IN")}`;
}

export function formatDate(value) {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatDateTime(value) {
  if (!value) return "—";
  return new Date(value).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
