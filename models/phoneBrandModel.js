import { model, Schema } from "mongoose";

const phoneBrandSchema = new Schema(
  {
    name: {
      type: String,
      required: [true, "Brand name is required"],
      trim: true,
      unique: true,
    },
    logo: {
      type: String,
      default: null,
      trim: true,
    },
    logoPublicId: {
      type: String,
      default: null,
      trim: true,
    },
    status: {
      type: String,
      enum: ["active", "inactive"],
      default: "active",
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

const PhoneBrand = model("PhoneBrand", phoneBrandSchema);

export default PhoneBrand;
