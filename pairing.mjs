// A short code to type on the phone instead of the long pairing link.
// Six digits, good once, for five minutes, and gone after five wrong tries.
import crypto from "node:crypto";

export function createPairing({ now = Date.now, lifeMs = 5 * 60_000, tries = 5 } = {}) {
  let current = null;
  return {
    start() {
      const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
      current = { code, until: now() + lifeMs, left: tries };
      return { code, seconds: lifeMs / 1000 };
    },
    redeem(given) {
      if (!current || now() > current.until) return false;
      const ok = String(given).replace(/\D/g, "") === current.code;
      if (ok || --current.left <= 0) current = null;
      return ok;
    },
  };
}
