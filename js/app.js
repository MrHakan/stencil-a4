/* The page: controls in, drawings out. All geometry lives in the other modules. */
(function (S) {
  'use strict';

  const L = S.layout, FALLBACK = L.DEFAULTS.font;
  const $ = id => document.getElementById(id);
  const all = selector => [...document.querySelectorAll(selector)];
  const unitName = unit => unit === 'in' ? 'inç' : unit;

  let state = L.sanitize(null);
  let custom = null;      // {face, name}: the user's own font
  let layout = null, grid = null, trouble = { art: '', paper: '' };
  let view = 'plate';
  let printing = null;    // index of the only sheet to print, or null for all

  /* ---------- wording ---------- */

  const list = chars => chars.join(', ');
  function problemText(code) {
    const max = L.MAX_SHEETS;
    return {
      empty: 'Kesilecek yazıyı gir.',
      missing: `Bu fontta ${list(layout.missing)} yok. Başka bir font seç veya harfi değiştir.`,
      inset: 'Kenar boşluğu plakaya sığmıyor. Boşluğu azalt veya ölçüyü büyüt.',
      margins: 'Yazıcı payı ve bindirme sayfada yer bırakmıyor. İkisinden birini azalt.',
      tooMany: `Bu ölçü ${grid.total} sayfa tutuyor; en fazla ${max} sayfa basılabilir. Ölçüyü küçült.`
    }[code] || '';
  }
  const length = (mm, places = 1) => `${L.format(mm, state.unit, places)} ${unitName(state.unit)}`;
  const small = mm => state.unit === 'in' ? `${L.format(mm, 'in', 2)} inç` : `${L.format(mm, 'mm', 1)} mm`;

  /* ---------- state ---------- */

  function face() {
    if (state.font === 'custom' && custom) return custom.face;
    return S.fonts.face(S.fonts.byId.has(state.font) ? state.font : FALLBACK, state.weight);
  }

  let queued = 0;
  function update(patch) {
    state = L.sanitize({ ...state, ...patch });
    if (!queued) queued = requestAnimationFrame(render);
  }

  function compute() {
    layout = L.fit(state, face());
    grid = L.plan(state, layout);
    trouble = L.problems(layout, grid);
  }

  function render() {
    cancelAnimationFrame(queued); queued = 0;
    compute();
    mat.show(layout, grid, state);
    syncPanel();
    syncMat();
    const saved = S.store.save(state);
    if (!saved && !render.warned) { render.warned = true; toast('Bu tarayıcı taslağı saklamıyor; sayfayı kapatınca kaybolur.'); }
  }

  /* ---------- panel ---------- */

  const pathOf = l => l.glyphs.map(g => S.path.toSvg(g.contours, g.k, g.dx, g.dy, 1)).join('');
  function sample(f, text) {
    const l = L.fit({ ...L.DEFAULTS, text, sizeBy: 'letter', letterHeight: 100, inset: 0 }, f);
    return l.empty ? '' : `<svg viewBox="0 0 ${l.W.toFixed(1)} ${l.H.toFixed(1)}" preserveAspectRatio="xMinYMid meet" aria-hidden="true"><path d="${pathOf(l)}"/></svg>`;
  }

  let facesKey = '';
  function syncFaces() {
    const word = Array.from((state.text.trim().split(/\s+/)[0] || 'ABC')).slice(0, 9).join('');
    const options = S.fonts.list.map(f => ({ id: f.id, name: f.family, note: f.note, face: S.fonts.face(f.id, state.weight) }));
    if (custom) options.unshift({ id: 'custom', name: custom.name, note: 'Senin fontun', face: custom.face });
    const key = JSON.stringify([word, state.weight, options.map(o => o.id + o.name)]);
    if (key !== facesKey) {
      facesKey = key;
      const { escape } = S.output, focused = document.activeElement && document.activeElement.dataset.face;
      $('faces').innerHTML = options.map(o => `<button type="button" class="face" role="radio" data-face="${o.id}" title="${escape(o.name)}: ${escape(o.note)}">`
        + (sample(o.face, word) || sample(o.face, 'ABC')) + `<span>${escape(o.name)}</span></button>`).join('');
      if (focused) { const b = $('faces').querySelector(`[data-face="${focused}"]`); if (b) b.focus(); }
    }
    for (const b of all('.face')) {
      const on = b.dataset.face === state.font;
      b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1;
    }
  }

  function setField(input, text) { if (document.activeElement !== input) { input.value = text; input.closest('.entry').classList.remove('bad'); } }

  function syncPanel() {
    if (document.activeElement !== $('text') || $('text').value !== state.text) $('text').value = state.text;
    const lines = state.text.split('\n').length > 1, byLetter = state.sizeBy === 'letter';
    $('alignRow').hidden = !lines; $('lineRow').hidden = !lines;
    for (const group of all('[data-choice]')) {
      for (const b of group.querySelectorAll('button')) b.setAttribute('aria-pressed', b.value === state[group.dataset.choice]);
    }
    for (const i of all('input[data-length]')) setField(i, L.format(state[i.id], state.unit));
    for (const i of all('input[data-mm]')) setField(i, L.format(state[i.id], 'mm'));
    for (const i of all('[data-unit]')) i.textContent = unitName(state.unit);
    for (const id of ['bridges', 'nest', 'guides', 'cover']) $(id).checked = state[id];
    for (const id of ['letterSpacing', 'lineSpacing', 'bridgeWidth']) $(id).value = state[id];
    $('boxFields').hidden = byLetter; $('letterFields').hidden = !byLetter;

    // Font
    syncFaces();
    const data = S.fonts.byId.get(state.font);
    $('boldRow').hidden = !(data && data.weights[700]);
    $('bold').checked = state.weight === 700;
    $('fontDrop').hidden = !custom;
    $('fontPick').textContent = custom ? 'Başka font dosyası' : 'Font dosyası ekle';
    $('fontSay').textContent = layout.built.length
      ? `Bu fontta ${list(layout.built)} yoktu; fontun kendi harf ve işaretlerinden üretildi. Önizlemede kontrol et.` : '';

    // Size
    const presets = byLetter ? [50, 100, 150, 200] : [[300, 60], [600, 120], [1000, 200], [1000, 300]];
    const chips = presets.map(p => byLetter ? `<button type="button" data-letter="${p}">${length(p)}</button>`
      : `<button type="button" data-box="${p}">${L.format(p[0], state.unit, 1)} × ${length(p[1])}</button>`).join('');
    if ($('sizeChips').dataset.now !== chips) { $('sizeChips').innerHTML = chips; $('sizeChips').dataset.now = chips; }
    $('letterSpacingValue').textContent = layout.cap ? small(state.letterSpacing / 100 * layout.cap) : '';
    $('lineSpacingValue').textContent = state.lineSpacing + '%';
    const slack = spare();
    $('sizeSay').textContent = !layout.cap ? '' : byLetter ? `Plaka ${L.format(layout.W, state.unit, 1)} × ${length(layout.H)} olur.`
      : `Büyük harf boyu ${small(layout.cap)} olur.` + (slack ? ` ${slack.axis === 'height' ? 'Yükseklikte' : 'Genişlikte'} ${small(slack.mm)} boş kalıyor.` : '');
    $('trim').hidden = byLetter || !slack;

    // Bridges
    const { bridged, loose } = layout;
    $('bridgeRow').hidden = !state.bridges || !bridged.length;
    $('bridgeWidthValue').textContent = layout.bridge ? small(layout.bridge) : '';
    $('bridgeSay').classList.toggle('alarm', !!loose.length);
    $('bridgeSay').textContent = layout.empty ? '' : loose.length
      ? `${list(loose)} kesilince ortası düşer. ${state.bridges ? 'Bu harfe köprü sığmadı; başka font dene.' : 'Köprü eklemeyi aç.'}`
      : bridged.length ? `${list(bridged)} içindeki parçalar düşmesin diye köprü eklendi.`
        : 'Bu yazıda düşecek parça yok.';

    const { fullTotal, nestTotal } = grid, saves = nestTotal < fullTotal;
    $('nestSay').textContent = trouble.paper ? '' : grid.nested ? `${fullTotal} yerine ${grid.total} sayfa`
      : saves ? `Açarsan ${fullTotal} yerine ${nestTotal} sayfa` : grid.total === 1 ? 'Zaten tek sayfa' : state.nest ? 'Bu işte kazanç yok' : '';

    const turned = { portrait: 'dikey', landscape: 'yatay' }[grid.orientation];
    $('paperSay').textContent = `${turned}, ${L.format(state.margin, 'mm')} mm pay, ${L.format(state.overlap, 'mm')} mm bindirme`;

    // Actions
    const alarm = problemText(trouble.paper);
    $('summary').classList.toggle('alarm', !!alarm);
    $('summary').textContent = alarm || `${grid.total} A4, ${turned}${grid.nested ? `: ${grid.pieces.length} parça` : ''}${S.sheets.hasCover(grid, state) ? ' + kapak' : ''}. Yazdırırken ölçek %100 olsun.`;
    $('savePdf').disabled = $('print').disabled = $('printOne').disabled = !!trouble.paper;
    $('saveSvg').disabled = !!trouble.art;
  }

  /* Unused room in a box-sized plate, when it is worth mentioning. */
  function spare() {
    if (state.sizeBy !== 'box' || !layout.glyphs.length) return null;
    const g = layout.glyphs, side = (a, b, size) => size - 2 * state.inset - (Math.max(...g.map(q => q.box[b])) - Math.min(...g.map(q => q.box[a])));
    const w = side(0, 2, layout.W), h = side(1, 3, layout.H);
    if (h > .15 * layout.H && h >= w) return { axis: 'height', mm: h };
    if (w > .15 * layout.W) return { axis: 'width', mm: w };
    return null;
  }

  function syncMat() {
    const usable = grid.sheets.length > 0 && !layout.empty;
    if (!usable && view === 'sheets') { view = 'plate'; mat.assemble(0); }
    for (const b of all('#viewSwitch button')) { b.setAttribute('aria-pressed', b.dataset.view === view); b.disabled = !usable; }
    $('matEmpty').hidden = !(trouble.paper && trouble.paper !== 'missing');
    $('matEmpty').textContent = problemText(trouble.paper);
    const single = grid.total === 1, at = single ? 0 : mat.focus;
    $('sheetBar').hidden = view !== 'sheets';
    if (view !== 'sheets') return;
    $('sheetName').textContent = at === null ? `${grid.total} sayfa` : `${grid.sheets[at].name} · ${at + 1}/${grid.total}`;
    $('previousSheet').disabled = at === null || at === 0;
    $('nextSheet').disabled = at !== null && at >= grid.total - 1;
    $('printOne').hidden = at === null || single;
  }

  /* ---------- mat ---------- */

  const mat = new S.Mat($('mat'), {
    onZoom: percent => { $('zoomValue').textContent = percent; },
    onFocus: index => {
      if (index === null || !grid.sheets.length) { if (view === 'sheets' && mat.focus !== null) openSheet(null); return; }
      openSheet(view === 'sheets' && mat.focus === index ? null : index);
    }
  });
  function openSheet(index) {
    view = 'sheets';
    mat.separate(index);
    syncMat();
  }
  function showPlate() { view = 'plate'; mat.assemble(); syncMat(); }
  const stepSheet = by => openSheet(mat.focus === null ? 0 : L.clamp(mat.focus + by, 0, grid.total - 1));

  /* ---------- output ---------- */

  function pages(only) {
    const { paperW: w, paperH: h } = grid, out = [];
    if (only === null && S.sheets.hasCover(grid, state)) out.push({ w, h, label: 'Kapak', items: S.sheets.cover(layout, grid, state) });
    for (const s of grid.sheets) if (only === null || s.index === only) out.push({ w, h, label: s.name, items: S.sheets.sheet(s, layout, grid, state) });
    return out;
  }

  const LATIN = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' };
  function fileName(extension) {
    const slug = layout.title.toLocaleLowerCase('tr').replace(/[çğıöşü]/g, c => LATIN[c]).normalize('NFD')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'yazi';
    return `stencil-${slug}-${Math.round(layout.W)}x${Math.round(layout.H)}mm.${extension}`;
  }
  function download(data, type, name) {
    const url = URL.createObjectURL(new Blob([data], { type })), a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  /* Every output starts from what is typed now, not from the last frame. */
  function ready(kind) { render(); return !trouble[kind]; }

  async function savePdf() {
    if (!ready('paper')) return;
    const name = fileName('pdf'), count = grid.total;
    $('savePdf').disabled = true;
    try {
      download(await S.output.pdf(pages(null), layout.title), 'application/pdf', name);
      toast(`PDF indirildi: ${count} sayfa. Açıp %100 ölçekle yazdır.`);
    } catch (e) { toast('PDF hazırlanamadı. Yazdır düğmesini dene.'); }
    $('savePdf').disabled = !!trouble.paper;
  }
  function saveSvg() {
    if (!ready('art')) return;
    download(S.output.svg(S.sheets.artwork(layout, state.ink), layout.W, layout.H, layout.title), 'image/svg+xml', fileName('svg'));
    toast('SVG indirildi: tek parça, gerçek ölçekte.');
  }
  function fillPrintRoot() {
    if (queued) render();
    const root = $('printRoot');
    if (trouble.paper) { root.innerHTML = `<p>${S.output.escape(problemText(trouble.paper))}</p>`; return; }
    $('pageRule').textContent = `@page{size:${grid.paperW}mm ${grid.paperH}mm;margin:0}`;
    root.innerHTML = pages(printing).map(p => S.output.svg(p.items, p.w, p.h, p.label)).join('');
  }
  function print(only) {
    if (!ready('paper')) return;
    printing = only;
    fillPrintRoot();
    window.print();
  }

  /* ---------- fonts ---------- */

  const FONT_TROUBLE = {
    woff2: 'WOFF2 dosyası okunamıyor. Aynı fontun TTF, OTF veya WOFF halini ekle.',
    unknown: 'Bu bir font dosyası değil. TTF, OTF veya WOFF seç.',
    empty: 'Bu fontta Latin harfleri yok.',
    damaged: 'Font dosyası okunamadı; bozuk olabilir. Başka bir kopyasını dene.'
  };
  async function readFont(blob, name) {
    const f = await S.fontfile.read(await blob.arrayBuffer());
    return { face: f, name: f.family || name.replace(/\.\w+$/, '') };
  }
  async function addFont(blob, name) {
    try { custom = await readFont(blob, name); }
    catch (e) { toast(FONT_TROUBLE[e.code] || FONT_TROUBLE.damaged); return; }
    const kept = await S.store.saveFont(blob, name);
    update({ font: 'custom' });
    toast(kept ? `${custom.name} eklendi.` : `${custom.name} eklendi, ama bu tarayıcı saklayamıyor.`);
  }
  function dropFont() {
    const before = custom, was = state.font;
    S.store.loadFont().then(saved => {
      S.store.dropFont();
      custom = null;
      update({ font: was === 'custom' ? FALLBACK : was });
      toast(`${before.name} kaldırıldı.`, 'Geri al', () => {
        custom = before; if (saved) S.store.saveFont(saved.blob, saved.name); update({ font: was });
      });
    });
  }

  async function openLocalFonts() {
    let fonts;
    try { fonts = await window.queryLocalFonts(); } catch (e) { fonts = []; }
    if (!fonts.length) { toast('Tarayıcı font listesine izin vermedi. Font dosyasını elle ekleyebilirsin.'); return; }
    fonts.sort((a, b) => a.fullName.localeCompare(b.fullName, 'tr'));
    const show = () => {
      const q = $('localFilter').value.trim().toLocaleLowerCase('tr');
      $('localList').replaceChildren(...fonts.filter(f => f.fullName.toLocaleLowerCase('tr').includes(q)).slice(0, 300).map(f => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = f.fullName;
        b.onclick = async () => { $('localFonts').close(); addFont(await f.blob(), f.fullName); };
        return b;
      }));
    };
    $('localFilter').value = ''; $('localFilter').oninput = show;
    show();
    $('localFonts').showModal();
  }

  /* ---------- messages ---------- */

  let toastTimer = 0;
  function toast(message, action, run) {
    const box = $('toast'), [span, button] = box.children;
    span.textContent = message;
    button.hidden = !action; button.textContent = action || '';
    button.onclick = () => { box.hidden = true; run(); };
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.hidden = true; }, action ? 9000 : 5000);
  }

  /* ---------- events ---------- */

  /* Text fields that hold a length: accept "12,5", step with arrow keys, tidy up on leave. */
  function bindLength(input) {
    const inUnit = 'length' in input.dataset, per = () => inUnit ? L.MM_PER[state.unit] : 1;
    const [lo, hi] = L.LIMITS[input.id];
    const take = () => {
      const value = L.parseNumber(input.value) * per(), good = value >= lo - 1e-9 && value <= hi + 1e-9;
      input.closest('.entry').classList.toggle('bad', !good && input.value.trim() !== '');
      if (good) update({ [input.id]: value });
    };
    input.addEventListener('input', take);
    input.addEventListener('blur', () => setTimeout(() => setField(input, L.format(state[input.id], inUnit ? state.unit : 'mm'))));
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); input.select(); }
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const step = (e.shiftKey ? 10 : 1) * (inUnit && state.unit === 'in' ? .5 : 1) * (e.key === 'ArrowUp' ? 1 : -1) * per();
      input.value = L.format(L.clamp(state[input.id] + step, lo, hi), inUnit ? state.unit : 'mm');
      take();
    });
  }

  function bind() {
    $('controls').addEventListener('submit', e => e.preventDefault());
    $('text').addEventListener('input', () => update({ text: $('text').value }));
    all('input[data-length], input[data-mm]').forEach(bindLength);
    for (const id of ['letterSpacing', 'lineSpacing', 'bridgeWidth']) $(id).addEventListener('input', () => update({ [id]: Number($(id).value) }));
    for (const id of ['bridges', 'nest', 'guides', 'cover']) $(id).addEventListener('change', () => update({ [id]: $(id).checked }));
    $('bold').addEventListener('change', () => update({ weight: $('bold').checked ? 700 : 400 }));
    for (const group of all('[data-choice]')) group.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      const patch = { [group.dataset.choice]: b.value };
      // Switching the way size is given keeps the letters as they are.
      if (b.value === 'letter' && state.sizeBy === 'box' && layout.cap) patch.letterHeight = Math.round(layout.cap * 10) / 10;
      if (b.value === 'box' && state.sizeBy === 'letter' && !layout.empty) Object.assign(patch, { width: Math.round(layout.W * 10) / 10, height: Math.round(layout.H * 10) / 10 });
      update(patch);
    });
    $('sizeChips').addEventListener('click', e => {
      const { box, letter } = e.target.dataset;
      if (letter) update({ letterHeight: Number(letter) });
      if (box) { const [width, height] = box.split(',').map(Number); update({ width, height }); }
    });
    $('trim').addEventListener('click', () => {
      const s = spare();
      if (s) update({ [s.axis]: Math.ceil((state[s.axis] - s.mm) * 10) / 10 });
    });

    $('faces').addEventListener('click', e => { const b = e.target.closest('.face'); if (b) update({ font: b.dataset.face }); });
    $('faces').addEventListener('keydown', e => {
      const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!by) return;
      e.preventDefault();
      const items = all('.face'), next = items[(items.indexOf(document.activeElement) + by + items.length) % items.length];
      next.focus(); update({ font: next.dataset.face });
    });
    $('fontPick').addEventListener('click', () => $('fontFile').click());
    $('fontFile').addEventListener('change', () => { const f = $('fontFile').files[0]; $('fontFile').value = ''; if (f) addFont(f, f.name); });
    $('fontDrop').addEventListener('click', dropFont);
    $('fontLocal').hidden = !('queryLocalFonts' in window);
    $('fontLocal').addEventListener('click', openLocalFonts);
    let depth = 0;
    const carriesFile = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    window.addEventListener('dragenter', e => { if (carriesFile(e)) { depth++; $('drop').hidden = false; } });
    window.addEventListener('dragleave', e => { if (carriesFile(e) && --depth <= 0) { depth = 0; $('drop').hidden = true; } });
    window.addEventListener('dragover', e => { if (carriesFile(e)) e.preventDefault(); });
    window.addEventListener('drop', e => {
      if (!carriesFile(e)) return;
      e.preventDefault(); depth = 0; $('drop').hidden = true;
      const f = e.dataTransfer.files[0];
      if (f) addFont(f, f.name);
    });

    $('viewSwitch').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.view === 'plate') showPlate(); else openSheet(null);
    });
    $('zoomIn').addEventListener('click', () => mat.zoomBy(1.4));
    $('zoomOut').addEventListener('click', () => mat.zoomBy(1 / 1.4));
    $('zoomFit').addEventListener('click', () => mat.fit());
    $('previousSheet').addEventListener('click', () => stepSheet(-1));
    $('nextSheet').addEventListener('click', () => stepSheet(1));
    $('printOne').addEventListener('click', () => print(grid.total === 1 ? 0 : mat.focus));
    $('savePdf').addEventListener('click', savePdf);
    $('print').addEventListener('click', () => print(null));
    $('saveSvg').addEventListener('click', saveSvg);
    $('reset').addEventListener('click', () => {
      const before = state;
      state = L.sanitize(null); view = 'plate'; mat.assemble(0);
      render();
      toast('Taslak baştan başladı.', 'Geri al', () => { state = before; render(); });
    });

    document.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey || $('localFonts').open || e.target.matches('input, textarea, .face')) return;
      const act = { '+': () => mat.zoomBy(1.4), '=': () => mat.zoomBy(1.4), '-': () => mat.zoomBy(1 / 1.4), 0: () => mat.fit() }[e.key]
        || (view === 'sheets' && { ArrowRight: () => stepSheet(1), ArrowLeft: () => stepSheet(-1), Escape: () => mat.focus === null ? showPlate() : openSheet(null) }[e.key]);
      if (act) { e.preventDefault(); act(); }
    });

    // Ctrl+P prints the sheets too, never the page itself.
    window.addEventListener('beforeprint', fillPrintRoot);
    // The sheets stay in place: some mobile browsers report the end of printing too early.
    window.addEventListener('afterprint', () => { printing = null; });
  }

  /* ---------- start ---------- */

  async function start() {
    const name = L.fit({ ...L.DEFAULTS, text: 'STENCIL MAKER', sizeBy: 'letter', letterHeight: 100, inset: 0 }, S.fonts.face('blackops'));
    $('brand').innerHTML = `<svg viewBox="0 0 ${name.W} ${name.H}" role="img" aria-label="Stencil Maker"><path d="${pathOf(name)}"/></svg>`;

    const loaded = S.store.load();
    state = loaded.state;
    const saved = await S.store.loadFont();
    if (saved && saved.blob) {
      try { custom = await readFont(saved.blob, saved.name || 'Font'); }
      catch (e) { if (state.font === 'custom') toast(FONT_TROUBLE[e.code] || FONT_TROUBLE.damaged); }
    }
    if (state.font === 'custom' ? !custom : !S.fonts.byId.has(state.font) || state.font === 'nationalpark') state.font = FALLBACK;
    if (loaded.spacingMm) {
      // Older drafts kept letter spacing in millimetres; it now follows the letter height.
      const { cap } = L.fit(state, face());
      if (cap) state = L.sanitize({ ...state, letterSpacing: Math.round(loaded.spacingMm / cap * 100) });
    }
    bind();
    compute();
    if (grid.pieces.length > 1 && !trouble.paper) mat.spread = mat.wanted = 1; // the pieces come together once, on arrival
    render();
    if (mat.spread) { mat.go(1, null, 0); mat.assemble(1100); }
    document.documentElement.dataset.ready = 'true';
  }
  start();

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});
})(globalThis.Stencil);
