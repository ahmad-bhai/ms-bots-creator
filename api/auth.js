import crypto from "crypto";

const FIREBASE_BASE = "https://leaderboard-fa467-default-rtdb.firebaseio.com";
const THREE_HOURS_MS = 3 * 60 * 60 * 1000;

function normalizePath(path) {
  return String(path || "").replace(/^\/+|\/+$/g, "");
}

async function fbGet(path) {
  try {
    const clean = normalizePath(path);
    const res = await fetch(`${FIREBASE_BASE}/${clean}.json`);
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

async function fbPut(path, data) {
  try {
    const clean = normalizePath(path);
    const res = await fetch(`${FIREBASE_BASE}/${clean}.json`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

async function fbPatch(path, data) {
  try {
    const clean = normalizePath(path);
    const res = await fetch(`${FIREBASE_BASE}/${clean}.json`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

function hashPassword(password, salt = "") {
  const cleanSalt = salt || crypto.randomBytes(12).toString("hex");
  const hash = crypto.scryptSync(String(password || ""), cleanSalt, 64).toString("hex");
  return `${cleanSalt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !String(storedHash).includes(":")) return false;
  const [salt, originalHex] = String(storedHash).split(":");
  const derivedHex = crypto.scryptSync(String(password || ""), salt, 64).toString("hex");
  const a = Buffer.from(originalHex, "hex");
  const b = Buffer.from(derivedHex, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function makeUserIdFromEmail(email) {
  const hex = crypto.createHash("sha256").update(String(email || "").toLowerCase().trim()).digest("hex");
  return "u_" + hex.slice(0, 14);
}

function createSessionKey() {
  return crypto.randomBytes(24).toString("hex");
}

function generateOtpCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

async function sendOtpViaEmailJs(toEmail, otpCode) {
  const publicKey = process.env.EMAILJS_PUBLIC_KEY || "EcMoAlERszMcL6BTC";
  const serviceId = process.env.EMAILJS_SERVICE_ID || "service_061dfb9";
  const templateId = process.env.EMAILJS_TEMPLATE_ID || "template_fqm10fg";

  try {
    const res = await fetch("https://api.emailjs.com/api/v1.0/email/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lib_version: "4.4.1",
        user_id: publicKey,
        service_id: serviceId,
        template_id: templateId,
        template_params: {
          to_email: toEmail,
          email: toEmail,
          otp: otpCode,
          code: otpCode,
          app_name: "MS BOTS CREATOR"
        }
      })
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

async function findUserByEmail(email) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!cleanEmail) return null;

  const allUsers = (await fbGet("users")) || {};
  for (const [key, val] of Object.entries(allUsers)) {
    if (val && String(val.email || "").trim().toLowerCase() === cleanEmail) {
      return { userId: val.userId || key, data: val };
    }
  }
  return null;
}

export default async function handler(req, res) {
  const method = String(req.method || "GET").toUpperCase();
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const action = String(req.query.action || body.action || "").trim().toLowerCase();

  try {
    // 1. Signup
    if (method === "POST" && action === "signup") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");

      if (!email || !password || password.length < 6) {
        return res.status(400).json({ ok: false, error: "Valid email and 6+ char password required." });
      }

      const existing = await findUserByEmail(email);
      if (existing) {
        return res.status(409).json({ ok: false, error: "Email already registered." });
      }

      const userId = makeUserIdFromEmail(email);
      const loginKey = createSessionKey();
      const now = Date.now();

      const userRecord = {
        userId,
        email,
        passwordHash: hashPassword(password),
        loginKey,
        banned: false,
        banReason: "",
        lastOtpVerifiedAt: now,
        otpCode: null,
        otpExpiresAt: null,
        createdAt: new Date(now).toISOString(),
        lastLoginAt: new Date(now).toISOString()
      };

      await fbPut(`users/${userId}`, userRecord);
      return res.status(200).json({
        ok: true,
        otpRequired: false,
        userId,
        loginKey,
        email
      });
    }

    // 2. Login (3-hour smart OTP window)
    if (method === "POST" && (action === "login" || !action)) {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const submittedOtp = String(body.otp || "").trim();

      if (!email || !password) {
        return res.status(400).json({ ok: false, error: "Email and password are required." });
      }

      const found = await findUserByEmail(email);
      if (!found) {
        return res.status(404).json({ ok: false, error: "Account not found." });
      }

      const { userId, data: user } = found;
      if (user.banned === true) {
        return res.status(403).json({ ok: false, error: user.banReason || "Account is banned." });
      }

      if (!verifyPassword(password, user.passwordHash)) {
        return res.status(401).json({ ok: false, error: "Incorrect password." });
      }

      const now = Date.now();
      const lastVerified = Number(user.lastOtpVerifiedAt || user.createdAtMs || 0);
      const elapsedSinceOtp = now - lastVerified;
      const needsOtpNow = !lastVerified || elapsedSinceOtp >= THREE_HOURS_MS;

      // If 3 hours have passed and user hasn't submitted OTP yet -> send OTP and ask for code
      if (needsOtpNow && !submittedOtp) {
        const otpCode = generateOtpCode();
        const otpExpiresAt = now + 10 * 60 * 1000; // 10 minutes to enter OTP

        await fbPatch(`users/${userId}`, {
          otpCode,
          otpExpiresAt
        });

        await sendOtpViaEmailJs(email, otpCode);

        return res.status(200).json({
          ok: true,
          otpRequired: true,
          userId,
          email,
          message: "3 hours passed since last OTP. Verification code sent to your email."
        });
      }

      // If OTP was required/submitted, verify it
      if (needsOtpNow && submittedOtp) {
        if (!user.otpCode || String(user.otpCode).trim() !== submittedOtp) {
          return res.status(400).json({ ok: false, otpRequired: true, error: "Invalid OTP code." });
        }
        if (user.otpExpiresAt && now > Number(user.otpExpiresAt)) {
          return res.status(400).json({ ok: false, otpRequired: true, error: "OTP expired. Login again for a new OTP." });
        }
      }

      // Issue fresh persistent session key (within 3 hours window, OTP is NOT sent again)
      const loginKey = createSessionKey();
      const updatePayload = {
        loginKey,
        otpCode: null,
        otpExpiresAt: null,
        lastLoginAt: new Date(now).toISOString()
      };

      if (needsOtpNow) {
        updatePayload.lastOtpVerifiedAt = now;
      }

      await fbPatch(`users/${userId}`, updatePayload);

      return res.status(200).json({
        ok: true,
        otpRequired: false,
        userId,
        loginKey,
        email
      });
    }

    // 3. Logout (clears session key on server; client also clears localStorage)
    if (method === "POST" || method === "GET") {
      if (action === "logout") {
        const userId = String(req.query.userId || body.userId || "").trim();
        if (userId) {
          await fbPatch(`users/${userId}`, { loginKey: null });
        }
        if (method === "GET") {
          return res.redirect(302, "/sign-in");
        }
        return res.status(200).json({ ok: true });
      }
    }

    return res.status(400).json({ ok: false, error: "Invalid auth action." });
  } catch (err) {
    console.error("api/auth error:", err);
    return res.status(500).json({ ok: false, error: "Authentication error." });
  }
}
