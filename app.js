import express from 'express'
import cookieParser from 'cookie-parser'
import helmet from 'helmet'
import cors from 'cors'
import { connectDB } from './config/mongodb.js'
import authRoutes from "./routes/authRoutes.js"
import phoneRoutes from "./routes/phoneRoutes.js"
import addressRoutes from "./routes/addressRoutes.js"
import cartRoutes from "./routes/cartRoutes.js"
import paymentRoutes from "./routes/paymentRoutes.js"
import orderRoutes from "./routes/orderRoutes.js"
import deliveryRoutes from "./routes/deliveryRoutes.js"
import adminRoutes from "./routes/adminRoutes.js"
import webhookRoutes from "./routes/webhookRoutes.js"
import businessRoutes from "./routes/businessRoutes.js"
import decorateKitRoutes from "./routes/decorateKitRoutes.js"
import offerRoutes from "./routes/offerRoutes.js"
import technicianApplicationRoutes from "./routes/technicianApplicationRoutes.js"
import cmsRoutes from "./routes/cmsRoutes.js"
import subscriptionRoutes from "./routes/subscriptionRoutes.js"
import vendorDashboardRoutes from "./routes/vendorDashboardRoutes.js"
import vendorRoutes from "./routes/vendorRoutes.js"
await connectDB()
const app = express()
app.set('trust proxy', true);
app.use(
  helmet({
    crossOriginOpenerPolicy: {
      policy: 'unsafe-none'
    },
  })
)
const whiteList = [
  ...JSON.parse(process.env.FRONTEND_URL.replace(/'/g, '"')),
  "http://localhost:5173",
  "http://localhost:3000",
]

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (whiteList.includes(origin)) return true;
  try {
    const { protocol, hostname } = new URL(origin);
    if (protocol !== "http:" && protocol !== "https:") return false;
    if (
      hostname === "apexguard.cv" ||
      hostname.endsWith(".apexguard.cv") ||
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname === "127.0.0.1"
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

app.use(cors({
  origin: function (origin, callback) {
    if (isAllowedOrigin(origin)) {
      callback(null, true);
    } else {
      callback(new Error("Not allowed by CORS"));
    }
  },
  credentials: true,
}))
app.use(
  express.json({
    limit: "35mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  })
)
app.use(cookieParser(process.env.SECRET_KEY))
app.get('/', (req, res) => {
  return res.json({ message: "checking success " })
})

app.use("/error",async () => {
  throw new Error("Server error");
})

app.use("/auth", authRoutes)
app.use("/phones", phoneRoutes)
app.use("/phone", phoneRoutes)
app.use("/addresses", addressRoutes)
app.use("/cart", cartRoutes)
app.use("/payments", paymentRoutes)
app.use("/orders", orderRoutes)
app.use("/delivery", deliveryRoutes)
app.use("/admin", adminRoutes)
app.use("/webhooks", webhookRoutes)
app.use("/api/webhooks", webhookRoutes)
app.use("/business", businessRoutes)
app.use("/decorate-kits", decorateKitRoutes)
app.use("/offers", offerRoutes)
app.use("/technician-applications", technicianApplicationRoutes)
app.use("/cms", cmsRoutes)
app.use("/subscriptions", subscriptionRoutes)
app.use("/vendor-dashboard", vendorDashboardRoutes)
app.use("/api/vendor", vendorRoutes)
app.use("/vendor", vendorRoutes)

if (!process.env.AWS_LAMBDA_FUNCTION_NAME) {
  app.listen(process.env.PORT, () => {
    console.log(`Listening at port ${process.env.PORT}`);
  });
}

export default app;

