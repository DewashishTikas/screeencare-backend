import mongoose from "mongoose";
import Offer, { PhoneSticker } from "../models/offerModel.js";
import Product from "../models/productModel.js";
import Cart from "../models/cartModel.js";
import Session from "../models/sessionModel.js";
import Inventory from "../models/inventoryModel.js";
import {
  getAdminFirstTenOfferSummary,
  getOrCreateFirstTenOffer,
} from "../utils/firstTenStickerOfferService.js";

async function attachInventoryToStickers(stickers = []) {
  if (!Array.isArray(stickers) || stickers.length === 0) return [];
  const inventoryIds = stickers.map((s) => s.inventoryId).filter(Boolean);
  const stickerIds = stickers.map((s) => s._id).filter(Boolean);

  if (inventoryIds.length === 0 && stickerIds.length === 0) return stickers;

  const inventories = await Inventory.find({
    $or: [
      ...(inventoryIds.length > 0 ? [{ _id: { $in: inventoryIds } }] : []),
      ...(stickerIds.length > 0 ? [{ stickerId: { $in: stickerIds } }] : []),
    ],
  }).lean();

  const invById = new Map(inventories.map((inv) => [String(inv._id), inv]));
  const invByStickerId = new Map(
    inventories.filter((inv) => inv.stickerId).map((inv) => [String(inv.stickerId), inv])
  );

  return stickers.map((st) => {
    const inv =
      (st.inventoryId && invById.get(String(st.inventoryId))) ||
      invByStickerId.get(String(st._id)) ||
      null;
    if (!inv) return st;
    return {
      ...st,
      inventoryId: st.inventoryId || inv._id,
      stock: {
        inventoryId: inv._id,
        quantity: inv.quantity,
        availableQuantity: inv.availableQuantity,
        inStock: inv.availableQuantity > 0,
      },
    };
  });
}

const SESSION_CACHE_TTL_MS = 30000;
const sessionUserCache = new Map();

async function getOptionalUserId(req) {
  try {
    const rawSid = req.signedCookies?.sid;
    if (!rawSid) return null;
    const nowMs = Date.now();
    const cached = sessionUserCache.get(rawSid);
    if (cached && cached.expiresAt > nowMs) {
      return cached.userId;
    }
    const sid = Buffer.from(rawSid, "base64url").toString();
    if (!sid) return null;
    const session = await Session.findById(sid).select("userId").lean();
    const userId = session?.userId || null;
    if (sessionUserCache.size > 500) {
      sessionUserCache.clear();
    }
    sessionUserCache.set(rawSid, { userId, expiresAt: nowMs + SESSION_CACHE_TTL_MS });
    return userId;
  } catch {
    return null;
  }
}

function userAlreadyRedeemedOffer(offer, userId) {
  if (!offer || !userId || !Array.isArray(offer.redeemedByUsers)) return false;
  return offer.redeemedByUsers.some((id) => String(id) === String(userId));
}

function isQualifyingItemName(text = "") {
  const normalized = String(text).toLowerCase();
  return (
    normalized.includes("glass") ||
    normalized.includes("tempered") ||
    normalized.includes("flip") ||
    normalized.includes("cover") ||
    normalized.startsWith("tg-") ||
    normalized.startsWith("fc-")
  );
}

function isBusinessCustomerType(customerType = "") {
  return ["business", "b2b", "wholesale"].includes(String(customerType).toLowerCase());
}

/**
 * Check if any item in an order or cart is a Tempered Glass or Flip Cover
 */
export async function orderHasQualifyingProduct(orderItems = []) {
  if (!Array.isArray(orderItems) || orderItems.length === 0) return false;

  const snapshotMatch = orderItems.some(
    (item) =>
      isQualifyingItemName(item.productNameSnapshot) ||
      isQualifyingItemName(item.skuSnapshot)
  );
  if (snapshotMatch) return true;

  const productIds = orderItems.map((i) => i.productId).filter(Boolean);
  if (productIds.length === 0) return false;

  const products = await Product.find({ _id: { $in: productIds } })
    .populate("categoryId", "name")
    .select("name sku categoryId")
    .lean();

  return products.some(
    (p) =>
      isQualifyingItemName(p.categoryId?.name) ||
      isQualifyingItemName(p.name) ||
      isQualifyingItemName(p.sku)
  );
}

// In-memory cache for /offers/active to avoid repeated DB round-trips
const ACTIVE_OFFER_CACHE_TTL_MS = 60000;
let activeOfferCache = { expiresAt: 0, value: undefined };

export function invalidateActiveOfferCache() {
  activeOfferCache = { expiresAt: 0, value: undefined };
}

async function findCurrentlyActiveOffer({ populateStickers = true } = {}) {
  const now = new Date();
  let query = Offer.findOne({
    isActive: true,
    status: { $nin: ["paused", "cancelled", "completed"] },
    validFrom: { $lte: now },
    $or: [{ validUntil: null }, { validUntil: { $gte: now } }],
  })
    .sort({ createdAt: -1 });

  if (populateStickers) {
    query = query.populate("stickerIds");
  } else {
    query = query.select(
      "title subtitle description badge offerType triggerProductTypes maxRedemptions redeemedCount redeemedByUsers"
    );
  }

  const offer = await query.lean();
  if (!offer) return null;

  if (Number(offer.redeemedCount || 0) >= Number(offer.maxRedemptions || 10)) {
    Offer.updateOne(
      { _id: offer._id, isActive: true },
      { $set: { isActive: false, status: "completed" } }
    ).catch(() => {});
    invalidateActiveOfferCache();
    return null;
  }

  return offer;
}

async function getCachedActiveOfferSummary() {
  const nowMs = Date.now();
  if (activeOfferCache.expiresAt > nowMs && activeOfferCache.value !== undefined) {
    return activeOfferCache.value;
  }
  const offer = await findCurrentlyActiveOffer({ populateStickers: false });
  activeOfferCache = {
    expiresAt: nowMs + ACTIVE_OFFER_CACHE_TTL_MS,
    value: offer,
  };
  return offer;
}

/**
 * Check whether adding a given product qualifies the user for the active Top-10 offer.
 */
export async function checkTopTenOfferEligibility(product) {
  const eligibleProduct =
    isQualifyingItemName(product?.categoryId?.name) ||
    isQualifyingItemName(product?.name) ||
    isQualifyingItemName(product?.sku);

  if (!eligibleProduct) {
    return {
      eligibleProduct: false,
      isOfferOn: false,
      wonOffer: false,
      offerEndedByOthers: false,
      remainingSlots: 0,
      offerTitle: "",
    };
  }

  const offer = await findCurrentlyActiveOffer();
  if (!offer) {
    const filledOffer = await Offer.findOne({
      offerType: "free_sticker",
      $expr: { $gte: ["$redeemedCount", "$maxRedemptions"] },
    })
      .sort({ updatedAt: -1 })
      .lean();

    return {
      eligibleProduct: true,
      isOfferOn: false,
      wonOffer: false,
      offerEndedByOthers: Boolean(filledOffer),
      remainingSlots: 0,
      offerTitle: filledOffer?.title || "",
    };
  }

  const maxRedemptions = Number(offer.maxRedemptions || 10);
  const redeemedCount = Number(offer.redeemedCount || 0);
  const remainingSlots = Math.max(0, maxRedemptions - redeemedCount);

  return {
    eligibleProduct: true,
    isOfferOn: remainingSlots > 0,
    wonOffer: remainingSlots > 0,
    offerEndedByOthers: remainingSlots <= 0,
    remainingSlots,
    offerTitle: offer.title,
  };
}

/**
 * GET /offers/active
 * Public endpoint for the landing page to check whether the Top-10 offer is ON.
 */
export async function getActiveOffer(req, res) {
  try {
    const offer = await getCachedActiveOfferSummary();

    if (!offer) {
      return res.status(200).json({
        success: true,
        isOfferOn: false,
        isOfferAlive: false,
        data: null,
      });
    }

    const maxRedemptions = Number(offer.maxRedemptions || 10);
    const redeemedCount = Number(offer.redeemedCount || 0);
    const remainingSlots = Math.max(0, maxRedemptions - redeemedCount);

    if (remainingSlots <= 0) {
      return res.status(200).json({
        success: true,
        isOfferOn: false,
        isOfferAlive: false,
        data: null,
      });
    }

    const hasRedeemedList = Array.isArray(offer.redeemedByUsers) && offer.redeemedByUsers.length > 0;
    const userId =
      hasRedeemedList && req.signedCookies?.sid ? await getOptionalUserId(req) : null;

    if (userAlreadyRedeemedOffer(offer, userId)) {
      return res.status(200).json({
        success: true,
        isOfferOn: false,
        isOfferAlive: true,
        alreadyRedeemed: true,
        data: null,
      });
    }

    return res.status(200).json({
      success: true,
      isOfferOn: true,
      isOfferAlive: true,
      data: {
        _id: offer._id,
        title: offer.title,
        subtitle: offer.subtitle,
        description: offer.description,
        badge: offer.badge,
        offerType: offer.offerType,
        triggerProductTypes: offer.triggerProductTypes,
        maxRedemptions,
        redeemedCount,
        remainingSlots,
      },
    });
  } catch (error) {
    console.error("Error in getActiveOffer:", error);
    return res.status(500).json({
      success: false,
      isOfferOn: false,
      isOfferAlive: false,
      error: "Failed to check active offer",
    });
  }
}

/**
 * GET /offers/stickers
 * Fetch phone stickers from the active offer (with PhoneSticker fallback) for the /offers carousel page.
 */
export async function getOfferStickers(req, res) {
  try {
    const [offer, userId] = await Promise.all([
      findCurrentlyActiveOffer(),
      getOptionalUserId(req),
    ]);
    if (!offer) {
      return res.status(200).json({
        success: true,
        isOfferOn: false,
        offerCancelled: true,
        message: "Someone else purchased this offer before you. The Top-10 free sticker offer has ended.",
        data: [],
      });
    }

    if (userAlreadyRedeemedOffer(offer, userId)) {
      return res.status(200).json({
        success: true,
        isOfferOn: false,
        alreadyRedeemed: true,
        message: "You have already ordered from this Top-10 offer. Each customer can only claim once.",
        data: [],
      });
    }

    let stickers =
      Array.isArray(offer.stickers) && offer.stickers.length > 0
        ? offer.stickers
        : Array.isArray(offer.stickerIds)
          ? offer.stickerIds
          : [];

    if (stickers.length === 0) {
      stickers = await PhoneSticker.find({}).sort({ createdAt: -1 }).lean();
    }

    stickers = await attachInventoryToStickers(stickers);

    const maxRedemptions = Number(offer.maxRedemptions || 10);
    const redeemedCount = Number(offer.redeemedCount || 0);

    return res.status(200).json({
      success: true,
      isOfferOn: true,
      offer: {
        _id: offer._id,
        title: offer.title,
        subtitle: offer.subtitle,
        maxRedemptions,
        redeemedCount,
        remainingSlots: Math.max(0, maxRedemptions - redeemedCount),
      },
      data: stickers,
    });
  } catch (error) {
    console.error("Error in getOfferStickers:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to fetch offer stickers",
    });
  }
}

/**
 * GET /offers/stickers/:stickerId
 * Fetch full details for a single sticker in the active offer (plus similar stickers).
 */
export async function getOfferStickerById(req, res) {
  try {
    const { stickerId } = req.params;
    const [offer, userId] = await Promise.all([
      findCurrentlyActiveOffer(),
      getOptionalUserId(req),
    ]);

    if (!offer) {
      return res.status(200).json({
        success: true,
        isOfferOn: false,
        offerCancelled: true,
        message:
          "Someone else purchased the item before you! The Top-10 free sticker offer has ended.",
        data: null,
      });
    }

    if (userAlreadyRedeemedOffer(offer, userId)) {
      return res.status(200).json({
        success: true,
        isOfferOn: false,
        alreadyRedeemed: true,
        message:
          "You have already ordered from this Top-10 offer. Each customer can only claim once.",
        data: null,
      });
    }

    let stickers =
      Array.isArray(offer.stickers) && offer.stickers.length > 0
        ? offer.stickers
        : Array.isArray(offer.stickerIds)
          ? offer.stickerIds
          : [];

    if (stickers.length === 0) {
      stickers = await PhoneSticker.find({}).sort({ createdAt: -1 }).lean();
    }

    let sticker = stickers.find((s) => String(s._id) === String(stickerId)) || null;
    if (!sticker && mongoose.isValidObjectId(stickerId)) {
      sticker = await PhoneSticker.findById(stickerId).lean();
    }

    if (!sticker) {
      return res.status(404).json({
        success: false,
        error: "Sticker not found",
      });
    }

    const [enrichedSticker] = await attachInventoryToStickers([sticker]);
    const maxRedemptions = Number(offer.maxRedemptions || 10);
    const redeemedCount = Number(offer.redeemedCount || 0);
    const similarStickers = await attachInventoryToStickers(
      stickers.filter((s) => String(s._id) !== String(sticker._id))
    );

    return res.status(200).json({
      success: true,
      isOfferOn: true,
      offer: {
        _id: offer._id,
        title: offer.title,
        subtitle: offer.subtitle,
        maxRedemptions,
        redeemedCount,
        remainingSlots: Math.max(0, maxRedemptions - redeemedCount),
      },
      data: enrichedSticker,
      similarStickers,
    });
  } catch (error) {
    console.error("Error in getOfferStickerById:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to fetch sticker details",
    });
  }
}

/**
 * POST /offers/claim
 * Add ONLY ONE selected free sticker to the logged-in user's cart if:
 * - Offer is still active (Top 10 not filled)
 * - Customer is an individual (not business)
 * - User already has a Tempered Glass or Flip Cover in their cart
 */
export async function claimOfferSticker(req, res) {
  try {
    const userId = req.user._id;
    const { stickerId, stickerIds, quantity, customerType = "consumer" } = req.body;

    if (Array.isArray(stickerId) || Array.isArray(stickerIds)) {
      return res.status(400).json({
        success: false,
        error: "Only 1 free sticker is allowed per cart.",
      });
    }

    if (quantity !== undefined && Number(quantity) !== 1) {
      return res.status(400).json({
        success: false,
        error: "Sticker quantity must be 1. More than 1 sticker is not allowed.",
      });
    }

    if (isBusinessCustomerType(customerType) || isBusinessCustomerType(req.user?.role)) {
      return res.status(403).json({
        success: false,
        error: "This Top-10 Free Sticker offer is only for individual customers, not for business orders.",
      });
    }

    const offer = await findCurrentlyActiveOffer();
    if (!offer) {
      return res.status(409).json({
        success: false,
        offerCancelled: true,
        error: "Someone else purchased the item before you! The Top-10 offer has ended.",
      });
    }

    const alreadyWonOffer =
      Array.isArray(offer.redeemedByUsers) &&
      offer.redeemedByUsers.some((id) => String(id) === String(userId));
    if (alreadyWonOffer) {
      return res.status(403).json({
        success: false,
        error: "You have already redeemed this Top-10 free sticker offer.",
      });
    }

    const cart = await Cart.findOne({ userId, customerType: { $ne: "business" } }).populate({
      path: "items.productId",
      select: "name sku categoryId",
      populate: { path: "categoryId", select: "name" },
    });

    const hasQualifyingInCart =
      Array.isArray(cart?.items) &&
      cart.items.some((item) => {
        const prod = item.productId;
        if (!prod) return false;
        return (
          isQualifyingItemName(prod.categoryId?.name) ||
          isQualifyingItemName(prod.name) ||
          isQualifyingItemName(prod.sku)
        );
      });

    if (!hasQualifyingInCart) {
      return res.status(400).json({
        success: false,
        requiresQualifyingProduct: true,
        error: "Please add a Tempered Glass or Flip Cover to your cart before selecting a free sticker.",
      });
    }

    let stickers =
      Array.isArray(offer.stickers) && offer.stickers.length > 0
        ? offer.stickers
        : Array.isArray(offer.stickerIds)
          ? offer.stickerIds
          : [];

    if (stickers.length === 0) {
      stickers = await PhoneSticker.find({}).lean();
    }

    const selected =
      stickers.find((s) => String(s._id) === String(stickerId)) || stickers[0];

    if (!selected) {
      return res.status(404).json({
        success: false,
        error: "Selected sticker not found",
      });
    }

    const stickerInv = await Inventory.findOne({
      $or: [
        ...(selected.inventoryId ? [{ _id: selected.inventoryId }] : []),
        ...(selected._id ? [{ stickerId: selected._id }] : []),
      ],
    }).lean();
    if (stickerInv && stickerInv.availableQuantity <= 0) {
      return res.status(400).json({
        success: false,
        error: `"${selected.name}" is currently out of stock.`,
      });
    }

    if (
      cart.freeSticker?.stickerId &&
      String(cart.freeSticker.stickerId) === String(selected._id)
    ) {
      return res.status(400).json({
        success: false,
        error: "This sticker is already in your cart. Only 1 sticker is allowed; pick a different sticker to switch.",
      });
    }

    const wasSwitched = Boolean(
      cart.freeSticker?.stickerId &&
        String(cart.freeSticker.stickerId) !== String(selected._id)
    );

    // Strict 1-sticker rule: single subdocument, switching always replaces the old sticker
    cart.freeSticker = {
      offerId: offer._id,
      stickerId: selected._id || new mongoose.Types.ObjectId(),
      name: selected.name || "Free Phone Sticker",
      sku: selected.sku || "STICKER-FREE",
      image: selected.image || "",
      colour: selected.colour || "",
      theme: selected.theme || "",
      pattern: selected.pattern || "",
      quantity: 1,
    };

    await cart.save();

    return res.status(200).json({
      success: true,
      switched: wasSwitched,
      message: wasSwitched
        ? "Sticker switched! Your previous sticker was replaced."
        : "Free sticker added to your cart!",
      data: cart.freeSticker,
    });
  } catch (error) {
    console.error("Error in claimOfferSticker:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to claim free sticker",
    });
  }
}

/**
 * Record a qualifying purchase against the active Top-10 offer.
 * Automatically turns the offer OFF once 10 individuals have redeemed it.
 */
export async function redeemTopTenOfferForOrder(order, userId) {
  try {
    if (!order || !userId) return null;
    if (isBusinessCustomerType(order.customerType)) return null;
    const qualifies = await orderHasQualifyingProduct(order.items);
    if (!qualifies) return null;

    const now = new Date();
    const updatedOffer = await Offer.findOneAndUpdate(
      {
        isActive: true,
        validFrom: { $lte: now },
        $or: [{ validUntil: null }, { validUntil: { $gte: now } }],
        $expr: { $lt: ["$redeemedCount", "$maxRedemptions"] },
        redeemedByUsers: { $ne: userId },
      },
      {
        $inc: { redeemedCount: 1 },
        $addToSet: { redeemedByUsers: userId },
      },
      { new: true, sort: { createdAt: -1 } }
    );

    if (updatedOffer) {
      invalidateActiveOfferCache();
    }

    if (updatedOffer && updatedOffer.redeemedCount >= updatedOffer.maxRedemptions) {
      await Offer.updateOne(
        {
          _id: updatedOffer._id,
          redeemedCount: { $gte: updatedOffer.maxRedemptions },
        },
        { $set: { isActive: false, status: "completed" } }
      );
    }

    if (order.freeSticker?.stickerId) {
      await Inventory.findOneAndUpdate(
        {
          stickerId: order.freeSticker.stickerId,
          availableQuantity: { $gte: 1 },
          quantity: { $gte: 1 },
        },
        { $inc: { quantity: -1, availableQuantity: -1 } }
      ).catch(() => {});
    }

    return updatedOffer;
  } catch (err) {
    console.error("Failed to redeem top-10 offer for order:", err);
    return null;
  }
}

/**
 * GET /admin/offers
 * List all offers with winners (redeemedByUsers) and sticker details for Admin
 */
export async function getAdminOffers(req, res) {
  try {
    await Offer.updateMany(
      {
        isActive: true,
        $expr: { $gte: ["$redeemedCount", "$maxRedemptions"] },
      },
      { $set: { isActive: false, status: "completed" } }
    );

    const [offers, phoneStickers] = await Promise.all([
      Offer.find({})
        .populate("redeemedByUsers", "name email phone")
        .populate("stickerIds")
        .sort({ createdAt: -1 })
        .lean(),
      PhoneSticker.find({}).sort({ createdAt: -1 }).lean(),
    ]);

    return res.status(200).json({
      success: true,
      count: offers.length,
      data: offers,
      phoneStickers,
    });
  } catch (error) {
    console.error("Error in getAdminOffers:", error);
    return res.status(500).json({ success: false, error: "Failed to load offers" });
  }
}

/**
 * POST /admin/offers
 * Create a new Top-10 Free Sticker Offer from Admin
 */
export async function createAdminOffer(req, res) {
  try {
    const {
      title = "Top 10 Buyers Free Sticker Offer",
      subtitle = "Free Phone Stickers with Tempered Glass or Flip Cover",
      description = "Purchase a Tempered Glass or Flip Cover among our top 10 members and receive free phone stickers!",
      badge = "TOP 10 OFFER",
      maxRedemptions = 10,
      stickers = [],
      stickerIds = [],
      startImmediately = true,
    } = req.body;

    const validStickerIds = Array.isArray(stickerIds)
      ? stickerIds.filter((id) => mongoose.isValidObjectId(id))
      : [];

    const offer = await Offer.create({
      title: String(title).trim(),
      subtitle: String(subtitle).trim(),
      description: String(description).trim(),
      badge: String(badge).trim(),
      offerType: "free_sticker",
      triggerProductTypes: ["tempered_glass", "flip_cover"],
      maxRedemptions: Math.max(1, Number(maxRedemptions) || 10),
      redeemedCount: 0,
      redeemedByUsers: [],
      stickers: Array.isArray(stickers) ? stickers : [],
      stickerIds: validStickerIds,
      isActive: Boolean(startImmediately),
      status: startImmediately ? "active" : "paused",
    });

    invalidateActiveOfferCache();

    return res.status(201).json({
      success: true,
      message: "Offer created successfully",
      data: offer,
    });
  } catch (error) {
    console.error("Error in createAdminOffer:", error);
    return res.status(500).json({ success: false, error: error.message || "Failed to create offer" });
  }
}

/**
 * PATCH /admin/offers/:offerId/action
 * Start, Pause, Restart, or Cancel an offer from Admin
 */
export async function controlAdminOffer(req, res) {
  try {
    const { offerId } = req.params;
    const { action } = req.body;

    if (!mongoose.isValidObjectId(offerId)) {
      return res.status(400).json({ success: false, error: "Invalid offer ID" });
    }

    const offer = await Offer.findById(offerId);
    if (!offer) {
      return res.status(404).json({ success: false, error: "Offer not found" });
    }

    switch (action) {
      case "start":
        if (offer.redeemedCount >= offer.maxRedemptions) {
          return res.status(400).json({
            success: false,
            error: "All spots are already claimed. Use Restart Offer to begin a new round.",
          });
        }
        offer.isActive = true;
        offer.status = "active";
        break;
      case "pause":
        offer.isActive = false;
        offer.status = "paused";
        break;
      case "restart":
        offer.redeemedCount = 0;
        offer.redeemedByUsers = [];
        offer.validFrom = new Date();
        offer.isActive = true;
        offer.status = "active";
        break;
      case "cancel":
        offer.isActive = false;
        offer.status = "cancelled";
        break;
      default:
        return res.status(400).json({
          success: false,
          error: "Invalid action. Must be start, pause, restart, or cancel.",
        });
    }

    await offer.save();
    invalidateActiveOfferCache();
    await offer.populate("redeemedByUsers", "name email phone");

    return res.status(200).json({
      success: true,
      message: `Offer ${action}ed successfully`,
      data: offer,
    });
  } catch (error) {
    console.error("Error in controlAdminOffer:", error);
    return res.status(500).json({ success: false, error: "Failed to update offer" });
  }
}

/**
 * POST /admin/offers/stickers
 * Create a PhoneSticker document so admins can pick it for offers
 */
export async function createAdminPhoneSticker(req, res) {
  try {
    const {
      name,
      sku = "",
      image = "",
      colour = "",
      theme = "",
      pattern = "",
      no_of_sticker = 1,
      measurements = {},
      originalPrice = 0,
      features = [],
      initialQuantity = 15,
      lowStockThreshold = 5,
    } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, error: "Sticker name is required" });
    }

    const sticker = await PhoneSticker.create({
      name: String(name).trim(),
      sku: String(sku).trim().toUpperCase(),
      image: String(image).trim(),
      colour: String(colour).trim(),
      theme: String(theme).trim(),
      pattern: String(pattern).trim(),
      no_of_sticker: Number(no_of_sticker) || 1,
      measurements,
      originalPrice: Math.max(0, Number(originalPrice) || 0),
      isFree: true,
      features: Array.isArray(features) ? features : [],
    });

    const qty = Math.max(0, parseInt(initialQuantity, 10) || 0);
    const inventory = await Inventory.create({
      stickerId: sticker._id,
      quantity: qty,
      reservedQuantity: 0,
      availableQuantity: qty,
      lowStockThreshold: Math.max(0, parseInt(lowStockThreshold, 10) || 5),
    });

    sticker.inventoryId = inventory._id;
    await sticker.save();

    return res.status(201).json({
      success: true,
      message: "Phone sticker created with inventory",
      data: sticker,
      stock: inventory,
    });
  } catch (error) {
    console.error("Error in createAdminPhoneSticker:", error);
    return res.status(500).json({ success: false, error: error.message || "Failed to create phone sticker" });
  }
}

/**
 * PATCH /admin/offers/:offerId/stickers
 * Attach / update PhoneSticker IDs on an existing offer
 */
export async function updateOfferStickers(req, res) {
  try {
    const { offerId } = req.params;
    const { stickerIds = [] } = req.body;

    if (!mongoose.isValidObjectId(offerId)) {
      return res.status(400).json({ success: false, error: "Invalid offer ID" });
    }

    const validIds = Array.isArray(stickerIds)
      ? stickerIds.filter((id) => mongoose.isValidObjectId(id))
      : [];

    const offer = await Offer.findByIdAndUpdate(
      offerId,
      { $addToSet: { stickerIds: { $each: validIds } } },
      { new: true }
    )
      .populate("redeemedByUsers", "name email phone")
      .populate("stickerIds");

    if (!offer) {
      return res.status(404).json({ success: false, error: "Offer not found" });
    }

    invalidateActiveOfferCache();

    return res.status(200).json({
      success: true,
      message: "Offer stickers updated",
      data: offer,
    });
  } catch (error) {
    console.error("Error in updateOfferStickers:", error);
    return res.status(500).json({ success: false, error: "Failed to update offer stickers" });
  }
}

/**
 * GET /admin/offers/first-ten-summary
 */
export async function getFirstTenOfferAdminSummary(req, res) {
  try {
    const summary = await getAdminFirstTenOfferSummary();
    return res.status(200).json({ success: true, ...summary });
  } catch (error) {
    console.error("getFirstTenOfferAdminSummary error:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch First-10 offer summary" });
  }
}

/**
 * PATCH /admin/offers/first-ten-toggle
 */
export async function toggleFirstTenOfferAdmin(req, res) {
  try {
    const offer = await getOrCreateFirstTenOffer();
    const { isActive, stickerStock } = req.body || {};

    const update = {};
    if (typeof isActive === "boolean") {
      // Do not reactivate if all 10 claims are already completed
      if (isActive && Number(offer.redeemedCount || 0) >= Number(offer.maxRedemptions || 10)) {
        return res.status(400).json({
          success: false,
          error: "All 10 offer slots have already been claimed.",
        });
      }
      update.isActive = isActive;
      update.status = isActive ? "active" : "paused";
    }
    if (stickerStock !== undefined) {
      const parsedStock = Math.max(Number(offer.redeemedCount || 0), Number(stickerStock) || 0);
      update.stickerStock = parsedStock;
    }

    await Offer.updateOne({ _id: offer._id }, { $set: update });
    invalidateActiveOfferCache();

    const summary = await getAdminFirstTenOfferSummary();
    return res.status(200).json({ success: true, ...summary });
  } catch (error) {
    console.error("toggleFirstTenOfferAdmin error:", error);
    return res.status(500).json({ success: false, error: "Failed to update offer settings" });
  }
}
