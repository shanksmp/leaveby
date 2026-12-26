/**
 * The one value a request may carry, or null when it carries anything else. Every different address gets past the shared
 * copy of an answer, so made-up extras are turned away before they cost anything. No name: nothing at all may be asked.
 */
export function only(url: string, name?: string): string | null {
  const { search, searchParams } = new URL(url);
  if (!name) return search === "" ? "" : null;
  const value = searchParams.get(name) ?? "";
  return search === `?${name}=${value}` ? value : null; // written the one way the app writes it
}
