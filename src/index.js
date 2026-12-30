import { routeUpdate } from "./core/router.js";

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" }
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "JAEFER", status: "scaffold" });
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

    try {
      await routeUpdate(update, env);
      return json({ ok: true });
    } catch (error) {
      console.error(JSON.stringify({
        event: "update_failed",
        update_id: update.update_id,
        error: error instanceof Error ? error.message : "unknown_error"
      }));
      return json({ ok: false, error: "processing_failed" }, 500);
    }
  }
};
