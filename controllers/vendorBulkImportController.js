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
  VendorProduct,
  BulkImportJob,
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

export function sanitizeRelativePath(rawPath) {
  if (!rawPath || typeof rawPath !== "string") return null;
  let cleaned = rawPath.replace(/\\/g, "/").trim();
  if (cleaned.includes("\0") || cleaned.includes("..") || /^[a-zA-Z]:/.test(cleaned)) {
    return null;
  }
  cleaned = cleaned.replace(/\/+/g, "/").replace(/^(\.\/)+/, "").replace(/^\/+/, "");
  if (!cleaned) return null;
  return cleaned;
}

export function isDirectImageUrlOrDataUri(val) {
  const s = String(val || "").trim();
  return /^https?:\/\/.+/i.test(s) || /^data:image\/.+;base64,.+/i.test(s);
}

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

function parseSingleSheetRows(buffer) {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
  return XLSX.utils.sheet_to_json(firstSheet, { defval: "" });
}

function buildImageLookupMap(imageFiles = [], rawRelPaths = [], errors = []) {
  const imageMap = new Map();
  imageFiles.forEach((file, idx) => {
    const candidatePath = rawRelPaths[idx] || file.originalname;
    const sanitized = sanitizeRelativePath(candidatePath);
    if (!sanitized) {
      errors.push({
        sheet: "Images",
        row: idx + 1,
        field: "relativePath",
        message: `Invalid or unsafe path "${candidatePath}"`,
      });
      return;
    }
    if (!ALLOWED_IMAGE_MIME.has(file.mimetype) || !ALLOWED_IMAGE_EXT.test(file.originalname)) {
      errors.push({
        sheet: "Images",
        row: idx + 1,
        field: sanitized,
        message: `Unsupported image format (${file.mimetype})`,
      });
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      errors.push({
        sheet: "Images",
        row: idx + 1,
        field: sanitized,
        message: "Image exceeds 5 MB limit",
      });
      return;
    }

    const normalizedKey = sanitized.toLowerCase();
    imageMap.set(normalizedKey, { file, sanitizedPath: sanitized });

    const parts = sanitized.split("/");
    if (parts.length >= 2) {
      const stripped = parts.slice(1).join("/").toLowerCase();
      if (!imageMap.has(stripped)) {
        imageMap.set(stripped, { file, sanitizedPath: sanitized });
      }
    }
    const baseName = parts[parts.length - 1].toLowerCase();
    if (baseName && !imageMap.has(baseName)) {
      imageMap.set(baseName, { file, sanitizedPath: sanitized });
    }
  });
  return imageMap;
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
            { phoneBrand: "Apple", modelName: "iPhone 15 Pro Max", phoneImage: "phones/iphone-15-pro-max.jpg" },
            { phoneBrand: "Samsung", modelName: "Galaxy S24 Ultra", phoneImage: "phones/s24-ultra.jpg" },
          ]
        : [{ phoneBrand: "", modelName: "", phoneImage: "" }];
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
              compatibleModels: "iPhone 15 Pro Max, iPhone 15",
              productImage: "products/tg001.jpg",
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
              productImage: "",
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
 * Supports separate importType: "brands" | "models" | "products"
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

    const spreadsheetFile = req.files?.spreadsheet?.[0];
    if (!spreadsheetFile) {
      return res.status(400).json({ success: false, error: "Spreadsheet file (.xlsx or .csv) is required." });
    }
    if (!/\.(xlsx|csv)$/i.test(spreadsheetFile.originalname || "")) {
      return res.status(400).json({ success: false, error: "Only .xlsx and .csv spreadsheets are supported." });
    }

    const rows = parseSingleSheetRows(spreadsheetFile.buffer);
    if (rows.length === 0) {
      return res.status(400).json({ success: false, error: "Spreadsheet has no data rows." });
    }

    const imageFiles = req.files?.images || [];
    let rawRelPaths = [];
    try {
      rawRelPaths = req.body?.imageRelativePaths ? JSON.parse(req.body.imageRelativePaths) : [];
    } catch {
      rawRelPaths = [];
    }

    const errors = [];
    const imageMap = importType === "brands" ? new Map() : buildImageLookupMap(imageFiles, rawRelPaths, errors);

    const checkImageRef = (sheet, rowNum, field, refValue, allowMultiple = false) => {
      if (!refValue || !String(refValue).trim()) return null;
      const refs = allowMultiple
        ? String(refValue).split(",").map((s) => s.trim()).filter(Boolean)
        : [String(refValue).trim()];
      for (const trimmed of refs) {
        if (isDirectImageUrlOrDataUri(trimmed)) continue;
        const sanitized = sanitizeRelativePath(trimmed);
        if (!sanitized) {
          errors.push({ sheet, row: rowNum, field, message: `Invalid image path "${trimmed}"` });
          continue;
        }
        const key = sanitized.toLowerCase();
        if (!imageMap.has(key)) {
          errors.push({ sheet, row: rowNum, field, message: `Missing image "${sanitized}" in selected folder` });
        }
      }
      return true;
    };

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
        const phoneImage = String(r.phoneImage || "").trim();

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

        checkImageRef("PhoneModels", rowNum, "phoneImage", phoneImage);
      });

      resolvedContext = { brandByName };
    } else {
      // importType === "products"
      const currentProductCount = await VendorProduct.countDocuments({
        vendorId: ctx.vendor._id,
        approvalStatus: { $in: ["pending", "approved"] },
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
                message: `Phone model "${cm}" not found. Please create this phone model first.`,
              });
            }
          }
        }

        checkImageRef("Products", rowNum, "productImage", r.productImage, true);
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
        imageMap,
        vendor: ctx.vendor,
        userId: req.user._id,
        priorityApproval: Boolean(ctx.plan?.features?.priorityApproval),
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
  imageMap,
  vendor,
  userId,
  priorityApproval,
  resolvedContext,
}) {
  const uploadedCache = new Map();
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

  const uploadRefIfPresent = async (refValue, folder) => {
    const raw = String(refValue || "").trim();
    if (!raw) return { url: null, publicId: null };

    if (isDirectImageUrlOrDataUri(raw)) {
      if (uploadedCache.has(raw)) return uploadedCache.get(raw);
      if (!isCloudinaryConfigured()) {
        const res = { url: raw, publicId: null };
        uploadedCache.set(raw, res);
        return res;
      }
      const uploaded = await uploadImageToCloudinary(raw, { folder });
      uploadedPublicIds.push(uploaded.publicId);
      uploadedCache.set(raw, uploaded);
      job.summary.imagesUploaded += 1;
      return uploaded;
    }

    const sanitized = sanitizeRelativePath(raw);
    if (!sanitized) return { url: null, publicId: null };
    const key = sanitized.toLowerCase();
    if (uploadedCache.has(key)) return uploadedCache.get(key);

    const entry = imageMap.get(key);
    if (!entry || !isCloudinaryConfigured()) return { url: null, publicId: null };

    const dataUri = `data:${entry.file.mimetype};base64,${entry.file.buffer.toString("base64")}`;
    const uploaded = await uploadImageToCloudinary(dataUri, { folder });
    uploadedPublicIds.push(uploaded.publicId);
    uploadedCache.set(key, uploaded);
    job.summary.imagesUploaded += 1;
    return uploaded;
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
          await PhoneBrand.create({ name, status: "pending" });
          job.summary.brandsCreated += 1;
        }
        await tickProgress(`Processed brand ${name}`);
      }
    } else if (importType === "models") {
      const { brandByName } = resolvedContext;
      for (const r of rows) {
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
          const uploadedImg = await uploadRefIfPresent(r.phoneImage, "apexguard/phones");
          await PhoneModel.create({
            brandId: brandDoc._id,
            name: modelName,
            image: uploadedImg.url || null,
            imagePublicId: uploadedImg.publicId || null,
            status: "pending",
          });
          job.summary.modelsCreated += 1;
        }
        await tickProgress(`Processed phone model ${modelName}`);
      }
    } else {
      const { modelLookup, categoryLookup } = resolvedContext;
      for (const r of rows) {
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

        const existingVp = await VendorProduct.findOne({ vendorId: vendor._id, sku }).lean();
        if (existingVp) {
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

        const prodImgRefs = String(r.productImage || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const imgs = [];
        const pubIds = [];
        for (const ref of prodImgRefs) {
          const uploadedImg = await uploadRefIfPresent(ref, "apexguard/products");
          if (uploadedImg.url) imgs.push(uploadedImg.url);
          if (uploadedImg.publicId) pubIds.push(uploadedImg.publicId);
        }

        const vp = await VendorProduct.create({
          vendorId: vendor._id,
          userId,
          categoryId: catDoc._id,
          phoneBrandId: primaryModel.brandId?._id || primaryModel.brandId || null,
          phoneModelId: primaryModel._id,
          name,
          sku,
          category: catDoc.name,
          compatibleModels: compatList,
          wholesalePrice: price,
          moq: 1,
          images: imgs,
          imagePublicIds: pubIds,
          description,
          features,
          specifications,
          stockQuantity: stock,
          lowStockThreshold,
          approvalStatus: "approved",
          priorityApproval,
        });

        const storefrontProduct = await Product.create({
          categoryId: catDoc._id,
          phoneModelId: primaryModel._id,
          vendorId: vendor._id,
          vendorProductId: vp._id,
          name: vp.name,
          sku: vp.sku,
          description: vp.description,
          price: vp.wholesalePrice,
          image: imgs[0] || "",
          imagePublicId: pubIds[0] || null,
          imagePublicIds: pubIds,
          features,
          specifications,
          isActive: true,
        });

        await Inventory.create({
          productId: storefrontProduct._id,
          vendorId: vendor._id,
          quantity: stock,
          reservedQuantity: 0,
          availableQuantity: stock,
          lowStockThreshold,
        });

        vp.productId = storefrontProduct._id;
        await vp.save();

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
