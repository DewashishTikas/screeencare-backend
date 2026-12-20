import crypto from "crypto";
import mongoose from "mongoose";
import {
  Order,
  Vendor,
  VendorOrder,
  PickupLocation,
  Shipment,
} from "../models/index.js";
import {
  isShiprocketConfigured,
  getShiprocketPickupLocations,
  addShiprocketPickupLocation,
  checkShiprocketServiceability,
  createShiprocketOrder,
  assignShiprocketAwb,
  generateShiprocketLabel,
  generateShiprocketManifest,
  requestShiprocketPickup,
  trackShiprocketByAwb,
  trackShiprocketByShipmentId,
} from "../services/shiprocketService.js";
import { normalizeVerificationStatus } from "../utils/vendorEntitlements.js";

const B2B_CUSTOMER_TYPES = new Set(["business", "b2b", "wholesale"]);

export function isB2BOrder(order) {
  return Boolean(order && B2B_CUSTOMER_TYPES.has(String(order.customerType || "").toLowerCase()));
}

export function mapShiprocketStatus(rawStatus) {
  const s = String(rawStatus || "").toUpperCase().trim();
  if (!s) return "IN_TRANSIT";
  if (s.includes("RTO DELIVERED")) return "RTO_DELIVERED";
  if (s.includes("RTO")) return "RTO_INITIATED";
  if (s.includes("CANCEL")) return "CANCELLED";
  if (s.includes("UNDELIVERED") || s.includes("EXCEPTION") || s.includes("LOST") || s.includes("DAMAGED")) {
    return "EXCEPTION";
  }
  if (s.includes("DELIVERED")) return "DELIVERED";
  if (s.includes("OUT FOR DELIVERY") || s.includes("OFD")) return "OUT_FOR_DELIVERY";
  if (s.includes("REACHED") || s.includes("DESTINATION")) return "REACHED_DESTINATION_HUB";
  if (s.includes("PICKED UP")) return "PICKED_UP";
  if (s.includes("PICKUP SCHEDULED") || s.includes("OUT FOR PICKUP")) return "PICKUP_SCHEDULED";
  if (s.includes("AWB")) return "AWB_ASSIGNED";
  if (s.includes("DELAY")) return "DELAYED";
  if (s.includes("TRANSIT") || s.includes("DISPATCH") || s.includes("SHIPPED")) return "IN_TRANSIT";
  if (s.includes("NEW") || s.includes("CREATED")) return "ORDER_CREATED";
  return "IN_TRANSIT";
}

async function verifyB2BOrderEligibility(order) {
  if (!order) {
    return { ok: false, status: 404, error: "Order not found." };
  }
  if (!isB2BOrder(order)) {
    return {
      ok: false,
      status: 403,
      error: "Shiprocket is exclusively for B2B orders. B2C orders are excluded.",
    };
  }
  if (order.orderStatus === "cancelled") {
    return { ok: false, status: 400, error: "Cancelled orders cannot be shipped." };
  }

  const isCod = String(order.paymentMethod || "").toLowerCase() === "cod";
  if (!isCod && order.paymentStatus !== "paid") {
    return {
      ok: false,
      status: 400,
      error: "Payment must be verified before creating a B2B shipment.",
    };
  }

  const vendorOrder = await VendorOrder.findOne({ customerOrderId: order._id }).lean();
  const resolvedVendorId = order.vendorId || vendorOrder?.vendorId;
  if (!resolvedVendorId) {
    return {
      ok: false,
      status: 400,
      error: "No verified vendor is associated with this B2B order.",
    };
  }

  const vendor = await Vendor.findById(resolvedVendorId).lean();
  if (!vendor || normalizeVerificationStatus(vendor.verificationStatus) !== "APPROVED") {
    return {
      ok: false,
      status: 403,
      error: "Vendor must be verified and approved by Admin before shipment creation.",
    };
  }
  if (vendor.subscriptionStatus !== "active") {
    return {
      ok: false,
      status: 403,
      error: "Vendor must have an active subscription to participate in B2B shipping.",
    };
  }

  if (vendorOrder && !vendorOrder.readyForFulfilment) {
    return {
      ok: false,
      status: 400,
      error: "Vendor has not marked this B2B order ready for ApexGuard fulfilment yet.",
    };
  }

  if (!order.shippingAddress?.pincode || !/^\d{6}$/.test(String(order.shippingAddress.pincode).trim())) {
    return {
      ok: false,
      status: 400,
      error: "B2B order is missing a valid 6-digit delivery PIN code.",
    };
  }

  return { ok: true, vendor, vendorOrder };
}

async function resolveShipmentOrOrder(idParam) {
  if (!mongoose.isValidObjectId(idParam)) return { shipment: null, order: null };
  let shipment = await Shipment.findById(idParam);
  if (shipment) {
    const order = await Order.findById(shipment.orderId);
    return { shipment, order };
  }
  const order = await Order.findById(idParam);
  if (order) {
    shipment = await Shipment.findOne({ orderId: order._id });
    return { shipment, order };
  }
  return { shipment: null, order: null };
}

/**
 * GET /admin/shipping/pickup-locations
 */
export async function getAdminPickupLocations(req, res) {
  try {
    if (req.query.sync === "true" && isShiprocketConfigured()) {
      const srRes = await getShiprocketPickupLocations();
      const srAddresses = srRes?.data?.shipping_address || [];
      for (const addr of srAddresses) {
        if (!addr?.pickup_location || !addr?.pin_code) continue;
        await PickupLocation.findOneAndUpdate(
          { pickupLocationName: String(addr.pickup_location).trim() },
          {
            $setOnInsert: {
              pickupLocationName: String(addr.pickup_location).trim(),
              name: addr.name || "ApexGuard Warehouse",
              email: addr.email || process.env.SHIPROCKET_EMAIL || "logistics@apexguard.cv",
              phone: String(addr.phone || "9999999999"),
              address: addr.address || "ApexGuard Warehouse",
              address2: addr.address_2 || "",
              city: addr.city || "",
              state: addr.state || "",
              country: addr.country || "India",
              pinCode: String(addr.pin_code).trim(),
              shiprocketAddressId: String(addr.id || ""),
              isActive: true,
            },
          },
          { upsert: true, new: true }
        );
      }
    }

    const locations = await PickupLocation.find({ isActive: true })
      .sort({ isDefault: -1, createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      shiprocketConfigured: isShiprocketConfigured(),
      data: locations,
    });
  } catch (error) {
    console.error("getAdminPickupLocations error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || "Failed to load pickup locations",
    });
  }
}

/**
 * POST /admin/shipping/pickup-locations
 */
export async function addAdminPickupLocation(req, res) {
  try {
    const {
      pickupLocationName,
      name,
      email,
      phone,
      address,
      address2 = "",
      city,
      state,
      country = "India",
      pinCode,
      isDefault = false,
    } = req.body || {};

    if (!pickupLocationName?.trim() || !name?.trim() || !email?.trim() || !phone?.trim() || !address?.trim() || !city?.trim() || !state?.trim() || !/^\d{6}$/.test(String(pinCode || "").trim())) {
      return res.status(400).json({
        success: false,
        error: "All required pickup location fields and a valid 6-digit PIN code are required.",
      });
    }

    let shiprocketAddressId = null;
    if (isShiprocketConfigured()) {
      const srPayload = {
        pickup_location: pickupLocationName.trim(),
        name: name.trim(),
        email: email.trim(),
        phone: String(phone).trim(),
        address: address.trim(),
        address_2: String(address2 || "").trim(),
        city: city.trim(),
        state: state.trim(),
        country: country.trim() || "India",
        pin_code: String(pinCode).trim(),
      };
      const srRes = await addShiprocketPickupLocation(srPayload);
      shiprocketAddressId = String(srRes?.address?.id || srRes?.pickup_id || "");
    }

    const existingCount = await PickupLocation.countDocuments({ isActive: true });
    const shouldBeDefault = Boolean(isDefault) || existingCount === 0;
    if (shouldBeDefault) {
      await PickupLocation.updateMany({}, { $set: { isDefault: false } });
    }

    const location = await PickupLocation.create({
      pickupLocationName: pickupLocationName.trim(),
      name: name.trim(),
      email: email.trim().toLowerCase(),
      phone: String(phone).trim(),
      address: address.trim(),
      address2: String(address2 || "").trim(),
      city: city.trim(),
      state: state.trim(),
      country: country.trim() || "India",
      pinCode: String(pinCode).trim(),
      shiprocketAddressId,
      isDefault: shouldBeDefault,
      createdBy: req.user._id,
    });

    return res.status(201).json({ success: true, data: location });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(400).json({
        success: false,
        error: "A pickup location with this nickname already exists.",
      });
    }
    console.error("addAdminPickupLocation error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || "Failed to add pickup location",
    });
  }
}

/**
 * PATCH /admin/shipping/pickup-locations/:id/default
 */
export async function setDefaultPickupLocation(req, res) {
  try {
    const loc = await PickupLocation.findById(req.params.id);
    if (!loc) {
      return res.status(404).json({ success: false, error: "Pickup location not found." });
    }
    await PickupLocation.updateMany({}, { $set: { isDefault: false } });
    loc.isDefault = true;
    await loc.save();
    return res.status(200).json({ success: true, data: loc });
  } catch (error) {
    console.error("setDefaultPickupLocation error:", error);
    return res.status(500).json({ success: false, error: "Failed to set default pickup location" });
  }
}

/**
 * GET /admin/shipping/shipments
 * Lists all B2B orders and their Shipment records + overview KPI counts
 */
export async function getAdminShipments(req, res) {
  try {
    const { status, search } = req.query;

    const orderFilter = {
      customerType: { $in: ["business", "b2b", "wholesale"] },
      $or: [{ paymentStatus: "paid" }, { paymentMethod: "cod" }],
    };

    if (search && search.trim()) {
      const rx = { $regex: search.trim(), $options: "i" };
      orderFilter.$and = [
        {
          $or: [
            { orderNumber: rx },
            { "shippingAddress.businessName": rx },
            { "shippingAddress.name": rx },
            { "shippingAddress.pincode": rx },
          ],
        },
      ];
    }

    const orders = await Order.find(orderFilter)
      .populate("userId", "name email phone")
      .populate("vendorId", "businessName ownerName verificationStatus subscriptionStatus")
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    const orderIds = orders.map((o) => o._id);
    const [shipments, vendorOrders] = await Promise.all([
      Shipment.find({ orderId: { $in: orderIds } })
        .populate("pickupLocationId", "pickupLocationName city pinCode")
        .lean(),
      VendorOrder.find({ customerOrderId: { $in: orderIds } }).lean(),
    ]);

    const shipmentMap = new Map(shipments.map((s) => [s.orderId.toString(), s]));
    const vendorOrderMap = new Map(
      vendorOrders.filter((v) => v.customerOrderId).map((v) => [v.customerOrderId.toString(), v])
    );

    const rows = orders.map((order) => {
      const ship = shipmentMap.get(order._id.toString()) || null;
      const vo = vendorOrderMap.get(order._id.toString()) || null;
      const shipmentStatus = ship?.shipmentStatus || "PENDING_CREATION";
      return {
        _id: ship?._id || order._id,
        orderId: order._id,
        orderNumber: order.orderNumber,
        orderDate: order.createdAt,
        grandTotal: order.grandTotal,
        paymentMethod: order.paymentMethod || "online",
        paymentStatus: order.paymentStatus,
        orderStatus: order.orderStatus,
        vendor: order.vendorId || null,
        vendorReady: vo ? Boolean(vo.readyForFulfilment) : true,
        vendorOrder: vo,
        businessCustomer: {
          name: order.shippingAddress?.businessName || order.shippingAddress?.name || order.userId?.name || "Business Customer",
          contactName: order.shippingAddress?.name || order.userId?.name,
          phone: order.shippingAddress?.phone || order.userId?.phone,
          email: order.userId?.email,
          pincode: order.shippingAddress?.pincode,
          city: order.shippingAddress?.city,
          state: order.shippingAddress?.state,
        },
        shippingAddress: order.shippingAddress,
        shipment: ship,
        shipmentStatus,
        pickupLocationName: ship?.pickupLocationName || ship?.pickupLocationId?.pickupLocationName || "",
        courierName: ship?.courierName || "",
        awbCode: ship?.awbCode || "",
        shippingCharge: ship?.shippingCharge || 0,
      };
    });

    const filteredRows = status && status !== "ALL"
      ? rows.filter((r) => r.shipmentStatus === status)
      : rows;

    const summary = {
      totalB2B: rows.length,
      pendingCreation: rows.filter((r) => r.shipmentStatus === "PENDING_CREATION").length,
      readyForDispatch: rows.filter((r) => ["ORDER_CREATED", "AWB_ASSIGNED"].includes(r.shipmentStatus)).length,
      pickupScheduled: rows.filter((r) => r.shipmentStatus === "PICKUP_SCHEDULED").length,
      inTransit: rows.filter((r) => ["PICKED_UP", "IN_TRANSIT", "REACHED_DESTINATION_HUB"].includes(r.shipmentStatus)).length,
      outForDelivery: rows.filter((r) => r.shipmentStatus === "OUT_FOR_DELIVERY").length,
      delivered: rows.filter((r) => r.shipmentStatus === "DELIVERED").length,
      exceptions: rows.filter((r) => ["DELAYED", "EXCEPTION"].includes(r.shipmentStatus)).length,
      rto: rows.filter((r) => ["RTO_INITIATED", "RTO_DELIVERED"].includes(r.shipmentStatus)).length,
    };

    return res.status(200).json({
      success: true,
      shiprocketConfigured: isShiprocketConfigured(),
      summary,
      data: filteredRows,
    });
  } catch (error) {
    console.error("getAdminShipments error:", error);
    return res.status(500).json({ success: false, error: "Failed to load B2B shipments" });
  }
}

/**
 * GET /admin/shipping/shipments/:id
 */
export async function getAdminShipmentById(req, res) {
  try {
    const { shipment, order } = await resolveShipmentOrOrder(req.params.id);
    if (!order || !isB2BOrder(order)) {
      return res.status(404).json({ success: false, error: "B2B order or shipment not found." });
    }
    return res.status(200).json({
      success: true,
      data: { order, shipment },
    });
  } catch (error) {
    console.error("getAdminShipmentById error:", error);
    return res.status(500).json({ success: false, error: "Failed to load shipment details" });
  }
}

/**
 * POST /admin/shipping/shipments/:id/create
 * Idempotent B2B shipment creation via Shiprocket (Admin only)
 */
export async function createAdminShipment(req, res) {
  try {
    const { shipment: existingShipment, order } = await resolveShipmentOrOrder(req.params.id);
    const eligibility = await verifyB2BOrderEligibility(order);
    if (!eligibility.ok) {
      return res.status(eligibility.status).json({ success: false, error: eligibility.error });
    }

    if (existingShipment?.shiprocketOrderId && existingShipment?.shipmentId) {
      return res.status(200).json({
        success: true,
        idempotent: true,
        message: "Shipment already created for this B2B order.",
        data: existingShipment,
      });
    }

    const { pickupLocationId, packageWeight, packageLength, packageBreadth, packageHeight } = req.body || {};
    const pickupLoc = pickupLocationId
      ? await PickupLocation.findById(pickupLocationId).lean()
      : await PickupLocation.findOne({ isDefault: true, isActive: true }).lean()
        || await PickupLocation.findOne({ isActive: true }).lean();

    if (!pickupLoc) {
      return res.status(400).json({
        success: false,
        error: "No registered ApexGuard pickup location found. Please add a pickup location first.",
      });
    }

    const weight = Math.max(0.1, Number(packageWeight ?? eligibility.vendorOrder?.packageWeight ?? 0.5));
    const length = Math.max(1, Number(packageLength ?? eligibility.vendorOrder?.packageLength ?? 15));
    const breadth = Math.max(1, Number(packageBreadth ?? eligibility.vendorOrder?.packageBreadth ?? 12));
    const height = Math.max(1, Number(packageHeight ?? eligibility.vendorOrder?.packageHeight ?? 5));

    const addr = order.shippingAddress;
    const isCod = String(order.paymentMethod || "").toLowerCase() === "cod";

    const srPayload = {
      order_id: order.orderNumber,
      order_date: new Date(order.createdAt || Date.now()).toISOString().slice(0, 16).replace("T", " "),
      pickup_location: pickupLoc.pickupLocationName,
      billing_customer_name: addr.name || "Business Customer",
      billing_last_name: "",
      billing_address: addr.addressLine1,
      billing_address_2: addr.addressLine2 || addr.landmark || "",
      billing_city: addr.city,
      billing_pincode: String(addr.pincode).trim(),
      billing_state: addr.state,
      billing_country: "India",
      billing_email: req.body?.customerEmail || "b2b@apexguard.cv",
      billing_phone: String(addr.phone).replace(/\D/g, "").slice(-10) || "9999999999",
      shipping_is_billing: true,
      order_items: (order.items || []).map((item) => ({
        name: item.productNameSnapshot,
        sku: item.skuSnapshot || "B2B-SKU",
        units: item.quantity,
        selling_price: item.unitPrice,
      })),
      payment_method: isCod ? "COD" : "Prepaid",
      sub_total: order.grandTotal,
      length,
      breadth,
      height,
      weight,
    };

    const srRes = await createShiprocketOrder(srPayload);
    const shiprocketOrderId = srRes?.order_id ? String(srRes.order_id) : null;
    const shipmentId = srRes?.shipment_id ? String(srRes.shipment_id) : null;

    if (!shiprocketOrderId || !shipmentId) {
      return res.status(502).json({
        success: false,
        error: srRes?.message || "Shiprocket did not return order_id or shipment_id.",
      });
    }

    const shipment = await Shipment.findOneAndUpdate(
      { orderId: order._id },
      {
        $set: {
          orderId: order._id,
          vendorOrderId: eligibility.vendorOrder?._id || null,
          vendorId: eligibility.vendor._id,
          businessCustomerId: order.userId,
          provider: "shiprocket",
          shiprocketOrderId,
          shipmentId,
          pickupLocationId: pickupLoc._id,
          pickupLocationName: pickupLoc.pickupLocationName,
          pickupAddressSnapshot: pickupLoc,
          deliveryAddressSnapshot: order.shippingAddress,
          packageWeight: weight,
          packageLength: length,
          packageBreadth: breadth,
          packageHeight: height,
          shipmentStatus: "ORDER_CREATED",
          rawShiprocketStatus: String(srRes?.status || "NEW"),
          lastError: "",
          createdBy: req.user._id,
        },
        $push: {
          trackingHistory: {
            status: "ORDER_CREATED",
            activity: `Shiprocket order #${shiprocketOrderId} created from ${pickupLoc.pickupLocationName}`,
            location: pickupLoc.city,
            timestamp: new Date(),
            rawStatus: String(srRes?.status || "NEW"),
          },
        },
      },
      { upsert: true, new: true }
    );

    if (eligibility.vendorOrder) {
      await VendorOrder.findByIdAndUpdate(eligibility.vendorOrder._id, {
        $set: { apexguardFulfilmentStatus: "SHIPMENT_IN_PROGRESS" },
      });
    }

    return res.status(201).json({ success: true, data: shipment });
  } catch (error) {
    console.error("createAdminShipment error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || "Failed to create Shiprocket shipment",
    });
  }
}

/**
 * POST /admin/shipping/shipments/:id/assign-awb
 */
export async function assignAdminShipmentAwb(req, res) {
  try {
    const { shipment, order } = await resolveShipmentOrOrder(req.params.id);
    if (!shipment || !order || !isB2BOrder(order)) {
      return res.status(404).json({ success: false, error: "B2B shipment not found." });
    }
    if (!shipment.shipmentId) {
      return res.status(400).json({ success: false, error: "Create Shiprocket shipment first." });
    }
    if (shipment.awbCode) {
      return res.status(200).json({
        success: true,
        idempotent: true,
        message: "AWB already assigned.",
        data: shipment,
      });
    }

    const { courierId } = req.body || {};
    const srRes = await assignShiprocketAwb({
      shipmentId: shipment.shipmentId,
      courierId,
    });

    const awbData = srRes?.response?.data || srRes?.data || srRes || {};
    const awbCode = awbData?.awb_code || srRes?.awb_code;
    if (!awbCode) {
      shipment.lastError = srRes?.message || "AWB assignment failed";
      await shipment.save();
      return res.status(502).json({
        success: false,
        error: shipment.lastError,
      });
    }

    shipment.awbCode = String(awbCode);
    shipment.courierId = awbData?.courier_company_id ? Number(awbData.courier_company_id) : (courierId ? Number(courierId) : null);
    shipment.courierName = awbData?.courier_name || shipment.courierName || "Assigned Courier";
    shipment.shipmentStatus = "AWB_ASSIGNED";
    shipment.trackingUrl = `https://shiprocket.co/tracking/${shipment.awbCode}`;
    shipment.lastError = "";
    shipment.trackingHistory.push({
      status: "AWB_ASSIGNED",
      activity: `AWB ${shipment.awbCode} assigned (${shipment.courierName})`,
      location: shipment.pickupAddressSnapshot?.city || "",
      timestamp: new Date(),
      rawStatus: "AWB_ASSIGNED",
    });
    await shipment.save();

    return res.status(200).json({ success: true, data: shipment });
  } catch (error) {
    console.error("assignAdminShipmentAwb error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || "Failed to assign AWB",
    });
  }
}

/**
 * POST /admin/shipping/shipments/:id/request-pickup
 */
export async function requestAdminShipmentPickup(req, res) {
  try {
    const { shipment, order } = await resolveShipmentOrOrder(req.params.id);
    if (!shipment || !order || !isB2BOrder(order)) {
      return res.status(404).json({ success: false, error: "B2B shipment not found." });
    }
    if (!shipment.shipmentId || !shipment.awbCode) {
      return res.status(400).json({
        success: false,
        error: "Assign AWB before requesting pickup.",
      });
    }
    if (shipment.pickupScheduledDate && shipment.shipmentStatus !== "AWB_ASSIGNED") {
      return res.status(200).json({
        success: true,
        idempotent: true,
        message: "Pickup already scheduled.",
        data: shipment,
      });
    }

    const srRes = await requestShiprocketPickup([shipment.shipmentId]);
    shipment.pickupScheduledDate = srRes?.response?.pickup_scheduled_date
      ? new Date(srRes.response.pickup_scheduled_date)
      : new Date();
    shipment.shipmentStatus = "PICKUP_SCHEDULED";
    shipment.lastError = "";
    shipment.trackingHistory.push({
      status: "PICKUP_SCHEDULED",
      activity: "Courier pickup scheduled by ApexGuard Admin",
      location: shipment.pickupAddressSnapshot?.city || "",
      timestamp: new Date(),
      rawStatus: "PICKUP_SCHEDULED",
    });
    await shipment.save();

    return res.status(200).json({ success: true, data: shipment });
  } catch (error) {
    console.error("requestAdminShipmentPickup error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || "Failed to request pickup",
    });
  }
}

/**
 * GET /admin/shipping/shipments/:id/label
 */
export async function getAdminShipmentLabel(req, res) {
  try {
    const { shipment, order } = await resolveShipmentOrOrder(req.params.id);
    if (!shipment || !order || !isB2BOrder(order) || !shipment.shipmentId) {
      return res.status(404).json({ success: false, error: "B2B shipment not found." });
    }

    if (!shipment.labelUrl) {
      const srRes = await generateShiprocketLabel([shipment.shipmentId]);
      if (srRes?.label_url) {
        shipment.labelUrl = srRes.label_url;
        await shipment.save();
      }
    }

    return res.status(200).json({
      success: true,
      labelUrl: shipment.labelUrl,
    });
  } catch (error) {
    console.error("getAdminShipmentLabel error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || "Failed to generate shipping label",
    });
  }
}

/**
 * POST /admin/shipping/shipments/:id/manifest
 */
export async function generateAdminShipmentManifest(req, res) {
  try {
    const { shipment, order } = await resolveShipmentOrOrder(req.params.id);
    if (!shipment || !order || !isB2BOrder(order) || !shipment.shipmentId) {
      return res.status(404).json({ success: false, error: "B2B shipment not found." });
    }

    const srRes = await generateShiprocketManifest([shipment.shipmentId]);
    if (srRes?.manifest_url) {
      shipment.manifestUrl = srRes.manifest_url;
      await shipment.save();
    }

    return res.status(200).json({
      success: true,
      manifestUrl: shipment.manifestUrl,
    });
  } catch (error) {
    console.error("generateAdminShipmentManifest error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || "Failed to generate manifest",
    });
  }
}

/**
 * GET /admin/shipping/shipments/:id/tracking
 */
export async function getAdminShipmentTracking(req, res) {
  try {
    const { shipment, order } = await resolveShipmentOrOrder(req.params.id);
    if (!shipment || !order || !isB2BOrder(order)) {
      return res.status(404).json({ success: false, error: "B2B shipment not found." });
    }

    if (shipment.awbCode && isShiprocketConfigured()) {
      const srRes = await trackShiprocketByAwb(shipment.awbCode).catch(() => null);
      const trackData = srRes?.tracking_data;
      if (trackData?.shipment_track?.length) {
        const latest = trackData.shipment_track[0];
        if (latest?.current_status) {
          shipment.rawShiprocketStatus = latest.current_status;
          shipment.shipmentStatus = mapShiprocketStatus(latest.current_status);
        }
        if (latest?.edd) {
          shipment.estimatedDeliveryDate = new Date(latest.edd);
        }
        await shipment.save();
      }
    } else if (shipment.shipmentId && isShiprocketConfigured()) {
      await trackShiprocketByShipmentId(shipment.shipmentId).catch(() => null);
    }

    return res.status(200).json({ success: true, data: shipment });
  } catch (error) {
    console.error("getAdminShipmentTracking error:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch tracking" });
  }
}

/**
 * POST /business/shipping/serviceability
 * B2B-only serviceability & backend-controlled shipping charge calculation
 */
export async function checkBusinessShippingServiceability(req, res) {
  try {
    const {
      deliveryPostcode,
      weight = 0.5,
      cod = false,
      declaredValue = 0,
      length = 15,
      breadth = 12,
      height = 5,
    } = req.body || {};

    if (!/^\d{6}$/.test(String(deliveryPostcode || "").trim())) {
      return res.status(400).json({
        success: false,
        error: "Please enter a valid 6-digit delivery PIN code.",
      });
    }

    const pickupLoc =
      (await PickupLocation.findOne({ isDefault: true, isActive: true }).lean()) ||
      (await PickupLocation.findOne({ isActive: true }).lean());

    if (!pickupLoc?.pinCode) {
      return res.status(503).json({
        success: false,
        error: "ApexGuard pickup warehouse is not configured yet.",
      });
    }

    const srRes = await checkShiprocketServiceability({
      pickupPostcode: pickupLoc.pinCode,
      deliveryPostcode: String(deliveryPostcode).trim(),
      weight,
      cod: cod ? 1 : 0,
      declaredValue,
      length,
      breadth,
      height,
    });

    const availableCouriers = srRes?.data?.available_courier_companies || [];
    if (availableCouriers.length === 0) {
      return res.status(200).json({
        success: true,
        serviceable: false,
        message: "No courier is currently available for this PIN code.",
        couriers: [],
      });
    }

    const sorted = [...availableCouriers].sort((a, b) => Number(a.rate || 0) - Number(b.rate || 0));
    const best = sorted[0];

    return res.status(200).json({
      success: true,
      serviceable: true,
      shippingCharge: Math.ceil(Number(best.rate || 0)),
      estimatedDays: best.estimated_delivery_days || null,
      etd: best.etd || null,
      recommendedCourier: {
        courierId: best.courier_company_id,
        courierName: best.courier_name,
        rate: Math.ceil(Number(best.rate || 0)),
        estimatedDeliveryDays: best.estimated_delivery_days,
        etd: best.etd,
      },
      couriers: sorted.slice(0, 5).map((c) => ({
        courierId: c.courier_company_id,
        courierName: c.courier_name,
        rate: Math.ceil(Number(c.rate || 0)),
        estimatedDeliveryDays: c.estimated_delivery_days,
        etd: c.etd,
      })),
    });
  } catch (error) {
    console.error("checkBusinessShippingServiceability error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || "Failed to check delivery serviceability",
    });
  }
}

/**
 * GET /business/orders/:orderId/tracking
 * Business customer B2B order tracking (strictly owned by authenticated user)
 */
export async function getBusinessOrderTracking(req, res) {
  try {
    const { orderId } = req.params;
    if (!mongoose.isValidObjectId(orderId)) {
      return res.status(400).json({ success: false, error: "Invalid order ID." });
    }

    const order = await Order.findById(orderId).lean();
    if (!order || !isB2BOrder(order)) {
      return res.status(404).json({ success: false, error: "B2B order not found." });
    }

    if (order.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        error: "You are not authorized to track this order.",
      });
    }

    const [shipment, vendorOrder] = await Promise.all([
      Shipment.findOne({ orderId: order._id }).lean(),
      VendorOrder.findOne({ customerOrderId: order._id }).lean(),
    ]);

    const sStatus = shipment?.shipmentStatus || "PENDING_CREATION";
    const timeline = [
      { key: "ORDER_CONFIRMED", label: "Order Confirmed", completed: order.orderStatus !== "cancelled" },
      { key: "VENDOR_PREPARING", label: "Vendor Preparing Order", completed: Boolean(vendorOrder?.status && vendorOrder.status !== "pending") || Boolean(shipment) },
      { key: "READY_FOR_FULFILMENT", label: "Ready for ApexGuard Fulfilment", completed: Boolean(vendorOrder?.readyForFulfilment) || Boolean(shipment) },
      { key: "SHIPMENT_CREATED", label: "Shipment Created", completed: ["ORDER_CREATED", "AWB_ASSIGNED", "PICKUP_SCHEDULED", "PICKED_UP", "IN_TRANSIT", "REACHED_DESTINATION_HUB", "OUT_FOR_DELIVERY", "DELIVERED"].includes(sStatus) },
      { key: "PICKUP_SCHEDULED", label: "Pickup Scheduled", completed: ["PICKUP_SCHEDULED", "PICKED_UP", "IN_TRANSIT", "REACHED_DESTINATION_HUB", "OUT_FOR_DELIVERY", "DELIVERED"].includes(sStatus) },
      { key: "PICKED_UP", label: "Picked Up", completed: ["PICKED_UP", "IN_TRANSIT", "REACHED_DESTINATION_HUB", "OUT_FOR_DELIVERY", "DELIVERED"].includes(sStatus) },
      { key: "IN_TRANSIT", label: "In Transit", completed: ["IN_TRANSIT", "REACHED_DESTINATION_HUB", "OUT_FOR_DELIVERY", "DELIVERED"].includes(sStatus) },
      { key: "REACHED_DESTINATION_HUB", label: "Reached Destination Facility", completed: ["REACHED_DESTINATION_HUB", "OUT_FOR_DELIVERY", "DELIVERED"].includes(sStatus) },
      { key: "OUT_FOR_DELIVERY", label: "Out for Delivery", completed: ["OUT_FOR_DELIVERY", "DELIVERED"].includes(sStatus) },
      { key: "DELIVERED", label: "Delivered", completed: sStatus === "DELIVERED" },
    ];

    return res.status(200).json({
      success: true,
      data: {
        orderId: order._id,
        orderNumber: order.orderNumber,
        orderStatus: order.orderStatus,
        deliveryStatus: order.deliveryStatus,
        deliveryAddress: order.shippingAddress,
        courierName: shipment?.courierName || "",
        awbCode: shipment?.awbCode || "",
        estimatedDeliveryDate: shipment?.estimatedDeliveryDate || null,
        shipmentStatus: sStatus,
        rawShiprocketStatus: shipment?.rawShiprocketStatus || "",
        lastUpdatedAt: shipment?.updatedAt || order.updatedAt,
        trackingUrl: shipment?.trackingUrl || "",
        trackingHistory: shipment?.trackingHistory || [],
        timeline,
      },
    });
  } catch (error) {
    console.error("getBusinessOrderTracking error:", error);
    return res.status(500).json({ success: false, error: "Failed to load order tracking" });
  }
}

/**
 * POST /webhooks/shipping-tracking
 * Shiprocket webhook handler with secret validation and idempotent event deduplication
 */
export async function handleShiprocketWebhook(req, res) {
  try {
    const configuredSecret = process.env.SHIPROCKET_WEBHOOK_SECRET;
    if (configuredSecret) {
      const provided =
        req.headers["x-api-key"] ||
        req.headers["x-shiprocket-signature"] ||
        req.headers["x-webhook-secret"] ||
        "";
      const expectedBuf = Buffer.from(String(configuredSecret));
      const providedBuf = Buffer.from(String(provided));
      if (
        expectedBuf.length !== providedBuf.length ||
        !crypto.timingSafeEqual(expectedBuf, providedBuf)
      ) {
        console.warn("Invalid Shiprocket webhook token received");
        return res.status(401).json({ success: false, error: "Invalid webhook token" });
      }
    }

    const payload = req.body || {};
    const awb = payload.awb ? String(payload.awb).trim() : null;
    const srOrderId = payload.order_id ? String(payload.order_id).trim() : null;
    const srShipmentId = payload.shipment_id ? String(payload.shipment_id).trim() : null;

    const orQueries = [];
    if (awb) orQueries.push({ awbCode: awb });
    if (srShipmentId) orQueries.push({ shipmentId: srShipmentId });
    if (srOrderId) orQueries.push({ shiprocketOrderId: srOrderId });

    if (orQueries.length === 0) {
      return res.status(400).json({ success: false, error: "Missing shipment identifier" });
    }

    const shipment = await Shipment.findOne({ $or: orQueries });
    if (!shipment) {
      return res.status(404).json({ success: false, error: "Matching ApexGuard B2B shipment not found" });
    }

    const rawStatus = String(payload.current_status || payload.shipment_status || "IN_TRANSIT").trim();
    const activity = String(payload.current_activity || payload.scans?.[0]?.activity || rawStatus).trim();
    const location = String(payload.location || payload.scans?.[0]?.location || "").trim();
    const eventTime = payload.current_timestamp ? new Date(payload.current_timestamp) : new Date();

    const eventHash = crypto
      .createHash("sha256")
      .update(`${shipment._id}:${rawStatus}:${activity}:${payload.current_timestamp || ""}`)
      .digest("hex");

    if (shipment.processedEventHashes.includes(eventHash)) {
      return res.status(200).json({ success: true, duplicate: true });
    }

    const mappedStatus = mapShiprocketStatus(rawStatus);
    shipment.shipmentStatus = mappedStatus;
    shipment.rawShiprocketStatus = rawStatus;
    if (payload.etd) shipment.estimatedDeliveryDate = new Date(payload.etd);
    if (payload.courier_name) shipment.courierName = String(payload.courier_name);
    shipment.processedEventHashes.push(eventHash);
    shipment.trackingHistory.push({
      status: mappedStatus,
      activity,
      location,
      timestamp: Number.isNaN(eventTime.getTime()) ? new Date() : eventTime,
      rawStatus,
    });
    await shipment.save();

    // Sync B2B Order & VendorOrder high-level delivery status
    const orderUpdates = {};
    let vendorFulfilmentStatus = "SHIPMENT_IN_PROGRESS";
    if (mappedStatus === "DELIVERED") {
      orderUpdates.deliveryStatus = "delivered";
      orderUpdates.orderStatus = "delivered";
      vendorFulfilmentStatus = "DELIVERED";
    } else if (mappedStatus === "OUT_FOR_DELIVERY") {
      orderUpdates.deliveryStatus = "out_for_delivery";
      orderUpdates.orderStatus = "out_for_delivery";
    } else if (mappedStatus === "PICKED_UP" || mappedStatus === "IN_TRANSIT" || mappedStatus === "REACHED_DESTINATION_HUB") {
      orderUpdates.deliveryStatus = "picked_up";
      orderUpdates.orderStatus = "shipped";
    } else if (mappedStatus === "RTO_INITIATED" || mappedStatus === "RTO_DELIVERED") {
      orderUpdates.deliveryStatus = "returned";
      orderUpdates.orderStatus = "returned";
    } else if (mappedStatus === "CANCELLED") {
      orderUpdates.orderStatus = "cancelled";
      vendorFulfilmentStatus = "CANCELLED";
    }

    if (Object.keys(orderUpdates).length > 0) {
      await Order.findByIdAndUpdate(shipment.orderId, { $set: orderUpdates });
    }
    if (shipment.vendorOrderId) {
      await VendorOrder.findByIdAndUpdate(shipment.vendorOrderId, {
        $set: { apexguardFulfilmentStatus: vendorFulfilmentStatus },
      });
    }

    return res.status(200).json({ success: true, shipmentStatus: mappedStatus });
  } catch (error) {
    console.error("handleShiprocketWebhook error:", error);
    return res.status(500).json({ success: false, error: "Webhook processing failed" });
  }
}
