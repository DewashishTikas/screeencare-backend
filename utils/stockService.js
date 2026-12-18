import Inventory from "../models/inventoryModel.js";
import Order from "../models/orderModel.js";
import Payment from "../models/paymentModel.js";

/**
 * Atomically reserves Inventory for pending Razorpay orders (moves availableQuantity -> reservedQuantity)
 * or immediately deducts Inventory (quantity & availableQuantity) for COD orders.
 * Rolls back all prior items if any item lacks sufficient availableQuantity.
 */
export async function reserveOrDeductStockAtomically(items, { mode = "reserve" } = {}) {
  const applied = [];

  try {
    for (const item of items) {
      const productId = item.productId;
      const qty = Number(item.quantity) || 1;
      const label = item.productNameSnapshot || item.name || productId;

      const invExists = await Inventory.exists({ productId });
      if (!invExists) continue;

      const invInc =
        mode === "reserve"
          ? { reservedQuantity: qty, availableQuantity: -qty }
          : { quantity: -qty, availableQuantity: -qty };

      const updatedInv = await Inventory.findOneAndUpdate(
        { productId, availableQuantity: { $gte: qty } },
        { $inc: invInc },
        { new: true }
      );

      if (!updatedInv) {
        const err = new Error(`Insufficient stock for "${label}"`);
        err.statusCode = 400;
        throw err;
      }

      applied.push({ productId, qty });
    }
  } catch (err) {
    // Roll back all previously applied items in reverse order
    for (let i = applied.length - 1; i >= 0; i--) {
      const entry = applied[i];
      const rollbackInc =
        mode === "reserve"
          ? { reservedQuantity: -entry.qty, availableQuantity: entry.qty }
          : { quantity: entry.qty, availableQuantity: entry.qty };

      await Inventory.findOneAndUpdate(
        { productId: entry.productId },
        { $inc: rollbackInc }
      );
    }
    throw err;
  }
}

/**
 * Finalizes reserved Inventory after payment succeeds.
 */
export async function finalizeReservedStock(items) {
  for (const item of items) {
    const qty = Number(item.quantity) || 1;
    await Inventory.findOneAndUpdate(
      { productId: item.productId, reservedQuantity: { $gte: qty } },
      {
        $inc: {
          quantity: -qty,
          reservedQuantity: -qty,
        },
      }
    );
  }
}

/**
 * Releases reserved Inventory back to availableQuantity when payment fails or is cancelled.
 */
export async function releaseReservedStock(items) {
  for (const item of items) {
    const qty = Number(item.quantity) || 1;
      await Inventory.findOneAndUpdate(
        { productId: item.productId, reservedQuantity: { $gte: qty } },
        {
          $inc: {
            reservedQuantity: -qty,
            availableQuantity: qty,
          },
        }
      );
    }
  }

/**
 * Releases reserved stock from abandoned pending Razorpay payments:
 * - Any pending Razorpay payment belonging to the current user (prior abandoned attempt)
 * - Any pending Razorpay payment older than 15 minutes across all users
 */
export async function releaseStalePendingReservations({ userId, maxAgeMs = 15 * 60 * 1000 } = {}) {
  const cutoff = new Date(Date.now() - maxAgeMs);
  const orConditions = [{ createdAt: { $lt: cutoff } }];
  if (userId) {
    orConditions.push({ userId });
  }

  const stalePayments = await Payment.find({
    paymentMethod: "razorpay",
    paymentStatus: "pending",
    $or: orConditions,
  })
    .select("_id orderId")
    .lean();

  for (const p of stalePayments) {
    const claimedPayment = await Payment.findOneAndUpdate(
      { _id: p._id, paymentStatus: "pending" },
      { $set: { paymentStatus: "failed" } },
      { new: true }
    );
    if (!claimedPayment) continue;

    const cancelledOrder = await Order.findOneAndUpdate(
      { _id: p.orderId, paymentStatus: "pending", orderStatus: { $in: ["pending", "placed"] } },
      { $set: { orderStatus: "cancelled", paymentStatus: "failed" } },
      { new: true }
    );
    if (cancelledOrder?.items?.length) {
      await releaseReservedStock(cancelledOrder.items);
    }
  }
}
