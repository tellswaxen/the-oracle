// Shared by the alert sign-up function and the alert checker.
import webpush from "web-push";

export async function vapid(store) {
  let k = await store.get("vapid", { type: "json" }).catch(() => null);
  if (!k || !k.publicKey) { k = webpush.generateVAPIDKeys(); await store.setJSON("vapid", k); }
  return k;
}
export async function deviceKey(endpoint) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(endpoint)));
  return "d:" + [...new Uint8Array(h)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}
