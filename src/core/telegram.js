export async function telegramCall(env, method, payload) {
  if (!env.BOT_TOKEN) throw new Error("BOT_TOKEN is not configured");
  const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.ok) throw new Error(`Telegram API request failed: ${method}`);
  return result.result;
}

export async function sendMessage(env, chatId, text, options = {}) {
  return telegramCall(env, "sendMessage", {
    chat_id: chatId, text, disable_web_page_preview: true, ...options
  });
}

export async function editMessage(env, chatId, messageId, text, options = {}) {
  return telegramCall(env, "editMessageText", {
    chat_id: chatId, message_id: messageId, text, disable_web_page_preview: true, ...options
  });
}

export async function answerCallback(env, callbackId, text = "") {
  return telegramCall(env, "answerCallbackQuery", {
    callback_query_id: callbackId, text, show_alert: false
  });
}
