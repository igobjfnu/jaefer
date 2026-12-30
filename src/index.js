import { routeUpdate } from "./core/router.js";

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const encoder = new TextEncoder();
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left[i] ^ right[i];
  return diff === 0;
}

const setupPage = `<!doctype html>
<html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>JAEFER Setup</title>
<style>body{font-family:system-ui;background:#101114;color:#f5f5f5;max-width:520px;margin:12vh auto;padding:24px}input,button{box-sizing:border-box;width:100%;padding:14px;margin:10px 0;border-radius:10px;border:1px solid #555;background:#202228;color:white}button{background:#eee;color:#111;font-weight:700}small{color:#aaa}</style>
<h2>🛡️ ربط جعيفر بتيليگرام</h2><p>أدخل قيمة TELEGRAM_WEBHOOK_SECRET التي خزّنتها في Cloudflare. لا تدخل BOT_TOKEN هنا.</p>
<input id="secret" type="password" autocomplete="off" placeholder="Webhook secret">
<button id="go">ربط البوت</button><p id="result"></p><small>يتم إرسال السر إلى نفس Worker عبر اتصال HTTPS ولا يتم عرضه في النتيجة.</small>
<script>
document.getElementById('go').onclick=async()=>{const s=document.getElementById('secret').value;const out=document.getElementById('result');if(!s){out.textContent='أدخل السر أولاً';return;}out.textContent='جارٍ الربط...';try{const r=await fetch('/admin/setup-webhook',{method:'POST',headers:{'X-Setup-Secret':s}});const j=await r.json();out.textContent=j.ok?'تم ربط Webhook بنجاح. ارجع إلى تيليگرام وجرب /start.':('فشل الربط: '+(j.error||'unknown'));}catch(e){out.textContent='تعذر الاتصال بالسيرفر';}document.getElementById('secret').value='';};
</script></html>`;

async function setWebhook(env) {
  const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/setWebhook`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      url: "https://jaefer-mainplus-security.yidk508.workers.dev/telegram/webhook",
      secret_token: env.TELEGRAM_WEBHOOK_SECRET,
      allowed_updates: ["message", "edited_message", "callback_query", "my_chat_member", "chat_member"]
    })
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.ok) throw new Error("telegram_setwebhook_failed");
  return result;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "JAEFER", status: "security-beta" });
    }

    if (request.method === "GET" && url.pathname === "/setup") {
      return new Response(setupPage, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" }
      });
    }

    if (request.method === "POST" && url.pathname === "/admin/setup-webhook") {
      if (!env.BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) {
        return json({ ok: false, error: "server_secrets_missing" }, 503);
      }
      const supplied = request.headers.get("X-Setup-Secret") || "";
      if (!constantTimeEqual(supplied, env.TELEGRAM_WEBHOOK_SECRET)) {
        return json({ ok: false, error: "unauthorized" }, 401);
      }
      try {
        await setWebhook(env);
        return json({ ok: true });
      } catch {
        return json({ ok: false, error: "telegram_webhook_setup_failed" }, 502);
      }
    }

    if (request.method !== "POST" || url.pathname !== "/telegram/webhook") {
      return json({ ok: false, error: "not_found" }, 404);
    }

    if (!env.TELEGRAM_WEBHOOK_SECRET) {
      console.error(JSON.stringify({ event: "webhook_secret_missing" }));
      return json({ ok: false, error: "server_not_configured" }, 503);
    }

    const suppliedSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
    if (!constantTimeEqual(suppliedSecret, env.TELEGRAM_WEBHOOK_SECRET)) {
      return json({ ok: false, error: "unauthorized" }, 401);
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return json({ ok: false, error: "invalid_json" }, 400);
    }

    if (!update || !Number.isInteger(update.update_id)) {
      return json({ ok: false, error: "invalid_update" }, 400);
    }

    const claim = await env.DB.prepare("INSERT OR IGNORE INTO processed_updates(update_id) VALUES (?)")
      .bind(update.update_id).run();
    if (claim.meta?.changes === 0) return json({ ok: true, duplicate: true });
    if (update.update_id % 100 === 0) {
      try {
        await env.DB.prepare("DELETE FROM processed_updates WHERE processed_at < datetime('now','-7 days')").run();
        await env.DB.prepare("DELETE FROM moderation_logs WHERE created_at < datetime('now','-30 days')").run();
        await env.DB.prepare("DELETE FROM user_activity WHERE updated_at < datetime('now','-1 day')").run();
      } catch (cleanupError) {
        console.error(JSON.stringify({ event: "retention_cleanup_failed" }));
      }
    }
    ctx.waitUntil((async () => {
      try {
        await routeUpdate(update, env);
      } catch (error) {
        await env.DB.prepare("DELETE FROM processed_updates WHERE update_id=?").bind(update.update_id).run();
        console.error(JSON.stringify({
          event: "update_failed",
          update_id: update.update_id,
          error: error instanceof Error ? error.message : "unknown_error"
        }));
      }
    })());
    return json({ ok: true });
  }
};
