import Inventory from "../models/inventoryModel.js";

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
