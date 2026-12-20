import { Router } from "express";
import {
  getVendorDashboardOverview,
  getVendorCatalogOptions,
  getVendorProducts,
  createVendorProduct,
  updateVendorProduct,
  deleteVendorProduct,
  getVendorOrders,
  updateVendorOrderStatus,
} from "../controllers/vendorDashboardController.js";
import { validateUser } from "../middleware/validateUser.js";

const router = Router();

router.use(validateUser);

router.get("/overview", getVendorDashboardOverview);
router.get("/catalog-options", getVendorCatalogOptions);
router.get("/products", getVendorProducts);
router.post("/products", createVendorProduct);
router.patch("/products/:id", updateVendorProduct);
router.delete("/products/:id", deleteVendorProduct);
router.get("/orders", getVendorOrders);
router.patch("/orders/:id/status", updateVendorOrderStatus);

export default router;
