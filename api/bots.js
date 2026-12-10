const FIREBASE_BASE = "https://leaderboard-fa467-default-rtdb.firebaseio.com";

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

async function fbDelete(path) {
  await fetch(`${FIREBASE_BASE}/${path}.json`, { method: "DELETE" });
}

async function verifySession(userId, loginKey) {
  if (!userId || !loginKey) return false;
  const user = await fbGet(`ms_users/${userId}`);
  return Boolean(user && user.loginKey === loginKey);
}

async function setTelegramWebhook(token, host, botId) {
  if (!token || !host) return;
  try {
    const webhookUrl = `https://${host}/api/webhook/${botId}`;
    await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/setWebhook?url=${encodeURIComponent(webhookUrl)}`);
  } catch (_) {}
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  const action = String(req.query.action || "");
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const userId = String(body.userId || req.query.userId || "").trim();
  const loginKey = String(body.loginKey || req.query.loginKey || "").trim();

  if (!(await verifySession(userId, loginKey))) {
    return res.status(401).json({ ok: false, error: "Unauthorized session" });
  }

  try {
    // 1. LIST BOTS
    if (action === "list") {
      const allBots = (await fbGet("bots")) || {};
      const userBots = Object.values(allBots).filter(b => b && b.ownerId === userId);
      return res.status(200).json({ ok: true, bots: userBots });
    }

    // 2. CREATE BOT
    if (action === "create") {
      const name = String(body.name || "").trim();
      const token = String(body.token || "").trim();
      if (!name) return res.status(400).json({ ok: false, error: "Name required" });

      const botId = String(Math.floor(1000000 + Math.random() * 9000000));
      const newBot = {
        id: botId,
        ownerId: userId,
        name,
        token,
        status: token ? "works" : "stopped",
        commands: [],
        createdAt: Date.now()
      };

      await fbPut(`bots/${botId}`, newBot);
      if (token) await setTelegramWebhook(token, req.headers.host, botId);

      return res.status(200).json({ ok: true, bot: newBot });
    }

    // 3. UPDATE BOT
    if (action === "update") {
      const botId = String(body.botId || "").trim();
      const bot = await fbGet(`bots/${botId}`);
      if (!bot || bot.ownerId !== userId) return res.status(404).json({ ok: false, error: "Bot not found" });

      const patch = {};
      if (body.name !== undefined) patch.name = String(body.name).trim();
      if (body.token !== undefined) patch.token = String(body.token).trim();
      if (body.status !== undefined) patch.status = String(body.status).trim();

      await fbPatch(`bots/${botId}`, patch);
      if (patch.token) await setTelegramWebhook(patch.token, req.headers.host, botId);

      return res.status(200).json({ ok: true });
    }

    // 4. DELETE BOT PERMANENTLY
    if (action === "delete") {
      const botId = String(body.botId || "").trim();
      const bot = await fbGet(`bots/${botId}`);
      if (!bot || bot.ownerId !== userId) return res.status(404).json({ ok: false, error: "Bot not found" });

      await fbDelete(`bots/${botId}`);
      return res.status(200).json({ ok: true });
    }

    // 5. SAVE COMMANDS
    if (action === "save-commands") {
      const botId = String(body.botId || "").trim();
      const bot = await fbGet(`bots/${botId}`);
      if (!bot || bot.ownerId !== userId) return res.status(404).json({ ok: false, error: "Bot not found" });

      await fbPatch(`bots/${botId}`, { commands: Array.isArray(body.commands) ? body.commands : [] });
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ ok: false, error: "Invalid action" });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}
