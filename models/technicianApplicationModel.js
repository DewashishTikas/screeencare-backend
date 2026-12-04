import { model, Schema } from "mongoose";

const technicianApplicationSchema = new Schema(
  {
    fullName: {
      type: String,
      required: [true, "Full name is required"],
      trim: true,
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      trim: true,
      lowercase: true,
      index: true,
    },
    phone: {
      type: String,
      required: [true, "WhatsApp / mobile number is required"],
      trim: true,
      index: true,
    },
    city: {
      type: String,
      required: [true, "City is required"],
      trim: true,
    },
    pincode: {
      type: String,
      default: "",
      trim: true,
    },
    address: {
      type: String,
      default: "",
      trim: true,
    },
    skills: {
      type: [String],
      enum: ["tempered_glass", "flip_cover"],
      required: [true, "At least one service skill is required"],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: "Select at least Tempered Glass or Flip Cover",
      },
    },
    experienceYears: {
      type: Number,
      default: 0,
      min: [0, "Experience cannot be negative"],
    },
    toolsAvailable: {
      type: String,
      default: "",
      trim: true,
    },
    notes: {
      type: String,
      default: "",
      trim: true,
    },
    status: {
      type: String,
      enum: ["pending", "accepted", "rejected"],
      default: "pending",
      index: true,
    },
    adminNote: {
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
    createdTechnicianId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

technicianApplicationSchema.index({ status: 1, createdAt: -1 });

const TechnicianApplication = model("TechnicianApplication", technicianApplicationSchema);

export default TechnicianApplication;
