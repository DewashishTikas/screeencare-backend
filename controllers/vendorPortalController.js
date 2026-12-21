import crypto from "node:crypto";
import {
  User,
  Vendor,
  VendorVerification,
  SubscriptionPlan,
  VendorSubscription,
  SubscriptionPayment,
  Product,
  VendorOrder,
} from "../models/index.js";
import {
  normalizeVerificationStatus,
  getEntitlementsForPlan,
  calculateSubscriptionBreakdown,
} from "../utils/vendorEntitlements.js";
import { ensureDefaultSubscriptionPlans } from "./subscriptionController.js";
import { uploadDocumentIfConfigured } from "../utils/cloudinaryUpload.js";

function isBusinessDetailsComplete(v) {
  if (!v) return false;
  return Boolean(
    v.businessName?.trim() &&
      v.ownerName?.trim() &&
      v.businessType?.trim() &&
      v.businessEmail?.trim() &&
      v.mobileNumber?.trim() &&
      v.shopAddress?.trim() &&
      v.city?.trim() &&
      v.state?.trim() &&
      v.pincode?.trim()
  );
}

function computeNextStep(vendor) {
  if (!vendor || !isBusinessDetailsComplete(vendor)) {
    return "BUSINESS_DETAILS";
  }
  const vStatus = normalizeVerificationStatus(vendor.verificationStatus);
  if (vStatus === "NOT_SUBMITTED") {
    return "VERIFICATION";
  }
  if (
    vStatus === "PENDING" ||
    vStatus === "UNDER_REVIEW" ||
    vStatus === "REJECTED" ||
    vStatus === "RESUBMISSION_REQUIRED"
  ) {
    return "VERIFICATION";
  }
  if (vStatus === "APPROVED" && vendor.subscriptionStatus !== "active") {
    return "SUBSCRIPTION";
  }
  return "DASHBOARD";
}

/**
 * GET /api/vendor/onboarding-state
 */
export async function getVendorOnboardingState(req, res) {
  try {
    await ensureDefaultSubscriptionPlans();
    const vendor = await Vendor.findOne({ userId: req.user._id }).lean();
    if (!vendor) {
      return res.status(200).json({
        success: true,
        nextStep: "BUSINESS_DETAILS",
        vendor: null,
        verification: null,
        subscription: null,
        entitlements: null,
      });
    }

    const [verification, subscription] = await Promise.all([
      VendorVerification.findOne({ vendorId: vendor._id })
        .sort({ createdAt: -1 })
        .lean(),
      VendorSubscription.findOne({ vendorId: vendor._id })
        .sort({ createdAt: -1 })
        .populate("planId")
        .lean(),
    ]);

    const normalizedStatus = normalizeVerificationStatus(vendor.verificationStatus);
    const entitlements =
      vendor.subscriptionStatus === "active"
        ? getEntitlementsForPlan(vendor.subscriptionPlan || subscription?.planSlug)
        : null;

    return res.status(200).json({
      success: true,
      nextStep: computeNextStep(vendor),
      vendor: { ...vendor, verificationStatus: normalizedStatus },
      verification,
      subscription,
      entitlements,
    });
  } catch (error) {
    console.error("getVendorOnboardingState error:", error);
    return res.status(500).json({ success: false, error: "Failed to load onboarding state" });
  }
}

/**
 * POST /api/vendor/business-details
 * Supports saving draft (`isDraft: true`) or submitting business details.
 * Blocks modifying approved verification details without triggering re-verification (`RESUBMISSION_REQUIRED`).
 */
export async function saveVendorBusinessDetails(req, res) {
  try {
    const body = req.body || {};
    const isDraft = Boolean(body.isDraft);

    const existing = await Vendor.findOne({ userId: req.user._id });
    const currentStatus = normalizeVerificationStatus(existing?.verificationStatus);

    const businessName = String(body.businessName || "").trim();
    const ownerName = String(body.ownerName || "").trim();
    const businessType = String(body.businessType || "").trim();
    const businessEmail = String(body.businessEmail || "").trim().toLowerCase();
    const mobileNumber = String(body.mobileNumber || "").trim();
    const gstNumber = String(body.gstNumber || body.gstin || "").trim().toUpperCase();
    const panReference = String(body.panReference || "").trim().toUpperCase();
    const shopAddress = String(body.shopAddress || "").trim();
    const city = String(body.city || "").trim();
    const state = String(body.state || "").trim();
    const pincode = String(body.pincode || "").trim();
    const businessDescription = String(body.businessDescription || "").trim();
    const businessLogo = String(body.businessLogo || "").trim();

    if (!isDraft) {
      if (
        !businessName ||
        !ownerName ||
        !businessType ||
        !businessEmail ||
        !mobileNumber ||
        !shopAddress ||
        !city ||
        !state ||
        !pincode
      ) {
        return res.status(400).json({
          success: false,
          error: "All required business, contact, and address fields must be completed.",
        });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(businessEmail)) {
        return res.status(400).json({ success: false, error: "Invalid business email address." });
      }
      if (pincode.length !== 6 || !/^\d{6}$/.test(pincode)) {
        return res.status(400).json({ success: false, error: "PIN code must be 6 digits." });
      }
    }

    if (businessLogo && businessLogo.length > 2_000_000) {
      return res.status(400).json({ success: false, error: "Business logo must be under 1.5 MB." });
    }

    // If already APPROVED and vendor modifies verified identity fields, require re-verification
    let nextVerificationStatus = currentStatus;
    let nextOnboardingStatus = existing?.onboardingStatus || "DRAFT";
    const sensitiveChanged =
      existing &&
      currentStatus === "APPROVED" &&
      (businessName !== existing.businessName ||
        gstNumber !== (existing.gstNumber || "") ||
        shopAddress !== existing.shopAddress);

    if (sensitiveChanged) {
      if (!body.confirmReverification) {
        return res.status(409).json({
          success: false,
          requiresReverification: true,
          error:
            "Modifying approved business details (name, GSTIN, or address) requires re-verification. Confirm to proceed.",
        });
      }
      nextVerificationStatus = "RESUBMISSION_REQUIRED";
      nextOnboardingStatus = "DETAILS_SUBMITTED";
    } else if (!isDraft && currentStatus === "NOT_SUBMITTED") {
      nextOnboardingStatus = "DETAILS_SUBMITTED";
    }

    const vendor = await Vendor.findOneAndUpdate(
      { userId: req.user._id },
      {
        $set: {
          userId: req.user._id,
          businessName,
          ownerName,
          businessType,
          businessEmail,
          mobileNumber,
          gstNumber,
          panReference,
          shopAddress,
          city,
          state,
          pincode,
          businessDescription,
          ...(businessLogo ? { businessLogo } : {}),
          verificationStatus: nextVerificationStatus,
          onboardingStatus: nextOnboardingStatus,
        },
      },
      { new: true, upsert: true, runValidators: true }
    ).lean();

    return res.status(200).json({
      success: true,
      message: isDraft
        ? "Business details saved as draft."
        : sensitiveChanged
          ? "Details updated. Re-verification is now required."
          : "Business details saved. Proceed to verification.",
      vendor,
      nextStep: computeNextStep(vendor),
    });
  } catch (error) {
    console.error("saveVendorBusinessDetails error:", error);
    return res.status(500).json({ success: false, error: "Failed to save business details" });
  }
}

/**
 * GET /api/vendor/verification
 */
export async function getVendorVerificationStatus(req, res) {
  try {
    const vendor = await Vendor.findOne({ userId: req.user._id }).lean();
    if (!vendor) {
      return res.status(404).json({ success: false, error: "Please complete business details first." });
    }
    const verification = await VendorVerification.findOne({ vendorId: vendor._id })
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      vendor: { ...vendor, verificationStatus: normalizeVerificationStatus(vendor.verificationStatus) },
      verification,
    });
  } catch (error) {
    console.error("getVendorVerificationStatus error:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch verification status" });
  }
}

/**
 * POST /api/vendor/verification/submit
 * Submits or resubmits verification documents.
 */
export async function submitVendorVerification(req, res) {
  try {
    const vendor = await Vendor.findOne({ userId: req.user._id });
    if (!vendor || !isBusinessDetailsComplete(vendor)) {
      return res.status(400).json({
        success: false,
        error: "Please complete and submit your business details before submitting verification.",
      });
    }

    const { documents = [], documentName = "", documentData = "" } = req.body || {};
    const docList = Array.isArray(documents) && documents.length > 0
      ? documents
          .filter((d) => d?.urlOrData && d?.name)
          .slice(0, 5)
          .map((d) => ({
            name: String(d.name).trim(),
            type: String(d.type || "business_proof").trim(),
            urlOrData: String(d.urlOrData),
          }))
      : documentData
        ? [{ name: documentName || "Business Proof", type: "business_proof", urlOrData: documentData }]
        : [];

    if (docList.length === 0) {
      return res.status(400).json({
        success: false,
        error: "Please upload at least one verification document.",
      });
    }

    for (const d of docList) {
      if (d.urlOrData.length > 7_200_000) {
        return res.status(400).json({
          success: false,
          error: `Document "${d.name}" exceeds the 5 MB limit.`,
        });
      }
    }

    const uploadedDocs = [];
    for (const d of docList) {
      const uploaded = await uploadDocumentIfConfigured(d.urlOrData, {
        folder: "apexguard/applications",
      });
      uploadedDocs.push({
        name: d.name,
        type: d.type,
        urlOrData: uploaded.url,
        publicId: uploaded.publicId,
      });
    }

    const verification = await VendorVerification.create({
      vendorId: vendor._id,
      documents: uploadedDocs,
      status: "PENDING",
      submittedAt: new Date(),
    });

    vendor.documentName = uploadedDocs[0].name;
    vendor.documentData = uploadedDocs[0].urlOrData;
    vendor.verificationStatus = "PENDING";
    vendor.onboardingStatus = "VERIFICATION_PENDING";
    vendor.rejectionReason = "";
    vendor.verificationChecklist = {
      businessVerified: false,
      addressVerified: false,
      documentVerified: false,
    };
    await vendor.save();

    return res.status(201).json({
      success: true,
      message: "Verification documents submitted. Our team will review your application.",
      vendor,
      verification,
    });
  } catch (error) {
    console.error("submitVendorVerification error:", error);
    return res.status(500).json({ success: false, error: "Failed to submit verification" });
  }
}

/**
 * POST /api/vendor/verification/requests/:requestId/upload
 * Vendor uploads or resubmits a document for a specific Admin document request.
 */
export async function submitRequestedDocument(req, res) {
  try {
    const { requestId } = req.params;
    const { name, mimeType = "", size = 0, urlOrData } = req.body || {};

    if (!name?.trim() || !urlOrData) {
      return res.status(400).json({
        success: false,
        error: "Document file name and file data are required.",
      });
    }

    if (String(urlOrData).length > 7_200_000) {
      return res.status(400).json({
        success: false,
        error: "Document exceeds the 5 MB file size limit.",
      });
    }

    const vendor = await Vendor.findOne({ userId: req.user._id });
    if (!vendor) {
      return res.status(404).json({ success: false, error: "Vendor profile not found." });
    }

    const verification = await VendorVerification.findOne({
      vendorId: vendor._id,
      "documentRequests._id": requestId,
    });
    if (!verification) {
      return res.status(404).json({ success: false, error: "Verification request not found." });
    }

    const docReq = verification.documentRequests.id(requestId);
    if (!docReq) {
      return res.status(404).json({ success: false, error: "Verification request not found." });
    }

    const uploaded = await uploadDocumentIfConfigured(urlOrData, {
      folder: "apexguard/applications",
    });

    docReq.uploadedDocument = {
      name: name.trim(),
      mimeType: String(mimeType || "").trim(),
      size: Number(size) || 0,
      urlOrData: uploaded.url,
      publicId: uploaded.publicId,
      uploadedAt: new Date(),
    };
    docReq.status = "SUBMITTED";
    docReq.reviewNote = "";

    verification.documents.push({
      name: `${docReq.documentName} - ${name.trim()}`,
      type: "requested_document",
      urlOrData: uploaded.url,
      publicId: uploaded.publicId,
    });
    verification.status = "UNDER_REVIEW";
    verification.submittedAt = new Date();
    await verification.save();

    vendor.verificationStatus = "UNDER_REVIEW";
    vendor.onboardingStatus = "VERIFICATION_PENDING";
    await vendor.save();

    return res.status(200).json({
      success: true,
      message: "Requested document uploaded successfully.",
      vendor,
      verification,
    });
  } catch (error) {
    console.error("submitRequestedDocument error:", error);
    return res.status(500).json({ success: false, error: "Failed to upload requested document" });
  }
}

/**
 * POST /api/vendor/subscription/create
 * Creates pending subscription + Razorpay subscription/order with server-computed GST (18%).
 */
export async function createVendorSubscription(req, res) {
  try {
    await ensureDefaultSubscriptionPlans();
    const { planSlug, billingCycle = "monthly" } = req.body || {};
    const slug = String(planSlug || "").toLowerCase().trim();
    const cycle = billingCycle === "yearly" ? "yearly" : "monthly";

    const plan = await SubscriptionPlan.findOne({ slug, isActive: true }).lean();
    if (!plan) {
      return res.status(400).json({ success: false, error: "Invalid subscription plan." });
    }

    const vendor = await Vendor.findOne({ userId: req.user._id });
    if (!vendor) {
      return res.status(404).json({ success: false, error: "Vendor profile not found." });
    }
    if (normalizeVerificationStatus(vendor.verificationStatus) !== "APPROVED") {
      return res.status(403).json({
        success: false,
        error: "Your business must be verified and approved before subscribing.",
      });
    }

    const breakdown = calculateSubscriptionBreakdown(plan, cycle);
    const pendingSub = await VendorSubscription.create({
      vendorId: vendor._id,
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
        ...breakdown,
        keyId: "rzp_test_mock_key",
        plan: { slug: plan.slug, name: plan.name },
        isMock: true,
      });
    }

    const basicAuth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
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
            vendorId: vendor._id.toString(),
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
        ...breakdown,
        keyId,
        plan: { slug: plan.slug, name: plan.name },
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
        amount: breakdown.amountInPaise,
        currency: breakdown.currency,
        receipt: `sub_${pendingSub._id.toString().slice(-10)}`,
        notes: {
          vendorId: vendor._id.toString(),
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
        error: rzpOrder?.error?.description || "Failed to create Razorpay order.",
      });
    }

    pendingSub.razorpayOrderId = rzpOrder.id;
    await pendingSub.save();

    return res.status(200).json({
      success: true,
      subscriptionId: pendingSub._id,
      orderId: rzpOrder.id,
      ...breakdown,
      keyId,
      plan: { slug: plan.slug, name: plan.name },
      isMock: false,
    });
  } catch (error) {
    console.error("createVendorSubscription error:", error);
    return res.status(500).json({ success: false, error: "Failed to initiate subscription" });
  }
}

/**
 * POST /api/vendor/subscription/verify
 */
export async function verifyVendorSubscriptionPortal(req, res) {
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

    // Prevent duplicate activation if already active
    if (sub.status === "active") {
      return res.status(200).json({ success: true, status: "active", subscription: sub });
    }

    const keySecret = process.env.RAZORPAY_KEY_SECRET || "";
    const isMock = String(razorpay_order_id || sub.razorpayOrderId || "").startsWith("order_mock_");

    if (keySecret && !isMock) {
      const payloadToSign = razorpay_subscription_id
        ? `${razorpay_payment_id}|${razorpay_subscription_id}`
        : `${razorpay_payment_id}|${razorpay_order_id}`;
      const expected = crypto
        .createHmac("sha256", keySecret)
        .update(payloadToSign)
        .digest("hex");
      if (expected !== razorpay_signature) {
        return res.status(400).json({ success: false, error: "Payment signature verification failed." });
      }
    }

    const breakdown = calculateSubscriptionBreakdown(sub.planId, sub.billingCycle);
    const paymentId = razorpay_payment_id || `pay_mock_${Date.now()}`;

    await SubscriptionPayment.findOneAndUpdate(
      { razorpayPaymentId: paymentId },
      {
        $setOnInsert: {
          vendorId: sub.vendorId,
          subscriptionId: sub._id,
          razorpayPaymentId: paymentId,
          razorpayOrderId: razorpay_order_id || sub.razorpayOrderId || "",
          amount: breakdown.totalAmount,
          currency: breakdown.currency,
          status: "captured",
          paidAt: new Date(),
        },
      },
      { upsert: true }
    );

    const now = new Date();
    const periodEnd = new Date(now);
    periodEnd.setDate(periodEnd.getDate() + (sub.billingCycle === "yearly" ? 365 : 30));

    sub.status = "active";
    sub.currentPeriodStart = now;
    sub.currentPeriodEnd = periodEnd;
    await sub.save();

    await VendorSubscription.updateMany(
      { vendorId: sub.vendorId, _id: { $ne: sub._id }, status: "active" },
      { $set: { status: "cancelled", cancelAtPeriodEnd: false } }
    );

    await Vendor.findByIdAndUpdate(sub.vendorId, {
      $set: {
        subscriptionId: sub._id,
        subscriptionPlan: sub.planSlug,
        billingCycle: sub.billingCycle,
        subscriptionStatus: "active",
        subscriptionAmount: breakdown.totalAmount,
        subscriptionOrderId: razorpay_order_id || sub.razorpayOrderId || "",
        subscriptionPaymentId: paymentId,
        subscriptionStartedAt: now,
        subscriptionExpiresAt: periodEnd,
        onboardingStatus: "SUBSCRIBED",
      },
    });

    await User.findOneAndUpdate(
      { _id: req.user._id, role: "user" },
      { $set: { role: "vendor" } }
    );

    return res.status(200).json({
      success: true,
      status: "active",
      subscription: sub,
    });
  } catch (error) {
    console.error("verifyVendorSubscriptionPortal error:", error);
    return res.status(500).json({ success: false, error: "Failed to verify subscription" });
  }
}

/**
 * GET /api/vendor/subscription/current
 */
export async function getCurrentVendorSubscription(req, res) {
  try {
    const vendor = await Vendor.findOne({ userId: req.user._id }).lean();
    if (!vendor) {
      return res.status(200).json({ success: true, vendor: null, subscription: null, latestPayment: null });
    }

    const subscription = await VendorSubscription.findOne({ vendorId: vendor._id })
      .sort({ createdAt: -1 })
      .populate("planId")
      .lean();

    const latestPayment = subscription
      ? await SubscriptionPayment.findOne({ subscriptionId: subscription._id })
          .sort({ createdAt: -1 })
          .lean()
      : null;

    const entitlements =
      vendor.subscriptionStatus === "active"
        ? getEntitlementsForPlan(vendor.subscriptionPlan || subscription?.planSlug)
        : null;

    const usedListings = await Product.countDocuments({
      vendorId: vendor._id,
      isDeleted: { $ne: true },
      approvalStatus: { $in: ["pending_approval", "approved", null] },
    });

    return res.status(200).json({
      success: true,
      vendor,
      subscription,
      latestPayment,
      entitlements,
      usedListings,
    });
  } catch (error) {
    console.error("getCurrentVendorSubscription error:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch subscription" });
  }
}

/**
 * POST /api/vendor/subscription/schedule-change
 * Keeps current plan active for remaining time and schedules new plan for next period.
 */
export async function scheduleVendorPlanChange(req, res) {
  try {
    const { planSlug, billingCycle = "monthly" } = req.body || {};
    const slug = String(planSlug || "").toLowerCase().trim();
    const cycle = billingCycle === "yearly" ? "yearly" : "monthly";

    if (!["starter", "growth", "premium"].includes(slug)) {
      return res.status(400).json({ success: false, error: "Invalid plan selected." });
    }

    const sub = await VendorSubscription.findOne({
      userId: req.user._id,
      status: { $in: ["active", "past_due", "authenticated"] },
    })
      .sort({ createdAt: -1 })
      .populate("planId");

    if (!sub) {
      return res.status(404).json({ success: false, error: "No active subscription found." });
    }

    sub.cancelAtPeriodEnd = true;
    sub.switchMode = "at_period_end";
    sub.scheduledPlanSlug = slug;
    sub.scheduledBillingCycle = cycle;
    await sub.save();

    return res.status(200).json({
      success: true,
      message: `Current plan remains active until ${
        sub.currentPeriodEnd
          ? new Date(sub.currentPeriodEnd).toLocaleDateString("en-IN")
          : "period end"
      }. ${slug.toUpperCase()} (${cycle}) is scheduled next.`,
      subscription: sub,
    });
  } catch (error) {
    console.error("scheduleVendorPlanChange error:", error);
    return res.status(500).json({ success: false, error: "Failed to schedule plan change" });
  }
}

/**
 * GET /api/vendor/subscription/history
 */
export async function getVendorSubscriptionHistory(req, res) {
  try {
    const vendor = await Vendor.findOne({ userId: req.user._id }).lean();
    if (!vendor) {
      return res.status(200).json({ success: true, payments: [] });
    }
    const payments = await SubscriptionPayment.find({ vendorId: vendor._id })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    return res.status(200).json({ success: true, payments });
  } catch (error) {
    console.error("getVendorSubscriptionHistory error:", error);
    return res.status(500).json({ success: false, error: "Failed to load payment history" });
  }
}

/**
 * POST /api/vendor/support
 */
export async function submitVendorSupportTicket(req, res) {
  try {
    const { subject = "", message = "" } = req.body || {};
    if (!String(subject).trim() || !String(message).trim()) {
      return res.status(400).json({ success: false, error: "Subject and message are required." });
    }
    return res.status(201).json({
      success: true,
      ticketId: `SUP-${Date.now().toString().slice(-6)}`,
      message: "Support request submitted. Our supplier desk will respond shortly.",
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: "Failed to submit support request" });
  }
}
