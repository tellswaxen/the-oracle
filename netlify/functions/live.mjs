// /api/live: jackpots, latest draws, winners and draw videos for every game, from the stored copy that the
// scheduled refreshers keep up to date (every minute right after a drawing, every 15 minutes otherwise).
// ?debug=1 adds short text snippets from each source page, for fixing a reader that misses.
import { getStore } from "@netlify/blobs";
import { READERS, MANUAL_GAMES, loadAll, refresh, pendingFor, json } from "../lib/live-core.mjs";

const STALE = 30 * 60 * 1000;
export default async (req) => {
  const debug = new URL(req.url).searchParams.get("debug") === "1";
  const store = getStore("oracle-live-v3");
  const now = Date.now();
  let games = await loadAll(store);
  // Fallback if the scheduled refreshers haven't run (for example right after the first deploy).
  const lost = Object.keys(READERS).filter((id) => !games[id] || now - (games[id].checkedAt || 0) > STALE);
  if (lost.length) {
    const lock = await store.get("lock", { type: "json" }).catch(() => null);
    if (!lock || now - lock.at > 60 * 1000) {
      await store.setJSON("lock", { at: now });
      try { await refresh(store, lost); games = await loadAll(store); } catch (e) {}
    }
  }
  const out = {};
  for (const [id, g] of Object.entries(games)) {
    const { debug: dbg, ...rest } = g;
    out[id] = debug ? g : rest;
    out[id].pending = pendingFor(id, g, now);
  }
  for (const [id, why] of Object.entries(MANUAL_GAMES)) out[id] = { status: "manual", error: why };
  return json({ at: now, games: out }, 200, 30);
};
export const config = { path: "/api/live", method: ["GET"] };
