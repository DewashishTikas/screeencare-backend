import crypto from "node:crypto";
import bcrypt from "bcrypt";
import mongoose from "mongoose";
import TechnicianApplication from "../models/technicianApplicationModel.js";
import User from "../models/userModel.js";
import { sendTechnicianApplicationStatusWhatsApp } from "../utils/whatsappService.js";

/**
 * POST /technician-applications
 * Public endpoint for submitting a Technician application (Tempered Glass & Flip Cover)
 */
export async function submitTechnicianApplication(req, res) {
  try {
    const {
      fullName,
      email,
      phone,
      city,
      pincode = "",
      address = "",
      skills = [],
      experienceYears = 0,
      toolsAvailable = "",
      notes = "",
    } = req.body;

    if (!fullName || !String(fullName).trim()) {
      return res.status(400).json({ success: false, error: "Full name is required" });
    }
    if (!email || !String(email).trim()) {
      return res.status(400).json({ success: false, error: "Email address is required" });
    }
    if (!phone || !String(phone).trim()) {
      return res.status(400).json({ success: false, error: "WhatsApp / mobile number is required" });
    }
    if (!city || !String(city).trim()) {
      return res.status(400).json({ success: false, error: "City is required" });
    }

    const normalizedSkills = Array.isArray(skills)
      ? skills.filter((s) => s === "tempered_glass" || s === "flip_cover")
      : [];

    if (normalizedSkills.length === 0) {
      return res.status(400).json({
        success: false,
        error: "Please select at least Tempered Glass or Flip Cover",
      });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanPhone = String(phone).trim();

    const existingPending = await TechnicianApplication.findOne({
      status: "pending",
      $or: [{ email: cleanEmail }, { phone: cleanPhone }],
    }).lean();

    if (existingPending) {
      return res.status(409).json({
        success: false,
        error: "A pending technician application already exists for this email or phone number.",
      });
    }

    const application = await TechnicianApplication.create({
      fullName: String(fullName).trim(),
      email: cleanEmail,
      phone: cleanPhone,
      city: String(city).trim(),
      pincode: String(pincode).trim(),
      address: String(address).trim(),
      skills: normalizedSkills,
      experienceYears: Math.max(0, Number(experienceYears) || 0),
      toolsAvailable: String(toolsAvailable).trim(),
      notes: String(notes).trim(),
      status: "pending",
    });

    return res.status(201).json({
      success: true,
      message: "Technician application submitted successfully. You will be notified on WhatsApp after review.",
      data: application,
    });
  } catch (error) {
    console.error("Error in submitTechnicianApplication:", error);
    return res.status(500).json({
      success: false,
      error: error.message || "Failed to submit technician application",
    });
  }
}

/**
 * GET /admin/technician-applications
 * Admin endpoint to view all technician applications
 */
export async function getAdminTechnicianApplications(req, res) {
  try {
    const { status } = req.query;
    const query = {};
    if (status && ["pending", "accepted", "rejected"].includes(status)) {
      query.status = status;
    }

    const applications = await TechnicianApplication.find(query)
      .populate("reviewedBy", "name email")
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      count: applications.length,
      data: applications,
    });
  } catch (error) {
    console.error("Error in getAdminTechnicianApplications:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to load technician applications",
    });
  }
}

/**
 * PATCH /admin/technician-applications/:applicationId/review
 * Admin accepts or rejects a technician application and sends a WhatsApp notification.
 */
export async function reviewTechnicianApplication(req, res) {
  try {
    const { applicationId } = req.params;
    const { decision, adminNote = "" } = req.body;

    if (!mongoose.isValidObjectId(applicationId)) {
      return res.status(400).json({ success: false, error: "Invalid application ID" });
    }

    if (!["accepted", "rejected"].includes(decision)) {
      return res.status(400).json({
        success: false,
        error: "Decision must be 'accepted' or 'rejected'",
      });
    }

    const application = await TechnicianApplication.findById(applicationId);
    if (!application) {
      return res.status(404).json({ success: false, error: "Application not found" });
    }

    application.status = decision;
    application.adminNote = String(adminNote || "").trim();
    application.reviewedBy = req.user._id;
    application.reviewedAt = new Date();

    if (decision === "accepted") {
      let techUser = await User.findOne({ email: application.email });
      if (techUser) {
        techUser.role = "technician";
        if (!techUser.phone) techUser.phone = application.phone;
        await techUser.save();
      } else {
        const randomPwd = crypto.randomBytes(12).toString("hex");
        const hashedPassword = await bcrypt.hash(randomPwd, 12);
        techUser = await User.create({
          name: application.fullName,
          email: application.email,
          phone: application.phone,
          password: hashedPassword,
          role: "technician",
          provider: "default",
        });
      }
      application.createdTechnicianId = techUser._id;
    }

    await application.save();

    const whatsappResult = await sendTechnicianApplicationStatusWhatsApp({
      phone: application.phone,
      fullName: application.fullName,
      status: decision,
      skills: application.skills,
      adminNote: application.adminNote,
    });

    return res.status(200).json({
      success: true,
      message: `Application ${decision} and WhatsApp notification sent.`,
      data: application,
      whatsapp: whatsappResult,
    });
  } catch (error) {
    console.error("Error in reviewTechnicianApplication:", error);
    return res.status(500).json({
      success: false,
      error: error.message || "Failed to review technician application",
    });
  }
}

/**
 * DELETE /admin/technician-applications/:applicationId
 * Remove a technician application record
 */
export async function deleteTechnicianApplication(req, res) {
  try {
    const { applicationId } = req.params;
    const deleted = await TechnicianApplication.findByIdAndDelete(applicationId).lean();
    if (!deleted) {
      return res.status(404).json({ success: false, error: "Application not found" });
    }
    return res.status(200).json({
      success: true,
      message: "Technician application removed",
      data: { _id: deleted._id },
    });
  } catch (error) {
    console.error("Error in deleteTechnicianApplication:", error);
    return res.status(500).json({
      success: false,
      error: error.message || "Failed to remove technician application",
    });
  }
}

/**
 * GET /technician-applications/my-latest
 * Fetch the logged-in user's latest technician application from the database
 */
export async function getMyLatestTechnicianApplication(req, res) {
  try {
    const userId = req.user._id;
    const email = req.user.email ? String(req.user.email).trim().toLowerCase() : "";
    const phone = req.user.phone ? String(req.user.phone).trim() : "";

    const orConditions = [{ createdTechnicianId: userId }];
    if (email) orConditions.push({ email });
    if (phone) orConditions.push({ phone });

    const latest = await TechnicianApplication.findOne({ $or: orConditions })
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      data: latest || null,
    });
  } catch (error) {
    console.error("Error in getMyLatestTechnicianApplication:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to check technician application status",
    });
  }
}
