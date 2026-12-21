import mongoose from 'mongoose';
import User from '../models/userModel.js';
import bcrypt from "bcrypt"
import Session from "../models/sessionModel.js";
import { findUserUsingEmail, sendErrorIfLoginWithOtherApp } from '../utils/auth.js';
import { checkLimitSession, existSession } from '../utils/session.js';
import { generateGoogleOAuthUrl, getGoogleIdToken, verifyIDToken } from '../utils/oauth2clientGoogleSetup.js';
import { loginSchema, loginWithGoogleSchema, registerSchema } from '../validator/authValidator.js';
import z from 'zod';
import { sendOTPEmail } from '../utils/sendingEmail.js';
import OTP from '../models/OTPModel.js';
import BusinessProfile from '../models/businessProfileModel.js';
import Order from '../models/orderModel.js';

export const sendOTP = async (req, res) => {
    try {
        const rawEmail = String(req.body?.email || req.email || "").trim().toLowerCase()
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
            return res.status(400).json({ error: "Please enter a valid email address." })
        }

        const existedUser = await User.findOne({ email: rawEmail }).select("isDeleted").lean()
        if (existedUser?.isDeleted) {
            return res.status(403).json({ error: "You are deleted by Admin. Contact Admin" })
        }
        if (existedUser) {
            return res.status(409).json({ error: "User already exists" })
        }

        const otp = Math.floor(100000 + Math.random() * 900000)
        const expiresAt = new Date(Date.now() + 1000 * 60 * 5)

        await OTP.findOneAndUpdate(
            { email: rawEmail },
            { $set: { email: rawEmail, otp, expiresAt } },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        )

        await sendOTPEmail({ otp, subject: "ApexGuard Email Verification OTP", userEmail: rawEmail })
        return res.status(200).json({ message: "OTP sent to your email address." })
    } catch (err) {
        console.error("sendOTP error:", err)
        return res.status(500).json({ error: err.message || "Failed to send OTP. Please try again." })
    }
}
export const verifyOTP = async (req, res) => {
    try {
        const rawEmail = String(req.body?.email || req.email || "").trim().toLowerCase()
        const numericOtp = Number(req.body?.otp ?? req.otp)
        if (!rawEmail || !Number.isFinite(numericOtp)) {
            return res.status(400).json({ error: "Email and valid OTP are required." })
        }
        const record = await OTP.findOne({ email: rawEmail }).lean()
        if (!record || new Date(record.expiresAt) < new Date()) {
            return res.status(400).json({ error: "OTP expired or not found. Please request a new OTP." })
        }
        if (Number(record.otp) !== numericOtp) {
            return res.status(400).json({ error: "Invalid OTP. Please try again." })
        }
        return res.status(200).json({ message: "OTP verified" })
    } catch (err) {
        console.error("verifyOTP error:", err)
        return res.status(500).json({ error: "Failed to verify OTP" })
    }
}

export const sendForgotPasswordOTP = async (req, res) => {
    try {
        const rawEmail = String(req.body?.email || "").trim().toLowerCase()
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
            return res.status(400).json({ error: "Please enter a valid email address." })
        }

        const existUser = await User.findOne({ email: rawEmail }).select("provider isDeleted").lean()
        if (!existUser) {
            return res.status(404).json({ error: "No account found with this email address." })
        }
        if (existUser.isDeleted) {
            return res.status(403).json({ error: "You are deleted by Admin. Contact Admin" })
        }
        if (existUser.provider !== "default") {
            return res.status(403).json({ error: "This account uses Google sign-in. Please continue with Google." })
        }

        const otp = Math.floor(100000 + Math.random() * 900000)
        const expiresAt = new Date(Date.now() + 1000 * 60 * 5)

        await OTP.findOneAndUpdate(
            { email: rawEmail },
            { $set: { email: rawEmail, otp, expiresAt } },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        )

        await sendOTPEmail({ otp, subject: "ApexGuard Password Reset OTP", userEmail: rawEmail })
        return res.status(200).json({ message: "Password reset OTP sent to your email." })
    } catch (err) {
        console.error("sendForgotPasswordOTP error:", err)
        return res.status(500).json({ error: err.message || "Failed to send password reset OTP." })
    }
}

export const resetPasswordWithOTP = async (req, res) => {
    try {
        const rawEmail = String(req.body?.email || "").trim().toLowerCase()
        const rawOtp = String(req.body?.otp || "").trim()
        const newPassword = String(req.body?.newPassword || "")

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
            return res.status(400).json({ error: "Please enter a valid email address." })
        }
        if (!/^\d{6}$/.test(rawOtp)) {
            return res.status(400).json({ error: "Please enter the 6-digit OTP sent to your email." })
        }
        if (newPassword.length < 5) {
            return res.status(400).json({ error: "Password must be at least 5 characters." })
        }

        const existUser = await User.findOne({ email: rawEmail }).select("_id provider isDeleted")
        if (!existUser) {
            return res.status(404).json({ error: "No account found with this email address." })
        }
        if (existUser.isDeleted) {
            return res.status(403).json({ error: "You are deleted by Admin. Contact Admin" })
        }
        if (existUser.provider !== "default") {
            return res.status(403).json({ error: "This account uses Google sign-in. Please continue with Google." })
        }

        const otpRecord = await OTP.findOne({ email: rawEmail }).lean()
        if (!otpRecord || new Date(otpRecord.expiresAt) < new Date()) {
            return res.status(400).json({ error: "OTP expired or not found. Please request a new OTP." })
        }
        if (Number(otpRecord.otp) !== Number(rawOtp)) {
            return res.status(400).json({ error: "Invalid OTP. Please check and try again." })
        }

        const hashedPassword = await bcrypt.hash(newPassword, 12)
        await User.updateOne({ _id: existUser._id }, { $set: { password: hashedPassword } })
        await OTP.deleteOne({ email: rawEmail })
        await Session.deleteMany({ userId: existUser._id.toString() })

        return res.status(200).json({ message: "Password updated successfully. Please sign in with your new password." })
    } catch (err) {
        console.error("resetPasswordWithOTP error:", err)
        return res.status(500).json({ error: "Failed to reset password." })
    }
}
export const userDetailController = async (req, res) => {
    const user = req.user
    if (!user) return res.status(401).json({ error: "Unauthorized" })
    const [hasBusinessAccount, hasIndividualAccount] = await Promise.all([
        BusinessProfile.exists({ userId: user._id }).then(Boolean),
        Order.exists({ userId: user._id, customerType: "consumer" }).then(Boolean),
    ])
    return res.status(200).json({ name: user.name, email: user.email, phone: user.phone || null, picture: user.picture, role: user.role, hasBusinessAccount, hasIndividualAccount })
}
export const registerContoller = async (req, res, next) => {

    const sanitizedName = req.body.name
    let { email: emailFromBody, password: passwordFromBody, otp } = req.body
    const validationData = registerSchema.safeParse({ name: sanitizedName, email: emailFromBody, password: passwordFromBody })
    if (validationData?.error) {
        return res.status(400).json({ error: z.flattenError(validationData.error).fieldErrors })
    }
    const { name, email, password } = validationData.data
    const numericOtp = Number(String(otp || "").trim())
    if (!Number.isInteger(numericOtp) || String(otp || "").trim().length !== 6) {
        return res.status(400).json({ error: "Please enter the 6-digit OTP sent to your email." })
    }

    const existedDeletedUser = await User.exists({ email, isDeleted: true })
    if (existedDeletedUser) return res.status(403).json({ error: "You are deleted by Admin. Contact Admin" })

    const otpRecord = await OTP.findOne({ email }).lean()
    if (!otpRecord || new Date(otpRecord.expiresAt) < new Date()) {
        return res.status(400).json({ error: "OTP expired or not requested. Please request a new OTP." })
    }
    if (Number(otpRecord.otp) !== numericOtp) {
        return res.status(400).json({ error: "Invalid OTP. Please check and try again." })
    }

    const session = await mongoose.startSession()
    try {
        const userId = new mongoose.Types.ObjectId()

        session.startTransaction()

        const saltAndHashPassword = await bcrypt.hash(password, 12)
        await User.insertOne({
            _id: userId, name, email, password: saltAndHashPassword
        }, { session })
        await OTP.deleteOne({ email }, { session })

        await session.commitTransaction()
        res.status(201).json({ message: "Sign up successful" })

    } catch (err) {
        if (err.code === 121) {
            await session.abortTransaction()
            return res.status(400).json({ error: err })
        }
        else if (err.code === 11000 && err.keyValue.email) {
            return res.status(409).json({ error: "User already exists" })
        }
        next(err)

    }
}
export const loginController = async (req, res) => {
    try {
        const validationData = loginSchema.safeParse(req.body)
        if (validationData?.error) {
            return res.status(400).json({ error: z.flattenError(validationData.error).fieldErrors })
        }
        const { email, password } = validationData.data
        const existUser = await User.findOne({
            email
        }).lean()
        if (!existUser) {
            return res.status(401).json({ error: "Invalid Credentials" })
        }
        if (existUser.provider !== 'default') return res.status(403).json({ error: "Login through different mode" })
        const comparePwd = await bcrypt.compare(password, existUser.password)

        if (!comparePwd) {
            return res.status(401).json({ error: "Invalid Credentials" })
        }

        const sid = (Buffer.from(req.signedCookies.sid || "", "base64url").toString());
        const sessions = await Session.find({ userId: existUser._id })

        if (sessions.length >= existUser.sessionLimit) {
            await sessions[0].deleteOne()
        }
        if (!sid) {
            const createdSession = await Session.create({ userId: existUser._id.toString() })
            res.cookie("sid", `${Buffer.from(createdSession._id).toString('base64url')}`, {
                maxAge: 1000 * 60 * 60 * 24 * 30,
                httpOnly: true,
                signed: true,
                sameSite: "none",
                secure: true
            })
            return res.status(200).json({ message: "Login Successful", data: { name: existUser.name, email } })
        }
        const sessionFromSid = await Session.findById(sid)
        if (!sessionFromSid) {
            const createdSession = await Session.create({ userId: existUser._id.toString() })
            res.cookie("sid", `${Buffer.from(createdSession._id).toString('base64url')}`, {
                maxAge: 1000 * 60 * 60 * 24 * 30,
                httpOnly: true,
                signed: true,
                sameSite: "none",
                secure: true
            })
            return res.status(200).json({ message: "Login Successful", data: { name: existUser.name, email } })
        }
        return res.status(200).json({ message: "Login Successful", data: { name: existUser.name, email } })
    } catch (err) {
        console.log(err);
        return res.status(400).json({ err })
    }
}
export const logoutController = async (req, res) => {
    const { sid } = req.signedCookies
    res.clearCookie("sid", {
        httpOnly: true,
        sameSite: "none",
        secure: true,
    })
    if (sid) {
        await Session.deleteOne({ _id: Buffer.from(sid, "base64url").toString() })
    }
    res.status(204).end()
}
export const logoutAllController = async (req, res) => {
    const { user } = req
    await Session.deleteMany({ userId: user.id })
    res.clearCookie('sid', {
        httpOnly: true,
        sameSite: "none",
        secure: true,
    })
    res.status(204).end()
}
export const googleImplicitLoginController = async (req, res) => {
    const { idToken } = req.body
    const loginTicket = await verifyIDToken(idToken)
    const sid = (Buffer.from(req.signedCookies.sid || "", "base64url").toString());
    const credential = loginTicket.getPayload()
    const dbSession = await mongoose.startSession()

    try {
        const user = await findUserUsingEmail(credential.email)
        if (user && user.provider === "default") {
            return res.status(403).json({ error: "Enter a password" })
        }

        if (user && mongoose.Types.ObjectId.isValid(sid)) {
            const existedSession = await Session.findById(sid)
            if (!existedSession) {
                const createdSession = await Session.create({ userId: user._id })
                res.cookie("sid", `${Buffer.from(createdSession._id).toString('base64url')}`, {
                    maxAge: 1000 * 60 * 60 * 24 * 30,
                    httpOnly: true,
                    signed: true,
                    sameSite: "none",
                    secure: true
                })


            }
            return res.json({ message: "Login successfull" })
        }

        if (!user) {
            const userId = new mongoose.Types.ObjectId()
            dbSession.startTransaction()
            const createdSession = await Session.insertOne({ userId }, { session: dbSession })
            await User.insertOne({
                _id: userId, name: credential.name, email: credential.email, picture: credential.picture, provider: "google",

            }, { session: dbSession })

            await dbSession.commitTransaction()
            res.cookie("sid", `${Buffer.from(createdSession._id).toString('base64url')}`, {
                maxAge: 1000 * 60 * 60 * 24 * 30,
                httpOnly: true,
                secure: false,
                signed: true,
                sameSite: "none",
                secure: true
            })
            return res.json({ message: "Login successfull" })
        } else {
            await checkLimitSession(user._id, user.sessionLimit)
            const createdSession = await Session.create({ userId: user._id })
            res.cookie("sid", `${Buffer.from(createdSession.id).toString('base64url')}`, {
                maxAge: 1000 * 60 * 60 * 24 * 30,
                httpOnly: true,
                secure: true,
                sameSite:"none"
            })

        }
        

        return res.json({ message: "Login successfull" })
    } catch (error) {
        console.log(error);
        await dbSession.abortTransaction()
        if (error.code === 11000 && error.keyValue.email) {
            return res.status(409).json({ error: "User already exists" })
        }
        return res.status(404).json({ error })
    }
}
export const googleLoginController = async (req, res) => {
    res.redirect(generateGoogleOAuthUrl())
}
export const googleCallbackLoginController = async (req, res) => {
    const { code } = req.query
    const dbSession = await mongoose.startSession()
    try {
        const idToken = await getGoogleIdToken(code)
        const credential = (await verifyIDToken(idToken)).getPayload()
        const validationData = loginWithGoogleSchema.safeParse({ name: credential.name, email: credential.email, picture: credential.picture, sub: credential.sub, iss: credential.iss })
        if (validationData?.error) {
            return res.status(400).json({ error: z.flattenError(validationData.error).fieldErrors })
        }
        const user = await findUserUsingEmail(credential.email)
        if (user && user.provider === "default") {

            return res.redirect(`${JSON.parse(process.env.FRONTEND_URL.replace(/'/g, '"'))[0]}/auth/login?task=passfail`)
        }

        if (user) {
            const url = sendErrorIfLoginWithOtherApp(user.provider, "google")
            if (url) {
                return res.redirect(url)
            }
            if (!(await existSession(req.signedCookies.sid))) {
                await checkLimitSession(user._id, user.sessionLimit)
                const session = await Session.insertOne({ userId: user._id })
                res.cookie("sid", `${Buffer.from(session._id).toString('base64url')}`, {
                    maxAge: 1000 * 60 * 60 * 24 * 30,
                    httpOnly: true,
                    secure: true,
                    signed: true,
                    sameSite:"none"
                })
            }
            return res.redirect(`${JSON.parse(process.env.FRONTEND_URL.replace(/'/g, '"'))[0]}/auth/login?task=success`)
        }
        else {
            const userId = new mongoose.Types.ObjectId()

            dbSession.startTransaction()
            const createdSession = await Session.insertOne({ userId }, { session: dbSession })
            await User.insertOne({
                _id: userId, name: credential.name, email: credential.email, picture: credential.picture, provider: "google",

            }, { session: dbSession })

            await dbSession.commitTransaction()
            res.cookie("sid", `${Buffer.from(createdSession._id).toString('base64url')}`, {
                maxAge: 1000 * 60 * 60 * 24 * 30,
                httpOnly: true,
                signed: true,
                sameSite: "none",
                secure: true
            })
            res.redirect(`${JSON.parse(process.env.FRONTEND_URL.replace(/'/g, '"'))[0]}/auth/login?task=success`)
        }
    } catch (err) {
        if (dbSession.inTransaction()) {
            dbSession.abortTransaction()
        }
        console.log(err);
        res.redirect(`${JSON.parse(process.env.FRONTEND_URL.replace(/'/g, '"'))[0]}/auth/login?task=fail`)
    }
}
