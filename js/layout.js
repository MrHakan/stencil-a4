/* From settings to geometry: fits the text, then splits it over A4 sheets.
   All lengths are millimetres. No DOM. */
(function (S) {
  'use strict';

  const MM_PER = { mm: 1, cm: 10, in: 25.4 };
  const MAX_SHEETS = 240;
  const A4 = { portrait: [210, 297], landscape: [297, 210] };

  const DEFAULTS = Object.freeze({
    text: 'ADVANTAGE SPRING', font: 'blackops', weight: 400, align: 'center',
    sizeBy: 'box', width: 600, height: 120, letterHeight: 100, unit: 'cm',
    inset: 5, letterSpacing: 0, lineSpacing: 100,
    bridges: true, bridgeWidth: 7,
    nest: true, orientation: 'auto', margin: 10, overlap: 15,
    ink: 'solid', guides: true, cover: true
  });
  const LIMITS = {
    width: [1, 100000], height: [1, 100000], letterHeight: [1, 10000], inset: [0, 500],
    letterSpacing: [-10, 60], lineSpacing: [80, 200], bridgeWidth: [2, 20],
    margin: [0, 50], overlap: [0, 100]
  };
  const CHOICES = {
    weight: [400, 700], align: ['left', 'center', 'right'], sizeBy: ['box', 'letter'], unit: ['mm', 'cm', 'in'],
    orientation: ['auto', 'portrait', 'landscape'], ink: ['solid', 'light', 'outline']
  };
  const FLAGS = ['bridges', 'nest', 'guides', 'cover'];

  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

  /* Any stored or typed value set becomes a valid one. */
  function sanitize(input) {
    const src = input && typeof input === 'object' ? input : {}, out = Object.assign({}, DEFAULTS);
    if (typeof src.text === 'string') out.text = src.text.replace(/\r\n?/g, '\n').slice(0, 500);
    if (typeof src.font === 'string' && /^[a-z0-9]{1,32}$/.test(src.font)) out.font = src.font;
    for (const [key, [lo, hi]] of Object.entries(LIMITS)) {
      const n = src[key] === null || src[key] === '' ? NaN : Number(src[key]);
      if (Number.isFinite(n)) out[key] = clamp(n, lo, hi);
    }
    for (const [key, list] of Object.entries(CHOICES)) {
      const v = key === 'weight' ? Number(src[key]) : src[key];
      if (list.includes(v)) out[key] = v;
    }
    for (const key of FLAGS) if (typeof src[key] === 'boolean') out[key] = src[key];
    return out;
  }

  /* Drafts saved by version 2 and earlier. Letter spacing used to be millimetres;
     it is returned separately because converting it needs the letter height. */
  function migrate(saved) {
    if (!saved || typeof saved !== 'object') return { state: sanitize(null), spacingMm: 0 };
    if (saved.v >= 3) return { state: sanitize(saved), spacingMm: 0 };
    const old = Object.assign({}, saved);
    if (!old.v && old.overlap === 10) delete old.overlap; // the default of the first release
    if (typeof old.text === 'string' && old.lineMode !== 'multi') old.text = old.text.replace(/[\r\n]+/g, ' ').trim();
    const flag = keys => keys.some(k => old[k] !== false);
    return {
      state: sanitize(Object.assign({}, old, {
        font: old.font === 'usaaf' ? 'custom' : old.font, // falls back when no font was uploaded
        inset: old.textInset, margin: old.pageMargin, ink: old.inkMode, letterSpacing: 0,
        guides: flag(['showLabels', 'showGuides', 'showOverlap']), cover: flag(['includeMap'])
      })),
      spacingMm: Number(old.letterSpacing) || 0
    };
  }

  /* Places every letter. Everything is linear in the font size, so one pass at
     size 1 gives the largest size that fits. Returned glyph boxes are actual ink. */
  function fit(state, face) {
    const { upm, cap } = face, track = state.letterSpacing / 100 * cap;
    const [up, down] = face.extent, pitch = (up + down) * state.lineSpacing / 100;
    const width = state.bridges ? Math.round(cap * state.bridgeWidth / 100) : 0;
    const missing = new Set(), built = new Set(), bridged = new Set(), loose = new Set();

    const lines = state.text.split('\n').map((text, row) => {
      const glyphs = [];
      let pen = 0, last = null, left = Infinity, right = -Infinity;
      for (const char of Array.from(text)) {
        const glyph = face.plate(char, width);
        if (!glyph) { if (/\S/.test(char)) missing.add(char); else pen += .3 * upm; last = null; continue; }
        if (last) pen += face.kern(last, char);
        if (glyph.box) {
          glyphs.push({ char, x: pen, y: row * pitch, glyph });
          left = Math.min(left, pen + glyph.box[0]); right = Math.max(right, pen + glyph.box[2]);
          if (glyph.built) built.add(char);
          if (glyph.loose) loose.add(char); else if (glyph.islands) bridged.add(char);
        }
        pen += glyph.advance + track; last = char;
      }
      return { text, glyphs, left, right };
    });
    const all = lines.flatMap(l => l.glyphs);
    const notes = { missing: [...missing], built: [...built], bridged: [...bridged], loose: [...loose] };
    const byLetter = state.sizeBy === 'letter';
    const title = state.text.replace(/\s+/g, ' ').trim();
    const result = Object.assign({ title, W: state.width, H: state.height, k: 0, cap: 0, bridge: 0, glyphs: [], empty: !all.length, noRoom: false }, notes);
    if (byLetter && !all.length) return Object.assign(result, { W: 2 * state.inset + 1, H: 2 * state.inset + 1 });

    let innerW = state.width - 2 * state.inset, innerH = state.height - 2 * state.inset;
    if (!all.length) return result;
    const inked = lines.filter(l => l.glyphs.length);
    const wide = Math.max(...inked.map(l => l.right - l.left));
    const top = Math.min(...all.map(g => g.y + g.glyph.box[1])), bottom = Math.max(...all.map(g => g.y + g.glyph.box[3]));
    if (byLetter) {
      result.k = state.letterHeight / cap;
      innerW = wide * result.k; innerH = (bottom - top) * result.k;
      result.W = innerW + 2 * state.inset; result.H = innerH + 2 * state.inset;
    } else {
      if (innerW <= 0 || innerH <= 0) { result.noRoom = true; return result; }
      result.k = Math.min(innerW / wide, innerH / (bottom - top));
    }
    const k = result.k, share = { left: 0, center: .5, right: 1 }[state.align];
    const y0 = state.inset + (innerH - (bottom - top) * k) / 2 - top * k;
    for (const line of inked) {
      const x0 = state.inset + (innerW - (line.right - line.left) * k) * share - line.left * k;
      for (const { char, x, y, glyph } of line.glyphs) {
        const dx = x0 + x * k, dy = y0 + y * k, b = glyph.box;
        result.glyphs.push({ char, contours: glyph.contours, k, dx, dy, box: [b[0] * k + dx, b[1] * k + dy, b[2] * k + dx, b[3] * k + dy] });
      }
    }
    result.cap = cap * k;
    result.bridge = width * k;
    return result;
  }

  /* A..Z, AA, AB... like a spreadsheet; sheet B3 is row 2, column 3. */
  function rowName(index) {
    let name = '';
    for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
    return name;
  }
  const code = (row, col) => rowName(row) + (col + 1);


  /* ---------- cutting the design into pieces ---------- */

  /* Start positions of pieces no longer than `max` that cover lo..hi, neighbours
     sharing `overlap`. A piece's start is where its cut edge will lie on the
     finished plate, so of all possible positions this picks those that run
     between letters, then those that keep the pieces even.
     blocks: [from, to] of every letter along this axis. */
  function seams(lo, hi, max, overlap, blocks, even) {
    const step = max - overlap, n = countPieces(hi - lo, max, overlap);
    if (n === 1) return [lo];
    const slack = lo + (n - 1) * step + max - hi, least = Math.max(overlap * 1.5, step * .25);
    const ideal = i => even ? even(i) : lo + i * (hi - lo - overlap) / n;
    let row = [{ at: lo, cost: 0, from: null }];
    for (let i = 1; i < n; i++) {
      const b = lo + i * step, a = b - slack, near = blocks.filter(q => q[1] > a && q[0] < b);
      const spots = new Set([S.layout.clamp(ideal(i), a, b)]);
      const count = Math.min(48, Math.ceil(slack));
      for (let k = 0; k <= count; k++) spots.add(a + slack * k / Math.max(1, count));
      const ends = near.map(q => q[1]).sort((p, q) => p - q);
      for (const end of ends) { // the middle of the gap after each letter
        const next = Math.min(...near.filter(q => q[0] > end).map(q => q[0]));
        if (next < Infinity && (end + next) / 2 > a && (end + next) / 2 < b) spots.add((end + next) / 2);
      }
      const following = [];
      for (const at of spots) {
        let cost = Math.abs(at - ideal(i)) / step * .3;
        for (const [from, to] of near) {
          if (at > from && at < to) cost += 1;
          else if (at > from - 1 && at < to + 1) cost += .2;
        }
        let best = null;
        for (const prev of row) {
          const gap = at - prev.at;
          if (gap <= step + 1e-6 && gap >= least && (!best || prev.cost < best.cost)) best = prev;
        }
        if (best) following.push({ at, cost: cost + best.cost, from: best });
      }
      if (!following.length) return Array.from({ length: n }, (_, k) => Math.max(lo, hi - max - (n - 1 - k) * step));
      row = following;
    }
    const starts = [];
    for (let at = row.reduce((m, q) => q.cost < m.cost ? q : m); at; at = at.from) starts.unshift(at.at);
    return starts;
  }
  const countPieces = (size, max, overlap) => Math.max(1, Math.ceil((size - max - 1e-6) / (max - overlap)) + 1);

  function paper(state, orientation) {
    const [paperW, paperH] = A4[orientation], m = state.margin, o = state.overlap;
    const cellW = paperW - 2 * m, cellH = paperH - 2 * m;
    return { orientation, paperW, paperH, margin: m, overlap: o, cellW, cellH, invalid: cellW <= 0 || cellH <= 0 || o >= Math.min(cellW, cellH) };
  }
  const orientations = state => state.orientation === 'auto' ? ['portrait', 'landscape'] : [state.orientation];

  /* Pieces from their start and end positions. */
  function makePieces(xs, ys, endX, endY) {
    return ys.flatMap((y, row) => xs.map((x, col) => ({ row, col, code: code(row, col), x, y, w: endX(col) - x, h: endY(row) - y })));
  }
  /* Tells every piece who lies next to it. Neighbours share a strip of the design. */
  function link(pieces) {
    const at = new Map(pieces.map(p => [p.code, p]));
    pieces.forEach((p, index) => {
      const near = (dr, dc) => p.row + dr >= 0 && p.col + dc >= 0 && at.get(code(p.row + dr, p.col + dc)) || null;
      Object.assign(p, { index, left: near(0, -1), right: near(0, 1), up: near(-1, 0), down: near(1, 0) });
    });
    return pieces;
  }

  /* One piece per sheet, as large as the printer allows. Fewest cuts. */
  function fullSheets(state, layout) {
    const { W, H } = layout;
    const g = orientations(state).map(o => {
      const p = paper(state, o), cols = p.invalid ? 1 : countPieces(W, p.cellW, p.overlap), rows = p.invalid ? 1 : countPieces(H, p.cellH, p.overlap);
      return { ...p, cols, rows, total: cols * rows, joins: (cols - 1) * rows + (rows - 1) * cols };
    }).sort((a, b) => a.invalid - b.invalid || a.total - b.total || a.joins - b.joins || (W > H ? -1 : 1) * (a.paperW - b.paperW))[0];
    Object.assign(g, { nested: false, pieces: [], sheets: [], tooMany: g.total > MAX_SHEETS });
    if (g.invalid || g.tooMany) return g;
    // Spare paper goes evenly around the design, as a border on every side.
    const starts = (size, cell, n, axis) => {
      const step = cell - g.overlap, spare = (n - 1) * step + cell - size;
      const list = seams(0, size, cell, g.overlap, layout.glyphs.map(q => [q.box[axis], q.box[axis + 2]]), i => i * step - spare / 2);
      list[0] = n === 1 ? -spare / 2 : -Math.min(list[n - 1] + cell - size, step - list[1]);
      return list;
    };
    const xs = starts(W, g.cellW, g.cols, 0), ys = starts(H, g.cellH, g.rows, 1);
    g.pieces = link(makePieces(xs, ys, c => xs[c] + g.cellW, r => ys[r] + g.cellH));
    g.sheets = g.pieces.map(p => {
      Object.assign(p, { sheet: p.index, px: g.margin, py: g.margin });
      return { index: p.index, name: p.code, slot: [p.col, p.row], pieces: [p], bottom: g.margin + p.h };
    });
    return g;
  }

  /* Several smaller pieces per sheet, cut out along their outline. Prints only the
     band around the lettering, so a long name becomes a few strips on one page.
     Tries the ways of dividing a page and weighs paper against extra cutting. */
  const GUTTER = 7;
  function nestedSheets(state, layout) {
    if (layout.empty || layout.noRoom) return null;
    const o = state.overlap, ink = inkBox(layout.glyphs), options = new Map();
    for (const orientation of orientations(state)) {
      const p = paper(state, orientation);
      if (p.invalid) continue;
      for (const border of [12, 10, 8]) for (let across = 1; across <= 3; across++) for (let down = 1; down <= 10; down++) {
        const maxW = (p.cellW - (across - 1) * GUTTER) / across, maxH = (p.cellH - (down - 1) * GUTTER) / down;
        if (maxW < o * 2 + 30 || maxH < o + 25) continue;
        const cols = countPieces(ink[2] - ink[0] + 2 * border, maxW, o), rows = countPieces(ink[3] - ink[1] + 2 * border, maxH, o);
        const cost = Math.ceil(cols * rows / (across * down)) + cols * rows * .2 - border * .001;
        const key = orientation + rows;
        if (!options.has(key) || cost < options.get(key).cost - 1e-9) options.set(key, { p, border, maxW, maxH, cost });
      }
    }
    // The estimate ranks them; the real layout, which drops blank pieces, decides.
    let best = null;
    for (const option of [...options.values()].sort((a, b) => a.cost - b.cost).slice(0, 8)) {
      const g = nest(layout, option, ink, o);
      const split = g.pieces.reduce((n, p) => n + layout.glyphs.filter(({ box: b }) => (p.left && b[0] < p.x && b[2] > p.x && b[1] < p.y + p.h && b[3] > p.y)
        || (p.up && b[1] < p.y && b[3] > p.y && b[0] < p.x + p.w && b[2] > p.x)).length, 0);
      const cost = g.total + g.pieces.length * .2 + split * .02 - option.border * .001;
      if (!best || cost < best.cost) best = Object.assign(g, { cost });
    }
    return best && best.total <= MAX_SHEETS ? best : null;
  }
  const inkBox = glyphs => [0, 1].map(k => Math.min(...glyphs.map(q => q.box[k]))).concat([2, 3].map(k => Math.max(...glyphs.map(q => q.box[k]))));

  function nest(layout, { p, border, maxW, maxH }, ink, o) {
    const g = layout.glyphs, box = [ink[0] - border, ink[1] - border, ink[2] + border, ink[3] + border];
    const xs = seams(box[0], box[2], maxW, o, g.map(q => [q.box[0], q.box[2]])), ys = seams(box[1], box[3], maxH, o, g.map(q => [q.box[1], q.box[3]]));
    const grid = makePieces(xs, ys, c => c + 1 < xs.length ? xs[c + 1] + o : box[2], r => r + 1 < ys.length ? ys[r + 1] + o : box[3]);

    // Short lines need no paper beyond their last letter.
    const pieces = link(ys.flatMap((y, row) => {
      const line = grid.filter(q => q.row === row);
      const inside = g.filter(q => q.box[3] > y && q.box[1] < y + line[0].h);
      if (!inside.length) return line;
      const [from, , to] = inkBox(inside), kept = line.slice();
      // An end piece goes when its neighbour already holds all of its lettering.
      while (kept.length > 1 && kept[1].x <= from - 3) kept.shift();
      while (kept.length > 1 && kept[kept.length - 2].x + kept[kept.length - 2].w >= to + 3) kept.pop();
      const first = kept[0], last = kept[kept.length - 1], start = Math.max(first.x, from - border), end = Math.min(last.x + last.w, to + border);
      first.w += first.x - start; first.x = start;
      last.w = end - last.x;
      return kept;
    }));

    // Shelves: left to right, then the next shelf, then the next sheet.
    const sheets = [];
    let x = 0, y = 0, shelf = 0;
    for (const piece of pieces) {
      if (x && x + piece.w > p.cellW + 1e-6) { x = 0; y += shelf + GUTTER; shelf = 0; }
      if (!sheets.length || y + piece.h > p.cellH + 1e-6) { sheets.push({ index: sheets.length, pieces: [] }); x = y = shelf = 0; }
      const sheet = sheets[sheets.length - 1];
      Object.assign(piece, { sheet: sheet.index, px: p.margin + x, py: p.margin + y });
      sheet.pieces.push(piece);
      x += piece.w + GUTTER; shelf = Math.max(shelf, piece.h);
      sheet.bottom = p.margin + y + shelf;
    }
    const line = Math.ceil(Math.sqrt(sheets.length * p.paperH / p.paperW * 1.6));
    for (const s of sheets) {
      s.name = s.pieces.length > 1 ? `${s.pieces[0].code}–${s.pieces[s.pieces.length - 1].code}` : s.pieces[0].code;
      s.slot = [s.index % line, Math.floor(s.index / line)];
    }
    return { ...p, nested: true, cols: xs.length, rows: ys.length, pieces, sheets, total: sheets.length, tooMany: false };
  }

  /* The sheets to print. Nesting is used only where it actually saves paper. */
  function plan(state, layout) {
    const full = fullSheets(state, layout), nested = full.total > 1 && !full.invalid ? nestedSheets(state, layout) : null;
    const saves = !!nested && nested.total < full.total;
    return Object.assign({}, state.nest && saves ? nested : full, { fullTotal: full.total, nestTotal: saves ? nested.total : full.total });
  }

  /* What stands between these settings and a correct result. Codes, not prose. */
  function problems(layout, g) {
    const art = layout.missing.length ? 'missing' : layout.empty ? 'empty' : layout.noRoom ? 'inset' : '';
    return { art, paper: art || (g.invalid ? 'margins' : g.tooMany ? 'tooMany' : '') };
  }

  /* Reads "12,5" as well as "12.5"; NaN when it is not a number yet. */
  const parseNumber = text => /^\s*-?(\d+([.,]\d*)?|[.,]\d+)\s*$/.test(text) ? Number(String(text).replace(',', '.')) : NaN;

  function format(mm, unit, places) {
    const p = 10 ** (places === undefined ? { mm: 2, cm: 3, in: 4 }[unit] : places);
    return String(Math.round(mm / MM_PER[unit] * p) / p).replace('.', ',');
  }

  S.layout = { MM_PER, MAX_SHEETS, DEFAULTS, LIMITS, sanitize, migrate, fit, plan, seams, code, problems, parseNumber, format, clamp };
})(globalThis.Stencil = globalThis.Stencil || {});
