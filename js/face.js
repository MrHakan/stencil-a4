/* Typefaces as outlines. A face answers two questions: what does this character
   look like, and how far is the next one. Bundled fonts register themselves here. */
(function (S) {
  'use strict';

  const P = S.path;

  /* Turkish letters many stencil fonts lack, as base letter + mark. */
  const PARTS = {
    Ç: ['C', 'cedilla'], ç: ['c', 'cedilla'], Ş: ['S', 'cedilla'], ş: ['s', 'cedilla'],
    Ğ: ['G', 'breve'], ğ: ['g', 'breve'], İ: ['I', 'dot'],
    Ö: ['O', 'dots'], ö: ['o', 'dots'], Ü: ['U', 'dots'], ü: ['u', 'dots']
  };

  class Face {
    /* lookup(char) -> {advance, contours} | null; kern(a, b) -> number, both in font units. */
    constructor({ id, family, upm, lookup, kern }) {
      Object.assign(this, { id, family, upm, lookup, kern: kern || (() => 0) });
      this.cache = new Map();
      this.bridged = new Map();
    }

    /* The character's glyph, built from parts when the font has none. */
    glyph(char) {
      if (!this.cache.has(char)) {
        const found = this.lookup(char);
        // Fonts often map missing letters to an empty glyph; that is as good as missing.
        const usable = found && (found.contours.length || /\s/.test(char));
        const glyph = usable ? { advance: found.advance, contours: found.contours, built: false } : this.build(char);
        if (glyph) glyph.box = P.bounds(glyph.contours);
        this.cache.set(char, glyph);
      }
      return this.cache.get(char);
    }

    /* The glyph with bridges; width is in font units, 0 leaves the outline alone. */
    plate(char, width) {
      const key = char + width;
      if (!this.bridged.has(key)) {
        const glyph = this.glyph(char);
        this.bridged.set(key, glyph && Object.assign({}, glyph, S.plate.bridge(glyph.contours, width)));
      }
      return this.bridged.get(key);
    }

    /* Height of a flat capital: what a sign painter calls the letter height. */
    get cap() {
      if (!this.capHeight) {
        const char = ['H', 'E', 'I', 'X', '1', 'x'].find(c => { const g = this.lookup(c); return g && g.contours.length; });
        this.capHeight = char ? -P.bounds(this.lookup(char).contours)[1] : .7 * this.upm;
      }
      return this.capHeight;
    }

    /* Deepest and tallest ink of ordinary text; sets the line pitch. */
    get extent() {
      if (!this.extentBox) {
        const boxes = Array.from('HÇgj').map(c => this.glyph(c)).filter(g => g && g.box).map(g => g.box);
        this.extentBox = boxes.length ? [Math.max(...boxes.map(b => -b[1])), Math.max(0, ...boxes.map(b => b[3]))] : [.72 * this.upm, .22 * this.upm];
      }
      return this.extentBox;
    }

    mark(name, base) {
      const pick = chars => {
        for (const c of chars) { const g = this.lookup(c); if (g && g.contours.length) return g.contours; }
        return null;
      };
      if (name === 'cedilla') return pick(['¸', ',']);
      const dot = pick(['.']);
      if (!dot) return null;
      const [x0, y0, x1, y1] = P.bounds(dot), w = x1 - x0;
      if (name === 'dot') return pick(['˙']) || dot;
      if (name === 'dots') return pick(['¨']) || [...dot, ...P.transform(dot, 1, 0, 0, 1, w * 1.7, 0)];
      const own = pick(['˘']);
      if (own) return own;
      // No breve in the font: draw one as heavy as its full stop, no wider than the letter.
      const span = Math.min(w * 3.4, (base[2] - base[0]) * .8), t = Math.min(w, y1 - y0) * .55, deep = span * .42;
      const n = v => Math.round(v * 100) / 100, q = t * .75;
      return P.parse(`M0 0C${n(span * .08)} ${n(deep * 1.33)} ${n(span * .92)} ${n(deep * 1.33)} ${n(span)} 0L${n(span - q)} 0C${n(span * .82)} ${n((deep - t) * 1.33)} ${n(span * .18)} ${n((deep - t) * 1.33)} ${n(q)} 0Z`);
    }

    build(char) {
      if (char === 'ı') {
        const i = this.lookup('i');
        if (!i || i.contours.length < 2) return null;
        const tops = i.contours.map(c => P.bounds([c])[1]), top = Math.min(...tops);
        const stem = i.contours.filter((c, k) => tops[k] !== top);
        return { advance: i.advance, contours: stem, built: true };
      }
      if (!PARTS[char]) return null;
      const [letter, name] = PARTS[char], base = this.lookup(letter);
      if (!base || !base.contours.length) return null;
      const b = P.bounds(base.contours), mark = this.mark(name, b);
      if (!mark) return null;
      const m = P.bounds(mark), gap = .07 * this.cap;
      const dx = (b[0] + b[2]) / 2 - (m[0] + m[2]) / 2;
      const dy = name === 'cedilla' ? b[3] + gap * .6 - m[1] : b[1] - gap - m[3];
      return { advance: base.advance, contours: [...base.contours, ...P.transform(mark, 1, 0, 0, 1, dx, dy)], built: true };
    }
  }

  const fonts = {
    list: [], byId: new Map(), faces: new Map(),
    add(data) {
      this.byId.set(data.id, data);
      if (data.id !== 'nationalpark') this.list.push(data);
    },
    face(id, weight = 400) {
      const data = this.byId.get(id);
      const w = data.weights[weight] ? weight : 400, key = id + w;
      if (!this.faces.has(key)) {
        const { glyphs, kern } = data.weights[w];
        this.faces.set(key, new Face({
          id: key, family: data.family, upm: data.upm,
          lookup: c => Object.hasOwn(glyphs, c) ? { advance: glyphs[c][0], contours: P.parse(glyphs[c][1]) } : null,
          kern: (a, b) => (kern[a] && kern[a][b]) || 0
        }));
      }
      return this.faces.get(key);
    }
  };

  S.Face = Face;
  S.fonts = fonts;
})(globalThis.Stencil = globalThis.Stencil || {});
