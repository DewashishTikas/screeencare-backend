import { model, Schema } from "mongoose";

const subscriptionPlanSchema = new Schema(
  {
    slug: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      enum: ["starter", "growth", "premium"],
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    eyebrow: {
      type: String,
      default: "",
      trim: true,
    },
    description: {
      type: String,
      default: "",
      trim: true,
    },
    monthlyPrice: {
      type: Number,
      required: true,
    },
    yearlyPrice: {
      type: Number,
      required: true,
    },
    currency: {
      type: String,
      default: "INR",
      uppercase: true,
    },
    limits: {
      products: { type: Number, required: true, default: 50 },
      imagesPerProduct: { type: Number, required: true, default: 5 },
    },
    features: {
      advancedInventory: { type: Boolean, default: false },
      analytics: { type: Boolean, default: false },
      priorityApproval: { type: Boolean, default: false },
      dedicatedSupport: { type: Boolean, default: false },
      accountManager: { type: Boolean, default: false },
      apiIntegration: { type: String, default: "No" },
    },
    featureList: {
      type: [String],
      default: [],
    },
    razorpayPlanIdMonthly: { type: String, default: "" },
    razorpayPlanIdYearly: { type: String, default: "" },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

const SubscriptionPlan = model("SubscriptionPlan", subscriptionPlanSchema);

export default SubscriptionPlan;
