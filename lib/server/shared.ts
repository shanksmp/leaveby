const REST = 5e3; // after a failure with nothing saved, leave CTA alone for this long
const PATIENCE = 1500; // how long to hold somebody up for a fresh answer when a recent one is at hand

/** One answer is shared by everybody until it is `ttl` old, so riders never multiply the calls to CTA. */
export function shared<T extends { at: number }>(ttl: number, keep: number, load: (key: string) => Promise<T>) {
  const last = new Map<string, T>(), tried = new Map<string, number>(), failed = new Map<string, number>(), pending = new Map<string, Promise<T>>();
  return async (key: string): Promise<T & { stale: boolean }> => {
    const have = last.get(key), now = Date.now(), usable = have && now - have.at < keep;
    if (have && now - have.at < ttl) return { ...have, stale: false };
    if (usable && now - (tried.get(key) ?? 0) < ttl && !pending.has(key)) return { ...have, stale: now - have.at > ttl * 2 };
    if (!pending.has(key)) {
      if (now - (failed.get(key) ?? 0) < REST) throw new Error("CTA failed a moment ago");
      tried.set(key, now);
      const job = load(key).then((v) => { last.set(key, v); failed.delete(key); return v; }, (e) => {
        failed.set(key, Date.now()); console.error("[cta]", e instanceof Error ? e.message : e); throw e;
      }).finally(() => pending.delete(key));
      job.catch(() => {}); // whoever is still waiting hears about it below
      pending.set(key, job);
    }
    const job = pending.get(key)!;
    if (!usable) return { ...(await job), stale: false };
    // A slow feed must not make people wait for something we can already show; the fresh answer is there for the next request.
    const old = { ...have, stale: now - have.at > ttl * 2 };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((done) => { timer = setTimeout(done, PATIENCE, null); });
    try {
      const fresh = await Promise.race([job, late]);
      return fresh ? { ...fresh, stale: false } : old;
    } catch { return old; } finally { clearTimeout(timer); }
  };
}
