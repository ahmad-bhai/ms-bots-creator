import crypto from "crypto";

const FIREBASE_BASE = "https://leaderboard-fa467-default-rtdb.firebaseio.com";

function hashPassword(pw) {
  return crypto.createHash("sha256").update(String(pw)).digest("hex");
}

function generate8DigitUserId() {
  return String(Math.floor(10000000 + Math.random() * 90000000));
}

function generateUniqueLoginKey() {
  return "mskey_" + crypto.randomBytes(20).toString("hex");
}

async function fbGet(path) {
  const res = await fetch(`${FIREBASE_BASE}/${path}.json`);
  if (!res.ok) return null;
  return await res.json();
}

async function fbPut(path, data) {
  const res = await fetch(`${FIREBASE_BASE}/${path}.json`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data)
  });
  return await res.json();
}

async function fbPatch(path, data) {
  const res = await fetch(`${FIREBASE_BASE}/${path}.json`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data)
  });
  return await res.json();
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  const action = String(req.query.action || "");
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});

  try {
    // 1. LOGOUT: /logout?key={loginkey}
    if (action === "logout") {
      const key = String(req.query.key || "").trim();
      if (key) {
        const users = (await fbGet("ms_users")) || {};
        for (const [uid, u] of Object.entries(users)) {
          if (u && u.loginKey === key) {
            await fbPatch(`ms_users/${uid}`, { loginKey: "" });
            break;
          }
        }
      }
      res.writeHead(302, { Location: "/sign-in.html" });
      return res.end();
    }

    // 2. SIGN UP
    if (action === "signup") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!email || !password) return res.status(400).json({ ok: false, error: "Email and password required" });

      const users = (await fbGet("ms_users")) || {};
      const exists = Object.values(users).find(u => u && u.email === email);
      if (exists) return res.status(400).json({ ok: false, error: "Email already registered" });

      const userId = generate8DigitUserId();
      const loginKey = generateUniqueLoginKey();

      await fbPut(`ms_users/${userId}`, {
        userId,
        email,
        passwordHash: hashPassword(password),
        loginKey,
        createdAt: Date.now()
      });

      return res.status(200).json({
        ok: true,
        session: { userId, email, loginKey }
      });
    }

    // 3. CHECK LOGIN CREDENTIALS BEFORE OTP
    if (action === "check-login") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const users = (await fbGet("ms_users")) || {};
      const found = Object.values(users).find(
        u => u && u.email === email && u.passwordHash === hashPassword(password)
      );
      if (!found) return res.status(401).json({ ok: false, error: "Invalid email or password" });
      return res.status(200).json({ ok: true });
    }

    // 4. SIGN IN (Generates a fresh unique loginKey every login)
    if (action === "signin") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const users = (await fbGet("ms_users")) || {};
      const found = Object.values(users).find(
        u => u && u.email === email && u.passwordHash === hashPassword(password)
      );
      if (!found) return res.status(401).json({ ok: false, error: "Invalid credentials" });

      const loginKey = generateUniqueLoginKey();
      await fbPatch(`ms_users/${found.userId}`, { loginKey, lastLogin: Date.now() });

      return res.status(200).json({
        ok: true,
        session: { userId: found.userId, email: found.email, loginKey }
      });
    }

    // 5. CHECK EMAIL FOR FORGET PASSWORD
    if (action === "check-email") {
      const email = String(body.email || "").trim().toLowerCase();
      const users = (await fbGet("ms_users")) || {};
      const found = Object.values(users).find(u => u && u.email === email);
      if (!found) return res.status(404).json({ ok: false, error: "Email not found" });
      return res.status(200).json({ ok: true });
    }

    // 6. FORGET PASSWORD RESET
    if (action === "forget") {
      const email = String(body.email || "").trim().toLowerCase();
      const newPassword = String(body.newPassword || "");
      const users = (await fbGet("ms_users")) || {};
      const found = Object.values(users).find(u => u && u.email === email);
      if (!found) return res.status(404).json({ ok: false, error: "Account not found" });

      await fbPatch(`ms_users/${found.userId}`, {
        passwordHash: hashPassword(newPassword),
        loginKey: ""
      });
      return res.status(200).json({ ok: true });
    }

    // 7. VERIFY SESSION KEY
    if (action === "verify") {
      const userId = String(body.userId || "").trim();
      const loginKey = String(body.loginKey || "").trim();
      if (!userId || !loginKey) return res.status(401).json({ ok: false });

      const user = await fbGet(`ms_users/${userId}`);
      if (!user || user.loginKey !== loginKey) return res.status(401).json({ ok: false });

      return res.status(200).json({ ok: true, user: { userId: user.userId, email: user.email } });
    }

    return res.status(400).json({ ok: false, error: "Invalid action" });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}
