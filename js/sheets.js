/* Drawings: what goes on each sheet of paper, as plain data. js/output.js turns
   the same list into SVG or PDF, so screen, print and PDF cannot drift apart.

   Item: {path, k, dx, dy, fill, stroke, width, dash, layer} or
         {clip: [x, y, w, h], items, layer}. */
(function (S) {
  'use strict';

  const P = S.path;
  const INK = '#14201d', CUT = '#c62f1a', JOIN = '#1a5fb4', NOTE = '#4c5a55', WASTE = '#aab4ae';

  /* ---------- primitives ---------- */

  const shape = (path, style) => Object.assign({ path }, style);
  const line = (x0, y0, x1, y1, style) => ({ open: [[x0, y0, x1, y1]], ...style });
  const poly = pts => [pts.map((p, i) => [...p, ...pts[(i + 1) % pts.length]])];
  const box = (x, y, w, h) => poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
  function circle(x, y, r) {
    const c = r * .5523;
    return [[
      [x + r, y, x + r, y + c, x + c, y + r, x, y + r], [x, y + r, x - c, y + r, x - r, y + c, x - r, y],
      [x - r, y, x - r, y - c, x - c, y - r, x, y - r], [x, y - r, x + c, y - r, x + r, y - c, x + r, y]
    ]];
  }

  /* A line of label text as outlines, so it prints the same on every machine.
     anchor 0 = start, .5 = middle, 1 = end; turn = -90 reads upwards. */
  function text(string, size, x, y, { anchor = 0, turn = 0, fill = NOTE, layer, max } = {}) {
    const face = S.fonts.face('nationalpark');
    const measure = s => Array.from(s).reduce((w, c, i, a) => w + (face.glyph(c) || { advance: 0 }).advance + (i ? face.kern(a[i - 1], c) : 0), 0);
    let label = string, k = size / face.upm;
    while (max && label.length > 1 && measure(label) * k > max) label = label.replace(/…$/, '').slice(0, -1).trimEnd() + '…';
    let pen = -measure(label) * k * anchor;
    const path = [], [a, b] = turn === -90 ? [0, -1] : [1, 0];
    Array.from(label).forEach((c, i, all) => {
      const g = face.glyph(c);
      if (!g) return;
      if (i) pen += face.kern(all[i - 1], c) * k;
      path.push(...P.transform(g.contours, a * k, b * k, -b * k, a * k, x + a * pen, y + b * pen));
      pen += g.advance * k;
    });
    return { path, fill, layer };
  }

  /* Parallel diagonal strokes clipped to a rectangle: reads as "waste" even on a mono printer. */
  function hatch(x, y, w, h, gap) {
    const out = [];
    for (let s = gap; s < w + h; s += gap) {
      const a = s <= h ? [x, y + s] : [x + s - h, y + h], b = s <= w ? [x + s, y] : [x + w, y + s - w];
      out.push([...a, ...b]);
    }
    return { open: out, stroke: WASTE, width: .18 };
  }

  /* ---------- artwork ---------- */

  function artwork(layout, ink, window) {
    const style = {
      solid: { fill: INK }, outline: { stroke: INK, width: .4 },
      light: { fill: '#dfe5e1', stroke: INK, width: .4 }
    }[ink];
    const hit = b => !window || (b[2] > window[0] && b[0] < window[2] && b[3] > window[1] && b[1] < window[3]);
    return layout.glyphs.filter(g => hit(g.box)).map(g => shape(g.contours, { k: g.k, dx: g.dx, dy: g.dy, ...style }));
  }

  /* Shifts a whole drawing, clip windows included. */
  const move = (items, x, y) => items.map(i => i.clip
    ? { ...i, clip: [i.clip[0] + x, i.clip[1] + y, i.clip[2], i.clip[3]], items: move(i.items, x, y) }
    : { ...i, dx: (i.dx || 0) + x, dy: (i.dy || 0) + y });

  /* ---------- printed sheet ---------- */

  function ruler(x, y, length, vertical) {
    const ticks = [];
    for (let i = 0; i <= length; i += 10) {
      const t = i % 50 ? 1.4 : 2.6;
      ticks.push(vertical ? [x - t, y + i, x, y + i] : [x + i, y - t, x + i, y]);
    }
    ticks.push(vertical ? [x, y, x, y + length] : [x, y, x + length, y]);
    return { open: ticks, stroke: INK, width: .25, layer: 'guide' };
  }

  /* A thin white casing keeps the mark visible on solid letters without hiding a cutting edge. */
  function target(x, y, r, color) {
    const ring = circle(x, y, r), cross = [[x - r * 1.35, y, x + r * 1.35, y], [x, y - r * 1.35, x, y + r * 1.35]];
    return [['#ffffff', .8], [color, .25]].flatMap(([stroke, width]) => [
      { path: ring, stroke, width, layer: 'guide' }, { open: cross, stroke, width, layer: 'guide' }
    ]);
  }

  function scissors(x, y, turn) {
    const s = turn ? (px, py) => [x - py, y + px] : (px, py) => [x + px, y + py];
    const l = (a, b, c, d) => [...s(a, b), ...s(c, d)];
    const [r1x, r1y] = s(-2, .95), [r2x, r2y] = s(-2, -.95);
    return [
      { open: [l(-1.35, .6, 2.6, -1), l(-1.35, -.6, 2.6, 1)], stroke: CUT, width: .35, layer: 'waste' },
      shape([...circle(r1x, r1y, .75), ...circle(r2x, r2y, .75)], { stroke: CUT, width: .35, layer: 'waste' })
    ];
  }

  /* Text on a white plate, so it stays legible over letters and hatching. */
  function tag(string, size, x, y, options) {
    const t = text(string, size, x, y, options), b = P.bounds(t.path);
    return b ? [shape(box(b[0] - 1, b[1] - .8, b[2] - b[0] + 2, b[3] - b[1] + 1.6), { fill: '#ffffff', layer: t.layer }), t] : [];
  }

  /* A piece lies ON TOP of its left and upper neighbours:
     - left/top: solid red line, cut here;
     - right/bottom: dashed blue line, the neighbour's cut edge lands here;
     - the shared strip carries the same targets on both pieces.
     Solid against dashed keeps the two apart on a black-and-white printer.
     Coordinates are design millimetres; the caller moves them onto the paper. */
  function joins(p, g) {
    const o = g.overlap, out = [], join = { stroke: JOIN, width: .4, dash: [3, 1.6], layer: 'guide' };
    // How far lines run past the piece, so a ruler can follow them.
    const past = g.nested ? 0 : g.margin;
    if (p.right) out.push(line(p.right.x, p.y - past, p.right.x, p.y + p.h + past, join));
    if (p.down) out.push(line(p.x - past, p.down.y, p.x + p.w + past, p.down.y, join));
    if (o < 5) return out;

    const r = Math.min(2.6, o / 2 - 1.2);
    const spots = (from, to) => (to - from > 130 ? [.12, .34, .66, .88] : to - from > 34 ? [.2, .8] : [.5]).map(f => from + (to - from) * f);
    const beside = (a, b) => spots(Math.max(a.y, b.y), Math.min(a.y + a.h, b.y + b.h)), above = (a, b) => spots(Math.max(a.x, b.x), Math.min(a.x + a.w, b.x + b.w));
    if (p.left) for (const y of beside(p, p.left)) out.push(...target(p.x + o / 2, y, r, CUT));
    if (p.right) for (const y of beside(p, p.right)) out.push(...target(p.right.x + o / 2, y, r, JOIN));
    if (p.up) for (const x of above(p, p.up)) out.push(...target(x, p.y + o / 2, r, CUT));
    if (p.down) for (const x of above(p, p.down)) out.push(...target(x, p.down.y + o / 2, r, JOIN));

    const s = Math.min(2.8, o * .3), note = { anchor: .5, fill: JOIN, layer: 'guide' };
    const words = (to, room) => room > 90 ? `${to.code} parçasının kesik kenarı bu çizgiye` : `${to.code} buraya`;
    if (p.right) out.push(...tag(words(p.right, p.h), s, p.right.x + s * 1.5, p.y + p.h / 2, { ...note, turn: -90 }));
    if (p.down) out.push(...tag(words(p.down, p.w), s, p.x + p.w / 2, p.down.y + s * 1.5, note));
    return out;
  }

  /* Full sheets: only the left and top margins are cut off, edge to edge. */
  function trimLines(p, g) {
    const { margin: m, paperW, paperH } = g, out = [], x = p.x - m, y = p.y - m;
    const cut = { stroke: CUT, width: .4, layer: 'waste' };
    if (m > 0) {
      if (p.left) out.push({ ...hatch(x, y, m, paperH, 3), layer: 'waste' });
      if (p.up) out.push({ ...hatch(p.left ? p.x : x, y, paperW - (p.left ? m : 0), m, 3), layer: 'waste' });
    }
    const size = Math.min(3, Math.max(2, m * .3)), at = m >= 5 ? -size * .75 : size * 1.3;
    const note = { anchor: .5, fill: CUT, layer: 'waste' };
    if (p.left) out.push(line(p.x, y, p.x, y + paperH, cut), ...scissors(p.x, y + paperH - Math.max(12, m + 4), true), ...tag(`KES · ${p.left.code} parçasının üstüne gelir`, size, p.x + at, y + paperH / 2, { ...note, turn: -90 }));
    if (p.up) out.push(line(x, p.y, x + paperW, p.y, cut), ...scissors(x + Math.max(12, m + 4), p.y, false), ...tag(`KES · ${p.up.code} parçasının üstüne gelir`, size, x + paperW / 2, p.y + at, note));
    return out;
  }

  /* Nested pieces: cut out all around. Corner ticks give the ruler a start, the
     code stays on the piece, and the note beside the edge says where it goes. */
  function outline(p) {
    const { x, y, w, h } = p, cut = { stroke: CUT, width: .4, layer: 'waste' }, t = 3;
    const out = [
      shape(box(x, y, w, h), cut),
      { open: [[x - t, y, x, y], [x, y - t, x, y], [x + w, y, x + w + t, y], [x + w, y - t, x + w, y], [x - t, y + h, x, y + h], [x, y + h, x, y + h + t], [x + w, y + h, x + w + t, y + h], [x + w, y + h, x + w, y + h + t]], ...cut },
      ...scissors(x + w * .25, y, false)
    ];
    const note = { anchor: .5, fill: CUT, layer: 'waste' };
    if (p.left) out.push(text(`${p.left.code} üstüne gelir`, 2.6, x - 1.8, y + h / 2, { ...note, turn: -90 }));
    if (p.up) out.push(text(`${p.up.code} üstüne gelir`, 2.6, x + w - 5, y - 1.8, { ...note, anchor: 1 })); // clear of the page title
    out.push(...tag(p.code, 3.6, x + 2.2, y + 5, { fill: INK, layer: 'guide' }));
    return out;
  }

  /* One piece with its part of the artwork, its corner at (0, 0). */
  function piece(p, layout, g, state) {
    const clip = [p.x, p.y, p.w, p.h];
    const items = [{ clip, items: artwork(layout, state.ink, [p.x, p.y, p.x + p.w, p.y + p.h]), layer: 'art' }];
    // The outer edge of the finished plate. Nested pieces are cut close to the letters anyway.
    if (state.guides && !g.nested) items.push({ clip, items: [shape(box(0, 0, layout.W, layout.H), { stroke: '#8b9992', width: .2, dash: [1, 1.4] })], layer: 'guide' });
    if (state.guides) items.push(...joins(p, g));
    if (g.nested) items.push(...outline(p)); // without an outline there would be nothing to cut along
    else if (state.guides) items.push(...trimLines(p, g));
    return move(items, -p.x, -p.y);
  }

  /* Page number, scale check and, when there is room, the assembly plan. */
  function furniture(s, layout, g, state) {
    const { margin: m, paperW, paperH } = g, items = [], only = s.pieces[0];
    if (!state.guides) return items;
    const y = m >= 6 ? m - 2.2 : m + 5, x = m + 2, layer = 'guide';
    let right = x;
    if (!g.nested) {
      items.push(...tag(only.code, 5, x, y, { fill: INK, layer }));
      right = P.bounds(items[1].path)[2] + 2;
    }
    if (!g.nested || m >= 6) items.push(...tag(`${g.nested ? 'Sayfa ' : ''}${s.index + 1}/${g.total} · ${layout.title}`, 2.8, right, y, { layer, max: paperW / 2 - right - 32 }));
    if (s.index === 0 && !hasCover(g, state)) {
      const ry = m >= 6 ? paperH - m + 4 : paperH - m - 3;
      items.push(ruler(m, ry, 100), text('100 mm: cetvelle ölç', 2.8, m + 102.5, ry, { layer }));
    }
    if (guideSheet(g, state) === s.index) items.push(...guide(m, s.bottom + 10, layout, g));
    return items;
  }

  /* A whole A4 page. */
  function sheet(s, layout, g, state) {
    return [...s.pieces.flatMap(p => move(piece(p, layout, g, state), p.px, p.py)), ...furniture(s, layout, g, state)];
  }

  /* ---------- cover: plan, scale check, steps ---------- */

  /* The plan goes into spare room on a nested page if there is any; a page of its
     own is only worth it when the job already takes several. */
  const GUIDE = 36;
  const guideSheet = (g, state) => {
    if (!state.cover || !g.nested || g.pieces.length < 2) return -1;
    const s = g.sheets.findLast(q => q.bottom + 10 + GUIDE <= g.paperH - g.margin);
    return s ? s.index : -1;
  };
  const hasCover = (g, state) => state.cover && g.total > 1 && guideSheet(g, state) < 0;

  /* Every piece as it lies in the finished plate, scaled into a rectangle. */
  function overview(layout, g, x, y, w, h) {
    const box0 = g.pieces.reduce((b, p) => [Math.min(b[0], p.x), Math.min(b[1], p.y), Math.max(b[2], p.x + p.w), Math.max(b[3], p.y + p.h)], [Infinity, Infinity, -Infinity, -Infinity]);
    const s = Math.min(w / (box0[2] - box0[0]), h / (box0[3] - box0[1]));
    const ox = x + (w - (box0[2] - box0[0]) * s) / 2 - box0[0] * s, oy = y + (h - (box0[3] - box0[1]) * s) / 2 - box0[1] * s;
    const items = artwork(layout, 'solid').map(i => ({ ...i, k: i.k * s, dx: i.dx * s + ox, dy: i.dy * s + oy, fill: '#b9c3bd' }));
    for (const p of g.pieces) {
      const size = Math.max(2.2, Math.min(8, Math.min(p.w, p.h) * s / 4));
      items.push(shape(box(ox + p.x * s, oy + p.y * s, p.w * s, p.h * s), { stroke: INK, width: .25 }));
      items.push(text(p.code, size, ox + (p.x + (p.left ? g.overlap : 0)) * s + 1, oy + (p.y + (p.up ? g.overlap : 0)) * s + size * .95, { fill: INK }));
    }
    return items;
  }

  function guide(x, y, layout, g) {
    const w = g.cellW, wide = w > 230, items = [];
    const steps = ['Parçaları kırmızı çizgiden kes.', g.rows > 1 ? 'Her parçayı solundakinin ve üstündekinin üstüne koy:' : 'Her parçayı solundakinin üstüne koy:',
      'kesik kenar mavi kesikli çizgiye, hedefler üst üste.', 'Bantla. Sonra harflerin içini kes; köprülere dokunma.'];
    const rows = [1, 2, 0, 3], size = wide ? 3.5 : 3, gap = wide ? 6.4 : 5.8;
    steps.forEach((t, i) => {
      if (rows[i]) items.push(text(String(rows[i]), size + .8, x, y + 5 + i * gap, { fill: CUT, layer: 'guide' }));
      items.push(text(t, size, x + 6, y + 5 + i * gap, { fill: INK, layer: 'guide' }));
    });
    const left = x + (wide ? 112 : 92);
    return [...items, ...overview(layout, g, left, y, x + w - left, GUIDE - 8).map(i => ({ ...i, layer: 'guide' }))];
  }

  function cover(layout, g, state) {
    const { paperW, paperH } = g, pad = Math.max(14, g.margin + 4), wide = paperW - 2 * pad, items = [];
    const { format } = S.layout, unit = state.unit, name = unit === 'in' ? 'inç' : unit;
    items.push(text(layout.title, 9, pad, pad + 8, { fill: INK, max: wide }));
    items.push(text(`${format(layout.W, unit, 1)} × ${format(layout.H, unit, 1)} ${name} · harf ${format(layout.cap, 'mm', 1)} mm · ${g.total} sayfa · bindirme ${format(g.overlap, 'mm')} mm`, 3.8, pad, pad + 15.5, { max: wide }));

    // Scale check: both directions, because printers can stretch one of them.
    const ry = pad + 34;
    items.push(ruler(pad + 6, ry, 100), ruler(pad + 6, ry, 50, true));
    items.push(text('Önce ölç: yatay çizgi 100 mm, dikey çizgi 50 mm.', 3.8, pad + 10, ry + 8, { fill: INK, max: wide - 10 }));
    items.push(text('Tutmuyorsa yazdırma ölçeğini %100 (gerçek boyut) yap ve yeniden bas.', 3.4, pad + 10, ry + 13.5, { max: wide - 10 }));

    const steps = [
      g.nested ? 'Parçaları kırmızı çizgiden kes.' : 'Kırmızı düz çizgiden kes. Taralı şerit atılır.',
      'Kesik kenarı komşu parçadaki mavi kesikli çizgiye oturt; hedefler üst üste gelsin.',
      'Önce her satırı soldan sağa bantla, sonra satırları yukarıdan aşağıya birleştir.',
      'Harflerin içini kes. Köprüleri kesme, ortadaki parçaları onlar tutar.'
    ];
    // Portrait: steps under the plan. Landscape: beside the scale check, so the plan gets the width.
    const flat = paperW > paperH, gap = flat ? 7.5 : 6.4, size = flat ? 3.3 : 3.6;
    const sx = flat ? pad + 120 : pad, sy = flat ? ry + 26 : paperH - pad - steps.length * gap + 3;
    steps.forEach((s, i) => items.push(
      text(String(i + 1), 4.4, sx, sy + i * gap, { fill: CUT }),
      text(s, size, sx + 6, sy + i * gap, { fill: INK, max: paperW - pad - sx - 6 })
    ));

    // The plan: every sheet as it lies in the finished plate.
    const top = ry + 60, boxH = (flat ? paperH - pad : sy - 10) - top;
    items.push(...overview(layout, g, pad, top, wide, boxH));
    return items;
  }

  S.sheets = { sheet, piece, furniture, cover, hasCover, artwork, box, INK, CUT, JOIN };
})(globalThis.Stencil = globalThis.Stencil || {});
