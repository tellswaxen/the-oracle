// What a ticket won, by game. Shared by the page (window.LP_PRIZES) and the site's alert function (module.exports).
// Fixed prize charts are in the same order as the official prize tables on powerball.com and megamillions.com.
// NJ Pick-6 and Jersey Cash 5 pay pari-mutuel amounts, so they use the amounts the NJ Lottery posts for that draw.
(function (root) {
  const M = 1e6;
  // [main matched, bonus matched] -> base prize. 'J' is the jackpot.
  const CHART = {
    pb: { name: "Powerball", tiers: [[5, 1, "J"], [5, 0, 1e6], [4, 1, 5e4], [4, 0, 100], [3, 1, 100], [3, 0, 7], [2, 1, 7], [1, 1, 4], [0, 1, 4]], mult: "pp" },
    pbdp: { name: "Double Play", tiers: [[5, 1, 10e6], [5, 0, 5e5], [4, 1, 5e4], [4, 0, 500], [3, 1, 500], [3, 0, 20], [2, 1, 20], [1, 1, 10], [0, 1, 7]] },
    la: { name: "Lotto America", tiers: [[5, 1, "J"], [5, 0, 2e4], [4, 1, 1000], [4, 0, 100], [3, 1, 20], [3, 0, 5], [2, 1, 5], [1, 1, 2], [0, 1, 2]], mult: "asb" },
    mm: { name: "Mega Millions", tiers: [[5, 1, "J"], [5, 0, 1e6], [4, 1, 1e4], [4, 0, 500], [3, 1, 200], [3, 0, 10], [2, 1, 10], [1, 1, 7], [0, 1, 5]], mult: "built" },
    m4l: { name: "Millionaire for Life", tiers: [[5, 1, "$1 million a year for life"], [5, 0, "$100,000 a year for life"], [4, 1, 7500], [4, 0, 500], [3, 1, 250], [3, 0, 50], [2, 1, 25], [2, 0, 8], [1, 1, 8]] },
  };
  const BONUS = { pb: "Powerball", pbdp: "Powerball", la: "Star Ball", mm: "Mega Ball", m4l: "Millionaire Ball" };
  const money = (v) => "$" + (v >= M ? (v / M).toLocaleString("en-US", { maximumFractionDigits: 2 }) + " million" : Math.abs(v - Math.round(v)) > 0.004 ? v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : Math.round(v).toLocaleString("en-US"));
  const multOf = (s) => { const m = String(s || "").match(/(\d+)\s*x/i); return m ? Number(m[1]) : null; };

  // Daily Pick-style games. Prizes per 50-cent play unless unit says $1, from each lottery's own prize tables
  // (delottery.com Number of Winners pages, njlottery.com Pick-3 and Pick-4 pages, PA Lottery game guide). Box keys are the number of ways.
  const P3 = { unit: 0.5, s: 250, box: { 3: 80, 6: 40 }, pair: 25 };
  const PICK = {
    d3: P3, n3: P3, p3: P3,
    d4: { unit: 0.5, s: 2500, box: { 4: 625, 6: 417, 12: 208, 24: 104 } },
    n4: { unit: 0.5, s: 2500, box: { 4: 600, 6: 400, 12: 200, 24: 100 }, pair: 25 },
    p4: { unit: 0.5, s: 2500, box: { 4: 600, 6: 400, 12: 200, 24: 100 } },
    p2: { unit: 1, s: 50, box: { 2: 25 }, digit: 5 },
    p5: { unit: 1, s: 50000, box: { 5: 10000, 10: 5000, 20: 2500, 30: 1700, 60: 850, 120: 425 }, pair: 50 },
    de5: { unit: 1, s: 50000 },
  };
  const NAMES = { STR: "Straight", BOX: "Box", SB: "Straight/Box", CMB: "Combo", FP: "Front pair", BP: "Back pair", FD: "Front digit", BD: "Back digit" };
  const fact = (k) => (k <= 1 ? 1 : k * fact(k - 1));
  function waysOf(d) { const c = {}; d.forEach((v) => (c[v] = (c[v] || 0) + 1)); return fact(d.length) / Object.values(c).reduce((a, v) => a * fact(v), 1); }
  function pickPrize(game, ticket, draw) {
    const T = PICK[game];
    const t = ticket.main.map(Number), d = draw.main.map(Number);
    if (t.length !== d.length) return null;
    const bet = NAMES[ticket.bet] ? ticket.bet : "STR";
    const amt = Number(ticket.amt) > 0 ? Number(ticket.amt) : 1;
    const exact = t.every((v, i) => v === d[i]);
    const same = t.slice().sort().join() === d.slice().sort().join();
    const ways = waysOf(t);
    const k = amt / T.unit;
    const note = ticket.mult ? "Fireball or Wild Ball add-on prizes aren't counted here." : "";
    const out = (v, tier) => (v > 0 ? { won: true, amount: Math.round(v * 100) / 100, text: money(v), tier, note } : { won: false, amount: 0, text: "No prize", tier: tier || NAMES[bet], note });
    const unknown = (tier) => ({ won: null, amount: null, text: "Check the official results", tier, note: "This bet's prize isn't in the tables loaded here." });
    const boxV = T.box && T.box[ways];
    if (bet === "STR") return out(exact ? T.s * k : 0, "Straight" + (exact ? ", exact order" : ""));
    if (bet === "BOX") { if (!same) return out(0, "Box"); if (ways === 1) return out(T.s * k, "Box (all digits the same), exact"); return boxV ? out(boxV * k, `Box ${ways}-way, any order`) : unknown(`Box ${ways}-way`); }
    if (bet === "SB") { const k2 = amt / 2 / T.unit; if (!same) return out(0, "Straight/Box"); if (!boxV) return exact ? out(T.s * k2, "Straight/Box, exact order") : unknown(`Straight/Box ${ways}-way`); return out((exact ? T.s * k2 : 0) + boxV * k2, exact ? `Straight/Box ${ways}-way, exact order` : `Straight/Box ${ways}-way, any order`); }
    if (bet === "CMB") { const per = amt / ways; return out(same ? T.s * (per / T.unit) : 0, `Combo ${ways}-way`); }
    if (bet === "FP" || bet === "BP") { if (!T.pair) return unknown(NAMES[bet]); const a = bet === "FP" ? [0, 1] : [t.length - 2, t.length - 1]; return out(a.every((i) => t[i] === d[i]) ? T.pair * k : 0, NAMES[bet]); }
    if (bet === "FD" || bet === "BD") { if (!T.digit) return unknown(NAMES[bet]); const i = bet === "FD" ? 0 : t.length - 1; return out(t[i] === d[i] ? T.digit * k : 0, NAMES[bet]); }
    return null;
  }
  // ticket: {main:[...], bonus, mult (true if the add-on was bought)}; draw: {main, bonus, mult:"3x", prizes, bullseye}
  // Returns {won, amount (number or null), text, tier, jackpot, note}
  function prizeFor(game, ticket, draw) {
    if (!ticket || !draw || !Array.isArray(ticket.main) || !Array.isArray(draw.main)) return null;
    const set = new Set(draw.main.map(Number));
    const hits = ticket.main.map(Number).filter((v) => set.has(v)).length;
    if (PICK[game]) return pickPrize(game, ticket, draw);
    const c = CHART[game];
    if (c) {
      const b = ticket.bonus != null && draw.bonus != null && Number(ticket.bonus) === Number(draw.bonus) ? 1 : 0;
      const tier = c.tiers.find((t) => t[0] === hits && t[1] === b);
      const label = `${hits} of 5${b ? " + " + BONUS[game] : ""}`;
      if (!tier) return { won: false, amount: 0, text: "No prize", tier: label };
      let v = tier[2];
      if (v === "J") return { won: true, amount: null, text: "Jackpot", tier: label, jackpot: true };
      if (typeof v === "string") return { won: true, amount: null, text: v, tier: label, top: true };
      let note = "";
      const dm = multOf(draw.mult || draw.multiplier);
      if (c.mult === "pp" && ticket.mult) {
        if (hits === 5) v = 2e6; else if (dm) v *= dm; else note = "Power Play amount depends on the drawn multiplier.";
      } else if (c.mult === "asb" && ticket.mult) {
        if (dm) v *= dm; else note = "All Star Bonus amount depends on the drawn multiplier.";
      } else if (c.mult === "built") {
        if (dm) v *= dm; else { v *= 2; note = "At least this much. The multiplier on this play wasn't read, so this uses the lowest, 2x. You can set it under My scanned tickets."; }
      }
      return { won: true, amount: v, text: money(v), tier: label, note };
    }
    if (game === "nj6" || game === "jc5") {
      const n = game === "nj6" ? 6 : 5;
      const label = `${hits} of ${n}`;
      if (hits === n) return { won: true, amount: null, text: "Jackpot", tier: label, jackpot: true };
      const p = draw.prizes;
      const minWin = game === "nj6" ? 3 : 2;
      if (hits < minWin) return { won: false, amount: 0, text: "No prize", tier: label };
      if (!p) return { won: null, amount: null, text: "Prize not loaded", tier: label, note: "The NJ Lottery's prize amounts for this draw weren't loaded. Check njlottery.com." };
      const be = game === "jc5" && draw.bullseye != null && ticket.main.map(Number).includes(Number(draw.bullseye)) ? " B-E" : "";
      const key = `${hits}/${n}${be}`;
      let v = p[key] != null ? p[key] : p[`${hits}/${n}`];
      if (v == null) return { won: false, amount: 0, text: "No prize", tier: label };
      v = Number(v);
      if (game === "jc5" && ticket.mult && multOf(draw.mult || draw.multiplier)) v *= multOf(draw.mult || draw.multiplier);
      return { won: v > 0, amount: v, text: v > 0 ? money(v) : "No prize", tier: label + (be ? " with Bullseye" : "") };
    }
    if (game === "mw") {
      // Delaware Multi-Win Lotto line prizes, from delottery.com Prizes and Odds. The combination prize is worked out per ticket by comboFor.
      const label = `${hits} of 6 on this line`;
      if (hits === 6) return { won: true, amount: null, text: "Top prize ($50,000 or more)", tier: label, jackpot: true };
      const v = { 5: 500, 4: 20, 3: 2 }[hits] || 0;
      return { won: v > 0, amount: v, text: v > 0 ? money(v) : "No line prize", tier: label };
    }
    return { won: null, amount: null, text: "Check the official results", tier: `${hits} matched`, note: "This game's prizes aren't loaded here." };
  }
  // Multi-Win Lotto combination prize: total numbers matched across a ticket's 3 lines. 0 matched on all lines pays $2.
  function comboFor(game, total) {
    if (game !== "mw") return 0;
    if (total === 0) return 2;
    if (total >= 10) return 1000;
    return { 9: 100, 8: 20, 7: 5, 6: 3 }[total] || 0;
  }
  // Price of one play, with add-ons, in dollars. Multi-Win Lotto is $2 for 3 lines.

  function playCost(game, ticket) {
    const base = { pb: 2, pbdp: 0, mm: 5, la: 1, m4l: 5, nj6: 2, jc5: 2, th: 1, xo: 5, de5: 1, mw: 2 / 3, d3: 1, d4: 1, n3: 1, n4: 1, p2: 1, p3: 1, p4: 1, p5: 1 }[game] || 0;
    if (PICK[game] && ticket && Number(ticket.amt) > 0) return Number(ticket.amt) * (ticket.mult ? 2 : 1);
    let v = base;
    if (ticket && ticket.mult && (game === "pb" || game === "la" || game === "jc5")) v += 1;
    if (ticket && game === "pb" && ticket.dp) v += 1;
    return v;
  }
  const api = { prizeFor, playCost, money, comboFor, PICK_GAMES: Object.keys(PICK) };
  root.LP_PRIZES = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
