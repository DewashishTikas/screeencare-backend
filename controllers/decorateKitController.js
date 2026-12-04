import Product from "../models/productModel.js";
import Category from "../models/categoryModel.js";
import Inventory from "../models/inventoryModel.js";

/**
 * GET /decorate-kits
 * List active Phone Decoration Kits stored in Product model with optional phoneModelId, finish, or search filter
 */
export async function listDecorateKits(req, res) {
  try {
    const { phoneModelId, finish, search } = req.query;

    const decorateCats = await Category.find({ name: /decorate|kit/i }).select("_id").lean();
    const catIds = decorateCats.map((c) => c._id);

    const query = {
      isActive: true,
      $or: [
        ...(catIds.length > 0 ? [{ categoryId: { $in: catIds } }] : []),
        { name: /decorate|kit/i },
      ],
    };

    if (phoneModelId) query.phoneModelId = phoneModelId;
    if (finish && finish !== "all") {
      query.$and = [
        ...(query.$and || []),
        {
          $or: [
            { finish },
            { "specifications.finish": { $regex: finish, $options: "i" } },
          ],
        },
      ];
    }
    if (search && search.trim()) {
      const q = search.trim();
      query.$and = [
        ...(query.$and || []),
        {
          $or: [
            { name: { $regex: q, $options: "i" } },
            { theme: { $regex: q, $options: "i" } },
            { sku: { $regex: q, $options: "i" } },
          ],
        },
      ];
    }

    const products = await Product.find(query)
      .populate({
        path: "phoneModelId",
        select: "name brandId",
        populate: { path: "brandId", select: "name" },
      })
      .populate("categoryId", "name")
      .sort({ createdAt: -1 })
      .lean();

    const productIds = products.map((p) => p._id);
    const inventories = await Inventory.find({ productId: { $in: productIds } }).lean();
    const invMap = new Map(inventories.map((inv) => [inv.productId.toString(), inv]));

    const enriched = products.map((prod) => {
      const inv = invMap.get(prod._id.toString()) || null;
      const availableQuantity = inv?.availableQuantity ?? 12;
      return {
        ...prod,
        productId: prod._id,
        rating: prod.rating || { average: 4.8, count: 0 },
        finish: prod.finish || prod.specifications?.finish || "matte",
        theme: prod.theme || prod.specifications?.theme || "Signature Wrap",
        kitItems:
          Array.isArray(prod.kitItems) && prod.kitItems.length > 0
            ? prod.kitItems
            : [
                "3M Precision Back Skin Wrap",
                "Metal Camera Lens Ring Guard",
                "Designer Frame Trim",
                "Microfiber & Alignment Kit",
              ],
        stock: {
          quantity: availableQuantity,
          availableQuantity,
          inStock: availableQuantity > 0,
          isLowStock: availableQuantity > 0 && availableQuantity < (inv?.lowStockThreshold || 10),
        },
      };
    });

    return res.status(200).json({
      success: true,
      count: enriched.length,
      data: enriched,
    });
  } catch (error) {
    console.error("Error in listDecorateKits:", error);
    return res.status(500).json({ success: false, error: "Failed to load phone decoration kits" });
  }
}

/**
 * POST /decorate-kits
 * Admin endpoint to create a new Phone Decoration Kit in Product + Inventory
 */
export async function createDecorateKit(req, res) {
  try {
    const {
      phoneModelId,
      name,
      sku,
      description = "",
      price,
      finish = "matte",
      theme = "Signature Wrap",
      kitItems = [
        "3M Precision Back Skin Wrap",
        "Metal Camera Lens Ring Guard",
        "Designer Frame Trim",
        "Microfiber & Alignment Kit",
      ],
      image = "/carousal3.webp",
      features = [],
      initialQuantity = 20,
    } = req.body || {};

    if (!phoneModelId || !name || !sku || price === undefined) {
      return res.status(400).json({
        success: false,
        error: "phoneModelId, name, sku, and price are required",
      });
    }

    let decorateCat = await Category.findOne({ name: /decorate\s*me\s*kit/i });
    if (!decorateCat) {
      decorateCat = await Category.create({
        name: "Decorate Me Kit",
        description: "Custom back skins, camera lens rings, and designer wrap kits",
        status: "active",
      });
    }

    const cleanSku = sku.trim().toUpperCase();
    const product = await Product.create({
      categoryId: decorateCat._id,
      phoneModelId,
      name: name.trim(),
      sku: cleanSku,
      description: description.trim(),
      price: Number(price),
      image,
      finish,
      theme,
      kitItems: Array.isArray(kitItems) ? kitItems : [],
      specifications: { finish, theme },
      features: Array.isArray(features) ? features : [],
      isActive: true,
    });

    const qty = Math.max(0, parseInt(initialQuantity, 10) || 20);
    await Inventory.create({
      productId: product._id,
      quantity: qty,
      reservedQuantity: 0,
      availableQuantity: qty,
      lowStockThreshold: 10,
    });

    return res.status(201).json({
      success: true,
      message: "Phone Decoration Kit created successfully",
      data: product,
    });
  } catch (error) {
    console.error("Error in createDecorateKit:", error);
    return res.status(500).json({ success: false, error: error.message || "Internal server error" });
  }
}
