import { Router } from "express";
import {
  createOrder,
  getUserOrders,
  getOrderDetails,
  getOrderInvoice,
  cancelUserOrder,
  getOrderRating,
  submitOrderRating,
} from "../controllers/orderController.js";
import { validateUser } from "../middleware/validateUser.js";

const router = Router();

// Order routes require authentication
router.use(validateUser);

router.post("/", createOrder);
router.get("/", getUserOrders);
router.get("/:orderId", getOrderDetails);
router.get("/:orderId/invoice", getOrderInvoice);
router.patch("/:orderId/cancel", cancelUserOrder);
router.get("/:orderId/rating", getOrderRating);
router.post("/:orderId/rating", submitOrderRating);

export default router;
