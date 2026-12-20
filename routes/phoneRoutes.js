import { Router } from "express";
import {
  getPublicCategories,
  getPhoneBrands,
  getPhones,
  getPhoneById,
  getTemperedGlassForPhone,
  getFlipCoversForPhone,
  getAccessoriesForPhone,
  rateProduct,
  getProductReviews,
  submitProductReview,
} from "../controllers/phoneController.js";
import { validateUser } from "../middleware/validateUser.js";
import {
  validatePhoneId,
  validatePhoneQuery,
  validateCategoryQuery,
} from "../middleware/phoneMiddleware.js";

const router = Router();

// GET /phones/categories - List all active categories
router.get("/categories", getPublicCategories);

// GET /phones/brands - List all active phone brands
router.get("/brands", getPhoneBrands);

// GET /phones - Select phone device / model
router.get("/", validatePhoneQuery, getPhones);

// GET /phones/:phoneId - Get single phone model details
router.get("/:phoneId", validatePhoneId, getPhoneById);

// GET /phones/:phoneId/tempered-glass - Tempered glass accessories for this phone
router.get("/:phoneId/tempered-glass", validatePhoneId, getTemperedGlassForPhone);

// GET /phones/:phoneId/flip-covers - Flip cover accessories for this phone
router.get("/:phoneId/flip-covers", validatePhoneId, getFlipCoversForPhone);

// GET /phones/:phoneId/accessories - All accessories (tempered glass and flip covers)
router.get("/:phoneId/accessories", validatePhoneId, validateCategoryQuery, getAccessoriesForPhone);

// POST /phones/products/:productId/rating - Submit a 1-5 star rating for a product
router.post("/products/:productId/rating", validateUser, rateProduct);

// GET /phones/products/:productId/reviews - Get product reviews and rating breakdown
router.get("/products/:productId/reviews", getProductReviews);

// POST /phones/products/:productId/reviews - Create or update a product review
router.post("/products/:productId/reviews", validateUser, submitProductReview);

export default router;
