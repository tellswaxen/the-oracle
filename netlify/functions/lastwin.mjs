// The most recent jackpot win per game: draw date, winning numbers, state, and draws since.
// Sources: Texas Lottery result tables (Powerball, Mega Millions jackpot rolls), powerball.com draw results
// (winning states), and NJ Lottery draw data (Pick-6, Jersey Cash 5). Where the ticket was sold is only
// shown when an official page names it; news headlines are added and marked unconfirmed.
// Cached in Netlify Blobs and refreshed at most every 6 hours; games found by walking back through
// powerball.com results check at most a few pages per request.
import { getStore } from "@netlify/blobs";

const TTL = 6 * 60 * 60 * 1000;
const TIMEOUT = 6000;
const UA = "TheOracle/1.0 (personal lottery tracker; reads public results a few times a day)";
const MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
const ET_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "public, max-age=600" } });

async function get(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { "user-agent": UA } });
    return { ok: r.ok, status: r.status, body: await r.text() };
  } finally { clearTimeout(t); }
}
function toText(html) {
  return String(html)
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|\/p|\/div|\/h\d|\/li|\/td|\/th|\/tr|\/span|\/a)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#36;/g, "$")
    .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}
const flat = (t) => t.replace(/\n/g, " ");

// Texas Lottery result table: one row per draw, newest first, with a Jackpot Winners column ("Roll" when nobody won).
async function texasTable(url) {
  const r = await get(url);
  if (!r.ok) throw new Error(`Texas Lottery answered ${r.status}`);
  const rows = [];
  for (const m of r.body.matchAll(/<tr[\s\S]*?<\/tr>/gi)) {
    const cells = [...m[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => flat(toText(c[1])));
    if (cells.length < 6) continue;
    const dm = cells[0].match(/(\d{2})\/(\d{2})\/(\d{4})/);
    const nums = (cells[1].match(/\d{1,2}/g) || []).map(Number);
    if (!dm || nums.length !== 5) continue;
    rows.push({ date: `${dm[3]}-${dm[1]}-${dm[2]}`, main: nums, bonus: Number(cells[2]) || null, jackpot: cells[4], winners: cells[5] });
  }
  return rows;
}
async function fromTexas(url, gc) {
  const rows = await texasTable(url);
  if (!rows.length) throw new Error("No rows in the Texas Lottery table.");
  const i = rows.findIndex((r) => r.winners && !/^roll$/i.test(r.winners.trim()));
  if (i < 0) return { status: "none", note: `No jackpot win in the ${rows.length} draws listed (back to ${rows[rows.length - 1].date}).` };
  const w = rows[i];
  const out = { status: "found", date: w.date, main: w.main, bonus: w.bonus, jackpot: w.jackpot || null, drawsSince: i, states: [], location: null, sources: [url] };
  if (/texas/i.test(w.winners) && !/out of state/i.test(w.winners)) out.states = ["TX"];
  if (gc) {
    try {
      const d = await get(`https://www.powerball.com/draw-result?gc=${gc}&date=${w.date}`);
      if (d.ok) {
        const f = flat(toText(d.body));
        const m = f.match(/JACKPOT WINNERS\s+((?:[A-Z]{2}\b(?:\s*\(\d+\))?\s*,?\s*)+)/);
        if (m) out.states = m[1].split(/[\s,]+/).filter((s) => /^[A-Z]{2}$/.test(s));
        out.sources.push(`https://www.powerball.com/draw-result?gc=${gc}&date=${w.date}`);
      }
    } catch (e) { /* states stay as found */ }
  }
  return out;
}

// NJ Lottery draw data: the last 100 closed draws, amounts in cents. NJ-only games, so the state is NJ.
async function fromNJ(gameName, n, max, page) {
  const now = Date.now();
  const url = `https://www.njlottery.com/api/v1/draw-games/draws/page?game-names=${encodeURIComponent(gameName)}&status=CLOSED&date-from=${now - (n === 6 ? 240 : 100) * 864e5}&date-to=${now}&size=100`;
  const r = await get(url);
  if (!r.ok) throw new Error(`NJ Lottery answered ${r.status}`);
  const draws = (JSON.parse(r.body).draws || []).slice().sort((a, b) => Number(b.drawTime) - Number(a.drawTime));
  const i = draws.findIndex((d) => (d.prizeTiers || []).some((t) => /regular/i.test(t.drawType || "") && String(t.name || "").trim().startsWith(`${n}/${n}`) && Number(t.shareCount) > 0));
  if (i < 0) return { status: "none", note: `No jackpot win in the last ${draws.length} draws.` };
  const d = draws[i];
  const reg = (d.results || []).find((x) => /regular/i.test(x.drawType || "")) || (d.results || [])[0] || {};
  const main = (reg.primary || []).map(Number).filter((v) => Number.isInteger(v) && v >= 1 && v <= max).slice(0, n);
  const top = (d.prizeTiers || []).filter((t) => /regular/i.test(t.drawType || "") && String(t.name || "").trim().startsWith(`${n}/${n}`));
  const count = top.reduce((a, t) => Math.max(a, Number(t.shareCount) || 0), 0);
  const amt = top.reduce((a, t) => Math.max(a, Number(t.shareAmount) || 0), 0) / 100;
  return {
    status: "found", date: ET_DAY.format(new Date(Number(d.drawTime))), main, bonus: null, drawsSince: i, states: ["NJ"],
    winners: count || null, jackpot: amt ? `$${amt >= 1e6 ? +(amt / 1e6).toFixed(2) + " Million" : Math.round(amt).toLocaleString("en-US")}${count > 1 ? " each" : ""}` : null,
    location: null, sources: [page],
  };
}

// powerball.com games without a Texas table: walk back through the draw-result pages, a few per request.
const WALK = { pbdp: { gc: "pb-double-play", n: 5 }, la: { gc: "lotto-america", n: 5 }, m4l: { gc: "millionaire-life", n: 5 } };
const DAYRE = /(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,?\s+([A-Z][a-z]{2})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/;
async function walkStep(id, prev) {
  const { gc, n } = WALK[id];
  const st = prev && prev.walk ? prev.walk : { dates: [], checked: 0 };
  if (!st.dates.length || Date.now() - (st.listedAt || 0) > TTL) {
    const r = await get(`https://www.powerball.com/previous-results?gc=${gc}`);
    if (!r.ok) throw new Error(`powerball.com answered ${r.status}`);
    const dates = [...new Set([...r.body.matchAll(/draw-result\?[^"']*date=(\d{4}-\d{2}-\d{2})/g)].map((m) => m[1]))].sort().reverse();
    if (!dates.length) throw new Error("No draw dates on the previous results page.");
    st.dates = dates; st.checked = 0; st.listedAt = Date.now();
  }
  const batch = st.dates.slice(st.checked, st.checked + 6);
  const pages = await Promise.all(batch.map((date) => get(`https://www.powerball.com/draw-result?gc=${gc}&date=${date}`).then((r) => ({ date, r })).catch(() => ({ date, r: null }))));
  for (const { date, r } of pages) {
    st.checked++;
    if (!r || !r.ok) continue;
    const f = flat(toText(r.body));
    const wi = f.search(/\bWinners\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)/);
    if (wi < 0) continue;
    const seg = f.slice(wi, wi + 500);
    const top = seg.match(/(?:JACKPOT WINNERS|Jackpot Winners|\$10 Million Winners|Top Prize \$1 Million a Year for Life)\s+(None|(?:[A-Z]{2}\b(?:\s*\(\d+\))?\s*,?\s*)+)/);
    if (!top || top[1] === "None") continue;
    const wn = f.match(new RegExp("Winning Numbers\\s*" + DAYRE.source + "((?:\\s+\\d{1,2}){" + (n + 1) + "})"));
    const nums = wn ? wn[4].trim().split(/\s+/).map(Number) : [];
    const idx = st.dates.indexOf(date);
    return { status: "found", date, main: nums.slice(0, n), bonus: nums[n] ?? null, drawsSince: idx, states: top[1].split(/[\s,]+/).filter((s) => /^[A-Z]{2}$/.test(s)), location: null, sources: [`https://www.powerball.com/draw-result?gc=${gc}&date=${date}`] };
  }
  if (st.checked >= st.dates.length) return { status: "none", note: `No jackpot win in the last ${st.dates.length} draws listed.` };
  return { status: "searching", note: `Checked ${st.checked} of the last ${st.dates.length} draws so far.`, walk: st };
}

function decode(x) {
  return String(x || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/<[^>]+>/g, "").trim();
}
async function news(name, date) {
  const words = new Date(date + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const r = await get("https://news.google.com/rss/search?hl=en-US&gl=US&ceid=US:en&q=" + encodeURIComponent(`${name} jackpot winning ticket sold ${words}`));
  if (!r.ok) return [];
  const since = Date.parse(date + "T00:00:00Z") - 864e5;
  const out = [];
  for (const m of r.body.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const it = m[1];
    const title = decode((it.match(/<title>([\s\S]*?)<\/title>/) || [])[1]).slice(0, 200);
    const link = decode((it.match(/<link>([\s\S]*?)<\/link>/) || [])[1]);
    const when = Date.parse(decode((it.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1]));
    const source = decode((it.match(/<source[^>]*>([\s\S]*?)<\/source>/) || [])[1]).slice(0, 80);
    if (!title || !/^https:\/\/[^\s"'<>]+$/.test(link) || (isFinite(when) && when < since)) continue;
    out.push({ title, link, source });
    if (out.length >= 3) break;
  }
  return out;
}

const NAMES = { pb: "Powerball", mm: "Mega Millions", pbdp: "Powerball Double Play", la: "Lotto America", m4l: "Millionaire for Life", nj6: "NJ Pick-6", jc5: "Jersey Cash 5" };
const JOBS = {
  pb: () => fromTexas("https://www.texaslottery.com/export/sites/lottery/Games/Powerball/Winning_Numbers/index.html", "powerball"),
  mm: () => fromTexas("https://www.texaslottery.com/export/sites/lottery/Games/Mega_Millions/Winning_Numbers/index.html", null),
  nj6: () => fromNJ("Pick 6", 6, 46, "https://www.njlottery.com/content/portal/en/drawgames/pick6lotto.html"),
  jc5: () => fromNJ("Cash 5", 5, 45, "https://www.njlottery.com/content/portal/en/drawgames/jerseycash.html"),
};

export default async () => {
  let store = null;
  try { store = getStore("oracle-lastwin"); } catch (e) { store = null; }
  let cached = null;
  if (store) { try { cached = await store.get("v2", { type: "json" }); } catch (e) { cached = null; } }
  const now = Date.now();
  const games = (cached && cached.games) || {};
  const stale = (id) => !games[id] || games[id].status === "searching" || now - (games[id].at || 0) > (games[id].status === "error" ? 30 * 60 * 1000 : TTL);
  const todo = [...Object.keys(JOBS), ...Object.keys(WALK)].filter(stale);
  if (!todo.length) return json({ at: cached.at, games, cached: true });

  await Promise.all(todo.map(async (id) => {
    try {
      const res = JOBS[id] ? await JOBS[id]() : await walkStep(id, games[id]);
      if (res.status === "found") {
        const old = games[id];
        if (old && old.status === "found" && old.date === res.date && old.news) res.news = old.news;
        else { try { const items = await news(NAMES[id], res.date); if (items.length) res.news = items; } catch (e) {} }
      }
      games[id] = { ...res, at: now };
    } catch (e) {
      const old = games[id];
      games[id] = old && old.status === "found" ? { ...old, at: now - TTL + 30 * 60 * 1000, stale: true } : { status: "error", error: String(e.message || e).slice(0, 160), at: now };
    }
  }));
  games.th = { status: "unavailable", note: "The PA Lottery doesn't publish Treasure Hunt winners in a form this site can read." };
  games.xo = { status: "unavailable", note: "No official winner list for Xs & Os that this site can read yet." };
  games.de5 = { status: "unavailable", note: "Play 5 has a fixed top prize, not a jackpot." };
  for (const k of ["d3", "d4", "n3", "n4", "p2", "p3", "p4", "p5"]) games[k] = { status: "unavailable", note: "Daily games pay fixed prizes, with no jackpot to track." };
  games.mw = { status: "unavailable", note: "The DE Lottery doesn't publish Multi-Win Lotto top prize winners in a form this site can read." };
  const body = { at: now, games };
  if (store) { try { await store.setJSON("v2", body); } catch (e) {} }
  return json(body);
};

export const config = { path: "/api/lastwin", method: ["GET"] };
