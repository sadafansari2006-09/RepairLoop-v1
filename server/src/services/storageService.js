const BUCKET = "repair-images";
const DEFAULT_EXPIRES_SEC = 3600; // 1 hour signed URL

const SAFE_PATH_RE = /^(avatars\/)?[0-9a-fA-F-]{8,64}\/[0-9a-zA-Z._-]{1,120}$/;

function extractStoragePath(value) {
  if (!value || typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes("..") || trimmed.includes("\\")) return null;

  // Match legacy public, signed, or authenticated Supabase Storage URLs
  const match = trimmed.match(
    /\/storage\/v1\/object\/(?:public|sign|authenticated)\/repair-images\/([^?#]+)/i
  );
  if (match) {
    try {
      const decoded = decodeURIComponent(match[1]);
      if (decoded.includes("..") || decoded.includes("\\")) return null;
      return decoded;
    } catch {
      return null;
    }
  }

  // Raw storage path (e.g. "<uid>/<file>.jpg" or "avatars/<uid>/<file>.png")
  if (SAFE_PATH_RE.test(trimmed)) {
    return trimmed;
  }

  return null;
}

function isOwnedStoragePath(value, userId) {
  if (!value) return true; // optional field
  const path = extractStoragePath(value);
  if (!path || !userId) return false;
  return (
    path.startsWith(`${userId}/`) || path.startsWith(`avatars/${userId}/`)
  );
}

async function signImageUrl(supabase, value, expiresIn = DEFAULT_EXPIRES_SEC) {
  if (!value || typeof value !== "string") return null;
  const path = extractStoragePath(value);

  if (!path) {
    // External non-Supabase URL (if any) — only allow https://
    return /^https:\/\//i.test(value) ? value : null;
  }

  try {
    if (!supabase?.storage?.from) return value;
    const { data, error } = await supabase.storage
      .from(BUCKET)
      .createSignedUrl(path, expiresIn);

    if (error || !data?.signedUrl) {
      return null;
    }
    return data.signedUrl;
  } catch {
    return null;
  }
}

async function signItemImages(supabase, item) {
  if (!item) return null;
  const signedPrimary = item.image_url
    ? await signImageUrl(supabase, item.image_url)
    : null;

  let signedGallery = [];
  if (Array.isArray(item.images) && item.images.length > 0) {
    signedGallery = await Promise.all(
      item.images.map(async (img) => {
        const ref = img.storage_path || img.public_url;
        const signed = await signImageUrl(supabase, ref);
        return { ...img, public_url: signed };
      })
    );
  }

  return {
    ...item,
    image_url: signedPrimary,
    ...(Array.isArray(item.images) ? { images: signedGallery } : {}),
  };
}

module.exports = {
  BUCKET,
  extractStoragePath,
  isOwnedStoragePath,
  signImageUrl,
  signItemImages,
};
