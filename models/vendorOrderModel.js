import { model, Schema } from "mongoose";

const vendorOrderItemSchema = new Schema(
  {
    productId: {
      type: Schema.Types.ObjectId,
      ref: "VendorProduct",
      default: null,
    },
    name: { type: String, required: true, trim: true },
    sku: { type: String, default: "", trim: true },
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const vendorOrderSchema = new Schema(
  {
    orderNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    vendorId: {
      type: Schema.Types.ObjectId,
      ref: "Vendor",
      required: true,
      index: true,
    },
    items: {
      type: [vendorOrderItemSchema],
      default: [],
    },
    totalAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    status: {
      type: String,
      enum: ["pending", "confirmed", "packed", "dispatched", "delivered", "cancelled"],
      default: "pending",
      index: true,
    },
    destinationHub: {
      type: String,
      default: "ApexGuard Central Hub",
      trim: true,
    },
    customerOrderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      default: null,
      index: true,
    },
    complimentaryItem: {
      productType: { type: String, default: "" },
      name: { type: String, default: "" },
      quantity: { type: Number, default: 0 },
      price: { type: Number, default: 0 },
      isFree: { type: Boolean, default: true },
      offerId: { type: Schema.Types.ObjectId, ref: "Offer", default: null },
      fulfilmentStatus: {
        type: String,
        enum: ["PENDING", "PACKED", "DISPATCHED", "FULFILLED"],
        default: "PENDING",
      },
    },
    notes: {
      type: String,
      default: "",
      trim: true,
    },
    readyForFulfilment: {
      type: Boolean,
      default: false,
      index: true,
    },
    readyForFulfilmentAt: {
      type: Date,
      default: null,
    },
    packageWeight: {
      type: Number,
      default: 0.5,
      min: 0.1,
    },
    packageLength: {
      type: Number,
      default: 15,
      min: 1,
    },
    packageBreadth: {
      type: Number,
      default: 12,
      min: 1,
    },
    packageHeight: {
      type: Number,
      default: 5,
      min: 1,
    },
    apexguardFulfilmentStatus: {
      type: String,
      enum: [
        "AWAITING_PREPARATION",
        "READY_FOR_APEXGUARD",
        "SHIPMENT_IN_PROGRESS",
        "DELIVERED",
        "CANCELLED",
      ],
      default: "AWAITING_PREPARATION",
    },
  },
  { timestamps: true }
);

const VendorOrder = model("VendorOrder", vendorOrderSchema);

export default VendorOrder;
