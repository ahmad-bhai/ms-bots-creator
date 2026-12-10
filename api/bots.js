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

async function fbDelete(path) {
  const clean = String(path || "").replace(/^\/+|\/+$/g, "");
  const res = await fetch(`${FIREBASE_BASE}/${clean}.json`, { method: "DELETE" });
  return res.ok;
}

async function fetchTelegramBotUsername(token) {
  const cleanToken = String(token || "").trim();
  if (!cleanToken) return null;
  try {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(cleanToken)}/getMe`);
    const data = await res.json();
    if (data?.ok && data?.result?.username) {
      return "@" + String(data.result.username).trim();
    }
    return null;
  } catch (_) {
    return null;
  }
}

async function isSessionValid(userId, loginKey) {
  if (!userId || !loginKey) return false;
  const banned = (await fbGet(`banned_users/${userId}`)) || null;
  if (banned) return false;
  const user = (await fbGet(`users/${userId}`)) || null;
  return Boolean(user && String(user.loginKey) === String(loginKey));
}

export default async function handler(req, res) {
  const action = String(req.query.action || req.body?.action || "").trim();
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const userId = String(body.userId || req.query.userId || "").trim();
  const loginKey = String(body.loginKey || req.query.loginKey || "").trim();

  if (!(await isSessionValid(userId, loginKey))) {
    return res.status(401).json({ ok: false, error: "Invalid or banned user session." });
  }

  try {
    // 1. List Bots for User
    if (action === "list") {
      const allBots = (await fbGet("bots")) || {};
      const list = Object.values(allBots).filter(b => b && String(b.userId) === userId);
      list.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
      return res.status(200).json({ ok: true, bots: list });
    }

    // 2. Create Bot (auto-fetch @username if token provided)
    if (action === "create") {
      const rawName = String(body.name || "").trim();
      const token = String(body.token || "").trim();
      if (!rawName && !token) {
        return res.status(400).json({ ok: false, error: "Bot name or token is required." });
      }

      let fetchedUsername = null;
      if (token) {
        fetchedUsername = await fetchTelegramBotUsername(token);
      }

      const finalName = fetchedUsername || rawName;
      const botId = String(Math.floor(1000000 + Math.random() * 9000000));
      const newBot = {
        id: botId,
        userId,
        name: finalName,
        username: fetchedUsername || (rawName.startsWith("@") ? rawName : ""),
        token,
        status: token ? "works" : "stopped",
        createdAt: Date.now(),
        commands: []
      };

      await fbPut(`bots/${botId}`, newBot);
      return res.status(200).json({ ok: true, bot: newBot });
    }

    // 3. Update Bot (auto-fetch @username when token is saved or bot is activated)
    if (action === "update") {
      const botId = String(body.botId || "").trim();
      const existing = await fbGet(`bots/${botId}`);
      if (!existing || String(existing.userId) !== userId) {
        return res.status(404).json({ ok: false, error: "Bot not found." });
      }

      const nextToken = body.token !== undefined ? String(body.token).trim() : (existing.token || "");
      const nextStatus = body.status !== undefined ? String(body.status).trim() : existing.status;
      let nextName = body.name !== undefined ? String(body.name).trim() : existing.name;
      let nextUsername = existing.username || "";

      if (nextToken && (nextStatus === "works" || body.token !== undefined || !nextUsername)) {
        const tgUsername = await fetchTelegramBotUsername(nextToken);
        if (tgUsername) {
          nextUsername = tgUsername;
          if (!nextName || !nextName.includes("_bot") && !nextName.includes("_Bot")) {
            nextName = tgUsername;
          }
        }
      }

      const updated = {
        ...existing,
        name: nextName || existing.name,
        username: nextUsername,
        token: nextToken,
        status: nextStatus
      };

      await fbPut(`bots/${botId}`, updated);
      return res.status(200).json({ ok: true, bot: updated });
    }

    // 4. Save Commands
    if (action === "save-commands") {
      const botId = String(body.botId || "").trim();
      const existing = await fbGet(`bots/${botId}`);
      if (!existing || String(existing.userId) !== userId) {
        return res.status(404).json({ ok: false, error: "Bot not found." });
      }

      const commands = Array.isArray(body.commands) ? body.commands : [];
      await fbPut(`bots/${botId}/commands`, commands);
      return res.status(200).json({ ok: true });
    }

    // 5. Delete Bot
    if (action === "delete") {
      const botId = String(body.botId || "").trim();
      const existing = await fbGet(`bots/${botId}`);
      if (!existing || String(existing.userId) !== userId) {
        return res.status(404).json({ ok: false, error: "Bot not found." });
      }

      await fbDelete(`bots/${botId}`);
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ ok: false, error: "Invalid action." });
  } catch (err) {
    console.error("Bots API error:", err);
    return res.status(500).json({ ok: false, error: "Failed to process bot request." });
  }
}
