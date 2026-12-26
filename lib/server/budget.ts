/** A steady allowance: `burst` at once, then `perMinute`. A flood of requests runs it dry for a minute, not for the whole day. */
export function allowance(burst: number, perMinute: number) {
  let left = burst, at = 0;
  return (now: number) => {
    if (at) left = Math.min(burst, left + (Math.max(0, now - at) / 60e3) * perMinute);
    at = now;
    if (left < 1) return false;
    left--; return true;
  };
}
