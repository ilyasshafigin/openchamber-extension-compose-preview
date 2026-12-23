/** Find a loaded neighbour in group and item order, without wrapping. */
export function viewerNeighbor<T>(groups: readonly (readonly T[])[], selected: T, direction: -1 | 1, ready: (item: T) => boolean): T | null {
  const loaded = groups.flatMap(group => group.filter(ready));
  const index = loaded.indexOf(selected);
  if (index < 0) return null;
  return loaded[index + direction] ?? null;
}
