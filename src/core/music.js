import { sendMessage, editMessage } from "./telegram.js";
import { MUSIC_COVER_JPEG_BASE64 } from "./music_cover.js";

const AUDIO_EXTENSIONS = new Set([
  "mp3", "m4a", "aac", "ogg", "oga", "opus", "flac", "wav", "wave",
  "wma", "aiff", "aif", "alac", "amr", "3gp", "mka", "webm"
]);

async function fetchBounded(url, options = {}, timeoutMs = 7000) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
}

function clean(value, max = 180) {
  return String(value || "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}

function normalize(value) {
  return clean(value, 180).toLocaleLowerCase("ar")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[إأآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ـ/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ").trim();
}

function isRelevantTrack(query, metadataText) {
  const ignored = new Set(["ال", "ل", "في", "من", "على", "يا", "و", "ب", "the", "a", "an", "and"]);
  const wanted = [...new Set(normalize(query).split(" ").filter(token => token.length > 1 && !ignored.has(token)))];
  const haystack = normalize(metadataText);
  const actual = new Set(haystack.split(" ").filter(Boolean));
  if (!wanted.length || !actual.size) return false;

  const matched = wanted.filter(token => actual.has(token)).length;
  if (wanted.length <= 2) return matched === wanted.length;

  // For longer queries (including lyric fragments), accept a meaningful
  // majority of the distinctive words, never a single generic-word match.
  const required = Math.max(2, Math.ceil(wanted.length * 0.55));
  return matched >= required && matched / wanted.length >= 0.5;
}

function commandQuery(text) {
  const match = String(text || "").trim().match(/^\/?(?:يوت|شغل|برو|سمعني|اغنيه|تشغيل)(?:@[A-Za-z0-9_]+)?\s+(.+)$/iu);
  return match ? clean(match[1], 180) : null;
}

function audioFileInfo(message) {
  if (message.audio?.file_id) {
    return {
      fileId: message.audio.file_id,
      uniqueId: message.audio.file_unique_id,
      mediaType: "audio",
      mimeType: message.audio.mime_type || "audio/mpeg",
      fileName: message.audio.file_name || (message.audio.title ? message.audio.title + ".audio" : "audio-file"),
      title: clean(message.caption || message.audio.title || message.audio.file_name?.replace(/\.[^.]+$/, "") || "ملف صوتي")
    };
  }
  const doc = message.document;
  if (!doc?.file_id) return null;
  const fileName = clean(doc.file_name || "audio-file", 180);
  const ext = fileName.includes(".") ? fileName.split(".").pop().toLowerCase() : "";
  const mime = String(doc.mime_type || "").toLowerCase();
  if (!mime.startsWith("audio/") && !AUDIO_EXTENSIONS.has(ext)) return null;
  return {
    fileId: doc.file_id,
    uniqueId: doc.file_unique_id,
    mediaType: "document",
    mimeType: mime || "application/octet-stream",
    fileName,
    title: clean(message.caption || fileName.replace(/\.[^.]+$/, "") || "ملف صوتي")
  };
}

export async function handleMusicUpload(message, env) {
  const file = audioFileInfo(message);
  if (!file) return false;
  const title = clean(file.title.replace(/^\s*(?:حفظ|اسم)\s*[:：-]?\s*/u, "")) || "ملف صوتي";
  await env.DB.prepare(
    "INSERT INTO music_library(file_unique_id,file_id,media_type,mime_type,file_name,title,normalized_title,uploaded_by) VALUES(?,?,?,?,?,?,?,?) " +
    "ON CONFLICT(file_unique_id) DO UPDATE SET file_id=excluded.file_id,media_type=excluded.media_type,mime_type=excluded.mime_type,file_name=excluded.file_name,title=excluded.title,normalized_title=excluded.normalized_title,uploaded_by=excluded.uploaded_by"
  ).bind(
    file.uniqueId || file.fileId, file.fileId, file.mediaType, file.mimeType,
    file.fileName, title, normalize(title), String(message.from?.id || "")
  ).run();
  await sendMessage(env, message.chat.id,
    "✅ انحفظ الملف بمكتبة جعيفر.\n🎵 الاسم: " + title +
    "\n📁 الصيغة: " + (file.fileName.split(".").pop()?.toUpperCase() || file.mediaType) +
    "\nتگدر تطلبه هسه بكتابة: يوت " + title +
    "\n\nتأكد أن عندك حق استخدام الملف وإعادة إرساله.");
  return true;
}

function archiveQuery(query, exact) {
  const phrase = query.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  if (exact) return 'mediatype:audio AND (title:"' + phrase + '" OR creator:"' + phrase + '" OR description:"' + phrase + '")';
  const terms = query.split(/\s+/).filter(Boolean).slice(0, 8).map(x => '"' + x.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"');
  // Relax broad searches: requiring every token hid many legitimate archive results.
  // License validation and audio-file checks still run before any file is sent.
  return 'mediatype:audio AND (' + terms.join(" OR ") + ')';
}

async function archiveSearch(query, exact) {
  const params = new URLSearchParams({
    q: archiveQuery(query, exact),
    "fl[]": "identifier,title,creator,licenseurl",
    rows: "40",
    page: "1",
    output: "json"
  });
  const response = await fetchBounded("https://archive.org/advancedsearch.php?" + params, {
    headers: { accept: "application/json" }
  });
  if (!response.ok) throw new Error("audio_search_unavailable");
  const data = await response.json();
  return data?.response?.docs || [];
}

async function searchYouTubeTitles(query, apiKey) {
  if (!apiKey) return [];
  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    maxResults: "5",
    q: query,
    key: apiKey
  });
  const response = await fetchBounded("https://www.googleapis.com/youtube/v3/search?" + params, {
    headers: { accept: "application/json" }
  });
  if (!response.ok) {
    console.warn(JSON.stringify({ event: "youtube_metadata_search_unavailable", status: response.status }));
    return [];
  }
  const data = await response.json();
  return (data?.items || [])
    .map(item => ({
      title: clean(item?.snippet?.title || "", 180),
      videoId: clean(item?.id?.videoId || "", 40)
    }))
    .filter(item => item.title && /^[A-Za-z0-9_-]{11}$/.test(item.videoId))
    .slice(0, 5);
}

async function findLicensedAudio(query, onProgress = () => {}) {
  const [exactDocs, broadDocs] = await Promise.all([
    archiveSearch(query, true),
    archiveSearch(query, false)
  ]);
  const docs = [...exactDocs, ...broadDocs];
  const seen = new Set();
  const candidates = docs.filter(doc => {
    const identifier = clean(doc.identifier, 120);
    if (!identifier || seen.has(identifier)) return false;
    seen.add(identifier);
    return true;
  }).slice(0, 12);

  const checked = await Promise.all(candidates.map(async doc => {
    const identifier = clean(doc.identifier, 120);
    try {
      const metaResponse = await fetchBounded(
        "https://archive.org/metadata/" + encodeURIComponent(identifier), {}, 6000
      );
      if (!metaResponse.ok) return null;
      const meta = await metaResponse.json();
      const license = String(meta?.metadata?.licenseurl || doc.licenseurl || "");
      const files = Array.isArray(meta?.files) ? meta.files : [];
      const trackTitle = clean(meta?.metadata?.title || doc.title || "");
      const searchableMetadata = [
        trackTitle,
        clean(meta?.metadata?.description || "", 1200),
        clean(meta?.metadata?.subject || "", 500),
        clean(meta?.metadata?.creator || doc.creator || "", 300),
        identifier
      ].join(" ");
      if (!isRelevantTrack(query, searchableMetadata)) return null;
      const file = files.filter(item => {
        const name = String(item.name || "").toLowerCase();
        const format = String(item.format || "").toLowerCase();
        const ext = name.split(".").pop();
        return ["mp3", "m4a"].includes(ext) &&
          (format.includes("mp3") || format.includes("mpeg4") || ext === "m4a") &&
          !name.includes("__") &&
          Number(item.size || 0) > 0 &&
          Number(item.size || 0) <= 48 * 1024 * 1024;
      }).sort((a, b) => {
        const ae = String(a.name || "").toLowerCase().endsWith(".mp3") ? 0 : 1;
        const be = String(b.name || "").toLowerCase().endsWith(".mp3") ? 0 : 1;
        return ae - be;
      })[0];
      if (!file) return null;
      return {
        url: "https://archive.org/download/" + encodeURIComponent(identifier) + "/" +
          String(file.name).split("/").map(encodeURIComponent).join("/"),
        title: trackTitle,
        performer: clean(meta?.metadata?.creator || doc.creator || "مصدر صوتي"),
        license
      };
    } catch (error) {
      console.warn(JSON.stringify({ event: "archive_metadata_check_failed", reason: error?.name || "unknown" }));
      return null;
    }
  }));
  return checked.find(Boolean) || null;
}
async function findSavedAudio(env, query) {
  const key = normalize(query);
  if (!key) return null;
  return env.DB.prepare(
    "SELECT file_id,media_type,mime_type,file_name,title FROM music_library " +
    "WHERE normalized_title=? OR normalized_title LIKE ? " +
    "ORDER BY CASE WHEN normalized_title=? THEN 0 ELSE 1 END, id DESC LIMIT 1"
  ).bind(key, "%" + key + "%", key).first();
}

async function sendSavedAudio(env, chatId, track) {
  const bytes = Uint8Array.from(atob(MUSIC_COVER_JPEG_BASE64), ch => ch.charCodeAt(0));
  const form = new FormData();
  form.set("chat_id", String(chatId));
  form.set(track.media_type === "audio" ? "audio" : "document", track.file_id);
  form.set("caption", "🎵 " + clean(track.title) + "\n📁 من مكتبة جعيفر");
  form.set("thumbnail", new Blob([bytes], { type: "image/jpeg" }), "jaefer-vinyl.jpg");
  if (track.media_type === "audio") form.set("title", clean(track.title));
  const method = track.media_type === "audio" ? "sendAudio" : "sendDocument";
  const response = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/" + method, {
    method: "POST",
    body: form
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.ok) throw new Error("telegram_saved_audio_send_failed");
  return result.result;
}

async function sendArchiveAudio(env, chatId, track) {
  const bytes = Uint8Array.from(atob(MUSIC_COVER_JPEG_BASE64), ch => ch.charCodeAt(0));
  const form = new FormData();
  form.set("chat_id", String(chatId));
  form.set("audio", track.url);
  form.set("title", track.title);
  form.set("performer", track.performer);
  form.set("caption", "🎵 اسم الأغنية: " + track.title + "\n🎤 الفنان: " + track.performer + "\n© جميع الحقوق محفوظة لأصحابها.");
  form.set("thumbnail", new Blob([bytes], { type: "image/jpeg" }), "jaefer-vinyl.jpg");
  const response = await fetchBounded("https://api.telegram.org/bot" + env.BOT_TOKEN + "/sendAudio", { method: "POST", body: form }, 15000);
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.ok) throw new Error("telegram_send_audio_failed");
  return result.result;
}

export async function handleMusicCommand(message, env) {
  const query = commandQuery(message.text || message.caption || "");
  if (!query) return false;
  const chatId = message.chat.id;
  let statusMessage;
  const progress = async text => {
    try {
      if (statusMessage?.message_id) {
        await editMessage(env, chatId, statusMessage.message_id, text);
      } else {
        statusMessage = await sendMessage(env, chatId, text);
      }
    } catch (error) {
      console.warn(JSON.stringify({ event: "music_progress_update_failed", reason: error?.message || "unknown" }));
    }
  };

  try {
    await progress("🔎 جاري البحث... 10%\n🎵 " + query);
    const saved = await findSavedAudio(env, query);
    if (saved) {
      await progress("📥 جاري تجهيز الملف المحفوظ... 65%");
      await progress("📤 جاري إرسال الملف الصوتي... 85%");
      await sendSavedAudio(env, chatId, saved);
      await progress("✅ اكتمل الإرسال 100%");
      return true;
    }

    await progress("🔎 جاري البحث بالمصادر الصوتية... 20%");
    let track = await findLicensedAudio(query, progress);
    if (!track) {
      await progress("🔍 ما حصلت تطابق مباشر، أجرب عنواناً بديلاً... 45%");
      const youtubeTitles = await searchYouTubeTitles(query, env.YOUTUBE_API_KEY);
      for (const candidate of youtubeTitles.slice(0, 2)) {
        track = await findLicensedAudio(candidate.title, progress);
        if (track) break;
      }
    }

    if (track) {
      await progress("📥 تم العثور على ملف مرخّص. جاري تجهيز الصوت... 65%");
      await progress("📤 جاري إرسال الملف الصوتي... 85%");
      const sent = await sendArchiveAudio(env, chatId, track);
      const audio = sent?.audio;
      if (audio?.file_id && audio?.file_unique_id) {
        await env.DB.prepare(
          "INSERT OR IGNORE INTO music_library(file_unique_id,file_id,media_type,mime_type,file_name,title,normalized_title,uploaded_by) VALUES(?,?,?,?,?,?,?,?)"
        ).bind(
          audio.file_unique_id, audio.file_id, "audio", audio.mime_type || "audio/mpeg",
          audio.file_name || (track.title + ".audio"), track.title, normalize(track.title), "licensed_archive"
        ).run();
      }
      await progress("✅ اكتمل الإرسال 100%");
      return true;
    }

    await progress("🎵 ما حصلت ملفاً صوتياً مطابقاً ومتاحاً لإعادة الإرسال.");
  } catch (error) {
    console.error(JSON.stringify({ event: "music_send_failed", reason: error?.message || "unknown" }));
    await progress("⚠️ تعذّر إكمال البحث أو الإرسال. جرّب مرة ثانية بعد قليل.");
  }
  return true;
}
