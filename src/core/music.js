import { sendMessage } from "./telegram.js";
import { MUSIC_COVER_JPEG_BASE64 } from "./music_cover.js";

const LICENSES = new Set([
  "https://creativecommons.org/publicdomain/zero/1.0/",
  "http://creativecommons.org/publicdomain/zero/1.0/",
  "https://creativecommons.org/licenses/by/4.0/",
  "http://creativecommons.org/licenses/by/4.0/"
]);

function clean(value, max=180) {
  return String(value || "").replace(/[<>]/g, "").replace(/\\s+/g, " ").trim().slice(0,max);
}

function commandQuery(text) {
  const match = String(text || "").trim().match(/^\\/?(?:يوت|شغل|برو|سمعني)(?:@[A-Za-z0-9_]+)?\\s+(.+)$/iu);
  return match ? clean(match[1], 180) : null;
}

async function findLicensedAudio(query) {
  const q = `mediatype:audio AND (licenseurl:"https://creativecommons.org/publicdomain/zero/1.0/" OR licenseurl:"http://creativecommons.org/publicdomain/zero/1.0/" OR licenseurl:"https://creativecommons.org/licenses/by/4.0/" OR licenseurl:"http://creativecommons.org/licenses/by/4.0/") AND title:${JSON.stringify(query)}`;
  const searchUrl = "https://archive.org/advancedsearch.php?q=" + encodeURIComponent(q) +
    "&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=licenseurl&rows=8&page=1&output=json";
  const response = await fetch(searchUrl, { headers: { "accept": "application/json" } });
  if (!response.ok) throw new Error("audio_search_unavailable");
  const data = await response.json();
  const docs = data?.response?.docs || [];
  for (const doc of docs) {
    const identifier = clean(doc.identifier, 120);
    if (!identifier) continue;
    const metaResponse = await fetch("https://archive.org/metadata/" + encodeURIComponent(identifier));
    if (!metaResponse.ok) continue;
    const meta = await metaResponse.json();
    const license = String(meta?.metadata?.licenseurl || doc.licenseurl || "");
    if (!LICENSES.has(license)) continue;
    const files = Array.isArray(meta?.files) ? meta.files : [];
    const file = files.find(item =>
      String(item.format || "").toLowerCase().includes("mp3") &&
      !String(item.name || "").includes("__") &&
      Number(item.size || 0) > 0 &&
      Number(item.size || 0) <= 48 * 1024 * 1024
    );
    if (!file) continue;
    return {
      url: "https://archive.org/download/" + encodeURIComponent(identifier) + "/" +
        String(file.name).split("/").map(encodeURIComponent).join("/"),
      title: clean(meta?.metadata?.title || doc.title || query),
      performer: clean(meta?.metadata?.creator || doc.creator || "مصدر صوتي"),
      license
    };
  }
  return null;
}

async function sendAudioWithCover(env, chatId, track) {
  const bytes = Uint8Array.from(atob(MUSIC_COVER_JPEG_BASE64), ch => ch.charCodeAt(0));
  const form = new FormData();
  form.set("chat_id", String(chatId));
  form.set("audio", track.url);
  form.set("title", track.title);
  form.set("performer", track.performer);
  form.set("caption", "🎵 " + track.title + "\\nالمصدر: Internet Archive\\nالترخيص: " + track.license);
  form.set("thumbnail", new Blob([bytes], { type: "image/jpeg" }), "jaefer-vinyl.jpg");
  const response = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/sendAudio", { method: "POST", body: form });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.ok) throw new Error("telegram_send_audio_failed");
  return result.result;
}

export async function handleMusicCommand(message, env) {
  const query = commandQuery(message.text || message.caption || "");
  if (!query) return false;
  const chatId = message.chat.id;
  await sendMessage(env, chatId, "🔎 دا أبحث عن ملف صوتي للأغنية: " + query);
  try {
    const track = await findLicensedAudio(query);
    if (track) {
      await sendAudioWithCover(env, chatId, track);
      return true;
    }
    await sendMessage(env, chatId,
      "ما لكيت حالياً ملف MP3 متاح للإرسال بهالاسم. تگدر ترسل ملف صوتي تملكه حتى نضيفه للمكتبة. ما راح أرسل روابط بدل الملف الصوتي.");
  } catch (error) {
    console.error(JSON.stringify({ event: "music_send_failed", reason: error?.message || "unknown" }));
    await sendMessage(env, chatId, "تعذّر جلب الملف الصوتي حالياً. جرّب بعدين.");
  }
  return true;
}
