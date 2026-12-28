// Runs every 15 minutes: refreshes every game's jackpot, latest draw and winners from the official sources.
import { getStore } from "@netlify/blobs";
import { READERS, refresh } from "../lib/live-core.mjs";

export default async () => {
  await refresh(getStore("oracle-live-v3"), Object.keys(READERS));
};
export const config = { schedule: "*/15 * * * *" };
