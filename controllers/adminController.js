import mongoose from "mongoose";
import bcrypt from "bcrypt";
import User from "../models/userModel.js";
import Order from "../models/orderModel.js";
import Delivery from "../models/deliveryModel.js";
import Product from "../models/productModel.js";
import Inventory from "../models/inventoryModel.js";
import PhoneBrand from "../models/phoneBrandModel.js";
import PhoneModel from "../models/phoneModelModel.js";
import Category from "../models/categoryModel.js";
import Address from "../models/addressModel.js";
import OrderRating from "../models/orderRatingModel.js";
import TechnicianRating from "../models/technicianRatingModel.js";
import TechnicianApplication from "../models/technicianApplicationModel.js";
import Payment from "../models/paymentModel.js";
import Vendor from "../models/vendorModel.js";
import ProductAuditLog from "../models/productAuditLogModel.js";

/**
 * Hide orders while paymentStatus is "pending" (and unpaid placed Razorpay attempts).
 */
async function getAdminVisibleOrderFilter() {
  return {
    paymentStatus: { $ne: "pending" },
    $nor: [{ orderStatus: { $in: ["pending", "placed"] }, paymentStatus: { $ne: "paid" } }],
  };
}

/**
 * -------------------------------------------------------------
 * ADMIN OVERVIEW DASHBOARD
 * -------------------------------------------------------------
 */

/**
 * GET /admin/overview
 * Real-time KPI metrics, 7-day booking trends, revenue breakdown, and recent orders
 */
export async function getAdminOverview(req, res) {
  try {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfYesterday = new Date(startOfToday);
    startOfYesterday.setDate(startOfYesterday.getDate() - 1);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const sevenDaysAgo = new Date(startOfToday);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);

    const visibleOrderFilter = await getAdminVisibleOrderFilter();

    const [
      todayBookings,
      yesterdayBookings,
      totalOrders,
      unassignedCount,
      mtdOrders,
      activeTechnicians,
      inventories,
      last7DaysOrders,
      recentOrders,
    ] = await Promise.all([
      Order.countDocuments({ ...visibleOrderFilter, createdAt: { $gte: startOfToday } }),
      Order.countDocuments({
        ...visibleOrderFilter,
        createdAt: { $gte: startOfYesterday, $lt: startOfToday },
      }),
      Order.countDocuments(visibleOrderFilter),
      Order.countDocuments({
        ...visibleOrderFilter,
        deliveryStatus: "pending",
        orderStatus: { $nin: ["cancelled", "delivered"] },
      }),
      Order.find({
        ...visibleOrderFilter,
        createdAt: { $gte: startOfMonth },
        orderStatus: { $ne: "cancelled" },
      })
        .select("grandTotal items")
        .lean(),
      User.countDocuments({ role: "technician" }),
      Inventory.find().select("quantity availableQuantity lowStockThreshold").lean(),
      Order.find({ ...visibleOrderFilter, createdAt: { $gte: sevenDaysAgo } })
        .select("createdAt")
        .lean(),
      Order.find(visibleOrderFilter)
        .populate("userId", "name email phone")
        .populate("assignedDeliveryPartnerId", "name email role")
        .sort({ createdAt: -1 })
        .limit(6)
        .lean(),
    ]);

    const revenueMTD = mtdOrders.reduce((sum, o) => sum + (o.grandTotal || 0), 0);
    const lowStockCount = inventories.filter(
      (i) => (i.availableQuantity ?? i.quantity ?? 0) < (i.lowStockThreshold || 10)
    ).length;

    // 7-day booking trends
    const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const trendMap = new Map();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(startOfToday);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      trendMap.set(key, { day: dayNames[d.getDay()], date: key, value: 0 });
    }
    last7DaysOrders.forEach((o) => {
      const key = new Date(o.createdAt).toISOString().slice(0, 10);
      if (trendMap.has(key)) {
        trendMap.get(key).value += 1;
      }
    });
    const bookingTrends = Array.from(trendMap.values());

    // Revenue by product type (Tempered Glass vs Flip Cover vs Other)
    let temperedRev = 0;
    let flipRev = 0;
    let otherRev = 0;
    mtdOrders.forEach((o) => {
      (o.items || []).forEach((it) => {
        const name = (it.productNameSnapshot || "").toLowerCase();
        const amt = it.totalPrice || (it.unitPrice || 0) * (it.quantity || 1);
        if (name.includes("flip") || name.includes("cover")) {
          flipRev += amt;
        } else if (name.includes("glass") || name.includes("tempered") || name.includes("protector")) {
          temperedRev += amt;
        } else {
          otherRev += amt;
        }
      });
    });

    const totalCatRev = temperedRev + flipRev + otherRev || 1;
    const revenueByProduct = [
      {
        name: "Tempered Glass",
        amount: temperedRev,
        percent: Math.round((temperedRev / totalCatRev) * 100),
        color: "bg-[#4361EE]",
      },
      {
        name: "Flip Covers",
        amount: flipRev,
        percent: Math.round((flipRev / totalCatRev) * 100),
        color: "bg-indigo-400",
      },
      {
        name: "Other Accessories",
        amount: otherRev,
        percent: Math.round((otherRev / totalCatRev) * 100),
        color: "bg-blue-300",
      },
    ];

    return res.status(200).json({
      success: true,
      data: {
        kpis: {
          todayBookings,
          yesterdayBookings,
          totalOrders,
          revenueMTD,
          activeTechnicians,
          lowStockCount,
          unassignedCount,
        },
        bookingTrends,
        revenueByProduct,
        recentOrders,
      },
    });
  } catch (error) {
    console.error("Error in getAdminOverview:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * -------------------------------------------------------------
 * USER & TECHNICIAN MANAGEMENT
 * -------------------------------------------------------------
 */

/**
 * GET /admin/users
 * List all users with filtering by role and search
 */
export async function getAllUsers(req, res) {
  try {
    const { role, search, page = 1, limit = 20 } = req.query;
    const query = {};

    if (role) {
      query.role = role;
    }

    if (search) {
      query.$or = [
        { name: { $regex: search.trim(), $options: "i" } },
        { email: { $regex: search.trim(), $options: "i" } },
      ];
    }

    const skip = (Math.max(1, parseInt(page, 10)) - 1) * parseInt(limit, 10);

    const [users, total] = await Promise.all([
      User.find(query)
        .select("-password")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit, 10))
        .lean(),
      User.countDocuments(query),
    ]);

    return res.status(200).json({
      success: true,
      total,
      page: parseInt(page, 10),
      totalPages: Math.ceil(total / parseInt(limit, 10)),
      data: users,
    });
  } catch (error) {
    console.error("Error in getAllUsers:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * GET /admin/users/:userId
 * Detailed user information including saved addresses and order history
 */
export async function getUserDetails(req, res) {
  try {
    const { userId } = req.params;

    const user = await User.findById(userId).select("-password").lean();
    if (!user) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    const [addresses, orders] = await Promise.all([
      Address.find({ userId }).sort({ isDefault: -1 }).lean(),
      Order.find({ userId }).sort({ createdAt: -1 }).limit(10).lean(),
    ]);

    return res.status(200).json({
      success: true,
      data: {
        user,
        addresses,
        orderStats: {
          totalOrders: orders.length,
          recentOrders: orders,
        },
      },
    });
  } catch (error) {
    console.error("Error in getUserDetails:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * GET /admin/technicians
 * List all technicians with active task counts and workload statistics
 */
export async function getAllTechnicians(req, res) {
  try {
    const technicians = await User.find({ role: "technician" })
      .select("-password")
      .lean();

    const technicianIds = technicians.map((t) => t._id);

    // Compute active vs completed tasks and ratings per technician
    const [orders, techRatings] = await Promise.all([
      Order.find({
        assignedDeliveryPartnerId: { $in: technicianIds },
      }).select("assignedDeliveryPartnerId orderStatus deliveryStatus"),
      TechnicianRating.find({ technicianId: { $in: technicianIds } }).lean(),
    ]);

    const ratingMap = new Map();
    for (const tr of techRatings) {
      ratingMap.set(tr.technicianId.toString(), {
        average: tr.averageRating ?? 0,
        count: tr.ratingCount ?? 0,
      });
    }

    const statsMap = new Map();
    technicianIds.forEach((id) => {
      statsMap.set(id.toString(), { activeTasks: 0, completedTasks: 0, totalAssigned: 0 });
    });

    orders.forEach((o) => {
      const idStr = o.assignedDeliveryPartnerId.toString();
      const stat = statsMap.get(idStr);
      if (stat) {
        stat.totalAssigned += 1;
        if (o.deliveryStatus === "delivered" || o.orderStatus === "delivered") {
          stat.completedTasks += 1;
        } else if (o.deliveryStatus !== "failed" && o.orderStatus !== "cancelled") {
          stat.activeTasks += 1;
        }
      }
    });

    const enrichedTechnicians = technicians.map((tech) => ({
      ...tech,
      stats: statsMap.get(tech._id.toString()) || { activeTasks: 0, completedTasks: 0, totalAssigned: 0 },
      rating: ratingMap.get(tech._id.toString()) || { average: 0, count: 0 },
    }));

    return res.status(200).json({
      success: true,
      count: enrichedTechnicians.length,
      data: enrichedTechnicians,
    });
  } catch (error) {
    console.error("Error in getAllTechnicians:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * POST /admin/technicians
 * Create a new technician account or promote an existing user by email
 */
export async function createTechnician(req, res) {
  try {
    const { name, email, phone, password } = req.body;
    if (!email || !name) {
      return res.status(400).json({ success: false, error: "Name and email are required" });
    }

    const normalizedEmail = email.trim().toLowerCase();
    let user = await User.findOne({ email: normalizedEmail });

    if (user) {
      user.role = "technician";
      if (phone) user.phone = phone.trim();
      if (name) user.name = name.trim();
      await user.save();
    } else {
      if (!password || password.length < 6) {
        return res.status(400).json({
          success: false,
          error: "Password (min 6 characters) is required for new technician accounts",
        });
      }
      const hashedPassword = await bcrypt.hash(password, 10);
      user = await User.create({
        name: name.trim(),
        email: normalizedEmail,
        phone: phone ? phone.trim() : null,
        password: hashedPassword,
        role: "technician",
        provider: "default",
      });
    }

    const safeUser = user.toObject();
    delete safeUser.password;

    return res.status(201).json({
      success: true,
      message: "Technician added successfully",
      data: {
        ...safeUser,
        stats: { activeTasks: 0, completedTasks: 0, totalAssigned: 0 },
      },
    });
  } catch (error) {
    console.error("Error in createTechnician:", error);
    return res.status(500).json({ success: false, error: error.message || "Internal server error" });
  }
}

/**
 * PATCH /admin/users/:userId/role
 * Update user role (user, technician, admin)
 */
export async function updateUserRole(req, res) {
  try {
    const { userId } = req.params;
    const { role } = req.body;
    if (!["user", "technician", "admin"].includes(role)) {
      return res.status(400).json({ success: false, error: "Invalid role specified" });
    }

    const user = await User.findByIdAndUpdate(
      userId,
      { role },
      { new: true }
    ).select("-password");

    if (!user) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    if (role === "user") {
      await TechnicianApplication.deleteMany({
        $or: [
          { createdTechnicianId: user._id },
          ...(user.email ? [{ email: user.email.toLowerCase() }] : []),
        ],
      });
    }

    return res.status(200).json({
      success: true,
      message: `User role updated to ${role}`,
      data: user,
    });
  } catch (error) {
    console.error("Error in updateUserRole:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * -------------------------------------------------------------
 * CATALOG MANAGEMENT
 * -------------------------------------------------------------
 */

/**
 * GET /admin/catalog/summary
 * High-level counts of brands, models, categories, and products
 */
export async function getCatalogSummary(req, res) {
  try {
    const [totalBrands, totalModels, totalCategories, totalProducts, activeProducts] =
      await Promise.all([
        PhoneBrand.countDocuments(),
        PhoneModel.countDocuments(),
        Category.countDocuments(),
        Product.countDocuments(),
        Product.countDocuments({ isActive: true }),
      ]);

    return res.status(200).json({
      success: true,
      data: {
        totalBrands,
        totalModels,
        totalCategories,
        totalProducts,
        activeProducts,
        inactiveProducts: totalProducts - activeProducts,
      },
    });
  } catch (error) {
    console.error("Error in getCatalogSummary:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * GET /admin/catalog/categories
 * List all categories
 */
export async function getCategories(req, res) {
  try {
    const categories = await Category.find().sort({ name: 1 }).lean();
    return res.status(200).json({ success: true, data: categories });
  } catch (error) {
    console.error("Error in getCategories:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * GET /admin/catalog/models
 * List all phone models (with image and brandId) for admin catalog
 */
export async function getAdminModels(req, res) {
  try {
    const models = await PhoneModel.find()
      .populate("brandId", "name logo")
      .sort({ name: 1 })
      .lean();
    return res.status(200).json({ success: true, count: models.length, data: models });
  } catch (error) {
    console.error("Error in getAdminModels:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * POST /admin/catalog/models
 * Add a new phone model under a brand
 */
export async function createPhoneModel(req, res) {
  try {
    const { brandId, name, image = null, status = "active" } = req.body;
    if (!brandId || !name) {
      return res.status(400).json({ success: false, error: "brandId and model name are required" });
    }

    const existing = await PhoneModel.findOne({ brandId, name: name.trim() });
    if (existing) {
      return res.status(400).json({ success: false, error: "This phone model already exists for the selected brand" });
    }

    const modelDoc = await PhoneModel.create({
      brandId,
      name: name.trim(),
      image,
      status,
    });

    return res.status(201).json({
      success: true,
      message: "Phone model added successfully",
      data: modelDoc,
    });
  } catch (error) {
    console.error("Error in createPhoneModel:", error);
    return res.status(500).json({ success: false, error: error.message || "Internal server error" });
  }
}

/**
 * GET /admin/catalog/products
 * Full product catalog list with brand, phone model, and category populated
 */
export async function getAdminProducts(req, res) {
  try {
    const { category, phoneModel, vendorId, approvalStatus, includeDeleted, isActive, search, page = 1, limit = 20 } = req.query;
    const query = {};
    if (includeDeleted !== "true") {
      query.isDeleted = { $ne: true };
    }

    if (category) query.categoryId = category;
    if (phoneModel) query.phoneModelId = phoneModel;
    if (vendorId) query.vendorId = vendorId;
    if (approvalStatus) query.approvalStatus = approvalStatus;
    if (isActive !== undefined) query.isActive = isActive === "true";
    if (search) query.name = { $regex: search.trim(), $options: "i" };

    const skip = (Math.max(1, parseInt(page, 10)) - 1) * parseInt(limit, 10);

    const [products, total, vendors] = await Promise.all([
      Product.find(query)
        .populate("categoryId", "name")
        .populate("vendorId", "businessName ownerName businessEmail")
        .populate({
          path: "phoneModelId",
          select: "name brandId image",
          populate: { path: "brandId", select: "name logo" },
        })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit, 10))
        .lean(),
      Product.countDocuments(query),
      Vendor.find({ verificationStatus: "APPROVED" })
        .select("businessName ownerName")
        .sort({ businessName: 1 })
        .lean(),
    ]);

    // Attach current Inventory levels
    const productIds = products.map((p) => p._id);
    const inventories = await Inventory.find({ productId: { $in: productIds } }).lean();
    const invMap = new Map(inventories.map((inv) => [inv.productId.toString(), inv]));

    const enriched = products.map((p) => ({
      ...p,
      stock: invMap.get(p._id.toString()) || null,
    }));

    return res.status(200).json({
      success: true,
      total,
      page: parseInt(page, 10),
      totalPages: Math.ceil(total / parseInt(limit, 10)),
      vendors,
      data: enriched,
    });
  } catch (error) {
    console.error("Error in getAdminProducts:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * POST /admin/catalog/products
 * Disabled: Admins can only view and remove vendor products, not add new products.
 */
export async function createProduct(req, res) {
  return res.status(403).json({
    success: false,
    error: "Admins cannot add products. Products are added by vendors.",
  });
}

/**
 * DELETE /admin/catalog/products/:productId
 * Remove a product and its inventory (and linked VendorProduct if any)
 */
export async function deleteProduct(req, res) {
  try {
    const { productId } = req.params;
    const permanent = req.query.permanent === "true";

    if (permanent) {
      const deleted = await Product.findByIdAndDelete(productId).lean();
      if (!deleted) {
        return res.status(404).json({ success: false, error: "Product not found" });
      }
      await Inventory.deleteOne({ productId: deleted._id });
      await ProductAuditLog.create({
        productId: deleted._id,
        actorId: req.user?._id || null,
        actorRole: "admin",
        action: "PERMANENTLY_DELETED",
        previousValues: { name: deleted.name, sku: deleted.sku },
      });
      return res.status(200).json({
        success: true,
        message: "Product and its inventory permanently deleted",
        id: productId,
      });
    }

    const updated = await Product.findByIdAndUpdate(
      productId,
      {
        $set: {
          isDeleted: true,
          isActive: false,
          deletedAt: new Date(),
          deletedBy: req.user?._id || null,
        },
      },
      { new: true }
    ).lean();

    if (!updated) {
      return res.status(404).json({ success: false, error: "Product not found" });
    }

    await ProductAuditLog.create({
      productId: updated._id,
      actorId: req.user?._id || null,
      actorRole: "admin",
      action: "SOFT_DELETED",
    });

    return res.status(200).json({
      success: true,
      message: "Product removed from catalog",
      id: productId,
    });
  } catch (error) {
    console.error("Error in deleteProduct:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * PATCH /admin/catalog/products/:productId/approve
 */
export async function approveAdminProduct(req, res) {
  try {
    const { productId } = req.params;
    const product = await Product.findByIdAndUpdate(
      productId,
      { $set: { approvalStatus: "approved", rejectionReason: "", isActive: true } },
      { new: true }
    ).lean();
    if (!product) {
      return res.status(404).json({ success: false, error: "Product not found" });
    }
    await ProductAuditLog.create({
      productId: product._id,
      actorId: req.user?._id || null,
      actorRole: "admin",
      action: "APPROVED",
    });
    return res.status(200).json({ success: true, data: product });
  } catch (error) {
    console.error("Error in approveAdminProduct:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * PATCH /admin/catalog/products/:productId/reject
 */
export async function rejectAdminProduct(req, res) {
  try {
    const { productId } = req.params;
    const reason = String(req.body?.rejectionReason || req.body?.reason || "Rejected by Admin").trim();
    const product = await Product.findByIdAndUpdate(
      productId,
      { $set: { approvalStatus: "rejected", rejectionReason: reason, isActive: false } },
      { new: true }
    ).lean();
    if (!product) {
      return res.status(404).json({ success: false, error: "Product not found" });
    }
    await ProductAuditLog.create({
      productId: product._id,
      actorId: req.user?._id || null,
      actorRole: "admin",
      action: "REJECTED",
      note: reason,
    });
    return res.status(200).json({ success: true, data: product });
  } catch (error) {
    console.error("Error in rejectAdminProduct:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * PATCH /admin/catalog/products/:productId
 * Update product details, price, or active status
 */
export async function updateProduct(req, res) {
  try {
    const { productId } = req.params;
    const { name, price, description, image, isActive, specifications, features, finish, theme, kitItems } = req.body;

    const updates = {};
    if (name !== undefined) updates.name = name.trim();
    if (price !== undefined) updates.price = Math.max(0, Number(price));
    if (description !== undefined) updates.description = description.trim();
    if (image !== undefined) updates.image = image;
    if (isActive !== undefined) updates.isActive = Boolean(isActive);
    if (specifications !== undefined) updates.specifications = specifications;
    if (features !== undefined) updates.features = Array.isArray(features) ? features.filter(Boolean) : [];
    if (finish !== undefined) updates.finish = finish || null;
    if (theme !== undefined) updates.theme = theme ? String(theme).trim() : null;
    if (kitItems !== undefined) updates.kitItems = Array.isArray(kitItems) ? kitItems.filter(Boolean) : [];

    const product = await Product.findByIdAndUpdate(productId, updates, { new: true })
      .populate("categoryId", "name")
      .populate({
        path: "phoneModelId",
        select: "name brandId",
        populate: { path: "brandId", select: "name" },
      });

    if (!product) {
      return res.status(404).json({ success: false, error: "Product not found" });
    }

    return res.status(200).json({
      success: true,
      message: "Product updated successfully",
      data: product,
    });
  } catch (error) {
    console.error("Error in updateProduct:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * -------------------------------------------------------------
 * INVENTORY MANAGEMENT
 * -------------------------------------------------------------
 */

function inferCategoryType(product) {
  const txt = `${product?.categoryId?.name || ""} ${product?.name || ""}`.toLowerCase();
  if (txt.includes("flip") || txt.includes("cover")) return "flip-cover";
  if (txt.includes("glass") || txt.includes("tempered")) return "tempered-glass";
  return "other";
}

/**
 * GET /admin/inventory
 * View full Inventory records with thresholds and status; auto-creates Inventory for products missing one
 */
export async function getInventory(req, res) {
  try {
    const { lowStockOnly, search, vendorId, page = 1, limit = 100 } = req.query;
    const skip = (Math.max(1, parseInt(page, 10)) - 1) * parseInt(limit, 10);

    // Ensure every product has an Inventory record
    const [allProducts, existingInvs, vendors] = await Promise.all([
      Product.find().select("_id vendorId").lean(),
      Inventory.find().select("productId").lean(),
      Vendor.find({ verificationStatus: "APPROVED" })
        .select("businessName ownerName")
        .sort({ businessName: 1 })
        .lean(),
    ]);
    const existingIds = new Set(existingInvs.map((inv) => inv.productId?.toString()));
    const missingProducts = allProducts.filter((p) => !existingIds.has(p._id.toString()));
    if (missingProducts.length > 0) {
      await Inventory.insertMany(
        missingProducts.map((p) => ({
          productId: p._id,
          vendorId: p.vendorId || null,
          quantity: 15,
          reservedQuantity: 0,
          availableQuantity: 15,
          lowStockThreshold: 10,
        })),
        { ordered: false }
      ).catch(() => {});
    }

    let productIdsFilter = null;
    if ((search && search.trim()) || vendorId) {
      const productQuery = {};
      if (search && search.trim()) {
        productQuery.$or = [
          { name: { $regex: search.trim(), $options: "i" } },
          { sku: { $regex: search.trim(), $options: "i" } },
        ];
      }
      if (vendorId) {
        productQuery.vendorId = vendorId;
      }
      const matchedProducts = await Product.find(productQuery).select("_id").lean();
      productIdsFilter = matchedProducts.map((p) => p._id);
    }

    const query = productIdsFilter ? { productId: { $in: productIdsFilter } } : {};
    if (lowStockOnly === "true") {
      query.$expr = { $lte: ["$availableQuantity", "$lowStockThreshold"] };
    }

    const [inventories, total, allInvs] = await Promise.all([
      Inventory.find(query)
        .populate("vendorId", "businessName ownerName")
        .populate({
          path: "productId",
          select: "name sku price isActive image categoryId phoneModelId vendorId",
          populate: [
            { path: "categoryId", select: "name" },
            { path: "vendorId", select: "businessName ownerName" },
            {
              path: "phoneModelId",
              select: "name brandId",
              populate: { path: "brandId", select: "name" },
            },
          ],
        })
        .sort({ availableQuantity: 1 })
        .skip(skip)
        .limit(parseInt(limit, 10))
        .lean(),
      Inventory.countDocuments(query),
      Inventory.find().select("quantity availableQuantity lowStockThreshold").lean(),
    ]);

    const data = inventories.map((inv) => {
      const avail = inv.availableQuantity ?? inv.quantity ?? 0;
      const thresh = inv.lowStockThreshold || 10;
      const status = avail <= 0 ? "out_of_stock" : avail < thresh ? "low_stock" : "in_stock";
      return {
        ...inv,
        vendor: inv.vendorId || inv.productId?.vendorId || null,
        status,
        isLowStock: avail <= 0 || avail < thresh,
      };
    });

    const summary = {
      totalAvailable: allInvs.reduce((sum, s) => sum + (s.availableQuantity ?? s.quantity ?? 0), 0),
      outOfStockCount: allInvs.filter((s) => (s.availableQuantity ?? s.quantity ?? 0) <= 0).length,
      lowStockCount: allInvs.filter((s) => (s.availableQuantity ?? s.quantity ?? 0) < (s.lowStockThreshold || 10)).length,
      totalSkus: allInvs.length,
    };

    return res.status(200).json({
      success: true,
      total,
      page: parseInt(page, 10),
      totalPages: Math.ceil(total / parseInt(limit, 10)),
      vendors,
      summary,
      data,
    });
  } catch (error) {
    console.error("Error in getInventory:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * PATCH /admin/inventory/:productId
 * Admins can remove/reduce stock or update lowStockThreshold (cannot add stock).
 */
export async function updateInventory(req, res) {
  try {
    const { productId } = req.params;
    const { quantity, removeStock, addStock, lowStockThreshold } = req.body;

    if (addStock !== undefined && Number(addStock) > 0) {
      return res.status(403).json({
        success: false,
        error: "Admins cannot add stock. Only vendors can add stock.",
      });
    }

    const inventory = await Inventory.findOne({ productId });
    if (!inventory) {
      return res.status(404).json({ success: false, error: "Inventory record not found" });
    }

    const minAllowed = inventory.reservedQuantity || 0;

    if (removeStock !== undefined) {
      const removed = Math.max(0, parseInt(removeStock, 10) || 0);
      inventory.quantity = Math.max(minAllowed, (inventory.quantity || 0) - removed);
    } else if (quantity !== undefined) {
      const nextQty = Math.max(minAllowed, parseInt(quantity, 10) || 0);
      if (nextQty > (inventory.quantity || 0)) {
        return res.status(403).json({
          success: false,
          error: "Admins can only remove or reduce stock.",
        });
      }
      inventory.quantity = nextQty;
    }

    if (lowStockThreshold !== undefined) {
      inventory.lowStockThreshold = Math.max(0, parseInt(lowStockThreshold, 10) || 0);
    }

    await inventory.save();

    return res.status(200).json({
      success: true,
      message: "Inventory updated successfully",
      data: inventory,
    });
  } catch (error) {
    console.error("Error in updateInventory:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * DELETE /admin/inventory/:productId
 * Remove all available stock for a product (zeros available stock while respecting reservedQuantity)
 */
export async function removeInventoryStock(req, res) {
  try {
    const { productId } = req.params;
    const inventory = await Inventory.findOne({ productId });
    if (!inventory) {
      return res.status(404).json({ success: false, error: "Inventory record not found" });
    }

    inventory.quantity = inventory.reservedQuantity || 0;
    await inventory.save();

    return res.status(200).json({
      success: true,
      message: "Available stock removed successfully",
      data: inventory,
    });
  } catch (error) {
    console.error("Error in removeInventoryStock:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * GET /admin/addresses
 * List all saved customer & business addresses across bookings
 */
export async function getAdminAddresses(req, res) {
  try {
    const addresses = await Address.find()
      .populate("userId", "name email phone role")
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    return res.status(200).json({
      success: true,
      count: addresses.length,
      data: addresses,
    });
  } catch (error) {
    console.error("Error in getAdminAddresses:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}

/**
 * -------------------------------------------------------------
 * ALL ORDERS (ADMIN VIEW)
 * -------------------------------------------------------------
 */

/**
 * GET /admin/orders
 * Admin views all orders across the system with user, technician, and delivery details
 */
export async function getAdminOrders(req, res) {
  try {
    const { status, deliveryStatus, customerType, search, page = 1, limit = 30 } = req.query;
    const visibleOrderFilter = await getAdminVisibleOrderFilter();
    const query = { ...visibleOrderFilter };

    if (status) query.orderStatus = status;
    if (deliveryStatus) query.deliveryStatus = deliveryStatus;
    if (customerType) query.customerType = customerType;
    if (search && search.trim()) {
      const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rx = { $regex: escaped, $options: "i" };
      const matchedUsers = await User.find({
        $or: [{ name: rx }, { email: rx }, { phone: rx }],
      })
        .select("_id")
        .lean();
      const matchedUserIds = matchedUsers.map((u) => u._id);

      query.$or = [
        { orderNumber: rx },
        { "shippingAddress.name": rx },
        { "shippingAddress.phone": rx },
        { "shippingAddress.city": rx },
        { "shippingAddress.state": rx },
        { "shippingAddress.pincode": rx },
        { "shippingAddress.addressLine1": rx },
        { "shippingAddress.addressLine2": rx },
        { "billingAddress.city": rx },
        { "billingAddress.state": rx },
        ...(matchedUserIds.length > 0 ? [{ userId: { $in: matchedUserIds } }] : []),
      ];
    }

    const skip = (Math.max(1, parseInt(page, 10)) - 1) * parseInt(limit, 10);

    const [orders, total] = await Promise.all([
      Order.find(query)
        .populate("userId", "name email phone")
        .populate("assignedDeliveryPartnerId", "name email role")
        .populate({
          path: "items.productId",
          select: "name sku categoryId",
          populate: { path: "categoryId", select: "name" },
        })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit, 10))
        .lean(),
      Order.countDocuments(query),
    ]);

    // Attach delivery timing records
    const orderIds = orders.map((o) => o._id);
    const deliveries = await Delivery.find({ orderId: { $in: orderIds } }).lean();
    const deliveryMap = new Map(deliveries.map((d) => [d.orderId.toString(), d]));

    const enriched = orders.map((o) => ({
      ...o,
      deliveryRecord: deliveryMap.get(o._id.toString()) || null,
    }));

    return res.status(200).json({
      success: true,
      total,
      page: parseInt(page, 10),
      totalPages: Math.ceil(total / parseInt(limit, 10)),
      data: enriched,
    });
  } catch (error) {
    console.error("Error in getAdminOrders:", error);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
}
