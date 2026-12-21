import { Router } from "express";
import { validateUser } from "../middleware/validateUser.js";
import {
  getVendorOnboardingState,
  saveVendorBusinessDetails,
  getVendorVerificationStatus,
  submitVendorVerification,
  submitRequestedDocument,
  createVendorSubscription,
  verifyVendorSubscriptionPortal,
  getCurrentVendorSubscription,
  getVendorSubscriptionHistory,
  scheduleVendorPlanChange,
  submitVendorSupportTicket,
} from "../controllers/vendorPortalController.js";
import { cancelVendorSubscription } from "../controllers/subscriptionController.js";
import {
  getVendorDashboardOverview,
  getVendorCatalogOptions,
  uploadVendorImage,
  createVendorPhoneBrand,
  createVendorPhoneModel,
  createVendorSticker,
  getVendorProducts,
  createVendorProduct,
  updateVendorProduct,
  deleteVendorProduct,
  getVendorOrders,
  updateVendorOrderStatus,
  updateVendorOrderStickerStatus,
} from "../controllers/vendorDashboardController.js";
import {
  bulkUploadMiddleware,
  downloadBulkImportTemplate,
  startVendorBulkImport,
  getVendorBulkImportStatus,
} from "../controllers/vendorBulkImportController.js";

const router = Router();

router.use(validateUser);

// Onboarding & Business Details
router.get("/onboarding-state", getVendorOnboardingState);
router.post("/business-details", saveVendorBusinessDetails);

// Verification
router.get("/verification", getVendorVerificationStatus);
router.post("/verification/submit", submitVendorVerification);
router.post("/verification/requests/:requestId/upload", submitRequestedDocument);

// Subscriptions & Billing
router.post("/subscription/create", createVendorSubscription);
router.post("/subscription/verify", verifyVendorSubscriptionPortal);
router.get("/subscription/current", getCurrentVendorSubscription);
router.post("/subscription/cancel", cancelVendorSubscription);
router.post("/subscription/schedule-change", scheduleVendorPlanChange);
router.get("/subscription/history", getVendorSubscriptionHistory);

// Vendor Dashboard, Products, Inventory & Orders
router.get("/dashboard/overview", getVendorDashboardOverview);
router.get("/catalog-options", getVendorCatalogOptions);
router.post("/upload-image", uploadVendorImage);
router.post("/phone-brands", createVendorPhoneBrand);
router.post("/phone-models", createVendorPhoneModel);
router.post("/stickers", createVendorSticker);
router.get("/products", getVendorProducts);
router.post("/products", createVendorProduct);
router.patch("/products/:id", updateVendorProduct);
router.delete("/products/:id", deleteVendorProduct);

// Vendor Bulk Import (Excel/CSV + Direct Folder Upload, no ZIP)
router.get("/bulk-import/template", downloadBulkImportTemplate);
router.post("/bulk-import/start", bulkUploadMiddleware, startVendorBulkImport);
router.get("/bulk-import/:jobId", getVendorBulkImportStatus);

router.get("/orders", getVendorOrders);
router.patch("/orders/:id/status", updateVendorOrderStatus);
router.patch("/orders/:id/sticker-status", updateVendorOrderStickerStatus);

// Support
router.post("/support", submitVendorSupportTicket);

export default router;
