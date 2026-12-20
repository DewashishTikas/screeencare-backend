import mongoose from "mongoose";

const careerApplicationSchema = new mongoose.Schema(
  {
    jobId: {
      type: String,
      trim: true,
      default: "",
    },
    jobTitle: {
      type: String,
      required: true,
      trim: true,
      maxlength: 140,
    },
    fullName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 160,
    },
    phone: {
      type: String,
      required: true,
      trim: true,
      maxlength: 30,
    },
    city: {
      type: String,
      trim: true,
      default: "",
      maxlength: 100,
    },
    portfolioUrl: {
      type: String,
      trim: true,
      default: "",
      maxlength: 500,
    },
    coverNote: {
      type: String,
      trim: true,
      default: "",
      maxlength: 2000,
    },
    status: {
      type: String,
      enum: ["new", "reviewing", "shortlisted", "rejected", "hired"],
      default: "new",
    },
    adminNote: {
      type: String,
      trim: true,
      default: "",
      maxlength: 500,
    },
  },
  { timestamps: true }
);

careerApplicationSchema.index({ createdAt: -1 });
careerApplicationSchema.index({ status: 1, createdAt: -1 });

const CareerApplication =
  mongoose.models.CareerApplication ||
  mongoose.model("CareerApplication", careerApplicationSchema);

export default CareerApplication;
