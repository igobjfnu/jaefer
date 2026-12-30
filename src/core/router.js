import { sendMessage } from "./telegram.js";

const HELP = [
  "🛡️ جعيفر | JAEFER",
  "",
  "بوت حماية وإدارة الكروبات من Mainplus.",
  "",
  "الأوامر المتاحة حالياً:",
  "/start - بدء البوت",
  "/help - عرض المساعدة",
  "/security - حالة نظام الحماية",
  "",
  "تنبيه: هذه نسخة تأسيسية. إجراءات الحماية الفعلية تُفعّل بعد إكمال الصلاحيات والاختبارات."
].join("\n");

const REMOVE_OLD_KEYBOARD = {
  reply_markup: { remove_keyboard: true }
};

export async function routeUpdate(update, env) {
  const message = update.message;
  if (!message?.chat?.id || typeof message.text !== "string") return;

  const text = message.text.trim();
  const command = text.split(/\s+/, 1)[0].split("@", 1)[0].toLowerCase();

  if (command === "/start" || command === "/help") {
    await sendMessage(env, message.chat.id, HELP, REMOVE_OLD_KEYBOARD);
    return;
  }

  if (command === "/security") {
    await sendMessage(
      env,
      message.chat.id,
      "🛡️ نظام الحماية قيد البناء. حالياً لا ينفّذ حظراً أو كتماً تلقائياً، حتى لا يتضرر أعضاء الكروب بسبب إعداد ناقص.",
      REMOVE_OLD_KEYBOARD
    );
  }
}
