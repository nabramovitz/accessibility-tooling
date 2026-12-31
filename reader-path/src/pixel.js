// Pixel measures on the Tab-walk shots of a stop. The PNG is decoded by a
// canvas in the page, so there is no image library.
// - 2.4.13 Focus Appearance: the area of the pixels that differ by 3 : 1
//   between the shot with focus and the shot without, against the area
//   of a 2 px perimeter of the box.
// - 1.4.11 Non-text Contrast: the edge of a field, or the glyph of an
//   icon button or icon link, against the background, 3 : 1.
// Both are measures of a picture, so each has a margin of error: a gap
// only when clearly under, else a person looks.

export const NEED = 3;
// Margin on the contrast: anti-aliasing, a box on a fractional pixel and
// colour management lighten an edge, so 2.5 : 1 is not clearly under.
export const MARGIN = 2.5;
// Margin on the area: the perimeter is of a box that can sit on a
// fractional pixel, and a ring is blurred at its ends, so 3/4 of the
// area is not clearly under.
export const AREA_MARGIN = 0.75;
// 2.4.7: a focus change with no pixel at 1.5 : 1 or more (a background a
// shade darker) is one a person may not see, so it is not a pass.
export const VISIBLE = 1.5;

export function chan(v) { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
export function lum(c) { return 0.2126 * chan(c[0]) + 0.7152 * chan(c[1]) + 0.0722 * chan(c[2]); }
export function contrast(a, b) {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

// The area of a 2 px band inside a w x h box whose corners are rounded
// by r = [top left, top right, bottom right, bottom left]. A rounded
// corner takes (1 - π/4) r² off a box; the inner box's corners are r - 2.
// simplification: corners are circles; an elliptical radius is read as
// its first value.
export function perimeterArea(w, h, r = [0, 0, 0, 0]) {
  const area = (w, h, d) => {
    if (w <= 0 || h <= 0) return 0;
    const most = Math.min(w, h) / 2;
    return w * h - r.reduce((s, x) => { const c = Math.min(Math.max(x - d, 0), most); return s + (1 - Math.PI / 4) * c * c; }, 0);
  };
  return area(w, h, 0) - area(w - 4, h - 4, 2);
}

// strong: pixels at NEED or more; lenient: pixels at MARGIN or more.
export function judgeAppearance({ strong, lenient, perimeter }) {
  if (strong >= perimeter) return 'pass';
  if (lenient < perimeter * AREA_MARGIN) return 'fail';
  return 'review';
}

export function judgeBoundary(ratio) {
  if (ratio == null) return 'review';
  if (ratio >= NEED) return 'pass';
  return ratio < MARGIN ? 'fail' : 'review';
}

// Runs in the page. `f`, `u`: base64 PNG of the shot with focus and
// without (`f` may be null); `g`: { clip, box, kind } in CSS px.
// Returns the pixels of the area measure, and the best ratio of the edge
// (a field or an icon button) and, for an icon button, of the glyph
// against the box's own fill. A ratio is null when no side could be read
// (a box at the edge of the shot, a background that is not one colour).
const PIXELS = `(async (f, u, g) => {
  ${chan}
  ${lum}
  ${contrast}
  ${perimeterArea}
  const L = new Float64Array(256).map((_, i) => chan(i));
  const ratio = (a, b, c, d, e, h) => { const x = 0.2126 * L[a] + 0.7152 * L[b] + 0.0722 * L[c]; const y = 0.2126 * L[d] + 0.7152 * L[e] + 0.0722 * L[h]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const load = async (b64) => {
    const bin = atob(b64); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
    const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0);
    return cx.getImageData(0, 0, bmp.width, bmp.height);
  };
  const U = await load(u);
  const F = f ? await load(f) : null;
  const s = U.width / g.clip.width;
  const out = { strong: 0, lenient: 0, visible: 0, perimeter: 0, edge: null, glyph: null, blank: false, scale: s };
  const w = g.box.w; const h = g.box.h;
  out.perimeter = perimeterArea(w, h, g.box.radii) * s * s;
  if (F && F.width === U.width && F.height === U.height) {
    const a = F.data; const b = U.data;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i] === b[i] && a[i + 1] === b[i + 1] && a[i + 2] === b[i + 2]) continue;
      const r = ratio(a[i], a[i + 1], a[i + 2], b[i], b[i + 1], b[i + 2]);
      if (r >= ${NEED}) out.strong++;
      if (r >= ${MARGIN}) out.lenient++;
      if (r >= ${VISIBLE}) out.visible++;
    }
  }
  const px = (x, y) => { const i = (y * U.width + x) * 4; return [U.data[i], U.data[i + 1], U.data[i + 2]]; };
  const med = (v) => v.sort((p, q) => p - q)[v.length >> 1];
  const lineColour = (pts) => [0, 1, 2].map((k) => med(pts.map((p) => p[k])));
  const spread = (pts) => Math.max(...[0, 1, 2].map((k) => { const v = pts.map((p) => p[k]).sort((p, q) => p - q); return v[Math.floor(v.length * 0.9)] - v[Math.floor(v.length * 0.1)]; }));
  const bx = (g.box.x - g.clip.x) * s; const by = (g.box.y - g.clip.y) * s;
  const bw = w * s; const bh = h * s;
  // blank: the box shows one plain colour, with no text, icon or edge. With
  // focus too, inside the outline: a control can be hidden until it has it.
  const plain = (D, inset) => {
    let low = [255, 255, 255]; let high = [0, 0, 0]; let count = 0;
    for (let y = Math.max(0, Math.ceil(by + inset)); y < Math.min(D.height, Math.floor(by + bh - inset)); y++) for (let x = Math.max(0, Math.ceil(bx + inset)); x < Math.min(D.width, Math.floor(bx + bw - inset)); x++) {
      const i = (y * D.width + x) * 4; const c = [D.data[i], D.data[i + 1], D.data[i + 2]]; count++;
      low = low.map((v, k) => Math.min(v, c[k])); high = high.map((v, k) => Math.max(v, c[k]));
    }
    return count > 0 && high.every((v, k) => v - low[k] <= 8);
  };
  out.blank = plain(U, 0) && (!F || Math.min(w, h) < 12 || plain(F, 5 * s));
  // A side: a line of pixels along it at each offset from -3 CSS px
  // (outside) to +3 (inside); the background is 6 to 7 CSS px outside.
  const at = (side, t, d, [X, Y, W, H]) => {
    const x = side === 'l' ? X + d : side === 'r' ? X + W - d : t;
    const y = side === 't' ? Y + d : side === 'b' ? Y + H - d : t;
    return [Math.round(x), Math.round(y)];
  };
  const ok = (x, y) => x >= 0 && y >= 0 && x < U.width && y < U.height;
  const line = (side, d, q) => {
    const horiz = side === 't' || side === 'b';
    const from = (horiz ? q[0] : q[1]) + 4 * s; const to = (horiz ? q[0] + q[2] : q[1] + q[3]) - 4 * s;
    const pts = [];
    for (let t = from; t < to; t += Math.max(1, (to - from) / 200)) { const [x, y] = at(side, t, d, q); if (!ok(x, y)) return null; pts.push(px(x, y)); }
    return pts.length ? pts : null;
  };
  const boxes = [[bx, by, bw, bh]];
  if (g.around) boxes.push([(g.around.x - g.clip.x) * s, (g.around.y - g.clip.y) * s, g.around.w * s, g.around.h * s]);
  for (const q of boxes) for (const side of ['l', 't', 'r', 'b']) {
    const bgs = [-6 * s, -7 * s].map((d) => line(side, d, q));
    if (bgs.some((p) => !p)) continue;
    const all = bgs.flat();
    if (spread(all) > 24) continue;
    const bg = lineColour(all);
    for (let d = -3 * s; d <= 3 * s; d += 1) {
      const pts = line(side, d, q);
      if (!pts) continue;
      const r = contrast(lineColour(pts), bg);
      if (out.edge === null || r > out.edge) out.edge = r;
    }
  }
  // A line under the field, drawn by another element, against the pixels
  // 3 to 4 CSS px below it.
  if (g.under) {
    const row = (y) => { const pts = []; const from = bx + 4 * s; const to = bx + bw - 4 * s;
      for (let x = from; x < to; x += Math.max(1, (to - from) / 200)) { const p = [Math.round(x), Math.round(y)]; if (!ok(p[0], p[1])) return null; pts.push(px(p[0], p[1])); }
      return pts.length ? pts : null; };
    const top = (g.under.y - g.clip.y) * s; const end = top + g.under.h * s;
    const bg = row(end + 3 * s);
    if (bg && spread(bg) <= 24) {
      for (let y = Math.floor(top); y < Math.ceil(end); y++) {
        const pts = row(y); if (!pts) continue;
        const r = contrast(lineColour(pts), lineColour(bg));
        if (out.edge === null || r > out.edge) out.edge = r;
      }
    } else if (out.edge < ${NEED}) out.edge = null; // The line is out of view: not read.
  }
  if (g.kind === 'icon') {
    const x0 = Math.round(bx + 3 * s); const x1 = Math.round(bx + bw - 3 * s);
    const y0 = Math.round(by + 3 * s); const y1 = Math.round(by + bh - 3 * s);
    const step = Math.max(1, Math.floor(Math.sqrt(Math.max(1, (x1 - x0) * (y1 - y0)) / 20000)));
    const seen = [];
    for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) if (ok(x, y)) seen.push(px(x, y));
    if (seen.length) {
      const fill = lineColour(seen.slice());
      out.glyph = Math.max(...seen.map((c) => contrast(c, fill)));
    }
  }
  return out;
})`;

// The numbers for one stop, or null when the shots could not be read.
export async function measurePixels(page, focused, unfocused, geom) {
  try {
    return await page.evaluate(
      `${PIXELS}(${JSON.stringify(focused ? focused.toString('base64') : null)}, ${JSON.stringify(unfocused.toString('base64'))}, ${JSON.stringify(geom)})`,
    );
  } catch { return null; }
}
