import { model, Schema } from "mongoose";

const verificationDocumentSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    type: { type: String, default: "business_proof", trim: true },
    urlOrData: { type: String, required: true },
    publicId: { type: String, default: null },
  },
  { _id: false }
);

const documentRequestSchema = new Schema(
  {
    documentName: { type: String, required: true, trim: true },
    description: { type: String, required: true, trim: true },
    requestedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    requestedAt: { type: Date, default: Date.now },
    status: {
      type: String,
      enum: ["PENDING_SUBMISSION", "SUBMITTED", "UNDER_REVIEW", "APPROVED", "REJECTED"],
      default: "PENDING_SUBMISSION",
    },
    uploadedDocument: {
      name: { type: String, default: "" },
      mimeType: { type: String, default: "" },
      size: { type: Number, default: 0 },
      urlOrData: { type: String, default: "" },
      publicId: { type: String, default: null },
      uploadedAt: { type: Date, default: null },
    },
    reviewedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
    reviewNote: { type: String, default: "", trim: true },
  },
  { _id: true }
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
    documentRequests: {
      type: [documentRequestSchema],
      default: [],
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
