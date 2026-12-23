/* Reads letter outlines out of TTF, OTF and WOFF files, in the browser, so a font
   the user owns never leaves their machine. */
(function (S) {
  'use strict';

  class FontError extends Error {
    constructor(code) { super(code); this.name = 'FontError'; this.code = code; }
  }

  const tagAt = (view, o) => String.fromCharCode(view.getUint8(o), view.getUint8(o + 1), view.getUint8(o + 2), view.getUint8(o + 3));

  async function inflate(bytes, size) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    const out = new Uint8Array(await new Response(stream).arrayBuffer());
    if (out.length !== size) throw new FontError('damaged');
    return out;
  }

  /* Table name -> DataView, for bare sfnt files, collections (first face) and WOFF 1. */
  async function tables(buffer) {
    const view = new DataView(buffer), out = {};
    let sig = tagAt(view, 0), base = 0;
    if (sig === 'wOF2') throw new FontError('woff2');
    if (sig === 'wOFF') {
      const count = view.getUint16(12);
      await Promise.all(Array.from({ length: count }, async (_, i) => {
        const o = 44 + i * 20, offset = view.getUint32(o + 4), packed = view.getUint32(o + 8), size = view.getUint32(o + 12);
        let bytes = new Uint8Array(buffer, offset, packed);
        if (packed < size) bytes = await inflate(bytes, size);
        out[tagAt(view, o)] = new DataView(bytes.buffer, bytes.byteOffset, size);
      }));
      return out;
    }
    if (sig === 'ttcf') { base = view.getUint32(12); sig = tagAt(view, base); }
    if (sig !== 'OTTO' && sig !== 'true' && view.getUint32(base) !== 0x00010000) throw new FontError('unknown');
    for (let i = 0, n = view.getUint16(base + 4); i < n; i++) {
      const o = base + 12 + i * 16;
      out[tagAt(view, o)] = new DataView(buffer, view.getUint32(o + 8), view.getUint32(o + 12));
    }
    return out;
  }

  /* ---------- characters ---------- */

  function readCmap(t) {
    const maps = [];
    for (let i = 0; i < t.getUint16(2); i++) {
      maps.push({ platform: t.getUint16(4 + i * 8), encoding: t.getUint16(6 + i * 8), offset: t.getUint32(8 + i * 8) });
    }
    const rank = m => m.platform === 3 && m.encoding === 10 ? 5 : m.platform === 0 ? 4 : m.platform === 3 && m.encoding === 1 ? 4
      : m.platform === 3 && m.encoding === 0 ? 2 : 1;
    const readable = maps.filter(m => [0, 4, 6, 12].includes(t.getUint16(m.offset))).sort((a, b) => rank(b) - rank(a));
    if (!readable.length) throw new FontError('damaged');
    const lookups = readable.map(({ offset: o, platform, encoding }) => {
      const format = t.getUint16(o), symbol = platform === 3 && encoding === 0;
      const raw = code => {
        if (format === 0) return code < 256 ? t.getUint8(o + 6 + code) : 0;
        if (format === 6) {
          const k = code - t.getUint16(o + 6);
          return k >= 0 && k < t.getUint16(o + 8) ? t.getUint16(o + 10 + k * 2) : 0;
        }
        if (format === 12) {
          for (let i = 0, n = t.getUint32(o + 12); i < n; i++) {
            const g = o + 16 + i * 12, from = t.getUint32(g);
            if (code >= from && code <= t.getUint32(g + 4)) return t.getUint32(g + 8) + code - from;
          }
          return 0;
        }
        const seg = t.getUint16(o + 6); // segment count x 2
        for (let i = 0; i < seg; i += 2) {
          if (code > t.getUint16(o + 14 + i)) continue;
          const from = t.getUint16(o + 16 + seg + i);
          if (code < from) return 0;
          const delta = t.getUint16(o + 16 + seg * 2 + i), at = o + 16 + seg * 3 + i, range = t.getUint16(at);
          if (!range) return (code + delta) & 0xffff;
          const g = t.getUint16(at + range + (code - from) * 2);
          return g ? (g + delta) & 0xffff : 0;
        }
        return 0;
      };
      // Symbol fonts keep their letters at U+F000.
      return symbol ? code => raw(code) || (code < 256 ? raw(0xf000 + code) : 0) : raw;
    });
    // Mac Roman tables only agree with Unicode on ASCII.
    return code => {
      for (let i = 0; i < lookups.length; i++) {
        if (readable[i].platform === 1 && code > 126) continue;
        const g = lookups[i](code);
        if (g) return g;
      }
      return 0;
    };
  }

  function readName(t) {
    if (!t) return '';
    const base = t.getUint16(4), found = {};
    for (let i = 0; i < t.getUint16(2); i++) {
      const o = 6 + i * 12, platform = t.getUint16(o), id = t.getUint16(o + 6);
      if (id !== 1 && id !== 4) continue;
      const at = base + t.getUint16(o + 10), len = t.getUint16(o + 8);
      let text = '';
      if (platform === 1) for (let k = 0; k < len; k++) text += String.fromCharCode(t.getUint8(at + k));
      else for (let k = 0; k + 1 < len; k += 2) text += String.fromCharCode(t.getUint16(at + k));
      if (!found[id] || platform === 3) found[id] = text;
    }
    return (found[4] || found[1] || '').trim();
  }

  /* ---------- TrueType outlines ---------- */

  function glyfReader(t, count) {
    const { glyf, loca, head } = t, long = head.getInt16(50);
    const offset = g => long ? loca.getUint32(g * 4) : loca.getUint16(g * 2) * 2;

    function read(g, depth) {
      if (g >= count || depth > 6) return [];
      let o = offset(g);
      if (offset(g + 1) <= o) return [];
      const n = glyf.getInt16(o);
      o += 10;
      return n >= 0 ? simple(o, n) : composite(o, depth);
    }

    function composite(o, depth) {
      const out = [];
      for (let flags = 0x20; flags & 0x20;) {
        flags = glyf.getUint16(o);
        const g = glyf.getUint16(o + 2);
        o += 4;
        let dx, dy, a = 1, b = 0, c = 0, d = 1;
        if (flags & 1) { dx = glyf.getInt16(o); dy = glyf.getInt16(o + 2); o += 4; }
        else { dx = glyf.getInt8(o); dy = glyf.getInt8(o + 1); o += 2; }
        if (!(flags & 2)) dx = dy = 0; // point matching: not used by any font worth cutting
        const f = () => { o += 2; return glyf.getInt16(o - 2) / 16384; };
        if (flags & 8) a = d = f();
        else if (flags & 0x40) { a = f(); d = f(); }
        else if (flags & 0x80) { a = f(); b = f(); c = f(); d = f(); }
        // Component matrices are y-up; the outlines here are already flipped.
        out.push(...S.path.transform(read(g, depth + 1), a, -b, -c, d, dx, -dy));
      }
      return out;
    }

    function simple(o, n) {
      const ends = Array.from({ length: n }, (_, i) => glyf.getUint16(o + i * 2));
      const total = n ? ends[n - 1] + 1 : 0;
      o += n * 2;
      o += 2 + glyf.getUint16(o);
      const flags = [];
      while (flags.length < total) {
        const f = glyf.getUint8(o++);
        flags.push(f);
        if (f & 8) for (let r = glyf.getUint8(o++); r > 0; r--) flags.push(f);
      }
      const axis = (short, same) => {
        let v = 0;
        return flags.slice(0, total).map(f => {
          if (f & short) v += f & same ? glyf.getUint8(o++) : -glyf.getUint8(o++);
          else if (!(f & same)) { v += glyf.getInt16(o); o += 2; }
          return v;
        });
      };
      const xs = axis(2, 16), ys = axis(4, 32), out = [];
      let from = 0;
      for (const end of ends) {
        const pts = [];
        for (let i = from; i <= end; i++) pts.push({ x: xs[i], y: -ys[i], on: flags[i] & 1 });
        from = end + 1;
        if (pts.length > 1) out.push(quadratics(pts));
      }
      return out.filter(c => c.length);
    }

    /* On/off-curve points to segments; two off-curve points imply one between them. */
    function quadratics(pts) {
      const mid = (p, q) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, on: 1 });
      const first = pts.findIndex(p => p.on);
      const ring = first >= 0 ? [...pts.slice(first), ...pts.slice(0, first)] : [mid(pts[pts.length - 1], pts[0]), ...pts];
      const start = ring[0], contour = [];
      let cur = start;
      for (let i = 1; i <= ring.length; i++) {
        const p = ring[i % ring.length];
        if (p.on) { if (p.x !== cur.x || p.y !== cur.y) contour.push([cur.x, cur.y, p.x, p.y]); cur = p; continue; }
        const q = ring[(i + 1) % ring.length], to = q.on ? q : mid(p, q);
        contour.push([cur.x, cur.y, p.x, p.y, to.x, to.y]);
        cur = to;
        if (q.on) i++;
      }
      return contour;
    }

    return g => read(g, 0);
  }

  /* ---------- PostScript (CFF) outlines ---------- */

  function cffReader(t) {
    const bytes = new Uint8Array(t.buffer, t.byteOffset, t.byteLength);

    function index(o) {
      const count = t.getUint16(o), items = [];
      if (!count) return { items, end: o + 2 };
      const size = t.getUint8(o + 2);
      const off = i => { let v = 0; for (let k = 0; k < size; k++) v = v * 256 + bytes[o + 3 + i * size + k]; return v; };
      const base = o + 2 + (count + 1) * size;
      for (let i = 0; i < count; i++) items.push(bytes.subarray(base + off(i), base + off(i + 1)));
      return { items, end: base + off(count) };
    }

    function dict(data) {
      const out = {};
      let args = [];
      for (let i = 0; i < data.length;) {
        const b = data[i++];
        if (b <= 21) { out[b === 12 ? 1200 + data[i++] : b] = args; args = []; }
        else if (b === 28) { args.push((data[i] << 8 | data[i + 1]) << 16 >> 16); i += 2; }
        else if (b === 29) { args.push(data[i] << 24 | data[i + 1] << 16 | data[i + 2] << 8 | data[i + 3]); i += 4; }
        else if (b === 30) {
          let text = '';
          for (let done = false; !done && i < data.length; i++) {
            for (const n of [data[i] >> 4, data[i] & 15]) {
              if (n === 15) { done = true; break; }
              text += '0123456789.EE -'[n] + (n === 12 ? '-' : '');
            }
          }
          args.push(Number(text));
        }
        else if (b >= 32 && b <= 246) args.push(b - 139);
        else if (b >= 247 && b <= 250) args.push((b - 247) * 256 + data[i++] + 108);
        else if (b >= 251 && b <= 254) args.push(-(b - 251) * 256 - data[i++] - 108);
      }
      return out;
    }

    const names = index(bytes[2]), tops = index(names.end), strings = index(tops.end), globals = index(strings.end).items;
    const top = dict(tops.items[0]), glyphs = index(top[17][0]).items;
    const localsOf = d => {
      if (!d[18]) return [];
      const [size, at] = d[18], priv = dict(bytes.subarray(at, at + size));
      return priv[19] ? index(at + priv[19][0]).items : [];
    };
    let locals = () => mainLocals;
    const mainLocals = localsOf(top);
    if (top[1230]) { // CID-keyed: subroutines differ per font dict
      const sets = index(top[1236][0]).items.map(d => localsOf(dict(d))), at = top[1237][0];
      locals = g => {
        if (bytes[at] === 0) return sets[bytes[at + 1 + g]];
        for (let i = 0, n = t.getUint16(at + 1); i < n; i++) {
          if (g < t.getUint16(at + 6 + i * 3)) return sets[bytes[at + 5 + i * 3]];
        }
        return [];
      };
    }

    /* Type 2 charstring interpreter: path operators only, hints are skipped. */
    return function (g) {
      const code = glyphs[g], own = locals(g);
      if (!code) return [];
      const contours = [];
      let stack = [], x = 0, y = 0, hints = 0, contour = null, sx = 0, sy = 0, done = false;
      const bias = list => list.length < 1240 ? 107 : list.length < 33900 ? 1131 : 32768;
      const close = () => {
        if (contour && contour.length) {
          if (x !== sx || y !== sy) contour.push([x, -y, sx, -sy]);
          contours.push(contour);
        }
        contour = null;
      };
      const move = (dx, dy) => { close(); x += dx; y += dy; sx = x; sy = y; contour = []; };
      const line = (dx, dy) => { if (dx || dy) contour.push([x, -y, x += dx, -(y += dy)]); };
      const curve = (a, b, c, d, e, f) => {
        const p = [x, -y, x + a, -(y + b), x + a + c, -(y + b + d)];
        x += a + c + e; y += b + d + f;
        contour.push([...p, x, -y]);
      };

      function run(data, depth) {
        if (depth > 10) throw new FontError('damaged');
        for (let i = 0; i < data.length && !done;) {
          const b = data[i++];
          if (b === 28) { stack.push((data[i] << 8 | data[i + 1]) << 16 >> 16); i += 2; continue; }
          if (b >= 32) {
            if (b <= 246) stack.push(b - 139);
            else if (b <= 250) stack.push((b - 247) * 256 + data[i++] + 108);
            else if (b <= 254) stack.push(-(b - 251) * 256 - data[i++] - 108);
            else { stack.push((data[i] << 24 | data[i + 1] << 16 | data[i + 2] << 8 | data[i + 3]) / 65536); i += 4; }
            continue;
          }
          const s = stack;
          switch (b) {
            case 1: case 3: case 18: case 23: hints += s.length >> 1; break;
            case 19: case 20: hints += s.length >> 1; i += (hints + 7) >> 3; break;
            case 21: move(...s.slice(-2)); break;
            case 22: move(s[s.length - 1], 0); break;
            case 4: move(0, s[s.length - 1]); break;
            case 5: for (let k = 0; k + 1 < s.length; k += 2) line(s[k], s[k + 1]); break;
            case 6: case 7: s.forEach((v, k) => (b === 6) === (k % 2 === 0) ? line(v, 0) : line(0, v)); break;
            case 8: for (let k = 0; k + 5 < s.length; k += 6) curve(...s.slice(k, k + 6)); break;
            case 24: { let k = 0; for (; k + 7 < s.length; k += 6) curve(...s.slice(k, k + 6)); line(s[k], s[k + 1]); break; }
            case 25: { let k = 0; for (; k + 7 < s.length; k += 2) line(s[k], s[k + 1]); curve(...s.slice(k, k + 6)); break; }
            case 26: { let k = s.length % 4, d = k ? s[0] : 0; for (; k + 3 < s.length; k += 4) { curve(d, s[k], s[k + 1], s[k + 2], 0, s[k + 3]); d = 0; } break; }
            case 27: { let k = s.length % 4, d = k ? s[0] : 0; for (; k + 3 < s.length; k += 4) { curve(s[k], d, s[k + 1], s[k + 2], s[k + 3], 0); d = 0; } break; }
            case 30: case 31: {
              let flat = b === 31;
              for (let k = 0; k + 3 < s.length; k += 4, flat = !flat) {
                const last = s.length - k === 5 ? s[k + 4] : 0;
                if (flat) curve(s[k], 0, s[k + 1], s[k + 2], last, s[k + 3]);
                else curve(0, s[k], s[k + 1], s[k + 2], s[k + 3], last);
              }
              break;
            }
            case 10: case 29: {
              const list = b === 10 ? own : globals, sub = list[s.pop() + bias(list)];
              if (!sub) throw new FontError('damaged');
              run(sub, depth + 1);
              continue; // the stack carries over
            }
            case 11: return;
            case 14: done = true; break;
            case 12: {
              const op = data[i++];
              if (op === 35) { curve(...s.slice(0, 6)); curve(...s.slice(6, 12)); }
              else if (op === 34) { curve(s[0], 0, s[1], s[2], s[3], 0); curve(s[4], 0, s[5], -s[2], s[6], 0); }
              else if (op === 36) { curve(...s.slice(0, 5), 0); curve(s[5], 0, s[6], s[7], s[8], -(s[1] + s[3] + s[7])); }
              else if (op === 37) {
                const dx = s[0] + s[2] + s[4] + s[6] + s[8], dy = s[1] + s[3] + s[5] + s[7] + s[9], wide = Math.abs(dx) > Math.abs(dy);
                curve(...s.slice(0, 6));
                curve(...s.slice(6, 10), wide ? s[10] : -dx, wide ? -dy : s[10]);
              }
              break;
            }
          }
          stack = [];
        }
      }
      run(code, 0);
      close();
      return contours;
    };
  }

  /* ---------- kerning ---------- */

  function kernTable(t) {
    const pairs = new Map();
    if (t && t.getUint16(0) === 0) {
      for (let i = 0, o = 4, n = t.getUint16(2); i < n; i++) {
        const length = t.getUint16(o + 2), coverage = t.getUint16(o + 4);
        if (coverage >> 8 === 0 && coverage & 1) {
          for (let k = 0, c = t.getUint16(o + 6); k < c; k++) {
            const p = o + 14 + k * 6;
            pairs.set(t.getUint32(p), t.getInt16(p + 4));
          }
        }
        o += length;
      }
    }
    return (a, b) => pairs.get(a * 65536 + b) || 0;
  }

  /* GPOS pair adjustment, horizontal advance only: what modern fonts use for kerning. */
  function gposKern(t) {
    const u16 = o => t.getUint16(o);
    const coverage = o => g => {
      const n = u16(o + 2);
      for (let i = 0; i < n; i++) {
        if (u16(o) === 1) { if (u16(o + 4 + i * 2) === g) return i; continue; }
        const r = o + 4 + i * 6;
        if (g >= u16(r) && g <= u16(r + 2)) return u16(r + 4) + g - u16(r);
      }
      return -1;
    };
    const classes = o => g => {
      if (u16(o) === 1) { const k = g - u16(o + 2); return k >= 0 && k < u16(o + 4) ? u16(o + 6 + k * 2) : 0; }
      for (let i = 0, n = u16(o + 2); i < n; i++) {
        const r = o + 4 + i * 6;
        if (g >= u16(r) && g <= u16(r + 2)) return u16(r + 4);
      }
      return 0;
    };
    const bits = v => { let n = 0; for (; v; v >>= 1) n += v & 1; return n; };
    const featureList = u16(6), lookupList = u16(8), wanted = new Set();
    for (let i = 0; i < u16(featureList); i++) {
      const o = featureList + 2 + i * 6;
      if (tagAt(t, o) !== 'kern') continue;
      const f = featureList + u16(o + 4);
      for (let k = 0; k < u16(f + 2); k++) wanted.add(u16(f + 4 + k * 2));
    }
    const lookups = [...wanted].map(i => {
      const o = lookupList + u16(lookupList + 2 + i * 2), type = u16(o), tables = [];
      for (let k = 0; k < u16(o + 4); k++) {
        let s = o + u16(o + 6 + k * 2), kind = type;
        if (type === 9) { kind = u16(s + 2); s += t.getUint32(s + 4); }
        if (kind !== 2) continue;
        const format = u16(s), v1 = u16(s + 4), v2 = u16(s + 6);
        const size = (bits(v1) + bits(v2)) * 2, shift = bits(v1 & 3) * 2, covered = coverage(s + u16(s + 2));
        if (format === 1) {
          tables.push((a, b) => {
            const at = covered(a);
            if (at < 0) return null;
            const set = s + u16(s + 10 + at * 2);
            for (let p = 0, n = u16(set); p < n; p++) {
              const r = set + 2 + p * (2 + size);
              if (u16(r) === b) return v1 & 4 ? t.getInt16(r + 2 + shift) : 0;
            }
            return null;
          });
        } else {
          const first = classes(s + u16(s + 8)), second = classes(s + u16(s + 10)), columns = u16(s + 14);
          tables.push((a, b) => covered(a) < 0 ? null
            : v1 & 4 ? t.getInt16(s + 16 + (first(a) * columns + second(b)) * size + shift) : 0);
        }
      }
      return tables;
    });
    return (a, b) => {
      let sum = 0;
      for (const list of lookups) for (const read of list) {
        const v = read(a, b);
        if (v !== null) { sum += v; break; }
      }
      return sum;
    };
  }

  /* ---------- entry point ---------- */

  /* ArrayBuffer -> Face. Throws FontError with code woff2, unknown or damaged. */
  async function read(buffer, id = 'custom') {
    try {
      if (buffer.byteLength < 12) throw new FontError('unknown');
      const t = await tables(buffer);
      if (!t.head || !t.cmap || !t.hhea || !t.hmtx || !t.maxp) throw new FontError('damaged');
      const count = t.maxp.getUint16(4), metrics = t.hhea.getUint16(34), glyphOf = readCmap(t.cmap);
      const outline = t.glyf && t.loca ? glyfReader(t, count) : t['CFF '] ? cffReader(t['CFF ']) : null;
      if (!outline) throw new FontError('unknown');
      let kern = kernTable(t.kern);
      if (t.GPOS) { try { const gpos = gposKern(t.GPOS); gpos(1, 1); kern = gpos; } catch (e) { /* kerning is optional */ } }
      const face = new S.Face({
        id, family: readName(t.name), upm: t.head.getUint16(18),
        lookup: char => {
          const g = glyphOf(char.codePointAt(0));
          return g ? { advance: t.hmtx.getUint16(Math.min(g, metrics - 1) * 4), contours: outline(g) } : null;
        },
        kern: (a, b) => { try { return kern(glyphOf(a.codePointAt(0)), glyphOf(b.codePointAt(0))); } catch (e) { return 0; } }
      });
      // Fail on import, not halfway through a print job.
      const letters = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz').filter(c => { const g = face.glyph(c); return g && g.box; });
      if (!letters.length) throw new FontError('empty');
      return face;
    } catch (e) {
      throw e instanceof FontError ? e : new FontError('damaged');
    }
  }

  S.fontfile = { read, FontError };
})(globalThis.Stencil = globalThis.Stencil || {});
