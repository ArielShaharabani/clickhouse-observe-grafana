/** DC-WF-02 step 10: the critical path (port of Kibana's getCriticalPath), in microseconds. */
import { WaterfallRow } from './tree';

export interface PathSegment {
  id: string;
  offset: number;
  duration: number;
  self: boolean;
}

/** A parent gap before a child shorter than this is not drawn as self time (1 ms). */
const MIN_SELF_GAP_US = 1000;

/** Segments per row id; rows absent from the map are not on the critical path. */
export function criticalPath(rows: WaterfallRow[]): Map<string, PathSegment[]> {
  const root = rows[0];
  if (!root) {
    return new Map();
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  const segments: PathSegment[] = [];
  const start = root.offset + root.skew;
  walk(root, start, start + root.durationUs, byId, segments);
  const grouped = new Map<string, PathSegment[]>();
  for (const s of segments) {
    grouped.set(s.id, [...(grouped.get(s.id) ?? []), s]);
  }
  return grouped;
}

function walk(item: WaterfallRow, start: number, end: number, byId: Map<string, WaterfallRow>, out: PathSegment[]): void {
  out.push({ id: item.id, offset: start, duration: end - start, self: false });
  const kids = item.childIds.map((id) => byId.get(id)).filter((r): r is WaterfallRow => r !== undefined);
  if (kids.length === 0) {
    out.push({ id: item.id, offset: start, duration: end - start, self: true });
    return;
  }
  const latestFirst = [...kids].sort((a, b) => b.offset + b.skew + b.durationUs - (a.offset + a.skew + a.durationUs));
  let cursor = end;
  for (const k of latestFirst) {
    const ks = Math.max(k.offset + k.skew, start);
    const ke = k.offset + k.skew + k.durationUs;
    const kEnd = Math.min(ke, cursor);
    if (ks >= cursor || kEnd < start || ke > cursor) {
      continue;
    }
    if (kEnd < cursor - MIN_SELF_GAP_US) {
      out.push({ id: item.id, offset: kEnd, duration: cursor - kEnd, self: true });
    }
    walk(k, ks, ke, byId, out);
    cursor = ks;
  }
  if (cursor > start) {
    out.push({ id: item.id, offset: start, duration: cursor - start, self: true });
  }
}
