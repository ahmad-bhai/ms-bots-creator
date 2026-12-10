const FIREBASE_BASE = "https://leaderboard-fa467-default-rtdb.firebaseio.com";
const TELEGRAM_API_BASE = "https://api.telegram.org";

async function fbGet(path) {
  try {
    const clean = String(path || "").replace(/^\/+|\/+$/g, "");
    const res = await fetch(`${FIREBASE_BASE}/${clean}.json`, {
      method: "GET",
      headers: { Accept: "application/json" }
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

async function fbPut(path, data) {
  try {
    const clean = String(path || "").replace(/^\/+|\/+$/g, "");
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
    const clean = String(path || "").replace(/^\/+|\/+$/g, "");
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

async function fbDelete(path) {
  try {
    const clean = String(path || "").replace(/^\/+|\/+$/g, "");
    const res = await fetch(`${FIREBASE_BASE}/${clean}.json`, {
      method: "DELETE"
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

async function appendSystemLog(action, detail = "", userId = "") {
  try {
    const existing = (await fbGet("admin_logs")) || [];
    const arr = Array.isArray(existing) ? existing : Object.values(existing);
    arr.push({
      id: "log_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      time: new Date().toISOString(),
      action,
      detail: userId ? `[User ${userId}] ${detail}` : detail
    });
    if (arr.length > 300) arr.splice(0, arr.length - 300);
    await fbPut("admin_logs", arr);
  } catch (_) {}
}

async function fetchTelegramBotInfo(token) {
  const cleanToken = String(token || "").trim();
  if (!cleanToken) return null;
  try {
    const res = await fetch(`${TELEGRAM_API_BASE}/bot${encodeURIComponent(cleanToken)}/getMe`);
    const data = await res.json();
    if (data?.ok && data?.result) {
      return {
        id: data.result.id || null,
        firstName: data.result.first_name || "",
        username: data.result.username ? "@" + String(data.result.username).trim() : ""
      };
    }
    return null;
  } catch (_) {
    return null;
  }
}

async function verifySessionUser(userId, loginKey) {
  const uid = String(userId || "").trim();
  const key = String(loginKey || "").trim();
  if (!uid || !key) {
    return { ok: false, error: "Invalid session credentials." };
  }

  const user = await fbGet(`users/${uid}`);
  if (!user) {
    return { ok: false, error: "User account not found." };
  }

  if (user.banned) {
    return { ok: false, banned: true, error: user.banReason || "Your account has been banned by admin." };
  }

  if (!user.loginKey || String(user.loginKey) !== key) {
    return { ok: false, error: "Session expired or logged out." };
  }

  return { ok: true, user };
}

export default async function handler(req, res) {
  const action = String(req.query.action || req.body?.action || "").trim();

  const userId =
    req.method === "GET"
      ? String(req.query.userId || "").trim()
      : String(req.body?.userId || "").trim();

  const loginKey =
    req.method === "GET"
      ? String(req.query.loginKey || "").trim()
      : String(req.body?.loginKey || "").trim();

  const authCheck = await verifySessionUser(userId, loginKey);
  if (!authCheck.ok) {
    return res.status(401).json({
      ok: false,
      banned: Boolean(authCheck.banned),
      error: authCheck.error
    });
  }

  try {
    // 1. LIST BOTS FOR CURRENT USER
    if (req.method === "GET" && action === "list") {
      const allBots = (await fbGet("bots")) || {};
      const list = Object.entries(allBots)
        .map(([id, b]) => ({ ...b, id: b.id || id }))
        .filter(b => String(b.userId) === userId)
        .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

      return res.status(200).json({ ok: true, bots: list });
    }

    // 2. CREATE NEW BOT
    if (req.method === "POST" && action === "create") {
      const name = String(req.body?.name || "").trim();
      const token = String(req.body?.token || "").trim();

      if (!name) {
        return res.status(400).json({ ok: false, error: "Bot name is required." });
      }

      let username = "";
      if (token) {
        const info = await fetchTelegramBotInfo(token);
        if (info?.username) username = info.username;
      }

      const botId = String(Math.floor(1000000 + Math.random() * 9000000));
      const newBot = {
        id: botId,
        userId,
        name,
        username,
        token,
        status: token ? "works" : "stopped",
        commands: [],
        createdAt: Date.now(),
        updatedAt: Date.now()
      };

      await fbPut(`bots/${botId}`, newBot);
      await appendSystemLog("BOT_CREATED", `Created bot "${name}" (${botId})${username ? " " + username : ""}`, userId);

      return res.status(200).json({ ok: true, bot: newBot });
    }

    // 3. UPDATE BOT (Name, Token, Status, Auto-Fetch @username)
    if (req.method === "POST" && action === "update") {
      const botId = String(req.body?.botId || "").trim();
      if (!botId) {
        return res.status(400).json({ ok: false, error: "botId is required." });
      }

      const existing = await fbGet(`bots/${botId}`);
      if (!existing || String(existing.userId) !== userId) {
        return res.status(404).json({ ok: false, error: "Bot not found." });
      }

      const nextName =
        req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
      const nextToken =
        req.body?.token !== undefined ? String(req.body.token).trim() : (existing.token || "");
      const nextStatus =
        req.body?.status !== undefined ? String(req.body.status).trim() : (existing.status || "stopped");

      if (!nextName) {
        return res.status(400).json({ ok: false, error: "Bot name cannot be empty." });
      }

      let nextUsername = existing.username || "";
      if (nextToken) {
        const info = await fetchTelegramBotInfo(nextToken);
        if (info?.username) {
          nextUsername = info.username;
        }
      } else {
        nextUsername = "";
      }

      const patchData = {
        name: nextName,
        token: nextToken,
        username: nextUsername,
        status: nextStatus,
        updatedAt: Date.now()
      };

      await fbPatch(`bots/${botId}`, patchData);
      await appendSystemLog(
        "BOT_UPDATED",
        `Updated bot "${nextName}" (${botId}) -> status=${nextStatus}${nextUsername ? ", " + nextUsername : ""}`,
        userId
      );

      return res.status(200).json({
        ok: true,
        bot: { ...existing, ...patchData }
      });
    }

    // 4. DELETE BOT
    if (req.method === "POST" && action === "delete") {
      const botId = String(req.body?.botId || "").trim();
      if (!botId) {
        return res.status(400).json({ ok: false, error: "botId is required." });
      }

      const existing = await fbGet(`bots/${botId}`);
      if (!existing || String(existing.userId) !== userId) {
        return res.status(404).json({ ok: false, error: "Bot not found." });
      }

      await fbDelete(`bots/${botId}`);
      await fbDelete(`bot_props/${botId}`);
      await fbDelete(`bot_state/${botId}`);
      await fbDelete(`bot_schedule/${botId}`);
      await appendSystemLog("BOT_DELETED", `Deleted bot "${existing.name}" (${botId})`, userId);

      return res.status(200).json({ ok: true });
    }

    // 5. SAVE BOT COMMANDS
    if (req.method === "POST" && action === "save-commands") {
      const botId = String(req.body?.botId || "").trim();
      const commands = Array.isArray(req.body?.commands) ? req.body.commands : [];

      if (!botId) {
        return res.status(400).json({ ok: false, error: "botId is required." });
      }

      const existing = await fbGet(`bots/${botId}`);
      if (!existing || String(existing.userId) !== userId) {
        return res.status(404).json({ ok: false, error: "Bot not found." });
      }

      await fbPatch(`bots/${botId}`, {
        commands,
        updatedAt: Date.now()
      });

      return res.status(200).json({ ok: true, count: commands.length });
    }

    return res.status(400).json({ ok: false, error: "Unsupported bots action." });
  } catch (err) {
    console.error("Bots API error:", err);
    return res.status(500).json({ ok: false, error: "Server error while processing bots request." });
  }
}
