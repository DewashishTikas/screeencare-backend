import mongoose from "mongoose";
import Offer, { PhoneSticker } from "../models/offerModel.js";
import Product from "../models/productModel.js";
import Inventory from "../models/inventoryModel.js";
import OfferClaim from "../models/offerClaimModel.js";
import Order from "../models/orderModel.js";
import VendorOrder from "../models/vendorOrderModel.js";

export const TEMPERED_GLASS_CATEGORY_ID = "6af7154f2cd2f5982feec4a9";
export const FLIP_COVER_CATEGORY_ID = "6af71f942cd2f5982feec4ac";
export const DECORATE_ME_KIT_NAME = "Decorate Me Sticker Kit";
export const OFFER_CANONICAL_NAME = "ApexGuard Decorate Me Kit";

export async function getOrCreateFirstTenOffer() {
  let offer = await Offer.findOne({ offerType: "free_sticker" })
    .sort({ createdAt: -1 })
    .lean();

  if (!offer) {
    const created = await Offer.create({
      title: OFFER_CANONICAL_NAME,
      subtitle: "First 10 Customers Free Decorate Me Sticker Kit",
      description:
        "Buy any Tempered Glass + Flip Cover together and get a FREE Decorate Me Sticker Kit! Limited to the first 10 eligible customers.",
      badge: "FIRST 10 OFFER",
      offerType: "free_sticker",
      triggerProductTypes: ["tempered_glass", "flip_cover"],
      maxRedemptions: 10,
      redeemedCount: 0,
      reservedCount: 0,
      stickerStock: 10,
      isActive: true,
      status: "active",
    });
    offer = created.toObject();
  }
  return offer;
}

/**
 * Inspect order/cart items via Product.categoryId (never trusting frontend or product names).
 */
export async function checkOrderCategoryCombination(items = []) {
  if (!Array.isArray(items) || items.length === 0) {
    return { hasTemperedGlass: false, hasFlipCover: false, bothPresent: false };
  }

  const productIds = items.map((i) => i.productId).filter(Boolean);
  if (productIds.length === 0) {
    return { hasTemperedGlass: false, hasFlipCover: false, bothPresent: false };
  }

  const products = await Product.find({ _id: { $in: productIds } })
    .select("_id categoryId")
    .lean();

  let hasTemperedGlass = false;
  let hasFlipCover = false;

  for (const p of products) {
    const catId = p.categoryId ? String(p.categoryId) : "";
    if (catId === TEMPERED_GLASS_CATEGORY_ID) hasTemperedGlass = true;
    if (catId === FLIP_COVER_CATEGORY_ID) hasFlipCover = true;
  }

  return {
    hasTemperedGlass,
    hasFlipCover,
    bothPresent: hasTemperedGlass && hasFlipCover,
  };
}

/**
 * Evaluate live cart offer eligibility & remaining allocation for customer UI.
 */
export async function evaluateCartOfferEligibility({ items = [], userId = null }) {
  const offer = await getOrCreateFirstTenOffer();
  const { hasTemperedGlass, hasFlipCover, bothPresent } =
    await checkOrderCategoryCombination(items);

  const totalAllocation = Number(offer.maxRedemptions || 10);
  const claimedCount = Number(offer.redeemedCount || 0);
  const reservedCount = Number(offer.reservedCount || 0);
  const remainingSlots = Math.max(0, totalAllocation - claimedCount - reservedCount);
  const exhausted = claimedCount >= totalAllocation;

  let alreadyClaimed = false;
  if (userId) {
    const existingClaim = await OfferClaim.findOne({
      offerId: offer._id,
      customerId: userId,
      status: { $in: ["RESERVED", "CLAIMED"] },
    }).lean();
    alreadyClaimed =
      Boolean(existingClaim) ||
      (Array.isArray(offer.redeemedByUsers) &&
        offer.redeemedByUsers.some((id) => String(id) === String(userId)));
  }

  const availableStickerStock = Math.max(
    0,
    Number(offer.stickerStock ?? totalAllocation) - claimedCount - reservedCount
  );
  const insufficientStock = availableStickerStock <= 0;

  let missingCategory = null;
  if (hasTemperedGlass && !hasFlipCover) missingCategory = "Flip Cover";
  if (!hasTemperedGlass && hasFlipCover) missingCategory = "Tempered Glass";

  const isActive = Boolean(offer.isActive && offer.status === "active");
  const eligible =
    isActive &&
    bothPresent &&
    !exhausted &&
    !alreadyClaimed &&
    !insufficientStock &&
    remainingSlots > 0;

  const sticker = await PhoneSticker.findOne().sort({ createdAt: 1 }).lean();

  return {
    offerId: offer._id,
    offerName: offer.title || OFFER_CANONICAL_NAME,
    isActive,
    hasTemperedGlass,
    hasFlipCover,
    bothPresent,
    missingCategory,
    eligible,
    alreadyClaimed,
    exhausted,
    insufficientStock,
    totalAllocation,
    claimedCount,
    reservedCount,
    remainingSlots,
    availableStickerStock,
    stickerKit: {
      stickerId: sticker?._id || null,
      name: DECORATE_ME_KIT_NAME,
      sku: sticker?.sku || "STICKER-KIT-FREE",
      image: sticker?.image || "",
      quantity: 1,
      price: 0,
      isFree: true,
    },
  };
}

/**
 * Atomically reserve 1 offer slot & 1 sticker pack when an eligible order is created.
 * Guarantees simultaneous checkouts cannot exceed totalAllocation (10) or stickerStock.
 */
export async function reserveOfferSlotForOrder({
  orderItems = [],
  userId,
  orderId,
  vendorId = null,
}) {
  if (!userId || !orderId) return { reserved: false, reason: "missing_ids" };

  const { bothPresent } = await checkOrderCategoryCombination(orderItems);
  if (!bothPresent) {
    return { reserved: false, reason: "categories_not_met" };
  }

  const offer = await getOrCreateFirstTenOffer();
  if (!offer.isActive || offer.status !== "active") {
    return { reserved: false, reason: "offer_inactive" };
  }

  // Prevent duplicate active claim or reservation by same customer
  const existingCustomerClaim = await OfferClaim.findOne({
    offerId: offer._id,
    customerId: userId,
    status: { $in: ["RESERVED", "CLAIMED"] },
  }).lean();
  if (existingCustomerClaim) {
    return { reserved: false, reason: "already_claimed" };
  }

  // Atomic slot + stock reservation
  const updatedOffer = await Offer.findOneAndUpdate(
    {
      _id: offer._id,
      isActive: true,
      status: "active",
      $expr: {
        $and: [
          { $lt: [{ $add: ["$redeemedCount", "$reservedCount"] }, "$maxRedemptions"] },
          { $lt: [{ $add: ["$redeemedCount", "$reservedCount"] }, "$stickerStock"] },
        ],
      },
    },
    { $inc: { reservedCount: 1 } },
    { new: true }
  ).lean();

  if (!updatedOffer) {
    return { reserved: false, reason: "exhausted_or_insufficient_stock" };
  }

  try {
    const claim = await OfferClaim.create({
      offerId: updatedOffer._id,
      customerId: userId,
      orderId,
      vendorId: vendorId || null,
      status: "RESERVED",
      stickerQuantity: 1,
      fulfilmentStatus: "PENDING",
      reservedAt: new Date(),
    });

    const sticker = await PhoneSticker.findOne().sort({ createdAt: 1 }).lean();
    return {
      reserved: true,
      offer: updatedOffer,
      claim,
      complimentaryItem: {
        productType: "PROMOTIONAL_GIFT",
        name: DECORATE_ME_KIT_NAME,
        quantity: 1,
        price: 0,
        isFree: true,
        offerId: updatedOffer._id,
        fulfilmentStatus: "PENDING",
      },
      freeSticker: {
        offerId: updatedOffer._id,
        stickerId: sticker?._id || updatedOffer._id,
        name: DECORATE_ME_KIT_NAME,
        sku: sticker?.sku || "STICKER-KIT-FREE",
        image: sticker?.image || "",
        quantity: 1,
      },
    };
  } catch (err) {
    // Rollback reservedCount if OfferClaim unique constraint tripped
    await Offer.updateOne(
      { _id: updatedOffer._id, reservedCount: { $gt: 0 } },
      { $inc: { reservedCount: -1 } }
    );
    return { reserved: false, reason: "duplicate_claim_prevented" };
  }
}

/**
 * Idempotently transition a RESERVED OfferClaim -> CLAIMED on verified Razorpay payment or webhook.
 */
export async function claimOfferOnPaymentVerified({ orderId, paymentReference = "" }) {
  if (!orderId) return { claimed: false };

  const claim = await OfferClaim.findOne({ orderId });
  if (!claim) return { claimed: false, reason: "no_reservation" };

  if (claim.status === "CLAIMED") {
    return { claimed: true, idempotent: true, claim };
  }

  // Atomic transition RESERVED -> CLAIMED
  const claimedDoc = await OfferClaim.findOneAndUpdate(
    { _id: claim._id, status: "RESERVED" },
    {
      $set: {
        status: "CLAIMED",
        claimedAt: new Date(),
        ...(paymentReference ? { paymentReference } : {}),
      },
    },
    { new: true }
  );

  if (!claimedDoc) {
    return { claimed: false, reason: "not_reserved" };
  }

  const offer = await Offer.findOneAndUpdate(
    { _id: claimedDoc.offerId },
    {
      $inc: { reservedCount: -1, redeemedCount: 1 },
      $addToSet: { redeemedByUsers: claimedDoc.customerId },
    },
    { new: true }
  );

  if (offer && offer.reservedCount < 0) {
    offer.reservedCount = 0;
    await offer.save();
  }
  if (offer && offer.redeemedCount >= offer.maxRedemptions) {
    offer.isActive = false;
    offer.status = "completed";
    await offer.save();
  }

  // Sync complimentary item onto any linked VendorOrder
  await VendorOrder.updateMany(
    { customerOrderId: orderId },
    {
      $set: {
        complimentaryItem: {
          productType: "PROMOTIONAL_GIFT",
          name: DECORATE_ME_KIT_NAME,
          quantity: 1,
          price: 0,
          isFree: true,
          offerId: claimedDoc.offerId,
          fulfilmentStatus: "PENDING",
        },
      },
    }
  );

  return { claimed: true, claim: claimedDoc, offer };
}

/**
 * Release a RESERVED offer slot when payment fails, is cancelled, or times out.
 */
export async function releaseOfferReservation({ orderId, status = "RELEASED" }) {
  if (!orderId) return { released: false };
  const targetStatus = status === "EXPIRED" ? "EXPIRED" : "RELEASED";

  const releasedDoc = await OfferClaim.findOneAndUpdate(
    { orderId, status: "RESERVED" },
    { $set: { status: targetStatus } },
    { new: true }
  );

  if (!releasedDoc) return { released: false };

  await Offer.updateOne(
    { _id: releasedDoc.offerId, reservedCount: { $gt: 0 } },
    { $inc: { reservedCount: -1 } }
  );

  return { released: true, claim: releasedDoc };
}

/**
 * Admin monitoring summary for the First 10 Customers Free Sticker Offer.
 */
export async function getAdminFirstTenOfferSummary() {
  const offer = await getOrCreateFirstTenOffer();
  const claims = await OfferClaim.find({ offerId: offer._id })
    .populate("customerId", "name email phone")
    .populate("orderId", "orderNumber grandTotal paymentStatus orderStatus createdAt")
    .populate("vendorId", "businessName ownerName")
    .sort({ createdAt: -1 })
    .lean();

  const totalAllocation = Number(offer.maxRedemptions || 10);
  const claimedCount = Number(offer.redeemedCount || 0);
  const reservedCount = Number(offer.reservedCount || 0);
  const remainingSlots = Math.max(0, totalAllocation - claimedCount - reservedCount);
  const fulfilledCount = claims.filter(
    (c) => c.status === "CLAIMED" && c.fulfilmentStatus === "FULFILLED"
  ).length;
  const stickerStock = Number(offer.stickerStock ?? totalAllocation);
  const availableStickers = Math.max(0, stickerStock - claimedCount - reservedCount);

  return {
    offer: {
      _id: offer._id,
      name: offer.title || OFFER_CANONICAL_NAME,
      totalAllocation,
      claimedCount,
      reservedCount,
      remainingSlots,
      isActive: Boolean(offer.isActive && offer.status === "active"),
      status: offer.status,
      stickerStock,
      availableStickers,
      fulfilledCount,
      insufficientInventoryWarning: availableStickers < remainingSlots,
    },
    claims,
  };
}
