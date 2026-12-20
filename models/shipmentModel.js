import { model, Schema } from "mongoose";

const trackingEventSchema = new Schema(
  {
    status: { type: String, required: true, trim: true },
    activity: { type: String, default: "", trim: true },
    location: { type: String, default: "", trim: true },
    timestamp: { type: Date, default: Date.now },
    rawStatus: { type: String, default: "", trim: true },
  },
  { _id: false }
);

const shipmentSchema = new Schema(
  {
    orderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: true,
      unique: true,
      index: true,
    },
    vendorOrderId: {
      type: Schema.Types.ObjectId,
      ref: "VendorOrder",
      default: null,
      index: true,
    },
    vendorId: {
      type: Schema.Types.ObjectId,
      ref: "Vendor",
      required: true,
      index: true,
    },
    businessCustomerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    provider: {
      type: String,
      enum: ["shiprocket"],
      default: "shiprocket",
    },
    shiprocketOrderId: {
      type: String,
      default: null,
      index: true,
      sparse: true,
    },
    shipmentId: {
      type: String,
      default: null,
      index: true,
      sparse: true,
    },
    awbCode: {
      type: String,
      default: null,
      index: true,
      sparse: true,
    },
    courierId: {
      type: Number,
      default: null,
    },
    courierName: {
      type: String,
      default: "",
      trim: true,
    },
    pickupLocationId: {
      type: Schema.Types.ObjectId,
      ref: "PickupLocation",
      default: null,
    },
    pickupLocationName: {
      type: String,
      default: "",
      trim: true,
    },
    pickupAddressSnapshot: {
      type: Schema.Types.Mixed,
      default: null,
    },
    deliveryAddressSnapshot: {
      type: Schema.Types.Mixed,
      required: true,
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
    shippingCharge: {
      type: Number,
      default: 0,
      min: 0,
    },
    estimatedDeliveryDate: {
      type: Date,
      default: null,
    },
    shipmentStatus: {
      type: String,
      enum: [
        "PENDING_CREATION",
        "ORDER_CREATED",
        "AWB_ASSIGNED",
        "PICKUP_SCHEDULED",
        "PICKED_UP",
        "IN_TRANSIT",
        "REACHED_DESTINATION_HUB",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
        "DELAYED",
        "EXCEPTION",
        "RTO_INITIATED",
        "RTO_DELIVERED",
        "CANCELLED",
      ],
      default: "PENDING_CREATION",
      index: true,
    },
    rawShiprocketStatus: {
      type: String,
      default: "",
      trim: true,
    },
    trackingUrl: {
      type: String,
      default: "",
      trim: true,
    },
    labelUrl: {
      type: String,
      default: "",
      trim: true,
    },
    manifestUrl: {
      type: String,
      default: "",
      trim: true,
    },
    pickupScheduledDate: {
      type: Date,
      default: null,
    },
    trackingHistory: {
      type: [trackingEventSchema],
      default: [],
    },
    processedEventHashes: {
      type: [String],
      default: [],
    },
    lastError: {
      type: String,
      default: "",
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true }
);

const Shipment = model("Shipment", shipmentSchema);

export default Shipment;
