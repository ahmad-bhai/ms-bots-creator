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
    const isCallback = Boolean(update.callback_query);
    const msg = update.message || update.edited_message || update.channel_post || update.callback_query?.message;
    const text = isCallback
      ? String(update.callback_query?.data || "")
      : String(msg?.text || msg?.caption || "");
    const tgUser = update.callback_query?.from || msg?.from || {};
    const rawChat = msg?.chat || {};
    const chatId = rawChat.id;

    if (!chatId) return res.status(200).send("OK");

    const chatObj = {
      ...rawChat,
      id: chatId,
      chatid: chatId,
      chat_type: rawChat.type || "private"
    };

    const requestObj = {
      ...(msg || {}),
      message_id: msg?.message_id,
      text,
      data: isCallback ? text : undefined,
      chat: chatObj,
      from: tgUser
    };

    const commands = Array.isArray(bot.commands) ? bot.commands : [];
    const userStatePath = `bot_state/${botId}/user_${tgUser.id || chatId}`;
    const userState = (await fbGet(userStatePath)) || {};

    let matched = null;
    let params = "";

    // 1. Check Wait-For-Answer pending command first
    if (userState.waitingCommand && !text.startsWith("/")) {
      matched = commands.find(c => String(c.command || "").toLowerCase() === String(userState.waitingCommand).toLowerCase());
      params = text.trim();
      userState.waitingCommand = null;
    }

    // 2. Match exact command, alias, or wildcard "*"
    if (!matched && text) {
      const trimmed = text.trim();
      const baseCmd = trimmed.split(/\s+/)[0].toLowerCase();
      params = trimmed.slice(baseCmd.length).trim();

      matched = commands.find(c => {
        const main = String(c.command || "").trim().toLowerCase();
        const aliases = String(c.aliases || "")
          .split(",")
          .map(a => a.trim().toLowerCase())
          .filter(Boolean);
        return main === baseCmd || aliases.includes(baseCmd) || main === trimmed.toLowerCase();
      });

      // Fallback wildcard command "*" for any text/message in group or private
      if (!matched) {
        matched = commands.find(c => String(c.command || "").trim() === "*");
        if (matched) params = trimmed;
      }
    }

    if (!matched) return res.status(200).send("OK");

    // 3. Group restriction check ("Allowed only for group")
    if (matched.groupOnly && String(matched.groupOnly).trim() !== "") {
      const isGroup = rawChat.type === "group" || rawChat.type === "supergroup";
      if (!isGroup) return res.status(200).send("Group only");
      const allowedVal = String(matched.groupOnly).trim().toLowerCase();
      const chatTitle = String(rawChat.title || "").toLowerCase();
      const chatUsername = String(rawChat.username || "").toLowerCase();
      if (
        allowedVal !== "true" &&
        allowedVal !== "yes" &&
        allowedVal !== String(chatId) &&
        allowedVal !== chatTitle &&
        allowedVal !== "@" + chatUsername
      ) {
        return res.status(200).send("Group mismatch");
      }
    }

    if (matched.waitForAnswer) {
      userState.waitingCommand = matched.command;
    }

    const userPropsPath = `bot_props/${botId}/user_${tgUser.id || chatId}`;
    const botPropsPath = `bot_props/${botId}/global`;
    const userProps = (await fbGet(userPropsPath)) || {};
    const botProps = (await fbGet(botPropsPath)) || {};
    const apiTasks = [];

    const callTelegram = (method, payload = {}) => {
      const finalPayload = { chat_id: chatId, ...payload };
      const p = fetch(`https://api.telegram.org/bot${encodeURIComponent(bot.token)}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(finalPayload)
      }).catch(() => null);
      apiTasks.push(p);
      return p;
    };

    const buildSandbox = (cmdObj, cmdParams) => ({
      user: tgUser,
      chat: chatObj,
      request: requestObj,
      message: text,
      params: cmdParams,
      command: cmdObj,
      options: {},
      libs: {},
      Bot: {
        sendMessage: (replyText, extra = {}) => {
          const replyMarkup = cmdObj.keyboard
            ? {
                keyboard: cmdObj.keyboard.split(",").map(k => [{ text: k.trim() }]),
                resize_keyboard: true
              }
            : extra.reply_markup;

          callTelegram("sendMessage", {
            chat_id: chatId,
            text: String(replyText),
            parse_mode: extra.parse_mode || "Markdown",
            ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
            ...extra
          });
        },
        sendKeyboard: (keysStr, replyText) => {
          const rows = String(keysStr || "")
            .split("\n")
            .map(row => row.split(",").map(btn => ({ text: btn.trim() })));
          callTelegram("sendMessage", {
            chat_id: chatId,
            text: String(replyText || ""),
            reply_markup: { keyboard: rows, resize_keyboard: true }
          });
        },
        sendInlineKeyboard: (buttons, replyText) => {
          callTelegram("sendMessage", {
            chat_id: chatId,
            text: String(replyText || ""),
            reply_markup: { inline_keyboard: buttons }
          });
        },
        runCommand: (targetCmd, nextParams = "") => {
          const cleanTarget = String(targetCmd || "").trim().split(/\s+/)[0].toLowerCase();
          const inlineParams = String(targetCmd || "").trim().slice(cleanTarget.length).trim() || nextParams;
          const nextCmdObj = commands.find(c => String(c.command || "").toLowerCase() === cleanTarget);
          if (nextCmdObj && nextCmdObj.code) {
            const subBox = buildSandbox(nextCmdObj, inlineParams);
            vm.createContext(subBox);
            vm.runInContext(nextCmdObj.code, subBox, { timeout: 1200 });
          }
        },
        run: (opts = {}) => {
          if (opts.command) {
            const cleanTarget = String(opts.command).trim().toLowerCase();
            const nextCmdObj = commands.find(c => String(c.command || "").toLowerCase() === cleanTarget);
            if (nextCmdObj && nextCmdObj.code) {
              const subBox = buildSandbox(nextCmdObj, opts.params || "");
              vm.createContext(subBox);
              vm.runInContext(nextCmdObj.code, subBox, { timeout: 1200 });
            }
          }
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
        deleteMessage: (opts) => callTelegram("deleteMessage", opts),
        editMessageText: (opts) => callTelegram("editMessageText", opts),
        editMessageReplyMarkup: (opts) => callTelegram("editMessageReplyMarkup", opts),
        answerCallbackQuery: (opts) => callTelegram("answerCallbackQuery", opts),
        sendPhoto: (opts) => callTelegram("sendPhoto", opts),
        sendVideo: (opts) => callTelegram("sendVideo", opts),
        sendDocument: (opts) => callTelegram("sendDocument", opts),
        sendAudio: (opts) => callTelegram("sendAudio", opts),
        sendVoice: (opts) => callTelegram("sendVoice", opts),
        forwardMessage: (opts) => callTelegram("forwardMessage", opts),
        copyMessage: (opts) => callTelegram("copyMessage", opts),
        banChatMember: (opts) => callTelegram("banChatMember", opts),
        unbanChatMember: (opts) => callTelegram("unbanChatMember", opts),
        getChatMember: (opts) => callTelegram("getChatMember", opts)
      },
      HTTP: {
        get: (opts = {}) => {
          if (!opts.url) return;
          const p = fetch(opts.url, { headers: opts.headers || {} }).catch(() => null);
          apiTasks.push(p);
        },
        post: (opts = {}) => {
          if (!opts.url) return;
          const p = fetch(opts.url, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
            body: typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body || {})
          }).catch(() => null);
          apiTasks.push(p);
        }
      },
      Math,
      JSON,
      Date,
      String,
      Number,
      Boolean,
      Array,
      Object,
      parseInt,
      parseFloat
    });

    const sandbox = buildSandbox(matched, params);
    vm.createContext(sandbox);
    vm.runInContext(matched.code || "", sandbox, { timeout: 2000 });

    await Promise.all([
      ...apiTasks,
      fbPut(userPropsPath, userProps),
      fbPut(botPropsPath, botProps),
      fbPut(userStatePath, userState)
    ]);

    return res.status(200).send("OK");
  } catch (err) {
    console.error("Webhook execution error:", err);
    return res.status(200).send("OK");
  }
}
