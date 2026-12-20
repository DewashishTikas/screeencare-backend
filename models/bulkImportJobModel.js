import { model, Schema } from "mongoose";

const importErrorSchema = new Schema(
  {
    sheet: { type: String, default: "" },
    row: { type: Number, default: 0 },
    field: { type: String, default: "" },
    message: { type: String, required: true },
  },
  { _id: false }
);

const bulkImportJobSchema = new Schema(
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
    },
    status: {
      type: String,
      enum: ["PENDING", "UPLOADING_IMAGES", "PROCESSING_RECORDS", "COMPLETED", "FAILED"],
      default: "PENDING",
      index: true,
    },
    progress: {
      totalSteps: { type: Number, default: 0 },
      completedSteps: { type: Number, default: 0 },
      percentage: { type: Number, default: 0 },
      currentStage: { type: String, default: "Queued" },
    },
    summary: {
      totalBrands: { type: Number, default: 0 },
      totalModels: { type: Number, default: 0 },
      totalProducts: { type: Number, default: 0 },
      brandsCreated: { type: Number, default: 0 },
      brandsReused: { type: Number, default: 0 },
      modelsCreated: { type: Number, default: 0 },
      modelsReused: { type: Number, default: 0 },
      productsCreated: { type: Number, default: 0 },
      productsSkipped: { type: Number, default: 0 },
      imagesUploaded: { type: Number, default: 0 },
    },
    errors: {
      type: [importErrorSchema],
      default: [],
    },
    uploadedPublicIds: {
      type: [String],
      default: [],
    },
    errorMessage: {
      type: String,
      default: "",
    },
  },
  { timestamps: true }
);

const BulkImportJob = model("BulkImportJob", bulkImportJobSchema);

export default BulkImportJob;
