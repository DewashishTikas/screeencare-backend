import { model, Schema } from "mongoose";

const vendorProductSchema = new Schema(
  {
    vendorId: {
      type: Schema.Types.ObjectId,
      ref: "Vendor",
      required: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    productId: {
      type: Schema.Types.ObjectId,
      ref: "Product",
      default: null,
      index: true,
    },
    categoryId: {
      type: Schema.Types.ObjectId,
      ref: "Category",
      default: null,
    },
    phoneBrandId: {
      type: Schema.Types.ObjectId,
      ref: "PhoneBrand",
      default: null,
      index: true,
    },
    phoneModelId: {
      type: Schema.Types.ObjectId,
      ref: "PhoneModel",
      default: null,
      index: true,
    },
    name: {
      type: String,
      required: [true, "Product name is required"],
      trim: true,
      maxlength: 160,
    },
    sku: {
      type: String,
      required: [true, "SKU is required"],
      trim: true,
      uppercase: true,
      maxlength: 60,
    },
    category: {
      type: String,
      enum: [
        "Tempered Glass",
        "Flip Cover",
        "Decorate Me Kit",
        "Camera Lens Guard",
        "Other",
      ],
      default: "Tempered Glass",
    },
    compatibleModels: {
      type: [String],
      default: [],
    },
    wholesalePrice: {
      type: Number,
      required: [true, "Wholesale price is required"],
      min: 1,
    },
    moq: {
      type: Number,
      default: 10,
      min: 1,
    },
    images: {
      type: [String],
      default: [],
    },
    imagePublicIds: {
      type: [String],
      default: [],
    },
    description: {
      type: String,
      default: "",
      trim: true,
      maxlength: 2000,
    },
    features: {
      type: [String],
      default: [],
    },
    specifications: {
      type: Schema.Types.Mixed,
      default: {},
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
    stockQuantity: {
      type: Number,
      default: 0,
      min: 0,
    },
    lowStockThreshold: {
      type: Number,
      default: 10,
      min: 0,
    },
    approvalStatus: {
      type: String,
      enum: ["pending", "approved", "rejected", "archived"],
      default: "pending",
    },
    priorityApproval: {
      type: Boolean,
      default: false,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

vendorProductSchema.index({ vendorId: 1, sku: 1 }, { unique: true });

const VendorProduct = model("VendorProduct", vendorProductSchema);

export default VendorProduct;
