import vm from "vm";

const FIREBASE_BASE = "https://leaderboard-fa467-default-rtdb.firebaseio.com";

async function fbGet(path) {
  const res = await fetch(`${FIREBASE_BASE}/${path}.json`);
  if (!res.ok) return null;
  return await res.json();
}

async function fbPut(path, data) {
  await fetch(`${FIREBASE_BASE}/${path}.json`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data)
  });
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(200).send("MS BOTS CREATOR Webhook Active");

  const botId = String(req.query.botId || "").trim();
  if (!botId) return res.status(200).send("OK");

  try {
    const bot = await fbGet(`bots/${botId}`);
    if (!bot || bot.status !== "works" || !bot.token) {
      return res.status(200).send("Bot inactive");
    }

    const update = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const msg = update.message || update.callback_query?.message;
    const text = update.callback_query?.data || update.message?.text || "";
    const tgUser = update.callback_query?.from || update.message?.from || {};
    const chatId = msg?.chat?.id;

    if (!chatId || !text) return res.status(200).send("OK");

    const commands = Array.isArray(bot.commands) ? bot.commands : [];
    const baseCmd = text.trim().split(/\s+/)[0].toLowerCase();
    const params = text.trim().slice(baseCmd.length).trim();

    const matched = commands.find(c => {
      const main = String(c.command || "").toLowerCase();
      const aliases = String(c.aliases || "")
        .split(",")
        .map(a => a.trim().toLowerCase())
        .filter(Boolean);
      return main === baseCmd || aliases.includes(baseCmd) || main === text.trim().toLowerCase();
    });

    if (!matched) return res.status(200).send("OK");

    const userProps = (await fbGet(`bot_props/${botId}/user_${tgUser.id}`)) || {};
    const botProps = (await fbGet(`bot_props/${botId}/global`)) || {};
    const apiTasks = [];

    const callTelegram = (method, payload) => {
      apiTasks.push(
        fetch(`https://api.telegram.org/bot${encodeURIComponent(bot.token)}/${method}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        }).catch(() => null)
      );
    };

    const sandbox = {
      user: tgUser,
      chat: msg.chat,
      message: text,
      params,
      Bot: {
        sendMessage: (replyText, extra = {}) => {
          const replyMarkup = matched.keyboard
            ? {
                keyboard: matched.keyboard.split(",").map(k => [{ text: k.trim() }]),
                resize_keyboard: true
              }
            : extra.reply_markup;

          callTelegram("sendMessage", {
            chat_id: chatId,
            text: String(replyText),
            parse_mode: "Markdown",
            ...(replyMarkup ? { reply_markup: replyMarkup } : {})
          });
        },
        getProperty: (k) => botProps[k],
        setProperty: (k, v) => { botProps[k] = v; }
      },
      User: {
        getProperty: (k) => userProps[k],
        setProperty: (k, v) => { userProps[k] = v; }
      },
      Api: {
        sendMessage: (opts) => callTelegram("sendMessage", opts),
        editMessageText: (opts) => callTelegram("editMessageText", opts),
        answerCallbackQuery: (opts) => callTelegram("answerCallbackQuery", opts)
      }
    };

    vm.createContext(sandbox);
    vm.runInContext(matched.code || "", sandbox, { timeout: 1500 });

    await Promise.all([
      ...apiTasks,
      fbPut(`bot_props/${botId}/user_${tgUser.id}`, userProps),
      fbPut(`bot_props/${botId}/global`, botProps)
    ]);

    return res.status(200).send("OK");
  } catch (err) {
    console.error("Webhook error:", err);
    return res.status(200).send("OK");
  }
}
