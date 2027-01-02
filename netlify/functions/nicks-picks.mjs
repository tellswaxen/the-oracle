// Oracle Picks: shared, read-only list for every visitor. Only the owner can add or remove.
// The owner key lives in the site's environment variable NICK_OWNER_KEY (scope: Functions).
import { getStore } from "@netlify/blobs";

const GAMES = {
  mm: { n: 5, min: 1, max: 70, bonus: [1, 24] }, pb: { n: 5, min: 1, max: 69, bonus: [1, 26] }, pbdp: { n: 5, min: 1, max: 69, bonus: [1, 26] },
  m4l: { n: 5, min: 1, max: 58, bonus: [1, 5] }, xo: { n: 8, teams: true }, nj6: { n: 6, min: 1, max: 46 },
  la: { n: 5, min: 1, max: 52, bonus: [1, 10] }, de5: { n: 5, min: 0, max: 9, digits: true },
  jc5: { n: 5, min: 1, max: 45 }, th: { n: 5, min: 1, max: 30 }, mw: { n: 6, min: 1, max: 35 },
  d3: { n: 3, min: 0, max: 9, digits: true }, d4: { n: 4, min: 0, max: 9, digits: true }, n3: { n: 3, min: 0, max: 9, digits: true }, n4: { n: 4, min: 0, max: 9, digits: true },
  p2: { n: 2, min: 0, max: 9, digits: true }, p3: { n: 3, min: 0, max: 9, digits: true }, p4: { n: 4, min: 0, max: 9, digits: true }, p5: { n: 5, min: 0, max: 9, digits: true },
};
const TEAMS = new Set(["ARI","ATL","BAL","BUF","CAR","CHI","CIN","CLE","DAL","DEN","DET","GB","HOU","IND","JAX","KC","LAC","LAR","LV","MIA","MIN","NE","NO","NYG","NYJ","PHI","PIT","SEA","SF","TB","TEN","WAS"]);
const MAX = 300;
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

function clean(p) {
  if (!p || typeof p !== "object") return null;
  const g = GAMES[p.game];
  if (!g || !Array.isArray(p.main) || p.main.length !== g.n) return null;
  const main = g.teams ? p.main.map(String) : p.main.map(Number);
  if (g.teams ? !main.every((t) => TEAMS.has(t)) || new Set(main).size !== main.length : !main.every((v) => Number.isInteger(v) && v >= g.min && v <= g.max)) return null;
  if (!g.teams && !g.digits && new Set(main).size !== main.length) return null;
  let bonus = null;
  if (g.bonus) { bonus = Number(p.bonus); if (!Number.isInteger(bonus) || bonus < g.bonus[0] || bonus > g.bonus[1]) return null; }
  const draw = /^\d{4}-\d{2}-\d{2}$/.test(String(p.draw || "")) ? String(p.draw) : null;
  const session = ["Day", "Night", "Midday", "Evening"].includes(p.session) ? p.session : null;
  const id = String(p.id || "").replace(/[^a-z0-9]/gi, "").slice(0, 40);
  if (!id) return null;
  const dp = p.game === "pb" ? p.dp !== false : undefined;
  const now = Date.now();
  // posted is this server's clock when the pick arrived, never the phone's, so it can show the pick came before the draw.
  return { id, game: p.game, dp, main, bonus, draw, session, name: String(p.name || "").slice(0, 40), shared: now, posted: now, stamp: "server" };
}

export default async (req) => {
  const store = getStore({ name: "nicks-picks", consistency: "strong" });
  const list = (await store.get("list", { type: "json" })) || [];
  if (req.method === "GET") return json({ picks: list });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const ownerKey = Netlify.env.get("NICK_OWNER_KEY");
  if (!ownerKey) return json({ error: "Owner key is not set up on the site yet." }, 503);
  if (req.headers.get("x-owner-key") !== ownerKey) return json({ error: "Wrong owner key." }, 401);

  let body;
  try { body = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  let next = list;
  if (body.action === "check") return json({ ok: true });
  if (body.action === "add") {
    const p = clean(body.pick);
    if (!p) return json({ error: "That pick doesn't fit the game's numbers." }, 400);
    // A shared pick can't be changed once posted: the same pick again keeps its first stamp,
    // and a changed pick is posted as a new pick with its own stamp.
    const same = (a, b) => a.game === b.game && JSON.stringify(a.main) === JSON.stringify(b.main) && a.bonus === b.bonus && a.draw === b.draw && (a.session || null) === (b.session || null) && a.dp === b.dp;
    const old = list.find((x) => x.id === p.id);
    if (old && same(old, p)) return json({ picks: list });
    if (old) { let k = 2; while (list.some((x) => x.id === `${p.id}v${k}`)) k++; p.id = `${p.id}v${k}`.slice(0, 44); }
    next = [p, ...list].slice(0, MAX);
  } else if (body.action === "remove") {
    const id = String(body.id || "");
    next = list.filter((x) => x.id !== id);
  } else return json({ error: "bad action" }, 400);
  await store.setJSON("list", next);
  return json({ picks: next });
};

export const config = { path: "/api/nicks-picks", method: ["GET", "POST"] };
