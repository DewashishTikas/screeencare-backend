import { model, Schema } from "mongoose";

const pickupLocationSchema = new Schema(
  {
    pickupLocationName: {
      type: String,
      required: [true, "Pickup location nickname is required"],
      unique: true,
      trim: true,
      maxlength: 36,
    },
    name: {
      type: String,
      required: [true, "Contact person name is required"],
      trim: true,
    },
    email: {
      type: String,
      required: [true, "Contact email is required"],
      trim: true,
      lowercase: true,
    },
    phone: {
      type: String,
      required: [true, "Contact phone is required"],
      trim: true,
    },
    address: {
      type: String,
      required: [true, "Address line 1 is required"],
      trim: true,
    },
    address2: {
      type: String,
      default: "",
      trim: true,
    },
    city: {
      type: String,
      required: [true, "City is required"],
      trim: true,
    },
    state: {
      type: String,
      required: [true, "State is required"],
      trim: true,
    },
    country: {
      type: String,
      default: "India",
      trim: true,
    },
    pinCode: {
      type: String,
      required: [true, "PIN code is required"],
      match: [/^\d{6}$/, "PIN code must be 6 digits"],
      trim: true,
    },
    shiprocketAddressId: {
      type: String,
      default: null,
      trim: true,
    },
    isDefault: {
      type: Boolean,
      default: false,
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true }
);

const PickupLocation = model("PickupLocation", pickupLocationSchema);

export default PickupLocation;
