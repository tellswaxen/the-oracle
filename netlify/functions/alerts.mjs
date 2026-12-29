// Runs every 5 minutes. For each phone signed up for alerts:
// - about 1 hour and 15 minutes before a sales cutoff where picks are saved but no ticket is scanned, sends a reminder
// - when a scanned ticket's draw is in, works out its prize and sends one alert per draw if it won
import { getStore } from "@netlify/blobs";
import webpush from "web-push";
import "../../site/prizes.js";
import { loadAll } from "../lib/live-core.mjs";
import { vapid } from "../lib/push-core.mjs";

const P = globalThis.LP_PRIZES;
const NAME = { pb: "Powerball", pbdp: "Double Play", mm: "Mega Millions", la: "Lotto America", m4l: "Millionaire for Life", nj6: "NJ Pick-6", jc5: "Jersey Cash 5", th: "Treasure Hunt", xo: "Xs & Os", de5: "Play 5" };
const dLabel = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export default async () => {
  const store = getStore({ name: "oracle-push", consistency: "strong" });
  const { blobs } = await store.list({ prefix: "d:" });
  if (!blobs.length) return;
  const k = await vapid(store);
  webpush.setVapidDetails("https://lottery-picks-nick.netlify.app", k.publicKey, k.privateKey);
  const live = await loadAll(getStore("oracle-live-v3"));
  const now = Date.now();
  for (const { key } of blobs) {
    const dev = await store.get(key, { type: "json" }).catch(() => null);
    if (!dev || !dev.sub) continue;
    const sent = dev.sent || {};
    const out = [];
    // Sales closing soon
    for (const r of dev.reminders || []) {
      const left = r.cutAt - now;
      for (const [mark, lo, hi, words] of [["r60", 55 * 6e4, 75 * 6e4, "about an hour"], ["r15", 5 * 6e4, 20 * 6e4, "about 15 minutes"]]) {
        const id = `${mark}:${r.game}:${r.draw}:${r.session || ""}`;
        if (left > lo && left <= hi && !sent[id]) {
          sent[id] = now;
          out.push({ title: `${r.name} sales close in ${words}`, body: `Cutoff ${r.cutText}${r.state ? " in " + r.state : ""}. You have picks saved but no ticket scanned for ${dLabel(r.draw)}.`, tag: `cut-${r.game}`, url: "/" });
        }
      }
    }
    // Wins: check each scanned ticket against the stored latest draw for its game (and Double Play for Powerball tickets that have it)
    const wins = {};
    for (const t of dev.tickets || []) {
      const plays = [t.game]; if (t.game === "pb" && t.dp) plays.push("pbdp");
      for (const gid of plays) {
        const g = live[gid]; const d = g && g.draw;
        if (!d || d.date !== t.draw) continue;
        const id = `w:${t.id}:${gid}:${t.draw}`;
        if (sent[id]) continue;
        sent[id] = now;
        const r = P.prizeFor(gid, t, d);
        if (r && r.won) (wins[`${gid}:${t.draw}`] = wins[`${gid}:${t.draw}`] || []).push(r);
      }
    }
    for (const [k2, list] of Object.entries(wins)) {
      const [gid, date] = k2.split(":");
      const total = list.reduce((a, r) => a + (r.amount || 0), 0);
      const big = list.find((r) => r.amount == null);
      const amount = big ? big.text : P.money(total);
      out.push({ title: `You won on ${NAME[gid]}${big ? "!" : ""}`, body: `${amount} on the ${dLabel(date)} draw${list.length > 1 ? ` across ${list.length} plays` : ` (${list[0].tier})`}. Check the ticket with the lottery before you throw it away.`, tag: `win-${gid}-${date}`, url: "/" });
    }
    let gone = false;
    for (const msg of out.slice(0, 6)) {
      try { await webpush.sendNotification(dev.sub, JSON.stringify(msg), { TTL: 3600 }); }
      catch (e) { if (e.statusCode === 404 || e.statusCode === 410) { gone = true; break; } }
    }
    // Keep the sent list small: drop marks older than 10 days.
    for (const [id, at] of Object.entries(sent)) if (now - at > 10 * 864e5) delete sent[id];
    if (gone) await store.delete(key);
    else if (out.length || Object.keys(sent).length !== Object.keys(dev.sent || {}).length) await store.setJSON(key, { ...dev, sent });
  }
};
export const config = { schedule: "*/5 * * * *" };
