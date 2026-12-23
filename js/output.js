/* Writers: drawing lists (js/sheets.js) to SVG markup and to PDF bytes. No DOM. */
(function (S) {
  'use strict';

  const P = S.path;
  const round = (v, p = 1000) => Math.round(v * p) / p;
  const escape = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  /* ---------- SVG ---------- */

  function svgItem(i) {
    if (i.clip) {
      const [x, y, w, h] = i.clip.map(v => round(v));
      return `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}" overflow="hidden">${svgItems(i.items)}</svg>`;
    }
    const d = i.path ? P.toSvg(i.path, i.k, i.dx, i.dy)
      : i.open.map(s => `M${round(s[0] + (i.dx || 0))} ${round(s[1] + (i.dy || 0))}L${round(s[2] + (i.dx || 0))} ${round(s[3] + (i.dy || 0))}`).join('');
    const stroke = i.stroke ? ` stroke="${i.stroke}" stroke-width="${i.width}" stroke-linejoin="round"${i.dash ? ` stroke-dasharray="${i.dash.join(' ')}"` : ''}` : '';
    return `<path d="${d}" fill="${i.fill || 'none'}"${stroke}/>`;
  }

  /* Neighbouring items of one layer share a <g class="layer">, so the screen can fade guides. */
  function svgItems(items) {
    let out = '', layer;
    for (const i of items) {
      if (i.layer !== layer) {
        if (layer) out += '</g>';
        if (i.layer) out += `<g class="${i.layer}">`;
        layer = i.layer;
      }
      out += svgItem(i);
    }
    return out + (layer ? '</g>' : '');
  }

  /* A standalone SVG whose user unit is one millimetre. */
  function svg(items, w, h, label) {
    const W = round(w), H = round(h);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escape(label)}">${svgItems(items)}</svg>`;
  }

  /* ---------- PDF ---------- */

  const PT = 72 / 25.4;
  const n = v => String(round(v, 10000));
  const color = hex => [1, 3, 5].map(i => n(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ');

  function pdfItem(i) {
    if (i.clip) return `q ${i.clip.map(n).join(' ')} re W n\n${i.items.map(pdfItem).join('')}Q\n`;
    const { k = 1, dx = 0, dy = 0 } = i, X = v => String(round(v * k + dx)), Y = v => String(round(v * k + dy)); // to the micrometre
    let out = '';
    if (i.fill) out += color(i.fill) + ' rg ';
    if (i.stroke) out += `${color(i.stroke)} RG ${n(i.width)} w [${(i.dash || []).map(n).join(' ')}] 0 d `;
    const draw = (seg) => {
      const s = seg;
      if (s.length === 4) return `${X(s[2])} ${Y(s[3])} l\n`;
      // PDF only knows cubics; raise the degree of a quadratic exactly.
      const c = s.length === 8 ? s : [s[0], s[1], (s[0] + 2 * s[2]) / 3, (s[1] + 2 * s[3]) / 3, (s[4] + 2 * s[2]) / 3, (s[5] + 2 * s[3]) / 3, s[4], s[5]];
      return `${X(c[2])} ${Y(c[3])} ${X(c[4])} ${Y(c[5])} ${X(c[6])} ${Y(c[7])} c\n`;
    };
    if (i.open) for (const s of i.open) out += `${X(s[0])} ${Y(s[1])} m ${draw(s)}`;
    else for (const c of i.path) {
      out += `${X(c[0][0])} ${Y(c[0][1])} m\n`;
      c.forEach((s, at) => { if (s.length > 4 || at < c.length - 1) out += draw(s); });
      out += 'h\n';
    }
    return out + (i.fill && i.stroke ? 'B\n' : i.fill ? 'f\n' : 'S\n');
  }

  async function deflate(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /* pages: [{w, h, items}] in millimetres. The file asks viewers not to scale it. */
  async function pdf(pages, title) {
    const encoder = new TextEncoder(), objects = [];
    const add = body => objects.push(body); // returns the object number
    add(''); add(''); // catalogue and page tree need the page numbers first
    const kids = [];
    for (const page of pages) {
      const stream = `1 j ${n(PT)} 0 0 ${n(-PT)} 0 ${n(page.h * PT)} cm\n${page.items.map(pdfItem).join('')}`;
      const data = await deflate(encoder.encode(stream));
      const content = add([`<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`, data, '\nendstream']);
      kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(page.w * PT)} ${n(page.h * PT)}] /Resources << >> /Contents ${content} 0 R >>`));
    }
    const hex = '<FEFF' + Array.from({ length: title.length }, (_, i) => title.charCodeAt(i).toString(16).padStart(4, '0')).join('').toUpperCase() + '>';
    const info = add(`<< /Title ${hex} /Producer (Stencil Maker) >>`);
    objects[0] = '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None /PickTrayByPDFSize true /DisplayDocTitle true >> >>';
    objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map(k => k + ' 0 R').join(' ')}] >>`;

    const parts = [], offsets = [];
    let size = 0;
    const write = part => { const bytes = typeof part === 'string' ? encoder.encode(part) : part; parts.push(bytes); size += bytes.length; };
    write('%PDF-1.7\n');
    write(new Uint8Array([37, 226, 227, 207, 211, 10])); // marks the file as binary for transfer tools
    objects.forEach((body, i) => {
      offsets.push(size);
      write(`${i + 1} 0 obj\n`);
      [].concat(body).forEach(write);
      write('\nendobj\n');
    });
    const xref = size;
    write(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`);
    write(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(size);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }

  S.output = { svg, svgItems, pdf, escape };
})(globalThis.Stencil = globalThis.Stencil || {});
