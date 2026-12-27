/**
 * The address reported when a visit is counted. Everything after "?" or "#" is dropped, so nothing typed or linked can slip through,
 * except a short `ref` that says where a link was posted: "/?ref=tiktok" is counted as the page "/from/tiktok".
 */
export function visitUrl(url: string): string {
  const at = new URL(url), ref = at.searchParams.get("ref")?.toLowerCase() ?? "";
  return at.origin + (/^[a-z][a-z-]{1,19}$/.test(ref) ? `/from/${ref}` : at.pathname);
}
