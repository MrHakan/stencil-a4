#!/usr/bin/env python3
"""Builds fonts/*.js (glyph outlines) and css/type.css (interface webfont).

The app never asks the browser to draw letters: it works on outlines, so the
screen, the PDF, the printout and the exported SVG are the same geometry. This
script extracts those outlines from the Google Fonts sources:

- variable fonts are pinned to static weights,
- overlapping contours are merged and winding is normalised (outer contours and
  holes run in opposite directions), which js/plate.js relies on,
- y is flipped to point down, matching SVG,
- kerning is measured with HarfBuzz and stored as plain pairs.

Everything here is under the SIL Open Font License 1.1.

Usage: pip install fonttools brotli skia-pathops uharfbuzz && python3 tools/build-fonts.py
"""
import base64
import io
import json
import os
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import pathops
import uharfbuzz as hb
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = 'https://raw.githubusercontent.com/google/fonts/main/ofl/'

LATIN = (list(range(0x21, 0x7F)) + list(range(0xA1, 0x180)) + [0x218, 0x219, 0x21A, 0x21B, 0x1E9E]
         + [0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2026, 0x2116, 0x20AC, 0x20BA, 0x2122])
TURKISH = 'ÇĞİÖŞÜçğıöşü'
KERN_CHARS = ([chr(c) for c in range(0x41, 0x5B)] + [chr(c) for c in range(0x61, 0x7B)]
              + list(TURKISH) + list("0123456789.,-'&/"))
# Characters the printed guides use; keeps the label font tiny.
LABEL_CHARS = ([chr(c) for c in range(0x21, 0x7F)] + list(TURKISH) + list('×·–—’…→%'))

# id, family, directory, {css weight: (file, variable axis location or None)}, note
FONTS = [
    ('blackops', 'Black Ops One', 'blackopsone', {400: ('BlackOpsOne-Regular.ttf', None)},
     'Askeri, USAAF Stencil’e en yakın'),
    ('bigshoulders', 'Big Shoulders Stencil', 'bigshouldersstencil',
     {400: ('BigShouldersStencil[opsz,wght].ttf', {'wght': 500, 'opsz': 72}),
      700: ('BigShouldersStencil[opsz,wght].ttf', {'wght': 800, 'opsz': 72})},
     'Dar, uzun metinlere uygun'),
    ('saira', 'Saira Stencil One', 'sairastencilone', {400: ('SairaStencilOne-Regular.ttf', None)},
     'Geniş ve modern'),
    ('sticknobills', 'Stick No Bills', 'sticknobills',
     {400: ('StickNoBills[wght].ttf', {'wght': 500}), 700: ('StickNoBills[wght].ttf', {'wght': 800})},
     'Sokak ve afiş'),
    ('emblema', 'Emblema One', 'emblemaone', {400: ('EmblemaOne-Regular.ttf', None)},
     'Eğik, dekoratif'),
    ('stardos', 'Stardos Stencil', 'stardosstencil',
     {400: ('StardosStencil-Regular.ttf', None), 700: ('StardosStencil-Bold.ttf', None)},
     'Klasik, tırnaklı'),
]
COMMANDS = {pathops.PathVerb.MOVE: 'm', pathops.PathVerb.LINE: 'l',
            pathops.PathVerb.QUAD: 'q', pathops.PathVerb.CUBIC: 'c'}
LABEL_FONT = ('nationalpark', 'National Park', 'nationalpark', 'NationalPark[wght].ttf')


def fetch(path):
    with urllib.request.urlopen(RAW + urllib.parse.quote(path)) as r:
        return r.read()


def load(directory, filename, location):
    font = TTFont(io.BytesIO(fetch(directory + '/' + filename)))
    return instancer.instantiateVariableFont(font, location) if location else font


def outline(glyphset, name):
    """One glyph as a compact relative SVG path, overlaps removed, y down."""
    path = pathops.Path()
    glyphset[name].draw(path.getPen(glyphSet=glyphset))
    path.simplify(fix_winding=True, keep_starting_points=False)
    out, cur, start = [], (0, 0), (0, 0)
    for verb, points in path:
        if verb == pathops.PathVerb.CLOSE:
            out.append('z')
            cur = start
            continue
        pts = [(int(round(x)), int(round(-y))) for x, y in points]
        if verb == pathops.PathVerb.LINE and pts[0] == cur:
            continue
        # Relative to the previous on-curve point, minus signs double as separators.
        out.append(COMMANDS[verb] + ' '.join('%d %d' % (x - cur[0], y - cur[1]) for x, y in pts).replace(' -', '-'))
        cur = pts[-1]
        if verb == pathops.PathVerb.MOVE:
            start = cur
    return ''.join(out)


def kerning(font, chars):
    buf = io.BytesIO()
    font.save(buf)
    face = hb.Font(hb.Face(buf.getvalue()))
    off = {'liga': False, 'clig': False, 'calt': False, 'dlig': False}

    def width(text, kern):
        b = hb.Buffer()
        b.add_str(text)
        b.guess_segment_properties()
        hb.shape(face, b, dict(off, kern=kern))
        return sum(p.x_advance for p in b.glyph_positions)

    pairs = {}
    for a in chars:
        row = {}
        for b in chars:
            k = width(a + b, True) - width(a + b, False)
            if abs(k) >= 3:
                row[b] = k
        if row:
            pairs[a] = row
    return pairs


def extract(font, codepoints, kern_chars):
    cmap, glyphset, hmtx = font.getBestCmap(), font.getGlyphSet(), font['hmtx']
    glyphs = {' ': [hmtx[cmap[0x20]][0], '']}
    for code in codepoints:
        if code in cmap:
            glyphs[chr(code)] = [hmtx[cmap[code]][0], outline(glyphset, cmap[code])]
    return {'glyphs': glyphs, 'kern': kerning(font, [c for c in kern_chars if ord(c) in cmap])}


def write_font(fid, family, note, upm, weights):
    payload = {'id': fid, 'family': family, 'note': note, 'upm': upm, 'weights': weights}
    path = os.path.join(ROOT, 'fonts', fid + '.js')
    with open(path, 'w', encoding='utf-8') as f:
        f.write('/* %s — SIL Open Font License 1.1, see assets/licenses/%s.txt. '
                'Outlines generated by tools/build-fonts.py. */\n' % (family, fid))
        f.write('Stencil.fonts.add(%s);\n' % json.dumps(payload, ensure_ascii=False, separators=(',', ':')))
    counts = [len(w['glyphs']) for w in weights.values()]
    print('%-14s %4d KB  %s glyphs' % (fid, os.path.getsize(path) // 1024, counts))


def write_license(fid, directory):
    with open(os.path.join(ROOT, 'assets', 'licenses', fid + '.txt'), 'wb') as f:
        f.write(fetch(directory + '/OFL.txt'))


def build_stencil(entry):
    fid, family, directory, faces, note = entry
    weights, upm = {}, 1000
    for weight, (filename, location) in faces.items():
        font = load(directory, filename, location)
        upm = font['head'].unitsPerEm
        weights[str(weight)] = extract(font, LATIN, KERN_CHARS)
    write_font(fid, family, note, upm, weights)
    write_license(fid, directory)


def build_interface():
    fid, family, directory, filename = LABEL_FONT
    label = load(directory, filename, {'wght': 600})
    write_font(fid, family, '', label['head'].unitsPerEm,
               {'400': extract(label, [ord(c) for c in LABEL_CHARS], LABEL_CHARS)})
    write_license(fid, directory)

    font = TTFont(io.BytesIO(fetch(directory + '/' + filename)))
    opts = subset.Options()
    opts.layout_features = ['kern', 'mark', 'ccmp', 'locl', 'tnum']
    opts.flavor = 'woff2'
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=[0x20, 0xA0] + LATIN + [0x2192, 0x2212])
    sub.subset(font)
    font.flavor = 'woff2'
    out = io.BytesIO()
    font.save(out)
    # Inlined because browsers refuse webfonts from file:// pages.
    with open(os.path.join(ROOT, 'css', 'type.css'), 'w', encoding='utf-8') as f:
        f.write('/* National Park — SIL Open Font License 1.1, see assets/licenses/nationalpark.txt. '
                'Generated by tools/build-fonts.py. */\n'
                '@font-face{font-family:"National Park";font-weight:200 800;font-display:swap;'
                'src:url(data:font/woff2;base64,%s) format("woff2")}\n' % base64.b64encode(out.getvalue()).decode())
    print('%-14s %4d KB' % ('css/type.css', len(out.getvalue()) * 4 // 3 // 1024))


def main():
    for d in ('fonts', 'css', os.path.join('assets', 'licenses')):
        os.makedirs(os.path.join(ROOT, d), exist_ok=True)
    with ThreadPoolExecutor() as pool:
        jobs = [pool.submit(build_stencil, f) for f in FONTS] + [pool.submit(build_interface)]
        for job in jobs:
            job.result()


if __name__ == '__main__':
    main()
