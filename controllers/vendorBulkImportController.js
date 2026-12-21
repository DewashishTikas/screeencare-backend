import multer from "multer";
import * as XLSX from "xlsx";
import {
  Vendor,
  VendorSubscription,
  SubscriptionPlan,
  PhoneBrand,
  PhoneModel,
  Category,
  Product,
  Inventory,
  BulkImportJob,
  ProductAuditLog,
} from "../models/index.js";
import {
  normalizeVerificationStatus,
  getEntitlementsForPlan,
} from "../utils/vendorEntitlements.js";
import {
  uploadImageToCloudinary,
  deleteFromCloudinary,
  isCloudinaryConfigured,
} from "../utils/cloudinaryUpload.js";

const ALLOWED_IMAGE_MIME = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
const ALLOWED_IMAGE_EXT = /\.(jpe?g|png|webp)$/i;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGES_PER_IMPORT = 300;

export const bulkUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: MAX_IMAGES_PER_IMPORT + 1,
  },
}).fields([
  { name: "spreadsheet", maxCount: 1 },
  { name: "images", maxCount: MAX_IMAGES_PER_IMPORT },
]);

export function parseSpecificationsValue(raw) {
  if (!raw) return {};
  if (typeof raw === "object" && !Array.isArray(raw)) return raw;
  const text = String(raw).trim();
  if (!text) return {};
  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // fall through to key:value parsing
    }
  }
  const obj = {};
  text
    .split(/[\n;]+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .forEach((line) => {
      const idx = line.indexOf(":");
      if (idx > 0) {
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim();
        if (k && v) obj[k] = v;
      }
    });
  return obj;
}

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
  return {
    vendor,
    plan,
    limits: {
      products: plan?.limits?.products || entitlements.limits.products,
      imagesPerProduct: plan?.limits?.imagesPerProduct || entitlements.limits.imagesPerProduct,
    },
  };
}

function parseSingleSheetRows(buffer, importType = "products") {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const preferredName =
    importType === "brands" ? "brands" : importType === "models" ? "phonemodels" : "products";
  const matchedSheetName =
    workbook.SheetNames.find((n) => n.trim().toLowerCase() === preferredName) ||
    workbook.SheetNames[0];
  const targetSheet = workbook.Sheets[matchedSheetName];
  return XLSX.utils.sheet_to_json(targetSheet, { defval: "" });
}

/**
 * GET /api/vendor/bulk-import/template?type=brands|models|products&format=xlsx|csv&sample=true|false
 */
export async function downloadBulkImportTemplate(req, res) {
  try {
    const type = ["brands", "models", "products"].includes(String(req.query.type || "").toLowerCase())
      ? String(req.query.type).toLowerCase()
      : "products";
    const format = String(req.query.format || "xlsx").toLowerCase() === "csv" ? "csv" : "xlsx";
    const includeSample = req.query.sample === "true";

    let rows = [];
    let sheetName = "Products";

    if (type === "brands") {
      sheetName = "Brands";
      rows = includeSample
        ? [{ brandName: "Apple" }, { brandName: "Samsung" }, { brandName: "OnePlus" }]
        : [{ brandName: "" }];
    } else if (type === "models") {
      sheetName = "PhoneModels";
      rows = includeSample
        ? [
            { phoneBrand: "Apple", modelName: "iPhone 15 Pro Max" },
            { phoneBrand: "Samsung", modelName: "Galaxy S24 Ultra" },
          ]
        : [{ phoneBrand: "", modelName: "" }];
    } else {
      sheetName = "Products";
      rows = includeSample
        ? [
            {
              name: "9D Tempered Glass",
              sku: "TG001",
              price: 299,
              category: "Tempered Glass",
              stock: 50,
              lowStockThreshold: 10,
              compatibleModels: "Apple iPhone 15 Pro Max, Apple iPhone 15",
              description: "Edge-to-edge 9H tempered glass protector",
              features: "9H Hardness, Oleophobic Coating, Bubble-Free",
              specifications: '{"Hardness":"9H","Thickness":"0.33mm"}',
            },
          ]
        : [
            {
              name: "",
              sku: "",
              price: "",
              category: "",
              stock: "",
              lowStockThreshold: "",
              compatibleModels: "",
              description: "",
              features: "",
              specifications: "",
            },
          ];
    }

    if (format === "csv") {
      const sheet = XLSX.utils.json_to_sheet(rows);
      const csv = XLSX.utils.sheet_to_csv(sheet);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="apexguard-${type}-${includeSample ? "sample" : "template"}.csv"`
      );
      return res.status(200).send(csv);
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), sheetName);
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="apexguard-${type}-${includeSample ? "sample" : "template"}.xlsx"`
    );
    return res.status(200).send(buffer);
  } catch (error) {
    console.error("downloadBulkImportTemplate error:", error);
    return res.status(500).json({ success: false, error: "Failed to generate template" });
  }
}

/**
 * POST /api/vendor/bulk-import/start
 * Accepts edited rows JSON (from table) or spreadsheet file, plus per-row uploaded images.
 */
export async function startVendorBulkImport(req, res) {
  try {
    const ctx = await resolveActiveVendorContext(req.user._id);
    if (ctx.error) {
      return res.status(ctx.errorStatus).json({ success: false, error: ctx.error });
    }

    const importType = ["brands", "models", "products"].includes(String(req.body?.importType || "").toLowerCase())
      ? String(req.body.importType).toLowerCase()
      : "products";

    let rows = [];
    if (req.body?.rows) {
      try {
        const parsed = JSON.parse(req.body.rows);
        if (Array.isArray(parsed)) rows = parsed;
      } catch {
        return res.status(400).json({ success: false, error: "Invalid rows payload." });
      }
    } else {
      const spreadsheetFile = req.files?.spreadsheet?.[0];
      if (!spreadsheetFile) {
        return res.status(400).json({ success: false, error: "Spreadsheet file (.xlsx or .csv) or edited rows are required." });
      }
      if (!/\.(xlsx|csv)$/i.test(spreadsheetFile.originalname || "")) {
        return res.status(400).json({ success: false, error: "Only .xlsx and .csv spreadsheets are supported." });
      }
      rows = parseSingleSheetRows(spreadsheetFile.buffer, importType);
    }

    if (rows.length === 0) {
      return res.status(400).json({ success: false, error: "No data rows to import." });
    }

    const errors = [];
    const imageFiles = req.files?.images || [];
    let imageFileKeys = [];
    let rowImageKeys = {};
    try {
      imageFileKeys = req.body?.imageFileKeys ? JSON.parse(req.body.imageFileKeys) : [];
    } catch {
      imageFileKeys = [];
    }
    try {
      rowImageKeys = req.body?.rowImageKeys ? JSON.parse(req.body.rowImageKeys) : {};
    } catch {
      rowImageKeys = {};
    }

    const fileByKey = new Map();
    imageFiles.forEach((file, idx) => {
      const key = String(imageFileKeys[idx] || `${idx}`);
      if (!ALLOWED_IMAGE_MIME.has(file.mimetype) || !ALLOWED_IMAGE_EXT.test(file.originalname)) {
        errors.push({
          sheet: "Images",
          row: idx + 1,
          field: file.originalname,
          message: `Unsupported image format (${file.mimetype})`,
        });
        return;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        errors.push({
          sheet: "Images",
          row: idx + 1,
          field: file.originalname,
          message: "Image exceeds 5 MB limit",
        });
        return;
      }
      fileByKey.set(key, file);
    });

    let resolvedContext = {};

    if (importType === "brands") {
      const seenNames = new Set();
      rows.forEach((r, i) => {
        const rowNum = i + 2;
        const name = String(r.brandName || r.name || "").trim();
        if (!name) {
          errors.push({ sheet: "Brands", row: rowNum, field: "brandName", message: "brandName is required" });
        } else {
          const lower = name.toLowerCase();
          if (seenNames.has(lower)) {
            errors.push({ sheet: "Brands", row: rowNum, field: "brandName", message: `Duplicate brandName "${name}"` });
          }
          seenNames.add(lower);
        }
      });
    } else if (importType === "models") {
      const allBrands = await PhoneBrand.find({}).select("_id name").lean();
      const brandByName = new Map(allBrands.map((b) => [b.name.trim().toLowerCase(), b]));
      const seenModels = new Set();

      rows.forEach((r, i) => {
        const rowNum = i + 2;
        const brandName = String(r.phoneBrand || r.brandName || "").trim();
        const modelName = String(r.modelName || r.name || "").trim();

        if (!brandName) {
          errors.push({ sheet: "PhoneModels", row: rowNum, field: "phoneBrand", message: "phoneBrand is required" });
        } else if (!brandByName.has(brandName.toLowerCase())) {
          errors.push({
            sheet: "PhoneModels",
            row: rowNum,
            field: "phoneBrand",
            message: `Phone brand "${brandName}" not found. Please add the brand first.`,
          });
        }

        if (!modelName) {
          errors.push({ sheet: "PhoneModels", row: rowNum, field: "modelName", message: "modelName is required" });
        } else if (brandName) {
          const comboKey = `${brandName.toLowerCase()}::${modelName.toLowerCase()}`;
          if (seenModels.has(comboKey)) {
            errors.push({ sheet: "PhoneModels", row: rowNum, field: "modelName", message: `Duplicate model "${modelName}" under "${brandName}"` });
          }
          seenModels.add(comboKey);
        }
      });

      resolvedContext = { brandByName };
    } else {
      const currentProductCount = await Product.countDocuments({
        vendorId: ctx.vendor._id,
        isDeleted: { $ne: true },
        approvalStatus: { $in: ["pending_approval", "approved", null] },
      });

      if (currentProductCount + rows.length > ctx.limits.products) {
        errors.push({
          sheet: "Products",
          row: 1,
          field: "limit",
          message: `Subscription limit exceeded (${currentProductCount} existing + ${rows.length} new > ${ctx.limits.products} allowed).`,
        });
      }

      const [allModels, allCategories] = await Promise.all([
        PhoneModel.find({}).populate("brandId", "name").lean(),
        Category.find({}).lean(),
      ]);

      const modelLookup = new Map();
      for (const m of allModels) {
        const mName = String(m.name || "").trim().toLowerCase();
        const bName = String(m.brandId?.name || "").trim().toLowerCase();
        if (mName) modelLookup.set(mName, m);
        if (bName && mName) modelLookup.set(`${bName} ${mName}`, m);
      }

      const categoryLookup = new Map(allCategories.map((c) => [c.name.trim().toLowerCase(), c]));
      const seenSkus = new Set();

      rows.forEach((r, i) => {
        const rowNum = i + 2;
        const name = String(r.name || r.productName || "").trim();
        const sku = String(r.sku || r.productSKU || "").trim().toUpperCase();
        const price = Number(r.price);
        const category = String(r.category || "").trim();
        const compatRaw = String(r.compatibleModels || "").trim();

        if (!name) errors.push({ sheet: "Products", row: rowNum, field: "name", message: "name is required" });
        if (!sku) errors.push({ sheet: "Products", row: rowNum, field: "sku", message: "sku is required" });
        if (!Number.isFinite(price) || price <= 0) {
          errors.push({ sheet: "Products", row: rowNum, field: "price", message: "price must be > 0" });
        }
        if (!category) {
          errors.push({ sheet: "Products", row: rowNum, field: "category", message: "category is required" });
        } else if (!categoryLookup.has(category.toLowerCase())) {
          errors.push({ sheet: "Products", row: rowNum, field: "category", message: `Category "${category}" not found in database` });
        }

        if (sku) {
          if (seenSkus.has(sku)) {
            errors.push({ sheet: "Products", row: rowNum, field: "sku", message: `Duplicate SKU "${sku}"` });
          }
          seenSkus.add(sku);
        }

        const compatList = compatRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);

        if (compatList.length === 0) {
          errors.push({
            sheet: "Products",
            row: rowNum,
            field: "compatibleModels",
            message: "At least one compatible phone model is required",
          });
        } else {
          for (const cm of compatList) {
            if (!modelLookup.has(cm.toLowerCase())) {
              errors.push({
                sheet: "Products",
                row: rowNum,
                field: "compatibleModels",
                message: `Compatible phone model "${cm}" is not present. Please add this phone model first before importing.`,
              });
            }
          }
        }

        const keysForRow = Array.isArray(rowImageKeys[String(i)]) ? rowImageKeys[String(i)] : [];
        if (keysForRow.length > ctx.limits.imagesPerProduct) {
          errors.push({
            sheet: "Products",
            row: rowNum,
            field: "images",
            message: `Too many images (${keysForRow.length}). Your ${ctx.plan?.displayName || ctx.plan?.name || "current"} plan allows up to ${ctx.limits.imagesPerProduct} image(s) per product.`,
          });
        }
      });

      resolvedContext = { modelLookup, categoryLookup };
    }

    if (errors.length > 0) {
      return res.status(400).json({
        success: false,
        error: `Validation failed with ${errors.length} error(s).`,
        errors,
      });
    }

    const job = await BulkImportJob.create({
      vendorId: ctx.vendor._id,
      userId: req.user._id,
      status: importType === "brands" ? "PROCESSING_RECORDS" : "UPLOADING_IMAGES",
      progress: {
        totalSteps: rows.length,
        completedSteps: 0,
        percentage: 0,
        currentStage: `Starting ${importType} import`,
      },
      summary: {
        totalBrands: importType === "brands" ? rows.length : 0,
        totalModels: importType === "models" ? rows.length : 0,
        totalProducts: importType === "products" ? rows.length : 0,
      },
    });

    setImmediate(() => {
      processTypedBulkImportJob({
        jobId: job._id,
        importType,
        rows,
        fileByKey,
        rowImageKeys,
        vendor: ctx.vendor,
        userId: req.user._id,
        resolvedContext,
      }).catch((err) => console.error("Background bulk import error:", err));
    });

    return res.status(202).json({
      success: true,
      jobId: job._id,
      message: `${importType} bulk import started.`,
    });
  } catch (error) {
    console.error("startVendorBulkImport error:", error);
    return res.status(500).json({ success: false, error: error.message || "Bulk import failed to start" });
  }
}

async function processTypedBulkImportJob({
  jobId,
  importType,
  rows,
  fileByKey,
  rowImageKeys,
  vendor,
  userId,
  resolvedContext,
}) {
  const uploadedPublicIds = [];
  let completedSteps = 0;

  const job = await BulkImportJob.findById(jobId);
  if (!job) return;
  const totalSteps = Math.max(1, rows.length);

  const tickProgress = async (stage) => {
    completedSteps += 1;
    const percentage = Math.min(99, Math.round((completedSteps / totalSteps) * 100));
    await BulkImportJob.findByIdAndUpdate(jobId, {
      $set: {
        "progress.completedSteps": completedSteps,
        "progress.percentage": percentage,
        "progress.currentStage": stage,
      },
    });
  };

  const uploadRowFiles = async (rowIndex, folder) => {
    const keys = Array.isArray(rowImageKeys[String(rowIndex)]) ? rowImageKeys[String(rowIndex)] : [];
    const results = [];
    if (!isCloudinaryConfigured()) return results;
    for (const k of keys) {
      const file = fileByKey.get(String(k));
      if (!file) continue;
      const dataUri = `data:${file.mimetype};base64,${file.buffer.toString("base64")}`;
      const uploaded = await uploadImageToCloudinary(dataUri, { folder });
      if (uploaded?.publicId) uploadedPublicIds.push(uploaded.publicId);
      if (uploaded?.url) {
        results.push(uploaded);
        job.summary.imagesUploaded += 1;
      }
    }
    return results;
  };

  try {
    if (importType === "brands") {
      for (const r of rows) {
        const name = String(r.brandName || r.name || "").trim();
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const existing = await PhoneBrand.findOne({ name: { $regex: `^${escaped}$`, $options: "i" } });
        if (existing) {
          job.summary.brandsReused += 1;
        } else {
          await PhoneBrand.create({ name, status: "active" });
          job.summary.brandsCreated += 1;
        }
        await tickProgress(`Processed brand ${name}`);
      }
    } else if (importType === "models") {
      const { brandByName } = resolvedContext;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const brandName = String(r.phoneBrand || r.brandName || "").trim();
        const modelName = String(r.modelName || r.name || "").trim();
        const brandDoc = brandByName.get(brandName.toLowerCase());
        if (!brandDoc) continue;

        const escapedModel = modelName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const existing = await PhoneModel.findOne({
          brandId: brandDoc._id,
          name: { $regex: `^${escapedModel}$`, $options: "i" },
        });

        if (existing) {
          job.summary.modelsReused += 1;
        } else {
          const uploadedImgs = await uploadRowFiles(i, "apexguard/phones");
          const uploadedImg = uploadedImgs[0] || { url: null, publicId: null };
          await PhoneModel.create({
            brandId: brandDoc._id,
            vendorId: vendor._id,
            name: modelName,
            image: uploadedImg.url || null,
            imagePublicId: uploadedImg.publicId || null,
            status: "active",
          });
          job.summary.modelsCreated += 1;
        }
        await tickProgress(`Processed phone model ${modelName}`);
      }
    } else {
      const { modelLookup, categoryLookup } = resolvedContext;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const name = String(r.name || r.productName || "").trim();
        const sku = String(r.sku || r.productSKU || "").trim().toUpperCase();
        const price = Math.max(1, Number(r.price) || 1);
        const category = String(r.category || "").trim();
        const stock = Math.max(0, Number(r.stock ?? r.stockQuantity) || 0);
        const lowStockThreshold = Math.max(0, Number(r.lowStockThreshold) || 10);
        const compatList = String(r.compatibleModels || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const description = String(r.description || "").trim();
        const features = String(r.features || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const specifications = parseSpecificationsValue(r.specifications);

        const existingProd = await Product.findOne({ vendorId: vendor._id, sku, isDeleted: { $ne: true } }).lean();
        if (existingProd) {
          job.summary.productsSkipped += 1;
          await tickProgress(`Skipped existing SKU ${sku}`);
          continue;
        }

        const primaryModel = modelLookup.get(compatList[0].toLowerCase());
        const catDoc = categoryLookup.get(category.toLowerCase());
        if (!primaryModel || !catDoc) {
          job.summary.productsSkipped += 1;
          await tickProgress(`Skipped SKU ${sku}`);
          continue;
        }

        const uploadedList = await uploadRowFiles(i, "apexguard/products");
        const imgs = uploadedList.map((u) => u.url).filter(Boolean);
        const pubIds = uploadedList.map((u) => u.publicId).filter(Boolean);

        const storefrontProduct = await Product.create({
          categoryId: catDoc._id,
          phoneBrandId: primaryModel.brandId?._id || primaryModel.brandId || null,
          phoneModelId: primaryModel._id,
          compatibleModels: compatList,
          vendorId: vendor._id,
          name,
          sku,
          description,
          price,
          image: imgs[0] || "",
          images: imgs,
          imagePublicId: pubIds[0] || null,
          imagePublicIds: pubIds,
          features,
          specifications,
          approvalStatus: "approved",
          isActive: true,
          isDeleted: false,
        });

        await Inventory.create({
          productId: storefrontProduct._id,
          vendorId: vendor._id,
          quantity: stock,
          reservedQuantity: 0,
          availableQuantity: stock,
          lowStockThreshold,
        });

        await ProductAuditLog.create({
          productId: storefrontProduct._id,
          actorId: userId,
          actorRole: "vendor",
          action: "CREATED",
          newValues: { sku, name, price, source: "bulk_import" },
        });

        job.summary.productsCreated += 1;
        await tickProgress(`Imported product ${sku}`);
      }
    }

    job.status = "COMPLETED";
    job.progress = {
      totalSteps,
      completedSteps: totalSteps,
      percentage: 100,
      currentStage: "Completed",
    };
    job.uploadedPublicIds = uploadedPublicIds;
    await job.save();
  } catch (err) {
    console.error("processTypedBulkImportJob fatal error:", err);
    for (const pid of uploadedPublicIds) {
      await deleteFromCloudinary(pid).catch(() => {});
    }
    await BulkImportJob.findByIdAndUpdate(jobId, {
      $set: {
        status: "FAILED",
        errorMessage: err.message || "Bulk import failed",
        "progress.currentStage": "Failed",
      },
    });
  }
}

/**
 * GET /api/vendor/bulk-import/:jobId
 */
export async function getVendorBulkImportStatus(req, res) {
  try {
    const ctx = await resolveActiveVendorContext(req.user._id);
    if (ctx.error) {
      return res.status(ctx.errorStatus).json({ success: false, error: ctx.error });
    }

    const job = await BulkImportJob.findOne({
      _id: req.params.jobId,
      vendorId: ctx.vendor._id,
    }).lean();

    if (!job) {
      return res.status(404).json({ success: false, error: "Import job not found." });
    }

    return res.status(200).json({ success: true, job });
  } catch (error) {
    console.error("getVendorBulkImportStatus error:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch import status" });
  }
}
