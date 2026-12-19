export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Ranks of each value, with ties sharing their average rank. */
function midranks(values) {
  const order = values.map((value, i) => ({ value, i })).sort((a, b) => a.value - b.value);
  const ranks = [];
  for (let start = 0; start < order.length; ) {
    let end = start;
    while (end < order.length && order[end].value === order[start].value) end++;
    for (let k = start; k < end; k++) ranks[order[k].i] = (start + end + 1) / 2;
    start = end;
  }
  return ranks;
}

/**
 * Exact two-sided rank-sum test: the chance of a split at least this lopsided
 * if `a` and `b` came from the same distribution. It assumes nothing about the
 * shape of the noise, which suits a handful of page-load timings.
 */
export function rankSumPValue(a, b) {
  const ranks = midranks([...a, ...b]);
  const n = ranks.length;
  const expected = (a.length * (n + 1)) / 2;
  const observed = Math.abs(ranks.slice(0, a.length).reduce((x, y) => x + y, 0) - expected);

  // counts[k] maps a rank sum to how many k-element subsets produce it.
  const counts = Array.from({ length: a.length + 1 }, () => new Map());
  counts[0].set(0, 1);
  for (const rank of ranks) {
    for (let k = a.length; k >= 1; k--) {
      for (const [sum, count] of counts[k - 1]) {
        counts[k].set(sum + rank, (counts[k].get(sum + rank) ?? 0) + count);
      }
    }
  }
  let total = 0;
  let extreme = 0;
  for (const [sum, count] of counts[a.length]) {
    total += count;
    if (Math.abs(sum - expected) >= observed - 1e-9) extreme += count;
  }
  return extreme / total;
}
