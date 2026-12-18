import { model, Schema } from "mongoose";
import OrderRating from "./orderRatingModel.js";

const technicianRatingSchema = new Schema(
  {
    technicianId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
      index: true,
    },
    averageRating: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
    },
    ratingCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: true,
  }
);

technicianRatingSchema.statics.recalculateForTechnician = async function (technicianId) {
  if (!technicianId) return null;

  const stats = await OrderRating.aggregate([
    {
      $match: {
        technicianId,
        technicianRating: { $gte: 1, $lte: 5 },
      },
    },
    {
      $group: {
        _id: "$technicianId",
        avgRating: { $avg: "$technicianRating" },
        count: { $sum: 1 },
      },
    },
  ]);

  const averageRating = stats.length > 0 ? Math.round(stats[0].avgRating * 10) / 10 : 0;
  const ratingCount = stats.length > 0 ? stats[0].count : 0;

  return this.findOneAndUpdate(
    { technicianId },
    {
      $set: {
        averageRating,
        ratingCount,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
};

const TechnicianRating = model("TechnicianRating", technicianRatingSchema);

export default TechnicianRating;
