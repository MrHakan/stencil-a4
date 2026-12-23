'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./load.js');

const dir = path.join(__dirname, 'fixtures');
const reference = JSON.parse(fs.readFileSync(path.join(dir, 'reference.json'), 'utf8'));
const bytes = name => new Uint8Array(fs.readFileSync(path.join(dir, name))).buffer;

for (const [name, want] of Object.entries(reference)) {
  for (const file of [name, name.replace(/\.\w+$/, '.woff')]) {
    test(`${file}: outlines, widths and kerning match fontTools and HarfBuzz`, async () => {
      const face = await S.fontfile.read(bytes(file));
      assert.equal(face.upm, want.upm);
      assert.equal(face.family, want.family);
      for (const [char, glyph] of Object.entries(want.glyphs)) {
        const got = face.lookup(char), box = S.path.bounds(got.contours);
        assert.equal(got.advance, glyph.advance, char);
        glyph.box.forEach((v, i) => assert.ok(Math.abs(v - box[i]) < 1, `${char} box ${glyph.box} / ${box}`));
        const area = Math.abs(got.contours.reduce((sum, c) => sum + S.path.area(c), 0));
        assert.ok(Math.abs(area - glyph.area) < glyph.area * .01, `${char} area`);
      }
      for (const [pair, value] of Object.entries(want.kern)) assert.equal(face.kern(...pair), value, pair);
    });
  }
}

test('a plain font becomes a stencil', async () => {
  const face = await S.fontfile.read(bytes('montserrat.otf'));
  for (const c of 'ABDOPQRğo08&') {
    const glyph = face.plate(c, face.cap * .07);
    assert.ok(glyph.islands > 0, `${c} has an island`);
    assert.equal(glyph.loose, 0, `${c} is bridged`);
  }
});

test('unusable files are refused with a reason', async () => {
  const code = expected => e => e instanceof S.fontfile.FontError && e.code === expected;
  await assert.rejects(S.fontfile.read(new TextEncoder().encode('wOF2 and then something').buffer), code('woff2'));
  await assert.rejects(S.fontfile.read(new TextEncoder().encode('this is not a font at all').buffer), code('unknown'));
  await assert.rejects(S.fontfile.read(new ArrayBuffer(3)), code('unknown'));
  await assert.rejects(S.fontfile.read(bytes('anton.ttf').slice(0, 900)), code('damaged'));
});
