import crypto from "crypto";

const FIREBASE_BASE = "https://leaderboard-fa467-default-rtdb.firebaseio.com";
const ADMIN_PASSWORD = String(process.env.ADMIN_PANEL_PASSWORD || "Ahmad Bhai00");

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

async function appendAdminLog(action, details = {}) {
  const logs = (await fbGet("admin_logs")) || [];
  const list = Array.isArray(logs) ? logs : Object.values(logs);
  list.unshift({
    id: "log_" + Date.now() + "_" + crypto.randomBytes(2).toString("hex"),
    action,
    at: new Date().toISOString(),
    ...details
  });
  await fbPut("admin_logs", list.slice(0, 200));
}

async function verifyAdminSession(adminToken) {
  if (!adminToken) return false;
  const sessions = (await fbGet("admin_sessions")) || {};
  const sess = sessions[String(adminToken)];
  if (!sess) return false;
  if (sess.expiresAt && Date.now() > Number(sess.expiresAt)) return false;
  return true;
}

export default async function handler(req, res) {
  const action = String(req.query.action || req.body?.action || "").trim();
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const adminToken = String(
    body.adminToken || req.headers["x-admin-token"] || req.query.adminToken || ""
  ).trim();

  try {
    // 1. Admin Login (password checked strictly on backend)
    if (action === "login") {
      const password = String(body.password || "");
      if (password !== ADMIN_PASSWORD) {
        return res.status(401).json({ ok: false, error: "Invalid admin password." });
      }

      const token = crypto.randomBytes(24).toString("hex");
      const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
      const sessions = (await fbGet("admin_sessions")) || {};
      sessions[token] = { createdAt: Date.now(), expiresAt };
      await fbPut("admin_sessions", sessions);
      await appendAdminLog("ADMIN_LOGIN", { ip: req.headers["x-forwarded-for"] || "server" });

      return res.status(200).json({ ok: true, adminToken: token, expiresAt });
    }

    // 2. Admin Logout
    if (action === "logout") {
      if (adminToken) {
        const sessions = (await fbGet("admin_sessions")) || {};
        delete sessions[adminToken];
        await fbPut("admin_sessions", sessions);
        await appendAdminLog("ADMIN_LOGOUT", { tokenPrefix: adminToken.slice(0, 8) });
      }
      return res.status(200).json({ ok: true });
    }

    // All remaining actions require a valid backend admin session
    const isValid = await verifyAdminSession(adminToken);
    if (!isValid) {
      return res.status(401).json({ ok: false, error: "Unauthorized admin session." });
    }

    // 3. Overview: Users, Banned Users, Bots & Logs
    if (action === "overview") {
      const rawUsers = (await fbGet("users")) || {};
      const rawBots = (await fbGet("bots")) || {};
      const banned = (await fbGet("banned_users")) || {};
      const rawLogs = (await fbGet("admin_logs")) || [];

      const botsArr = Array.isArray(rawBots) ? rawBots.filter(Boolean) : Object.values(rawBots);
      const usersList = Object.entries(rawUsers).map(([key, u]) => {
        const userId = String(u?.userId || key);
        const userBots = botsArr.filter(b => String(b?.userId) === userId);
        return {
          userId,
          email: u?.email || "N/A",
          createdAt: u?.createdAt || null,
          lastLogin: u?.lastLogin || null,
          banned: Boolean(banned[userId]),
          banReason: banned[userId]?.reason || "",
          botsCount: userBots.length
        };
      });

      const logsList = Array.isArray(rawLogs) ? rawLogs : Object.values(rawLogs);

      return res.status(200).json({
        ok: true,
        users: usersList,
        totalBots: botsArr.length,
        logs: logsList.slice(0, 100)
      });
    }

    // 4. Ban User
    if (action === "ban") {
      const targetUserId = String(body.userId || "").trim();
      const reason = String(body.reason || "Banned by Admin").trim();
      if (!targetUserId) {
        return res.status(400).json({ ok: false, error: "User ID is required." });
      }

      const banned = (await fbGet("banned_users")) || {};
      banned[targetUserId] = {
        userId: targetUserId,
        reason,
        bannedAt: new Date().toISOString()
      };
      await fbPut("banned_users", banned);
      await fbPatch(`users/${targetUserId}`, { banned: true, loginKey: null });
      await appendAdminLog("BAN_USER", { targetUserId, reason });

      return res.status(200).json({ ok: true });
    }

    // 5. Unban User
    if (action === "unban") {
      const targetUserId = String(body.userId || "").trim();
      if (!targetUserId) {
        return res.status(400).json({ ok: false, error: "User ID is required." });
      }

      const banned = (await fbGet("banned_users")) || {};
      delete banned[targetUserId];
      await fbPut("banned_users", banned);
      await fbPatch(`users/${targetUserId}`, { banned: false });
      await appendAdminLog("UNBAN_USER", { targetUserId });

      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ ok: false, error: "Unsupported admin action." });
  } catch (err) {
    console.error("Admin API error:", err);
    return res.status(500).json({ ok: false, error: "Server error in admin API." });
  }
}
