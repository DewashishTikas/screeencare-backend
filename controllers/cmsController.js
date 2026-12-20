import { CmsContent, CareerApplication } from "../models/index.js";

const VALID_KEYS = new Set([
  "home",
  "about",
  "blog",
  "careers",
  "partners",
  "testimonials",
  "faqs",
  "contact",
  "terms",
  "privacy",
  "refund-policy",
  "shipping-policy",
]);

export const CMS_DEFAULTS = {
  home: {
    heroTitle: "Precision Protection. Delivered & Installed.",
    heroSubtitle:
      "Ultra-clear tempered glass, custom flip covers, and doorstep technician installation for every flagship smartphone.",
    heroBadge: "Doorstep Installation in 60 Mins",
    heroImage: "/hero-page.webp",
    ctaPrimaryText: "Book Protection",
    ctaSecondaryText: "Business Bulk Orders",
    videoTitle: "ApexGuard Customer Walkthrough",
    videoSubtitle:
      "See how our technicians deliver precision, bubble-free protection right to your doorstep.",
    videoSrc: "/video_deck.mp4",
    videoPoster: "/hero-page.webp",
    announcementBanner: "",
  },
  about: {
    badge: "About ApexGuard",
    heading: "Built for People Who Care About Their Devices",
    subheading:
      "We combine precision-engineered smartphone accessories with trained doorstep technicians so your phone stays protected without visiting a crowded repair shop.",
    storyTitle: "Our Story",
    storyBody:
      "ApexGuard started with a simple frustration: getting a quality screen protector applied cleanly shouldn't require driving across town or risking dust bubbles at home. Today we serve individual smartphone owners and retail partners across India with curated protection kits and verified technicians.",
    stats: [
      { label: "Devices Protected", value: "25,000+" },
      { label: "Partner Retailers", value: "180+" },
      { label: "Avg. Rating", value: "4.9/5" },
      { label: "Serviceable Cities", value: "18+" },
    ],
    values: [
      {
        title: "Zero-Bubble Precision",
        description:
          "Dust-free alignment tools and optical-grade adhesives for edge-to-edge clarity.",
      },
      {
        title: "Doorstep Convenience",
        description:
          "Verified technicians arrive at your home or office at your chosen slot.",
      },
      {
        title: "Business-Ready Scale",
        description:
          "Dedicated bulk pricing, GST invoicing, and reliable stock for mobile retailers.",
      },
    ],
  },
  blog: {
    heading: "Blog & Insights",
    subheading:
      "Guides on smartphone protection, installation craft, retail partnerships, and ApexGuard product updates.",
    posts: [
      {
        id: "post-1",
        title: "9H Tempered Glass vs Hydrogel Film: What Actually Protects Your OLED?",
        category: "Protection Guide",
        author: "ApexGuard Lab Team",
        publishedAt: "2026-12-10",
        readTime: "4 min read",
        coverImage: "/hero-page.webp",
        excerpt:
          "A practical breakdown of impact absorption, edge-to-edge clarity, and fingerprint sensor compatibility on modern curved and flat displays.",
        content:
          "Choosing between tempered glass and hydrogel comes down to drop protection versus curved-edge conformity. Optical 9H tempered glass disperses sharp impact energy before it reaches your OLED panel, while ultra-thin oleophobic coatings keep touch latency indistinguishable from bare glass.",
        featured: true,
      },
      {
        id: "post-2",
        title: "Why Doorstep Installation Beats DIY Screen Protector Kits",
        category: "Service Insights",
        author: "Operations Desk",
        publishedAt: "2026-12-04",
        readTime: "3 min read",
        coverImage: "/hero-page.webp",
        excerpt:
          "Microscopic lint and off-axis alignment ruin most DIY installations. Here is how our technicians achieve factory-clean bonding in under 10 minutes.",
        content:
          "Even a single speck of household dust creates an air halo that weakens adhesive bonding along the bezel. ApexGuard technicians carry anti-static wipes, UV curing lamps where needed, and model-specific alignment jigs.",
        featured: false,
      },
      {
        id: "post-3",
        title: "How Mobile Retailers Boost Margins with Curated Protection Bundles",
        category: "Business & Retail",
        author: "Partner Success",
        publishedAt: "2026-11-26",
        readTime: "5 min read",
        coverImage: "/hero-page.webp",
        excerpt:
          "Retailers using ApexGuard bulk inventory cut dead-stock by 40% while offering customers instant model-matched tempered glass and flip covers.",
        content:
          "Stocking hundreds of slow-moving SKUs ties up working capital. Our B2B portal lets shop owners order exact model-wise quantities with transparent tier pricing and fast restocking.",
        featured: false,
      },
    ],
  },
  careers: {
    heading: "Careers at ApexGuard",
    subheading:
      "Join a fast-moving team redefining smartphone care, doorstep logistics, and retail supply across India.",
    perks: [
      {
        title: "High-Ownership Culture",
        description: "Ship real features and operational improvements from week one.",
      },
      {
        title: "Flexible Hybrid Work",
        description: "Collaborate in-person when it matters, work deeply from anywhere.",
      },
      {
        title: "Growth & Learning",
        description: "Annual learning stipend and mentorship across engineering and ops.",
      },
    ],
    openings: [
      {
        id: "job-1",
        title: "Field Operations Coordinator",
        department: "Operations",
        location: "Bengaluru / Hybrid",
        type: "Full-Time",
        experience: "1–3 years",
        description:
          "Coordinate doorstep technician schedules, optimize PIN-code coverage, and ensure 98%+ on-time installation SLAs.",
        isActive: true,
      },
      {
        id: "job-2",
        title: "Full-Stack Software Engineer (Next.js / Node)",
        department: "Engineering",
        location: "Remote / India",
        type: "Full-Time",
        experience: "2–4 years",
        description:
          "Build fast consumer checkout flows, real-time technician dispatch tools, and B2B inventory dashboards.",
        isActive: true,
      },
      {
        id: "job-3",
        title: "B2B Retail Partnerships Intern",
        department: "Growth",
        location: "Delhi NCR / Mumbai",
        type: "Internship",
        experience: "0–1 year",
        description:
          "Onboard mobile retail stores onto the ApexGuard Business portal and support bulk order fulfillment.",
        isActive: true,
      },
    ],
  },
  partners: {
    heading: "Our Clients & Partners",
    subheading:
      "Trusted by independent smartphone retailers, regional distribution hubs, and corporate device fleets.",
    partners: [
      {
        id: "partner-1",
        name: "MobiHub Retail Network",
        category: "Retail Chain",
        city: "Bengaluru",
        logoText: "MH",
        logoUrl: "",
        description:
          "42+ storefront partner offering instant ApexGuard tempered glass and flip cover bundles.",
      },
      {
        id: "partner-2",
        name: "GadgetCare Express",
        category: "Authorized Service",
        city: "Mumbai",
        logoText: "GC",
        logoUrl: "",
        description:
          "Strategic installation partner handling same-day flagship protection across West Mumbai.",
      },
      {
        id: "partner-3",
        name: "TechVault Enterprises",
        category: "Corporate Fleet",
        city: "Hyderabad",
        logoText: "TV",
        logoUrl: "",
        description:
          "Equipped 600+ field sales smartphones with privacy tempered glass and rugged cases.",
      },
      {
        id: "partner-4",
        name: "CityFone Distributors",
        category: "Wholesale Alliance",
        city: "Pune",
        logoText: "CF",
        logoUrl: "",
        description:
          "Regional bulk distribution partner ensuring same-day inventory replenishment.",
      },
    ],
  },
  testimonials: {
    heading: "Loved by Smartphone Owners & Retailers",
    subheading:
      "Verified reviews from individual customers and business partners across India.",
    items: [
      {
        id: "test-1",
        name: "Aarav Sharma",
        role: "iPhone 16 Pro Owner • Bengaluru",
        rating: 5,
        quote:
          "The technician arrived in 45 minutes and applied the tempered glass without a single dust speck. Looks completely invisible.",
        tag: "Doorstep Install",
      },
      {
        id: "test-2",
        name: "Priya Nair",
        role: "Samsung S24 Ultra Owner • Mumbai",
        rating: 5,
        quote:
          "Ultrasonic fingerprint works flawlessly with their glass, and the Decorate Me Kit stickers gave my case a clean custom look.",
        tag: "Tempered Glass",
      },
      {
        id: "test-3",
        name: "Rohan Mehta",
        role: "Owner, Mehta Telecom • Pune",
        rating: 5,
        quote:
          "Ordering bulk flip covers and glasses by exact phone model saves us hours every week. GST invoices and stock counts are always accurate.",
        tag: "Business Partner",
      },
      {
        id: "test-4",
        name: "Sneha Kulkarni",
        role: "OnePlus 13 Owner • Hyderabad",
        rating: 5,
        quote:
          "Super smooth checkout and real-time technician tracking. Easily better than going to a local market.",
        tag: "Doorstep Install",
      },
      {
        id: "test-5",
        name: "Vikram Malhotra",
        role: "Pixel 9 Pro Owner • Delhi NCR",
        rating: 4,
        quote:
          "Great edge-to-edge fit and responsive support team when I needed to reschedule my evening slot.",
        tag: "Flip Cover",
      },
    ],
  },
  faqs: {
    heading: "Frequently Asked Questions",
    subheading:
      "Quick answers about ApexGuard products, doorstep installation, business bulk orders, and technician partnerships.",
    categories: [
      {
        id: "faq-cat-1",
        title: "Products & Compatibility",
        items: [
          {
            id: "faq-1",
            question: "What is ApexGuard?",
            answer:
              "ApexGuard provides smartphone protection and accessories, including tempered glass, flip covers, and decorative stickers.",
          },
          {
            id: "faq-2",
            question: "How do I find products for my phone?",
            answer:
              "Select your smartphone brand and model to explore compatible products.",
          },
          {
            id: "faq-3",
            question: "Which products does ApexGuard offer?",
            answer:
              "We offer tempered glass, flip covers, and our Decorate Me Kit.",
          },
        ],
      },
      {
        id: "faq-cat-2",
        title: "Orders & Delivery",
        items: [
          {
            id: "faq-4",
            question: "How can I place an order?",
            answer:
              "Select your phone model, choose a product, enter your delivery details, and complete checkout.",
          },
          {
            id: "faq-5",
            question: "Does ApexGuard offer doorstep delivery?",
            answer: "Yes, doorstep delivery is available in supported locations.",
          },
          {
            id: "faq-6",
            question: "How can I track my order?",
            answer:
              "You can check your order status through your ApexGuard account.",
          },
        ],
      },
      {
        id: "faq-cat-3",
        title: "Business & Technicians",
        items: [
          {
            id: "faq-7",
            question: "Can retailers buy products in bulk?",
            answer:
              "Yes! Retailers can register as business customers and explore bulk purchasing options.",
          },
          {
            id: "faq-8",
            question: "How can I become an ApexGuard technician?",
            answer:
              "Apply through our technician registration process on the website.",
          },
          {
            id: "faq-9",
            question: "Does ApexGuard provide professional installation?",
            answer:
              "Professional tempered glass installation is available in supported locations, subject to technician availability.",
          },
        ],
      },
      {
        id: "faq-cat-4",
        title: "Support",
        items: [
          {
            id: "faq-10",
            question: "How can I contact ApexGuard?",
            answer:
              "Visit our Contact Us page for assistance with orders, products, or partnerships.",
          },
        ],
      },
    ],
  },
  contact: {
    heading: "Contact Us",
    subheading:
      "Have a question about an order, doorstep installation, or a retail partnership? Reach out and our team will respond promptly.",
    email: "support@apexguard.cv",
    phone: "+91 98765 43210",
    address: "ApexGuard Technologies, Bengaluru, Karnataka, India",
    supportHours: "Mon – Sat, 9:00 AM – 8:00 PM IST",
  },
  terms: {
    title: "Terms & Conditions",
    lastUpdated: "December 13, 2026",
    intro:
      "Welcome to ApexGuard. By accessing or using our website and services, you agree to the following Terms & Conditions. Please read them carefully before placing an order.",
    sections: [
      {
        heading: "1. About ApexGuard",
        body: "ApexGuard is a smartphone accessories and protection platform offering products such as tempered glass, flip covers, and decorative accessories. We aim to make smartphone protection convenient and accessible.",
      },
      {
        heading: "2. User Accounts",
        body: "Users must provide accurate and complete information when creating an account. You are responsible for maintaining the confidentiality of your login credentials and notifying us of unauthorized access. ApexGuard reserves the right to restrict accounts involved in fraudulent or abusive activities.",
      },
      {
        heading: "3. Products & Availability",
        body: "All products are listed subject to availability. Customers must select the correct smartphone brand and model before purchasing. Product images are for representation purposes and specifications or prices may be updated without prior notice.",
      },
      {
        heading: "4. Orders & Payments",
        body: "Orders are subject to successful confirmation and product availability. Customers must provide accurate contact and delivery information and complete payment using the methods available at checkout.",
      },
      {
        heading: "5. Shipping & Delivery",
        body: "Delivery is available in supported PIN code locations. Delivery timelines are estimates and may vary depending on location and operational conditions.",
      },
      {
        heading: "6. Returns & Refunds",
        body: "Return and replacement requests are governed by our Return & Refund Policy. Refunds, where approved, are processed according to the applicable payment provider's timelines.",
      },
      {
        heading: "7. Business Customers & Technician Services",
        body: "Business customers must provide accurate business details for bulk orders. Installation services are subject to location coverage and technician availability.",
      },
      {
        heading: "8. Governing Law & Contact",
        body: "These Terms & Conditions are governed by the laws of India. For questions, contact us at support@apexguard.cv.",
      },
    ],
  },
  privacy: {
    title: "Privacy Policy",
    lastUpdated: "December 13, 2026",
    intro:
      "At ApexGuard, your privacy matters to us. This Privacy Policy explains how we collect, use, store, and protect your personal information when you visit our website or use our services.",
    sections: [
      {
        heading: "1. Information We Collect",
        body: "We collect personal details (name, email, phone), delivery information (shipping address, PIN code), account credentials, order history, and business details when you register as a business customer.",
      },
      {
        heading: "2. How We Use Your Information",
        body: "We use your information to process and deliver orders, coordinate doorstep technician visits, manage customer and business accounts, provide support, and improve our platform.",
      },
      {
        heading: "3. Information Sharing",
        body: "ApexGuard does not sell your personal information. We share relevant details only with trusted delivery partners, payment providers, hosting providers, and assigned technicians to fulfil your order.",
      },
      {
        heading: "4. Data Security & Retention",
        body: "We apply reasonable technical and organizational safeguards to protect your data and retain personal information only as long as required for service delivery and legal compliance.",
      },
      {
        heading: "5. Cookies & Your Rights",
        body: "We use cookies to improve site functionality and session security. You may request access, correction, or deletion of your personal data by contacting support@apexguard.cv.",
      },
    ],
  },
  "refund-policy": {
    title: "Return & Refund Policy",
    lastUpdated: "December 13, 2026",
    intro:
      "At ApexGuard, customer satisfaction is important to us. We aim to provide quality smartphone accessories and reliable services. This policy explains the conditions for returns, replacements, and refunds.",
    sections: [
      {
        heading: "1. Return Eligibility",
        body: "Customers may request a return or replacement if the product received is damaged, the wrong product or smartphone model was delivered, or the product has a manufacturing defect.",
      },
      {
        heading: "2. Non-Returnable Situations",
        body: "Returns may not be accepted for damage caused by improper handling, normal wear and tear, incorrect model selection by the customer, or damage occurring after installation.",
      },
      {
        heading: "3. Reporting & Replacement Process",
        body: "Contact our support team promptly with your order ID, description of the issue, and supporting photos or videos. Approved replacements are arranged subject to stock availability.",
      },
      {
        heading: "4. Refund Policy & Bulk Orders",
        body: "Approved refunds are processed through the original payment method based on payment provider timelines. Business and bulk order returns are reviewed based on order details and product condition.",
      },
    ],
  },
  "shipping-policy": {
    title: "Shipping & Delivery Policy",
    lastUpdated: "December 13, 2026",
    intro:
      "At ApexGuard, we aim to deliver your smartphone accessories safely and conveniently. This policy explains how orders are processed, shipped, and delivered.",
    sections: [
      {
        heading: "1. Delivery Availability & Processing",
        body: "Delivery is available in supported PIN code locations. Orders are processed after successful confirmation and payment, with timelines varying by product availability and order volume.",
      },
      {
        heading: "2. Delivery Time & Shipping Charges",
        body: "Estimated delivery times and applicable shipping charges are displayed during checkout before order confirmation.",
      },
      {
        heading: "3. Order Tracking & Responsibilities",
        body: "Track your order status anytime in your ApexGuard account. Please provide accurate delivery addresses and contact details so our delivery partners or technicians can reach you.",
      },
      {
        heading: "4. Business Orders & Installation Services",
        body: "Bulk orders may have dedicated processing timelines. Professional installation availability depends on PIN code coverage and technician availability.",
      },
    ],
  },
};

// Simple in-memory cache so public pages stay fast and invalidate immediately on admin update
const cmsCache = new Map();

function sanitizeString(val, maxLen = 5000) {
  if (typeof val !== "string") return "";
  return val.trim().slice(0, maxLen);
}

function validateAndSanitizeCmsPayload(key, payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { error: "Payload must be a JSON object." };
  }

  switch (key) {
    case "home":
      return {
        data: {
          heroTitle: sanitizeString(payload.heroTitle, 200),
          heroSubtitle: sanitizeString(payload.heroSubtitle, 600),
          heroBadge: sanitizeString(payload.heroBadge, 120),
          heroImage: sanitizeString(payload.heroImage, 500) || "/hero-page.webp",
          ctaPrimaryText: sanitizeString(payload.ctaPrimaryText, 80) || "Book Protection",
          ctaSecondaryText: sanitizeString(payload.ctaSecondaryText, 80) || "Business Bulk Orders",
          videoTitle: sanitizeString(payload.videoTitle, 160),
          videoSubtitle: sanitizeString(payload.videoSubtitle, 400),
          videoSrc: sanitizeString(payload.videoSrc, 500) || "/video_deck.mp4",
          videoPoster: sanitizeString(payload.videoPoster, 500) || "/hero-page.webp",
          announcementBanner: sanitizeString(payload.announcementBanner, 300),
        },
      };

    case "about": {
      const stats = Array.isArray(payload.stats)
        ? payload.stats.slice(0, 8).map((s) => ({
            label: sanitizeString(s?.label, 80),
            value: sanitizeString(s?.value, 40),
          }))
        : [];
      const values = Array.isArray(payload.values)
        ? payload.values.slice(0, 8).map((v) => ({
            title: sanitizeString(v?.title, 120),
            description: sanitizeString(v?.description, 400),
          }))
        : [];
      return {
        data: {
          badge: sanitizeString(payload.badge, 80),
          heading: sanitizeString(payload.heading, 200),
          subheading: sanitizeString(payload.subheading, 600),
          storyTitle: sanitizeString(payload.storyTitle, 120),
          storyBody: sanitizeString(payload.storyBody, 3000),
          stats,
          values,
        },
      };
    }

    case "blog": {
      const posts = Array.isArray(payload.posts)
        ? payload.posts.slice(0, 100).map((p, idx) => ({
            id: sanitizeString(p?.id, 80) || `post-${Date.now()}-${idx}`,
            title: sanitizeString(p?.title, 200),
            category: sanitizeString(p?.category, 80) || "General",
            author: sanitizeString(p?.author, 100) || "ApexGuard Team",
            publishedAt: sanitizeString(p?.publishedAt, 40),
            readTime: sanitizeString(p?.readTime, 40) || "3 min read",
            coverImage: sanitizeString(p?.coverImage, 500) || "/hero-page.webp",
            excerpt: sanitizeString(p?.excerpt, 500),
            content: sanitizeString(p?.content, 10000),
            featured: Boolean(p?.featured),
          }))
        : [];
      return {
        data: {
          heading: sanitizeString(payload.heading, 160),
          subheading: sanitizeString(payload.subheading, 500),
          posts,
        },
      };
    }

    case "careers": {
      const perks = Array.isArray(payload.perks)
        ? payload.perks.slice(0, 10).map((p) => ({
            title: sanitizeString(p?.title, 120),
            description: sanitizeString(p?.description, 400),
          }))
        : [];
      const openings = Array.isArray(payload.openings)
        ? payload.openings.slice(0, 50).map((j, idx) => ({
            id: sanitizeString(j?.id, 80) || `job-${Date.now()}-${idx}`,
            title: sanitizeString(j?.title, 140),
            department: sanitizeString(j?.department, 80),
            location: sanitizeString(j?.location, 100),
            type: sanitizeString(j?.type, 60) || "Full-Time",
            experience: sanitizeString(j?.experience, 60),
            description: sanitizeString(j?.description, 2000),
            isActive: j?.isActive !== false,
          }))
        : [];
      return {
        data: {
          heading: sanitizeString(payload.heading, 160),
          subheading: sanitizeString(payload.subheading, 500),
          perks,
          openings,
        },
      };
    }

    case "partners": {
      const partners = Array.isArray(payload.partners)
        ? payload.partners.slice(0, 60).map((p, idx) => ({
            id: sanitizeString(p?.id, 80) || `partner-${Date.now()}-${idx}`,
            name: sanitizeString(p?.name, 120),
            category: sanitizeString(p?.category, 80),
            city: sanitizeString(p?.city, 80),
            logoText: sanitizeString(p?.logoText, 6).toUpperCase(),
            logoUrl: sanitizeString(p?.logoUrl, 500),
            description: sanitizeString(p?.description, 500),
          }))
        : [];
      return {
        data: {
          heading: sanitizeString(payload.heading, 160),
          subheading: sanitizeString(payload.subheading, 500),
          partners,
        },
      };
    }

    case "testimonials": {
      const items = Array.isArray(payload.items)
        ? payload.items.slice(0, 60).map((t, idx) => ({
            id: sanitizeString(t?.id, 80) || `test-${Date.now()}-${idx}`,
            name: sanitizeString(t?.name, 120),
            role: sanitizeString(t?.role, 160),
            rating: Math.min(5, Math.max(1, Number(t?.rating) || 5)),
            quote: sanitizeString(t?.quote, 1000),
            tag: sanitizeString(t?.tag, 60),
          }))
        : [];
      return {
        data: {
          heading: sanitizeString(payload.heading, 160),
          subheading: sanitizeString(payload.subheading, 500),
          items,
        },
      };
    }

    case "faqs": {
      const categories = Array.isArray(payload.categories)
        ? payload.categories.slice(0, 20).map((c, idx) => ({
            id: sanitizeString(c?.id, 80) || `faq-cat-${Date.now()}-${idx}`,
            title: sanitizeString(c?.title, 120),
            items: Array.isArray(c?.items)
              ? c.items.slice(0, 40).map((q, qIdx) => ({
                  id: sanitizeString(q?.id, 80) || `faq-${Date.now()}-${qIdx}`,
                  question: sanitizeString(q?.question, 300),
                  answer: sanitizeString(q?.answer, 2000),
                }))
              : [],
          }))
        : [];
      return {
        data: {
          heading: sanitizeString(payload.heading, 160),
          subheading: sanitizeString(payload.subheading, 500),
          categories,
        },
      };
    }

    case "contact":
      return {
        data: {
          heading: sanitizeString(payload.heading, 160),
          subheading: sanitizeString(payload.subheading, 500),
          email: sanitizeString(payload.email, 160),
          phone: sanitizeString(payload.phone, 40),
          address: sanitizeString(payload.address, 300),
          supportHours: sanitizeString(payload.supportHours, 160),
        },
      };

    case "terms":
    case "privacy":
    case "refund-policy":
    case "shipping-policy": {
      const sections = Array.isArray(payload.sections)
        ? payload.sections.slice(0, 40).map((s) => ({
            heading: sanitizeString(s?.heading, 200),
            body: sanitizeString(s?.body, 5000),
          }))
        : [];
      return {
        data: {
          title: sanitizeString(payload.title, 160),
          lastUpdated: sanitizeString(payload.lastUpdated, 80),
          intro: sanitizeString(payload.intro, 1000),
          sections,
        },
      };
    }

    default:
      return { error: `Unsupported CMS key: ${key}` };
  }
}

async function resolveSection(key) {
  if (cmsCache.has(key)) {
    return cmsCache.get(key);
  }
  const doc = await CmsContent.findOne({ key }).lean();
  const merged = doc?.data
    ? { ...CMS_DEFAULTS[key], ...doc.data }
    : CMS_DEFAULTS[key];
  const result = {
    key,
    data: merged,
    updatedAt: doc?.updatedAt || null,
    isCustomized: Boolean(doc),
  };
  cmsCache.set(key, result);
  return result;
}

export const getPublicCmsAll = async (req, res) => {
  try {
    const keys = Array.from(VALID_KEYS);
    const docs = await CmsContent.find({ key: { $in: keys } }).lean();
    const docMap = new Map(docs.map((d) => [d.key, d]));
    const sections = {};
    for (const key of keys) {
      const doc = docMap.get(key);
      sections[key] = doc?.data
        ? { ...CMS_DEFAULTS[key], ...doc.data }
        : CMS_DEFAULTS[key];
    }
    res.json({ sections });
  } catch (error) {
    console.error("getPublicCmsAll error:", error);
    res.status(500).json({ message: "Failed to load CMS content" });
  }
};

export const getPublicCmsByKey = async (req, res) => {
  try {
    const key = String(req.params.key || "").toLowerCase().trim();
    if (!VALID_KEYS.has(key)) {
      return res.status(404).json({ message: "CMS section not found" });
    }
    const section = await resolveSection(key);
    res.json(section);
  } catch (error) {
    console.error("getPublicCmsByKey error:", error);
    res.status(500).json({ message: "Failed to load CMS section" });
  }
};

export const submitCareerApplication = async (req, res) => {
  try {
    const {
      jobId = "",
      jobTitle = "",
      fullName = "",
      email = "",
      phone = "",
      city = "",
      portfolioUrl = "",
      coverNote = "",
    } = req.body || {};

    if (!String(jobTitle).trim() || !String(fullName).trim() || !String(email).trim() || !String(phone).trim()) {
      return res.status(400).json({
        message: "Job title, full name, email, and phone number are required.",
      });
    }

    const emailNormalized = String(email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNormalized)) {
      return res.status(400).json({ message: "Please provide a valid email address." });
    }

    const application = await CareerApplication.create({
      jobId: sanitizeString(String(jobId), 80),
      jobTitle: sanitizeString(String(jobTitle), 140),
      fullName: sanitizeString(String(fullName), 120),
      email: emailNormalized,
      phone: sanitizeString(String(phone), 30),
      city: sanitizeString(String(city), 100),
      portfolioUrl: sanitizeString(String(portfolioUrl), 500),
      coverNote: sanitizeString(String(coverNote), 2000),
    });

    res.status(201).json({
      message: "Application submitted successfully.",
      applicationId: application._id,
    });
  } catch (error) {
    console.error("submitCareerApplication error:", error);
    res.status(500).json({ message: "Failed to submit job application" });
  }
};

export const getAdminCmsAll = async (req, res) => {
  try {
    const keys = Array.from(VALID_KEYS);
    const docs = await CmsContent.find({ key: { $in: keys } }).lean();
    const docMap = new Map(docs.map((d) => [d.key, d]));
    const sections = keys.map((key) => {
      const doc = docMap.get(key);
      return {
        key,
        data: doc?.data ? { ...CMS_DEFAULTS[key], ...doc.data } : CMS_DEFAULTS[key],
        updatedAt: doc?.updatedAt || null,
        isCustomized: Boolean(doc),
      };
    });
    res.json({ sections });
  } catch (error) {
    console.error("getAdminCmsAll error:", error);
    res.status(500).json({ message: "Failed to fetch CMS sections" });
  }
};

export const updateAdminCmsByKey = async (req, res) => {
  try {
    const key = String(req.params.key || "").toLowerCase().trim();
    if (!VALID_KEYS.has(key)) {
      return res.status(404).json({ message: "Invalid CMS section key" });
    }

    const payload = req.body?.data ?? req.body;
    const { data, error } = validateAndSanitizeCmsPayload(key, payload);
    if (error) {
      return res.status(400).json({ message: error });
    }

    const updated = await CmsContent.findOneAndUpdate(
      { key },
      {
        $set: {
          data,
          updatedBy: req.user?._id || null,
        },
      },
      { upsert: true, new: true, runValidators: true }
    ).lean();

    cmsCache.delete(key);

    res.json({
      message: `Updated ${key} content successfully.`,
      section: {
        key,
        data: { ...CMS_DEFAULTS[key], ...updated.data },
        updatedAt: updated.updatedAt,
        isCustomized: true,
      },
    });
  } catch (error) {
    console.error("updateAdminCmsByKey error:", error);
    res.status(500).json({ message: "Failed to update CMS content" });
  }
};

export const resetAdminCmsByKey = async (req, res) => {
  try {
    const key = String(req.params.key || "").toLowerCase().trim();
    if (!VALID_KEYS.has(key)) {
      return res.status(404).json({ message: "Invalid CMS section key" });
    }

    await CmsContent.deleteOne({ key });
    cmsCache.delete(key);

    res.json({
      message: `Reset ${key} content to defaults.`,
      section: {
        key,
        data: CMS_DEFAULTS[key],
        updatedAt: null,
        isCustomized: false,
      },
    });
  } catch (error) {
    console.error("resetAdminCmsByKey error:", error);
    res.status(500).json({ message: "Failed to reset CMS content" });
  }
};

export const getAdminCareerApplications = async (req, res) => {
  try {
    const { status } = req.query;
    const filter = {};
    if (status && status !== "all") {
      filter.status = String(status);
    }
    const applications = await CareerApplication.find(filter)
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    res.json({ applications });
  } catch (error) {
    console.error("getAdminCareerApplications error:", error);
    res.status(500).json({ message: "Failed to load career applications" });
  }
};

export const updateAdminCareerApplicationStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, adminNote } = req.body || {};
    const allowedStatuses = ["new", "reviewing", "shortlisted", "rejected", "hired"];

    if (status && !allowedStatuses.includes(status)) {
      return res.status(400).json({ message: "Invalid application status" });
    }

    const update = {};
    if (status) update.status = status;
    if (typeof adminNote === "string") {
      update.adminNote = sanitizeString(adminNote, 500);
    }

    const application = await CareerApplication.findByIdAndUpdate(
      id,
      { $set: update },
      { new: true }
    ).lean();

    if (!application) {
      return res.status(404).json({ message: "Application not found" });
    }

    res.json({ application });
  } catch (error) {
    console.error("updateAdminCareerApplicationStatus error:", error);
    res.status(500).json({ message: "Failed to update application status" });
  }
};

export const deleteAdminCareerApplication = async (req, res) => {
  try {
    const { id } = req.params;
    const deleted = await CareerApplication.findByIdAndDelete(id).lean();
    if (!deleted) {
      return res.status(404).json({ message: "Application not found" });
    }
    res.json({ message: "Application deleted", id });
  } catch (error) {
    console.error("deleteAdminCareerApplication error:", error);
    res.status(500).json({ message: "Failed to delete application" });
  }
};
