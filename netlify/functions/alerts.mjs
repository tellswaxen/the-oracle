// Runs every 5 minutes. For each phone signed up for alerts:
// - about 1 hour and 15 minutes before a sales cutoff where picks are saved but no ticket is scanned, sends a reminder
// - when a scanned ticket's draw is in, works out its prize and sends one alert per draw if it won
import { getStore } from "@netlify/blobs";
import webpush from "web-push";
import "../../site/prizes.js";
import { loadAll } from "../lib/live-core.mjs";
import { vapid } from "../lib/push-core.mjs";

const P = globalThis.LP_PRIZES;
const NAME = { pb: "Powerball", pbdp: "Double Play", mm: "Mega Millions", la: "Lotto America", m4l: "Millionaire for Life", nj6: "NJ Pick-6", jc5: "Jersey Cash 5", th: "Treasure Hunt", xo: "Xs & Os", de5: "Play 5", mw: "Multi-Win Lotto", d3: "DE Play 3", d4: "DE Play 4", n3: "NJ Pick-3", n4: "NJ Pick-4", p2: "PA Pick 2", p3: "PA Pick 3", p4: "PA Pick 4", p5: "PA Pick 5" };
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
    // Wins: check each scanned ticket against the stored latest draw for its game (and Double Play for Powerball tickets that have it).
    // Alerts go by each draw date's running total across games; totals under $100 get no alert.
    const days = {};
    for (const t of dev.tickets || []) {
      const plays = [t.game]; if (t.game === "pb" && t.dp) plays.push("pbdp");
      for (const gid of plays) {
        const g = live[gid];
        // Games with two drawings a day: use the drawing the ticket is for.
        const d = g && [g.draw, ...(Array.isArray(g.draws) ? g.draws : [])].find((x) => x && x.date === t.draw && (!t.session || !x.session || x.session === t.session));
        if (!d) continue;
        const id = `w:${t.id}:${gid}:${t.draw}`;
        if (sent[id]) continue;
        sent[id] = now;
        // Mega Millions: each play carries its own multiplier, printed on the ticket.
        const dd = gid === "mm" && t.mmx ? { ...d, multiplier: t.mmx + "x", mult: null } : d;
        const r = P.prizeFor(gid, t, dd);
        if (!r || !r.won) continue;
        const day = (sent[`day:${t.draw}`] && typeof sent[`day:${t.draw}`] === "object") ? sent[`day:${t.draw}`] : { at: now, total: 0, items: [] };
        const big = r.amount == null;
        day.items.push({ g: gid, a: r.amount || 0, big, jp: !!r.jackpot, text: big ? (r.jackpot ? `the jackpot${g.drawJackpot ? ` (advertised ${g.drawJackpot})` : ""}` : r.text) : P.money(r.amount) });
        day.total += r.amount || 0;
        day.at = now;
        sent[`day:${t.draw}`] = day;
        days[t.draw] = day;
      }
    }
    // Multi-Win Lotto: the prize for the total matched across a play's 3 lines, counted once per play.
    const plays = {};
    for (const t of dev.tickets || []) if (t.game === "mw" && t.tkt) (plays[t.tkt + "|" + t.draw] = plays[t.tkt + "|" + t.draw] || []).push(t);
    for (const [k, list] of Object.entries(plays)) {
      const g = live.mw; const d = g && g.draw;
      if (list.length !== 3 || !d || d.date !== list[0].draw) continue;
      const id = `c:${k}`;
      if (sent[id]) continue;
      sent[id] = now;
      const set = new Set((d.main || []).map(Number));
      const tot = list.reduce((s, t) => s + t.main.map(Number).filter((v) => set.has(v)).length, 0);
      const a = P.comboFor ? P.comboFor("mw", tot) : 0;
      if (!a) continue;
      const day = (sent[`day:${d.date}`] && typeof sent[`day:${d.date}`] === "object") ? sent[`day:${d.date}`] : { at: now, total: 0, items: [] };
      day.items.push({ g: "mw", a, big: false, jp: false, text: `${P.money(a)} (all 3 lines)` });
      day.total += a; day.at = now;
      sent[`day:${d.date}`] = day; days[d.date] = day;
    }
    for (const [date, day] of Object.entries(days)) {
      const jp = day.items.some((x) => x.jp), top = day.items.some((x) => x.big && !x.jp);
      if (!jp && !top && day.total < 100) continue;
      const level = jp ? "JACKPOT! Oh So We Rich-Rich Now" : top || day.total >= 1e6 ? "Oh So We Rich-Rich Now" : day.total >= 5e5 ? "New House Who Dis?" : day.total >= 1e4 ? "Big Win, Getting Closer" : day.total >= 1000 ? "Better than Nothing" : "You won";
      const parts = day.items.map((x) => `${NAME[x.g]} ${x.text}`).join(", ");
      const amount = jp || top ? day.items.filter((x) => x.big).map((x) => x.text).join(" and ") + (day.total ? ` plus ${P.money(day.total)}` : "") : P.money(day.total);
      const msg = { title: `${level}: ${amount}`, body: `${amount} won on the ${dLabel(date)} draws so far (${parts}). Prizes are before tax. Check the ticket with the lottery before you throw it away.`, tag: `win-${date}-${day.items.length}`, url: "/", urgent: jp };
      out.push(msg);
      // A web alert can't run for 3 minutes or use the emergency tone, so a jackpot sends a burst of separate alerts, each with its own sound.
      if (jp) for (let i = 1; i <= 5; i++) out.push({ ...msg, title: `JACKPOT ${i + 1} of 6: ${amount}`, tag: `jp-${date}-${i}`, delay: i * 4000 });
    }
    let gone = false;
    for (const msg of out.slice(0, 12)) {
      if (msg.delay) await new Promise((r) => setTimeout(r, 4000));
      try { await webpush.sendNotification(dev.sub, JSON.stringify(msg), { TTL: 3600, urgency: msg.urgent || msg.delay ? "high" : "normal" }); }
      catch (e) { if (e.statusCode === 404 || e.statusCode === 410) { gone = true; break; } }
    }
    // Keep the sent list small: drop marks older than 10 days.
    for (const [id, at] of Object.entries(sent)) if (now - (typeof at === "object" ? at.at : at) > 10 * 864e5) delete sent[id];
    if (gone) await store.delete(key);
    else if (out.length || Object.keys(sent).length !== Object.keys(dev.sent || {}).length) await store.setJSON(key, { ...dev, sent });
  }
};
export const config = { schedule: "*/5 * * * *" };
