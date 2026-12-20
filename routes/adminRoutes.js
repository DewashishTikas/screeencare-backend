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
  getInventory,
  updateInventory,
  getAdminOrders,
  getAdminAddresses,
} from "../controllers/adminController.js";
import {
  getAdminOffers,
  createAdminOffer,
  controlAdminOffer,
  createAdminPhoneSticker,
  updateOfferStickers,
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

// Inventory endpoints
router.get("/inventory", getInventory);
router.patch("/inventory/:productId", updateInventory);

// Orders & Addresses oversight
router.get("/orders", getAdminOrders);
router.get("/addresses", getAdminAddresses);

// Offers management
router.get("/offers", getAdminOffers);
router.post("/offers", createAdminOffer);
router.post("/offers/stickers", createAdminPhoneSticker);
router.patch("/offers/:offerId/stickers", updateOfferStickers);
router.patch("/offers/:offerId/action", controlAdminOffer);

// CMS & Career Applications management
router.get("/cms", getAdminCmsAll);
router.put("/cms/:key", updateAdminCmsByKey);
router.post("/cms/:key/reset", resetAdminCmsByKey);
router.get("/career-applications", getAdminCareerApplications);
router.patch("/career-applications/:id/status", updateAdminCareerApplicationStatus);
router.delete("/career-applications/:id", deleteAdminCareerApplication);

export default router;
