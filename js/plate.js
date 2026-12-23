/* Stencil plate analysis: which parts would fall out, and bridges to hold them.

   The letter is the hole; everything else is plate. Plate that is completely
   surrounded by the letter (the middle of an O) is an island: once cut, it drops
   out. A bridge is a strip of plate left standing across the letter's stroke. */
(function (S) {
  'use strict';

  const P = S.path;
  const GRID = 176; // samples along the longer side of a glyph

  /* Sorted fill boundaries along a scan line, using the non-zero rule.
     axis 1: horizontal line at y = value; axis 0: vertical line at x = value. */
  function spans(polylines, axis, value) {
    const hits = [], along = 1 - axis;
    for (const pts of polylines) {
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        if ((a[axis] <= value) === (b[axis] <= value)) continue;
        const t = (value - a[axis]) / (b[axis] - a[axis]);
        hits.push([a[along] + (b[along] - a[along]) * t, a[axis] < b[axis] ? 1 : -1]);
      }
    }
    hits.sort((p, q) => p[0] - q[0]);
    const out = [];
    let winding = 0, from = 0;
    for (const [pos, dir] of hits) {
      if (winding === 0) from = pos;
      winding += dir;
      if (winding === 0 && pos > from) out.push([from, pos]);
    }
    return out;
  }

  /* Samples the glyph on a grid and flood-fills the plate from outside. Whatever
     plate is left over is an island. Works on overlapping contours too. */
  function islands(contours) {
    const box = P.bounds(contours);
    if (!box) return [];
    const polylines = contours.map(c => P.flatten(c));
    const cell = Math.max(box[2] - box[0], box[3] - box[1]) / GRID;
    if (!(cell > 0)) return [];
    // A free border all around lets the fill walk around the glyph.
    const cols = Math.ceil((box[2] - box[0]) / cell) + 3, rows = Math.ceil((box[3] - box[1]) / cell) + 3;
    const X = c => box[0] + (c - .5) * cell, Y = r => box[1] + (r - .5) * cell;
    const map = new Uint8Array(cols * rows); // 0 plate, 1 letter, 2 visited
    for (let r = 0; r < rows; r++) {
      for (const [a, b] of spans(polylines, 1, Y(r))) {
        const from = Math.max(0, Math.ceil((a - box[0]) / cell + .5)), to = Math.min(cols - 1, Math.floor((b - box[0]) / cell + .5));
        for (let c = from; c <= to; c++) map[r * cols + c] = 1;
      }
    }
    function fill(seed) {
      const stack = [seed], cells = [];
      map[seed] = 2;
      while (stack.length) {
        const k = stack.pop(), c = k % cols;
        cells.push(k);
        if (c > 0 && !map[k - 1]) { map[k - 1] = 2; stack.push(k - 1); }
        if (c < cols - 1 && !map[k + 1]) { map[k + 1] = 2; stack.push(k + 1); }
        if (k >= cols && !map[k - cols]) { map[k - cols] = 2; stack.push(k - cols); }
        if (k + cols < map.length && !map[k + cols]) { map[k + cols] = 2; stack.push(k + cols); }
      }
      return cells;
    }
    fill(0);
    const found = [];
    for (let k = 0; k < map.length; k++) {
      if (map[k]) continue;
      const cells = fill(k);
      if (cells.length < 4) continue; // sampling noise, not a piece of card
      let c0 = cols, c1 = 0, r0 = rows, r1 = 0;
      for (const q of cells) {
        const c = q % cols, r = (q - c) / cols;
        if (c < c0) c0 = c; if (c > c1) c1 = c;
        if (r < r0) r0 = r; if (r > r1) r1 = r;
      }
      const set = new Set(cells);
      found.push({
        box: [X(c0) - cell / 2, Y(r0) - cell / 2, X(c1) + cell / 2, Y(r1) + cell / 2],
        has: (x, y) => set.has((Math.round((y - box[1]) / cell + .5)) * cols + Math.round((x - box[0]) / cell + .5))
      });
    }
    return found;
  }

  /* Splits an outline into regions: one outer contour plus the holes inside it.
     Outer contours come out with positive area, holes with negative. */
  function regions(contours) {
    const all = contours.map(c => ({ c, a: P.area(c) })).filter(o => Math.abs(o.a) > 1e-6);
    if (!all.length) return [];
    const main = all.reduce((m, o) => Math.abs(o.a) > Math.abs(m.a) ? o : m);
    if (main.a < 0) all.forEach(o => { o.c = P.reverse(o.c); o.a = -o.a; });
    const outers = all.filter(o => o.a > 0).sort((p, q) => p.a - q.a)
      .map(o => ({ contours: [o.c], line: [P.flatten(o.c)] }));
    for (const hole of all.filter(o => o.a < 0)) {
      const [x, y] = [P.at(hole.c[0], 0, .5), P.at(hole.c[0], 1, .5)];
      const home = outers.find(o => spans(o.line, 1, y).some(s => x > s[0] && x < s[1]));
      if (home) home.contours.push(hole.c);
    }
    return outers.map(o => o.contours);
  }

  /* Slots for one direction. axis 0 = vertical slots (cut up and down). */
  function slots(polylines, found, width, axis) {
    const along = 1 - axis, lo = b => b[axis], hi = b => b[axis + 2];
    // Islands stacked above each other (B, 8) share one line of bridges.
    const groups = [];
    for (const isle of found.slice().sort((p, q) => p.box[along] - q.box[along])) {
      const mate = groups.find(g => {
        const shared = Math.min(g.hi, hi(isle.box)) - Math.max(g.lo, lo(isle.box));
        return shared > .5 * Math.min(g.hi - g.lo, hi(isle.box) - lo(isle.box));
      });
      if (mate) {
        mate.lo = Math.max(mate.lo, lo(isle.box)); mate.hi = Math.min(mate.hi, hi(isle.box)); mate.items.push(isle);
      } else groups.push({ lo: lo(isle.box), hi: hi(isle.box), items: [isle] });
    }
    const rects = [];
    for (const g of groups) {
      // The odd offset keeps slot edges off font-unit coordinates, where contours have vertices.
      const centre = (g.lo + g.hi) / 2 + .0137, half = Math.min(width, .6 * (g.hi - g.lo)) / 2;
      const probes = [-1, -.5, 0, .5, 1].map(k => spans(polylines, axis, centre + k * half * .999));
      for (const isle of g.items) {
        const mid = (isle.box[along] + isle.box[along + 2]) / 2;
        for (const dir of [-1, 1]) {
          let near = null, far = null;
          for (const list of probes) {
            // The stroke next to the island on this side.
            const stroke = dir < 0 ? list.filter(s => s[1] <= mid || (s[0] < mid && s[1] < isle.box[along + 2])).pop()
              : list.find(s => s[0] >= mid || (s[1] > mid && s[0] > isle.box[along]));
            if (!stroke) continue;
            const [n, f] = dir < 0 ? [stroke[1], stroke[0]] : stroke;
            near = near === null ? n : dir < 0 ? Math.max(near, n) : Math.min(near, n);
            far = far === null ? f : dir < 0 ? Math.min(far, f) : Math.max(far, f);
          }
          if (near === null) continue;
          const pad = Math.max(1, Math.abs(far - near) * .01);
          const range = [Math.min(near, far) - pad, Math.max(near, far) + pad];
          // The bar between two stacked islands is reached from both; cut it once.
          if (rects.some(r => r.group === g && r.range[0] < range[1] && r.range[1] > range[0])) continue;
          rects.push({
            group: g, range,
            rect: axis === 0 ? [centre - half, range[0], centre + half, range[1]] : [range[0], centre - half, range[1], centre + half]
          });
        }
      }
    }
    return rects.map(r => r.rect);
  }

  function cut(contours, rects) {
    let parts = regions(contours);
    for (const rect of rects) {
      parts = parts.flatMap(part => {
        const next = P.subtractRect(part, rect);
        if (!next) return [part];
        return next === part || next.length === part.length && next.every((c, i) => c === part[i]) ? [part] : regions(next);
      });
    }
    return parts.flat();
  }

  /* Adds bridges of the given width until nothing falls out.
     Returns the new outline, how many islands there were, and how many are left. */
  function bridge(contours, width) {
    const found = islands(contours);
    if (!found.length || !(width > 0)) return { contours, islands: found.length, loose: found.length };
    let best = { contours, loose: found.length };
    let current = contours, left = found;
    for (const axis of [0, 1]) {
      const next = cut(current, slots(current.map(c => P.flatten(c)), left, width, axis));
      left = islands(next);
      if (left.length < best.loose) best = { contours: next, loose: left.length };
      if (!best.loose) break;
      current = best.contours;
      left = islands(current);
    }
    return { contours: best.contours, islands: found.length, loose: best.loose };
  }

  S.plate = { spans, islands, regions, bridge };
})(globalThis.Stencil = globalThis.Stencil || {});
