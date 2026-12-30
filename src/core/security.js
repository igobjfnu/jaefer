import { telegramCall, sendMessage } from "./telegram.js";

const DEFAULTS = { enabled: false, anti_links: true, anti_spam: true, anti_repeat: true, max_messages: 6, window_seconds: 8 };

async function ensureGroup(env, chat) {
  const id = String(chat.id);
  await env.DB.prepare("INSERT INTO groups(chat_id,title) VALUES(?,?) ON CONFLICT(chat_id) DO UPDATE SET title=excluded.title,updated_at=datetime('now')")
    .bind(id, chat.title || chat.username || "Group").run();
  await env.DB.prepare("INSERT INTO group_settings(chat_id) VALUES(?) ON CONFLICT(chat_id) DO NOTHING").bind(id).run();
  await env.DB.prepare("INSERT INTO module_settings(chat_id,module_key,enabled,settings_json) VALUES(?,'security',0,?) ON CONFLICT(chat_id,module_key) DO NOTHING")
    .bind(id, JSON.stringify(DEFAULTS)).run();
}

async function settingsFor(env, chatId) {
  const row = await env.DB.prepare("SELECT settings_json FROM module_settings WHERE chat_id=? AND module_key='security'").bind(String(chatId)).first();
  try { return { ...DEFAULTS, ...(row ? JSON.parse(row.settings_json) : {}) }; }
  catch { return { ...DEFAULTS }; }
}

async function saveSettings(env, chatId, settings) {
  await env.DB.prepare("INSERT INTO module_settings(chat_id,module_key,enabled,settings_json) VALUES(?,'security',?,?) ON CONFLICT(chat_id,module_key) DO UPDATE SET enabled=excluded.enabled,settings_json=excluded.settings_json,updated_at=datetime('now')")
    .bind(String(chatId), settings.enabled ? 1 : 0, JSON.stringify(settings)).run();
}

export async function isAdmin(env, chatId, userId) {
  if (!userId) return false;
  try {
    const member = await telegramCall(env, "getChatMember", { chat_id: chatId, user_id: userId });
    return member.status === "creator" || member.status === "administrator";
  } catch { return false; }
}

async function log(env, chatId, targetId, action, reason) {
  await env.DB.prepare("INSERT INTO moderation_logs(chat_id,target_id,action,reason_code) VALUES(?,?,?,?)")
    .bind(String(chatId), String(targetId), action, reason).run();
}

async function sha256(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
}

function containsLink(message) {
  const text = message.text || message.caption || "";
  const entities = [...(message.entities || []), ...(message.caption_entities || [])];
  return /(?:https?:\/\/|www\.|t\.me\/|telegram\.me\/)/i.test(text) ||
    entities.some(entity => entity.type === "url" || entity.type === "text_link");
}

function mentionFlood(message) {
  const entities = [...(message.entities || []), ...(message.caption_entities || [])];
  const text = message.text || message.caption || "";
  const handles = (text.match(/@[a-z0-9_]{4,}/gi) || []).length;
  return handles >= 5 || entities.filter(e => e.type === "mention" || e.type === "text_mention").length >= 5;
}

async function deleteForReason(env, message, reason) {
  try {
    await telegramCall(env, "deleteMessage", { chat_id: message.chat.id, message_id: message.message_id });
    await log(env, message.chat.id, message.from.id, "delete_message", reason);
  } catch (error) {
    console.error(JSON.stringify({ event: "moderation_delete_failed", reason, chat_id: message.chat.id }));
  }
}

export async function handleSecurityCommand(message, env, command, args) {
  const chat = message.chat;
  if (!chat || !["group", "supergroup"].includes(chat.type)) {
    await sendMessage(env, chat.id, "هذا الأمر يعمل داخل الكروبات فقط.");
    return true;
  }
  await ensureGroup(env, chat);
  if (!await isAdmin(env, chat.id, message.from?.id)) {
    await sendMessage(env, chat.id, "⛔ هذا الأمر للمشرفين فقط.");
    return true;
  }
  const settings = await settingsFor(env, chat.id);
  const value = (args[0] || "").toLowerCase();
  const keys = { "/protection": "enabled", "/antilink": "anti_links", "/antispam": "anti_spam", "/antirepeat": "anti_repeat" };
  const key = keys[command];
  if (!key) return false;
  if (value !== "on" && value !== "off") {
    const state = settings[key] ? "مفعّل" : "متوقف";
    await sendMessage(env, chat.id, "🛡️ " + command + ": " + state + "\nالاستخدام: " + command + " on أو " + command + " off");
    return true;
  }
  settings[key] = value === "on";
  await saveSettings(env, chat.id, settings);
  await log(env, chat.id, message.from.id, "setting_changed", command + ":" + value);
  await sendMessage(env, chat.id, "✅ تم تحديث الإعداد لهذا الكروب فقط.");
  return true;
}

export async function moderateMessage(message, env) {
  const chat = message.chat;
  const user = message.from;
  if (!chat || !["group", "supergroup"].includes(chat.type) || !user || user.is_bot) return;
  await ensureGroup(env, chat);
  const settings = await settingsFor(env, chat.id);
  if (!settings.enabled || await isAdmin(env, chat.id, user.id)) return;

  const text = message.text || message.caption || "";
  let reason = null;
  if (settings.anti_links && containsLink(message)) reason = "link";
  if (!reason && settings.anti_spam && mentionFlood(message)) reason = "mention_flood";

  const now = Math.floor(Date.now() / 1000);
  const hash = text.length >= 5 ? await sha256(text.slice(0, 1000)) : null;
  const row = await env.DB.prepare("SELECT timestamps_json,last_text_hash FROM user_activity WHERE chat_id=? AND user_id=?")
    .bind(String(chat.id), String(user.id)).first();
  let timestamps = [];
  try { timestamps = row ? JSON.parse(row.timestamps_json) : []; } catch { timestamps = []; }
  timestamps = timestamps.filter(t => Number.isInteger(t) && now - t <= settings.window_seconds);
  timestamps.push(now);
  if (!reason && settings.anti_spam && timestamps.length > settings.max_messages) reason = "message_flood";
  if (!reason && settings.anti_repeat && hash && row?.last_text_hash === hash) reason = "repeat";

  await env.DB.prepare("INSERT INTO user_activity(chat_id,user_id,timestamps_json,last_text_hash,updated_at) VALUES(?,?,?,?,datetime('now')) ON CONFLICT(chat_id,user_id) DO UPDATE SET timestamps_json=excluded.timestamps_json,last_text_hash=excluded.last_text_hash,updated_at=datetime('now')")
    .bind(String(chat.id), String(user.id), JSON.stringify(timestamps.slice(-10)), hash).run();

  if (reason) await deleteForReason(env, message, reason);
}

export async function showSecurityLog(message, env) {
  const chat = message.chat;
  if (!chat || !["group", "supergroup"].includes(chat.type)) return true;
  if (!await isAdmin(env, chat.id, message.from?.id)) {
    await sendMessage(env, chat.id, "⛔ سجل الحماية للمشرفين فقط.");
    return true;
  }
  const result = await env.DB.prepare("SELECT action,reason_code,target_id,created_at FROM moderation_logs WHERE chat_id=? ORDER BY id DESC LIMIT 10")
    .bind(String(chat.id)).all();
  const rows = result.results || [];
  if (!rows.length) {
    await sendMessage(env, chat.id, "📋 ماكو إجراءات مسجلة للحماية بهذا الكروب بعد.");
    return true;
  }
  const lines = rows.map((r, i) => (i + 1) + ". " + r.action + " | " + (r.reason_code || "-") + " | ID: " + (r.target_id || "-") + " | " + r.created_at);
  await sendMessage(env, chat.id, "📋 آخر إجراءات الحماية:\n" + lines.join("\n"));
  return true;
}
