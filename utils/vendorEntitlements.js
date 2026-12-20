/**
 * Centralized server-side subscription plans, pricing, GST, and entitlements.
 * Never trust frontend prices or entitlement flags.
 */

export const GST_RATE = 0.18; // 18% GST

export const PLAN_ENTITLEMENTS = {
  starter: {
    slug: "starter",
    name: "Starter",
    monthlyPrice: 499,
    yearlyPrice: 4790,
    limits: {
      products: 50,
      imagesPerProduct: 5,
    },
    features: {
      inventoryTier: "basic",
      advancedInventory: false,
      analyticsTier: "basic",
      analytics: false,
      supplyReports: "Monthly",
      priorityApproval: false,
      supportTier: "Standard",
      dedicatedSupport: false,
      accountManager: false,
      apiIntegration: "No",
      earlyAccess: false,
    },
  },
  growth: {
    slug: "growth",
    name: "Growth",
    monthlyPrice: 999,
    yearlyPrice: 9590,
    limits: {
      products: 200,
      imagesPerProduct: 10,
    },
    features: {
      inventoryTier: "advanced",
      advancedInventory: true,
      analyticsTier: "advanced",
      analytics: true,
      supplyReports: "Weekly",
      priorityApproval: true,
      supportTier: "Priority",
      dedicatedSupport: false,
      accountManager: false,
      apiIntegration: "No",
      earlyAccess: false,
    },
  },
  premium: {
    slug: "premium",
    name: "Premium",
    monthlyPrice: 1999,
    yearlyPrice: 19190,
    limits: {
      products: 500,
      imagesPerProduct: 15,
    },
    features: {
      inventoryTier: "advanced",
      advancedInventory: true,
      analyticsTier: "detailed",
      analytics: true,
      supplyReports: "Detailed",
      priorityApproval: true,
      supportTier: "Dedicated",
      dedicatedSupport: true,
      accountManager: true,
      apiIntegration: "Optional",
      earlyAccess: true,
    },
  },
};

export function normalizeVerificationStatus(status) {
  const s = String(status || "NOT_SUBMITTED").toUpperCase();
  if (
    [
      "NOT_SUBMITTED",
      "PENDING",
      "UNDER_REVIEW",
      "APPROVED",
      "REJECTED",
      "RESUBMISSION_REQUIRED",
    ].includes(s)
  ) {
    return s;
  }
  return "NOT_SUBMITTED";
}

export function getEntitlementsForPlan(planSlug) {
  const slug = String(planSlug || "starter").toLowerCase().trim();
  return PLAN_ENTITLEMENTS[slug] || PLAN_ENTITLEMENTS.starter;
}

export function calculateSubscriptionBreakdown(planDoc, billingCycle = "monthly") {
  const cycle = billingCycle === "yearly" ? "yearly" : "monthly";
  const baseAmount =
    cycle === "yearly"
      ? Number(planDoc.yearlyPrice)
      : Number(planDoc.monthlyPrice);
  const gstAmount = Math.round(baseAmount * GST_RATE);
  const totalAmount = baseAmount + gstAmount;
  return {
    baseAmount,
    gstRatePercent: 18,
    gstAmount,
    totalAmount,
    amountInPaise: Math.round(totalAmount * 100),
    billingCycle: cycle,
    currency: planDoc.currency || "INR",
  };
}
