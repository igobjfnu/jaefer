import { sendMessage } from "./telegram.js";
import { MUSIC_COVER_JPEG_BASE64 } from "./music_cover.js";

const LICENSES = new Set([
  "https://creativecommons.org/publicdomain/zero/1.0/",
  "http://creativecommons.org/publicdomain/zero/1.0/",
  ...["by", "by-sa", "by-nd", "by-nc", "by-nc-sa", "by-nc-nd"].flatMap(kind => [
    "https://creativecommons.org/licenses/" + kind + "/4.0/",
    "https://creativecommons.org/licenses/" + kind + "/3.0/",
    "https://creativecommons.org/licenses/" + kind + "/2.5/"
  ])
]);

function clean(value, max = 180) {
  return String(value || "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}

function commandQuery(text) {
  const match = String(text || "").trim().match(/^\/?(?:يوت|شغل|برو|سمعني)(?:@[A-Za-z0-9_]+)?\s+(.+)$/iu);
  return match ? clean(match[1], 180) : null;
}

function archiveQuery(query, exact) {
  const phrase = query.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  if (exact) return 'mediatype:audio AND (title:"' + phrase + '" OR creator:"' + phrase + '" OR description:"' + phrase + '")';
  const terms = query.split(/\s+/).filter(Boolean).slice(0, 8).map(x => '"' + x.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"');
  return 'mediatype:audio AND (' + terms.join(" AND ") + ')';
}

async function archiveSearch(query, exact) {
  const params = new URLSearchParams({
    q: archiveQuery(query, exact),
    "fl[]": "identifier,title,creator,licenseurl",
    rows: "40",
    page: "1",
    output: "json"
  });
  const response = await fetch("https://archive.org/advancedsearch.php?" + params, {
    headers: { accept: "application/json" }
  });
  if (!response.ok) throw new Error("audio_search_unavailable");
  const data = await response.json();
  return data?.response?.docs || [];
}

async function findLicensedAudio(query) {
  const docs = [...await archiveSearch(query, true), ...await archiveSearch(query, false)];
  const seen = new Set();
  for (const doc of docs) {
    const identifier = clean(doc.identifier, 120);
    if (!identifier || seen.has(identifier)) continue;
    seen.add(identifier);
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
  form.set("caption", "🎵 " + track.title + "\nالفنان: " + track.performer + "\nالمصدر: Internet Archive\nالترخيص: " + track.license);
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
      "ما لكيت ملف MP3 مناسب بهالاسم ضمن المصادر المتاحة. تگدر ترسل ملف صوتي عندك حق استخدامه حتى يرسله جعيفر كملف، مو كرابط.");
  } catch (error) {
    console.error(JSON.stringify({ event: "music_send_failed", reason: error?.message || "unknown" }));
    await sendMessage(env, chatId, "تعذّر جلب الملف الصوتي حالياً. جرّب بعدين.");
  }
  return true;
}
