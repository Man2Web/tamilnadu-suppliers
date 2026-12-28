/**
 * Loads a list a form cannot work without (companies, items, customers) and keeps trying while the internet is weak,
 * so the form fills itself in as soon as the internet is back. Returns the function that stops it.
 */
export function loadList<T>(url: string, use: (rows: T[]) => void): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const again = (n: number) => {
    if (!stopped && n < 30) timer = setTimeout(() => run(n + 1), Math.min(10_000, 1_500 * (n + 1)));
  };
  const run = async (n: number) => {
    try {
      const res = await fetch(url, { credentials: "include" });
      const rows = await res.json().catch(() => null);
      if (stopped) return;
      if (res.ok && Array.isArray(rows)) use(rows as T[]);
      // Refused (signed out, not allowed): asking again changes nothing
      else if (res.status >= 500) again(n);
    } catch {
      again(n);
    }
  };
  run(0);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
