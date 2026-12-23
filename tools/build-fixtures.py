#!/usr/bin/env python3
"""Builds the small fonts in tests/fixtures and the reference values the reader is
checked against. The reference comes from fontTools and HarfBuzz, not from the app.

Usage: pip install fonttools uharfbuzz && python3 tools/build-fixtures.py
"""
import io
import json
import os
import urllib.request

import uharfbuzz as hb
from fontTools import subset
from fontTools.pens.areaPen import AreaPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.ttLib import TTFont

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'tests', 'fixtures')
RAW = 'https://raw.githubusercontent.com/'
TEXT = 'ABDOPQRVTİĞŞiğşo08&'
PAIRS = ['AV', 'VA', 'TA', 'To', 'PA', 'AB', 'OO']
# Both under the SIL Open Font License 1.1 without a reserved font name, so subsets may keep theirs.
SOURCES = {
    'anton.ttf': 'google/fonts/main/ofl/anton/Anton-Regular.ttf',
    'montserrat.otf': 'JulietaUla/Montserrat/master/fonts/otf/Montserrat-Bold.otf',
}


def advance(face, text, kern):
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(face, buf, {'kern': kern, 'liga': False, 'calt': False, 'clig': False})
    return sum(p.x_advance for p in buf.glyph_positions)


def main():
    os.makedirs(OUT, exist_ok=True)
    reference = {}
    with urllib.request.urlopen(RAW + 'google/fonts/main/ofl/anton/OFL.txt') as r:
        license_text = r.read().decode('utf-8').split('\n', 1)[1]
    for name, source in SOURCES.items():
        with urllib.request.urlopen(RAW + source) as r:
            font = TTFont(io.BytesIO(r.read()))
        opts = subset.Options()
        opts.layout_features = ['kern']
        opts.name_IDs = [0, 1, 4, 13, 14]
        opts.hinting = False
        sub = subset.Subsetter(opts)
        sub.populate(text=TEXT)
        sub.subset(font)
        path = os.path.join(OUT, name)
        font.save(path)
        font.flavor = 'woff'
        font.save(os.path.splitext(path)[0] + '.woff')

        font = TTFont(path)
        glyphs, cmap, out = font.getGlyphSet(), font.getBestCmap(), {}
        for char in TEXT:
            box, area = BoundsPen(glyphs), AreaPen(glyphs)
            glyphs[cmap[ord(char)]].draw(box)
            glyphs[cmap[ord(char)]].draw(area)
            x0, y0, x1, y1 = box.bounds
            out[char] = {'advance': glyphs[cmap[ord(char)]].width, 'box': [x0, -y1, x1, -y0], 'area': abs(area.value)}
        with open(path, 'rb') as f:
            face = hb.Font(hb.Face(f.read()))
        reference[name] = {'upm': font['head'].unitsPerEm, 'family': font['name'].getDebugName(4), 'copyright': font['name'].getDebugName(0), 'glyphs': out,
                           'kern': {p: advance(face, p, True) - advance(face, p, False) for p in PAIRS}}
    with open(os.path.join(OUT, 'OFL.txt'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(v['copyright'] for v in reference.values()) + '\n' + license_text)
    with open(os.path.join(OUT, 'reference.json'), 'w', encoding='utf-8') as f:
        json.dump(reference, f, ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
