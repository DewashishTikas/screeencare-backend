import { model, Schema } from "mongoose";

const businessProfileSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
    addressId: {
      type: Schema.Types.ObjectId,
      ref: "Address",
      default: null,
      index: true,
    },
    shopName: {
      type: String,
      required: [true, "Shop / Business name is required"],
      trim: true,
    },
    contactPerson: {
      type: String,
      required: [true, "Contact person name is required"],
      trim: true,
    },
    mobileNumber: {
      type: String,
      required: [true, "Mobile number is required"],
      trim: true,
      index: true,
    },
    whatsappNumber: {
      type: String,
      required: [true, "WhatsApp number is required"],
      trim: true,
    },
    gstNumber: {
      type: String,
      default: "",
      trim: true,
      uppercase: true,
    },
    shopAddress: {
      type: String,
      default: "",
      trim: true,
    },
    city: {
      type: String,
      default: "",
      trim: true,
    },
    state: {
      type: String,
      default: "",
      trim: true,
    },
    pincode: {
      type: String,
      default: "",
      trim: true,
    },
    businessEmail: {
      type: String,
      default: "",
      trim: true,
      lowercase: true,
    },
    businessType: {
      type: String,
      default: "",
      trim: true,
    },
    documentName: {
      type: String,
      default: "",
      trim: true,
    },
    documentData: {
      type: String,
      default: "",
    },
    verificationStatus: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    verificationChecklist: {
      businessVerified: { type: Boolean, default: false },
      addressVerified: { type: Boolean, default: false },
      documentVerified: { type: Boolean, default: false },
    },
    rejectionReason: {
      type: String,
      default: "",
      trim: true,
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    subscriptionPlan: {
      type: String,
      enum: ["", "basic", "growth", "enterprise", "starter", "premium"],
      default: "",
    },
    billingCycle: {
      type: String,
      enum: ["", "monthly", "yearly"],
      default: "",
    },
    subscriptionStatus: {
      type: String,
      enum: ["inactive", "active", "cancelled"],
      default: "inactive",
      index: true,
    },
    subscriptionAmount: {
      type: Number,
      default: 0,
    },
    subscriptionOrderId: {
      type: String,
      default: "",
    },
    subscriptionPaymentId: {
      type: String,
      default: "",
    },
    subscriptionStartedAt: {
      type: Date,
      default: null,
    },
    subscriptionExpiresAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

const BusinessProfile = model("BusinessProfile", businessProfileSchema);

export default BusinessProfile;
