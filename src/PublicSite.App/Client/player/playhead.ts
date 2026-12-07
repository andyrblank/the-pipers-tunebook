// The playhead: a soft band behind the playing note, as tall as its staff. Pure geometry, no DOM.

export type Box = Pick<DOMRectReadOnly, 'x' | 'y' | 'width' | 'height'>;
export type Matrix = Pick<DOMMatrixReadOnly, 'a' | 'b' | 'c' | 'd' | 'e' | 'f'>;

export const PLAYHEAD_PAD = 60;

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
