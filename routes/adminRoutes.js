import { Router } from "express";
import {
  getAdminOverview,
  getAllUsers,
  getUserDetails,
  updateUserRole,
  getAllTechnicians,
  createTechnician,
  getCatalogSummary,
  getCategories,
  getAdminModels,
  createPhoneModel,
  getAdminProducts,
  createProduct,
  updateProduct,
  deleteProduct,
  approveAdminProduct,
  rejectAdminProduct,
  getInventory,
  updateInventory,
  removeInventoryStock,
  getAdminOrders,
  getAdminAddresses,
} from "../controllers/adminController.js";
import {
  getAdminOffers,
  createAdminOffer,
  controlAdminOffer,
  createAdminPhoneSticker,
  updateOfferStickers,
  getFirstTenOfferAdminSummary,
  toggleFirstTenOfferAdmin,
} from "../controllers/offerController.js";
import {
  getAdminTechnicianApplications,
  reviewTechnicianApplication,
  deleteTechnicianApplication,
} from "../controllers/technicianApplicationController.js";
import {
  getAdminCmsAll,
  updateAdminCmsByKey,
  resetAdminCmsByKey,
  getAdminCareerApplications,
  updateAdminCareerApplicationStatus,
  deleteAdminCareerApplication,
} from "../controllers/cmsController.js";
import {
  getAdminVendors,
  reviewAdminVendor,
  requestVendorDocument,
  reviewVendorDocumentRequest,
} from "../controllers/businessController.js";
import {
  getAdminPickupLocations,
  addAdminPickupLocation,
  setDefaultPickupLocation,
  getAdminShipments,
  getAdminShipmentById,
  createAdminShipment,
  assignAdminShipmentAwb,
  requestAdminShipmentPickup,
  getAdminShipmentLabel,
  generateAdminShipmentManifest,
  getAdminShipmentTracking,
} from "../controllers/shippingController.js";
import { validateUser } from "../middleware/validateUser.js";
import { authorizeRoles } from "../middleware/authorizeRoles.js";

const router = Router();

// All admin routes require user authentication + admin role
router.use(validateUser, authorizeRoles("admin"));

// Overview dashboard
router.get("/overview", getAdminOverview);

// User & Technician endpoints
router.get("/users", getAllUsers);
router.get("/users/:userId", getUserDetails);
router.patch("/users/:userId/role", updateUserRole);
router.get("/technicians", getAllTechnicians);
router.post("/technicians", createTechnician);
router.get("/technician-applications", getAdminTechnicianApplications);
router.patch("/technician-applications/:applicationId/review", reviewTechnicianApplication);
router.delete("/technician-applications/:applicationId", deleteTechnicianApplication);

// Catalog endpoints
router.get("/catalog/summary", getCatalogSummary);
router.get("/catalog/categories", getCategories);
router.get("/catalog/models", getAdminModels);
router.post("/catalog/models", createPhoneModel);
router.get("/catalog/products", getAdminProducts);
router.post("/catalog/products", createProduct);
router.patch("/catalog/products/:productId", updateProduct);
router.patch("/catalog/products/:productId/approve", approveAdminProduct);
router.patch("/catalog/products/:productId/reject", rejectAdminProduct);
router.delete("/catalog/products/:productId", deleteProduct);

// Inventory endpoints
router.get("/inventory", getInventory);
router.patch("/inventory/:productId", updateInventory);
router.delete("/inventory/:productId", removeInventoryStock);

// Orders & Addresses oversight
router.get("/orders", getAdminOrders);
router.get("/addresses", getAdminAddresses);

// Offers management
router.get("/offers", getAdminOffers);
router.post("/offers", createAdminOffer);
router.post("/offers/stickers", createAdminPhoneSticker);
router.patch("/offers/:offerId/stickers", updateOfferStickers);
router.patch("/offers/:offerId/action", controlAdminOffer);
router.get("/offers/first-ten-summary", getFirstTenOfferAdminSummary);
router.patch("/offers/first-ten-toggle", toggleFirstTenOfferAdmin);

// CMS & Career Applications management
router.get("/cms", getAdminCmsAll);
router.put("/cms/:key", updateAdminCmsByKey);
router.post("/cms/:key/reset", resetAdminCmsByKey);
router.get("/career-applications", getAdminCareerApplications);
router.patch("/career-applications/:id/status", updateAdminCareerApplicationStatus);
router.delete("/career-applications/:id", deleteAdminCareerApplication);

// B2B Shiprocket Shipping & Pickup Location Management (Admin only)
router.get("/shipping/pickup-locations", getAdminPickupLocations);
router.post("/shipping/pickup-locations", addAdminPickupLocation);
router.patch("/shipping/pickup-locations/:id/default", setDefaultPickupLocation);
router.get("/shipping/shipments", getAdminShipments);
router.get("/shipping/shipments/:id", getAdminShipmentById);
router.post("/shipping/shipments/:id/create", createAdminShipment);
router.post("/shipping/shipments/:id/assign-awb", assignAdminShipmentAwb);
router.post("/shipping/shipments/:id/request-pickup", requestAdminShipmentPickup);
router.get("/shipping/shipments/:id/label", getAdminShipmentLabel);
router.post("/shipping/shipments/:id/manifest", generateAdminShipmentManifest);
router.get("/shipping/shipments/:id/tracking", getAdminShipmentTracking);

// Vendor / Business registration approvals
router.get("/vendors", getAdminVendors);
router.patch("/vendors/:id/review", reviewAdminVendor);
router.post("/vendors/:id/request-document", requestVendorDocument);
router.patch("/vendors/:id/document-requests/:requestId", reviewVendorDocumentRequest);

export default router;
