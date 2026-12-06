/** Intersections of distinct source anchors, using the ranges already resolved in this document. */
export function overlappingAnnotationRanges(entries: ReadonlyMap<string, { ranges: readonly Range[] }>) {
  const overlaps: { range: Range; ids: string[] }[] = [];
  if (entries.size < 2) return overlaps;
  const order = new Map([...entries.keys()].map((id, index) => [id, index]));
  const edges: { point: Range; id: string; delta: number }[] = [];
  for (const [id, entry] of entries) for (const range of entry.ranges) {
    if (range.collapsed) continue;
    const start = range.cloneRange(), end = range.cloneRange();
    start.collapse(true); end.collapse(false);
    edges.push({ point: start, id, delta: 1 }, { point: end, id, delta: -1 });
  }
  edges.sort((a, b) => a.point.compareBoundaryPoints(Range.START_TO_START, b.point));
  const active = new Map<string, number>();
  let previous: Range | undefined;
  for (const { point, id, delta } of edges) {
    if (previous && active.size > 1 && previous.compareBoundaryPoints(Range.START_TO_START, point) < 0) {
      const range = previous.cloneRange();
      range.setEnd(point.startContainer, point.startOffset);
      overlaps.push({ range, ids: [...active.keys()].sort((a, b) => order.get(a)! - order.get(b)!) });
    }
    const count = (active.get(id) ?? 0) + delta;
    if (count) active.set(id, count); else active.delete(id);
    previous = point;
  }
  return overlaps;
}

