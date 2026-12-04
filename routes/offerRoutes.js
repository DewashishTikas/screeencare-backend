import express from "express";
import {
  getActiveOffer,
  getOfferStickers,
  getOfferStickerById,
  claimOfferSticker,
} from "../controllers/offerController.js";
import { validateUser } from "../middleware/validateUser.js";

const router = express.Router();

// Public routes for landing page check, sticker carousel, and sticker detail
router.get("/active", getActiveOffer);
router.get("/stickers", getOfferStickers);
router.get("/stickers/:stickerId", getOfferStickerById);

// Authenticated route to claim 1 free sticker into the user's cart
router.post("/claim", validateUser, claimOfferSticker);

export default router;
