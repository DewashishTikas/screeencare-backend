import { model, Schema } from "mongoose";

const verificationDocumentSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    type: { type: String, default: "business_proof", trim: true },
    urlOrData: { type: String, required: true },
  },
  { _id: false }
);

const vendorVerificationSchema = new Schema(
  {
    vendorId: {
      type: Schema.Types.ObjectId,
      ref: "Vendor",
      required: true,
      index: true,
    },
    documents: {
      type: [verificationDocumentSchema],
      default: [],
    },
    status: {
      type: String,
      enum: [
        "NOT_SUBMITTED",
        "PENDING",
        "UNDER_REVIEW",
        "APPROVED",
        "REJECTED",
        "RESUBMISSION_REQUIRED",
      ],
      default: "PENDING",
      index: true,
    },
    submittedAt: {
      type: Date,
      default: Date.now,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    rejectionReason: {
      type: String,
      default: "",
      trim: true,
    },
    requestedDocuments: {
      type: String,
      default: "",
      trim: true,
    },
    adminNotes: {
      type: String,
      default: "",
      trim: true,
    },
  },
  { timestamps: true }
);

const VendorVerification = model("VendorVerification", vendorVerificationSchema);

export default VendorVerification;
