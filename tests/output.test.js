'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const S = require('./load.js');
const { layout: L, sheets, output, fonts } = S;

const make = (over = {}) => {
  const state = L.sanitize({ ...L.DEFAULTS, ...over }), layout = L.fit(state, fonts.face(state.font, state.weight));
  return { state, layout, plan: L.plan(state, layout) };
};
const pagesOf = ({ state, layout, plan }) => plan.sheets.map(s => ({ w: plan.paperW, h: plan.paperH, items: sheets.sheet(s, layout, plan, state) }));

test('SVG is real size, outlines only, and has nothing but the letters', () => {
  const { layout, state } = make({ width: 600, height: 120 });
  const svg = output.svg(sheets.artwork(layout, state.ink), layout.W, layout.H, 'A & "B"');
  assert.match(svg, /^<svg [^>]*width="600mm" height="120mm" viewBox="0 0 600 120"/);
  assert.match(svg, /aria-label="A &amp; &quot;B&quot;"/);
  assert.doesNotMatch(svg, /<text|<rect|font-face|<image/);
  assert.equal(svg.match(/<path /g).length, 15, 'one path per letter');
});

test('PDF pages are exact A4 and ask not to be scaled', async () => {
  const job = make({ nest: false }), bytes = Buffer.from(await output.pdf(pagesOf(job), 'ĞÜŞ'));
  const raw = bytes.toString('latin1');
  assert.match(raw, /^%PDF-1\.7\n/);
  assert.match(raw, /%%EOF\n$/);
  assert.equal(raw.match(/\/Type \/Page /g).length, 3);
  const [, w, h] = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(raw).map(Number);
  assert.ok(Math.abs(w / 72 * 25.4 - 297) < .001 && Math.abs(h / 72 * 25.4 - 210) < .001);
  assert.match(raw, /\/PrintScaling \/None/);
  assert.match(raw, /\/Title <FEFF011E00DC015E>/);
});

test('PDF cross references point at their objects and streams inflate', async () => {
  const bytes = Buffer.from(await output.pdf(pagesOf(make()), 'X')), raw = bytes.toString('latin1');
  const start = Number(/startxref\n(\d+)/.exec(raw)[1]);
  assert.equal(raw.slice(start, start + 4), 'xref');
  const offsets = [...raw.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map(m => Number(m[1]));
  assert.ok(offsets.length >= 5);
  offsets.forEach((o, i) => assert.ok(raw.startsWith(`${i + 1} 0 obj\n`, o), `object ${i + 1}`));
  const m = /<< \/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/.exec(raw), from = m.index + m[0].length;
  const content = zlib.inflateSync(bytes.subarray(from, from + Number(m[1]))).toString('latin1');
  assert.match(content, /^1 j 2\.8346 0 0 -2\.8346 0 595\.2756 cm\n/, 'millimetres, y down');
  assert.doesNotMatch(content, /NaN|undefined|Infinity/);
});

test('no drawing contains broken numbers, whatever is switched on', () => {
  for (const over of [{}, { guides: false }, { margin: 0 }, { overlap: 0 }, { overlap: 4 }, { ink: 'light' }, { ink: 'outline', nest: false }, { text: 'BİR\nİKİ', height: 700, nest: false }, { text: 'A', width: 90, height: 90 }]) {
    const job = make(over);
    for (const p of pagesOf(job)) assert.doesNotMatch(output.svg(p.items, p.w, p.h, 'x'), /NaN|undefined|Infinity/, JSON.stringify(over));
    assert.doesNotMatch(output.svg(sheets.cover(job.layout, job.plan, job.state), 210, 297, 'x'), /NaN|undefined|Infinity/);
  }
});

test('nested pieces can always be cut out, even with guides off', () => {
  const cuts = over => pagesOf(make(over)).flatMap(p => p.items).filter(i => i.layer === 'waste' && i.stroke === sheets.CUT && i.path && i.path[0].length === 4 && i.path[0][0].length === 4);
  assert.equal(cuts({}).length, 3);
  assert.equal(cuts({ guides: false }).length, 3);
});

test('the cover is a page of its own only for jobs of several pages', () => {
  const has = over => { const { plan, state } = make(over); return sheets.hasCover(plan, state); };
  assert.equal(has({}), false, 'one page of strips');
  assert.equal(has({ nest: false }), true);
  assert.equal(has({ nest: false, cover: false }), false);
});
