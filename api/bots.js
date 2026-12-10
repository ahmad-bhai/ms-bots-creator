const FIREBASE_BASE = "https://leaderboard-fa467-default-rtdb.firebaseio.com";
const TELEGRAM_API_BASE = "https://api.telegram.org";

function normalizePath(path) {
  return String(path || "").replace(/^\/+|\/+$/g, "");
}

async function fbGet(path) {
  try {
    const clean = normalizePath(path);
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

async function fbDelete(path) {
  try {
    const clean = normalizePath(path);
    const res = await fetch(`${FIREBASE_BASE}/${clean}.json`, {
      method: "DELETE"
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

async function appendSystemLog(action, detail = "") {
  try {
    const existing = (await fbGet("admin_logs")) || [];
    const logs = Array.isArray(existing) ? existing : Object.values(existing);
    logs.push({
      id: "log_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      time: new Date().toISOString(),
      action,
      detail
    });
    if (logs.length > 300) {
      logs.splice(0, logs.length - 300);
    }
    await fbPut("admin_logs", logs);
  } catch (_) {
    // Ignore log error
  }
}

async function fetchTelegramBotInfo(token) {
  const cleanToken = String(token || "").trim();
  if (!cleanToken) return { ok: false, username: "", firstName: "", id: null };

  try {
    const res = await fetch(`${TELEGRAM_API_BASE}/bot${encodeURIComponent(cleanToken)}/getMe`);
    const data = await res.json();
    if (data && data.ok && data.result) {
      const rawUsername = String(data.result.username || "").trim();
      return {
        ok: true,
        username: rawUsername ? (rawUsername.startsWith("@") ? rawUsername : "@" + rawUsername) : "",
        firstName: data.result.first_name || "",
        id: data.result.id || null
      };
    }
    return { ok: false, username: "", firstName: "", id: null };
  } catch (_) {
    return { ok: false, username: "", firstName: "", id: null };
  }
}

async function registerTelegramWebhook(token, botId, req) {
  const cleanToken = String(token || "").trim();
  if (!cleanToken || !botId) return false;

  const proto = req.headers["x-forwarded-proto"] || "https";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "";
  if (!host) return false;

  const webhookUrl = `${proto}://${host}/api/webhook/${encodeURIComponent(botId)}`;
  try {
    const res = await fetch(`${TELEGRAM_API_BASE}/bot${encodeURIComponent(cleanToken)}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: webhookUrl,
        allowed_updates: [
          "message",
          "edited_message",
          "channel_post",
          "edited_channel_post",
          "callback_query",
          "inline_query",
          "message_reaction",
          "chat_join_request",
          "chat_member",
          "my_chat_member",
          "pre_checkout_query"
        ]
      })
    });
    const data = await res.json();
    return Boolean(data && data.ok);
  } catch (_) {
    return false;
  }
}

async function verifySessionUser(userId, loginKey) {
  const uid = String(userId || "").trim();
  const key = String(loginKey || "").trim();
  if (!uid || !key) return { ok: false, reason: "Missing session credentials." };

  let user = await fbGet(`users/${uid}`);
  let resolvedUserId = uid;

  if (!user) {
    const allUsers = (await fbGet("users")) || {};
    for (const [k, val] of Object.entries(allUsers)) {
      if (val && (String(val.userId || "") === uid || String(k) === uid)) {
        user = val;
        resolvedUserId = val.userId || k;
        break;
      }
    }
  }

  if (!user) {
    return { ok: false, reason: "Account not found." };
  }
  if (user.banned === true) {
    return { ok: false, reason: "Account is banned by admin." };
  }
  if (user.loginKey && String(user.loginKey) !== key) {
    return { ok: false, reason: "Session expired or logged out." };
  }

  return { ok: true, user, resolvedUserId };
}

function generateBotId() {
  const digits = Math.floor(100000 + Math.random() * 900000);
  return `ms_${digits}`;
}

export default async function handler(req, res) {
  const method = String(req.method || "GET").toUpperCase();
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const action = String(req.query.action || body.action || "").trim().toLowerCase();

  const userId = String(req.query.userId || body.userId || "").trim();
  const loginKey = String(req.query.loginKey || body.loginKey || "").trim();

  const auth = await verifySessionUser(userId, loginKey);
  if (!auth.ok) {
    return res.status(401).json({ ok: false, error: auth.reason });
  }

  const activeUserId = auth.resolvedUserId || userId;

  try {
    if (method === "GET" && (!action || action === "list")) {
      const allBots = (await fbGet("bots")) || {};
      const userBots = Object.entries(allBots)
        .map(([key, b]) => ({ ...(b || {}), id: (b && b.id) || key }))
        .filter(b => String(b.userId) === activeUserId || String(b.userId) === userId);

      for (const botItem of userBots) {
        if (botItem.token && !botItem.username) {
          const info = await fetchTelegramBotInfo(botItem.token);
          if (info.username) {
            botItem.username = info.username;
            await fbPatch(`bots/${botItem.id}`, { username: info.username });
          }
        }
      }

      return res.status(200).json({ ok: true, bots: userBots });
    }

    if (method === "POST" && action === "create") {
      const name = String(body.name || "").trim();
      const token = String(body.token || "").trim();
      const status = body.status === "works" ? "works" : "stopped";

      if (!name) {
        return res.status(400).json({ ok: false, error: "Bot name is required." });
      }

      const id = generateBotId();
      let username = String(body.username || "").trim();

      if (token) {
        const info = await fetchTelegramBotInfo(token);
        if (info.username) username = info.username;
        if (status === "works") {
          await registerTelegramWebhook(token, id, req);
        }
      }

      const newBot = {
        id,
        userId: activeUserId,
        name,
        username,
        token,
        status,
        commands: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      await fbPut(`bots/${id}`, newBot);
      await appendSystemLog("BOT_CREATED", `User ${activeUserId} created bot "${name}" (${id})${username ? " " + username : ""}`);

      return res.status(200).json({ ok: true, bot: newBot });
    }

    if ((method === "POST" || method === "PUT" || method === "PATCH") && action === "update") {
      const botId = String(body.botId || body.id || req.query.botId || "").trim();
      if (!botId) {
        return res.status(400).json({ ok: false, error: "botId is required." });
      }

      const existingBot = await fbGet(`bots/${botId}`);
      if (!existingBot) {
        return res.status(404).json({ ok: false, error: "Bot not found." });
      }
      if (String(existingBot.userId) !== activeUserId && String(existingBot.userId) !== userId) {
        return res.status(403).json({ ok: false, error: "You do not own this bot." });
      }

      const nextName = body.name !== undefined ? String(body.name).trim() : existingBot.name;
      const nextToken = body.token !== undefined ? String(body.token).trim() : String(existingBot.token || "").trim();
      const nextStatus =
        body.status !== undefined
          ? (body.status === "works" ? "works" : "stopped")
          : (existingBot.status === "works" ? "works" : "stopped");
      const nextCommands = Array.isArray(body.commands) ? body.commands : (existingBot.commands || []);

      let nextUsername = body.username !== undefined ? String(body.username).trim() : String(existingBot.username || "").trim();

      if (nextToken) {
        const info = await fetchTelegramBotInfo(nextToken);
        if (info.username) {
          nextUsername = info.username;
        }
        if (nextStatus === "works") {
          await registerTelegramWebhook(nextToken, botId, req);
        }
      }

      const updatedFields = {
        name: nextName || existingBot.name,
        token: nextToken,
        username: nextUsername,
        status: nextStatus,
        commands: nextCommands,
        updatedAt: new Date().toISOString()
      };

      await fbPatch(`bots/${botId}`, updatedFields);
      const fullBot = { ...existingBot, ...updatedFields, id: botId };

      await appendSystemLog(
        "BOT_UPDATED",
        `User ${activeUserId} updated bot ${botId} (${fullBot.username || "no username"}, status=${fullBot.status})`
      );

      return res.status(200).json({ ok: true, bot: fullBot });
    }

    if ((method === "DELETE" || method === "POST") && action === "delete") {
      const botId = String(body.botId || body.id || req.query.botId || "").trim();
      if (!botId) {
        return res.status(400).json({ ok: false, error: "botId is required." });
      }

      const existingBot = await fbGet(`bots/${botId}`);
      if (!existingBot) {
        return res.status(404).json({ ok: false, error: "Bot not found." });
      }
      if (String(existingBot.userId) !== activeUserId && String(existingBot.userId) !== userId) {
        return res.status(403).json({ ok: false, error: "You do not own this bot." });
      }

      await fbDelete(`bots/${botId}`);
      await fbDelete(`bot_props/${botId}`);
      await fbDelete(`bot_state/${botId}`);
      await fbDelete(`bot_schedule/${botId}`);
      await appendSystemLog("BOT_DELETED", `User ${activeUserId} deleted bot ${botId}`);

      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ ok: false, error: "Unsupported bots action." });
  } catch (err) {
    console.error("api/bots error:", err);
    return res.status(500).json({ ok: false, error: "Failed to process bot request." });
  }
}
