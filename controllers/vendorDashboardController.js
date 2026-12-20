import {
  Vendor,
  SubscriptionPlan,
  VendorSubscription,
  VendorProduct,
  VendorOrder,
  Order,
  OfferClaim,
  Product,
  Inventory,
  Category,
  PhoneBrand,
  PhoneModel,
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
    const [products, orders] = await Promise.all([
      VendorProduct.find({ vendorId: vendor._id }).lean(),
      VendorOrder.find({ vendorId: vendor._id }).sort({ createdAt: -1 }).limit(50).lean(),
    ]);

    const approvedProducts = products.filter((p) => p.approvalStatus === "approved").length;
    const pendingProducts = products.filter((p) => p.approvalStatus === "pending").length;
    const rejectedProducts = products.filter((p) => p.approvalStatus === "rejected").length;
    const activeListingCount = approvedProducts + pendingProducts;
    const lowStockCount = products.filter(
      (p) => p.approvalStatus !== "archived" && (p.stockQuantity || 0) <= (p.lowStockThreshold || 10)
    ).length;
    const pendingOrdersCount = orders.filter(
      (o) => o.status === "pending" || o.status === "confirmed" || o.status === "packed"
    ).length;
    const totalStockUnits = products.reduce((sum, p) => sum + (Number(p.stockQuantity) || 0), 0);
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
        totalProducts: products.length,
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

    const filter = { vendorId: ctx.vendor._id };
    if (req.query.phoneModelId) filter.phoneModelId = req.query.phoneModelId;
    if (req.query.brandId) filter.phoneBrandId = req.query.brandId;

    const products = await VendorProduct.find(filter)
      .populate("phoneBrandId", "name logo")
      .populate("phoneModelId", "name image brandId")
      .populate("categoryId", "name")
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      products,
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

    const productModelIds = await Product.distinct("phoneModelId", { isActive: true });
    const modelQuery = {
      status: "active",
      ...(productModelIds.length > 0 ? { _id: { $in: productModelIds } } : {}),
    };
    if (brandId) {
      modelQuery.brandId = brandId;
    }

    const [categories, phoneModels, allBrands, allPhoneModels, stickers] = await Promise.all([
      Category.find({}).select("name").sort({ name: 1 }).lean(),
      PhoneModel.find(modelQuery)
        .select("name brandId image")
        .populate("brandId", "name logo")
        .sort({ name: 1 })
        .lean(),
      PhoneBrand.find({ status: "active" }).select("_id name logo").sort({ name: 1 }).lean(),
      PhoneModel.find({ status: "active" })
        .select("name brandId image")
        .populate("brandId", "name logo")
        .sort({ name: 1 })
        .lean(),
      PhoneSticker.find({})
        .select("name sku image colour theme pattern")
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    const eligibleBrandIds = await PhoneModel.distinct("brandId", {
      status: "active",
      ...(productModelIds.length > 0 ? { _id: { $in: productModelIds } } : {}),
    });

    const brands = await PhoneBrand.find({
      _id: { $in: eligibleBrandIds },
      status: "active",
    })
      .select("_id name logo")
      .sort({ name: 1 })
      .lean();

    return res.status(200).json({
      success: true,
      categories,
      brands,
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

    const safeFolder = folder === "apexguard/phone-models" ? "apexguard/phone-models" : "apexguard/products";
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

    const { name, logo = null, logoPublicId = null } = req.body || {};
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
      logo: logo ? String(logo).trim() : null,
      logoPublicId: logoPublicId ? String(logoPublicId).trim() : null,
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
 * POST /vendor-dashboard/products
 */
export async function createVendorProduct(req, res) {
  try {
    const ctx = await resolveActiveVendorContext(req.user._id);
    if (ctx.error) {
      return res.status(ctx.errorStatus).json({ success: false, error: ctx.error });
    }

    const currentCount = await VendorProduct.countDocuments({
      vendorId: ctx.vendor._id,
      approvalStatus: { $in: ["pending", "approved"] },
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

    const product = await VendorProduct.create({
      vendorId: ctx.vendor._id,
      userId: req.user._id,
      categoryId: categoryDoc._id,
      phoneBrandId: phoneModelDoc.brandId || null,
      phoneModelId: phoneModelDoc._id,
      name: name.trim(),
      sku: normalizedSku,
      category: categoryDoc.name || category,
      compatibleModels: modelsList.length > 0 ? modelsList : [phoneModelDoc.name],
      wholesalePrice: Number(wholesalePrice),
      moq: Math.max(1, Number(moq) || 1),
      images: cleanedImages,
      imagePublicIds: cleanedPublicIds,
      description: String(description || "").trim(),
      features: cleanedFeatures,
      specifications: cleanedSpecs,
      finish: cleanedFinish,
      theme: cleanedTheme,
      kitItems: cleanedKitItems,
      deliverableSticker: normalizedSticker,
      stockQuantity: qty,
      lowStockThreshold: threshold,
      approvalStatus: "approved",
      priorityApproval: Boolean(ctx.plan?.features?.priorityApproval),
    });

    const storefrontProduct = await Product.create({
      categoryId: categoryDoc._id,
      phoneModelId: phoneModelDoc._id,
      vendorId: ctx.vendor._id,
      vendorProductId: product._id,
      name: product.name,
      sku: product.sku,
      description: product.description,
      price: product.wholesalePrice,
      image: cleanedImages[0] || "",
      imagePublicId: cleanedPublicIds[0] || null,
      imagePublicIds: cleanedPublicIds,
      features: cleanedFeatures,
      specifications: cleanedSpecs,
      finish: cleanedFinish,
      theme: cleanedTheme,
      kitItems: cleanedKitItems,
      deliverableSticker: normalizedSticker,
      isActive: true,
    });

    const inventory = await Inventory.create({
      productId: storefrontProduct._id,
      vendorId: ctx.vendor._id,
      quantity: qty,
      reservedQuantity: 0,
      availableQuantity: qty,
      lowStockThreshold: threshold,
    });

    product.productId = storefrontProduct._id;
    await product.save();

    return res.status(201).json({
      success: true,
      product,
      storefrontProduct,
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
        return res.status(400).json({ success: false, error: "Wholesale price must be positive." });
      }
      update.wholesalePrice = price;
    }
    if (body.moq !== undefined) update.moq = Math.max(1, Number(body.moq) || 1);
    if (typeof body.description === "string") update.description = body.description.trim();
    if (Array.isArray(body.features)) {
      update.features = body.features.map((f) => String(f || "").trim()).filter(Boolean);
    }
    if (body.specifications && typeof body.specifications === "object" && !Array.isArray(body.specifications)) {
      update.specifications = body.specifications;
    }
    if (body.finish !== undefined) {
      update.finish = ["matte", "glossy", "carbon", "metallic", "custom"].includes(body.finish)
        ? body.finish
        : null;
    }
    if (body.theme !== undefined) {
      update.theme = body.theme ? String(body.theme).trim() : null;
    }
    if (Array.isArray(body.kitItems)) {
      update.kitItems = body.kitItems.map((k) => String(k || "").trim()).filter(Boolean);
    }
    if (body.deliverableSticker !== undefined) {
      update.deliverableSticker = await normalizeDeliverableSticker(body.deliverableSticker);
    }
    if (body.stockQuantity !== undefined) {
      update.stockQuantity = Math.max(0, Number(body.stockQuantity) || 0);
    }
    if (body.lowStockThreshold !== undefined) {
      update.lowStockThreshold = Math.max(0, Number(body.lowStockThreshold) || 0);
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
    }
    if (Array.isArray(body.imagePublicIds)) {
      update.imagePublicIds = body.imagePublicIds.map((id) => String(id || "").trim()).filter(Boolean);
    }

    const product = await VendorProduct.findOneAndUpdate(
      { _id: id, vendorId: ctx.vendor._id },
      { $set: update },
      { new: true, runValidators: true }
    ).lean();

    if (!product) {
      return res.status(404).json({ success: false, error: "Product not found." });
    }

    if (product.productId) {
      const storefrontUpdates = {};
      if (update.name !== undefined) storefrontUpdates.name = update.name;
      if (update.sku !== undefined) storefrontUpdates.sku = update.sku;
      if (update.description !== undefined) storefrontUpdates.description = update.description;
      if (update.wholesalePrice !== undefined) storefrontUpdates.price = update.wholesalePrice;
      if (update.images !== undefined) storefrontUpdates.image = update.images[0] || "";
      if (update.imagePublicIds !== undefined) {
        storefrontUpdates.imagePublicIds = update.imagePublicIds;
        storefrontUpdates.imagePublicId = update.imagePublicIds[0] || null;
      }
      if (update.isActive !== undefined) storefrontUpdates.isActive = update.isActive;
      if (update.categoryId !== undefined) storefrontUpdates.categoryId = update.categoryId;
      if (update.phoneModelId !== undefined) storefrontUpdates.phoneModelId = update.phoneModelId;
      if (update.features !== undefined) storefrontUpdates.features = update.features;
      if (update.specifications !== undefined) storefrontUpdates.specifications = update.specifications;
      if (update.finish !== undefined) storefrontUpdates.finish = update.finish;
      if (update.theme !== undefined) storefrontUpdates.theme = update.theme;
      if (update.kitItems !== undefined) storefrontUpdates.kitItems = update.kitItems;
      if (update.deliverableSticker !== undefined) storefrontUpdates.deliverableSticker = update.deliverableSticker;

      if (Object.keys(storefrontUpdates).length > 0) {
        await Product.findByIdAndUpdate(product.productId, { $set: storefrontUpdates });
      }

      if (update.stockQuantity !== undefined || update.lowStockThreshold !== undefined) {
        const inv = await Inventory.findOne({ productId: product.productId });
        if (inv) {
          if (update.stockQuantity !== undefined) {
            inv.quantity = Math.max(inv.reservedQuantity || 0, update.stockQuantity);
          }
          if (update.lowStockThreshold !== undefined) {
            inv.lowStockThreshold = update.lowStockThreshold;
          }
          await inv.save();
        }
      }
    }

    return res.status(200).json({ success: true, product });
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

    const deleted = await VendorProduct.findOneAndDelete({
      _id: req.params.id,
      vendorId: ctx.vendor._id,
    }).lean();

    if (!deleted) {
      return res.status(404).json({ success: false, error: "Product not found." });
    }

    const storefrontProduct = deleted.productId
      ? await Product.findByIdAndDelete(deleted.productId).lean()
      : await Product.findOneAndDelete({ vendorProductId: deleted._id }).lean();

    if (storefrontProduct) {
      await Inventory.deleteOne({ productId: storefrontProduct._id });
    }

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
