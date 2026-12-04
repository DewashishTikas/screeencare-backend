import BusinessProfile from "../models/businessProfileModel.js";
import Session from "../models/sessionModel.js";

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
