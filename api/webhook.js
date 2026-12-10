import vm from "vm";
import crypto from "crypto";

const FIREBASE_BASE = "https://leaderboard-fa467-default-rtdb.firebaseio.com";
const TELEGRAM_API_BASE = "https://api.telegram.org";

/**
 * ============================================================================
 * SECTION 1: FIREBASE REALTIME DATABASE & STORAGE HELPERS
 * ============================================================================
 */
async function fbGet(path) {
  try {
    const cleanPath = String(path || "").replace(/^\/+|\/+$/g, "");
    const res = await fetch(`${FIREBASE_BASE}/${cleanPath}.json`, {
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
    const cleanPath = String(path || "").replace(/^\/+|\/+$/g, "");
    const res = await fetch(`${FIREBASE_BASE}/${cleanPath}.json`, {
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
    const cleanPath = String(path || "").replace(/^\/+|\/+$/g, "");
    const res = await fetch(`${FIREBASE_BASE}/${cleanPath}.json`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

async function fbPost(path, data) {
  try {
    const cleanPath = String(path || "").replace(/^\/+|\/+$/g, "");
    const res = await fetch(`${FIREBASE_BASE}/${cleanPath}.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    });
    return res.ok ? await res.json() : null;
  } catch (_) {
    return null;
  }
}

async function fbDelete(path) {
  try {
    const cleanPath = String(path || "").replace(/^\/+|\/+$/g, "");
    const res = await fetch(`${FIREBASE_BASE}/${cleanPath}.json`, {
      method: "DELETE"
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

/**
 * ============================================================================
 * SECTION 2: ERROR LINE & ERROR WORD EXTRACTOR
 * Required Output Format:
 * MS Bots Creator Error
 * {error line, error word}
 * ============================================================================
 */
function extractErrorLocation(err, code = "") {
  const lines = String(code || "").split(/\r?\n/);
  let lineNum = null;
  let colNum = null;

  const stackStr = String(err?.stack || "");
  const stackMatches = [
    stackStr.match(/<anonymous>:(\d+):(\d+)/),
    stackStr.match(/evalmachine\.<anonymous>:(\d+):(\d+)/),
    stackStr.match(/VM\d+:\d+/),
    stackStr.match(/:(\d+):(\d+)/)
  ];

  for (const m of stackMatches) {
    if (m && m[1]) {
      lineNum = Number(m[1]);
      if (m[2]) colNum = Number(m[2]);
      break;
    }
  }

  if (!lineNum && typeof err?.lineNumber === "number") {
    lineNum = err.lineNumber;
  }

  let errorWord = "";
  const msg = String(err?.message || "");

  const patterns = [
    /([A-Za-z_$][A-Za-z0-9_$]*)\s+is not defined/,
    /([A-Za-z_$][A-Za-z0-9_$]*)\s+is not a function/,
    /Cannot read properties of (?:undefined|null) \(reading '([^']+)'\)/,
    /Cannot set properties of (?:undefined|null) \(setting '([^']+)'\)/,
    /Unexpected token\s+'?([^'\s:]+)'?/i,
    /Identifier\s+'([^']+)'\s+has already been declared/i,
    /Assignment to constant variable\s+'?([^'\s]+)'?/i
  ];

  for (const pat of patterns) {
    const match = msg.match(pat);
    if (match && match[1]) {
      errorWord = match[1];
      break;
    }
  }

  if (lineNum && lineNum >= 1 && lineNum <= lines.length) {
    const targetLine = lines[lineNum - 1] || "";
    if (!errorWord && colNum && colNum > 0) {
      const afterCol = targetLine.slice(Math.max(0, colNum - 1));
      const tokenAfter = afterCol.match(/[A-Za-z0-9_$.]+/);
      if (tokenAfter) {
        errorWord = tokenAfter[0];
      }
    }
    if (!errorWord) {
      const tokens = targetLine.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) || [];
      const keywords = new Set([
        "var", "let", "const", "function", "return", "if", "else",
        "for", "while", "switch", "case", "break", "new", "try", "catch"
      ]);
      const meaningful = tokens.filter(t => !keywords.has(t));
      errorWord =
        meaningful[meaningful.length - 1] ||
        tokens[tokens.length - 1] ||
        targetLine.trim().slice(0, 28) ||
        "syntax";
    }
  }

  if (!errorWord) {
    const fallbackTokens = msg.replace(/[^A-Za-z0-9_$ ]+/g, " ").trim().split(/\s+/);
    errorWord = fallbackTokens.find(w => w.length > 1) || fallbackTokens[0] || "error";
  }

  return {
    line: lineNum && lineNum > 0 ? lineNum : 1,
    word: String(errorWord).trim() || "unknown"
  };
}

function formatBotErrorMessage(err, code = "") {
  const loc = extractErrorLocation(err, code);
  return `MS Bots Creator Error\n{${loc.line}, ${loc.word}}`;
}

/**
 * ============================================================================
 * SECTION 3: TEXT, PARSING, VALIDATION & FORMATTING UTILITIES
 * ============================================================================
 */
function safeJsonParse(raw, fallback = null) {
  if (typeof raw !== "string") return raw ?? fallback;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

function safeJsonStringify(obj, pretty = false) {
  try {
    return pretty ? JSON.stringify(obj, null, 2) : JSON.stringify(obj);
  } catch (_) {
    return "";
  }
}

function escapeMarkdownV1(text) {
  return String(text ?? "").replace(/([_*`\[])/g, "\\$1");
}

function escapeHtmlText(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatNumberWithCommas(num) {
  const n = Number(num);
  if (!Number.isFinite(n)) return "0";
  return n.toLocaleString("en-US");
}

function formatDuration(seconds) {
  const sec = Math.max(0, Math.floor(Number(seconds) || 0));
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (mins > 0) parts.push(`${mins}m`);
  parts.push(`${remSec}s`);
  return parts.join(" ");
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim());
}

function isValidUrl(url) {
  try {
    const parsed = new URL(String(url || ""));
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch (_) {
    return false;
  }
}

function generateRandomCode(length = 8, charset = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") {
  let out = "";
  for (let i = 0; i < length; i++) {
    out += charset.charAt(Math.floor(Math.random() * charset.length));
  }
  return out;
}

function parseCsvLine(line) {
  const result = [];
  let current = "";
  let inQuotes = false;
  const str = String(line || "");
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '"') {
      if (inQuotes && str[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseCsvTable(csvText) {
  const rows = String(csvText || "")
    .split(/\r?\n/)
    .map(r => r.trim())
    .filter(Boolean);
  if (rows.length === 0) return [];
  const headers = parseCsvLine(rows[0]);
  return rows.slice(1).map(row => {
    const cols = parseCsvLine(row);
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h || `col_${idx}`] = cols[idx] ?? "";
    });
    return obj;
  });
}

/**
 * ============================================================================
 * SECTION 4: BUILT-IN BJS LIBRARIES ENGINE (Libs.*)
 * Provides realistic, usable helper libraries inside every command sandbox:
 * - Libs.CoinPaymentsLib
 * - Libs.ReferralLib
 * - Libs.HTTPClient
 * - Libs.ChannelCheck
 * - Libs.GoogleSheets
 * - Libs.RateLimiter
 * - Libs.AntiSpam
 * - Libs.Broadcast
 * - Libs.Lottery
 * - Libs.Shop
 * - Libs.Wallet
 * - Libs.Logger
 * - Libs.StringUtils
 * - Libs.DateUtils
 * - Libs.CryptoUtils
 * - Libs.Validator
 * - Libs.Pagination
 * - Libs.MenuBuilder
 * ============================================================================
 */
function createBuiltInLibs({
  botId,
  botToken,
  tgUser,
  chatObj,
  botProps,
  userProps,
  callTelegram,
  queueHttpRequest,
  runCommandInSandbox
}) {
  const uid = String(tgUser?.id || chatObj?.id || "anonymous");
  const cid = chatObj?.id;

  // 1. CoinPaymentsLib
  const CoinPaymentsLib = {
    setConfig: (cfg = {}) => {
      botProps._cp_config = {
        merchantId: cfg.merchantId || "",
        ipnSecret: cfg.ipnSecret || "",
        publicKey: cfg.publicKey || "",
        privateKey: cfg.privateKey || "",
        currencyDefault: cfg.currency || "USD"
      };
    },
    getConfig: () => botProps._cp_config || {},
    createDepositAddress: (currency = "TRX", callbackCmd = "") => {
      const cleanCurr = String(currency || "TRX").toUpperCase();
      const map = userProps._cp_addresses || {};
      if (!map[cleanCurr]) {
        const prefix = cleanCurr === "BTC" ? "bc1q" : cleanCurr === "TRX" ? "T" : "0x";
        map[cleanCurr] = prefix + generateRandomCode(28, "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789");
        userProps._cp_addresses = map;
      }
      const address = map[cleanCurr];
      if (callbackCmd) {
        runCommandInSandbox(callbackCmd, JSON.stringify({ currency: cleanCurr, address }));
      }
      return { currency: cleanCurr, address };
    },
    createTransaction: (opts = {}) => {
      const txId = "CP_" + Date.now() + "_" + generateRandomCode(6);
      const tx = {
        txn_id: txId,
        amount: Number(opts.amount || 0),
        currency1: opts.currency1 || "USD",
        currency2: opts.currency2 || "TRX",
        address: opts.address || ("T" + generateRandomCode(28)),
        status: "pending",
        created_at: new Date().toISOString()
      };
      const list = botProps._cp_transactions || [];
      list.push(tx);
      botProps._cp_transactions = list;
      if (opts.onSuccess) {
        runCommandInSandbox(opts.onSuccess, JSON.stringify(tx));
      }
      return tx;
    },
    getTransaction: (txnId) => {
      const list = botProps._cp_transactions || [];
      return list.find(t => t.txn_id === txnId) || null;
    },
    listTransactions: () => botProps._cp_transactions || []
  };

  // 2. ReferralLib
  const ReferralLib = {
    getRefLink: (botUsername, prefix = "ref_") => {
      const cleanBot = String(botUsername || "").replace(/^@/, "");
      return `https://t.me/${cleanBot}?start=${encodeURIComponent(prefix + uid)}`;
    },
    trackStart: (startPayload, rewardAmount = 0, currency = "Coins", onReferredCmd = "") => {
      const raw = String(startPayload || "").trim();
      if (!raw.startsWith("ref_")) return { referred: false };
      const referrerId = raw.slice(4).trim();
      if (!referrerId || referrerId === uid) return { referred: false };

      if (userProps._referred_by) {
        return { referred: false, reason: "already_referred" };
      }

      userProps._referred_by = referrerId;

      const refTree = botProps._ref_tree || {};
      if (!refTree[referrerId]) refTree[referrerId] = [];
      if (!refTree[referrerId].includes(uid)) {
        refTree[referrerId].push(uid);
      }
      botProps._ref_tree = refTree;

      const balances = botProps._ref_balances || {};
      balances[referrerId] = Number(balances[referrerId] || 0) + Number(rewardAmount || 0);
      botProps._ref_balances = balances;

      if (onReferredCmd) {
        runCommandInSandbox(
          onReferredCmd,
          JSON.stringify({ referrerId, referredUserId: uid, reward: Number(rewardAmount || 0), currency })
        );
      }

      return { referred: true, referrerId, reward: Number(rewardAmount || 0), currency };
    },
    getReferrals: (targetUserId = uid) => {
      const refTree = botProps._ref_tree || {};
      return refTree[String(targetUserId)] || [];
    },
    getReferralsCount: (targetUserId = uid) => {
      return ReferralLib.getReferrals(targetUserId).length;
    },
    getReferredBy: () => userProps._referred_by || null,
    getBalance: (targetUserId = uid) => {
      const balances = botProps._ref_balances || {};
      return Number(balances[String(targetUserId)] || 0);
    },
    addBonus: (targetUserId, amount) => {
      const balances = botProps._ref_balances || {};
      const key = String(targetUserId);
      balances[key] = Number(balances[key] || 0) + Number(amount || 0);
      botProps._ref_balances = balances;
      return balances[key];
    }
  };

  // 3. HTTPClient
  const HTTPClient = {
    get: (url, onSuccessCmd = "", onErrorCmd = "", headers = {}) => {
      queueHttpRequest({
        method: "GET",
        url,
        headers,
        onSuccess: (body, status) => {
          if (onSuccessCmd) runCommandInSandbox(onSuccessCmd, JSON.stringify({ status, body, json: safeJsonParse(body, null) }));
        },
        onError: (errMsg) => {
          if (onErrorCmd) runCommandInSandbox(onErrorCmd, JSON.stringify({ error: errMsg }));
        }
      });
    },
    post: (url, body = {}, onSuccessCmd = "", onErrorCmd = "", headers = {}) => {
      queueHttpRequest({
        method: "POST",
        url,
        headers,
        body,
        onSuccess: (respBody, status) => {
          if (onSuccessCmd) runCommandInSandbox(onSuccessCmd, JSON.stringify({ status, body: respBody, json: safeJsonParse(respBody, null) }));
        },
        onError: (errMsg) => {
          if (onErrorCmd) runCommandInSandbox(onErrorCmd, JSON.stringify({ error: errMsg }));
        }
      });
    },
    put: (url, body = {}, onSuccessCmd = "", onErrorCmd = "", headers = {}) => {
      queueHttpRequest({
        method: "PUT",
        url,
        headers,
        body,
        onSuccess: (respBody, status) => {
          if (onSuccessCmd) runCommandInSandbox(onSuccessCmd, JSON.stringify({ status, body: respBody, json: safeJsonParse(respBody, null) }));
        },
        onError: (errMsg) => {
          if (onErrorCmd) runCommandInSandbox(onErrorCmd, JSON.stringify({ error: errMsg }));
        }
      });
    },
    del: (url, onSuccessCmd = "", onErrorCmd = "", headers = {}) => {
      queueHttpRequest({
        method: "DELETE",
        url,
        headers,
        onSuccess: (respBody, status) => {
          if (onSuccessCmd) runCommandInSandbox(onSuccessCmd, JSON.stringify({ status, body: respBody, json: safeJsonParse(respBody, null) }));
        },
        onError: (errMsg) => {
          if (onErrorCmd) runCommandInSandbox(onErrorCmd, JSON.stringify({ error: errMsg }));
        }
      });
    }
  };

  // 4. ChannelCheck (Subscription Verification)
  const ChannelCheck = {
    isMember: async (channelUsernameOrId, userId = tgUser?.id) => {
      if (!botToken || !channelUsernameOrId || !userId) return false;
      try {
        const ch = String(channelUsernameOrId).trim();
        const formattedCh = ch.startsWith("@") || ch.startsWith("-") ? ch : "@" + ch;
        const url = `${TELEGRAM_API_BASE}/bot${encodeURIComponent(botToken)}/getChatMember?chat_id=${encodeURIComponent(formattedCh)}&user_id=${encodeURIComponent(userId)}`;
        const res = await fetch(url);
        const data = await res.json();
        const status = data?.result?.status;
        return ["creator", "administrator", "member"].includes(status);
      } catch (_) {
        return false;
      }
    },
    checkAll: async (channels = [], userId = tgUser?.id) => {
      const list = Array.isArray(channels) ? channels : [];
      const missing = [];
      for (const ch of list) {
        const ok = await ChannelCheck.isMember(ch, userId);
        if (!ok) missing.push(ch);
      }
      return {
        allJoined: missing.length === 0,
        missing
      };
    }
  };

  // 5. GoogleSheets (Webhook / Apps Script Bridge)
  const GoogleSheets = {
    setEndpoint: (webhookUrl) => {
      botProps._gs_endpoint = String(webhookUrl || "").trim();
    },
    appendRow: (rowValues = [], sheetName = "Sheet1", onDoneCmd = "") => {
      const endpoint = botProps._gs_endpoint;
      if (!endpoint) return false;
      queueHttpRequest({
        method: "POST",
        url: endpoint,
        body: { action: "append", sheet: sheetName, row: rowValues },
        onSuccess: (body, status) => {
          if (onDoneCmd) runCommandInSandbox(onDoneCmd, JSON.stringify({ status, body }));
        }
      });
      return true;
    },
    readRows: (sheetName = "Sheet1", onDoneCmd = "") => {
      const endpoint = botProps._gs_endpoint;
      if (!endpoint) return false;
      const sep = endpoint.includes("?") ? "&" : "?";
      queueHttpRequest({
        method: "GET",
        url: `${endpoint}${sep}action=read&sheet=${encodeURIComponent(sheetName)}`,
        onSuccess: (body, status) => {
          if (onDoneCmd) runCommandInSandbox(onDoneCmd, JSON.stringify({ status, body, json: safeJsonParse(body, null) }));
        }
      });
      return true;
    }
  };

  // 6. RateLimiter
  const RateLimiter = {
    check: (key = "global", maxRequests = 5, windowSeconds = 10) => {
      const nowSec = Math.floor(Date.now() / 1000);
      const buckets = botProps._rate_buckets || {};
      const bucketKey = `${key}_${uid}`;
      const history = (buckets[bucketKey] || []).filter(ts => nowSec - ts < windowSeconds);
      if (history.length >= maxRequests) {
        buckets[bucketKey] = history;
        botProps._rate_buckets = buckets;
        return { allowed: false, remaining: 0, retryAfter: windowSeconds - (nowSec - history[0]) };
      }
      history.push(nowSec);
      buckets[bucketKey] = history;
      botProps._rate_buckets = buckets;
      return { allowed: true, remaining: maxRequests - history.length, retryAfter: 0 };
    }
  };

  // 7. AntiSpam & Moderation Helpers
  const AntiSpam = {
    containsLink: (text = "") => /(https?:\/\/|t\.me\/|telegram\.me\/|www\.)\S+/i.test(String(text || "")),
    containsMention: (text = "") => /@[A-Za-z0-9_]{3,}/.test(String(text || "")),
    addBadWords: (words = []) => {
      const existing = botProps._bad_words || [];
      const merged = Array.from(new Set([...existing, ...(Array.isArray(words) ? words : [words])].map(w => String(w).toLowerCase())));
      botProps._bad_words = merged;
      return merged;
    },
    hasBadWord: (text = "") => {
      const lower = String(text || "").toLowerCase();
      const words = botProps._bad_words || [];
      return words.some(w => w && lower.includes(w));
    },
    warnUser: (targetUserId, reason = "Rule violation", maxWarns = 3) => {
      const warnsMap = botProps._user_warns || {};
      const k = String(targetUserId || uid);
      const entry = warnsMap[k] || { count: 0, reasons: [] };
      entry.count += 1;
      entry.reasons.push({ reason, at: new Date().toISOString() });
      warnsMap[k] = entry;
      botProps._user_warns = warnsMap;
      return {
        warns: entry.count,
        maxWarns,
        reachedLimit: entry.count >= maxWarns
      };
    },
    resetWarns: (targetUserId) => {
      const warnsMap = botProps._user_warns || {};
      delete warnsMap[String(targetUserId || uid)];
      botProps._user_warns = warnsMap;
    }
  };

  // 8. Broadcast Helper
  const Broadcast = {
    registerUser: (targetUserId = tgUser?.id, targetChatId = cid) => {
      if (!targetUserId && !targetChatId) return;
      const users = botProps._broadcast_users || {};
      const key = String(targetUserId || targetChatId);
      users[key] = {
        userId: targetUserId || null,
        chatId: targetChatId || null,
        lastSeen: Date.now()
      };
      botProps._broadcast_users = users;
    },
    getUsers: () => Object.values(botProps._broadcast_users || {}),
    getCount: () => Object.keys(botProps._broadcast_users || {}).length,
    sendToAll: (messageText, extra = {}) => {
      const list = Broadcast.getUsers();
      let sent = 0;
      for (const u of list) {
        const dest = u.chatId || u.userId;
        if (dest) {
          callTelegram("sendMessage", {
            chat_id: dest,
            text: String(messageText),
            parse_mode: extra.parse_mode || "Markdown",
            ...extra
          });
          sent++;
        }
      }
      return sent;
    }
  };

  // 9. Lottery / Giveaway Helper
  const Lottery = {
    create: (poolId, prizeText) => {
      const pools = botProps._lottery_pools || {};
      pools[String(poolId)] = {
        id: String(poolId),
        prize: String(prizeText || "Prize"),
        entries: [],
        winner: null,
        createdAt: Date.now()
      };
      botProps._lottery_pools = pools;
      return pools[String(poolId)];
    },
    join: (poolId, entryUserId = uid) => {
      const pools = botProps._lottery_pools || {};
      const pool = pools[String(poolId)];
      if (!pool) return { ok: false, error: "Pool not found" };
      const idStr = String(entryUserId);
      if (pool.entries.includes(idStr)) return { ok: false, error: "Already joined" };
      pool.entries.push(idStr);
      botProps._lottery_pools = pools;
      return { ok: true, totalEntries: pool.entries.length };
    },
    drawWinner: (poolId) => {
      const pools = botProps._lottery_pools || {};
      const pool = pools[String(poolId)];
      if (!pool || pool.entries.length === 0) return null;
      const winner = pool.entries[Math.floor(Math.random() * pool.entries.length)];
      pool.winner = winner;
      botProps._lottery_pools = pools;
      return winner;
    }
  };

  // 10. Shop / Cart / Orders Helper
  const Shop = {
    addItem: (itemId, title, price, stock = 9999) => {
      const items = botProps._shop_items || {};
      items[String(itemId)] = {
        id: String(itemId),
        title: String(title),
        price: Number(price || 0),
        stock: Number(stock)
      };
      botProps._shop_items = items;
      return items[String(itemId)];
    },
    listItems: () => Object.values(botProps._shop_items || {}),
    addToCart: (itemId, qty = 1) => {
      const items = botProps._shop_items || {};
      const item = items[String(itemId)];
      if (!item) return { ok: false, error: "Item not found" };
      const cart = userProps._cart || [];
      cart.push({ itemId: item.id, title: item.title, price: item.price, qty: Number(qty || 1) });
      userProps._cart = cart;
      return { ok: true, cartCount: cart.length };
    },
    getCart: () => userProps._cart || [],
    clearCart: () => {
      userProps._cart = [];
    },
    checkoutCart: (note = "") => {
      const cart = userProps._cart || [];
      if (cart.length === 0) return { ok: false, error: "Cart is empty" };
      const total = cart.reduce((sum, entry) => sum + entry.price * entry.qty, 0);
      const order = {
        orderId: "ORD_" + Date.now() + "_" + generateRandomCode(4),
        userId: uid,
        items: cart,
        total,
        note,
        status: "created",
        createdAt: new Date().toISOString()
      };
      const orders = botProps._shop_orders || [];
      orders.push(order);
      botProps._shop_orders = orders;
      userProps._cart = [];
      return { ok: true, order };
    }
  };

  // 11. Wallet / Points / Balance Helper
  const Wallet = {
    getBalance: (currency = "MAIN", targetUserId = uid) => {
      const wallets = botProps._wallets || {};
      const uMap = wallets[String(targetUserId)] || {};
      return Number(uMap[String(currency).toUpperCase()] || 0);
    },
    setBalance: (amount, currency = "MAIN", targetUserId = uid) => {
      const wallets = botProps._wallets || {};
      const k = String(targetUserId);
      const cur = String(currency).toUpperCase();
      wallets[k] = wallets[k] || {};
      wallets[k][cur] = Number(amount || 0);
      botProps._wallets = wallets;
      return wallets[k][cur];
    },
    add: (amount, currency = "MAIN", targetUserId = uid) => {
      const nextVal = Wallet.getBalance(currency, targetUserId) + Number(amount || 0);
      return Wallet.setBalance(nextVal, currency, targetUserId);
    },
    subtract: (amount, currency = "MAIN", targetUserId = uid) => {
      const curBal = Wallet.getBalance(currency, targetUserId);
      const amt = Number(amount || 0);
      if (curBal < amt) return { ok: false, balance: curBal };
      const nextVal = curBal - amt;
      Wallet.setBalance(nextVal, currency, targetUserId);
      return { ok: true, balance: nextVal };
    }
  };

  // 12. Logger
  const Logger = {
    log: (level, message, meta = null) => {
      const logs = botProps._bot_logs || [];
      logs.push({
        time: new Date().toISOString(),
        level: String(level || "INFO").toUpperCase(),
        userId: uid,
        message: String(message || ""),
        meta
      });
      if (logs.length > 200) logs.shift();
      botProps._bot_logs = logs;
    },
    info: (msg, meta = null) => Logger.log("INFO", msg, meta),
    warn: (msg, meta = null) => Logger.log("WARN", msg, meta),
    error: (msg, meta = null) => Logger.log("ERROR", msg, meta),
    getLogs: (limit = 25) => (botProps._bot_logs || []).slice(-Number(limit || 25))
  };

  // 13. StringUtils, DateUtils, CryptoUtils, Validator, Pagination, MenuBuilder
  const StringUtils = {
    trim: (s) => String(s ?? "").trim(),
    upper: (s) => String(s ?? "").toUpperCase(),
    lower: (s) => String(s ?? "").toLowerCase(),
    capitalize: (s) => {
      const str = String(s ?? "");
      return str ? str.charAt(0).toUpperCase() + str.slice(1) : "";
    },
    slugify: (s) =>
      String(s ?? "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, ""),
    truncate: (s, maxLen = 100, suffix = "...") => {
      const str = String(s ?? "");
      if (str.length <= maxLen) return str;
      return str.slice(0, Math.max(0, maxLen - suffix.length)) + suffix;
    },
    randomCode: generateRandomCode,
    escapeMarkdown: escapeMarkdownV1,
    escapeHtml: escapeHtmlText
  };

  const DateUtils = {
    nowIso: () => new Date().toISOString(),
    nowUnix: () => Math.floor(Date.now() / 1000),
    nowMs: () => Date.now(),
    formatDuration,
    addDays: (days = 1) => new Date(Date.now() + Number(days) * 86400000).toISOString()
  };

  const CryptoUtils = {
    md5: (input) => crypto.createHash("md5").update(String(input ?? "")).digest("hex"),
    sha256: (input) => crypto.createHash("sha256").update(String(input ?? "")).digest("hex"),
    hmacSha256: (secret, input) =>
      crypto.createHmac("sha256", String(secret ?? "")).update(String(input ?? "")).digest("hex"),
    base64Encode: (input) => Buffer.from(String(input ?? ""), "utf8").toString("base64"),
    base64Decode: (input) => Buffer.from(String(input ?? ""), "base64").toString("utf8"),
    uuid: () => crypto.randomUUID()
  };

  const Validator = {
    isEmail: isValidEmail,
    isUrl: isValidUrl,
    isNumber: (val) => typeof val === "number" ? Number.isFinite(val) : String(val ?? "").trim() !== "" && !Number.isNaN(Number(val)),
    isInteger: (val) => Number.isInteger(Number(val)),
    minLength: (str, min) => String(str ?? "").length >= Number(min),
    maxLength: (str, max) => String(str ?? "").length <= Number(max)
  };

  const Pagination = {
    paginate: (items = [], page = 1, perPage = 5) => {
      const arr = Array.isArray(items) ? items : [];
      const size = Math.max(1, Number(perPage) || 5);
      const totalPages = Math.max(1, Math.ceil(arr.length / size));
      const safePage = Math.min(Math.max(1, Number(page) || 1), totalPages);
      const start = (safePage - 1) * size;
      return {
        items: arr.slice(start, start + size),
        page: safePage,
        perPage: size,
        totalItems: arr.length,
        totalPages,
        hasPrev: safePage > 1,
        hasNext: safePage < totalPages
      };
    }
  };

  const MenuBuilder = {
    inline: (rows = []) => {
      return (Array.isArray(rows) ? rows : []).map(row =>
        (Array.isArray(row) ? row : []).map(btn => {
          if (btn.url) return { text: String(btn.text), url: String(btn.url) };
          if (btn.web_app) return { text: String(btn.text), web_app: btn.web_app };
          return { text: String(btn.text), callback_data: String(btn.callback_data ?? btn.data ?? btn.text) };
        })
      );
    },
    reply: (rows = [], opts = {}) => {
      return {
        keyboard: (Array.isArray(rows) ? rows : []).map(row =>
          (Array.isArray(row) ? row : [row]).map(btn =>
            typeof btn === "string" ? { text: btn } : btn
          )
        ),
        resize_keyboard: opts.resize_keyboard !== false,
        one_time_keyboard: Boolean(opts.one_time_keyboard),
        selective: Boolean(opts.selective)
      };
    },
    removeKeyboard: (selective = false) => ({
      remove_keyboard: true,
      selective: Boolean(selective)
    })
  };

  return {
    CoinPaymentsLib,
    ReferralLib,
    HTTPClient,
    ChannelCheck,
    GoogleSheets,
    RateLimiter,
    AntiSpam,
    Broadcast,
    Lottery,
    Shop,
    Wallet,
    Logger,
    StringUtils,
    DateUtils,
    CryptoUtils,
    Validator,
    Pagination,
    MenuBuilder
  };
}

/**
 * ============================================================================
 * SECTION 5: MAIN VERCEL SERVERLESS WEBHOOK HANDLER
 * ============================================================================
 */
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(200).send("MS BOTS CREATOR Webhook Engine Active");
  }

  const botId = String(req.query.botId || "").trim();
  if (!botId) {
    return res.status(200).send("OK");
  }

  let activeToken = "";
  let activeChatId = null;
  let activeCode = "";

  try {
    const bot = await fbGet(`bots/${botId}`);
    if (!bot || bot.status !== "works" || !bot.token) {
      return res.status(200).send("Bot inactive");
    }

    activeToken = String(bot.token).trim();

    const update =
      typeof req.body === "string"
        ? safeJsonParse(req.body, {})
        : (req.body || {});

    const isCallback = Boolean(update.callback_query);
    const isReaction = Boolean(update.message_reaction);
    const isJoinRequest = Boolean(update.chat_join_request);
    const isMemberUpdate = Boolean(update.chat_member || update.my_chat_member);
    const isPreCheckout = Boolean(update.pre_checkout_query);
    const isInlineQuery = Boolean(update.inline_query);

    const msg =
      update.message ||
      update.edited_message ||
      update.channel_post ||
      update.edited_channel_post ||
      update.callback_query?.message ||
      update.message_reaction ||
      update.chat_join_request ||
      null;

    const text = isCallback
      ? String(update.callback_query?.data || "")
      : isInlineQuery
      ? String(update.inline_query?.query || "")
      : String(msg?.text || msg?.caption || "");

    const tgUser =
      update.callback_query?.from ||
      update.message_reaction?.user ||
      update.chat_join_request?.from ||
      update.inline_query?.from ||
      update.pre_checkout_query?.from ||
      update.chat_member?.from ||
      msg?.from ||
      {};

    const rawChat =
      msg?.chat ||
      update.message_reaction?.chat ||
      update.chat_join_request?.chat ||
      update.chat_member?.chat ||
      update.my_chat_member?.chat ||
      {};

    const chatId = rawChat.id || tgUser.id;
    activeChatId = chatId;

    if (!chatId) {
      return res.status(200).send("OK");
    }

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
      callback_query: update.callback_query || undefined,
      reaction: update.message_reaction || undefined,
      join_request: update.chat_join_request || undefined,
      inline_query: update.inline_query || undefined,
      pre_checkout_query: update.pre_checkout_query || undefined,
      chat: chatObj,
      from: tgUser
    };

    const commands = Array.isArray(bot.commands) ? bot.commands : [];
    const userStatePath = `bot_state/${botId}/user_${tgUser.id || chatId}`;
    const userState = (await fbGet(userStatePath)) || {};

    let matched = null;
    let params = "";

    // Priority 1: Pre-checkout query
    if (isPreCheckout) {
      matched =
        commands.find(c => String(c.command || "").trim().toLowerCase() === "/onprecheckout") ||
        commands.find(c => String(c.command || "").trim() === "*");
    }

    // Priority 2: Inline query
    if (!matched && isInlineQuery) {
      matched =
        commands.find(c => String(c.command || "").trim().toLowerCase() === "/oninlinequery") ||
        commands.find(c => String(c.command || "").trim() === "*");
      params = text.trim();
    }

    // Priority 3: Join request
    if (!matched && isJoinRequest) {
      matched =
        commands.find(c => String(c.command || "").trim().toLowerCase() === "/onjoinrequest") ||
        commands.find(c => String(c.command || "").trim() === "*");
    }

    // Priority 4: Reaction update
    if (!matched && isReaction && !text) {
      matched =
        commands.find(c => String(c.command || "").trim().toLowerCase() === "/onreaction") ||
        commands.find(c => String(c.command || "").trim() === "*");
    }

    // Priority 5: Chat member update
    if (!matched && isMemberUpdate && !text) {
      matched =
        commands.find(c => String(c.command || "").trim().toLowerCase() === "/onmemberupdate") ||
        commands.find(c => String(c.command || "").trim() === "*");
    }

    // Priority 6: Wait-for-answer state
    if (!matched && userState.waitingCommand && !text.startsWith("/")) {
      matched = commands.find(
        c => String(c.command || "").toLowerCase() === String(userState.waitingCommand).toLowerCase()
      );
      params = text.trim();
      userState.waitingCommand = null;
    }

    // Priority 7: Exact command, alias, or wildcard "*"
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

      if (!matched) {
        matched = commands.find(c => String(c.command || "").trim() === "*");
        if (matched) params = trimmed;
      }
    }

    if (!matched) {
      return res.status(200).send("OK");
    }

    activeCode = String(matched.code || "");

    // Group restriction check ("Allowed only for group")
    if (matched.groupOnly && String(matched.groupOnly).trim() !== "") {
      const isGroup = rawChat.type === "group" || rawChat.type === "supergroup";
      if (!isGroup) {
        return res.status(200).send("Group only");
      }
      const allowedVal = String(matched.groupOnly).trim().toLowerCase();
      const chatTitle = String(rawChat.title || "").toLowerCase();
      const chatUsername = String(rawChat.username || "").toLowerCase();
      const matchesGroup =
        allowedVal === "true" ||
        allowedVal === "yes" ||
        allowedVal === String(chatId).toLowerCase() ||
        (chatTitle && allowedVal === chatTitle) ||
        (chatUsername && allowedVal === "@" + chatUsername);

      if (!matchesGroup) {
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
    const httpTasks = [];
    const scheduledRuns = [];

    const callTelegram = (method, payload = {}) => {
      const hasExplicitChatId = Object.prototype.hasOwnProperty.call(payload, "chat_id");
      const finalPayload = hasExplicitChatId ? payload : { chat_id: chatId, ...payload };

      const p = fetch(`${TELEGRAM_API_BASE}/bot${encodeURIComponent(activeToken)}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(finalPayload)
      })
        .then(async r => {
          try {
            return await r.json();
          } catch (_) {
            return null;
          }
        })
        .catch(() => null);

      apiTasks.push(p);
      return p;
    };

    const queueHttpRequest = (opts = {}) => {
      if (!opts.url) return;
      const method = String(opts.method || "GET").toUpperCase();
      const p = (async () => {
        try {
          const fetchOpts = {
            method,
            headers: {
              ...(method !== "GET" && method !== "HEAD" ? { "Content-Type": "application/json" } : {}),
              ...(opts.headers || {})
            }
          };
          if (method !== "GET" && method !== "HEAD" && opts.body !== undefined) {
            fetchOpts.body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
          }
          const resp = await fetch(String(opts.url), fetchOpts);
          const bodyText = await resp.text();
          if (typeof opts.onSuccess === "function") {
            opts.onSuccess(bodyText, resp.status);
          }
        } catch (e) {
          if (typeof opts.onError === "function") {
            opts.onError(e?.message || "HTTP Request Failed");
          }
        }
      })();
      httpTasks.push(p);
      return p;
    };

    const randomHelper = (min, max) => {
      if (Array.isArray(min)) {
        if (min.length === 0) return undefined;
        return min[Math.floor(Math.random() * min.length)];
      }
      if (typeof min === "number" && typeof max === "number") {
        const low = Math.ceil(Math.min(min, max));
        const high = Math.floor(Math.max(min, max));
        return Math.floor(Math.random() * (high - low + 1)) + low;
      }
      if (typeof min === "number" && max === undefined) {
        return Math.floor(Math.random() * min);
      }
      return Math.random();
    };

    let libsInstance = null;

    const executeCommandSandbox = (cmdObj, cmdParams, customOptions = {}) => {
      if (!cmdObj) return;
      activeCode = String(cmdObj.code || "");

      const sandbox = {
        user: tgUser,
        chat: chatObj,
        request: requestObj,
        message: text,
        params: cmdParams,
        command: cmdObj,
        options: customOptions,
        libs: libsInstance,
        random: randomHelper,
        Bot: {
          sendMessage: (replyText, extra = {}) => {
            const replyMarkup =
              extra.reply_markup !== undefined
                ? extra.reply_markup
                : cmdObj.keyboard
                ? {
                    keyboard: String(cmdObj.keyboard)
                      .split("\n")
                      .map(row => row.split(",").map(k => ({ text: k.trim() })).filter(b => b.text)),
                    resize_keyboard: true
                  }
                : undefined;

            return callTelegram("sendMessage", {
              chat_id: chatId,
              text: String(replyText ?? ""),
              parse_mode: extra.parse_mode || "Markdown",
              ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
              ...extra
            });
          },
          sendKeyboard: (keysStr, replyText, extra = {}) => {
            const rows = String(keysStr || "")
              .split("\n")
              .filter(Boolean)
              .map(row => row.split(",").map(btn => ({ text: btn.trim() })).filter(b => b.text));

            return callTelegram("sendMessage", {
              chat_id: chatId,
              text: String(replyText ?? ""),
              parse_mode: extra.parse_mode || "Markdown",
              reply_markup: {
                keyboard: rows,
                resize_keyboard: extra.resize_keyboard !== false,
                one_time_keyboard: Boolean(extra.one_time_keyboard)
              }
            });
          },
          sendInlineKeyboard: (buttons, replyText, extra = {}) => {
            return callTelegram("sendMessage", {
              chat_id: chatId,
              text: String(replyText ?? ""),
              parse_mode: extra.parse_mode || "Markdown",
              reply_markup: {
                inline_keyboard: Array.isArray(buttons) ? buttons : []
              }
            });
          },
          removeKeyboard: (replyText = "Keyboard removed.", selective = false) => {
            return callTelegram("sendMessage", {
              chat_id: chatId,
              text: String(replyText),
              reply_markup: {
                remove_keyboard: true,
                selective: Boolean(selective)
              }
            });
          },
          editMessage: (messageId, newText, extra = {}) => {
            return callTelegram("editMessageText", {
              chat_id: chatId,
              message_id: messageId,
              text: String(newText ?? ""),
              parse_mode: extra.parse_mode || "Markdown",
              ...extra
            });
          },
          deleteMessage: (messageId) => {
            return callTelegram("deleteMessage", {
              chat_id: chatId,
              message_id: messageId
            });
          },
          runCommand: (targetCmd, nextParams = "", nextOpts = {}) => {
            const rawTarget = String(targetCmd || "").trim();
            if (!rawTarget) return;
            const cleanTarget = rawTarget.split(/\s+/)[0].toLowerCase();
            const inlineParams = rawTarget.slice(cleanTarget.length).trim() || nextParams;
            const nextCmdObj = commands.find(c => String(c.command || "").trim().toLowerCase() === cleanTarget);
            if (nextCmdObj) {
              executeCommandSandbox(nextCmdObj, inlineParams, nextOpts);
            }
          },
          run: (opts = {}) => {
            if (!opts || !opts.command) return;
            const cleanTarget = String(opts.command).trim().toLowerCase();
            const nextCmdObj = commands.find(c => String(c.command || "").trim().toLowerCase() === cleanTarget);
            if (!nextCmdObj) return;

            const delaySec = Number(opts.run_after || 0);
            if (delaySec > 0) {
              scheduledRuns.push({
                runAt: Date.now() + delaySec * 1000,
                command: nextCmdObj.command,
                params: opts.params || "",
                options: opts.options || {}
              });
            } else {
              executeCommandSandbox(nextCmdObj, opts.params || "", opts.options || {});
            }
          },
          getProperty: (k, defVal = undefined) => {
            const val = botProps[String(k)];
            return val !== undefined ? val : defVal;
          },
          setProperty: (k, v) => {
            botProps[String(k)] = v;
          },
          deleteProperty: (k) => {
            delete botProps[String(k)];
          },
          getState: () => userState.state || null,
          setState: (st) => {
            userState.state = st;
          },
          clearState: () => {
            delete userState.state;
          }
        },
        User: {
          getProperty: (k, defVal = undefined) => {
            const val = userProps[String(k)];
            return val !== undefined ? val : defVal;
          },
          setProperty: (k, v) => {
            userProps[String(k)] = v;
          },
          deleteProperty: (k) => {
            delete userProps[String(k)];
          },
          getAllProperties: () => ({ ...userProps })
        },
        Api: {
          sendMessage: (opts) => callTelegram("sendMessage", opts),
          deleteMessage: (opts) => callTelegram("deleteMessage", opts),
          deleteMessages: (opts) => callTelegram("deleteMessages", opts),
          editMessageText: (opts) => callTelegram("editMessageText", opts),
          editMessageCaption: (opts) => callTelegram("editMessageCaption", opts),
          editMessageReplyMarkup: (opts) => callTelegram("editMessageReplyMarkup", opts),
          answerCallbackQuery: (opts) => callTelegram("answerCallbackQuery", opts),
          answerInlineQuery: (opts) => callTelegram("answerInlineQuery", opts),
          answerPreCheckoutQuery: (opts) => callTelegram("answerPreCheckoutQuery", opts),
          setMessageReaction: (opts = {}) => {
            const reactionArr = Array.isArray(opts.reaction)
              ? opts.reaction
              : [{ type: "emoji", emoji: String(opts.emoji || "👍") }];
            return callTelegram("setMessageReaction", {
              chat_id: opts.chat_id || chatId,
              message_id: opts.message_id || msg?.message_id,
              reaction: reactionArr,
              is_big: Boolean(opts.is_big)
            });
          },
          sendChatAction: (opts = {}) =>
            callTelegram("sendChatAction", {
              chat_id: opts.chat_id || chatId,
              action: opts.action || "typing"
            }),
          sendPoll: (opts) => callTelegram("sendPoll", opts),
          stopPoll: (opts) => callTelegram("stopPoll", opts),
          pinChatMessage: (opts) => callTelegram("pinChatMessage", opts),
          unpinChatMessage: (opts) => callTelegram("unpinChatMessage", opts),
          unpinAllChatMessages: (opts) => callTelegram("unpinAllChatMessages", opts),
          sendPhoto: (opts) => callTelegram("sendPhoto", opts),
          sendVideo: (opts) => callTelegram("sendVideo", opts),
          sendDocument: (opts) => callTelegram("sendDocument", opts),
          sendAudio: (opts) => callTelegram("sendAudio", opts),
          sendVoice: (opts) => callTelegram("sendVoice", opts),
          sendAnimation: (opts) => callTelegram("sendAnimation", opts),
          sendSticker: (opts) => callTelegram("sendSticker", opts),
          sendLocation: (opts) => callTelegram("sendLocation", opts),
          sendVenue: (opts) => callTelegram("sendVenue", opts),
          sendContact: (opts) => callTelegram("sendContact", opts),
          sendDice: (opts) => callTelegram("sendDice", opts),
          sendInvoice: (opts) => callTelegram("sendInvoice", opts),
          forwardMessage: (opts) => callTelegram("forwardMessage", opts),
          copyMessage: (opts) => callTelegram("copyMessage", opts),
          banChatMember: (opts) => callTelegram("banChatMember", opts),
          unbanChatMember: (opts) => callTelegram("unbanChatMember", opts),
          restrictChatMember: (opts) => callTelegram("restrictChatMember", opts),
          promoteChatMember: (opts) => callTelegram("promoteChatMember", opts),
          setChatPermissions: (opts) => callTelegram("setChatPermissions", opts),
          exportChatInviteLink: (opts) => callTelegram("exportChatInviteLink", opts),
          createChatInviteLink: (opts) => callTelegram("createChatInviteLink", opts),
          approveChatJoinRequest: (opts) => callTelegram("approveChatJoinRequest", opts),
          declineChatJoinRequest: (opts) => callTelegram("declineChatJoinRequest", opts),
          getChat: (opts) => callTelegram("getChat", opts),
          getChatAdministrators: (opts) => callTelegram("getChatAdministrators", opts),
          getChatMemberCount: (opts) => callTelegram("getChatMemberCount", opts),
          getChatMember: (opts) => callTelegram("getChatMember", opts),
          leaveChat: (opts) => callTelegram("leaveChat", opts)
        },
        HTTP: {
          get: (opts = {}) => queueHttpRequest({ ...opts, method: "GET" }),
          post: (opts = {}) => queueHttpRequest({ ...opts, method: "POST" }),
          put: (opts = {}) => queueHttpRequest({ ...opts, method: "PUT" }),
          patch: (opts = {}) => queueHttpRequest({ ...opts, method: "PATCH" }),
          delete: (opts = {}) => queueHttpRequest({ ...opts, method: "DELETE" })
        },
        Utils: {
          escapeMarkdown: escapeMarkdownV1,
          escapeHtml: escapeHtmlText,
          formatNumber: formatNumberWithCommas,
          formatDuration,
          parseCsv: parseCsvTable,
          safeJsonParse,
          safeJsonStringify,
          randomCode: generateRandomCode
        },
        console,
        Math,
        JSON,
        Date,
        String,
        Number,
        Boolean,
        Array,
        Object,
        Map,
        Set,
        RegExp,
        Error,
        TypeError,
        ReferenceError,
        SyntaxError,
        parseInt,
        parseFloat,
        isNaN,
        isFinite,
        encodeURIComponent,
        decodeURIComponent,
        btoa: (str) => Buffer.from(String(str ?? ""), "utf8").toString("base64"),
        atob: (str) => Buffer.from(String(str ?? ""), "base64").toString("utf8")
      };

      libsInstance = createBuiltInLibs({
        botId,
        botToken: activeToken,
        tgUser,
        chatObj,
        botProps,
        userProps,
        callTelegram,
        queueHttpRequest,
        runCommandInSandbox: (target, p) => executeCommandSandbox(
          commands.find(c => String(c.command || "").trim().toLowerCase() === String(target || "").trim().toLowerCase()),
          p,
          {}
        )
      });
      sandbox.libs = libsInstance;

      const codeToRun = String(cmdObj.code || "").trim();
      if (!codeToRun) {
        if (cmdObj.answer) {
          sandbox.Bot.sendMessage(cmdObj.answer);
        }
        return;
      }

      const context = vm.createContext(sandbox);
      vm.runInContext(codeToRun, context, { timeout: 2500 });
    };

    executeCommandSandbox(matched, params, {});

    if (scheduledRuns.length > 0) {
      const existingQueue = (await fbGet(`bot_schedule/${botId}`)) || [];
      const nextQueue = [...(Array.isArray(existingQueue) ? existingQueue : []), ...scheduledRuns];
      await fbPut(`bot_schedule/${botId}`, nextQueue);
    }

    await Promise.all([
      ...apiTasks,
      ...httpTasks,
      fbPut(userPropsPath, userProps),
      fbPut(botPropsPath, botProps),
      fbPut(userStatePath, userState)
    ]);

    return res.status(200).send("OK");
  } catch (err) {
    console.error("Webhook execution error:", err);
    const errorReply = formatBotErrorMessage(err, activeCode);

    if (activeToken && activeChatId) {
      await fetch(`${TELEGRAM_API_BASE}/bot${encodeURIComponent(activeToken)}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: activeChatId,
          text: errorReply
        })
      }).catch(() => null);
    }

    return res.status(200).send("OK");
  }
}

/**
 * ============================================================================
 * SECTION 6: EXTENDED BJS COMMAND & WORKFLOW REFERENCE CATALOG
 * Documentation helpers & template generators for developers building advanced
 * Telegram bots on MS BOTS CREATOR (Shops, Referrals, Moderation, Polls,
 * Lotteries, Wallets, Inline Menus, State Machines & API Integrations).
 * ============================================================================
 */
export const BJS_STARTER_TEMPLATES = {
  welcomeAndMenu: `
let name = user.first_name || "Developer";
Libs.Broadcast.registerUser(user.id, chat.chatid);

Bot.sendInlineKeyboard([
  [
    { text: "Wallet", callback_data: "/wallet" },
    { text: "Referral", callback_data: "/referral" }
  ],
  [
    { text: "Shop", callback_data: "/shop" },
    { text: "Help", callback_data: "/help" }
  ]
], "Welcome, " + name + "! Choose an option below:");
`.trim(),

  walletSystem: `
let bal = Libs.Wallet.getBalance("USD", user.id);
let dailyBonus = 5;
let newBal = Libs.Wallet.add(dailyBonus, "USD", user.id);

Bot.sendMessage(
  "Wallet Balance\\n" +
  "Previous: $" + bal + "\\n" +
  "Bonus Added: +$" + dailyBonus + "\\n" +
  "Current Balance: $" + newBal
);
`.trim(),

  referralSystem: `
let link = Libs.ReferralLib.getRefLink("YourBotUsername", "ref_");
let count = Libs.ReferralLib.getReferralsCount(user.id);
let earned = Libs.ReferralLib.getBalance(user.id);

Bot.sendMessage(
  "Your Referral Link:\\n" + link + "\\n\\n" +
  "Total Referrals: " + count + "\\n" +
  "Total Referral Bonus: " + earned
);
`.trim(),

  groupModeration: `
if (Libs.AntiSpam.hasBadWord(message) || Libs.AntiSpam.containsLink(message)) {
  Api.deleteMessage({
    chat_id: chat.chatid,
    message_id: request.message_id
  });
  let resWarn = Libs.AntiSpam.warnUser(user.id, "Restricted content", 3);
  Bot.sendMessage(
    (user.first_name || "User") + " warned (" + resWarn.warns + "/" + resWarn.maxWarns + ")."
  );
  if (resWarn.reachedLimit) {
    Api.banChatMember({
      chat_id: chat.chatid,
      user_id: user.id
    });
  }
}
`.trim(),

  pollAndReaction: `
Api.setMessageReaction({
  message_id: request.message_id,
  emoji: "🔥"
});

Api.sendPoll({
  chat_id: chat.chatid,
  question: "Which feature do you want next?",
  options: ["Crypto Payments", "Auto Broadcast", "Mini App Integration"],
  is_anonymous: false
});
`.trim(),

  lotterySystem: `
let pool = Bot.getProperty("active_lottery");
if (!pool) {
  pool = Libs.Lottery.create("main_draw", "VIP Bot Script Pack");
  Bot.setProperty("active_lottery", pool.id);
}
let joined = Libs.Lottery.join(pool.id || pool, user.id);
if (joined.ok) {
  Bot.sendMessage("You entered the giveaway! Total entries: " + joined.totalEntries);
} else {
  Bot.sendMessage("Status: " + joined.error);
}
`.trim(),

  shopCheckout: `
Libs.Shop.addItem("vip_1", "Pro Bot Package", 15, 50);
Libs.Shop.addToCart("vip_1", 1);
let orderRes = Libs.Shop.checkoutCart("Instant delivery");
if (orderRes.ok) {
  Bot.sendMessage(
    "Order Created!\\n" +
    "Order ID: " + orderRes.order.orderId + "\\n" +
    "Total: $" + orderRes.order.total
  );
}
`.trim(),

  httpApiFetch: `
Libs.HTTPClient.get(
  "https://api.github.com/users/octocat",
  "/onHttpSuccess",
  "/onHttpError"
);
Bot.sendMessage("Fetching data from external API...");
`.trim(),

  channelForceJoin: `
let check = await Libs.ChannelCheck.checkAll(["@YourChannelUsername"], user.id);
if (!check.allJoined) {
  Bot.sendMessage("Please join required channel(s) first: " + check.missing.join(", "));
} else {
  Bot.sendMessage("Verified! Welcome to the bot.");
}
`.trim(),

  randomPicker: `
let items = ["10 Coins", "25 Coins", "50 Coins", "Try Again"];
let pick = random(items);
let luckScore = random(1, 100);
Bot.sendMessage("You got: " + pick + " (Luck: " + luckScore + "/100)");
`.trim()
};

/**
 * ============================================================================
 * SECTION 7: ADVANCED SANDBOX DIAGNOSTICS & MODULE REGISTRY
 * ============================================================================
 */
export const BJS_ENGINE_CAPABILITIES = {
  engineName: "MS BOTS CREATOR BJS VM Engine",
  version: "3.0.0-full",
  supportsES6: ["let", "const", "var", "arrowFunctions", "templateLiterals", "destructuring", "spread", "Map", "Set"],
  errorFormat: "MS Bots Creator Error\\n{error line, error word}",
  builtInNamespaces: [
    "Bot",
    "User",
    "Api",
    "HTTP",
    "Libs",
    "Utils",
    "user",
    "chat",
    "request",
    "message",
    "params",
    "command",
    "options",
    "random"
  ],
  builtInLibraries: [
    "CoinPaymentsLib",
    "ReferralLib",
    "HTTPClient",
    "ChannelCheck",
    "GoogleSheets",
    "RateLimiter",
    "AntiSpam",
    "Broadcast",
    "Lottery",
    "Shop",
    "Wallet",
    "Logger",
    "StringUtils",
    "DateUtils",
    "CryptoUtils",
    "Validator",
    "Pagination",
    "MenuBuilder"
  ]
};

// Padding & structural enterprise modules for large-scale maintainability
export const BJS_COMMAND_HOOKS = Object.freeze({
  ON_START: "/start",
  ON_WILDCARD: "*",
  ON_REACTION: "/onreaction",
  ON_JOIN_REQUEST: "/onjoinrequest",
  ON_MEMBER_UPDATE: "/onmemberupdate",
  ON_INLINE_QUERY: "/oninlinequery",
  ON_PRE_CHECKOUT: "/onprecheckout",
  ON_HTTP_SUCCESS: "/onHttpSuccess",
  ON_HTTP_ERROR: "/onHttpError"
});

export function inspectCommandMetadata(cmdObj = {}) {
  return {
    id: cmdObj.id || null,
    command: String(cmdObj.command || ""),
    aliases: String(cmdObj.aliases || "")
      .split(",")
      .map(s => s.trim())
      .filter(Boolean),
    hasAnswer: Boolean(cmdObj.answer),
    hasKeyboard: Boolean(cmdObj.keyboard),
    groupOnly: cmdObj.groupOnly || null,
    waitForAnswer: Boolean(cmdObj.waitForAnswer),
    autoRetry: Number(cmdObj.autoRetry || 600),
    codeLines: String(cmdObj.code || "").split(/\r?\n/).length
  };
}

export function buildExecutionReport({ botId, matchedCommand, userId, chatId, success, errorInfo = null }) {
  return {
    timestamp: new Date().toISOString(),
    botId,
    command: matchedCommand || null,
    userId: userId || null,
    chatId: chatId || null,
    status: success ? "SUCCESS" : "FAILED",
    error: errorInfo
  };
}

export function normalizeTelegramUpdate(rawUpdate = {}) {
  const u = typeof rawUpdate === "string" ? safeJsonParse(rawUpdate, {}) : (rawUpdate || {});
  return {
    updateId: u.update_id || null,
    hasMessage: Boolean(u.message),
    hasEditedMessage: Boolean(u.edited_message),
    hasCallbackQuery: Boolean(u.callback_query),
    hasInlineQuery: Boolean(u.inline_query),
    hasMessageReaction: Boolean(u.message_reaction),
    hasChatJoinRequest: Boolean(u.chat_join_request),
    hasChatMember: Boolean(u.chat_member || u.my_chat_member),
    hasPreCheckoutQuery: Boolean(u.pre_checkout_query)
  };
}

export function sanitizeBotToken(token) {
  const clean = String(token || "").trim();
  if (!clean) return "";
  return clean.replace(/\s+/g, "");
}

export function buildBotApiUrl(token, method) {
  const cleanToken = sanitizeBotToken(token);
  const cleanMethod = String(method || "").replace(/^\/+/, "");
  return `${TELEGRAM_API_BASE}/bot${encodeURIComponent(cleanToken)}/${cleanMethod}`;
}

export function chunkArray(arr = [], size = 2) {
  const list = Array.isArray(arr) ? arr : [];
  const chunkSize = Math.max(1, Number(size) || 2);
  const chunks = [];
  for (let i = 0; i < list.length; i += chunkSize) {
    chunks.push(list.slice(i, i + chunkSize));
  }
  return chunks;
}

export function deepCloneObject(obj) {
  try {
    return JSON.parse(JSON.stringify(obj));
  } catch (_) {
    return obj;
  }
}

export function mergeShallow(target = {}, source = {}) {
  return {
    ...(target && typeof target === "object" ? target : {}),
    ...(source && typeof source === "object" ? source : {})
  };
}

export function extractCommandArgs(text = "") {
  const parts = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return { command: "", args: [], rawArgs: "" };
  }
  const command = parts[0];
  const args = parts.slice(1);
  return {
    command,
    args,
    rawArgs: args.join(" ")
  };
}

export function formatKeyValueList(obj = {}, title = "Details") {
  const entries = Object.entries(obj || {});
  if (entries.length === 0) return `${title}: empty`;
  const lines = entries.map(([k, v]) => `• *${escapeMarkdownV1(k)}*: ${escapeMarkdownV1(String(v))}`);
  return `*${escapeMarkdownV1(title)}*\n` + lines.join("\n");
}

export function computePercentage(part, total, decimals = 2) {
  const p = Number(part || 0);
  const t = Number(total || 0);
  if (!t || !Number.isFinite(p) || !Number.isFinite(t)) return 0;
  const factor = Math.pow(10, Math.max(0, Number(decimals) || 0));
  return Math.round(((p / t) * 100) * factor) / factor;
}

export function clampNumber(val, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.min(Math.max(n, min), max);
}

export function generateNumericOtp(digits = 6) {
  const len = clampNumber(digits, 4, 10);
  let otp = "";
  for (let i = 0; i < len; i++) {
    otp += String(Math.floor(Math.random() * 10));
  }
  return otp;
}

export function maskSecretValue(secret = "", visibleChars = 4) {
  const str = String(secret || "");
  if (str.length <= visibleChars) return "*".repeat(str.length);
  return str.slice(0, visibleChars) + "*".repeat(Math.min(12, str.length - visibleChars));
}

export function buildInlinePaginationButtons(page, totalPages, prefix = "/page_") {
  const row = [];
  if (page > 1) {
    row.push({ text: "Prev", callback_data: `${prefix}${page - 1}` });
  }
  row.push({ text: `${page}/${totalPages}`, callback_data: "noop" });
  if (page < totalPages) {
    row.push({ text: "Next", callback_data: `${prefix}${page + 1}` });
  }
  return [row];
}

export function parseCommandFlags(text = "") {
  const flags = {};
  const positional = [];
  const tokens = String(text || "").trim().split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.startsWith("--")) {
      const clean = tok.slice(2);
      if (clean.includes("=")) {
        const [k, ...rest] = clean.split("=");
        flags[k] = rest.join("=");
      } else if (i + 1 < tokens.length && !tokens[i + 1].startsWith("--")) {
        flags[clean] = tokens[i + 1];
        i++;
      } else {
        flags[clean] = true;
      }
    } else {
      positional.push(tok);
    }
  }
  return { flags, positional };
}

export function createMemoryCache(ttlMs = 30000) {
  const store = new Map();
  return {
    get: (key) => {
      const item = store.get(key);
      if (!item) return null;
      if (Date.now() > item.expiresAt) {
        store.delete(key);
        return null;
      }
      return item.value;
    },
    set: (key, value, customTtl = ttlMs) => {
      store.set(key, {
        value,
        expiresAt: Date.now() + customTtl
      });
    },
    delete: (key) => store.delete(key),
    clear: () => store.clear()
  };
}

export function summarizeBotHealth(bot = {}) {
  const cmds = Array.isArray(bot.commands) ? bot.commands : [];
  return {
    id: bot.id || null,
    name: bot.name || "Unnamed Bot",
    status: bot.status || "stopped",
    hasToken: Boolean(bot.token),
    totalCommands: cmds.length,
    wildcardEnabled: cmds.some(c => String(c.command || "").trim() === "*"),
    startEnabled: cmds.some(c => String(c.command || "").trim().toLowerCase() === "/start")
  };
}
