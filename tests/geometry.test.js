'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./load.js');
const { path: P, plate, fonts } = S;

const near = (a, b, tolerance, message) => assert.ok(Math.abs(a - b) <= tolerance, `${message || ''} ${a} ≉ ${b}`);
const total = contours => contours.reduce((sum, c) => sum + P.area(c), 0);
/* A square ring: 100 x 100 with a 40 x 40 hole. */
const ring = P.parse('M0 0L100 0L100 100L0 100Z M30 30L30 70L70 70L70 30Z');

test('paths survive a round trip, relative and absolute', () => {
  const d = 'M10 20L40 20Q60 20 60 50C60 80 30 90 10 70Z';
  assert.equal(P.toSvg(P.parse(d)), d);
  assert.equal(P.toSvg(P.parse('m10 20h30q20 0 20 30c0 30-30 40-50 20z')), d);
  assert.equal(P.toSvg(P.parse('M0 0L10 0L10 10Z'), 2, 5, 1), 'M5 1L25 1L25 21Z');
});

test('bounds follow the curve, not its control points', () => {
  assert.deepEqual(P.bounds(P.parse('M0 0Q50 100 100 0Z')), [0, 0, 100, 50]);
  const [, y0, , y1] = P.bounds(P.parse('M0 0C0 100 100 -100 100 0Z'));
  near(y0, -y1, 1e-9);
  near(y1, 100 * Math.sqrt(3) / 6, 1e-9);
  assert.equal(P.bounds([]), null);
});

test('splitting a curve keeps its shape', () => {
  for (const seg of [[0, 0, 10, 20], [0, 0, 50, 90, 100, 0], [0, 0, 10, 80, 90, 80, 100, 0]]) {
    const [a, b] = P.split(seg, .3);
    near(P.at(a, 0, .5), P.at(seg, 0, .15), 1e-9);
    near(P.at(b, 1, .5), P.at(seg, 1, .65), 1e-9);
    assert.deepEqual(a.slice(-2), b.slice(0, 2));
  }
});

test('cutting a slot removes exactly the stroke it crosses', () => {
  const cut = P.subtractRect(ring, [45.01, -5, 55.01, 35]);
  assert.equal(cut.length, 1, 'hole and outside are now one contour');
  near(total(cut), total(ring) - 10 * 30, 1e-6);
  assert.equal(plate.islands(ring).length, 1);
  assert.equal(plate.islands(cut).length, 0);
});

test('a slot that misses the outline changes nothing', () => {
  assert.deepEqual(P.subtractRect(ring, [200, 200, 210, 210]), ring);
});

test('islands are found through overlapping contours', () => {
  // Four separate bars that only enclose the middle together.
  const bars = P.parse('M0 0L100 0L100 20L0 20Z M0 80L100 80L100 100L0 100Z M0 0L20 0L20 100L0 100Z M80 0L100 0L100 100L80 100Z');
  assert.equal(plate.islands(bars).length, 1);
  const { contours, islands, loose } = plate.bridge(bars, 8);
  assert.equal(islands, 1);
  assert.equal(loose, 0);
  assert.equal(plate.islands(contours).length, 0);
});

test('stacked islands share one line of bridges', () => {
  // An 8: two holes above each other, the lower one wider.
  const eight = P.parse('M0 0L100 0L100 200L0 200Z M35 30L35 90L65 90L65 30Z M20 110L20 170L80 170L80 110Z');
  const { contours, loose } = plate.bridge(eight, 10);
  assert.equal(loose, 0);
  near(total(eight) - total(contours), 10 * (30 + 20 + 30), 2, 'three strokes cut once each');
});

test('open shapes and glyphs without bridges are left untouched', () => {
  const bar = P.parse('M0 0L30 0L30 100L0 100Z');
  const result = plate.bridge(bar, 8);
  assert.equal(result.contours, bar);
  assert.equal(result.islands, 0);
  assert.equal(plate.bridge(ring, 0).loose, 1, 'width 0 only reports');
});

test('every letter and digit of every bundled font can be cut without losing a piece', () => {
  const chars = Array.from('ABCÇDEFGĞHIİJKLMNOÖPQRSŞTUÜVWXYZabcçdefgğhıijklmnoöpqrsştuüvwxyz0123456789&@%#');
  for (const id of [...fonts.list.map(f => f.id), 'nationalpark']) {
    for (const weight of Object.keys(fonts.byId.get(id).weights)) {
      const face = fonts.face(id, Number(weight));
      for (const c of chars) {
        const glyph = face.plate(c, Math.round(face.cap * .07));
        assert.ok(glyph && glyph.box, `${id} ${weight} draws ${c}`);
        assert.equal(glyph.loose, 0, `${id} ${weight} ${c} holds together`);
        const before = total(face.glyph(c).contours), after = total(glyph.contours);
        assert.ok(Math.abs(after) > Math.abs(before) * .55, `${id} ${weight} ${c} keeps its shape`);
      }
    }
  }
});

test('the interface font needs bridges, the stencil fonts do not', () => {
  const needs = (id, chars) => Array.from(chars).filter(c => fonts.face(id).plate(c, 40).islands).join('');
  assert.equal(needs('nationalpark', 'ABDOPQRST'), 'ABDOPQR');
  for (const { id } of fonts.list) assert.equal(needs(id, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'), '', id);
});

test('missing Turkish letters are built from the font’s own parts', () => {
  const face = fonts.face('stardos');
  assert.equal(face.lookup('Ğ'), null, 'the font itself has no Ğ');
  const [g, base] = [face.glyph('Ğ'), face.glyph('G')];
  assert.equal(g.built, true);
  assert.equal(g.advance, base.advance);
  assert.ok(g.box[1] < base.box[1] && g.box[3] === base.box[3], 'breve sits above');
  const s = face.glyph('Ş');
  assert.ok(s.box[3] > face.glyph('S').box[3], 'cedilla hangs below');
  assert.equal(face.glyph('Ж'), null, 'other scripts stay missing');
  assert.equal(fonts.face('blackops').glyph('Ğ').built, false, 'real glyphs win');
});
