/* Bézier outline geometry. No DOM: runs in the browser and in Node.

   An outline is a list of closed contours; a contour is a list of segments; a
   segment is a flat array of points: [x0,y0, x1,y1] for a line, 6 numbers for a
   quadratic curve, 8 for a cubic. y points down, as in SVG. */
(function (S) {
  'use strict';

  const EPS = 1e-9;

  /* ---------- reading and writing ---------- */

  /* Parses the SVG path subset fonts need: M L H V Q C Z, absolute or relative. */
  function parse(d) {
    const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e-?\d+)?/g) || [];
    const contours = [];
    let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, contour = null;
    const more = () => i < tokens.length && !/[a-zA-Z]/.test(tokens[i]);
    const read = () => Number(tokens[i++]);
    const close = () => {
      if (contour && contour.length) {
        if (Math.abs(x - sx) > EPS || Math.abs(y - sy) > EPS) contour.push([x, y, sx, sy]);
        contours.push(contour);
      }
      contour = null; x = sx; y = sy;
    };
    while (i < tokens.length) {
      if (!more()) cmd = tokens[i++];
      const rel = cmd === cmd.toLowerCase(), op = cmd.toUpperCase();
      if (op === 'Z') { close(); continue; }
      const ox = rel ? x : 0, oy = rel ? y : 0;
      if (op === 'M') {
        close();
        x = sx = read() + ox; y = sy = read() + oy;
        cmd = rel ? 'l' : 'L';
        continue;
      }
      const seg = [x, y];
      if (op === 'H') seg.push(read() + ox, y);
      else if (op === 'V') seg.push(x, read() + oy);
      else for (let n = { L: 1, Q: 2, C: 3 }[op]; n > 0; n--) seg.push(read() + ox, read() + oy);
      if (!contour) contour = [];
      contour.push(seg);
      x = seg[seg.length - 2]; y = seg[seg.length - 1];
    }
    close();
    return contours;
  }

  /* Absolute SVG path data, scaled by k and moved by (dx, dy). */
  function toSvg(contours, k = 1, dx = 0, dy = 0, places = 3) {
    const p = 10 ** places;
    const X = v => Math.round((v * k + dx) * p) / p, Y = v => Math.round((v * k + dy) * p) / p;
    return contours.map(contour => {
      let out = 'M' + X(contour[0][0]) + ' ' + Y(contour[0][1]);
      contour.forEach((seg, i) => {
        if (seg.length === 4 && i === contour.length - 1) return; // Z draws the closing line
        out += 'LQC'[seg.length / 2 - 2];
        for (let j = 2; j < seg.length; j += 2) out += (j > 2 ? ' ' : '') + X(seg[j]) + ' ' + Y(seg[j + 1]);
      });
      return out + 'Z';
    }).join('');
  }

  const transform = (contours, a, b, c, d, e, f) => contours.map(contour => contour.map(seg => {
    const out = new Array(seg.length);
    for (let i = 0; i < seg.length; i += 2) {
      out[i] = a * seg[i] + c * seg[i + 1] + e;
      out[i + 1] = b * seg[i] + d * seg[i + 1] + f;
    }
    return out;
  }));

  const reverse = contour => contour.slice().reverse().map(seg => {
    const out = [];
    for (let i = seg.length - 2; i >= 0; i -= 2) out.push(seg[i], seg[i + 1]);
    return out;
  });

  /* ---------- curve maths ---------- */

  /* One coordinate (axis 0 = x, 1 = y) of a segment at t. */
  function at(seg, axis, t) {
    const u = 1 - t, a = seg[axis], b = seg[axis + 2];
    if (seg.length === 4) return a * u + b * t;
    const c = seg[axis + 4];
    if (seg.length === 6) return a * u * u + 2 * b * u * t + c * t * t;
    return a * u * u * u + 3 * b * u * u * t + 3 * c * u * t * t + seg[axis + 6] * t * t * t;
  }

  /* Parameters inside (0,1) where one coordinate turns around. */
  function turns(seg, axis) {
    const inside = t => t > EPS && t < 1 - EPS;
    const a = seg[axis], b = seg[axis + 2], c = seg[axis + 4], d = seg[axis + 6];
    if (seg.length === 4) return [];
    if (seg.length === 6) {
      const den = a - 2 * b + c;
      return Math.abs(den) < EPS ? [] : [(a - b) / den].filter(inside);
    }
    const A = -a + 3 * b - 3 * c + d, B = 2 * (a - 2 * b + c), C = b - a;
    if (Math.abs(A) < EPS) return Math.abs(B) < EPS ? [] : [-C / B].filter(inside);
    const disc = B * B - 4 * A * C;
    if (disc < 0) return [];
    const r = Math.sqrt(disc);
    return [(-B - r) / (2 * A), (-B + r) / (2 * A)].filter(inside).sort((p, q) => p - q);
  }

  /* Parameters where the segment crosses the line x = value (axis 0) or y = value. */
  function crossings(seg, axis, value) {
    const stops = [0, ...turns(seg, axis), 1], out = [];
    for (let i = 1; i < stops.length; i++) {
      let lo = stops[i - 1], hi = stops[i];
      const flo = at(seg, axis, lo) - value, fhi = at(seg, axis, hi) - value;
      if (flo * fhi >= 0) continue; // monotone here, so at most one crossing
      if (seg.length === 4) { out.push(flo / (flo - fhi)); continue; }
      for (let n = 0; n < 60; n++) {
        const mid = (lo + hi) / 2;
        if ((at(seg, axis, mid) - value) * flo > 0) lo = mid; else hi = mid;
      }
      out.push((lo + hi) / 2);
    }
    return out;
  }

  /* De Casteljau split into two segments of the same degree. */
  function split(seg, t) {
    const left = [], right = [];
    let pts = seg.slice();
    while (pts.length) {
      left.push(pts[0], pts[1]);
      right.unshift(pts[pts.length - 2], pts[pts.length - 1]);
      const next = [];
      for (let i = 0; i + 3 < pts.length; i += 2) {
        next.push(pts[i] + (pts[i + 2] - pts[i]) * t, pts[i + 1] + (pts[i + 3] - pts[i + 1]) * t);
      }
      pts = next;
    }
    return [left, right];
  }

  /* Exact bounding box, or null when there is nothing to bound. */
  function bounds(contours) {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const contour of contours) for (const seg of contour) for (const axis of [0, 1]) {
      for (const v of [seg[axis], seg[seg.length - 2 + axis], ...turns(seg, axis).map(t => at(seg, axis, t))]) {
        if (v < box[axis]) box[axis] = v;
        if (v > box[axis + 2]) box[axis + 2] = v;
      }
    }
    return box[0] === Infinity ? null : box;
  }

  function flatten(contour, steps = 8) {
    const pts = [];
    for (const seg of contour) {
      const n = seg.length === 4 ? 1 : steps;
      for (let i = 0; i < n; i++) pts.push([at(seg, 0, i / n), at(seg, 1, i / n)]);
    }
    return pts;
  }

  /* Signed area; positive for (0,0) (1,0) (1,1) (0,1). */
  function area(contour) {
    const pts = flatten(contour, 16);
    let sum = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
      sum += x0 * y1 - x1 * y0;
    }
    return sum / 2;
  }

  /* ---------- boolean: outline minus rectangle ---------- */

  /* Cuts the rectangle [x0,y0,x1,y1] out of one filled region (an outer contour
     with positive area plus its holes with negative area). Curves stay curves.
     Returns null when the rectangle meets the outline in a way that cannot be
     resolved cleanly, so callers can keep the original instead of drawing junk. */
  function subtractRect(contours, rect) {
    const [x0, y0, x1, y1] = rect, w = x1 - x0, h = y1 - y0;
    const kept = [], chains = [];
    const inside = seg => {
      const x = at(seg, 0, .5), y = at(seg, 1, .5);
      return x > x0 && x < x1 && y > y0 && y < y1;
    };

    for (const contour of contours) {
      const pieces = [];
      for (const seg of contour) {
        const cuts = [];
        for (const [axis, value, lo, hi] of [[0, x0, y0, y1], [0, x1, y0, y1], [1, y0, x0, x1], [1, y1, x0, x1]]) {
          for (const t of crossings(seg, axis, value)) {
            const other = at(seg, 1 - axis, t);
            if (other >= lo && other <= hi) cuts.push(t);
          }
        }
        cuts.sort((a, b) => a - b);
        let rest = seg, done = 0;
        for (const t of cuts) {
          const [a, b] = split(rest, (t - done) / (1 - done));
          pieces.push(a); rest = b; done = t;
        }
        pieces.push(rest);
      }
      const flags = pieces.map(inside);
      if (!flags.includes(true)) { kept.push(contour); continue; }
      if (!flags.includes(false)) continue;
      const n = pieces.length;
      const first = flags.findIndex((f, i) => !f && flags[(i + n - 1) % n]);
      let chain = null;
      for (let i = 0; i < n; i++) {
        const k = (first + i) % n;
        if (flags[k]) { chain = null; continue; }
        if (!chain) chains.push(chain = []);
        chain.push(pieces[k]);
      }
    }
    if (!chains.length) return kept;

    // Walk the rectangle against the outer winding so the fill stays on the same side.
    const total = 2 * (w + h);
    const corners = [[0, x0, y0], [h, x0, y1], [h + w, x1, y1], [2 * h + w, x1, y0]];
    const position = (x, y) => {
      const d = [Math.abs(x - x0), Math.abs(y - y1), Math.abs(x - x1), Math.abs(y - y0)];
      const side = d.indexOf(Math.min(...d));
      return [y - y0, h + x - x0, h + w + y1 - y, 2 * h + w + x1 - x][side];
    };
    const ends = chains.map((chain, i) => {
      const a = chain[0], b = chain[chain.length - 1];
      return { i, start: position(a[0], a[1]), end: position(b[b.length - 2], b[b.length - 1]) };
    });
    const marks = ends.flatMap(e => [{ s: e.start, i: e.i, start: true }, { s: e.end, i: e.i, start: false }])
      .sort((a, b) => a.s - b.s);
    const next = new Map();
    for (let k = 0; k < marks.length; k++) {
      const a = marks[k], b = marks[(k + 1) % marks.length];
      if (a.start === b.start) return null; // must alternate: enter, leave, enter, leave
      if (!a.start) next.set(a.i, { to: b.i, from: a.s, until: b.s });
    }

    const used = new Set();
    for (let i = 0; i < chains.length; i++) {
      if (used.has(i)) continue;
      const loop = [];
      for (let k = i; !used.has(k);) {
        used.add(k);
        loop.push(...chains[k]);
        const link = next.get(k), last = loop[loop.length - 1];
        const span = (link.until - link.from + total) % total;
        let px = last[last.length - 2], py = last[last.length - 1];
        const via = corners.map(([s, x, y]) => [(s - link.from + total) % total, x, y])
          .filter(c => c[0] > EPS && c[0] < span - EPS).sort((a, b) => a[0] - b[0]);
        const target = chains[link.to][0];
        for (const [, x, y] of [...via, [0, target[0], target[1]]]) {
          if (Math.abs(x - px) > EPS || Math.abs(y - py) > EPS) loop.push([px, py, x, y]);
          px = x; py = y;
        }
        k = link.to;
      }
      kept.push(loop);
    }
    return kept;
  }

  S.path = { parse, toSvg, transform, reverse, at, crossings, split, bounds, flatten, area, subtractRect };
})(globalThis.Stencil = globalThis.Stencil || {});
