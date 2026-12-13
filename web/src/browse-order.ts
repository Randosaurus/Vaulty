// Pure part of letter-to-letter browsing (runs in Node tests too).

export interface Neighbours {
  /** Position in the list, from 0. */
  index: number;
  total: number;
  prev: string | null;
  next: string | null;
}

/** Where a letter sits in the list it was opened from; null when it is not in it (or the list has only it). */
export function neighboursIn(order: readonly string[], id: string): Neighbours | null {
  const index = order.indexOf(id);
  if (index < 0 || order.length < 2) return null;
  return {
    index,
    total: order.length,
    prev: index > 0 ? order[index - 1] : null,
    next: index < order.length - 1 ? order[index + 1] : null,
  };
}
