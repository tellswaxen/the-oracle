// Runs every minute during the evening and afternoon drawing hours. Reads only the games whose drawing
// happened in the last 2.5 hours and whose results haven't been stored yet, then stops for that game.
import { getStore } from "@netlify/blobs";
import { READERS, loadAll, refresh, pendingFor } from "../lib/live-core.mjs";

export default async () => {
  const store = getStore("oracle-live-v3");
  const games = await loadAll(store);
  const now = Date.now();
  const due = Object.keys(READERS).filter((id) => pendingFor(id, games[id], now) && now - ((games[id] && games[id].checkedAt) || 0) > 50 * 1000);
  if (due.length) await refresh(store, due);
};
// UTC hours that cover 1:35 PM to 4:30 PM, 7:57 PM to 10:30 PM (Play 5 Night) and 10:57 PM to 1:45 AM Eastern, in standard and daylight time.
export const config = { schedule: "* 0-6,17-21 * * *" };
