'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./load.js');
const { layout: L, fonts, path: P } = S;

const near = (a, b, tolerance = 1e-6, message = '') => assert.ok(Math.abs(a - b) <= tolerance, `${message} ${a} ≉ ${b}`);
const make = (over = {}) => {
  const state = L.sanitize({ ...L.DEFAULTS, ...over });
  const layout = L.fit(state, fonts.face(state.font, state.weight));
  return { state, layout, plan: L.plan(state, layout) };
};
const ink = layout => [0, 1].map(k => Math.min(...layout.glyphs.map(g => g.box[k]))).concat([2, 3].map(k => Math.max(...layout.glyphs.map(g => g.box[k]))));

/* ---------- settings ---------- */

test('sanitize clamps numbers, rejects unknown choices and fills gaps', () => {
  const s = L.sanitize({ width: -5, height: 'abc', overlap: 9999, unit: 'ft', weight: '700', text: 42, guides: 'yes', margin: null, font: '../x' });
  assert.deepEqual([s.width, s.height, s.overlap, s.unit, s.weight, s.text, s.guides, s.margin, s.font],
    [1, 120, 100, 'cm', 700, L.DEFAULTS.text, true, 10, 'blackops']);
  assert.deepEqual(L.sanitize(null), { ...L.DEFAULTS });
});

test('drafts from version 2 carry over', () => {
  const { state, spacingMm } = L.migrate({
    v: 2, text: 'ESKİ\nTASLAK', lineMode: 'single', font: 'stardos', width: 300, height: 60, textInset: 8, letterSpacing: 3,
    orientation: 'landscape', pageMargin: 12, overlap: 20, inkMode: 'outline', showGuides: false, showLabels: false, showOverlap: false, includeMap: false
  });
  assert.deepEqual([state.text, state.font, state.width, state.inset, state.margin, state.overlap, state.ink, state.orientation, state.guides, state.cover],
    ['ESKİ TASLAK', 'stardos', 300, 8, 12, 20, 'outline', 'landscape', false, false]);
  assert.equal(spacingMm, 3);
  assert.equal(L.migrate({ v: 2, text: 'A\nB', lineMode: 'multi' }).state.text, 'A\nB');
  assert.equal(L.migrate({ overlap: 10 }).state.overlap, 15, 'the first release defaulted to 10');
  assert.equal(L.migrate({ v: 2, overlap: 10 }).state.overlap, 10);
  assert.equal(L.migrate({ v: 3, letterSpacing: 7 }).state.letterSpacing, 7);
});

test('numbers read and print the Turkish way', () => {
  assert.equal(L.parseNumber('12,5'), 12.5);
  assert.equal(L.parseNumber(' 12.5 '), 12.5);
  assert.equal(L.parseNumber('12,'), 12);
  for (const bad of ['', '-', 'abc', '1 2', '1,2,3']) assert.ok(Number.isNaN(L.parseNumber(bad)), bad);
  assert.equal(L.format(125, 'cm'), '12,5');
  assert.equal(L.format(254, 'in'), '10');
  assert.equal(L.format(12.4, 'in'), '0,4882');
});

/* ---------- fitting ---------- */

test('lettering fills the plate and stays inside the inset', () => {
  for (const align of ['left', 'center', 'right']) for (const font of fonts.list.map(f => f.id)) {
    const { layout } = make({ text: 'AVT\nğj', align, font, width: 400, height: 90, inset: 7 });
    const [x0, y0, x1, y1] = ink(layout);
    assert.ok(x0 >= 7 - 1e-6 && x1 <= 393 + 1e-6 && y0 >= 7 - 1e-6 && y1 <= 83 + 1e-6, font);
    near(Math.min(x1 - x0 - 386, y1 - y0 - 76) === 0 ? 0 : Math.max(x1 - x0 - 386, y1 - y0 - 76), 0, 1e-6, 'one side is full');
    if (align === 'left') near(x0, 7);
    if (align === 'right') near(x1, 393);
  }
});

test('size can be given as letter height', () => {
  const { layout } = make({ text: 'HAN', sizeBy: 'letter', letterHeight: 80, inset: 5 });
  const h = layout.glyphs[0].box;
  near(h[3] - h[1], 80, 1e-6, 'a flat capital is exactly that tall');
  near(layout.cap, 80);
  const [x0, y0, x1, y1] = ink(layout);
  near(layout.W, x1 - x0 + 10); near(layout.H, y1 - y0 + 10);
});

test('kerning and letter spacing move letters', () => {
  const gap = over => { const g = make({ text: 'AV', sizeBy: 'letter', ...over }).layout.glyphs; return g[1].box[0] - g[0].box[2]; };
  assert.ok(fonts.face('blackops').kern('A', 'V') < 0);
  near(gap({ letterSpacing: 10 }) - gap({}), 10, 1e-6, '10 % of a 100 mm letter');
});

test('blank lines keep their height; blank text is reported', () => {
  const y = text => { const g = make({ text, sizeBy: 'letter' }).layout.glyphs; return g[g.length - 1].dy - g[0].dy; };
  near(y('A\n\nB'), 2 * y('A\nB'));
  const { layout, plan } = make({ text: ' \n\t' });
  assert.equal(layout.empty, true);
  assert.deepEqual(L.problems(layout, plan), { art: 'empty', paper: 'empty' });
});

test('conditions that would spoil the result are named', () => {
  const code = over => { const { layout, plan } = make(over); return L.problems(layout, plan); };
  assert.deepEqual(code({}), { art: '', paper: '' });
  assert.equal(code({ text: 'AЖ' }).art, 'missing');
  assert.equal(code({ inset: 60 }).art, 'inset');
  assert.deepEqual(code({ margin: 50, overlap: 100, width: 5000, height: 2000 }).art, '');
  assert.equal(L.problems({ missing: [], glyphs: [] }, { invalid: true }).paper, 'margins');
  assert.deepEqual(code({ width: 100000, height: 100000 }), { art: '', paper: 'tooMany' }, 'a single cutting path is still fine');
});

/* ---------- sheets ---------- */

test('codes continue after Z', () => {
  assert.deepEqual([L.code(0, 0), L.code(1, 2), L.code(25, 0), L.code(26, 0), L.code(27, 9)], ['A1', 'B3', 'Z1', 'AA1', 'AB10']);
});

test('a design that fits one page gets one centred page', () => {
  const { plan } = make({ text: 'A', width: 150, height: 100, orientation: 'portrait' });
  assert.equal(plan.total, 1);
  assert.equal(plan.nested, false);
  near(plan.pieces[0].x, (150 - 190) / 2); near(plan.pieces[0].y, (100 - 277) / 2);
});

test('orientation is chosen for the fewest sheets, or obeyed', () => {
  assert.deepEqual(['auto', 'portrait', 'landscape'].map(orientation => {
    const { plan } = make({ orientation, nest: false });
    return [plan.orientation, plan.cols, plan.rows];
  }), [['landscape', 3, 1], ['portrait', 4, 1], ['landscape', 3, 1]]);
});

test('a long name becomes strips on one page instead of three pages', () => {
  const { layout, plan } = make();
  assert.equal(plan.nested, true);
  assert.deepEqual([plan.total, plan.fullTotal, plan.pieces.length], [1, 3, 3]);
  const [a, b, c] = plan.pieces;
  assert.ok(a.py + a.h < b.py && b.py + b.h < c.py, 'stacked');
  for (const p of [b, c]) {
    assert.ok(!layout.glyphs.some(g => g.box[0] < p.x && g.box[2] > p.x), `the seam of ${p.code} runs between letters`);
  }
  assert.equal(make({ nest: false }).plan.total, 3);
  assert.equal(make({ nest: false }).plan.nestTotal, 1, 'and says what nesting would save');
});

test('nesting is not used when it saves nothing', () => {
  const { plan } = make({ text: 'A', width: 180, height: 270 });
  assert.equal(plan.nested, false);
});

test('short lines get no paper beyond their last letter', () => {
  const { plan } = make({ text: 'ADVANTAGE SPRING\nOK', sizeBy: 'letter', letterHeight: 90 });
  const rows = [0, 1].map(r => plan.pieces.filter(p => p.row === r).length);
  if (plan.nested && plan.rows === 2) assert.ok(rows[1] < rows[0]);
});

/* A small deterministic generator, so a failure can be repeated. */
function random(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }

test('for any settings every letter is printed and the pieces fit together', () => {
  const next = random(20261223), pick = list => list[Math.floor(next() * list.length)];
  let nested = 0;
  for (let n = 0; n < 400; n++) {
    const over = {
      text: pick(['ADVANTAGE SPRING', 'İSTANBUL', 'M/T ADVANTAGE SPRING\nİSTANBUL', 'A', 'ON\nBİR\nGEMİ ADI', 'I                    I', '12']),
      font: pick(['blackops', 'bigshoulders', 'emblema']), align: pick(['left', 'center', 'right']), sizeBy: pick(['box', 'letter']),
      width: 60 + next() * 1500, height: 40 + next() * 600, letterHeight: 15 + next() * 250, lineSpacing: 80 + next() * 80,
      orientation: pick(['auto', 'portrait', 'landscape']), margin: next() * 25, overlap: pick([0, 4, 15, 30]), nest: next() > .3, inset: next() * 10
    };
    const { layout, plan: g, state } = make(over), say = JSON.stringify(over);
    if (g.tooMany) continue;
    if (g.nested) nested++;
    assert.ok(g.total <= g.fullTotal, say);
    assert.equal(g.sheets.length, g.total, say);
    assert.equal(new Set(g.pieces.map(p => p.code)).size, g.pieces.length, say);

    // Every piece lies on its page's printable area, clear of the others.
    for (const p of g.pieces) {
      assert.ok(p.px >= g.margin - 1e-6 && p.py >= g.margin - 1e-6 && p.px + p.w <= g.paperW - g.margin + 1e-6 && p.py + p.h <= g.paperH - g.margin + 1e-6, `${p.code} off the page ${say}`);
      for (const q of g.sheets[p.sheet].pieces) {
        assert.ok(p === q || p.px + p.w <= q.px + 1e-6 || q.px + q.w <= p.px + 1e-6 || p.py + p.h <= q.py + 1e-6 || q.py + q.h <= p.py + 1e-6, `${p.code} and ${q.code} collide ${say}`);
      }
      // Neighbours share at least the overlap.
      if (p.right) assert.ok(p.right.x > p.x && p.x + p.w - p.right.x >= state.overlap - 1e-6, `${p.code} → ${p.right.code} ${say}`);
      if (p.down) assert.ok(p.down.y > p.y && p.y + p.h - p.down.y >= state.overlap - 1e-6, `${p.code} ↓ ${p.down.code} ${say}`);
    }
    // Every letter is covered: sample points across its box.
    for (const { char, box } of layout.glyphs) for (const u of [0, .25, .5, .75, 1]) for (const v of [0, .5, 1]) {
      const x = box[0] + (box[2] - box[0]) * u, y = box[1] + (box[3] - box[1]) * v;
      assert.ok(g.pieces.some(p => x >= p.x - 1e-6 && x <= p.x + p.w + 1e-6 && y >= p.y - 1e-6 && y <= p.y + p.h + 1e-6), `${char} is cut off ${say}`);
    }
  }
  assert.ok(nested > 60, `nesting was exercised (${nested})`);
});

test('alignment targets fall on the same spot of both neighbours', () => {
  const centres = (p, g, layout, state, color) => {
    const found = new Set();
    const walk = items => items.forEach(i => {
      if (i.clip) return walk(i.items);
      if (!i.path || i.stroke !== color || i.path.length !== 1 || i.path[0].length !== 4 || i.path[0][0].length !== 8) return;
      const b = P.bounds(i.path);
      found.add([(b[0] + b[2]) / 2 + i.dx + p.x, (b[1] + b[3]) / 2 + i.dy + p.y].map(v => v.toFixed(3)).join(','));
    });
    walk(S.sheets.piece(p, layout, g, state));
    return found;
  };
  for (const over of [{}, { nest: false }, { text: 'ADVANTAGE\nSPRING', width: 900, height: 420 }, { text: 'UZUN SATIR\nAZ', sizeBy: 'letter', letterHeight: 110, align: 'left' }]) {
    const { state, layout, plan: g } = make(over), red = new Set(), blue = new Set();
    for (const p of g.pieces) {
      centres(p, g, layout, state, S.sheets.CUT).forEach(c => red.add(c));
      centres(p, g, layout, state, S.sheets.JOIN).forEach(c => blue.add(c));
    }
    assert.ok(blue.size >= 2, JSON.stringify(over));
    assert.deepEqual([...red].sort(), [...blue].sort(), JSON.stringify(over));
  }
});
