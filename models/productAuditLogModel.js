import { model, Schema } from "mongoose";

const productAuditLogSchema = new Schema(
  {
    productId: {
      type: Schema.Types.ObjectId,
      ref: "Product",
      required: true,
      index: true,
    },
    actorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    actorRole: {
      type: String,
      default: "system",
      trim: true,
    },
    action: {
      type: String,
      enum: [
        "CREATED",
        "UPDATED",
        "SUBMITTED",
        "APPROVED",
        "REJECTED",
        "SOFT_DELETED",
        "RESTORED",
        "PERMANENTLY_DELETED",
        "STOCK_ADJUSTED",
      ],
      required: true,
    },
    previousValues: {
      type: Schema.Types.Mixed,
      default: null,
    },
    newValues: {
      type: Schema.Types.Mixed,
      default: null,
    },
    note: {
      type: String,
      default: "",
      trim: true,
    },
  },
  { timestamps: true }
);

const ProductAuditLog = model("ProductAuditLog", productAuditLogSchema);

export default ProductAuditLog;
