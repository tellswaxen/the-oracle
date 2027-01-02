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
  const money = (v) => "$" + (v >= M ? (v / M).toLocaleString("en-US", { maximumFractionDigits: 2 }) + " million" : Math.round(v).toLocaleString("en-US"));
  const multOf = (s) => { const m = String(s || "").match(/(\d+)\s*x/i); return m ? Number(m[1]) : null; };

  // ticket: {main:[...], bonus, mult (true if the add-on was bought)}; draw: {main, bonus, mult:"3x", prizes, bullseye}
  // Returns {won, amount (number or null), text, tier, jackpot, note}
  function prizeFor(game, ticket, draw) {
    if (!ticket || !draw || !Array.isArray(ticket.main) || !Array.isArray(draw.main)) return null;
    const set = new Set(draw.main.map(Number));
    const hits = ticket.main.map(Number).filter((v) => set.has(v)).length;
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
    const base = { pb: 2, pbdp: 0, mm: 5, la: 1, m4l: 5, nj6: 2, jc5: 2, th: 1, xo: 5, de5: 1, mw: 2 / 3 }[game] || 0;
    let v = base;
    if (ticket && ticket.mult && (game === "pb" || game === "la" || game === "jc5")) v += 1;
    if (ticket && game === "pb" && ticket.dp) v += 1;
    return v;
  }
  const api = { prizeFor, playCost, money, comboFor };
  root.LP_PRIZES = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
