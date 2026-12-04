import { model, Schema } from "mongoose";

const cartItemSchema = new Schema(
  {
    productId: {
      type: Schema.Types.ObjectId,
      ref: "Product",
      required: [true, "Product reference is required"],
    },
    quantity: {
      type: Number,
      required: [true, "Quantity is required"],
      min: [1, "Quantity must be at least 1"],
      default: 1,
    },
    priceSnapshot: {
      type: Number,
      required: [true, "Price snapshot is required"],
      min: [0, "Price snapshot cannot be negative"],
    },
  },
  { _id: true }
);

const cartSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "User reference is required"],
      index: true,
    },
    customerType: {
      type: String,
      enum: ["consumer", "business"],
      default: "consumer",
      index: true,
    },
    items: {
      type: [cartItemSchema],
      default: [],
    },
    freeSticker: {
      offerId: { type: Schema.Types.ObjectId, ref: "Offer", default: null },
      stickerId: { type: Schema.Types.ObjectId, default: null },
      name: { type: String, default: "" },
      sku: { type: String, default: "" },
      image: { type: String, default: "" },
      colour: { type: String, default: "" },
      theme: { type: String, default: "" },
      pattern: { type: String, default: "" },
      quantity: {
        type: Number,
        default: 1,
        min: [1, "Sticker quantity must be 1"],
        max: [1, "Only 1 free sticker is allowed per cart"],
      },
    },
  },
  {
    timestamps: true,
  }
);

cartSchema.index({ userId: 1, customerType: 1 }, { unique: true });

const Cart = model("Cart", cartSchema);

export default Cart;
