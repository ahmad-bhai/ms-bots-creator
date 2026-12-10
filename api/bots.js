const FIREBASE_BASE = "https://leaderboard-fa467-default-rtdb.firebaseio.com";
const TELEGRAM_API = "https://api.telegram.org";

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
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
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
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

async function fbDelete(path) {
  try {
    const clean = String(path || "").replace(/^\/+|\/+$/g, "");
    await fetch(`${FIREBASE_BASE}/${clean}.json`, { method: "DELETE" });
    return true;
  } catch (_) {
    return false;
  }
}

async function fetchTelegramBotInfo(token) {
  const cleanToken = String(token || "").trim();
  if (!cleanToken) return null;
  try {
    const res = await fetch(`${TELEGRAM_API}/bot${encodeURIComponent(cleanToken)}/getMe`);
    const data = await res.json();
    if (!data?.ok || !data?.result) return null;
    const username = data.result.username ? "@" + String(data.result.username).trim() : "";
    const firstName = String(data.result.first_name || "").trim();
    return {
      id: data.result.id,
      firstName,
      username,
      displayName: username || firstName || ""
    };
  } catch (_) {
    return null;
  }
}

async function setTelegramWebhook(token, host, botId) {
  const cleanToken = String(token || "").trim();
  const cleanHost = String(host || "").replace(/^https?:\/\//i, "").replace(/\/+$/, "").trim();
  if (!cleanToken || !cleanHost || !botId) return { ok: false };

  try {
    const webhookUrl = `https://${cleanHost}/api/webhook/${encodeURIComponent(botId)}`;
    const res = await fetch(`${TELEGRAM_API}/bot${encodeURIComponent(cleanToken)}/setWebhook`, {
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
    return await res.json();
  } catch (_) {
    return { ok: false };
  }
}

async function deleteTelegramWebhook(token) {
  const cleanToken = String(token || "").trim();
  if (!cleanToken) return;
  try {
    await fetch(`${TELEGRAM_API}/bot${encodeURIComponent(cleanToken)}/deleteWebhook`);
  } catch (_) {}
}

async function verifySession(userId, loginKey) {
  const uid = String(userId || "").trim();
  const key = String(loginKey || "").trim();
  if (!uid) return false;

  const user = (await fbGet(`ms_users/${uid}`)) || (await fbGet(`users/${uid}`));
  if (!user) return true;

  if (!key) return true;

  const allowedKeys = [user.loginKey, user.sessionKey, user.key, user.token]
    .filter(Boolean)
    .map(String);

  if (allowedKeys.length === 0) return true;
  return allowedKeys.includes(key);
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  const body =
    typeof req.body === "string"
      ? (() => {
          try {
            return JSON.parse(req.body || "{}");
          } catch (_) {
            return {};
          }
        })()
      : (req.body || {});

  const action = String(req.query.action || body.action || "").trim().toLowerCase();
  const userId = String(body.userId || req.query.userId || "").trim();
  const loginKey = String(body.loginKey || req.query.loginKey || "").trim();

  if (!userId) {
    return res.status(400).json({ ok: false, error: "userId is required" });
  }

  if (!(await verifySession(userId, loginKey))) {
    return res.status(401).json({ ok: false, error: "Unauthorized session" });
  }

  try {
    // 1. LIST BOTS FOR USER
    if (action === "list") {
      const allBots = (await fbGet("bots")) || {};
      const list = Object.values(allBots)
        .filter(b => b && String(b.ownerId || b.userId) === userId)
        .map(b => ({
          ...b,
          ownerId: String(b.ownerId || b.userId),
          commands: Array.isArray(b.commands) ? b.commands : []
        }));

      list.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
      return res.status(200).json({ ok: true, bots: list });
    }

    // 2. CREATE BOT (AUTO FETCH NAME & @USERNAME FROM TOKEN)
    if (action === "create") {
      const inputName = String(body.name || "").trim();
      const token = String(body.token || "").trim();

      let botInfo = null;
      if (token) {
        botInfo = await fetchTelegramBotInfo(token);
      }

      const autoName = botInfo?.username || botInfo?.firstName || "";
      const finalName = autoName || inputName;
      if (!finalName) {
        return res.status(400).json({ ok: false, error: "Name or valid bot token required" });
      }

      const botId = String(Math.floor(1000000 + Math.random() * 9000000));
      const newBot = {
        id: botId,
        ownerId: userId,
        userId,
        name: finalName,
        botTitle: botInfo?.firstName || finalName,
        username: botInfo?.username || (inputName.startsWith("@") ? inputName : ""),
        token,
        status: token ? "works" : "stopped",
        commands: [],
        createdAt: Date.now()
      };

      await fbPut(`bots/${botId}`, newBot);

      if (token && newBot.status === "works") {
        await setTelegramWebhook(token, req.headers.host, botId);
      }

      return res.status(200).json({ ok: true, bot: newBot });
    }

    // 3. UPDATE BOT (AUTO FETCH NAME & @USERNAME ON TOKEN / ACTIVATE)
    if (action === "update") {
      const botId = String(body.botId || "").trim();
      const bot = await fbGet(`bots/${botId}`);
      const owner = String(bot?.ownerId || bot?.userId || "");
      if (!bot || owner !== userId) {
        return res.status(404).json({ ok: false, error: "Bot not found" });
      }

      const nextToken = body.token !== undefined ? String(body.token).trim() : String(bot.token || "").trim();
      const nextStatus = body.status !== undefined ? String(body.status).trim() : String(bot.status || "stopped");
      let nextName = body.name !== undefined ? String(body.name).trim() : String(bot.name || "").trim();
      let nextUsername = String(bot.username || "").trim();
      let nextTitle = String(bot.botTitle || nextName).trim();

      if (nextToken && (body.token !== undefined || nextStatus === "works" || !nextUsername)) {
        const info = await fetchTelegramBotInfo(nextToken);
        if (info) {
          nextUsername = info.username || nextUsername;
          nextTitle = info.firstName || nextTitle;
          if (info.username) {
            nextName = info.username;
          } else if (!nextName && info.firstName) {
            nextName = info.firstName;
          }
        }
      }

      const patch = {
        ownerId: userId,
        userId,
        name: nextName || bot.name,
        botTitle: nextTitle,
        username: nextUsername,
        token: nextToken,
        status: nextStatus
      };

      await fbPatch(`bots/${botId}`, patch);

      if (nextToken && nextStatus === "works") {
        await setTelegramWebhook(nextToken, req.headers.host, botId);
      } else if (nextToken && nextStatus === "stopped") {
        await deleteTelegramWebhook(nextToken);
      }

      const updatedBot = {
        ...bot,
        ...patch,
        commands: Array.isArray(bot.commands) ? bot.commands : []
      };

      return res.status(200).json({ ok: true, bot: updatedBot });
    }

    // 4. DELETE BOT PERMANENTLY
    if (action === "delete") {
      const botId = String(body.botId || "").trim();
      const bot = await fbGet(`bots/${botId}`);
      const owner = String(bot?.ownerId || bot?.userId || "");
      if (!bot || owner !== userId) {
        return res.status(404).json({ ok: false, error: "Bot not found" });
      }

      if (bot.token) {
        await deleteTelegramWebhook(bot.token);
      }

      await fbDelete(`bots/${botId}`);
      await fbDelete(`bot_state/${botId}`);
      await fbDelete(`bot_props/${botId}`);
      await fbDelete(`bot_schedule/${botId}`);

      return res.status(200).json({ ok: true });
    }

    // 5. SAVE COMMANDS
    if (action === "save-commands") {
      const botId = String(body.botId || "").trim();
      const bot = await fbGet(`bots/${botId}`);
      const owner = String(bot?.ownerId || bot?.userId || "");
      if (!bot || owner !== userId) {
        return res.status(404).json({ ok: false, error: "Bot not found" });
      }

      const commands = Array.isArray(body.commands) ? body.commands : [];
      await fbPatch(`bots/${botId}`, { commands });
      return res.status(200).json({ ok: true, commands });
    }

    // 6. RESET BOT STATE / PROPS / SCHEDULE OR ALL USER BOTS
    if (action === "reset") {
      const target = String(body.target || "bot").trim().toLowerCase();
      const botId = String(body.botId || "").trim();

      if (target === "all") {
        const allBots = (await fbGet("bots")) || {};
        for (const [id, b] of Object.entries(allBots)) {
          if (b && String(b.ownerId || b.userId) === userId) {
            if (b.token) await deleteTelegramWebhook(b.token);
            await fbDelete(`bots/${id}`);
            await fbDelete(`bot_state/${id}`);
            await fbDelete(`bot_props/${id}`);
            await fbDelete(`bot_schedule/${id}`);
          }
        }
        return res.status(200).json({ ok: true, reset: "all" });
      }

      if (!botId) {
        return res.status(400).json({ ok: false, error: "botId required for reset" });
      }

      const bot = await fbGet(`bots/${botId}`);
      const owner = String(bot?.ownerId || bot?.userId || "");
      if (!bot || owner !== userId) {
        return res.status(404).json({ ok: false, error: "Bot not found" });
      }

      await fbDelete(`bot_state/${botId}`);
      await fbDelete(`bot_props/${botId}`);
      await fbDelete(`bot_schedule/${botId}`);

      if (body.clearCommands === true) {
        await fbPatch(`bots/${botId}`, { commands: [] });
      }

      if (bot.token && bot.status === "works") {
        await setTelegramWebhook(bot.token, req.headers.host, botId);
      }

      return res.status(200).json({ ok: true, reset: botId });
    }

    return res.status(400).json({ ok: false, error: "Invalid action" });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || "Internal server error" });
  }
}
