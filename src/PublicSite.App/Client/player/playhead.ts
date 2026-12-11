// The playhead: a soft band behind the playing note, as tall as its staff. Pure geometry, no DOM.

export type Box = Pick<DOMRectReadOnly, 'x' | 'y' | 'width' | 'height'>;
export type Matrix = Pick<DOMMatrixReadOnly, 'a' | 'b' | 'c' | 'd' | 'e' | 'f'>;

export const PLAYHEAD_PAD = 60;
/** Width of the vertical playhead line in Verovio SVG units (~2.5 px at 100% zoom). */
export const PLAYHEAD_LINE_WIDTH = 36;

export interface GlideAnchor {
  time: number;
  x: number;
}

export interface GlideSegment {
  startTime: number;
  endTime: number;
  startX: number;
  endX: number;
}

export function playheadRect(noteBox: Box, staffBox: Box, pad = PLAYHEAD_PAD): Box {
  const left = Math.max(staffBox.x, noteBox.x - pad);
  const right = Math.min(staffBox.x + staffBox.width, noteBox.x + noteBox.width + pad);
  return { x: left, y: staffBox.y, width: right - left, height: staffBox.height };
}

export function transformBox(box: Box, m: Matrix): Box {
  const corners = [
    [box.x, box.y],
    [box.x + box.width, box.y],
    [box.x, box.y + box.height],
    [box.x + box.width, box.y + box.height],
  ].map(([x, y]) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]);
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** Vertical playhead bar centered at `x`, spanning `topY..bottomY` in measure SVG coordinates. */
export function playheadLineBox(x: number, topY: number, bottomY: number, width = PLAYHEAD_LINE_WIDTH): Box {
  return { x: x - width / 2, y: topY, width, height: Math.max(0, bottomY - topY) };
}

/** Linearly interpolates playhead X between `startTime` and `endTime`, clamped to `[startX, endX]`. */
export function interpolatePlayheadX(
  elapsed: number,
  startTime: number,
  endTime: number,
  startX: number,
  endX: number,
): number {
  if (!(endTime > startTime)) return startX;
  const t = Math.min(1, Math.max(0, (elapsed - startTime) / (endTime - startTime)));
  return startX + (endX - startX) * t;
}

/**
 * Computes the glide segment containing `activeTime` across sorted notehead anchors within a measure pass,
 * gliding note-to-note inside the measure or from the last note to the right barline.
 */
export function buildMeasureGlideSegment(
  anchors: readonly GlideAnchor[],
  activeTime: number,
  measureRightX: number,
  nextMeasureTime: number,
): GlideSegment | null {
  if (anchors.length === 0) return null;
  const sorted = [...anchors].sort((a, b) => a.time - b.time);
  const unique: GlideAnchor[] = [];
  for (const anchor of sorted) {
    if (unique.length === 0 || anchor.time - unique[unique.length - 1].time > 1e-4) {
      unique.push(anchor);
    }
  }
  let idx = 0;
  for (let i = 0; i < unique.length; i++) {
    if (unique[i].time <= activeTime + 1e-4) idx = i;
    else break;
  }
  const current = unique[idx];
  const next = unique[idx + 1];
  if (next) {
    return {
      startTime: current.time,
      endTime: next.time,
      startX: current.x,
      endX: Math.max(current.x, next.x),
    };
  }
  return {
    startTime: current.time,
    endTime: Math.max(current.time, nextMeasureTime),
    startX: current.x,
    endX: Math.max(current.x, measureRightX),
  };
}

/**
 * Finds which measure bounding rect contains `(clientX, clientY)`, falling back to vertical padding
 * so clicks on note letters directly above a staff still select that measure.
 */
export function hitTestMeasureRects(
  rects: readonly { left: number; right: number; top: number; bottom: number }[],
  clientX: number,
  clientY: number,
  padY = 12,
): number {
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) return i;
  }
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top - padY && clientY <= r.bottom + padY) return i;
  }
  return -1;
}
