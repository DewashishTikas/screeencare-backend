import crypto from "node:crypto";
import {
  User,
  Vendor,
  SubscriptionPlan,
  VendorSubscription,
  SubscriptionPayment,
} from "../models/index.js";

const DEFAULT_PLANS = [
  {
    slug: "starter",
    name: "Starter",
    eyebrow: "Entry level",
    description: "For small suppliers getting started.",
    monthlyPrice: 499,
    yearlyPrice: 4790,
    currency: "INR",
    limits: { products: 50, imagesPerProduct: 5 },
    features: {
      advancedInventory: false,
      analytics: false,
      priorityApproval: false,
      dedicatedSupport: false,
      accountManager: false,
      apiIntegration: "No",
    },
    featureList: [
      "Up to 50 product listings",
      "Standard product approval",
      "Basic inventory dashboard",
      "Supply order notifications",
      "Basic sales and supply reports",
      "Standard supplier support",
    ],
    isActive: true,
  },
  {
    slug: "growth",
    name: "Growth",
    eyebrow: "Recommended",
    description: "For growing suppliers with larger catalogues.",
    monthlyPrice: 999,
    yearlyPrice: 9590,
    currency: "INR",
    limits: { products: 200, imagesPerProduct: 10 },
    features: {
      advancedInventory: true,
      analytics: true,
      priorityApproval: true,
      dedicatedSupport: false,
      accountManager: false,
      apiIntegration: "No",
    },
    featureList: [
      "Up to 200 product listings",
      "Priority product approval",
      "Advanced inventory management",
      "Supply order tracking",
      "Advanced business analytics",
      "Product performance reports",
      "Priority supplier support",
    ],
    isActive: true,
  },
  {
    slug: "premium",
    name: "Premium",
    eyebrow: "Advanced",
    description: "For large-scale suppliers and distributors.",
    monthlyPrice: 1999,
    yearlyPrice: 19190,
    currency: "INR",
    limits: { products: 500, imagesPerProduct: 15 },
    features: {
      advancedInventory: true,
      analytics: true,
      priorityApproval: true,
      dedicatedSupport: true,
      accountManager: true,
      apiIntegration: "Optional",
    },
    featureList: [
      "Up to 500 product listings",
      "Priority product approval",
      "Advanced inventory and supply management",
      "Detailed procurement analytics",
      "Dedicated account manager",
      "Priority support",
      "Business performance reports",
      "Early access to new supplier features",
    ],
    isActive: true,
  },
];

let plansSeeded = false;
export async function ensureDefaultSubscriptionPlans() {
  if (plansSeeded) return;
  const count = await SubscriptionPlan.countDocuments();
  if (count === 0) {
    await SubscriptionPlan.insertMany(DEFAULT_PLANS);
  }
  plansSeeded = true;
}

function addPeriod(startDate, billingCycle) {
  const end = new Date(startDate);
  end.setDate(end.getDate() + (billingCycle === "yearly" ? 365 : 30));
  return end;
}

async function syncBusinessProfileSubscription(vendorId, { userId, planSlug, billingCycle, status, amount, orderId, paymentId, start, end }) {
  if (!vendorId) return;
  const profileStatus = status === "active" ? "active" : status === "cancelled" ? "cancelled" : "inactive";
  const updatedVendor = await Vendor.findByIdAndUpdate(
    vendorId,
    {
      $set: {
        subscriptionPlan: planSlug || "",
        billingCycle: billingCycle || "",
        subscriptionStatus: profileStatus,
        ...(typeof amount === "number" ? { subscriptionAmount: amount } : {}),
        ...(orderId ? { subscriptionOrderId: orderId } : {}),
        ...(paymentId ? { subscriptionPaymentId: paymentId } : {}),
        ...(start ? { subscriptionStartedAt: start } : {}),
        ...(end ? { subscriptionExpiresAt: end } : {}),
      },
    },
    { new: true }
  ).lean();

  const resolvedUserId = userId || updatedVendor?.userId;
  if (profileStatus === "active" && resolvedUserId) {
    await User.findOneAndUpdate(
      { _id: resolvedUserId, role: "user" },
      { $set: { role: "vendor" } }
    );
  }
}

/**
 * GET /subscriptions/plans
 */
export async function getSubscriptionPlans(req, res) {
  try {
    await ensureDefaultSubscriptionPlans();
    const plans = await SubscriptionPlan.find({ isActive: true })
      .sort({ monthlyPrice: 1 })
      .lean();
    return res.status(200).json({ success: true, plans });
  } catch (error) {
    console.error("getSubscriptionPlans error:", error);
    return res.status(500).json({ success: false, error: "Failed to load subscription plans" });
  }
}

/**
 * GET /subscriptions/my
 */
export async function getMySubscription(req, res) {
  try {
    const profile = await Vendor.findOne({ userId: req.user._id }).lean();
    if (!profile) {
      return res.status(200).json({ success: true, subscription: null, payments: [] });
    }

    const subscription = await VendorSubscription.findOne({ vendorId: profile._id })
      .sort({ createdAt: -1 })
      .populate("planId")
      .lean();

    const payments = subscription
      ? await SubscriptionPayment.find({ subscriptionId: subscription._id })
          .sort({ createdAt: -1 })
          .limit(20)
          .lean()
      : [];

    return res.status(200).json({ success: true, subscription, payments });
  } catch (error) {
    console.error("getMySubscription error:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch subscription" });
  }
}

/**
 * POST /subscriptions/initiate
 * Security: Fetches plan pricing strictly from DB; never trusts frontend price.
 */
export async function initiateVendorSubscription(req, res) {
  try {
    await ensureDefaultSubscriptionPlans();
    const { planSlug, billingCycle = "monthly" } = req.body || {};
    const slug = String(planSlug || "").toLowerCase().trim();
    const cycle = billingCycle === "yearly" ? "yearly" : "monthly";

    const plan = await SubscriptionPlan.findOne({ slug, isActive: true }).lean();
    if (!plan) {
      return res.status(400).json({ success: false, error: "Invalid or inactive subscription plan." });
    }

    const profile = await Vendor.findOne({ userId: req.user._id });
    if (!profile) {
      return res.status(404).json({ success: false, error: "Please complete business registration first." });
    }
    if (profile.verificationStatus !== "approved") {
      return res.status(403).json({
        success: false,
        error: "Your supplier application must be approved by an admin before subscribing.",
      });
    }

    const amountInINR = cycle === "yearly" ? plan.yearlyPrice : plan.monthlyPrice;
    const amountInPaise = Math.round(amountInINR * 100);

    // Create pending subscription record first
    const pendingSub = await VendorSubscription.create({
      vendorId: profile._id,
      userId: req.user._id,
      planId: plan._id,
      planSlug: plan.slug,
      billingCycle: cycle,
      status: "pending",
      cancelAtPeriodEnd: false,
    });

    const keyId = process.env.RAZORPAY_KEY_ID || "";
    const keySecret = process.env.RAZORPAY_KEY_SECRET || "";
    const rzpPlanId = cycle === "yearly" ? plan.razorpayPlanIdYearly : plan.razorpayPlanIdMonthly;

    if (!keyId || !keySecret) {
      const mockOrderId = `order_mock_sub_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      pendingSub.razorpayOrderId = mockOrderId;
      await pendingSub.save();

      return res.status(200).json({
        success: true,
        subscriptionId: pendingSub._id,
        orderId: mockOrderId,
        amountInPaise,
        amountInINR,
        currency: plan.currency || "INR",
        keyId: "rzp_test_mock_key",
        plan: { slug: plan.slug, name: plan.name },
        billingCycle: cycle,
        isMock: true,
      });
    }

    const basicAuth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");

    // Prefer Razorpay Subscriptions API if plan IDs are configured; otherwise create Razorpay Order using DB price
    if (rzpPlanId) {
      const subRes = await fetch("https://api.razorpay.com/v1/subscriptions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Basic ${basicAuth}`,
        },
        body: JSON.stringify({
          plan_id: rzpPlanId,
          total_count: cycle === "yearly" ? 5 : 60,
          quantity: 1,
          notes: {
            vendorId: profile._id.toString(),
            subscriptionId: pendingSub._id.toString(),
            planSlug: plan.slug,
            billingCycle: cycle,
          },
        }),
      });
      const rzpSub = await subRes.json();
      if (!subRes.ok || !rzpSub?.id) {
        return res.status(502).json({
          success: false,
          error: rzpSub?.error?.description || "Failed to create Razorpay subscription.",
        });
      }
      pendingSub.razorpaySubscriptionId = rzpSub.id;
      await pendingSub.save();

      return res.status(200).json({
        success: true,
        subscriptionId: pendingSub._id,
        razorpaySubscriptionId: rzpSub.id,
        amountInPaise,
        amountInINR,
        currency: plan.currency || "INR",
        keyId,
        plan: { slug: plan.slug, name: plan.name },
        billingCycle: cycle,
        isMock: false,
      });
    }

    const orderRes = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${basicAuth}`,
      },
      body: JSON.stringify({
        amount: amountInPaise,
        currency: plan.currency || "INR",
        receipt: `sub_${pendingSub._id.toString().slice(-10)}`,
        notes: {
          vendorId: profile._id.toString(),
          subscriptionId: pendingSub._id.toString(),
          planSlug: plan.slug,
          billingCycle: cycle,
        },
      }),
    });
    const rzpOrder = await orderRes.json();
    if (!orderRes.ok || !rzpOrder?.id) {
      return res.status(502).json({
        success: false,
        error: rzpOrder?.error?.description || "Failed to create Razorpay payment order.",
      });
    }

    pendingSub.razorpayOrderId = rzpOrder.id;
    await pendingSub.save();

    return res.status(200).json({
      success: true,
      subscriptionId: pendingSub._id,
      orderId: rzpOrder.id,
      amountInPaise,
      amountInINR,
      currency: plan.currency || "INR",
      keyId,
      plan: { slug: plan.slug, name: plan.name },
      billingCycle: cycle,
      isMock: false,
    });
  } catch (error) {
    console.error("initiateVendorSubscription error:", error);
    return res.status(500).json({ success: false, error: "Failed to initiate subscription" });
  }
}

/**
 * POST /subscriptions/verify
 * Verifies Razorpay signature on the backend and records payment idempotently.
 */
export async function verifyVendorSubscriptionPayment(req, res) {
  try {
    const {
      subscriptionId,
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_subscription_id,
      razorpay_signature,
    } = req.body || {};

    const sub = await VendorSubscription.findOne({
      _id: subscriptionId,
      userId: req.user._id,
    }).populate("planId");

    if (!sub) {
      return res.status(404).json({ success: false, error: "Subscription record not found." });
    }

    const keySecret = process.env.RAZORPAY_KEY_SECRET || "";
    const isMock = String(razorpay_order_id || sub.razorpayOrderId || "").startsWith("order_mock_");

    if (keySecret && !isMock) {
      const payloadToSign = razorpay_subscription_id
        ? `${razorpay_payment_id}|${razorpay_subscription_id}`
        : `${razorpay_payment_id}|${razorpay_order_id}`;

      const expectedSig = crypto
        .createHmac("sha256", keySecret)
        .update(payloadToSign)
        .digest("hex");

      if (expectedSig !== razorpay_signature) {
        return res.status(400).json({ success: false, error: "Invalid payment signature." });
      }
    }

    const amountInINR =
      sub.billingCycle === "yearly" ? sub.planId.yearlyPrice : sub.planId.monthlyPrice;

    // Idempotent payment record
    const paymentId = razorpay_payment_id || `pay_mock_${Date.now()}`;
    const existingPayment = await SubscriptionPayment.findOne({ razorpayPaymentId: paymentId });
    if (!existingPayment) {
      await SubscriptionPayment.create({
        vendorId: sub.vendorId,
        subscriptionId: sub._id,
        razorpayPaymentId: paymentId,
        razorpayOrderId: razorpay_order_id || sub.razorpayOrderId || "",
        amount: amountInINR,
        currency: sub.planId.currency || "INR",
        status: "captured",
        paidAt: new Date(),
      });
    }

    const now = new Date();
    const periodEnd = addPeriod(now, sub.billingCycle);

    sub.status = "active";
    sub.currentPeriodStart = now;
    sub.currentPeriodEnd = periodEnd;
    await sub.save();

    await syncBusinessProfileSubscription(sub.vendorId, {
      userId: sub.userId,
      planSlug: sub.planSlug,
      billingCycle: sub.billingCycle,
      status: "active",
      amount: amountInINR,
      orderId: razorpay_order_id || sub.razorpayOrderId,
      paymentId,
      start: now,
      end: periodEnd,
    });

    return res.status(200).json({
      success: true,
      status: sub.status,
      subscription: sub,
    });
  } catch (error) {
    console.error("verifyVendorSubscriptionPayment error:", error);
    return res.status(500).json({ success: false, error: "Failed to verify subscription payment" });
  }
}

/**
 * POST /subscriptions/cancel
 * Sets cancelAtPeriodEnd = true; keeps access until currentPeriodEnd.
 */
export async function cancelVendorSubscription(req, res) {
  try {
    const sub = await VendorSubscription.findOne({
      userId: req.user._id,
      status: { $in: ["active", "past_due", "authenticated"] },
    }).sort({ createdAt: -1 });

    if (!sub) {
      return res.status(404).json({ success: false, error: "No active subscription found." });
    }

    sub.cancelAtPeriodEnd = true;
    await sub.save();

    return res.status(200).json({
      success: true,
      message: "Subscription will remain active until the end of your current billing period.",
      subscription: sub,
    });
  } catch (error) {
    console.error("cancelVendorSubscription error:", error);
    return res.status(500).json({ success: false, error: "Failed to cancel subscription" });
  }
}

/**
 * POST /webhooks/razorpay-subscription
 * Authoritative, idempotent webhook handler for Razorpay subscription lifecycle events.
 */
export async function handleRazorpaySubscriptionWebhook(req, res) {
  try {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || "";
    const signature = req.headers["x-razorpay-signature"];

    if (webhookSecret) {
      if (!signature || !req.rawBody) {
        return res.status(400).json({ error: "Missing webhook signature or body" });
      }
      const expected = crypto
        .createHmac("sha256", webhookSecret)
        .update(req.rawBody)
        .digest("hex");
      if (expected !== signature) {
        return res.status(401).json({ error: "Invalid webhook signature" });
      }
    }

    const event = req.body || {};
    const eventName = event.event || "";
    const eventId = req.headers["x-razorpay-event-id"] || "";

    const rzpSubEntity = event.payload?.subscription?.entity;
    const rzpPaymentEntity = event.payload?.payment?.entity;
    const rzpSubId = rzpSubEntity?.id || rzpPaymentEntity?.subscription_id || "";
    const rzpOrderId = rzpPaymentEntity?.order_id || "";
    const rzpPaymentId = rzpPaymentEntity?.id || "";

    // Idempotency check by eventId
    if (eventId) {
      const seen = await SubscriptionPayment.findOne({ razorpayEventId: eventId }).lean();
      if (seen) {
        return res.status(200).json({ status: "ok", idempotent: true });
      }
    }

    const sub = await VendorSubscription.findOne({
      $or: [
        ...(rzpSubId ? [{ razorpaySubscriptionId: rzpSubId }] : []),
        ...(rzpOrderId ? [{ razorpayOrderId: rzpOrderId }] : []),
        ...(rzpSubEntity?.notes?.subscriptionId ? [{ _id: rzpSubEntity.notes.subscriptionId }] : []),
      ],
    }).populate("planId");

    if (!sub) {
      return res.status(200).json({ status: "ignored", reason: "Subscription not matched" });
    }

    const now = new Date();
    const periodEnd = addPeriod(now, sub.billingCycle);
    const amountInINR = rzpPaymentEntity?.amount
      ? Math.round(rzpPaymentEntity.amount / 100)
      : sub.billingCycle === "yearly"
        ? sub.planId?.yearlyPrice || 0
        : sub.planId?.monthlyPrice || 0;

    if (
      eventName === "subscription.activated" ||
      eventName === "subscription.charged" ||
      eventName === "payment.captured"
    ) {
      sub.status = "active";
      sub.currentPeriodStart = now;
      sub.currentPeriodEnd = periodEnd;
      await sub.save();

      if (rzpPaymentId) {
        await SubscriptionPayment.findOneAndUpdate(
          { razorpayPaymentId: rzpPaymentId },
          {
            $setOnInsert: {
              vendorId: sub.vendorId,
              subscriptionId: sub._id,
              razorpayPaymentId: rzpPaymentId,
              razorpayOrderId: rzpOrderId,
              razorpayEventId: eventId,
              amount: amountInINR,
              currency: "INR",
              status: "captured",
              paidAt: now,
            },
          },
          { upsert: true }
        );
      }

      await syncBusinessProfileSubscription(sub.vendorId, {
        userId: sub.userId,
        planSlug: sub.planSlug,
        billingCycle: sub.billingCycle,
        status: "active",
        amount: amountInINR,
        orderId: rzpOrderId,
        paymentId: rzpPaymentId,
        start: now,
        end: periodEnd,
      });
    } else if (
      eventName === "subscription.pending" ||
      eventName === "subscription.halted" ||
      eventName === "payment.failed"
    ) {
      sub.status = "past_due";
      await sub.save();
    } else if (eventName === "subscription.cancelled") {
      sub.cancelAtPeriodEnd = true;
      await sub.save();
    } else if (eventName === "subscription.completed") {
      sub.status = "expired";
      await sub.save();
      await syncBusinessProfileSubscription(sub.vendorId, {
        planSlug: sub.planSlug,
        billingCycle: sub.billingCycle,
        status: "inactive",
      });
    }

    return res.status(200).json({ status: "ok" });
  } catch (error) {
    console.error("handleRazorpaySubscriptionWebhook error:", error);
    return res.status(500).json({ error: "Webhook processing failed" });
  }
}
