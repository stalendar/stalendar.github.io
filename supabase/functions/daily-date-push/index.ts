// Supabase Edge Function: daily-date-push
// Triggered daily at 00:01 Asia/Tehran (20:31 UTC) by pg_cron.
// Sends a silent, pinned Web Push updating every device's date notification.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CRON_SECRET = Deno.env.get("DAILY_CRON_SECRET") || Deno.env.get("TELEGRAM_WEBHOOK_SECRET") || "";
const MINI_APP_URL = Deno.env.get("MINI_APP_URL") || "https://stalendar.github.io";
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY") || "";
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY") || "";
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") || "mailto:admin@stalendar.github.io";

if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  } catch (_) {}
}

function getTehranDateNotif() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    timeZone: "Asia/Tehran",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).formatToParts(now);
  const pick = (t: string) => parts.find((p) => p.type === t)?.value || "";
  const title = `${pick("weekday")} ${pick("day")} ${pick("month")} ${pick("year")}`.trim();
  const body = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Tehran",
    weekday: "short",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(now);
  return { title, body };
}

Deno.serve(async (req) => {
  if (req.method === "GET") {
    return new Response(JSON.stringify({ ok: true, preview: getTehranDateNotif() }), {
      headers: { "Content-Type": "application/json" },
    });
  }
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });

  // Protect from unauthorized triggers
  if (CRON_SECRET) {
    const incoming = req.headers.get("X-Cron-Secret") || "";
    if (incoming !== CRON_SECRET) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
  }

  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    return new Response(JSON.stringify({ error: "VAPID keys not configured" }), { status: 500 });
  }

  const db = createClient(SUPABASE_URL, SERVICE_KEY);
  const { data: subs, error } = await db.from("push_subscriptions").select("endpoint, p256dh, auth");
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });

  const { title, body: gBody } = getTehranDateNotif();
  const tehranISO = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran" }).format(new Date());
  const { data: todayRows } = await db
    .from("events")
    .select("title, event_date, is_yearly")
    .eq("status", "approved")
    .or(`event_date.eq.${tehranISO},is_yearly.eq.true`);
  const jTodayParts = new Intl.DateTimeFormat("en-US-u-ca-persian", {
    timeZone: "Asia/Tehran", month: "numeric", day: "numeric",
  }).formatToParts(new Date());
  const jtM = jTodayParts.find((p) => p.type === "month")?.value;
  const jtD = jTodayParts.find((p) => p.type === "day")?.value;
  const seenTitles = new Set<string>();
  const evLines: string[] = [];
  for (const r of todayRows || []) {
    let matches = r.event_date === tehranISO;
    if (!matches && r.is_yearly) {
      const [gy, gm, gd] = String(r.event_date).split("-").map(Number);
      const rp = new Intl.DateTimeFormat("en-US-u-ca-persian", {
        timeZone: "UTC", month: "numeric", day: "numeric",
      }).formatToParts(new Date(Date.UTC(gy, gm - 1, gd, 12)));
      matches = rp.find((p) => p.type === "month")?.value === jtM && rp.find((p) => p.type === "day")?.value === jtD;
    }
    if (matches && !seenTitles.has(r.title)) {
      seenTitles.add(r.title);
      evLines.push(`★ ${r.title}`);
    }
  }
  const body = evLines.length ? `${gBody}\n${evLines.slice(0, 3).join("\n")}` : gBody;
  const payload = JSON.stringify({
    title,
    body,
    tag: "stalendar-date",
    silent: true,
    requireInteraction: true,
    url: MINI_APP_URL,
  });

  let sent = 0;
  const stale: string[] = [];
  const list = subs || [];
  for (let i = 0; i < list.length; i += 20) {
    const chunk = list.slice(i, i + 20);
    await Promise.allSettled(
      chunk.map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            payload,
          );
          sent++;
        } catch (err: unknown) {
          const code = (err as { statusCode?: number })?.statusCode;
          if (code === 404 || code === 410) stale.push(s.endpoint);
        }
      }),
    );
  }

  if (stale.length) {
    await db.from("push_subscriptions").delete().in("endpoint", stale);
  }

  return new Response(JSON.stringify({ ok: true, title, body, total: list.length, sent, pruned: stale.length }), {
    headers: { "Content-Type": "application/json" },
  });
});
