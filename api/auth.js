import crypto from "crypto";

const FIREBASE_BASE = "https://leaderboard-fa467-default-rtdb.firebaseio.com";

async function fbGet(path) {
  const clean = String(path || "").replace(/^\/+|\/+$/g, "");
  const res = await fetch(`${FIREBASE_BASE}/${clean}.json`);
  if (!res.ok) return null;
  return await res.json();
}

async function fbPut(path, data) {
  const clean = String(path || "").replace(/^\/+|\/+$/g, "");
  const res = await fetch(`${FIREBASE_BASE}/${clean}.json`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data)
  });
  return res.ok;
}

function hashPassword(password) {
  return crypto.createHash("sha256").update(String(password || "")).digest("hex");
}

function findUserByEmail(usersObj, email) {
  const target = String(email || "").trim().toLowerCase();
  if (!usersObj || typeof usersObj !== "object") return null;
  for (const [key, val] of Object.entries(usersObj)) {
    if (val && String(val.email || "").trim().toLowerCase() === target) {
      return { key, data: val };
    }
  }
  return null;
}

export default async function handler(req, res) {
  const action = String(req.query.action || req.body?.action || "").trim();
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});

  try {
    // 1. Direct Sign Up
    if (action === "signup") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!email || !password) {
        return res.status(400).json({ ok: false, error: "Email and password are required." });
      }

      const users = (await fbGet("users")) || {};
      const existing = findUserByEmail(users, email);
      if (existing) {
        return res.status(400).json({ ok: false, error: "Account already exists. Please sign in." });
      }

      const userId = "u_" + crypto.randomBytes(6).toString("hex");
      const loginKey = crypto.randomBytes(16).toString("hex");
      const newUser = {
        userId,
        email,
        passwordHash: hashPassword(password),
        loginKey,
        createdAt: new Date().toISOString(),
        lastLogin: new Date().toISOString()
      };

      await fbPut(`users/${userId}`, newUser);
      return res.status(200).json({ ok: true, userId, email, loginKey });
    }

    // 2. Direct Login (creates account automatically if new email, or logs in existing user)
    if (action === "login") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!email || !password) {
        return res.status(400).json({ ok: false, error: "Email and password are required." });
      }

      const users = (await fbGet("users")) || {};
      const found = findUserByEmail(users, email);
      const pwHash = hashPassword(password);
      const loginKey = crypto.randomBytes(16).toString("hex");

      if (!found) {
        const userId = "u_" + crypto.randomBytes(6).toString("hex");
        const createdUser = {
          userId,
          email,
          passwordHash: pwHash,
          loginKey,
          createdAt: new Date().toISOString(),
          lastLogin: new Date().toISOString()
        };
        await fbPut(`users/${userId}`, createdUser);
        return res.status(200).json({ ok: true, userId, email, loginKey });
      }

      const targetKey = found.data.userId || found.key;
      if (found.data.passwordHash && found.data.passwordHash !== pwHash) {
        return res.status(401).json({ ok: false, error: "Incorrect password." });
      }

      const updatedUser = {
        ...found.data,
        userId: targetKey,
        passwordHash: found.data.passwordHash || pwHash,
        loginKey,
        lastLogin: new Date().toISOString()
      };
      await fbPut(`users/${targetKey}`, updatedUser);

      return res.status(200).json({ ok: true, userId: targetKey, email, loginKey });
    }

    // 3. Verify Session (always valid when userId exists)
    if (action === "verify") {
      const userId = String(body.userId || req.query.userId || "").trim();
      if (!userId) {
        return res.status(200).json({ ok: false });
      }
      const user = await fbGet(`users/${userId}`);
      if (!user) {
        return res.status(200).json({ ok: false });
      }
      return res.status(200).json({ ok: true, userId, email: user.email || "" });
    }

    // 4. Logout
    if (action === "logout") {
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ ok: false, error: "Invalid auth action." });
  } catch (err) {
    console.error("Auth API error:", err);
    return res.status(500).json({ ok: false, error: "Authentication server error." });
  }
}
