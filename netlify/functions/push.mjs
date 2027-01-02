// /api/push: alert sign-ups for phones. GET gives the site's public alert key (made once, kept in Netlify Blobs).
// POST {action:"save", sub, reminders, tickets} stores what the alert checker needs; "remove" deletes it; "test" sends one alert.
import { getStore } from "@netlify/blobs";
import webpush from "web-push";
import { vapid, deviceKey } from "../lib/push-core.mjs";

const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const MAX_DEVICES = 40;
const GAMES = new Set(["pb", "pbdp", "mm", "la", "m4l", "nj6", "jc5", "th", "xo", "de5", "mw", "d3", "d4", "n3", "n4", "p2", "p3", "p4", "p5"]);

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
function cleanSub(s) {
  if (!s || typeof s.endpoint !== "string" || !/^https:\/\/[^\s"'<>]+$/.test(s.endpoint) || s.endpoint.length > 600) return null;
  const k = s.keys || {};
  if (typeof k.p256dh !== "string" || typeof k.auth !== "string" || k.p256dh.length > 200 || k.auth.length > 100) return null;
  return { endpoint: s.endpoint, keys: { p256dh: k.p256dh, auth: k.auth } };
}
function cleanReminders(a) {
  return (Array.isArray(a) ? a : []).slice(0, 40).filter((r) => r && GAMES.has(r.game) && isDate(r.draw) && Number.isFinite(Number(r.cutAt))).map((r) => ({
    game: r.game, name: String(r.name || "").slice(0, 40), draw: r.draw, session: r.session === "Day" || r.session === "Night" ? r.session : null,
    cutAt: Number(r.cutAt), cutText: String(r.cutText || "").slice(0, 20), state: String(r.state || "").slice(0, 2),
  }));
}
function cleanTickets(a) {
  return (Array.isArray(a) ? a : []).slice(0, 300).filter((t) => t && GAMES.has(t.game) && isDate(t.draw) && Array.isArray(t.main) && t.main.length <= 8).map((t) => ({
    id: String(t.id || "").replace(/[^a-z0-9]/gi, "").slice(0, 40), game: t.game, draw: t.draw,
    main: t.main.map((v) => (typeof v === "number" ? v : String(v).slice(0, 3))), bonus: t.bonus == null ? null : Number(t.bonus), mult: !!t.mult, dp: !!t.dp,
    session: ["Day", "Night", "Midday", "Evening"].includes(t.session) ? t.session : null, bet: /^(STR|BOX|SB|CMB|FP|BP|FD|BD)$/.test(t.bet || "") ? t.bet : null, amt: Number(t.amt) > 0 && Number(t.amt) <= 100 ? Number(t.amt) : null,
    mmx: Number(t.mmx) >= 2 && Number(t.mmx) <= 10 ? Number(t.mmx) : null, tkt: t.tkt ? String(t.tkt).replace(/[^a-z0-9-]/gi, "").slice(0, 50) : null,
  }));
}

export default async (req) => {
  const store = getStore({ name: "oracle-push", consistency: "strong" });
  if (req.method === "GET") { const k = await vapid(store); return json({ key: k.publicKey }); }
  let body;
  try { body = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  if (body.action === "save") {
    const sub = cleanSub(body.sub);
    if (!sub) return json({ error: "That alert sign-up doesn't look right." }, 400);
    const id = await deviceKey(sub.endpoint);
    const old = await store.get(id, { type: "json" }).catch(() => null);
    if (!old) {
      const { blobs } = await store.list({ prefix: "d:" });
      if (blobs.length >= MAX_DEVICES) return json({ error: "Too many phones signed up for alerts." }, 429);
    }
    await store.setJSON(id, { sub, reminders: cleanReminders(body.reminders), tickets: cleanTickets(body.tickets), sent: (old && old.sent) || {}, created: (old && old.created) || Date.now(), updated: Date.now() });
    return json({ ok: true });
  }
  if (body.action === "remove" || body.action === "test") {
    const id = await deviceKey(body.endpoint || "");
    const dev = await store.get(id, { type: "json" }).catch(() => null);
    if (body.action === "remove") { await store.delete(id); return json({ ok: true }); }
    if (!dev) return json({ error: "This phone isn't signed up for alerts." }, 404);
    const k = await vapid(store);
    webpush.setVapidDetails("https://lottery-picks-nick.netlify.app", k.publicKey, k.privateKey);
    if (Date.now() - (dev.lastTest || 0) < 8000) return json({ error: "Wait a few seconds between tests." }, 429);
    await store.setJSON(id, { ...dev, lastTest: Date.now() });
    const kinds = {
      basic: [{ title: "The Oracle", body: "Alerts are working on this phone." }],
      won: [{ title: "TEST You won: $250", body: "Test only. $250 won on today's draws so far (Powerball $250)." }],
      t1k: [{ title: "TEST Better than Nothing: $1,500", body: "Test only. $1,500 won on today's draws so far." }],
      t10k: [{ title: "TEST Big Win, Getting Closer: $50,000", body: "Test only. $50,000 won on today's draws so far." }],
      t500k: [{ title: "TEST New House Who Dis?: $500,000", body: "Test only. $500,000 won on today's draws so far." }],
      t1m: [{ title: "TEST Oh So We Rich-Rich Now: $1 million", body: "Test only. $1 million won on today's draws so far." }],
      jackpot: Array.from({ length: 6 }, (_, i) => ({ title: i ? `TEST JACKPOT ${i + 1} of 6` : "TEST JACKPOT! Oh So We Rich-Rich Now", body: "Test only. This is what a jackpot win sends: six alerts in a row.", urgent: true, tag: `test-jp-${i}` })),
      cutoff: [{ title: "TEST Powerball sales close in about an hour", body: "Test only. Cutoff 9:59 PM ET in NJ. You have picks saved but no ticket scanned for tonight." }],
    };
    const list = kinds[body.kind] || kinds.basic;
    try {
      for (let i = 0; i < list.length; i++) {
        if (i) await new Promise((r) => setTimeout(r, 1000));
        await webpush.sendNotification(dev.sub, JSON.stringify({ tag: `test-${body.kind || "basic"}`, url: "/", ...list[i] }), { TTL: 300, urgency: "high" });
      }
      return json({ ok: true });
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await store.delete(id);
      return json({ error: "The alert didn't send." }, 502);
    }
  }
  return json({ error: "bad action" }, 400);
};
export const config = { path: "/api/push", method: ["GET", "POST"] };
