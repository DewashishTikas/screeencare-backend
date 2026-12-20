import { model, Schema } from "mongoose";

export const VENDOR_VERIFICATION_STATUSES = [
  "NOT_SUBMITTED",
  "PENDING",
  "UNDER_REVIEW",
  "APPROVED",
  "REJECTED",
  "RESUBMISSION_REQUIRED",
  // Legacy aliases kept for backward compatibility
  "pending",
  "approved",
  "rejected",
];

const vendorSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
      index: true,
    },
    businessName: {
      type: String,
      default: "",
      trim: true,
    },
    ownerName: {
      type: String,
      default: "",
      trim: true,
    },
    businessType: {
      type: String,
      default: "",
      trim: true,
    },
    gstNumber: {
      type: String,
      default: "",
      trim: true,
      uppercase: true,
    },
    panReference: {
      type: String,
      default: "",
      trim: true,
      uppercase: true,
    },
    businessEmail: {
      type: String,
      default: "",
      trim: true,
      lowercase: true,
    },
    mobileNumber: {
      type: String,
      default: "",
      trim: true,
      index: true,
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
    businessDescription: {
      type: String,
      default: "",
      trim: true,
      maxlength: 2000,
    },
    businessLogo: {
      type: String,
      default: "",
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
      enum: VENDOR_VERIFICATION_STATUSES,
      default: "NOT_SUBMITTED",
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
    adminNotes: {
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
    onboardingStatus: {
      type: String,
      enum: [
        "DRAFT",
        "DETAILS_SUBMITTED",
        "VERIFICATION_PENDING",
        "VERIFIED",
        "SUBSCRIBED",
      ],
      default: "DRAFT",
    },
    subscriptionId: {
      type: Schema.Types.ObjectId,
      ref: "VendorSubscription",
      default: null,
    },
    subscriptionPlan: {
      type: String,
      enum: ["", "starter", "growth", "premium"],
      default: "",
    },
    billingCycle: {
      type: String,
      enum: ["", "monthly", "yearly"],
      default: "",
    },
    subscriptionStatus: {
      type: String,
      enum: ["inactive", "active", "past_due", "cancelled", "expired"],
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
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

const Vendor = model("Vendor", vendorSchema);

export default Vendor;
