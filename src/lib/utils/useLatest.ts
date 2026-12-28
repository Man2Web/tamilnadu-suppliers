import { useCallback, useRef } from "react";

/**
 * Answers do not always come back in the order they were asked: while typing in a search box, or after choosing one
 * customer and then another, a slow older answer must not replace the newer one.
 *   const ask = useLatest();
 *   const isLatest = ask();  fetch(...).then((rows) => isLatest() && setRows(rows));
 */
export function useLatest() {
  const count = useRef(0);
  return useCallback(() => {
    const mine = ++count.current;
    return () => mine === count.current;
  }, []);
}
