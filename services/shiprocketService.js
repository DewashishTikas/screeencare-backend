/**
 * Centralized Shiprocket API v2 Service (B2B Orders Only)
 * - Backend-only authentication & token caching
 * - Automatic token renewal on expiry / 401
 * - Timeout & retry handling for transient failures
 */

const BASE_URL = (process.env.SHIPROCKET_API_BASE_URL || "https://apiv2.shiprocket.in/v1/external").replace(/\/$/, "");
const REQUEST_TIMEOUT_MS = Number(process.env.SHIPROCKET_TIMEOUT_MS || 15000);

let cachedToken = null;
let tokenExpiresAt = 0;
let pendingLoginPromise = null;

export function isShiprocketConfigured() {
  return Boolean(process.env.SHIPROCKET_EMAIL && process.env.SHIPROCKET_PASSWORD);
}

export function clearShiprocketTokenCache() {
  cachedToken = null;
  tokenExpiresAt = 0;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function getShiprocketToken(forceRefresh = false) {
  if (!isShiprocketConfigured()) {
    const err = new Error("Shiprocket credentials are not configured on the server.");
    err.statusCode = 503;
    throw err;
  }

  const now = Date.now();
  if (!forceRefresh && cachedToken && now < tokenExpiresAt - 5 * 60 * 1000) {
    return cachedToken;
  }

  if (!forceRefresh && pendingLoginPromise) {
    return pendingLoginPromise;
  }

  pendingLoginPromise = (async () => {
    try {
      const response = await fetchWithTimeout(`${BASE_URL}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: process.env.SHIPROCKET_EMAIL,
          password: process.env.SHIPROCKET_PASSWORD,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.token) {
        const err = new Error(data?.message || "Shiprocket authentication failed");
        err.statusCode = response.status || 502;
        throw err;
      }

      cachedToken = data.token;
      // Shiprocket tokens are valid for 10 days (240h); cache for 9 days as safety margin
      tokenExpiresAt = Date.now() + 9 * 24 * 60 * 60 * 1000;
      return cachedToken;
    } finally {
      pendingLoginPromise = null;
    }
  })();

  return pendingLoginPromise;
}

export async function shiprocketRequest(method, path, body = null, { retries = 2 } = {}) {
  let attempt = 0;
  let refreshed = false;

  while (attempt <= retries) {
    attempt += 1;
    const token = await getShiprocketToken(refreshed);
    const url = `${BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;

    try {
      const response = await fetchWithTimeout(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: body && method !== "GET" ? JSON.stringify(body) : undefined,
      });

      if (response.status === 401 && !refreshed) {
        refreshed = true;
        clearShiprocketTokenCache();
        continue;
      }

      const data = await response.json().catch(() => ({}));

      if (response.ok) {
        return data;
      }

      if (response.status >= 500 && attempt <= retries) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }

      const err = new Error(
        data?.message ||
          (typeof data?.errors === "object" ? JSON.stringify(data.errors) : null) ||
          `Shiprocket API error (${response.status})`
      );
      err.statusCode = response.status;
      err.details = data;
      throw err;
    } catch (err) {
      if ((err.name === "AbortError" || err.code === "ECONNRESET") && attempt <= retries) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }
      throw err;
    }
  }

  throw new Error("Shiprocket API request failed after retries");
}

export async function getShiprocketPickupLocations() {
  return shiprocketRequest("GET", "/settings/company/pickup");
}

export async function addShiprocketPickupLocation(payload) {
  return shiprocketRequest("POST", "/settings/company/addpickup", payload);
}

export async function checkShiprocketServiceability({
  pickupPostcode,
  deliveryPostcode,
  weight = 0.5,
  cod = 0,
  declaredValue,
  length,
  breadth,
  height,
}) {
  const params = new URLSearchParams({
    pickup_postcode: String(pickupPostcode).trim(),
    delivery_postcode: String(deliveryPostcode).trim(),
    weight: String(Math.max(0.1, Number(weight) || 0.5)),
    cod: cod ? "1" : "0",
  });
  if (declaredValue !== undefined && declaredValue !== null) {
    params.set("declared_value", String(Math.max(0, Number(declaredValue) || 0)));
  }
  if (length) params.set("length", String(Number(length)));
  if (breadth) params.set("breadth", String(Number(breadth)));
  if (height) params.set("height", String(Number(height)));

  return shiprocketRequest("GET", `/courier/serviceability/?${params.toString()}`);
}

export async function createShiprocketOrder(payload) {
  return shiprocketRequest("POST", "/orders/create/adhoc", payload);
}

export async function assignShiprocketAwb({ shipmentId, courierId }) {
  const body = { shipment_id: shipmentId };
  if (courierId) body.courier_id = Number(courierId);
  return shiprocketRequest("POST", "/courier/assign/awb", body);
}

export async function generateShiprocketLabel(shipmentIds = []) {
  return shiprocketRequest("POST", "/courier/generate/label", {
    shipment_id: Array.isArray(shipmentIds) ? shipmentIds : [shipmentIds],
  });
}

export async function generateShiprocketManifest(shipmentIds = []) {
  return shiprocketRequest("POST", "/manifests/generate", {
    shipment_id: Array.isArray(shipmentIds) ? shipmentIds : [shipmentIds],
  });
}

export async function requestShiprocketPickup(shipmentIds = []) {
  return shiprocketRequest("POST", "/courier/generate/pickup", {
    shipment_id: Array.isArray(shipmentIds) ? shipmentIds : [shipmentIds],
  });
}

export async function trackShiprocketByAwb(awbCode) {
  return shiprocketRequest("GET", `/courier/track/awb/${encodeURIComponent(awbCode)}`);
}

export async function trackShiprocketByShipmentId(shipmentId) {
  return shiprocketRequest("GET", `/courier/track/shipment/${encodeURIComponent(shipmentId)}`);
}
