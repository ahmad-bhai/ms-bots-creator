import crypto from "crypto";

const FIREBASE_BASE = "https://leaderboard-fa467-default-rtdb.firebaseio.com";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "Ahmad Bhai00";
const ADMIN_SECRET = process.env.ADMIN_SECRET || "MS_BOTS_ADMIN_SECRET_2026";

function signToken(payloadStr) {
  return crypto.createHmac("sha256", ADMIN_SECRET).update(payloadStr).digest("hex");
}

function createAdminSessionToken() {
  const payload = Buffer.from(
    JSON.stringify({ role: "admin", iat: Date.now(), exp: Date.now() + 24 * 60 * 60 * 1000 })
  ).toString("base64url");
  const sig = signToken(payload);
  return `${payload}.${sig}`;
}

function verifyAdminToken(token) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 2) return false;
    const [payload, sig] = parts;
    const expected = signToken(payload);
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return parsed?.role === "admin" && Number(parsed?.exp || 0) > Date.now();
  } catch (_) {
    return false;
  }
}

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

async function fbPatch(path, data) {
  const clean = String(path || "").replace(/^\/+|\/+$/g, "");
  const res = await fetch(`${FIREBASE_BASE}/${clean}.json`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data)
  });
  return res.ok;
}

async function appendAdminLog(action, detail = "") {
  const logs = (await fbGet("admin_logs")) || [];
  const arr = Array.isArray(logs) ? logs : Object.values(logs);
  arr.push({
    id: "log_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
    time: new Date().toISOString(),
    action,
    detail
  });
  if (arr.length > 300) arr.splice(0, arr.length - 300);
  await fbPut("admin_logs", arr);
}

export default async function handler(req, res) {
  const action = String(req.query.action || req.body?.action || "").trim();

  if (req.method === "POST" && action === "login") {
    const password = String(req.body?.password || "");
    if (password !== ADMIN_PASSWORD) {
      await appendAdminLog("FAILED_LOGIN", "Invalid admin password attempt");
      return res.status(401).json({ ok: false, error: "Invalid admin password." });
    }
    const adminToken = createAdminSessionToken();
    await appendAdminLog("ADMIN_LOGIN", "Admin logged into panel");
    return res.status(200).json({ ok: true, adminToken });
  }

  const authHeader = String(req.headers.authorization || "");
  const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const token = bearerToken || String(req.query.adminToken || req.body?.adminToken || "").trim();

  if (!verifyAdminToken(token)) {
    return res.status(401).json({ ok: false, error: "Unauthorized admin session." });
  }

  try {
    if (req.method === "GET" && action === "overview") {
      const rawUsers = (await fbGet("users")) || {};
      const rawBots = (await fbGet("bots")) || {};
      const rawLogs = (await fbGet("admin_logs")) || [];

      const users = Object.entries(rawUsers).map(([uid, u]) => ({
        userId: u.userId || uid,
        email: u.email || "N/A",
        banned: Boolean(u.banned),
        banReason: u.banReason || "",
        hasActiveSession: Boolean(u.loginKey),
        createdAt: u.createdAt || null
      }));

      const bots = Object.entries(rawBots).map(([bid, b]) => ({
        id: b.id || bid,
        userId: b.userId || "unknown",
        name: b.name || "Bot",
        username: b.username || "",
        status: b.status || "stopped"
      }));

      const logs = Array.isArray(rawLogs) ? rawLogs.slice().reverse() : Object.values(rawLogs).reverse();

      return res.status(200).json({
        ok: true,
        users,
        bots,
        logs
      });
    }

    if (req.method === "POST" && action === "ban") {
      const userId = String(req.body?.userId || "").trim();
      const reason = String(req.body?.reason || "Banned by Admin").trim();
      if (!userId) return res.status(400).json({ ok: false, error: "userId required" });

      await fbPatch(`users/${userId}`, {
        banned: true,
        banReason: reason,
        loginKey: null
      });
      await appendAdminLog("BAN_USER", `User ${userId} banned (${reason})`);
      return res.status(200).json({ ok: true });
    }

    if (req.method === "POST" && action === "unban") {
      const userId = String(req.body?.userId || "").trim();
      if (!userId) return res.status(400).json({ ok: false, error: "userId required" });

      await fbPatch(`users/${userId}`, {
        banned: false,
        banReason: ""
      });
      await appendAdminLog("UNBAN_USER", `User ${userId} unbanned`);
      return res.status(200).json({ ok: true });
    }

    if (req.method === "POST" && action === "logout-user") {
      const userId = String(req.body?.userId || "").trim();
      if (!userId) return res.status(400).json({ ok: false, error: "userId required" });

      await fbPatch(`users/${userId}`, {
        loginKey: null
      });
      await appendAdminLog("LOGOUT_USER", `Force-logged out user ${userId}`);
      return res.status(200).json({ ok: true });
    }

    if (req.method === "POST" && action === "clear-logs") {
      await fbPut("admin_logs", [{
        id: "log_" + Date.now(),
        time: new Date().toISOString(),
        action: "LOGS_CLEARED",
        detail: "Admin cleared logs"
      }]);
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ ok: false, error: "Unknown admin action." });
  } catch (err) {
    console.error("Admin API error:", err);
    return res.status(500).json({ ok: false, error: "Internal server error." });
  }
}
