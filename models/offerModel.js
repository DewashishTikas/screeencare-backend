import { model, Schema } from "mongoose";

const phoneStickerSchema = new Schema(
  {
    name: {
      type: String,
      required: [true, "Sticker name is required"],
      trim: true,
    },
    sku: {
      type: String,
      trim: true,
      uppercase: true,
      default: "",
    },
    image: {
      type: String,
      default: "",
    },
    colour: {
      type: String,
      default: "",
      trim: true,
    },
    theme: {
      type: String,
      default: "",
      trim: true,
    },
    pattern: {
      type: String,
      default: "",
      trim: true,
    },
    no_of_sticker: {
      type: Number,
    },
    measurements: {
      itemDimensions: {
        type: String,
        default: "",
        trim: true,
      },
      unitCount: {
        type: String,
        default: "",
        trim: true,
      },
      numberOfItems: {
        type: Number,
        default: 1,
        min: [1, "Number of items must be at least 1"],
      },
    },
    originalPrice: {
      type: Number,
      default: 0,
      min: [0, "Original price cannot be negative"],
    },
    isFree: {
      type: Boolean,
      default: true,
    },
    inventoryId: {
      type: Schema.Types.ObjectId,
      ref: "Inventory",
      default: null,
    },
    features: {
      type: [String],
      default: [],
    },
  },
  { timestamps: true }
);

const PhoneSticker = model("PhoneSticker", phoneStickerSchema);

const offerSchema = new Schema(
  {
    title: {
      type: String,
      required: [true, "Offer title is required"],
      trim: true,
      default: "Top 10 Buyers Free Sticker Offer",
    },
    subtitle: {
      type: String,
      default: "Free Phone Stickers with Tempered Glass or Flip Cover",
      trim: true,
    },
    description: {
      type: String,
      default:
        "Purchase a Tempered Glass or Flip Cover among our top 10 members and receive free phone stickers!",
      trim: true,
    },
    badge: {
      type: String,
      default: "TOP 10 OFFER",
      trim: true,
    },
    offerType: {
      type: String,
      enum: ["free_sticker", "bundle", "bogo", "percentage", "flat"],
      default: "free_sticker",
    },
    triggerProductTypes: {
      type: [String],
      enum: ["tempered_glass", "flip_cover", "decorate_kit", "all"],
      default: ["tempered_glass", "flip_cover"],
    },
    maxRedemptions: {
      type: Number,
      default: 10,
      min: [1, "Max redemptions must be at least 1"],
    },
    redeemedCount: {
      type: Number,
      default: 0,
      min: [0, "Redeemed count cannot be negative"],
    },
    reservedCount: {
      type: Number,
      default: 0,
      min: [0, "Reserved count cannot be negative"],
    },
    stickerStock: {
      type: Number,
      default: 10,
      min: [0, "Sticker stock cannot be negative"],
    },
    redeemedByUsers: [
      {
        type: Schema.Types.ObjectId,
        ref: "User",
      },
    ],
    stickers: {
      type: [phoneStickerSchema],
      default: [],
    },
    stickerIds: [
      {
        type: Schema.Types.ObjectId,
        ref: "PhoneSticker",
      },
    ],
    validFrom: {
      type: Date,
      default: Date.now,
    },
    validUntil: {
      type: Date,
      default: null,
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    status: {
      type: String,
      enum: ["active", "paused", "cancelled", "completed"],
      default: "active",
      index: true,
    },
  },
  { timestamps: true }
);

offerSchema.index({ isActive: 1, validFrom: 1, validUntil: 1 });
offerSchema.index({ isActive: 1, status: 1, createdAt: -1 });

const Offer = model("Offer", offerSchema);

export { PhoneSticker };
export default Offer;
