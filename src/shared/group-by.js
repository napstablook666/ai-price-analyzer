// 保留键和组内条目的首次出现顺序，兼容没有 Map.groupBy 的 Node 20。
export function groupBy(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}
