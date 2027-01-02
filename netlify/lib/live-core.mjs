// Readers for official public lottery pages, shared by the /api/live function and the scheduled refreshers.
// Results are stored in Netlify Blobs; visitors read the stored copy, never the lottery sites directly.

const TIMEOUT = 6000;
const UA = "TheOracle/1.0 (personal lottery tracker; checks public results about once a minute only right after a drawing)";
const MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

// Games with no source wired up yet. The site falls back to hand entry for these.
const MANUAL = {};

export const json = (body, status = 200, maxAge = 0) =>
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
      if (res.draw) {
        // Prize per winning ticket for each match level, in dollars, as the NJ Lottery posted for this draw.
        const prizes = {};
        for (const t of closed.prizeTiers || []) {
          if (!/regular/i.test(t.drawType || "")) continue;
          const nm = String(t.name || "").trim().replace(/\s+/g, " ").replace(/ ?(ANNU|CASH)$/i, "");
          if (/^\d\/\d( B-E)?$/.test(nm) && Number(t.shareAmount) >= 0) prizes[nm] = Math.max(prizes[nm] || 0, Number(t.shareAmount) / 100);
        }
        res.draw.prizes = prizes;
        const be = (reg.primary || []).map(String).find((x) => /^B-\d+$/.test(x));
        if (be) res.draw.bullseye = Number(be.slice(2));
      }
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


// PA Lottery winning-numbers page: each game's card shows its name (as a picture), "Estimated Jackpot - date",
// the amount, then a "Buy <game>" link. So a game's jackpot is the last one printed before its Buy link.
// Treasure Hunt and Powerball Xs & Os are both read from it.
async function readPA(nameRe, debug, maxOk) {
  const url = "https://www.palottery.pa.gov/winning-numbers";
  const res = { status: "error", source: url };
  try {
    const r = await get(url);
    res.http = r.status;
    if (!r.ok) throw new Error(`The page answered ${r.status}`);
    const text = toText(r.body);
    const f = flat(text);
    const b = f.search(new RegExp("Buy\\s+" + nameRe, "i"));
    const seg = b > 0 ? f.slice(Math.max(0, b - 260), b) : "";
    const all = [...seg.matchAll(/Estimated Jackpot\s*-?\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*\$\s*([\d,]+(?:\.\d+)?)\s*(Million|Thousand)?/gi)];
    const m = all[all.length - 1];
    if (m) {
      const v = Number(m[4].replace(/,/g, "")) * (m[5] ? (/^m/i.test(m[5]) ? 1e6 : 1e3) : 1);
      if (v > 0 && v <= maxOk) res.jackpot = v >= 1e6 ? `$${+(v / 1e6).toFixed(2)} Million` : `$${Math.round(v).toLocaleString("en-US")}`;
      else res.error = "The amount read from the PA Lottery page looked wrong, so it was left out.";
    }
    res.status = res.jackpot ? "live" : "error";
    if (!res.jackpot && !res.error) res.error = "Couldn't find the jackpot on the PA Lottery page.";
    if (debug) res.debug = { jackpot: seg || snip(text, /Estimated Jackpot/i), length: text.length };
  } catch (e) {
    res.error = e.name === "AbortError" ? "The PA Lottery took too long to answer." : String(e.message || e).slice(0, 160);
  }
  return res;
}
const readTreasureHunt = (debug) => readPA("Treasure\\s+Hunt", debug, 2e6);
const readXsOs = (debug) => readPA("(?:Powerball\\s+)?Xs\\s*(?:&|and)\\s*Os", debug, 1e8);


// Delaware Play 3, Play 4 and Play 5: the DE Lottery's monthly results pages list each drawing, newest first, two a day.
// The page doesn't label Day and Night, so the first row of a date is taken as Night and the second as Day;
// a date with one row is the Day drawing (drawn first, at 1:58 PM).
async function readDEDigits(slug, nameRe, n, top, source, debug) {
  const res = { status: "error", source };
  const now = new Date();
  const ym = (d) => [d.toLocaleString("en-US", { timeZone: "America/New_York", year: "numeric" }), d.toLocaleString("en-US", { timeZone: "America/New_York", month: "2-digit" })];
  const months = [ym(now)];
  const prev = new Date(now.getTime() - 20 * 864e5); if (ym(prev).join() !== months[0].join()) months.push(ym(prev));
  try {
    const rows = [];
    for (const [y, m] of months) {
      const url = `https://www.delottery.com/Winning-Numbers/Search-Winners/${y}/${m}/${slug}`;
      const r = await get(url);
      res.http = r.status;
      if (!r.ok) { if (!rows.length) throw new Error(`The page answered ${r.status}`); continue; }
      for (const tr of r.body.matchAll(/<tr[\s\S]*?<\/tr>/gi)) {
        const cells = [...tr[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1]);
        if (cells.length < 3 || !nameRe.test(toText(cells[0]))) continue;
        const dm = toText(cells[1]).match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
        const digits = (cells[2].replace(/<[^>]+>/g, " ").match(/\b\d\b/g) || []).map(Number);
        if (!dm || digits.length !== n) continue;
        const yr = dm[3].length === 2 ? "20" + dm[3] : dm[3];
        rows.push({ date: `${yr}-${dm[1].padStart(2, "0")}-${dm[2].padStart(2, "0")}`, main: digits });
      }
      if (rows.length >= 6) break;
    }
    if (!rows.length) throw new Error("No rows for this game on the DE Lottery page.");
    const byDate = new Map();
    for (const r of rows) { if (!byDate.has(r.date)) byDate.set(r.date, []); byDate.get(r.date).push(r); }
    const draws = [];
    for (const [date, list] of [...byDate.entries()].sort((a, b) => b[0].localeCompare(a[0]))) {
      if (list.length >= 2) { draws.push({ date, session: "Night", main: list[0].main, bonus: null, multiplier: null }); draws.push({ date, session: "Day", main: list[1].main, bonus: null, multiplier: null }); }
      else draws.push({ date, session: "Day", main: list[0].main, bonus: null, multiplier: null });
    }
    res.draws = draws.slice(0, 20);
    res.draw = res.draws[0];
    res.jackpot = top;
    res.status = "live";
    if (debug) res.debug = { rows: rows.slice(0, 6) };
  } catch (e) {
    res.error = e.name === "AbortError" ? "The DE Lottery took too long to answer." : String(e.message || e).slice(0, 160);
  }
  return res;
}
const readPlay5 = (debug) => readDEDigits("Play5", /play\s*5/i, 5, "Straight pays $50,000 on $1", "https://www.delottery.com/Drawing-Games/Play-5", debug);

// NJ Pick-3 and Pick-4: the NJ Lottery's own draw data, the same data its results page loads. Each draw is named MIDDAY or EVENING.
async function readNJDigits(gameName, n, top, page, debug) {
  const res = { status: "error", source: page };
  try {
    const r = await get(`https://www.njlottery.com/api/v1/draw-games/draws/page?game-names=${encodeURIComponent(gameName)}&status=CLOSED&size=20`);
    res.http = r.status;
    if (!r.ok) throw new Error(`The NJ Lottery data answered ${r.status}`);
    const HR = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" });
    const draws = [];
    for (const d of JSON.parse(r.body).draws || []) {
      const reg = (d.results || []).find((x) => /regular/i.test(x.drawType || "")) || (d.results || [])[0];
      const digits = String(reg ? (reg.primary || []).join("") : "").replace(/\D/g, "").split("").map(Number);
      if (digits.length !== n || !d.drawTime) continue;
      const at = new Date(Number(d.drawTime));
      const nm = String(d.name || "").toUpperCase();
      const session = /MID/.test(nm) ? "Midday" : /EVE/.test(nm) ? "Evening" : Number(HR.format(at)) < 17 ? "Midday" : "Evening";
      const fb = (d.results || []).find((x) => /fireball/i.test(x.drawType || ""));
      const fbd = fb && (fb.primary || []).map(String).find((x) => /^FB-\d$/.test(x));
      draws.push({ date: ET_DAY.format(at), session, main: digits, bonus: null, multiplier: null, fireball: fbd ? Number(fbd.slice(3)) : null });
    }
    if (!draws.length) throw new Error("No draws in the NJ Lottery data.");
    const k = (x) => x.date + (x.session === "Evening" ? "2" : "1");
    draws.sort((a, b) => k(b).localeCompare(k(a)));
    res.draws = draws.slice(0, 20);
    res.draw = res.draws[0];
    res.jackpot = top;
    res.status = "live";
    if (debug) res.debug = { count: draws.length, first: r.body.slice(0, 400) };
  } catch (e) {
    res.error = e.name === "AbortError" ? "The NJ Lottery took too long to answer." : String(e.message || e).slice(0, 160);
  }
  return res;
}

// Delaware Multi-Win Lotto: same DE Lottery monthly results pages as Play 5, one drawing a night, 6 numbers from 1 to 35.
// The top prize rolls from $50,000 and is read from the game page when it's shown there.
async function readMultiWin(debug) {
  const res = { status: "error", source: "https://www.delottery.com/Drawing-Games/Multi-Win-Lotto" };
  const now = new Date();
  const ym = (d) => [d.toLocaleString("en-US", { timeZone: "America/New_York", year: "numeric" }), d.toLocaleString("en-US", { timeZone: "America/New_York", month: "2-digit" })];
  const months = [ym(now)];
  const prev = new Date(now.getTime() - 25 * 864e5); if (ym(prev).join() !== months[0].join()) months.push(ym(prev));
  try {
    const rows = [];
    for (const [y, m] of months) {
      const r = await get(`https://www.delottery.com/Winning-Numbers/Search-Winners/${y}/${m}/MultiWin`);
      res.http = r.status;
      if (!r.ok) { if (!rows.length) throw new Error(`The page answered ${r.status}`); continue; }
      for (const tr of r.body.matchAll(/<tr[\s\S]*?<\/tr>/gi)) {
        const cells = [...tr[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1]);
        if (cells.length < 3 || !/multi[\s-]*win/i.test(toText(cells[0]))) continue;
        const dm = toText(cells[1]).match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
        const nums = (cells[2].replace(/<[^>]+>/g, " ").match(/\b\d{1,2}\b/g) || []).map(Number);
        if (!dm || nums.length !== 6 || !nums.every((v) => v >= 1 && v <= 35)) continue;
        const yr = dm[3].length === 2 ? "20" + dm[3] : dm[3];
        const date = `${yr}-${dm[1].padStart(2, "0")}-${dm[2].padStart(2, "0")}`;
        if (!rows.some((x) => x.date === date)) rows.push({ date, main: nums.slice().sort((a, b) => a - b) });
      }
      if (rows.length >= 20) break;
    }
    if (!rows.length) throw new Error("No Multi-Win Lotto rows on the DE Lottery page.");
    rows.sort((a, b) => b.date.localeCompare(a.date));
    res.draws = rows.slice(0, 20).map((x) => ({ date: x.date, main: x.main, bonus: null, multiplier: null }));
    res.draw = res.draws[0];
    res.jackpot = "Top prize starts at $50,000";
    try {
      const g = await get("https://www.delottery.com/Drawing-Games/Multi-Win-Lotto");
      if (g.ok) { const t = toText(g.body); const jm = t.match(/(?:current\s+)?top\s+prize[^$]{0,60}\$\s?(\d{2,3}(?:,\d{3})+)/i); if (jm) res.jackpot = `$${jm[1]} top prize`; }
    } catch (e) {}
    res.status = "live";
    if (debug) res.debug = { rows: rows.slice(0, 4) };
  } catch (e) {
    res.error = e.name === "AbortError" ? "The DE Lottery took too long to answer." : String(e.message || e).slice(0, 160);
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



// ---------- Per-game readers and the draw-aware schedule ----------
const NJ6 = "https://www.njlottery.com/content/portal/en/drawgames/pick6lotto.html";
const JC5 = "https://www.njlottery.com/content/portal/en/drawgames/jerseycash.html";
export const READERS = {
  ...Object.fromEntries(PB.map((src) => [src.id, (debug) => readPowerballFamily(src, debug)])),
  mm: (debug) => readMegaMillions(debug),
  nj6: (debug) => readNJ("Pick 6", 6, 46, NJ6, debug),
  jc5: (debug) => readNJ("Cash 5", 5, 45, JC5, debug),
  th: (debug) => readTreasureHunt(debug),
  xo: (debug) => readXsOs(debug),
  de5: (debug) => readPlay5(debug),
  mw: (debug) => readMultiWin(debug),
  d3: (debug) => readDEDigits("Play3", /play\s*3/i, 3, "Straight pays $500 on $1", "https://www.delottery.com/Drawing-Games/Play-3", debug),
  d4: (debug) => readDEDigits("Play4", /play\s*4/i, 4, "Straight pays $5,000 on $1", "https://www.delottery.com/Drawing-Games/Play-4", debug),
  n3: (debug) => readNJDigits("Pick 3", 3, "Straight pays $500 on $1", "https://www.njlottery.com/en-us/drawgames/pick3.html", debug),
  n4: (debug) => readNJDigits("Pick 4", 4, "Straight pays $5,000 on $1", "https://www.njlottery.com/en-us/drawgames/pick4.html", debug),
};
// Draw days (0 = Sunday) and draw time in Eastern time, from the official game pages.
const ALL = [0, 1, 2, 3, 4, 5, 6];
export const SCHED = {
  pb: { days: [1, 3, 6], t: "22:59" }, pbdp: { days: [1, 3, 6], t: "22:59" }, la: { days: [1, 3, 6], t: "23:00" },
  mm: { days: [2, 5], t: "23:00" }, m4l: { days: ALL, t: "23:15" }, nj6: { days: [1, 4, 6], t: "22:57" },
  jc5: { days: ALL, t: "22:57" }, th: { days: ALL, t: "13:35", noDraw: true }, xo: { days: [0], t: "22:00", noDraw: true },
  de5: { days: ALL, t: "13:58", times: ["13:58", "19:57"], sessions: ["Day", "Night"] },
  mw: { days: ALL, t: "19:57" },
  d3: { days: ALL, t: "13:58", times: ["13:58", "19:57"], sessions: ["Day", "Night"] },
  d4: { days: ALL, t: "13:58", times: ["13:58", "19:57"], sessions: ["Day", "Night"] },
  n3: { days: ALL, t: "12:59", times: ["12:59", "22:57"], sessions: ["Midday", "Evening"] },
  n4: { days: ALL, t: "12:59", times: ["12:59", "22:57"], sessions: ["Midday", "Evening"] },
};
export const WINDOW = 150 * 60 * 1000; // check every minute for up to 2.5 hours after a drawing
const ET_PARTS = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" });
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
function etWall(ms) { const p = {}; for (const x of ET_PARTS.formatToParts(new Date(ms))) p[x.type] = x.value; return { wall: Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute), wd: WD[p.weekday] }; }
const isoUTC = (ms) => new Date(ms).toISOString().slice(0, 10);
// The latest drawing at or before now, in Eastern wall-clock time: its date and how long ago it was.
export function lastDraw(id, now = Date.now()) {
  const s = SCHED[id]; if (!s) return null;
  const { wall } = etWall(now);
  const times = s.times || [s.t];
  for (let k = 0; k < 8; k++) {
    const day = Math.floor(wall / 864e5) - k;
    const wd = new Date(day * 864e5).getUTCDay();
    if (!s.days.includes(wd)) continue;
    for (let i = times.length - 1; i >= 0; i--) {
      const [h, m] = times[i].split(":").map(Number);
      const at = day * 864e5 + (h * 60 + m) * 6e4;
      if (at <= wall) return { date: isoUTC(day * 864e5), ago: wall - at, session: s.sessions ? s.sessions[i] : null };
    }
  }
  return null;
}
// A game is waiting on results from its drawing until the stored draw date matches, for up to the window.
export function pendingFor(id, stored, now = Date.now()) {
  const d = lastDraw(id, now);
  if (!d || d.ago > WINDOW) return false;
  if (SCHED[id].noDraw) return !stored || (stored.readAt || 0) < now - d.ago; // jackpot only: one read after the drawing
  if (!(stored && stored.draw)) return true;
  if (stored.draw.date !== d.date) return stored.draw.date < d.date;
  const order = SCHED[id].sessions || [];
  return d.session ? order.indexOf(stored.draw.session) < order.indexOf(d.session) : false;
}
const key = (id) => `g:${id}`;
export async function loadAll(store) {
  const ids = Object.keys(READERS);
  const vals = await Promise.all(ids.map((id) => store.get(key(id), { type: "json" }).catch(() => null)));
  const games = {};
  ids.forEach((id, i) => { if (vals[i]) games[id] = vals[i]; });
  return games;
}
// Read the given games from their sources and store them, keeping the last good values when a read fails.
export async function refresh(store, ids) {
  const now = Date.now();
  const old = await loadAll(store);
  const fresh = {};
  await Promise.all(ids.map(async (id) => {
    try { fresh[id] = await READERS[id](true); } catch (e) { fresh[id] = { status: "error", error: String(e.message || e).slice(0, 160) }; }
  }));
  try { await addNews(fresh); } catch (e) {}
  for (const id of ids) {
    const g = fresh[id]; const o = old[id];
    if (o) {
      if (o.winners && g.winners && o.winners.date === g.winners.date && o.winners.news && !g.winners.news) g.winners.news = o.winners.news;
      for (const k of ["jackpot", "cash", "draw", "winners", "video"]) if (g[k] == null && o[k] != null) { g[k] = o[k]; g.stale = true; }
      if (g.status === "error" && g.jackpot) g.status = "stale";
    }
    // Games whose reader only gives the latest draw keep a short history, so older draws keep their multiplier.
    if (g.draw) {
      const kk = (x) => x.date + "|" + (x.session || "");
      const now2 = Array.isArray(g.draws) && g.draws.length ? g.draws : [g.draw];
      const seen = new Set(now2.map(kk));
      const h = (o && Array.isArray(o.hist) ? o.hist : []).filter((x) => x && x.date && !seen.has(kk(x)));
      g.hist = [...now2, ...h].sort((a, b) => kk(b).localeCompare(kk(a))).slice(0, 30);
      g.draws = g.hist;
    }
    if (o && g.draw && o.draw && g.draw.date !== o.draw.date && o.jackpot) g.drawJackpot = o.jackpot;
    else if (o && o.drawJackpot && g.draw && o.draw && g.draw.date === o.draw.date) g.drawJackpot = o.drawJackpot;
    g.readAt = g.stale && o ? o.readAt || now : now;
    g.checkedAt = now;
    await store.setJSON(key(id), g);
  }
  return fresh;
}
export const MANUAL_GAMES = MANUAL;
