import { model, Schema } from "mongoose";

const productSchema = new Schema(
  {
    categoryId: {
      type: Schema.Types.ObjectId,
      ref: "Category",
      required: [true, "Category reference is required (e.g., Tempered Glass or Flip Cover)"],
      index: true,
    },
    phoneModelId: {
      type: Schema.Types.ObjectId,
      ref: "PhoneModel",
      required: [true, "Compatible phone model reference is required"],
      index: true,
    },
    name: {
      type: String,
      required: [true, "Product name is required"],
      trim: true,
    },
    sku: {
      type: String,
      required: [true, "SKU is required"],
      unique: true,
      trim: true,
      uppercase: true,
      index: true,
    },
    description: {
      type: String,
      default: "",
      trim: true,
    },
    price: {
      type: Number,
      required: [true, "Price is required"],
      min: [0, "Price cannot be negative"],
    },
    image: {
      type: String,
    },
    imagePublicId: {
      type: String,
      default: null,
    },
    imagePublicIds: {
      type: [String],
      default: [],
    },
    specifications: {
      type: Schema.Types.Mixed,
      default: {},
    },
    features: {
      type: [String],
      default: [],
    },
    finish: {
      type: String,
      enum: ["matte", "glossy", "carbon", "metallic", "custom", null],
      default: null,
    },
    theme: {
      type: String,
      default: null,
      trim: true,
    },
    kitItems: {
      type: [String],
      default: [],
    },
    deliverableSticker: {
      enabled: { type: Boolean, default: false },
      stickerId: { type: Schema.Types.ObjectId, ref: "PhoneSticker", default: null },
      name: { type: String, default: "", trim: true },
      image: { type: String, default: "", trim: true },
      quantity: { type: Number, default: 1, min: 1 },
    },
    rating: {
      average: {
        type: Number,
        default: 4.8,
        min: 0,
        max: 5,
      },
      count: {
        type: Number,
        default: 0,
        min: 0,
      },
    },
    vendorId: {
      type: Schema.Types.ObjectId,
      ref: "Vendor",
      default: null,
      index: true,
    },
    vendorProductId: {
      type: Schema.Types.ObjectId,
      ref: "VendorProduct",
      default: null,
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

productSchema.index({ categoryId: 1, phoneModelId: 1, isActive: 1 });

const Product = model("Product", productSchema);

export default Product;
