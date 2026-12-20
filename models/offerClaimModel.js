import { model, Schema } from "mongoose";

const offerClaimSchema = new Schema(
  {
    offerId: {
      type: Schema.Types.ObjectId,
      ref: "Offer",
      required: true,
      index: true,
    },
    customerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    orderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: true,
      unique: true,
    },
    vendorId: {
      type: Schema.Types.ObjectId,
      ref: "Vendor",
      default: null,
      index: true,
    },
    status: {
      type: String,
      enum: ["RESERVED", "CLAIMED", "RELEASED", "EXPIRED"],
      default: "RESERVED",
      index: true,
    },
    stickerQuantity: {
      type: Number,
      default: 1,
      min: 1,
      max: 1,
    },
    fulfilmentStatus: {
      type: String,
      enum: ["PENDING", "PACKED", "DISPATCHED", "FULFILLED"],
      default: "PENDING",
    },
    paymentReference: {
      type: String,
      default: "",
      trim: true,
    },
    reservedAt: {
      type: Date,
      default: Date.now,
    },
    claimedAt: {
      type: Date,
      default: null,
    },
    fulfilledAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

// Prevent one customer from holding multiple active reservations or claims for the same offer
offerClaimSchema.index(
  { offerId: 1, customerId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ["RESERVED", "CLAIMED"] } },
  }
);

const OfferClaim = model("OfferClaim", offerClaimSchema);

export default OfferClaim;
