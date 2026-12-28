// Live jackpots, latest draws, jackpot winners and draw videos, read from official public lottery pages.
// Runs on Netlify's servers. Each source is read at most once an hour; results are cached in Netlify Blobs.
// Written without being able to test against the live pages, so every game reports its own status and
// GET /api/live?debug=1 adds short text snippets from each page to help fix a parser that misses.
import { getStore } from "@netlify/blobs";

const TTL = 60 * 60 * 1000; // read each source at most once an hour
const LOCK = 2 * 60 * 1000; // while one request is reading sources, others get the cached copy
const TIMEOUT = 6000;
const UA = "TheOracle/1.0 (personal lottery tracker; reads public results at most hourly)";
const MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

// Games with no source wired up yet. The site falls back to hand entry for these.
const MANUAL = {
  xo: "No official page read yet for Powerball Xs & Os. Enter the jackpot by hand.",
  de5: "Delaware Play 5 has a fixed top prize, so there's no jackpot to read.",
};

const json = (body, status = 200, maxAge = 0) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": maxAge ? `public, max-age=${maxAge}` : "no-store" },
  });

async function get(url, opts = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal, headers: { "user-agent": UA, accept: "text/html,application/json;q=0.9,*/*;q=0.5", ...(opts.headers || {}) } });
    const body = await r.text();
    return { ok: r.ok, status: r.status, body };
  } finally {
    clearTimeout(t);
  }
}

// HTML to plain text, one element per line, so labels and values can be matched by text.
function toText(html) {
  return String(html)
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|\/p|\/div|\/h\d|\/li|\/td|\/th|\/tr|\/span|\/a|\/button|\/section|\/article)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#36;|&dollar;/g, "$").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"')
    .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}
const flat = (t) => t.replace(/\n/g, " ");
function snip(text, label, n = 420) {
  const i = label ? text.search(label) : -1;
  const s = i < 0 ? 0 : Math.max(0, i - 40);
  return flat(text.slice(s, s + n * 2)).slice(0, n);
}
function money(num, unit) {
  const v = Number(String(num).replace(/,/g, ""));
  if (!isFinite(v)) return null;
  return `$${v} ${unit[0].toUpperCase()}${unit.slice(1).toLowerCase()}`;
}
function isoFromWords(mon, day, year) {
  const m = MON[mon.slice(0, 3)];
  return m ? `${year}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}` : null;
}

// powerball.com game pages share one layout: Winning Numbers, date, balls, multiplier; Estimated Jackpot; Cash Value; Winners.
function parsePowerballPage(html, n, opts = {}) {
  const text = toText(html);
  const f = flat(text);
  const out = { jackpot: null, cash: null, draw: null, winners: null, video: null };
  const dateRe = /(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,?\s+([A-Z][a-z]{2})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/;

  if (opts.topPrize) {
    const tp = f.match(/Top Prize:?\s*(\$\s*[\d.,]+\s*(?:Million|Billion)(?: a Year for Life)?)/i);
    if (tp) out.jackpot = tp[1].replace(/\s+/g, " ").replace("$ ", "$");
  } else {
    const jp = f.match(/Estimated Jackpot:?\s*\$\s*([\d.,]+)\s*(Million|Billion)/i);
    if (jp) out.jackpot = money(jp[1], jp[2]);
    const cv = f.match(/Cash Value:?\s*\$\s*([\d.,]+)\s*(Million|Billion)/i);
    if (cv) out.cash = money(cv[1], cv[2]);
  }

  const DAY = "(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,?\\s+[A-Z][a-z]{2}";
  const wn = f.search(new RegExp("Winning Numbers\\s*(?:for\\s*)?" + DAY, "i"));
  if (wn >= 0) {
    const seg = f.slice(wn, wn + 400);
    const dm = seg.match(dateRe);
    if (dm) {
      const after = seg.slice(dm.index + dm[0].length);
      const nums = (after.match(/\b\d{1,2}\b/g) || []).map(Number).slice(0, n + 1);
      const mult = after.match(/(?:Power Play|All Star Bonus)\s*(\d+)\s*x/i);
      const date = isoFromWords(dm[1], dm[2], dm[3]);
      if (date && nums.length === n + 1) out.draw = { date, main: nums.slice(0, n), bonus: nums[n], multiplier: mult ? mult[1] + "x" : null };
    }
  }

  if (!out.draw) {
    const re2 = new RegExp(DAY.replace("[A-Z][a-z]{2}", "([A-Z][a-z]{2})") + "[a-z]*\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})((?:\\s+\\d{1,2}){" + (n + 1) + "})(?:\\s+(?:Power Play|All Star Bonus)\\s*(\\d+)\\s*x)?");
    const m2 = f.match(re2);
    if (m2) {
      const nums = m2[4].trim().split(/\s+/).map(Number);
      const date = isoFromWords(m2[1], m2[2], m2[3]);
      if (date) out.draw = { date, main: nums.slice(0, n), bonus: nums[n], multiplier: m2[5] ? m2[5] + "x" : null };
    }
  }

  const wi = f.search(new RegExp("\\bWinners\\s*" + DAY));
  if (wi >= 0) {
    let seg = f.slice(wi + 7, wi + 900);
    const dm = seg.match(dateRe);
    const date = dm ? isoFromWords(dm[1], dm[2], dm[3]) : null;
    if (dm) seg = seg.slice(dm.index + dm[0].length);
    const stop = seg.search(/\b(Video|Watch|Prize Chart|Previous Results|Results Pending)\b/);
    if (stop > 0) seg = seg.slice(0, stop);
    const tiers = [];
    const re = /(.+?(?:WINNERS|Winners|for Life))\s+(None|[A-Z]{2}\b(?:\s*\(\d+\))?(?:\s*,?\s*(?:and\s+)?[A-Z]{2}\b(?:\s*\(\d+\))?)*)/g;
    let m;
    while ((m = re.exec(seg)) && tiers.length < 6) {
      const label = m[1].trim().replace(/^[^A-Za-z0-9$]+/, "").replace(/\s+/g, " ").slice(0, 80);
      const where = m[2] === "None" ? [] : m[2].replace(/\band\b/g, " ").split(/[\s,]+/).filter((s) => /^[A-Z]{2}$/.test(s) || /^\(\d+\)$/.test(s));
      const states = [];
      for (const w of where) {
        if (/^\(\d+\)$/.test(w) && states.length) states[states.length - 1] += " " + w;
        else if (/^[A-Z]{2}$/.test(w)) states.push(w);
      }
      tiers.push({ tier: label, count: m[2] === "None" ? 0 : null, where: states });
    }
    if (tiers.length) {
      const top = tiers[0];
      out.winners = { date, jackpotWon: top.count === 0 ? false : top.where.length ? true : null, jackpotWhere: top.where, tiers: tiers.slice(1) };
    }
  }

  const yt = String(html).match(/youtube(?:-nocookie)?\.com\/embed\/([A-Za-z0-9_-]{11})/);
  if (yt) out.video = yt[1];
  return { out, text };
}

const PB = [
  { id: "pb", url: "https://www.powerball.com/", gc: "powerball", n: 5 },
  { id: "pbdp", url: "https://www.powerball.com/double-play", gc: "pb-double-play", n: 5, topPrize: true },
  { id: "la", url: "https://www.powerball.com/lotto-america", gc: "lotto-america", n: 5 },
  { id: "m4l", url: "https://www.powerball.com/millionaire-for-life", gc: "millionaire-life", n: 5, topPrize: true },
];

async function readPowerballFamily(src, debug) {
  const res = { status: "error", source: src.url };
  try {
    const r = await get(src.url);
    res.http = r.status;
    if (!r.ok) throw new Error(`The page answered ${r.status}`);
    const { out, text } = parsePowerballPage(r.body, src.n, src);
    Object.assign(res, out);
    // The game's front page may not carry the draw video; its draw-result page usually does.
    if (!res.video && res.draw) {
      try {
        const dr = await get(`https://www.powerball.com/draw-result?gc=${src.gc}&date=${res.draw.date}`);
        const yt = dr.ok && dr.body.match(/youtube(?:-nocookie)?\.com\/embed\/([A-Za-z0-9_-]{11})/);
        if (yt) res.video = yt[1];
        if (dr.ok && !res.winners) { const p = parsePowerballPage(dr.body, src.n, src).out; if (p.winners) res.winners = p.winners; }
      } catch (e) { /* video is optional */ }
    }
    if (res.draw) res.resultsUrl = `https://www.powerball.com/draw-result?gc=${src.gc}&date=${res.draw.date}`;
    res.status = res.jackpot ? "live" : res.draw ? "partial" : "error";
    if (!res.jackpot) res.error = "Couldn't find the jackpot on the official page.";
    if (debug) res.debug = { jackpot: snip(text, /Estimated Jackpot|Top Prize/i), numbers: snip(text, /Winning Numbers/i), winners: snip(text, /\bWinners\b/), length: text.length };
  } catch (e) {
    res.error = e.name === "AbortError" ? "The official page took too long to answer." : String(e.message || e).slice(0, 160);
  }
  return res;
}


// NJ Pick-6 comes from the NJ Lottery's own draw data (the same data its results page loads). Amounts are in cents.
const ET_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
const cents = (v) => {
  const x = Number(v) / 100;
  if (!isFinite(x) || x <= 0) return null;
  return x >= 1e9 ? `$${+(x / 1e9).toFixed(2)} Billion` : x >= 1e6 ? `$${+(x / 1e6).toFixed(2)} Million` : `$${Math.round(x).toLocaleString("en-US")}`;
};
async function readNJ(gameName, n, max, page, debug) {
  const res = { status: "error", source: page };
  const api = (st) => `https://www.njlottery.com/api/v1/draw-games/draws/page?game-names=${encodeURIComponent(gameName)}&status=${st}&size=1`;
  try {
    const [o, c] = await Promise.all([get(api("OPEN")), get(api("CLOSED"))]);
    res.http = `${o.status}/${c.status}`;
    const open = o.ok ? (JSON.parse(o.body).draws || [])[0] : null;
    const closed = c.ok ? (JSON.parse(c.body).draws || [])[0] : null;
    if (open) { res.jackpot = cents(open.estimatedJackpot); res.cash = cents(open.annuityCashOption); }
    if (closed) {
      const reg = (closed.results || []).find((r) => /regular/i.test(r.drawType || "")) || (closed.results || [])[0];
      const nums = reg ? (reg.primary || []).map(Number).filter((v) => Number.isInteger(v) && v >= 1 && v <= max) : [];
      const date = closed.drawTime ? ET_DAY.format(new Date(Number(closed.drawTime))) : null;
      if (date && nums.length >= n) res.draw = { date, main: nums.slice(0, n), bonus: null, multiplier: Number(reg.multiplier) > 1 ? `${Number(reg.multiplier)}x` : null };
      const tiers = (closed.prizeTiers || []).filter((t) => /regular/i.test(t.drawType || ""));
      const tn = (t) => String(t.name || "").trim();
      const top = tiers.filter((t) => tn(t).startsWith(`${n}/${n}`));
      const won = top.reduce((a, t) => a + (Number(t.shareCount) || 0), 0);
      const lower = tiers.filter((t) => tn(t).startsWith(`${n - 1}/${n}`)).map((t) => ({
        tier: `Match ${n - 1} of ${n}${/B-E/.test(tn(t)) ? " with Bullseye" : ""}${Number(t.shareAmount) ? ` (${cents(t.shareAmount)} each)` : ""}`,
        count: Number.isInteger(Number(t.shareCount)) ? Number(t.shareCount) : null,
        where: [],
      }));
      if (tiers.length && date) res.winners = { date, jackpotWon: top.length ? won > 0 : null, jackpotWhere: [], tiers: lower };
      if (!res.jackpot && closed.estimatedJackpot) { res.jackpot = cents(closed.estimatedJackpot); res.cash = cents(closed.annuityCashOption); }
    }
    res.status = res.jackpot ? "live" : res.draw ? "partial" : "error";
    if (!res.jackpot) res.error = "Couldn't find the jackpot in the NJ Lottery data.";
    if (debug) res.debug = { open: o.body.slice(0, 500), closed: c.body.slice(0, 700) };
  } catch (e) {
    res.error = e.name === "AbortError" ? "The NJ Lottery took too long to answer." : String(e.message || e).slice(0, 160);
  }
  return res;
}


// Pennsylvania Treasure Hunt: the PA Lottery's winning-numbers page prints the estimated jackpot in its HTML.
async function readTreasureHunt(debug) {
  const url = "https://www.palottery.pa.gov/winning-numbers";
  const res = { status: "error", source: url };
  try {
    const r = await get(url);
    res.http = r.status;
    if (!r.ok) throw new Error(`The page answered ${r.status}`);
    const text = toText(r.body);
    const f = flat(text);
    const i = f.search(/Treasure Hunt/i);
    const seg = i >= 0 ? f.slice(i, i + 300) : "";
    const m = seg.match(/Estimated Jackpot\s*-?\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*\$\s*([\d,]+(?:\.\d+)?)\s*(Million|Thousand)?/i);
    if (m) {
      const v = Number(m[4].replace(/,/g, "")) * (m[5] ? (/^m/i.test(m[5]) ? 1e6 : 1e3) : 1);
      res.jackpot = v >= 1e6 ? `$${+(v / 1e6).toFixed(2)} Million` : `$${Math.round(v).toLocaleString("en-US")}`;
    }
    res.status = res.jackpot ? "live" : "error";
    if (!res.jackpot) res.error = "Couldn't find the Treasure Hunt jackpot on the PA Lottery page.";
    if (debug) res.debug = { jackpot: seg.slice(0, 300) || snip(text, /Estimated Jackpot/i), length: text.length };
  } catch (e) {
    res.error = e.name === "AbortError" ? "The PA Lottery took too long to answer." : String(e.message || e).slice(0, 160);
  }
  return res;
}

// Mega Millions renders its page with JavaScript; its page reads this data service.
// Falls back to the Texas Lottery's Mega Millions page, which prints the jackpot in the HTML.
async function readMegaMillions(debug) {
  const res = { status: "error", source: "https://www.megamillions.com/" };
  const notes = [];
  try {
    const r = await get("https://www.megamillions.com/cmspages/utilservice.asmx/GetLatestDrawData", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8", accept: "application/json" },
      body: "{}",
    });
    res.http = r.status;
    if (!r.ok) throw new Error(`Mega Millions data answered ${r.status}`);
    let o = JSON.parse(r.body);
    if (o && typeof o.d === "string") o = JSON.parse(o.d);
    const D = o.Drawing || {};
    const J = o.Jackpot || {};
    const amt = (v) => {
      const x = Number(v);
      if (!isFinite(x) || x <= 0) return null;
      return x >= 1e9 ? `$${+(x / 1e9).toFixed(2)} Billion` : `$${+(x / 1e6).toFixed(1)} Million`;
    };
    res.jackpot = amt(J.NextPrizePool);
    res.cash = amt(J.NextCashValue);
    const main = [D.N1, D.N2, D.N3, D.N4, D.N5].map(Number);
    const date = String(D.PlayDate || "").slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && main.every((v) => v >= 1 && v <= 70)) {
      res.draw = { date, main, bonus: Number(D.MBall), multiplier: D.Megaplier > 0 ? D.Megaplier + "x" : null };
    }
    // Winners: read whatever winner fields the service returns, if any.
    const wk = Object.keys(o).filter((k) => /winner/i.test(k));
    if (wk.length && debug) notes.push("winner fields: " + wk.join(", "));
    if (debug) res.debug = { keys: Object.keys(o).slice(0, 20), drawingKeys: Object.keys(D).slice(0, 20), jackpotKeys: Object.keys(J).slice(0, 20), notes };
  } catch (e) {
    res.error = e.name === "AbortError" ? "Mega Millions took too long to answer." : String(e.message || e).slice(0, 160);
  }
  if (!res.jackpot) {
    try {
      const url = "https://www.texaslottery.com/export/sites/lottery/Games/Mega_Millions/index.html";
      const r = await get(url);
      const text = toText(r.body);
      const f = flat(text);
      const jp = f.match(/Annuitized Jackpot for (\d{2})\/(\d{2})\/(\d{4}):?\s*\$\s*([\d.,]+)\s*(Million|Billion)/i);
      const cv = f.match(/Est\.? Cash Value:?\s*\$\s*([\d.,]+)\s*(Million|Billion)/i);
      if (jp) { res.jackpot = money(jp[4], jp[5]); res.source = url; res.error = null; }
      if (cv) res.cash = money(cv[1], cv[2]);
      if (!res.draw) {
        const wn = f.match(/Winning Numbers for (\d{2})\/(\d{2})\/(\d{4}) are:?\s*(\d{1,2})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})\D{0,40}?(\d{1,2})/i);
        if (wn) res.draw = { date: `${wn[3]}-${wn[1]}-${wn[2]}`, main: wn.slice(4, 9).map(Number), bonus: Number(wn[9]), multiplier: null };
      }
      if (debug) res.debug = Object.assign(res.debug || {}, { texasHttp: r.status, texas: snip(text, /Annuitized Jackpot/i) });
    } catch (e) {
      if (debug) res.debug = Object.assign(res.debug || {}, { texasError: String(e.message || e).slice(0, 120) });
    }
  }
  res.status = res.jackpot ? "live" : res.draw ? "partial" : "error";
  if (!res.jackpot && !res.error) res.error = "Couldn't find the jackpot on the official pages.";
  res.watchUrl = "https://www.megamillions.com/Winning-Numbers/Watch-Latest-Draw.aspx";
  return res;
}


// News headlines about where a winning ticket was sold. Unconfirmed: shown with their source links.
function decode(x) {
  return String(x || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<[^>]+>/g, "").trim();
}
async function readNews(query, sinceIso) {
  const url = "https://news.google.com/rss/search?hl=en-US&gl=US&ceid=US:en&q=" + encodeURIComponent(query);
  const r = await get(url, { headers: { accept: "application/rss+xml,application/xml;q=0.9,*/*;q=0.5" } });
  if (!r.ok) return [];
  const since = sinceIso ? Date.parse(sinceIso + "T00:00:00Z") - 864e5 : 0;
  const items = [];
  for (const m of r.body.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const it = m[1];
    const title = decode((it.match(/<title>([\s\S]*?)<\/title>/) || [])[1]).slice(0, 200);
    const link = decode((it.match(/<link>([\s\S]*?)<\/link>/) || [])[1]);
    const when = Date.parse(decode((it.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1]));
    const source = decode((it.match(/<source[^>]*>([\s\S]*?)<\/source>/) || [])[1]).slice(0, 80);
    if (!title || !/^https:\/\/[^\s"'<>]+$/.test(link)) continue;
    if (since && isFinite(when) && when < since) continue;
    items.push({ title, link, source, date: isFinite(when) ? new Date(when).toISOString().slice(0, 10) : null });
    if (items.length >= 3) break;
  }
  return items;
}
const NEWS_NAME = { nj6: "NJ Pick-6", jc5: "Jersey Cash 5", pb: "Powerball", mm: "Mega Millions", pbdp: "Powerball Double Play", la: "Lotto America", m4l: "Millionaire for Life" };
const LOCAL = ["NJ", "DE"];
async function addNews(games) {
  const jobs = [];
  for (const [id, g] of Object.entries(games)) {
    const w = g.winners;
    if (!w || !NEWS_NAME[id] || !g.draw) continue;
    const local = (w.tiers || []).some((t) => t.where.some((st) => LOCAL.includes(st.slice(0, 2))));
    if (!w.jackpotWon && !local) continue;
    const d = new Date(g.draw.date + "T12:00:00Z");
    const words = d.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
    const what = w.jackpotWon ? `${NEWS_NAME[id]} jackpot winning ticket sold ${words}` : `${NEWS_NAME[id]} winning ticket sold New Jersey OR Delaware ${words}`;
    jobs.push(readNews(what, g.draw.date).then((items) => { if (items.length) w.news = items; }).catch(() => {}));
    if (jobs.length >= 3) break;
  }
  await Promise.all(jobs);
}

async function readAll(debug) {
  const tasks = [...PB.map((s) => readPowerballFamily(s, debug).then((r) => [s.id, r])), readMegaMillions(debug).then((r) => ["mm", r]), readNJ("Pick 6", 6, 46, "https://www.njlottery.com/content/portal/en/drawgames/pick6lotto.html", debug).then((r) => ["nj6", r]),
    readNJ("Cash 5", 5, 45, "https://www.njlottery.com/content/portal/en/drawgames/jerseycash.html", debug).then((r) => ["jc5", r]),
    readTreasureHunt(debug).then((r) => ["th", r])];
  const games = Object.fromEntries(await Promise.all(tasks));
  for (const [id, why] of Object.entries(MANUAL)) games[id] = { status: "manual", error: why };
  try { await addNews(games); } catch (e) {}
  return games;
}

// Keep the last good value for a game when a new read fails, marked as stale.
function mergeOld(fresh, old) {
  if (!old) return fresh;
  for (const [id, g] of Object.entries(fresh)) {
    const o = old[id];
    if (!o || g.status === "manual") continue;
    for (const k of ["jackpot", "cash", "draw", "winners", "video"]) {
      if (g[k] == null && o[k] != null) { g[k] = o[k]; g.stale = true; if (!g.staleSince) g.staleSince = o.readAt || null; }
    }
    if (g.status === "error" && g.jackpot) g.status = "stale";
    if (!g.stale) g.readAt = Date.now(); else g.readAt = o.readAt || null;
  }
  return fresh;
}

export default async (req) => {
  const url = new URL(req.url);
  const debug = url.searchParams.get("debug") === "1";
  let store = null;
  try { store = getStore("oracle-live"); } catch (e) { store = null; }
  let cached = null;
  if (store) { try { cached = await store.get(debug ? "v2-debug" : "v2", { type: "json" }); } catch (e) { cached = null; } }
  const now = Date.now();
  const fresh = cached && now - cached.at < (cached.ttl || TTL);
  const locked = cached && cached.lockedAt && now - cached.lockedAt < LOCK;
  if (cached && (fresh || locked)) return json({ ...cached, cached: true }, 200, 300);

  if (store && cached) { try { await store.setJSON(debug ? "v2-debug" : "v2", { ...cached, lockedAt: now }); } catch (e) {} }
  let games;
  try {
    games = await readAll(debug);
  } catch (e) {
    if (cached) return json({ ...cached, cached: true, error: "Reading the official pages failed this time." }, 200, 60);
    return json({ at: now, games: {}, error: "Reading the official pages failed." }, 502);
  }
  for (const g of Object.values(games)) if (g.status !== "manual" && !g.readAt) g.readAt = now;
  games = mergeOld(games, cached && cached.games);
  const bad = Object.values(games).some((g) => g.status === "error");
  const body = { at: now, games, ttl: bad ? 15 * 60 * 1000 : TTL };
  if (store) { try { await store.setJSON(debug ? "v2-debug" : "v2", body); } catch (e) {} }
  return json(body, 200, 300);
};

export const config = { path: "/api/live", method: ["GET"] };
