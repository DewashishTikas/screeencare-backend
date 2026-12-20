import crypto from "crypto";

export function isCloudinaryConfigured() {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
  );
}

/**
 * Uploads a base64 Data URI or remote image URL to Cloudinary using signed upload.
 * Returns { url, publicId }.
 */
export async function uploadImageToCloudinary(fileData, { folder = "apexguard/products" } = {}) {
  if (!isCloudinaryConfigured()) {
    const err = new Error(
      "Cloudinary is not configured on the server. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET."
    );
    err.statusCode = 503;
    throw err;
  }

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET.trim();
  const timestamp = Math.floor(Date.now() / 1000);

  const paramsToSign = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
  const signature = crypto.createHash("sha1").update(paramsToSign).digest("hex");

  const formData = new FormData();
  formData.append("file", fileData);
  formData.append("api_key", apiKey);
  formData.append("timestamp", String(timestamp));
  formData.append("folder", folder);
  formData.append("signature", signature);

  const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/auto/upload`, {
    method: "POST",
    body: formData,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data?.secure_url || !data?.public_id) {
    const err = new Error(data?.error?.message || "Cloudinary upload failed");
    err.statusCode = response.status || 502;
    throw err;
  }

  return {
    url: data.secure_url,
    publicId: data.public_id,
  };
}

/**
 * Uploads a data URI to Cloudinary when configured; falls back to raw value if not configured or already a URL.
 */
export async function uploadDocumentIfConfigured(urlOrData, { folder = "apexguard/applications" } = {}) {
  const raw = String(urlOrData || "").trim();
  if (!raw || !raw.startsWith("data:") || !isCloudinaryConfigured()) {
    return { url: raw, publicId: null };
  }
  return uploadImageToCloudinary(raw, { folder });
}

export async function deleteFromCloudinary(publicId) {
  if (!publicId || !isCloudinaryConfigured()) return false;
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET.trim();
  const timestamp = Math.floor(Date.now() / 1000);

  const paramsToSign = `public_id=${publicId}&timestamp=${timestamp}${apiSecret}`;
  const signature = crypto.createHash("sha1").update(paramsToSign).digest("hex");

  const formData = new FormData();
  formData.append("public_id", publicId);
  formData.append("api_key", apiKey);
  formData.append("timestamp", String(timestamp));
  formData.append("signature", signature);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/destroy`, {
    method: "POST",
    body: formData,
  });
  return res.ok;
}
