/* The cutting mat: a zoomable view where one unit is one real millimetre.
   Pieces lie either assembled (cut and overlapped, as they will be taped) or on
   their A4 pages, as the printer delivers them. `spread` runs from 0 to 1 between. */
(function (S) {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const RULER = 26;
  const lerp = (a, b, t) => a + (b - a) * t;
  const ease = t => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
  const el = (name, attrs = {}, parent) => {
    const node = document.createElementNS(NS, name);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    if (parent) parent.append(node);
    return node;
  };

  class Mat {
    constructor(host, { onFocus, onZoom }) {
      Object.assign(this, { host, onFocus, onZoom, spread: 0, wanted: 0, focus: null, auto: true, cam: { x: 0, y: 0, s: 1 }, sheets: [], pieces: [] });
      this.svg = el('svg', { class: 'mat-svg', 'aria-hidden': 'true' }, host);
      this.minor = el('path', { class: 'grid-minor' }, this.svg);
      this.major = el('path', { class: 'grid-major' }, this.svg);
      this.world = el('g', { class: 'world' }, this.svg);
      this.notes = el('g', {}, this.svg);
      this.rulers = el('g', { class: 'rulers' }, this.svg);
      this.still = matchMedia('(prefers-reduced-motion: reduce)');
      this.bindPointer();
      new ResizeObserver(() => { if (this.design) this.auto ? this.fit(0) : this.draw(); }).observe(host);
    }

    /* ---------- content ---------- */

    show(layout, grid, state) {
      const first = !this.design;
      this.design = { layout, grid, state };
      this.sheets = grid.sheets; this.pieces = grid.pieces;
      if (this.focus !== null && !this.sheets[this.focus]) this.focus = this.sheets.length ? this.sheets.length - 1 : null;
      if (!this.sheets.length) this.spread = this.wanted = 0;
      this.build(this.spread > 0 || this.wanted > 0);
      if (this.auto) this.fit(first ? 0 : 260); else this.draw();
    }

    /* Guides are invisible on the assembled plate, so they are only drawn once the
       pages come apart. That keeps typing quick on jobs of a hundred pages. */
    build(guides) {
      const { layout, grid } = this.design, state = guides ? this.design.state : { ...this.design.state, guides: false };
      this.guides = guides;
      const { svgItems } = S.output, { piece, furniture, artwork } = S.sheets, { sheets } = this;
      const rect = (x, y, w, h, cls) => `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}"/>`;
      const lift = (x, y, w, h) => rect(x - 2.2, y - 1.6, w + 4.4, h + 4.4, 'shade') + rect(x - .8, y - .6, w + 1.6, h + 1.6, 'shade') + rect(x, y, w, h, 'paper');
      // Bottom to top: blank pages, the pieces lying on them, page titles.
      this.world.innerHTML = !sheets.length ? `<g>${lift(0, 0, layout.W, layout.H)}${svgItems(artwork(layout, state.ink))}</g>`
        : sheets.map(q => `<g class="back waste" data-sheet="${q.index}">${lift(0, 0, grid.paperW, grid.paperH)}</g>`).join('')
        + this.pieces.map(p => {
          const [x, y, x1, y1] = this.rest(p);
          return `<g class="piece" data-sheet="${p.sheet}">${lift(x - p.x, y - p.y, x1 - x, y1 - y)}${svgItems(piece(p, layout, grid, state))}</g>`;
        }).join('')
        + sheets.map(q => `<g class="front" data-sheet="${q.index}">${svgItems(furniture(q, layout, grid, state))}</g>`).join('');
      const pick = cls => [...this.world.querySelectorAll('.' + cls)];
      this.nodes = { back: pick('back'), piece: pick('piece'), front: pick('front') };
    }

    /* The paper left around a piece once its cuts are made, in design coordinates. */
    rest(p) {
      const m = this.design.grid.nested ? 0 : this.design.grid.margin;
      return [p.x - (p.left ? 0 : m), p.y - (p.up ? 0 : m), p.x + p.w + m, p.y + p.h + m];
    }
    /* Everything the assembled plate covers. */
    whole() {
      const { layout } = this.design;
      return this.pieces.map(p => this.rest(p)).reduce((b, r) => [Math.min(b[0], r[0]), Math.min(b[1], r[1]), Math.max(b[2], r[2]), Math.max(b[3], r[3])], [0, 0, layout.W, layout.H]);
    }

    /* Corner of a page when the pages lie apart, centred on the plate. */
    page(sheet) {
      const { grid: g, layout } = this.design, gx = g.paperW * .1, gy = g.paperW * .12;
      const cols = Math.max(...this.sheets.map(q => q.slot[0])) + 1, rows = Math.max(...this.sheets.map(q => q.slot[1])) + 1;
      return [layout.W / 2 - (cols * (g.paperW + gx) - gx) / 2 + sheet.slot[0] * (g.paperW + gx),
        layout.H / 2 - (rows * (g.paperH + gy) - gy) / 2 + sheet.slot[1] * (g.paperH + gy)];
    }

    /* ---------- camera ---------- */

    size() { return [this.host.clientWidth, this.host.clientHeight]; }

    target(spread, focus) {
      const g = this.design.grid, [vw, vh] = this.size(), small = vw < 640;
      let box = this.whole();
      if (spread && this.sheets.length) {
        const spots = (focus !== null ? [this.sheets[focus]] : this.sheets).map(q => this.page(q));
        box = [Math.min(...spots.map(q => q[0])), Math.min(...spots.map(q => q[1])), Math.max(...spots.map(q => q[0])) + g.paperW, Math.max(...spots.map(q => q[1])) + g.paperH];
      }
      // left, top, right, bottom: clear of the rulers, the tools and the dimension lines
      const pad = small ? [RULER + 12, RULER + (spread ? 70 : 54), spread ? 14 : 38, spread ? 62 : 40] : [RULER + 58, RULER + 62, 64, 74];
      const w = box[2] - box[0], h = box[3] - box[1];
      const s = Math.max(1e-4, Math.min((vw - pad[0] - pad[2]) / w, (vh - pad[1] - pad[3]) / h, 8));
      return { s, x: (box[0] + box[2]) / 2 - (pad[0] - pad[2]) / 2 / s, y: (box[1] + box[3]) / 2 - (pad[1] - pad[3]) / 2 / s };
    }

    fit(ms = 420) { this.auto = true; this.go(this.wanted, this.focus, ms); }
    assemble(ms = 700) { this.focus = null; this.auto = true; this.go(0, null, ms); }
    separate(focus = null, ms = 700) { this.focus = focus; this.auto = true; this.go(1, focus, ms); }

    go(spread, focus, ms) {
      cancelAnimationFrame(this.frame);
      this.wanted = spread;
      if (spread && !this.guides) this.build(true);
      const to = this.target(spread, focus), from = { ...this.cam }, start = this.spread, t0 = performance.now();
      if (!ms || this.still.matches || document.hidden) { this.cam = to; this.spread = spread; this.draw(); return; }
      const step = now => {
        const t = ease(Math.min(1, Math.max(0, (now - t0) / ms)));
        this.cam = { x: lerp(from.x, to.x, t), y: lerp(from.y, to.y, t), s: Math.exp(lerp(Math.log(from.s), Math.log(to.s), t)) };
        this.spread = lerp(start, spread, t);
        this.draw();
        if (t < 1) this.frame = requestAnimationFrame(step);
      };
      this.frame = requestAnimationFrame(step);
    }

    zoomBy(factor, px, py) {
      cancelAnimationFrame(this.frame);
      const [vw, vh] = this.size(), c = this.cam, fit = this.target(this.wanted, this.focus).s;
      const s = S.layout.clamp(c.s * factor, fit * .4, Math.max(fit, 1) * 24);
      const dx = (px === undefined ? vw / 2 : px) - vw / 2, dy = (py === undefined ? vh / 2 : py) - vh / 2;
      this.cam = { s, x: c.x + dx / c.s - dx / s, y: c.y + dy / c.s - dy / s };
      this.auto = false;
      this.draw();
    }

    pan(dx, dy) {
      cancelAnimationFrame(this.frame);
      this.cam.x -= dx / this.cam.s; this.cam.y -= dy / this.cam.s;
      this.auto = false;
      this.draw();
    }

    /* ---------- drawing ---------- */

    draw() {
      const { state } = this.design, [vw, vh] = this.size(), { x, y, s } = this.cam;
      const X = v => (v - x) * s + vw / 2, Y = v => (v - y) * s + vh / 2;
      this.world.setAttribute('transform', `translate(${X(0)} ${Y(0)}) scale(${s})`);
      this.world.style.setProperty('--spread', this.spread);
      const pages = this.sheets.map(q => this.page(q)), t = this.spread;
      const put = (node, px, py, sheet) => {
        node.setAttribute('transform', `translate(${px} ${py})`);
        node.classList.toggle('dim', this.focus !== null && this.focus !== sheet);
      };
      this.sheets.forEach((q, i) => { put(this.nodes.back[i], ...pages[i], i); put(this.nodes.front[i], ...pages[i], i); });
      this.pieces.forEach((p, i) => put(this.nodes.piece[i], lerp(p.x, pages[p.sheet][0] + p.px, t), lerp(p.y, pages[p.sheet][1] + p.py, t), p.sheet));

      // Grid and rulers count from the plate's corner, or from the open sheet's corner.
      const corner = pages.length ? pages[this.focus || 0] : [0, 0];
      const ox = X(lerp(0, corner[0], this.spread)), oy = Y(lerp(0, corner[1], this.spread));
      const per = S.layout.MM_PER[state.unit];
      const steps = state.unit === 'in' ? [.25, .5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].map(v => v * per)
        : [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
      const major = steps.find(v => v * s >= 54) || steps[steps.length - 1];
      const lead = String(major / per * 1e6).replace(/0+$/, '');
      const parts = lead === '2' ? 4 : lead === '25' ? 5 : state.unit === 'in' && lead === '1' ? 8 : major * s / 10 >= 5.5 ? 10 : 5;
      const minor = major / parts;
      let thin = '', bold = '', ticksX = '', ticksY = '', labels = '';
      const text = v => S.layout.format(v, state.unit, 2);
      const edge = RULER;
      for (let i = Math.ceil((edge - ox) / (minor * s)); ox + i * minor * s <= vw; i++) {
        const px = Math.round(ox + i * minor * s) + .5, main = i % parts === 0;
        if (main) { bold += `M${px} ${edge}V${vh}`; labels += `<text x="${px + 4}" y="11">${text(i * minor)}</text>`; } else thin += `M${px} ${edge}V${vh}`;
        ticksX += `M${px} ${edge}v${main ? -edge : i * 2 % parts === 0 ? -9 : -5}`;
      }
      for (let i = Math.ceil((edge - oy) / (minor * s)); oy + i * minor * s <= vh; i++) {
        const py = Math.round(oy + i * minor * s) + .5, main = i % parts === 0;
        if (main) { bold += `M${edge} ${py}H${vw}`; labels += `<text x="11" y="${py + 4}" transform="rotate(-90 11 ${py + 4})" text-anchor="end">${text(i * minor)}</text>`; } else thin += `M${edge} ${py}H${vw}`;
        ticksY += `M${edge} ${py}h${main ? -edge : i * 2 % parts === 0 ? -9 : -5}`;
      }
      this.minor.setAttribute('d', thin); this.major.setAttribute('d', bold);
      this.rulers.innerHTML = `<path class="ruler-band" d="M0 0H${vw}V${edge}H${edge}V${vh}H0Z"/><path class="ruler-ticks" d="${ticksX}${ticksY}"/>${labels}`
        + `<rect class="ruler-band solid" width="${edge}" height="${edge}"/><text class="ruler-unit" x="${edge / 2}" y="${edge / 2 + 3.5}">${state.unit === 'in' ? 'inç' : state.unit}</text>`;
      this.notes.innerHTML = this.annotate(X, Y, s, pages);
      const fit = this.target(this.wanted, this.focus).s;
      this.onZoom(Math.round(s / fit * 100));
    }

    /* Sheet codes and dimension lines: drawn over the mat at constant screen size. */
    annotate(X, Y, s, pages) {
      const { layout, state, grid: g } = this.design, { escape } = S.output, { format } = S.layout;
      const flat = 1 - this.spread, unit = state.unit === 'in' ? 'inç' : state.unit;
      let out = '';
      if (flat > .02 && this.pieces.length > 1) for (const p of this.pieces) {
        if (p.w * s < 34 || p.h * s < 26) continue;
        // Strips are cut close to the letters, so their codes go above where they can.
        const above = g.nested && !p.up, [px, py] = this.rest(p);
        out += `<text class="code${above ? ' apart' : ''}" opacity="${flat}" x="${X(px) + (above ? 2 : 8)}" y="${Y(py) + (above ? -7 : 18)}">${p.code}</text>`;
      }
      if (this.spread > .02 && g.paperW * s > 40) this.sheets.forEach((q, i) => {
        out += `<text class="code apart" opacity="${this.spread * (this.focus === null || this.focus === i ? 1 : .4)}" x="${X(pages[i][0])}" y="${Y(pages[i][1]) - 7}">${q.name}</text>`;
      });
      if (flat < .02 || layout.empty) return out;

      const all = this.whole(), floor = Y(all[3]), wall = X(all[2]);
      const x0 = X(0), x1 = X(layout.W), y0 = Y(0), y1 = Y(layout.H), dy = floor + 22, dx = wall + 22;
      const arrows = (ax, ay, bx, by) => {
        const v = ax === bx, k = 5, h = 2.4;
        return v ? `M${ax} ${ay}V${by}M${ax - h} ${ay + k}L${ax} ${ay}L${ax + h} ${ay + k}M${ax - h} ${by - k}L${ax} ${by}L${ax + h} ${by - k}`
          : `M${ax} ${ay}H${bx}M${ax + k} ${ay - h}L${ax} ${ay}L${ax + k} ${ay + h}M${bx - k} ${ay - h}L${bx} ${ay}L${bx - k} ${ay + h}`;
      };
      const label = (tx, ty, string, turn) => {
        const w = string.length * 7.2 + 12;
        return `<g transform="translate(${tx} ${ty})${turn ? ' rotate(-90)' : ''}"><rect class="dim-gap" x="${-w / 2}" y="-9" width="${w}" height="18"/><text class="dim-text" y="4.5">${escape(string)}</text></g>`;
      };
      out += `<g opacity="${flat}"><rect class="plate-edge" x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}"/>`
        + `<path class="dim-line" d="M${x0} ${floor + 6}V${dy + 6}M${x1} ${floor + 6}V${dy + 6}${arrows(x0, dy, x1, dy)}M${wall + 6} ${y0}H${dx + 6}M${wall + 6} ${y1}H${dx + 6}${arrows(dx, y0, dx, y1)}"/>`
        + label((x0 + x1) / 2, dy, `${format(layout.W, state.unit, 1)} ${unit}`) + label(dx, (y0 + y1) / 2, `${format(layout.H, state.unit, 1)} ${unit}`, true);
      // Letter height, measured on the first letter, noted beside the paper.
      const lead = layout.glyphs[0], base = Y(lead.dy), top = Y(lead.dy - layout.cap), side = X(all[0]) - 16;
      if (base - top > 14) {
        out += `<path class="dim-line" d="M${side - 6} ${top}H${side + 11}M${side - 6} ${base}H${side + 11}${arrows(side, top, side, base)}"/>`
          + `<text class="dim-text" transform="translate(${side - 9} ${(top + base) / 2}) rotate(-90)">${format(layout.cap, state.unit === 'in' ? 'in' : 'mm', 1)} ${state.unit === 'in' ? 'inç' : 'mm'}</text>`;
      }
      return out + '</g>';
    }

    /* ---------- pointer ---------- */

    bindPointer() {
      const held = new Map();
      let moved = 0, gap = 0;
      const at = e => { const r = this.host.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      this.svg.addEventListener('pointerdown', e => {
        if (e.button > 0) return;
        held.set(e.pointerId, at(e)); moved = held.size > 1 ? 99 : 0; gap = 0;
        this.svg.setPointerCapture(e.pointerId);
      });
      this.svg.addEventListener('pointermove', e => {
        const before = held.get(e.pointerId);
        if (!before || !this.design) return;
        const now = at(e);
        held.set(e.pointerId, now);
        if (held.size === 2) {
          const [a, b] = [...held.values()], next = Math.hypot(a[0] - b[0], a[1] - b[1]);
          if (gap) this.zoomBy(next / gap, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
          gap = next;
          return;
        }
        moved += Math.abs(now[0] - before[0]) + Math.abs(now[1] - before[1]);
        if (moved > 5) { this.host.classList.add('panning'); this.pan(now[0] - before[0], now[1] - before[1]); }
      });
      const drop = e => {
        if (!held.delete(e.pointerId)) return;
        gap = 0;
        this.host.classList.remove('panning');
        if (e.type !== 'pointerup' || moved > 5) return;
        // Capture retargets the event to the svg, so look the sheet up by position.
        const hit = document.elementsFromPoint(e.clientX, e.clientY).map(n => n.closest && n.closest('[data-sheet]')).find(Boolean);
        this.onFocus(hit ? Number(hit.dataset.sheet) : null);
      };
      this.svg.addEventListener('pointerup', drop);
      this.svg.addEventListener('pointercancel', drop);
      this.svg.addEventListener('wheel', e => {
        if (!this.design) return;
        e.preventDefault();
        const unit = e.deltaMode ? 24 : 1;
        // Pinch and ctrl+wheel zoom at the pointer; plain scrolling moves the mat.
        if (e.ctrlKey || e.metaKey) this.zoomBy(Math.exp(-e.deltaY * unit * .0035), ...at(e));
        else this.pan(-(e.shiftKey ? e.deltaY : e.deltaX) * unit, -(e.shiftKey ? 0 : e.deltaY) * unit);
      }, { passive: false });
    }
  }

  S.Mat = Mat;
})(globalThis.Stencil = globalThis.Stencil || {});
