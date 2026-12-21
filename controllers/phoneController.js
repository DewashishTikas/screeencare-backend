import mongoose from "mongoose";
import PhoneModel from "../models/phoneModelModel.js";
import PhoneBrand from "../models/phoneBrandModel.js";
import Category from "../models/categoryModel.js";
import Product from "../models/productModel.js";
import Inventory from "../models/inventoryModel.js";
import Order from "../models/orderModel.js";
import OrderRating from "../models/orderRatingModel.js";
import ProductReview from "../models/productReviewModel.js";

/**
 * Helper to resolve or initialize Inventory model for accessories
 */
async function resolveStockForProducts(products, defaultCategoryType = "tempered-glass") {
  if (!products || products.length === 0) return new Map();

  const productIds = products.map((p) => p._id).filter(Boolean);
  const inventories = await Inventory.find({ productId: { $in: productIds } }).lean();
  const invMap = new Map(inventories.map((inv) => [inv.productId.toString(), inv]));

  const resolvedStockMap = new Map();
  for (let idx = 0; idx < products.length; idx++) {
    const product = products[idx];
    const pid = product._id?.toString();
    if (!pid) continue;

    let invDoc = invMap.get(pid);
    if (!invDoc) {
      const initialQty = idx % 2 === 0 ? (4 + (idx * 2) % 5) : (12 + idx);
      try {
        invDoc = await Inventory.findOneAndUpdate(
          { productId: product._id },
          {
            $setOnInsert: {
              productId: product._id,
              quantity: initialQty,
              reservedQuantity: 0,
              availableQuantity: initialQty,
              lowStockThreshold: 10,
            },
          },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        ).lean();
      } catch {
        invDoc = {
          quantity: initialQty,
          reservedQuantity: 0,
          availableQuantity: initialQty,
          lowStockThreshold: 10,
        };
      }
    }

    const qty = invDoc?.availableQuantity ?? 6;
    const isLow = qty < (invDoc?.lowStockThreshold || 10);

    resolvedStockMap.set(pid, {
      quantity: qty,
      availableQuantity: qty,
      lowStockThreshold: 10,
      isLowStock: isLow,
      inStock: qty > 0,
      status: qty <= 0 ? "out_of_stock" : isLow ? "low_stock" : "in_stock",
    });
  }

  return resolvedStockMap;
}

/**
 * GET /phones/brands
 * List all active phone brands
 */
export async function getPublicCategories(req, res) {
  try {
    const includeStickers = req.query.includeStickers === "true";
    const filter = { status: { $ne: "inactive" } };
    if (!includeStickers) {
      filter.name = { $not: /\bsticker\b/i };
    }
    const categories = await Category.find(filter)
      .select("_id name slug description")
      .lean();

    const getCatOrder = (name = "") => {
      const lower = name.toLowerCase();
      if (lower.includes("tempered") || lower.includes("glass")) return 1;
      if (lower.includes("flip")) return 2;
      if (lower.includes("decorate") || lower.includes("kit")) return 3;
      return 4;
    };
    categories.sort((a, b) => {
      const oa = getCatOrder(a.name);
      const ob = getCatOrder(b.name);
      if (oa !== ob) return oa - ob;
      return String(a.name || "").localeCompare(String(b.name || ""));
    });

    res.set("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
    return res.status(200).json({
      success: true,
      count: categories.length,
      data: categories,
    });
  } catch (error) {
    console.error("Error in getPublicCategories:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

export async function getPhoneBrands(req, res) {
  try {
    const includeAll = req.query.includeAll === "true";
    const filter = includeAll ? { status: { $ne: "inactive" } } : { status: "active" };

    if (!includeAll) {
      const activeProductModelIds = await Product.distinct("phoneModelId", {
        isActive: true,
        isDeleted: { $ne: true },
        approvalStatus: { $in: ["approved", null] },
        vendorId: { $ne: null },
      });
      const eligibleBrandIds = await PhoneModel.distinct("brandId", {
        _id: { $in: activeProductModelIds },
        status: "active",
      });
      filter._id = { $in: eligibleBrandIds };
    }

    const brands = await PhoneBrand.find(filter)
      .select("_id name logo status")
      .sort({ name: 1 })
      .lean();

    res.set("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
    return res.status(200).json({
      success: true,
      count: brands.length,
      data: brands,
    });
  } catch (error) {
    console.error("Error in getPhoneBrands:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * Helper to return the phone model image stored in the backend database
 */
function resolvePhoneImage(phone) {
  if (phone.image && typeof phone.image === "string" && phone.image.trim() !== "") {
    return phone.image.trim();
  }
  return null;
}

/**
 * GET /phones
 * List phone models with optional brand filter and search
 * (Query params validated by validatePhoneQuery middleware)
 */
export async function getPhones(req, res) {
  try {
    const { brand, brandName, search, page = 1, limit = 20 } = req.query;
    const vendorPhoneModelIds = await Product.distinct("phoneModelId", {
      isActive: true,
      isDeleted: { $ne: true },
      approvalStatus: { $in: ["approved", null] },
      vendorId: { $ne: null },
    });
    const filter = {
      status: "active",
      _id: { $in: vendorPhoneModelIds },
    };

    // Support filtering by brandId (ObjectId) or brandName
    const brandQuery = brand || brandName;
    if (brandQuery && brandQuery !== "All brands") {
      if (mongoose.isValidObjectId(brandQuery)) {
        filter.brandId = new mongoose.Types.ObjectId(brandQuery);
      } else {
        const escapedBrand = brandQuery.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const matchedBrand = await PhoneBrand.findOne({
          name: { $regex: `^${escapedBrand}$`, $options: "i" },
          status: { $ne: "inactive" },
        }).select("_id").lean();

        if (matchedBrand) {
          filter.brandId = matchedBrand._id;
        } else {
          filter.brandId = new mongoose.Types.ObjectId(); // Non-matching dummy ID
        }
      }
    }

    // Support safe regex search matching both model name and brand name
    if (search && search.trim()) {
      const sanitizedSearch = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const searchRegex = new RegExp(sanitizedSearch, "i");

      // Find any brand matching search keyword (e.g. searching "Apple" or "Samsung")
      const matchingBrands = await PhoneBrand.find({
        name: searchRegex,
        status: { $ne: "inactive" },
      }).select("_id").lean();

      const matchingBrandIds = matchingBrands.map((b) => b._id);

      const searchConditions = [{ name: searchRegex }];
      if (matchingBrandIds.length > 0) {
        searchConditions.push({ brandId: { $in: matchingBrandIds } });
      }

      if (filter.brandId) {
        filter.$and = [
          { brandId: filter.brandId },
          { $or: searchConditions },
        ];
        delete filter.brandId;
      } else {
        filter.$or = searchConditions;
      }
    }

    const parsedLimit = Math.min(Math.max(1, parseInt(limit, 10) || 20), 100);
    const parsedPage = Math.max(1, parseInt(page, 10) || 1);
    const skip = (parsedPage - 1) * parsedLimit;

    const [phones, total] = await Promise.all([
      PhoneModel.find(filter)
        .populate("brandId", "name logo")
        .sort({ name: 1 })
        .skip(skip)
        .limit(parsedLimit)
        .lean(),
      PhoneModel.countDocuments(filter),
    ]);

    const formattedPhones = phones.map((phone) => {
      const brandName = phone.brandId?.name || null;
      const brandLogo = phone.brandId?.logo || null;
      const image = resolvePhoneImage({ ...phone, brandName });
      return {
        ...phone,
        image,
        brandName,
        brandLogo,
      };
    });

    res.set("Cache-Control", "public, max-age=30, stale-while-revalidate=60");
    return res.status(200).json({
      success: true,
      total,
      page: parsedPage,
      totalPages: Math.ceil(total / parsedLimit),
      data: formattedPhones,
    });
  } catch (error) {
    console.error("Error in getPhones:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * GET /phones/:phoneId
 * Get single phone model details with brand name
 * (Phone validated and loaded by validatePhoneId middleware into req.phone)
 */
export async function getPhoneById(req, res) {
  try {
    const phone = req.phone;
    const brandName = phone.brandId?.name || null;
    const image = resolvePhoneImage({ ...phone, brandName });
    return res.status(200).json({
      success: true,
      data: {
        ...phone,
        image,
        brandName,
      },
    });
  } catch (error) {
    console.error("Error in getPhoneById:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}



function resolveProductAccessoryImage(product, categoryType) {
  // Prioritize the actual product image stored in MongoDB (e.g. Cloudinary)
  if (product.image && typeof product.image === "string" && product.image.trim() !== "") {
    return product.image.trim();
  }
  if (Array.isArray(product.images) && product.images.length > 0 && product.images[0]) {
    return product.images[0].trim();
  }

  // Fallback product images from Cloudinary backend assets
  const isDecorate =
    String(product.categoryId?._id || product.categoryId || "") === "6b10f01d44e87755d2245207" ||
    /decorate|kit/i.test(product.name || product.categoryId?.name || categoryType || "");
  if (isDecorate) {
    return "/carousal3.webp";
  }
  const isFlip = /flip/i.test(product.name || product.categoryId?.name || categoryType || "");
  if (isFlip) {
    return "https://res.cloudinary.com/cehmvz0u/image/upload/f_auto,q_auto/apexguard/product/flip_cover_default";
  }
  return "https://res.cloudinary.com/cehmvz0u/image/upload/f_auto,q_auto/apexguard/product/6af9e6d09e7685f5efad4a40";
}

/**
 * Shared helper for category-specific phone accessory endpoints
 * (e.g., tempered glass, flip covers).
 */
async function getPhoneAccessoriesByCategory(req, res, { categoryRegex, defaultCategoryType, defaultQty, logLabel }) {
  try {
    const phone = req.phone;

    const categories = await Category.find({
      name: { $regex: categoryRegex },
      status: "active",
    })
      .select("_id name")
      .lean();
    const categoryIds = categories.map((cat) => cat._id);

    const productQuery = {
      phoneModelId: phone._id,
      isActive: true,
      isDeleted: { $ne: true },
      approvalStatus: { $in: ["approved", null] },
    };

    if (categoryIds.length > 0) {
      productQuery.categoryId = { $in: categoryIds };
    } else {
      productQuery.name = { $regex: categoryRegex };
    }

    const products = await Product.find(productQuery)
      .populate("categoryId", "name")
      .populate("vendorId", "businessName ownerName city state")
      .lean();

    const stockMap = await resolveStockForProducts(products, defaultCategoryType);
    const brandName = phone.brandId?.name || null;

    const data = products.map((product) => {
      const stockInfo = stockMap.get(product._id?.toString()) || {
        quantity: defaultQty,
        availableQuantity: defaultQty,
        lowStockThreshold: 10,
        isLowStock: true,
        inStock: true,
        status: "low_stock",
      };

      const resolvedImage = resolveProductAccessoryImage(product, defaultCategoryType);
      const rawImgs = Array.isArray(product.images)
        ? product.images.map((u) => (typeof u === "string" ? u.trim() : "")).filter(Boolean)
        : [];
      const resolvedImages = rawImgs.length > 0 ? rawImgs : [resolvedImage];

      return {
        ...product,
        images: resolvedImages,
        image: resolvedImage || resolvedImages[0],
        brandName,
        phoneModelName: phone.name,
        rating: product.rating || { average: 4.8, count: 0 },
        stock: stockInfo,
      };
    });

    return res.status(200).json({
      success: true,
      phone: {
        _id: phone._id,
        name: phone.name,
        brandName,
        brandId: phone.brandId,
      },
      count: data.length,
      data,
    });
  } catch (error) {
    console.error(`Error in ${logLabel}:`, error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * GET /phones/:phoneId/tempered-glass
 * Get all tempered glass accessories compatible with this phone model with live stock info
 * (Phone validated and loaded by validatePhoneId middleware into req.phone)
 */
export async function getTemperedGlassForPhone(req, res) {
  return getPhoneAccessoriesByCategory(req, res, {
    categoryRegex: /tempered\s*glass/i,
    defaultCategoryType: "tempered-glass",
    defaultQty: 8,
    logLabel: "getTemperedGlassForPhone",
  });
}

/**
 * GET /phones/:phoneId/flip-covers
 * Get all flip cover accessories compatible with this phone model with live stock info
 * (Phone validated and loaded by validatePhoneId middleware into req.phone)
 */
export async function getFlipCoversForPhone(req, res) {
  return getPhoneAccessoriesByCategory(req, res, {
    categoryRegex: /flip\s*cover/i,
    defaultCategoryType: "flip-cover",
    defaultQty: 6,
    logLabel: "getFlipCoversForPhone",
  });
}

/**
 * GET /phones/:phoneId/accessories
 * Get all accessories (tempered glass, flip covers, cases) for the specified phone model
 * (Phone validated by validatePhoneId into req.phone; category validated by validateCategoryQuery)
 */
export async function getAccessoriesForPhone(req, res) {
  try {
    const phone = req.phone;
    const { category } = req.query;

    let matchedCategoryIds = [];
    let catRegex = null;
    let excludeRegex = null;

    if (category) {
      if (mongoose.isValidObjectId(category)) {
        matchedCategoryIds = [new mongoose.Types.ObjectId(category)];
      } else {
        if (/decorate|kit/i.test(category)) {
          catRegex = /decorate\s*me\s*kit/i;
          matchedCategoryIds = [new mongoose.Types.ObjectId("6b10f01d44e87755d2245207")];
        } else if (/tempered|glass/i.test(category)) {
          catRegex = /tempered|glass/i;
          excludeRegex = /flip/i;
        } else if (/flip|cover/i.test(category)) {
          catRegex = /flip|cover/i;
          excludeRegex = /tempered/i;
        } else if (/privacy/i.test(category)) {
          catRegex = /privacy/i;
        } else {
          const escaped = category.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          catRegex = new RegExp(escaped.replace(/[-_]+/g, "\\s*"), "i");
        }

        const matchedCats = await Category.find({
          name: catRegex,
        }).select("_id name").lean();

        if (matchedCats.length > 0) {
          const idSet = new Set([
            ...matchedCategoryIds.map((id) => id.toString()),
            ...matchedCats.map((c) => c._id.toString()),
          ]);
          matchedCategoryIds = Array.from(idSet).map((id) => new mongoose.Types.ObjectId(id));
        }
      }
    }

    const escapedPhoneName = (phone.name || "").trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const phoneMatchClause = escapedPhoneName
      ? {
          $or: [
            { phoneModelId: phone._id },
            { compatibleModels: { $regex: escapedPhoneName, $options: "i" } },
            { "specifications.compatibility": { $regex: escapedPhoneName, $options: "i" } },
            { name: { $regex: escapedPhoneName, $options: "i" } },
          ],
        }
      : { phoneModelId: phone._id };

    const categoryConditions = [];
    if (matchedCategoryIds.length > 0) {
      categoryConditions.push({ categoryId: { $in: matchedCategoryIds } });
    }
    if (catRegex) {
      categoryConditions.push({ name: catRegex });
    }

    const stickerCategories = await Category.find({ name: /\bsticker\b/i }).select("_id").lean();
    const stickerCategoryIds = stickerCategories.map((c) => c._id);

    const andClauses = [
      { isActive: true, isDeleted: { $ne: true }, approvalStatus: { $in: ["approved", null] } },
      phoneMatchClause,
    ];
    if (stickerCategoryIds.length > 0) {
      andClauses.push({ categoryId: { $nin: stickerCategoryIds } });
    }
    if (categoryConditions.length > 0) {
      andClauses.push({ $or: categoryConditions });
    }
    if (excludeRegex) {
      andClauses.push({ name: { $not: excludeRegex } });
    }

    const products = await Product.find({ $and: andClauses })
      .populate("categoryId", "name")
      .populate("vendorId", "businessName ownerName city state")
      .lean();

    const stockMap = await resolveStockForProducts(products, category || "tempered-glass");
    const brandName = phone.brandId?.name || null;

    const data = products.map((product) => {
      const stockInfo = stockMap.get(product._id?.toString()) || {
        quantity: 8,
        availableQuantity: 8,
        lowStockThreshold: 10,
        isLowStock: true,
        inStock: true,
        status: "low_stock",
      };

      const resolvedImage = resolveProductAccessoryImage(product, category || "tempered-glass");
      const rawImgs = Array.isArray(product.images)
        ? product.images.map((u) => (typeof u === "string" ? u.trim() : "")).filter(Boolean)
        : [];
      const resolvedImages = rawImgs.length > 0 ? rawImgs : [resolvedImage];

      return {
        ...product,
        images: resolvedImages,
        image: resolvedImage || resolvedImages[0],
        brandName,
        phoneModelName: phone.name,
        rating: product.rating || { average: 4.8, count: 0 },
        stock: stockInfo,
      };
    });

    return res.status(200).json({
      success: true,
      phone: {
        _id: phone._id,
        name: phone.name,
        brandName,
        brandId: phone.brandId,
      },
      category: category || "all",
      count: data.length,
      data,
    });
  } catch (error) {
    console.error("Error in getAccessoriesForPhone:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * POST /phones/products/:productId/rating
 * Submit a 1-5 star rating for a product and update its average & count in MongoDB
 */
export async function rateProduct(req, res) {
  try {
    const { productId } = req.params;
    const score = Number(req.body?.rating);

    if (!mongoose.isValidObjectId(productId)) {
      return res.status(400).json({ success: false, error: "Invalid productId" });
    }
    if (!Number.isFinite(score) || score < 1 || score > 5) {
      return res.status(400).json({ success: false, error: "Rating must be between 1 and 5" });
    }

    const product = await Product.findById(productId);
    if (!product) {
      return res.status(404).json({ success: false, error: "Product not found" });
    }

    const prevCount = product.rating?.count || 0;
    const prevAvg = product.rating?.average ?? 4.8;
    const nextCount = prevCount + 1;
    const nextAvg =
      prevCount === 0
        ? Math.round(score * 10) / 10
        : Math.round(((prevAvg * prevCount + score) / nextCount) * 10) / 10;

    product.rating = { average: nextAvg, count: nextCount };
    await product.save();

    return res.status(200).json({
      success: true,
      message: "Thank you for rating this product!",
      data: product.rating,
    });
  } catch (error) {
    console.error("Error in rateProduct:", error);
    return res.status(500).json({ success: false, error: "Failed to submit rating" });
  }
}

/**
 * GET /phones/products/:productId/reviews
 * Fetch product details, rating breakdown, and approved customer reviews
 */
export async function getProductReviews(req, res) {
  try {
    const { productId } = req.params;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));

    if (!mongoose.isValidObjectId(productId)) {
      return res.status(400).json({ success: false, error: "Invalid productId" });
    }

    const product = await Product.findById(productId)
      .populate("categoryId", "name")
      .populate({
        path: "phoneModelId",
        select: "name brandId",
        populate: { path: "brandId", select: "name" },
      })
      .lean();

    if (!product) {
      return res.status(404).json({ success: false, error: "Product not found" });
    }

    const objectId = new mongoose.Types.ObjectId(productId);
    const [productReviews, ordersWithProduct] = await Promise.all([
      ProductReview.find({ productId: objectId, isApproved: true })
        .populate("userId", "name picture")
        .sort({ createdAt: -1 })
        .lean(),
      Order.find({ "items.productId": objectId }).select("_id").lean(),
    ]);

    const orderIds = ordersWithProduct.map((o) => o._id);
    const orderRatings =
      orderIds.length > 0
        ? await OrderRating.find({ orderId: { $in: orderIds } })
            .populate("userId", "name picture")
            .sort({ createdAt: -1 })
            .lean()
        : [];

    const reviewedUserIds = new Set(
      productReviews.map((r) => String(r.userId?._id || r.userId || "")).filter(Boolean)
    );

    const legacyReviews = [];
    for (const or of orderRatings) {
      const uid = String(or.userId?._id || or.userId || "");
      if (uid && reviewedUserIds.has(uid)) continue;
      if (uid) reviewedUserIds.add(uid);
      legacyReviews.push({
        _id: or._id,
        productId: objectId,
        userId: or.userId,
        orderId: or.orderId,
        rating: or.rating,
        title: "",
        review: or.feedback || "",
        isVerifiedPurchase: true,
        isApproved: true,
        createdAt: or.createdAt,
      });
    }

    const allReviews = [...productReviews, ...legacyReviews].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    const totalReviews = allReviews.length;
    const ratingBreakdown = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    let ratingSum = 0;
    for (const rev of allReviews) {
      const star = Math.round(Number(rev.rating));
      if (star >= 1 && star <= 5) {
        ratingBreakdown[star] += 1;
        ratingSum += star;
      }
    }

    const paginatedReviews = allReviews.slice((page - 1) * limit, page * limit);
    const computedRating =
      totalReviews > 0
        ? { average: Math.round((ratingSum / totalReviews) * 10) / 10, count: totalReviews }
        : product.rating || { average: 4.8, count: 0 };

    return res.status(200).json({
      success: true,
      data: {
        product: {
          _id: product._id,
          name: product.name,
          sku: product.sku,
          price: product.price,
          image: product.image || "",
          description: product.description || "",
          finish: product.finish || null,
          theme: product.theme || null,
          rating: computedRating,
          category: product.categoryId ? { name: product.categoryId.name } : null,
          phoneModel: product.phoneModelId
            ? {
                name: product.phoneModelId.name,
                brand: product.phoneModelId.brandId?.name || "",
              }
            : null,
        },
        ratingBreakdown,
        reviews: paginatedReviews,
        pagination: {
          total: totalReviews,
          page,
          limit,
          totalPages: Math.max(1, Math.ceil(totalReviews / limit)),
        },
      },
    });
  } catch (error) {
    console.error("Error in getProductReviews:", error);
    return res.status(500).json({ success: false, error: "Failed to load product reviews" });
  }
}

/**
 * POST /phones/products/:productId/reviews
 * Create or update the signed-in user's review for a product and recalculate product rating
 */
export async function submitProductReview(req, res) {
  try {
    const { productId } = req.params;
    const userId = req.user._id;
    const score = Number(req.body?.rating);
    const title = typeof req.body?.title === "string" ? req.body.title.trim().slice(0, 120) : "";
    const review = typeof req.body?.review === "string" ? req.body.review.trim().slice(0, 2000) : "";

    if (!mongoose.isValidObjectId(productId)) {
      return res.status(400).json({ success: false, error: "Invalid productId" });
    }
    if (!Number.isFinite(score) || score < 1 || score > 5) {
      return res.status(400).json({ success: false, error: "Rating must be between 1 and 5" });
    }

    const product = await Product.findById(productId).select("_id").lean();
    if (!product) {
      return res.status(404).json({ success: false, error: "Product not found" });
    }

    const verifiedOrder = await Order.findOne({
      userId,
      "items.productId": product._id,
      $or: [{ paymentStatus: "paid" }, { orderStatus: "delivered" }],
    })
      .select("_id")
      .lean();

    const savedReview = await ProductReview.findOneAndUpdate(
      { productId: product._id, userId },
      {
        $set: {
          rating: Math.round(score),
          title,
          review,
          orderId: verifiedOrder?._id || null,
          isVerifiedPurchase: Boolean(verifiedOrder),
          isApproved: true,
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
    ).populate("userId", "name picture");

    await ProductReview.recalculateProductRating(product._id);
    const updatedProduct = await Product.findById(product._id).select("rating").lean();

    return res.status(201).json({
      success: true,
      message: "Your review has been saved!",
      data: {
        review: savedReview,
        rating: updatedProduct?.rating || { average: Math.round(score), count: 1 },
      },
    });
  } catch (error) {
    console.error("Error in submitProductReview:", error);
    return res.status(500).json({ success: false, error: "Failed to submit review" });
  }
}
