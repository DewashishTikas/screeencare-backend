import crypto from "node:crypto";
import BusinessProfile from "../models/businessProfileModel.js";
import Vendor from "../models/vendorModel.js";
import VendorVerification from "../models/vendorVerificationModel.js";
import Session from "../models/sessionModel.js";

const VENDOR_PLAN_MONTHLY_PRICES = {
  basic: 999,
  starter: 999,
  growth: 2499,
  enterprise: 5999,
  premium: 5999,
};

function computeSubscriptionAmountInINR(plan, billingCycle) {
  const monthly = VENDOR_PLAN_MONTHLY_PRICES[plan];
  if (!monthly) return null;
  if (billingCycle === "yearly") {
    return Math.round(monthly * 12 * 0.9); // 10% off yearly
  }
  return monthly;
}

async function resolveOptionalUserId(req) {
  try {
    const rawSid = req.signedCookies?.sid;
    if (!rawSid) return null;
    const sid = Buffer.from(rawSid, "base64url").toString();
    if (!sid) return null;
    const session = await Session.findById(sid).lean();
    return session?.userId || null;
  } catch {
    return null;
  }
}

/**
 * POST /business/profile
 * Stores or updates basic business information in MongoDB.
 */
export async function saveBusinessProfile(req, res) {
  try {
    const {
      shopName,
      contactPerson,
      mobileNumber,
      whatsappNumber,
      gstNumber = "",
      shopAddress = "",
      city = "",
      state = "",
      pincode = "",
    } = req.body || {};

    if (
      !shopName?.trim() ||
      !contactPerson?.trim() ||
      !mobileNumber?.trim() ||
      !whatsappNumber?.trim()
    ) {
      return res.status(400).json({
        success: false,
        error: "Shop name, contact person, mobile number, and WhatsApp number are required",
      });
    }

    const userId = req.user?._id || (await resolveOptionalUserId(req));

    const payload = {
      userId,
      shopName: shopName.trim(),
      contactPerson: contactPerson.trim(),
      mobileNumber: mobileNumber.trim(),
      whatsappNumber: whatsappNumber.trim(),
      gstNumber: (gstNumber || "").trim().toUpperCase(),
      shopAddress: shopAddress.trim(),
      city: city.trim(),
      state: state.trim(),
      pincode: pincode.trim(),
    };

    const filter = userId
      ? { userId }
      : { mobileNumber: payload.mobileNumber, shopName: payload.shopName };

    const profile = await BusinessProfile.findOneAndUpdate(
      filter,
      { $set: payload },
      { new: true, upsert: true, runValidators: true }
    );

    return res.status(200).json({
      success: true,
      message: "Business information saved",
      data: profile,
    });
  } catch (error) {
    console.error("Error in saveBusinessProfile:", error);
    return res.status(500).json({
      success: false,
      error: error.message || "Failed to save business information",
    });
  }
}

/**
 * GET /business/profile
 * Returns the logged-in user's saved business profile if available.
 */
export async function getBusinessProfile(req, res) {
  try {
    const userId = req.user?._id || (await resolveOptionalUserId(req));
    if (!userId) {
      return res.status(200).json({ success: true, data: null });
    }
    const profile = await BusinessProfile.findOne({ userId }).sort({ updatedAt: -1 }).lean();
    return res.status(200).json({ success: true, data: profile || null });
  } catch (error) {
    console.error("Error in getBusinessProfile:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch business profile" });
  }
}

/**
 * GET /business/vendor-status
 * Authenticated endpoint returning the current user's vendor registration & subscription status.
 */
export async function getVendorStatus(req, res) {
  try {
    const profile = await Vendor.findOne({ userId: req.user._id }).lean();
    return res.status(200).json({
      success: true,
      registered: Boolean(profile),
      profile: profile || null,
    });
  } catch (error) {
    console.error("Error in getVendorStatus:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch vendor status" });
  }
}

/**
 * POST /business/register
 * Step 2: Authenticated vendor registration stored in dedicated Vendor collection.
 */
export async function registerVendor(req, res) {
  try {
    const {
      businessName,
      shopName,
      ownerName,
      contactPerson,
      businessType,
      gstNumber = "",
      businessEmail,
      mobileNumber,
      shopAddress,
      city,
      pincode,
      documentName = "",
      documentData = "",
    } = req.body || {};

    const resolvedBusinessName = (businessName || shopName || "").trim();
    const resolvedOwnerName = (ownerName || contactPerson || "").trim();

    if (
      !resolvedBusinessName ||
      !resolvedOwnerName ||
      !businessType?.trim() ||
      !businessEmail?.trim() ||
      !mobileNumber?.trim() ||
      !shopAddress?.trim() ||
      !city?.trim() ||
      !pincode?.trim()
    ) {
      return res.status(400).json({
        success: false,
        error: "Please fill in all required business, contact, and address fields.",
      });
    }

    if (documentData && String(documentData).length > 7_200_000) {
      return res.status(400).json({
        success: false,
        error: "Uploaded proof document is too large. Please keep it under 5 MB.",
      });
    }

    const existing = await Vendor.findOne({ userId: req.user._id });
    const updatePayload = {
      userId: req.user._id,
      businessName: resolvedBusinessName,
      ownerName: resolvedOwnerName,
      businessType: businessType.trim(),
      gstNumber: (gstNumber || "").trim().toUpperCase(),
      businessEmail: businessEmail.trim().toLowerCase(),
      mobileNumber: mobileNumber.trim(),
      shopAddress: shopAddress.trim(),
      city: city.trim(),
      pincode: pincode.trim(),
      documentName: (documentName || "").trim(),
      documentData: documentData || existing?.documentData || "",
      verificationStatus: "pending",
      rejectionReason: "",
      verificationChecklist: {
        businessVerified: false,
        addressVerified: false,
        documentVerified: false,
      },
    };

    const profile = await Vendor.findOneAndUpdate(
      { userId: req.user._id },
      { $set: updatePayload },
      { new: true, upsert: true, runValidators: true }
    ).lean();

    return res.status(201).json({
      success: true,
      message: "Business registration submitted for verification and admin approval.",
      profile,
    });
  } catch (error) {
    console.error("Error in registerVendor:", error);
    return res.status(500).json({
      success: false,
      error: error.message || "Failed to submit business registration",
    });
  }
}

/**
 * POST /business/subscription/create-order
 * Step 5: Creates a Razorpay order for an approved vendor's subscription plan.
 */
export async function createVendorSubscriptionOrder(req, res) {
  try {
    const { plan, billingCycle = "monthly" } = req.body || {};
    const normalizedPlan = String(plan || "").toLowerCase().trim();
    const normalizedCycle = billingCycle === "yearly" ? "yearly" : "monthly";

    const amountInINR = computeSubscriptionAmountInINR(normalizedPlan, normalizedCycle);
    if (!amountInINR) {
      return res.status(400).json({ success: false, error: "Invalid subscription plan selected." });
    }

    const profile = await BusinessProfile.findOne({ userId: req.user._id });
    if (!profile) {
      return res.status(404).json({ success: false, error: "Please complete business registration first." });
    }
    if (profile.verificationStatus !== "approved") {
      return res.status(403).json({
        success: false,
        error: "Your business application must be approved by an admin before subscribing.",
      });
    }

    const amountInPaise = amountInINR * 100;
    const keyId = process.env.RAZORPAY_KEY_ID || "";
    const keySecret = process.env.RAZORPAY_KEY_SECRET || "";
    const receipt = `vendor_sub_${profile._id.toString().slice(-8)}_${Date.now()}`;

    let gatewayOrder;
    if (!keyId || !keySecret) {
      gatewayOrder = {
        id: `order_mock_sub_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        amount: amountInPaise,
        currency: "INR",
        receipt,
      };
    } else {
      const basicAuth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
      const rzpRes = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Basic ${basicAuth}`,
        },
        body: JSON.stringify({
          amount: amountInPaise,
          currency: "INR",
          receipt,
          notes: {
            userId: req.user._id.toString(),
            plan: normalizedPlan,
            billingCycle: normalizedCycle,
          },
        }),
      });
      gatewayOrder = await rzpRes.json();
      if (!rzpRes.ok || !gatewayOrder?.id) {
        return res.status(502).json({
          success: false,
          error: gatewayOrder?.error?.description || "Failed to create Razorpay subscription order.",
        });
      }
    }

    profile.subscriptionOrderId = gatewayOrder.id;
    profile.subscriptionAmount = amountInINR;
    await profile.save();

    return res.status(200).json({
      success: true,
      orderId: gatewayOrder.id,
      amountInPaise,
      amountInINR,
      currency: "INR",
      keyId: keyId || "rzp_test_mock_key",
      plan: normalizedPlan,
      billingCycle: normalizedCycle,
      isMock: !keyId || !keySecret,
    });
  } catch (error) {
    console.error("Error in createVendorSubscriptionOrder:", error);
    return res.status(500).json({ success: false, error: "Failed to initiate subscription payment" });
  }
}

/**
 * POST /business/subscription/verify
 * Step 5 -> 6: Verifies Razorpay subscription payment and activates Vendor Dashboard.
 */
export async function verifyVendorSubscription(req, res) {
  try {
    const {
      plan,
      billingCycle = "monthly",
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = req.body || {};

    const normalizedPlan = String(plan || "").toLowerCase().trim();
    const normalizedCycle = billingCycle === "yearly" ? "yearly" : "monthly";
    const amountInINR = computeSubscriptionAmountInINR(normalizedPlan, normalizedCycle);
    if (!amountInINR) {
      return res.status(400).json({ success: false, error: "Invalid subscription plan." });
    }

    const profile = await BusinessProfile.findOne({ userId: req.user._id });
    if (!profile || profile.verificationStatus !== "approved") {
      return res.status(403).json({ success: false, error: "Business is not approved for subscription." });
    }

    const keySecret = process.env.RAZORPAY_KEY_SECRET || "";
    const isMockOrder = String(razorpay_order_id || "").startsWith("order_mock_");
    if (keySecret && !isMockOrder) {
      const expected = crypto
        .createHmac("sha256", keySecret)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest("hex");
      if (expected !== razorpay_signature) {
        return res.status(400).json({ success: false, error: "Payment signature verification failed." });
      }
    }

    const now = new Date();
    const expiresAt = new Date(now);
    expiresAt.setDate(expiresAt.getDate() + (normalizedCycle === "yearly" ? 365 : 30));

    profile.subscriptionPlan = normalizedPlan;
    profile.billingCycle = normalizedCycle;
    profile.subscriptionStatus = "active";
    profile.subscriptionAmount = amountInINR;
    profile.subscriptionOrderId = razorpay_order_id || profile.subscriptionOrderId;
    profile.subscriptionPaymentId = razorpay_payment_id || `pay_mock_${Date.now()}`;
    profile.subscriptionStartedAt = now;
    profile.subscriptionExpiresAt = expiresAt;
    await profile.save();

    return res.status(200).json({
      success: true,
      message: "Subscription activated! Welcome to your ApexGuard Vendor Dashboard.",
      profile,
    });
  } catch (error) {
    console.error("Error in verifyVendorSubscription:", error);
    return res.status(500).json({ success: false, error: "Failed to verify subscription payment" });
  }
}

/**
 * GET /admin/vendors
 * Admin list of all vendor registrations.
 */
export async function getAdminVendors(req, res) {
  try {
    const { status } = req.query;
    const filter = {};
    if (status && status !== "all") {
      filter.verificationStatus = String(status);
    }
    const vendors = await Vendor.find(filter)
      .populate("userId", "name email role")
      .sort({ createdAt: -1 })
      .lean();

    const vendorIds = vendors.map((v) => v._id);
    const verifications = vendorIds.length
      ? await VendorVerification.find({ vendorId: { $in: vendorIds } })
          .sort({ createdAt: -1 })
          .lean()
      : [];

    const latestVerificationByVendor = new Map();
    for (const ver of verifications) {
      const key = ver.vendorId.toString();
      if (!latestVerificationByVendor.has(key)) {
        latestVerificationByVendor.set(key, ver);
      }
    }

    const enrichedVendors = vendors.map((v) => {
      const ver = latestVerificationByVendor.get(v._id.toString());
      const docs =
        ver?.documents?.length > 0
          ? ver.documents
          : v.documentData
            ? [{ name: v.documentName || "Business Proof", type: "business_proof", urlOrData: v.documentData }]
            : [];
      return {
        ...v,
        documents: docs,
        verificationRecord: ver || null,
      };
    });

    return res.status(200).json({ success: true, vendors: enrichedVendors });
  } catch (error) {
    console.error("Error in getAdminVendors:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch vendor applications" });
  }
}

/**
 * PATCH /admin/vendors/:id/review
 * Step 3 & 4: Admin verification checklist update + approve/reject decision.
 */
export async function reviewAdminVendor(req, res) {
  try {
    const { id } = req.params;
    const {
      verificationStatus,
      rejectionReason = "",
      requestedDocuments = "",
      adminNotes = "",
      verificationChecklist,
    } = req.body || {};

    const canonical = verificationStatus ? String(verificationStatus).toUpperCase() : "";
    const allowed = [
      "NOT_SUBMITTED",
      "PENDING",
      "UNDER_REVIEW",
      "APPROVED",
      "REJECTED",
      "RESUBMISSION_REQUIRED",
    ];
    if (verificationStatus && !allowed.includes(canonical)) {
      return res.status(400).json({ success: false, error: "Invalid verification status" });
    }

    const update = {
      reviewedBy: req.user._id,
      reviewedAt: new Date(),
    };
    if (typeof adminNotes === "string") {
      update.adminNotes = adminNotes.trim();
    }
    if (canonical) {
      update.verificationStatus = canonical;
      update.rejectionReason =
        canonical === "REJECTED" || canonical === "RESUBMISSION_REQUIRED"
          ? String(rejectionReason || "").trim()
          : "";
      if (canonical === "APPROVED") {
        update.onboardingStatus = "VERIFIED";
        update.verificationChecklist = {
          businessVerified: true,
          addressVerified: true,
          documentVerified: true,
        };
      } else if (canonical === "PENDING" || canonical === "UNDER_REVIEW") {
        update.onboardingStatus = "VERIFICATION_PENDING";
      }
    }
    if (verificationChecklist && typeof verificationChecklist === "object") {
      update.verificationChecklist = {
        businessVerified: Boolean(verificationChecklist.businessVerified),
        addressVerified: Boolean(verificationChecklist.addressVerified),
        documentVerified: Boolean(verificationChecklist.documentVerified),
      };
    }

    const vendor = await Vendor.findByIdAndUpdate(
      id,
      { $set: update },
      { new: true }
    )
      .populate("userId", "name email role")
      .lean();

    if (!vendor) {
      return res.status(404).json({ success: false, error: "Vendor application not found" });
    }

    // Sync latest VendorVerification record if present
    if (canonical || typeof adminNotes === "string" || typeof requestedDocuments === "string") {
      await VendorVerification.findOneAndUpdate(
        { vendorId: vendor._id },
        {
          $set: {
            ...(canonical ? { status: canonical } : {}),
            reviewedAt: new Date(),
            reviewedBy: req.user._id,
            ...(typeof adminNotes === "string" ? { adminNotes: adminNotes.trim() } : {}),
            ...(typeof requestedDocuments === "string"
              ? { requestedDocuments: requestedDocuments.trim() }
              : {}),
            ...(canonical === "REJECTED" || canonical === "RESUBMISSION_REQUIRED"
              ? { rejectionReason: String(rejectionReason || "").trim() }
              : {}),
          },
        },
        { sort: { createdAt: -1 } }
      );
    }

    return res.status(200).json({ success: true, vendor });
  } catch (error) {
    console.error("Error in reviewAdminVendor:", error);
    return res.status(500).json({ success: false, error: "Failed to update vendor review" });
  }
}

/**
 * POST /admin/vendors/:id/request-document
 * Admin requests a specific additional document with a detailed description from a vendor.
 */
export async function requestVendorDocument(req, res) {
  try {
    const { id } = req.params;
    const { documentName, description } = req.body || {};

    if (!documentName?.trim() || !description?.trim()) {
      return res.status(400).json({
        success: false,
        error: "Both document name and description/reason are required.",
      });
    }

    const vendor = await Vendor.findById(id);
    if (!vendor) {
      return res.status(404).json({ success: false, error: "Vendor not found" });
    }

    let verification = await VendorVerification.findOne({ vendorId: vendor._id }).sort({ createdAt: -1 });
    if (!verification) {
      verification = new VendorVerification({
        vendorId: vendor._id,
        documents: vendor.documentData
          ? [{ name: vendor.documentName || "Business Proof", type: "business_proof", urlOrData: vendor.documentData }]
          : [],
        status: "RESUBMISSION_REQUIRED",
        submittedAt: vendor.createdAt || new Date(),
      });
    }

    verification.documentRequests.push({
      documentName: documentName.trim(),
      description: description.trim(),
      requestedBy: req.user._id,
      requestedAt: new Date(),
      status: "PENDING_SUBMISSION",
    });
    verification.status = "RESUBMISSION_REQUIRED";
    verification.requestedDocuments = documentName.trim();
    verification.rejectionReason = description.trim();
    verification.reviewedBy = req.user._id;
    verification.reviewedAt = new Date();
    await verification.save();

    vendor.verificationStatus = "RESUBMISSION_REQUIRED";
    vendor.rejectionReason = description.trim();
    vendor.reviewedBy = req.user._id;
    vendor.reviewedAt = new Date();
    await vendor.save();

    return res.status(201).json({
      success: true,
      vendor,
      verificationRecord: verification,
    });
  } catch (error) {
    console.error("Error in requestVendorDocument:", error);
    return res.status(500).json({ success: false, error: "Failed to request document" });
  }
}

/**
 * PATCH /admin/vendors/:id/document-requests/:requestId
 * Admin approves, rejects, or marks a submitted requested document under review.
 */
export async function reviewVendorDocumentRequest(req, res) {
  try {
    const { id, requestId } = req.params;
    const { status, reviewNote = "" } = req.body || {};
    const canonical = String(status || "").toUpperCase().trim();
    if (!["UNDER_REVIEW", "APPROVED", "REJECTED"].includes(canonical)) {
      return res.status(400).json({ success: false, error: "Invalid document request status." });
    }

    const verification = await VendorVerification.findOne({
      vendorId: id,
      "documentRequests._id": requestId,
    });
    if (!verification) {
      return res.status(404).json({ success: false, error: "Document request not found." });
    }

    const docReq = verification.documentRequests.id(requestId);
    if (!docReq) {
      return res.status(404).json({ success: false, error: "Document request not found." });
    }

    docReq.status = canonical;
    docReq.reviewedBy = req.user._id;
    docReq.reviewedAt = new Date();
    docReq.reviewNote = String(reviewNote || "").trim();
    await verification.save();

    return res.status(200).json({
      success: true,
      verificationRecord: verification,
    });
  } catch (error) {
    console.error("Error in reviewVendorDocumentRequest:", error);
    return res.status(500).json({ success: false, error: "Failed to review document request" });
  }
}
