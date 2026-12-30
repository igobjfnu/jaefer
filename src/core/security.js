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


const ACTION_LABELS = { mute: "كتم", restrict: "تقييد", kick: "طرد", ban: "حظر" };
const DURATION_OPTIONS = [
  ["10 دقائق", 600], ["30 دقيقة", 1800],
  ["ساعة", 3600], ["5 ساعات", 18000], ["10 ساعات", 36000],
  ["يوم", 86400], ["3 أيام", 259200], ["أسبوع", 604800],
  ["للأبد", 0]
];

export async function rememberGroupMember(message, env) {
  const chat = message.chat, user = message.from;
  if (!chat || !user || !["group", "supergroup"].includes(chat.type)) return;
  await ensureGroup(env, chat);
  const display = [user.first_name, user.last_name].filter(Boolean).join(" ").slice(0, 100);
  await env.DB.prepare("INSERT INTO group_members(chat_id,user_id,username,display_name,updated_at) VALUES(?,?,?,?,datetime('now')) ON CONFLICT(chat_id,user_id) DO UPDATE SET username=excluded.username,display_name=excluded.display_name,updated_at=datetime('now')")
    .bind(String(chat.id), String(user.id), user.username ? user.username.toLowerCase() : null, display).run();
}

function arabicAction(text) {
  const t = text.trim().replace(/[ًٌٍَُِّْ]/g, "");
  const map = {
    "كتم": "mute", "اسكت": "mute",
    "تقييد": "restrict",
    "طرد": "kick", "اخراج": "kick", "إخراج": "kick",
    "حظر": "ban", "باند": "ban"
  };
  return map[t] || null;
}

function arabicCancel(text) {
  const t = text.trim().replace(/[ًٌٍَُِّْ]/g, "");
  const map = {
    "الغاء الكتم": "unmute", "إلغاء الكتم": "unmute",
    "الغاء التقييد": "unrestrict", "إلغاء التقييد": "unrestrict",
    "الغاء الحظر": "unban", "إلغاء الحظر": "unban",
    "الغاء": "cancel", "إلغاء": "cancel"
  };
  return map[t] || null;
}

async function resolveTarget(message, env, targetText) {
  const replied = message.reply_to_message?.from;
  if (replied?.id) return replied;
  const username = (targetText.match(/@([a-z0-9_]{4,})/i) || [])[1]?.toLowerCase();
  if (!username) return null;
  const row = await env.DB.prepare("SELECT user_id,username,display_name FROM group_members WHERE chat_id=? AND username=? ORDER BY updated_at DESC LIMIT 1")
    .bind(String(message.chat.id), username).first();
  return row ? { id: Number(row.user_id), username: row.username, first_name: row.display_name || row.username } : null;
}

async function validateTarget(env, chatId, actorId, target) {
  if (!target?.id || Number(target.id) === Number(actorId)) return "ما يصير تطبق الإجراء على نفسك.";
  try {
    const member = await telegramCall(env, "getChatMember", { chat_id: chatId, user_id: target.id });
    if (["creator", "administrator"].includes(member.status)) return "ما أگدر أطبق عقوبة على مشرف أو مالك الكروب.";
    if (member.status === "left" || member.status === "kicked") return "هذا العضو مو موجود حالياً بالكروب.";
    return null;
  } catch {
    return "تعذر التحقق من العضو. تأكد أن البوت مشرف وأن الهدف عضو بالكروب.";
  }
}

function durationKeyboard(action, targetId) {
  const rows = [];
  for (let i = 0; i < DURATION_OPTIONS.length; i += 3) {
    rows.push(DURATION_OPTIONS.slice(i, i + 3).map(([label, seconds]) => ({
      text: label,
      callback_data: "mod:" + action + ":" + targetId + ":" + seconds
    })));
  }
  rows.push([{ text: "❌ إلغاء العملية", callback_data: "mod:cancel" }]);
  return { inline_keyboard: rows };
}

export async function handleArabicModerationCommand(message, env) {
  const chat = message.chat;
  if (!chat || !["group", "supergroup"].includes(chat.type)) return false;
  const raw = String(message.text || "").trim();
  const first = raw.split(/\\s+/, 1)[0];
  const action = arabicAction(first);
  const cancelAction = arabicCancel(raw.split(/\\s+/).slice(0, 2).join(" "));
  if (!action && !cancelAction) return false;
  if (!await isAdmin(env, chat.id, message.from?.id)) {
    await sendMessage(env, chat.id, "⛔ أوامر الإدارة للمشرفين فقط.");
    return true;
  }
  const targetText = raw.slice(first.length).trim();
  const target = await resolveTarget(message, env, targetText);
  if (!target) {
    await sendMessage(env, chat.id, "حدد العضو بالرد على رسالته أو اكتب @username. لازم يكون جعيفر شايف العضو سابقاً حتى يتعرف على اليوزر.");
    return true;
  }
  const problem = await validateTarget(env, chat.id, message.from.id, target);
  if (problem) {
    await sendMessage(env, chat.id, "⚠️ " + problem);
    return true;
  }
  if (cancelAction && cancelAction !== "cancel") {
    try {
      if (cancelAction === "unmute" || cancelAction === "unrestrict") {
        await telegramCall(env, "restrictChatMember", {
          chat_id: chat.id, user_id: target.id, use_independent_chat_permissions: true,
          permissions: { can_send_messages: true, can_send_audios: true, can_send_documents: true, can_send_photos: true, can_send_videos: true, can_send_video_notes: true, can_send_voice_notes: true, can_send_polls: true, can_send_other_messages: true, can_add_web_page_previews: true, can_invite_users: true }
        });
      } else {
        await telegramCall(env, "unbanChatMember", { chat_id: chat.id, user_id: target.id, only_if_banned: true });
      }
      await log(env, chat.id, target.id, cancelAction, "admin_cancelled");
      await sendMessage(env, chat.id, "✅ تم إلغاء الإجراء عن العضو.");
    } catch {
      await sendMessage(env, chat.id, "⚠️ ما تم الإلغاء. تأكد من صلاحيات جعيفر.");
    }
    return true;
  }
  if (action === "kick") {
    try {
      await telegramCall(env, "banChatMember", { chat_id: chat.id, user_id: target.id });
      await telegramCall(env, "unbanChatMember", { chat_id: chat.id, user_id: target.id, only_if_banned: true });
      await log(env, chat.id, target.id, "kick", "admin_command");
      await sendMessage(env, chat.id, "🚪 تم طرد العضو من الكروب.");
    } catch {
      await sendMessage(env, chat.id, "⚠️ تعذر طرد العضو. تحقق من صلاحيات جعيفر.");
    }
    return true;
  }
  await sendMessage(env, chat.id,
    "اختار مدة " + ACTION_LABELS[action] + " للعضو " + (target.username ? "@" + target.username : target.first_name || target.id) + ":",
    { reply_markup: durationKeyboard(action, target.id) });
  return true;
}

export async function handleModerationCallback(callback, env) {
  const data = String(callback.data || "");
  if (!data.startsWith("mod:")) return false;
  const chat = callback.message?.chat;
  const actorId = callback.from?.id;
  if (!chat || !["group", "supergroup"].includes(chat.type)) {
    await answerCallback(env, callback.id, "هذا الإجراء للكروبات فقط.");
    return true;
  }
  if (data === "mod:cancel") {
    await answerCallback(env, callback.id, "تم إلغاء العملية.");
    try { await telegramCall(env, "editMessageReplyMarkup", { chat_id: chat.id, message_id: callback.message.message_id, reply_markup: { inline_keyboard: [] } }); } catch {}
    return true;
  }
  if (!await isAdmin(env, chat.id, actorId)) {
    await answerCallback(env, callback.id, "للمشرفين فقط.");
    return true;
  }
  const parts = data.split(":");
  const action = parts[1], targetId = Number(parts[2]), duration = Number(parts[3]);
  if (!ACTION_LABELS[action] || !Number.isSafeInteger(targetId) || !Number.isInteger(duration) || duration < 0 || !DURATION_OPTIONS.some(x => x[1] === duration)) {
    await answerCallback(env, callback.id, "اختيار غير صالح.");
    return true;
  }
  const problem = await validateTarget(env, chat.id, actorId, { id: targetId });
  if (problem) {
    await answerCallback(env, callback.id, "تعذر تنفيذ الإجراء على هذا العضو.");
    return true;
  }
  const untilDate = duration ? Math.floor(Date.now() / 1000) + duration : undefined;
  try {
    if (action === "ban") {
      const payload = { chat_id: chat.id, user_id: targetId };
      if (untilDate) payload.until_date = untilDate;
      await telegramCall(env, "banChatMember", payload);
    } else {
      const permissions = action === "mute"
        ? { can_send_messages: false, can_send_audios: false, can_send_documents: false, can_send_photos: false, can_send_videos: false, can_send_video_notes: false, can_send_voice_notes: false, can_send_polls: false, can_send_other_messages: false, can_add_web_page_previews: false }
        : { can_send_messages: true, can_send_audios: false, can_send_documents: false, can_send_photos: false, can_send_videos: false, can_send_video_notes: false, can_send_voice_notes: false, can_send_polls: false, can_send_other_messages: false, can_add_web_page_previews: false };
      const payload = { chat_id: chat.id, user_id: targetId, permissions, use_independent_chat_permissions: true };
      if (untilDate) payload.until_date = untilDate;
      await telegramCall(env, "restrictChatMember", payload);
    }
    await log(env, chat.id, targetId, action, duration ? "duration_" + duration : "forever");
    const durationName = DURATION_OPTIONS.find(x => x[1] === duration)?.[0] || "للأبد";
    await telegramCall(env, "editMessageText", {
      chat_id: chat.id, message_id: callback.message.message_id,
      text: "✅ تم " + ACTION_LABELS[action] + " العضو.\\nالمدة: " + durationName
    });
    await answerCallback(env, callback.id, "تم تنفيذ الإجراء.");
  } catch {
    await answerCallback(env, callback.id, "فشل التنفيذ. تحقق من صلاحيات جعيفر.");
  }
}
