import {
  Vendor,
  SubscriptionPlan,
  VendorSubscription,
  VendorOrder,
  Order,
  Offer,
  OfferClaim,
  Product,
  Inventory,
  Category,
  PhoneBrand,
  PhoneModel,
  ProductAuditLog,
} from "../models/index.js";
import { PhoneSticker } from "../models/offerModel.js";
import { getOrCreateFirstTenOffer } from "../utils/firstTenStickerOfferService.js";
import {
  normalizeVerificationStatus,
  getEntitlementsForPlan,
} from "../utils/vendorEntitlements.js";
import { uploadImageToCloudinary } from "../utils/cloudinaryUpload.js";

async function resolveActiveVendorContext(userId) {
  const vendor = await Vendor.findOne({ userId }).lean();
  if (!vendor) {
    return { errorStatus: 404, error: "Vendor registration not found." };
  }
  if (normalizeVerificationStatus(vendor.verificationStatus) !== "APPROVED") {
    return { errorStatus: 403, error: "Vendor application is not approved yet." };
  }
  if (vendor.subscriptionStatus !== "active") {
    return { errorStatus: 403, error: "Active supplier subscription required." };
  }

  const subscription = await VendorSubscription.findOne({
    vendorId: vendor._id,
    status: { $in: ["active", "past_due", "authenticated"] },
  })
    .sort({ createdAt: -1 })
    .populate("planId")
    .lean();

  let plan = subscription?.planId || null;
  if (!plan && vendor.subscriptionPlan) {
    plan = await SubscriptionPlan.findOne({ slug: vendor.subscriptionPlan }).lean();
  }

  const entitlements = getEntitlementsForPlan(vendor.subscriptionPlan || plan?.slug);
  const limits = {
    products: plan?.limits?.products || entitlements.limits.products,
    imagesPerProduct: plan?.limits?.imagesPerProduct || entitlements.limits.imagesPerProduct,
  };

  return { vendor, subscription, plan, limits, entitlements };
}

function formatVendorProduct(p, inv = null) {
  return {
    ...p,
    wholesalePrice: p.price,
    category: p.categoryId?.name || p.category || "",
    images: Array.isArray(p.images) && p.images.length > 0 ? p.images : p.image ? [p.image] : [],
    stockQuantity: inv ? inv.quantity : 0,
    availableQuantity: inv ? inv.availableQuantity : 0,
    lowStockThreshold: inv ? inv.lowStockThreshold : 10,
  };
}

/**
 * GET /vendor-dashboard/overview
 */
export async function getVendorDashboardOverview(req, res) {
  try {
    const ctx = await resolveActiveVendorContext(req.user._id);
    if (ctx.error) {
      return res.status(ctx.errorStatus).json({ success: false, error: ctx.error });
    }

    const { vendor, subscription, plan, limits, entitlements } = ctx;
    const [products, inventories, orders] = await Promise.all([
      Product.find({ vendorId: vendor._id, isDeleted: { $ne: true } }).lean(),
      Inventory.find({ vendorId: vendor._id }).lean(),
      VendorOrder.find({ vendorId: vendor._id }).sort({ createdAt: -1 }).limit(50).lean(),
    ]);

    const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
    const enriched = products.map((p) => formatVendorProduct(p, invMap.get(String(p._id))));

    const approvedProducts = enriched.filter((p) => p.approvalStatus === "approved" || !p.approvalStatus).length;
    const pendingProducts = enriched.filter((p) => p.approvalStatus === "pending_approval").length;
    const rejectedProducts = enriched.filter((p) => p.approvalStatus === "rejected").length;
    const activeListingCount = approvedProducts + pendingProducts;
    const lowStockCount = enriched.filter(
      (p) => p.isActive !== false && (p.stockQuantity || 0) <= (p.lowStockThreshold || 10)
    ).length;
    const pendingOrdersCount = orders.filter(
      (o) => o.status === "pending" || o.status === "confirmed" || o.status === "packed"
    ).length;
    const totalStockUnits = enriched.reduce((sum, p) => sum + (Number(p.stockQuantity) || 0), 0);
    const totalOrderRevenue = orders
      .filter((o) => o.status !== "cancelled")
      .reduce((sum, o) => sum + (Number(o.totalAmount) || 0), 0);

    return res.status(200).json({
      success: true,
      vendor: { ...vendor, verificationStatus: normalizeVerificationStatus(vendor.verificationStatus) },
      subscription,
      plan,
      limits,
      entitlements,
      kpis: {
        productCount: activeListingCount,
        totalProducts: enriched.length,
        approvedProducts,
        pendingProducts,
        rejectedProducts,
        productLimit: limits.products,
        isOverLimit: activeListingCount > limits.products,
        totalStockUnits,
        lowStockCount,
        totalOrders: orders.length,
        pendingOrdersCount,
        totalOrderRevenue,
      },
      recentOrders: orders.slice(0, 5),
    });
  } catch (error) {
    console.error("getVendorDashboardOverview error:", error);
    return res.status(500).json({ success: false, error: "Failed to load vendor dashboard" });
  }
}

/**
 * GET /vendor-dashboard/products
 */
export async function getVendorProducts(req, res) {
  try {
    const ctx = await resolveActiveVendorContext(req.user._id);
    if (ctx.error) {
      return res.status(ctx.errorStatus).json({ success: false, error: ctx.error });
    }

    const filter = { vendorId: ctx.vendor._id, isDeleted: { $ne: true } };
    if (req.query.phoneModelId) filter.phoneModelId = req.query.phoneModelId;
    if (req.query.brandId) filter.phoneBrandId = req.query.brandId;

    const [products, inventories] = await Promise.all([
      Product.find(filter)
        .populate("phoneBrandId", "name")
        .populate({
          path: "phoneModelId",
          select: "name image brandId",
          populate: { path: "brandId", select: "name" },
        })
        .populate("categoryId", "name")
        .sort({ createdAt: -1 })
        .lean(),
      Inventory.find({ vendorId: ctx.vendor._id }).lean(),
    ]);

    const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
    const formatted = products.map((p) => formatVendorProduct(p, invMap.get(String(p._id))));

    return res.status(200).json({
      success: true,
      products: formatted,
      limits: ctx.limits,
    });
  } catch (error) {
    console.error("getVendorProducts error:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch products" });
  }
}

async function resolveCategoryAndPhoneModel({ categoryId, category, phoneModelId, compatibleModels }) {
  let resolvedCategory = null;
  if (categoryId) {
    resolvedCategory = await Category.findById(categoryId).lean();
  }
  if (!resolvedCategory && category) {
    resolvedCategory = await Category.findOne({
      name: { $regex: `^${String(category).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
    }).lean();
  }
  if (!resolvedCategory) {
    resolvedCategory = await Category.findOne({}).sort({ createdAt: 1 }).lean();
  }

  let resolvedPhoneModel = null;
  if (phoneModelId) {
    resolvedPhoneModel = await PhoneModel.findById(phoneModelId).lean();
  }
  if (!resolvedPhoneModel && Array.isArray(compatibleModels) && compatibleModels.length > 0) {
    const firstModel = String(compatibleModels[0] || "").trim();
    if (firstModel) {
      resolvedPhoneModel = await PhoneModel.findOne({
        name: { $regex: firstModel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" },
      }).lean();
    }
  }
  if (!resolvedPhoneModel) {
    resolvedPhoneModel = await PhoneModel.findOne({ isActive: true }).sort({ createdAt: 1 }).lean()
      || await PhoneModel.findOne({}).sort({ createdAt: 1 }).lean();
  }

  return {
    categoryDoc: resolvedCategory,
    phoneModelDoc: resolvedPhoneModel,
  };
}

/**
 * GET /vendor-dashboard/catalog-options
 * Returns active categories and phone models so vendors can target storefront products.
 */
export async function getVendorCatalogOptions(req, res) {
  try {
    const { brandId } = req.query || {};

    const activeOffer = await Offer.findOne({
      isActive: true,
      status: { $ne: "inactive" },
    })
      .select("_id title badge offerType isActive")
      .lean();

    if (activeOffer) {
      await Category.findOneAndUpdate(
        { name: { $regex: /^sticker$/i } },
        {
          $setOnInsert: {
            name: "Sticker",
            description: "Promotional and decorative phone stickers",
            status: "active",
          },
        },
        { upsert: true, new: true }
      ).catch(() => {});
    }

    const productModelIds = await Product.distinct("phoneModelId", { isActive: true });
    const modelQuery = {
      status: "active",
      ...(productModelIds.length > 0 ? { _id: { $in: productModelIds } } : {}),
    };
    if (brandId) {
      modelQuery.brandId = brandId;
    }

    const [rawCategories, phoneModels, allBrands, allPhoneModels, stickers] = await Promise.all([
      Category.find({}).select("name").sort({ name: 1 }).lean(),
      PhoneModel.find(modelQuery)
        .select("name brandId image")
        .populate("brandId", "name logo")
        .sort({ name: 1 })
        .lean(),
      PhoneBrand.find({ status: { $in: ["active", "pending"] } }).select("_id name status").sort({ name: 1 }).lean(),
      PhoneModel.find({ status: { $in: ["active", "pending"] } })
        .select("name brandId image status")
        .populate("brandId", "name")
        .sort({ name: 1 })
        .lean(),
      PhoneSticker.find({})
        .select("name sku image colour theme pattern")
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    const eligibleBrandIds = await PhoneModel.distinct("brandId", {
      status: { $in: ["active", "pending"] },
    });

    const brands = await PhoneBrand.find({
      _id: { $in: eligibleBrandIds },
      status: { $in: ["active", "pending"] },
    })
      .select("_id name status")
      .sort({ name: 1 })
      .lean();

    const categories = activeOffer
      ? rawCategories
      : rawCategories.filter((c) => !/^sticker$/i.test(String(c.name || "").trim()));

    return res.status(200).json({
      success: true,
      hasActiveOffer: Boolean(activeOffer),
      activeOffer: activeOffer || null,
      categories,
      brands: allBrands,
      allBrands,
      phoneModels,
      allPhoneModels,
      stickers,
    });
  } catch (error) {
    console.error("getVendorCatalogOptions error:", error);
    return res.status(500).json({ success: false, error: "Failed to load catalog options" });
  }
}

async function normalizeDeliverableSticker(raw) {
  if (!raw || typeof raw !== "object" || !raw.enabled) {
    return { enabled: false, stickerId: null, name: "", image: "", quantity: 1 };
  }

  let resolvedName = String(raw.name || "").trim();
  let resolvedImage = String(raw.image || "").trim();
  let resolvedId = raw.stickerId || null;

  if (resolvedId) {
    const stickerDoc = await PhoneSticker.findById(resolvedId).select("name image").lean();
    if (stickerDoc) {
      if (!resolvedName) resolvedName = stickerDoc.name || "";
      if (!resolvedImage) resolvedImage = stickerDoc.image || "";
    } else {
      resolvedId = null;
    }
  }

  if (!resolvedName && !resolvedId) {
    return { enabled: false, stickerId: null, name: "", image: "", quantity: 1 };
  }

  return {
    enabled: true,
    stickerId: resolvedId,
    name: resolvedName,
    image: resolvedImage,
    quantity: Math.max(1, Number(raw.quantity) || 1),
  };
}

/**
 * POST /api/vendor/upload-image
 * Uploads a product or phone model image to Cloudinary and returns { url, publicId }.
 */
export async function uploadVendorImage(req, res) {
  try {
    const ctx = await resolveActiveVendorContext(req.user._id);
    if (ctx.error) {
      return res.status(ctx.errorStatus).json({ success: false, error: ctx.error });
    }

    const { fileData, folder = "apexguard/products" } = req.body || {};
    if (!fileData || typeof fileData !== "string") {
      return res.status(400).json({ success: false, error: "Image file data is required." });
    }
    if (fileData.length > 7_500_000) {
      return res.status(400).json({ success: false, error: "Image must be under 5 MB." });
    }

    const safeFolder =
      folder === "apexguard/phone-models"
        ? "apexguard/phone-models"
        : folder === "apexguard/stickers"
          ? "apexguard/stickers"
          : "apexguard/products";
    const uploaded = await uploadImageToCloudinary(fileData, { folder: safeFolder });

    return res.status(200).json({
      success: true,
      url: uploaded.url,
      publicId: uploaded.publicId,
    });
  } catch (error) {
    console.error("uploadVendorImage error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || "Failed to upload image to Cloudinary",
    });
  }
}

/**
 * POST /api/vendor/phone-brands
 * Allows an active verified vendor to add a PhoneBrand (case-insensitive deduplication).
 */
export async function createVendorPhoneBrand(req, res) {
  try {
    const ctx = await resolveActiveVendorContext(req.user._id);
    if (ctx.error) {
      return res.status(ctx.errorStatus).json({ success: false, error: ctx.error });
    }

    const { name } = req.body || {};
    if (!name?.trim()) {
      return res.status(400).json({ success: false, error: "Brand name is required." });
    }

    const cleanName = name.trim();
    const escaped = cleanName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const existing = await PhoneBrand.findOne({
      name: { $regex: `^${escaped}$`, $options: "i" },
    }).lean();

    if (existing) {
      return res.status(200).json({
        success: true,
        existing: true,
        brand: existing,
      });
    }

    const brand = await PhoneBrand.create({
      name: cleanName,
      status: "active",
    });

    return res.status(201).json({ success: true, brand });
  } catch (error) {
    console.error("createVendorPhoneBrand error:", error);
    return res.status(500).json({ success: false, error: "Failed to add phone brand" });
  }
}

/**
 * POST /api/vendor/phone-models
 * Allows an active verified vendor to add a PhoneModel under an existing PhoneBrand.
 */
export async function createVendorPhoneModel(req, res) {
  try {
    const ctx = await resolveActiveVendorContext(req.user._id);
    if (ctx.error) {
      return res.status(ctx.errorStatus).json({ success: false, error: ctx.error });
    }

    const { brandId, name, image = null, imagePublicId = null } = req.body || {};
    if (!brandId || !name?.trim()) {
      return res.status(400).json({ success: false, error: "Brand and model name are required." });
    }

    const brand = await PhoneBrand.findById(brandId).lean();
    if (!brand) {
      return res.status(404).json({ success: false, error: "Selected phone brand not found." });
    }

    const created = await PhoneModel.create({
      brandId: brand._id,
      vendorId: ctx.vendor._id,
      name: name.trim(),
      image: image ? String(image).trim() : null,
      imagePublicId: imagePublicId ? String(imagePublicId).trim() : null,
      status: "active",
    });

    const populated = await PhoneModel.findById(created._id)
      .select("name brandId image imagePublicId")
      .populate("brandId", "name logo")
      .lean();

    return res.status(201).json({ success: true, phoneModel: populated });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(400).json({
        success: false,
        error: "This phone model already exists under the selected brand.",
      });
    }
    console.error("createVendorPhoneModel error:", error);
    return res.status(500).json({ success: false, error: "Failed to add phone model" });
  }
}

/**
 * POST /api/vendor/stickers
 * Allows an active verified vendor to add a sticker when an offer is currently active.
 */
export async function createVendorSticker(req, res) {
  try {
    const ctx = await resolveActiveVendorContext(req.user._id);
    if (ctx.error) {
      return res.status(ctx.errorStatus).json({ success: false, error: ctx.error });
    }

    const activeOffer = await Offer.findOne({
      isActive: true,
      status: { $ne: "inactive" },
    });
    if (!activeOffer) {
      return res.status(403).json({
        success: false,
        error: "Adding stickers is only available when an offer is active.",
      });
    }

    const {
      name,
      sku = "",
      image = "",
      colour = "",
      theme = "",
      pattern = "",
      no_of_sticker = 1,
    } = req.body || {};

    if (!name?.trim()) {
      return res.status(400).json({ success: false, error: "Sticker name is required." });
    }

    const sticker = await PhoneSticker.create({
      name: name.trim(),
      sku: String(sku || "").trim().toUpperCase(),
      image: String(image || "").trim(),
      colour: String(colour || "").trim(),
      theme: String(theme || "").trim(),
      pattern: String(pattern || "").trim(),
      no_of_sticker: Math.max(1, Number(no_of_sticker) || 1),
    });

    activeOffer.stickers.push(sticker.toObject());
    activeOffer.stickerIds.push(sticker._id);
    await activeOffer.save();

    return res.status(201).json({ success: true, sticker });
  } catch (error) {
    console.error("createVendorSticker error:", error);
    return res.status(500).json({ success: false, error: "Failed to add sticker" });
  }
}

/**
 * POST /vendor-dashboard/products
 */
export async function createVendorProduct(req, res) {
  try {
    const ctx = await resolveActiveVendorContext(req.user._id);
    if (ctx.error) {
      return res.status(ctx.errorStatus).json({ success: false, error: ctx.error });
    }

    const currentCount = await Product.countDocuments({
      vendorId: ctx.vendor._id,
      isDeleted: { $ne: true },
      approvalStatus: { $in: ["pending_approval", "approved", null] },
    });
    if (currentCount >= ctx.limits.products) {
      return res.status(403).json({
        success: false,
        overLimit: true,
        used: currentCount,
        limit: ctx.limits.products,
        error: `${currentCount}/${ctx.limits.products} products used. Upgrade your plan to list more products.`,
      });
    }

    const {
      name,
      sku,
      category = "Tempered Glass",
      categoryId = null,
      phoneModelId = null,
      compatibleModels = [],
      wholesalePrice,
      moq = 1,
      images = [],
      imagePublicIds = [],
      description = "",
      features = [],
      specifications = {},
      finish = null,
      theme = null,
      kitItems = [],
      deliverableSticker = null,
      stockQuantity = 0,
      lowStockThreshold = 10,
    } = req.body || {};

    if (!name?.trim() || !sku?.trim() || !wholesalePrice || Number(wholesalePrice) <= 0) {
      return res.status(400).json({
        success: false,
        error: "Product name, SKU, and a valid wholesale price are required.",
      });
    }

    const normalizedSku = sku.trim().toUpperCase();
    const existingStorefrontSku = await Product.findOne({ sku: normalizedSku }).lean();
    if (existingStorefrontSku) {
      return res.status(400).json({
        success: false,
        error: "A product with this SKU already exists in the catalog.",
      });
    }

    const cleanedImages = Array.isArray(images)
      ? images.map((u) => String(u || "").trim()).filter(Boolean)
      : [];
    const cleanedPublicIds = Array.isArray(imagePublicIds)
      ? imagePublicIds.map((id) => String(id || "").trim()).filter(Boolean)
      : [];

    if (cleanedImages.length > ctx.limits.imagesPerProduct) {
      return res.status(400).json({
        success: false,
        error: `Your plan allows up to ${ctx.limits.imagesPerProduct} images per product.`,
      });
    }

    const modelsList = Array.isArray(compatibleModels)
      ? compatibleModels.map((m) => String(m || "").trim()).filter(Boolean)
      : String(compatibleModels || "")
          .split(",")
          .map((m) => m.trim())
          .filter(Boolean);

    const { categoryDoc, phoneModelDoc } = await resolveCategoryAndPhoneModel({
      categoryId,
      category,
      phoneModelId,
      compatibleModels: modelsList,
    });

    if (!categoryDoc || !phoneModelDoc) {
      return res.status(400).json({
        success: false,
        error: "Storefront category and phone model must exist before listing products.",
      });
    }

    const qty = Math.max(0, Number(stockQuantity) || 0);
    const threshold = Math.max(0, Number(lowStockThreshold) || 10);
    const cleanedFeatures = Array.isArray(features)
      ? features.map((f) => String(f || "").trim()).filter(Boolean)
      : [];
    const cleanedSpecs =
      specifications && typeof specifications === "object" && !Array.isArray(specifications)
        ? specifications
        : {};
    const cleanedFinish = ["matte", "glossy", "carbon", "metallic", "custom"].includes(finish)
      ? finish
      : null;
    const cleanedTheme = theme ? String(theme).trim() : null;
    const cleanedKitItems = Array.isArray(kitItems)
      ? kitItems.map((k) => String(k || "").trim()).filter(Boolean)
      : [];
    const normalizedSticker = await normalizeDeliverableSticker(deliverableSticker);

    const storefrontProduct = await Product.create({
      categoryId: categoryDoc._id,
      phoneBrandId: phoneModelDoc.brandId || null,
      phoneModelId: phoneModelDoc._id,
      compatibleModels: modelsList.length > 0 ? modelsList : [phoneModelDoc.name],
      vendorId: ctx.vendor._id,
      name: name.trim(),
      sku: normalizedSku,
      description: String(description || "").trim(),
      price: Number(wholesalePrice),
      mrp: req.body?.mrp ? Number(req.body.mrp) : null,
      image: cleanedImages[0] || "",
      images: cleanedImages,
      imagePublicId: cleanedPublicIds[0] || null,
      imagePublicIds: cleanedPublicIds,
      features: cleanedFeatures,
      specifications: cleanedSpecs,
      finish: cleanedFinish,
      theme: cleanedTheme,
      kitItems: cleanedKitItems,
      deliverableSticker: normalizedSticker,
      approvalStatus: "approved",
      isActive: true,
      isDeleted: false,
    });

    const inventory = await Inventory.create({
      productId: storefrontProduct._id,
      vendorId: ctx.vendor._id,
      quantity: qty,
      reservedQuantity: 0,
      availableQuantity: qty,
      lowStockThreshold: threshold,
    });

    await ProductAuditLog.create({
      productId: storefrontProduct._id,
      actorId: req.user._id,
      actorRole: "vendor",
      action: "CREATED",
      newValues: { sku: storefrontProduct.sku, name: storefrontProduct.name, price: storefrontProduct.price },
    });

    const populated = await Product.findById(storefrontProduct._id)
      .populate("phoneBrandId", "name")
      .populate("phoneModelId", "name image brandId")
      .populate("categoryId", "name")
      .lean();

    return res.status(201).json({
      success: true,
      product: formatVendorProduct(populated, inventory.toObject()),
      stock: inventory,
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(400).json({
        success: false,
        error: "You already have a product with this SKU.",
      });
    }
    console.error("createVendorProduct error:", error);
    return res.status(500).json({ success: false, error: "Failed to create product" });
  }
}

/**
 * PATCH /vendor-dashboard/products/:id
 */
export async function updateVendorProduct(req, res) {
  try {
    const ctx = await resolveActiveVendorContext(req.user._id);
    if (ctx.error) {
      return res.status(ctx.errorStatus).json({ success: false, error: ctx.error });
    }

    const { id } = req.params;
    const body = req.body || {};
    const update = {};

    if (typeof body.name === "string" && body.name.trim()) update.name = body.name.trim();
    if (typeof body.sku === "string" && body.sku.trim()) update.sku = body.sku.trim().toUpperCase();
    if (typeof body.category === "string") update.category = body.category;
    if (body.categoryId) update.categoryId = body.categoryId;
    if (body.phoneModelId) {
      update.phoneModelId = body.phoneModelId;
      const pm = await PhoneModel.findById(body.phoneModelId).select("brandId").lean();
      if (pm?.brandId) update.phoneBrandId = pm.brandId;
    }
    if (body.wholesalePrice !== undefined) {
      const price = Number(body.wholesalePrice);
      if (price <= 0) {
        return res.status(400).json({ success: false, error: "Price must be positive." });
      }
      update.price = price;
    }
    if (body.mrp !== undefined) {
      update.mrp = body.mrp ? Math.max(0, Number(body.mrp)) : null;
    }
    if (typeof body.description === "string") update.description = body.description.trim();
    if (Array.isArray(body.features)) {
      update.features = body.features.map((f) => String(f || "").trim()).filter(Boolean);
    }
    if (body.specifications && typeof body.specifications === "object" && !Array.isArray(body.specifications)) {
      update.specifications = body.specifications;
    }
    if (typeof body.isActive === "boolean") update.isActive = body.isActive;
    if (body.compatibleModels !== undefined) {
      update.compatibleModels = Array.isArray(body.compatibleModels)
        ? body.compatibleModels.map((m) => String(m || "").trim()).filter(Boolean)
        : String(body.compatibleModels || "")
            .split(",")
            .map((m) => m.trim())
            .filter(Boolean);
    }
    if (Array.isArray(body.images)) {
      const cleanedImages = body.images.map((u) => String(u || "").trim()).filter(Boolean);
      if (cleanedImages.length > ctx.limits.imagesPerProduct) {
        return res.status(400).json({
          success: false,
          error: `Your plan allows up to ${ctx.limits.imagesPerProduct} images per product.`,
        });
      }
      update.images = cleanedImages;
      update.image = cleanedImages[0] || "";
    }
    if (Array.isArray(body.imagePublicIds)) {
      const cleanedIds = body.imagePublicIds.map((pid) => String(pid || "").trim()).filter(Boolean);
      update.imagePublicIds = cleanedIds;
      update.imagePublicId = cleanedIds[0] || null;
    }

    const updatedProduct = await Product.findOneAndUpdate(
      { _id: id, vendorId: ctx.vendor._id, isDeleted: { $ne: true } },
      { $set: update },
      { new: true, runValidators: true }
    )
      .populate("phoneBrandId", "name")
      .populate("phoneModelId", "name image brandId")
      .populate("categoryId", "name")
      .lean();

    if (!updatedProduct) {
      return res.status(404).json({ success: false, error: "Product not found." });
    }

    let inv = await Inventory.findOne({ productId: updatedProduct._id });
    if (!inv && (body.stockQuantity !== undefined || body.lowStockThreshold !== undefined)) {
      inv = new Inventory({ productId: updatedProduct._id, vendorId: ctx.vendor._id, quantity: 0 });
    }
    if (inv && (body.stockQuantity !== undefined || body.lowStockThreshold !== undefined)) {
      if (body.stockQuantity !== undefined) {
        inv.quantity = Math.max(inv.reservedQuantity || 0, Number(body.stockQuantity) || 0);
      }
      if (body.lowStockThreshold !== undefined) {
        inv.lowStockThreshold = Math.max(0, Number(body.lowStockThreshold) || 0);
      }
      await inv.save();
    }

    await ProductAuditLog.create({
      productId: updatedProduct._id,
      actorId: req.user._id,
      actorRole: "vendor",
      action: "UPDATED",
      newValues: update,
    });

    return res.status(200).json({
      success: true,
      product: formatVendorProduct(updatedProduct, inv ? inv.toObject() : null),
    });
  } catch (error) {
    console.error("updateVendorProduct error:", error);
    return res.status(500).json({ success: false, error: "Failed to update product" });
  }
}

/**
 * DELETE /vendor-dashboard/products/:id
 */
export async function deleteVendorProduct(req, res) {
  try {
    const ctx = await resolveActiveVendorContext(req.user._id);
    if (ctx.error) {
      return res.status(ctx.errorStatus).json({ success: false, error: ctx.error });
    }

    const deleted = await Product.findOneAndUpdate(
      { _id: req.params.id, vendorId: ctx.vendor._id, isDeleted: { $ne: true } },
      {
        $set: {
          isDeleted: true,
          isActive: false,
          deletedAt: new Date(),
          deletedBy: req.user._id,
        },
      },
      { new: true }
    ).lean();

    if (!deleted) {
      return res.status(404).json({ success: false, error: "Product not found." });
    }

    await Inventory.deleteOne({ productId: deleted._id });
    await ProductAuditLog.create({
      productId: deleted._id,
      actorId: req.user._id,
      actorRole: "vendor",
      action: "SOFT_DELETED",
    });

    return res.status(200).json({ success: true, id: req.params.id });
  } catch (error) {
    console.error("deleteVendorProduct error:", error);
    return res.status(500).json({ success: false, error: "Failed to delete product" });
  }
}

/**
 * GET /vendor-dashboard/orders
 */
export async function getVendorOrders(req, res) {
  try {
    const ctx = await resolveActiveVendorContext(req.user._id);
    if (ctx.error) {
      return res.status(ctx.errorStatus).json({ success: false, error: ctx.error });
    }

    const [orders, offer] = await Promise.all([
      VendorOrder.find({ vendorId: ctx.vendor._id })
        .sort({ createdAt: -1 })
        .lean(),
      getOrCreateFirstTenOffer(),
    ]);

    const availableStickers = Math.max(
      0,
      Number(offer.stickerStock ?? offer.maxRedemptions ?? 10) -
        Number(offer.redeemedCount || 0) -
        Number(offer.reservedCount || 0)
    );

    return res.status(200).json({
      success: true,
      orders,
      stickerInventory: {
        availableStickers,
        insufficient: availableStickers <= 0,
      },
    });
  } catch (error) {
    console.error("getVendorOrders error:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch supply orders" });
  }
}

/**
 * PATCH /vendor-dashboard/orders/:id/status
 */
export async function updateVendorOrderStatus(req, res) {
  try {
    const ctx = await resolveActiveVendorContext(req.user._id);
    if (ctx.error) {
      return res.status(ctx.errorStatus).json({ success: false, error: ctx.error });
    }

    const {
      status,
      readyForFulfilment,
      packageWeight,
      packageLength,
      packageBreadth,
      packageHeight,
    } = req.body || {};

    const updates = {};
    if (status !== undefined) {
      const allowed = ["pending", "confirmed", "packed", "dispatched", "delivered", "cancelled"];
      if (!allowed.includes(status)) {
        return res.status(400).json({ success: false, error: "Invalid order status." });
      }
      updates.status = status;
    }

    if (packageWeight !== undefined) updates.packageWeight = Math.max(0.1, Number(packageWeight) || 0.5);
    if (packageLength !== undefined) updates.packageLength = Math.max(1, Number(packageLength) || 15);
    if (packageBreadth !== undefined) updates.packageBreadth = Math.max(1, Number(packageBreadth) || 12);
    if (packageHeight !== undefined) updates.packageHeight = Math.max(1, Number(packageHeight) || 5);

    if (readyForFulfilment === true) {
      updates.readyForFulfilment = true;
      updates.readyForFulfilmentAt = new Date();
      updates.apexguardFulfilmentStatus = "READY_FOR_APEXGUARD";
      if (!updates.status) updates.status = "packed";
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, error: "No valid order updates provided." });
    }

    const order = await VendorOrder.findOneAndUpdate(
      { _id: req.params.id, vendorId: ctx.vendor._id },
      { $set: updates },
      { new: true }
    ).lean();

    if (!order) {
      return res.status(404).json({ success: false, error: "Supply order not found." });
    }

    return res.status(200).json({ success: true, order });
  } catch (error) {
    console.error("updateVendorOrderStatus error:", error);
    return res.status(500).json({ success: false, error: "Failed to update supply order" });
  }
}

/**
 * PATCH /api/vendor/orders/:id/sticker-status
 * Updates complimentary Decorate Me Sticker Kit fulfilment status (never removable or chargeable).
 */
export async function updateVendorOrderStickerStatus(req, res) {
  try {
    const ctx = await resolveActiveVendorContext(req.user._id);
    if (ctx.error) {
      return res.status(ctx.errorStatus).json({ success: false, error: ctx.error });
    }

    const { fulfilmentStatus } = req.body || {};
    const normalized = String(fulfilmentStatus || "").toUpperCase().trim();
    if (!["PENDING", "PACKED", "DISPATCHED", "FULFILLED"].includes(normalized)) {
      return res.status(400).json({ success: false, error: "Invalid sticker fulfilment status." });
    }

    const order = await VendorOrder.findOne({
      _id: req.params.id,
      vendorId: ctx.vendor._id,
    });
    if (!order || !order.complimentaryItem?.isFree) {
      return res.status(404).json({
        success: false,
        error: "Promotional sticker item not found on this order.",
      });
    }

    order.complimentaryItem.fulfilmentStatus = normalized;
    order.complimentaryItem.price = 0;
    await order.save();

    if (order.customerOrderId) {
      await Promise.all([
        Order.updateOne(
          { _id: order.customerOrderId },
          { $set: { "complimentaryItem.fulfilmentStatus": normalized } }
        ),
        OfferClaim.updateOne(
          { orderId: order.customerOrderId },
          {
            $set: {
              fulfilmentStatus: normalized,
              ...(normalized === "FULFILLED" ? { fulfilledAt: new Date() } : {}),
            },
          }
        ),
      ]);
    }

    return res.status(200).json({ success: true, order });
  } catch (error) {
    console.error("updateVendorOrderStickerStatus error:", error);
    return res.status(500).json({ success: false, error: "Failed to update sticker fulfilment status" });
  }
}
