'use strict';
/* Browser tests: `npm run test:e2e`. Needs Playwright's Chromium, or CHROMIUM_PATH. */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let url, server, browser;

test.before(async () => {
  server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname), file = path.resolve(root, '.' + (name === '/' ? '/index.html' : name));
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (error, data) => {
      if (error) { res.writeHead(404).end(); return; }
      res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream').end(data);
    });
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
test.after(async () => { await browser?.close(); server.closeAllConnections(); await new Promise(done => server.close(done)); });

/* Runs a test in its own context, with animations off, and fails on any page error. */
function check(name, work, options = {}) {
  test(name, async () => {
    const context = await browser.newContext({ viewport: { width: 1300, height: 900 }, acceptDownloads: true, reducedMotion: 'reduce', serviceWorkers: 'block', ...options });
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(8000);
    page.on('pageerror', e => errors.push(e.stack));
    await open(page);
    await work(page, context);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
async function open(page, address = url) { await page.goto(address); await page.waitForSelector('html[data-ready]'); }
const settle = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
async function fill(page, values) { for (const [id, value] of Object.entries(values)) await page.fill('#' + id, String(value)); await settle(page); }
const text = (page, id) => page.textContent('#' + id);
const click = async (page, selector) => { await page.click(selector); await settle(page); };
async function download(page, button) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.click(button)]);
  return { name: file.suggestedFilename(), data: fs.readFileSync(await file.path()) };
}
const openPaper = page => page.evaluate(() => { document.getElementById('paper').open = true; });
/* What the browser would send to the printer. */
const printed = (page, action = () => window.dispatchEvent(new Event('beforeprint'))) => page.evaluate(run => {
  window.print = () => {};
  new Function(`(${run})()`)();
  return [...document.querySelectorAll('#printRoot > svg')].map(s => ({ label: s.getAttribute('aria-label'), width: s.getAttribute('width'), height: s.getAttribute('height') }));
}, action.toString());

check('the default name becomes three strips on one page', async page => {
  assert.match(await text(page, 'summary'), /^1 A4, yatay: 3 parça\./);
  assert.match(await text(page, 'nestSay'), /3 yerine 1 sayfa/);
  assert.equal(await page.locator('.piece').count(), 3);
  assert.deepEqual(await printed(page), [{ label: 'A1–A3', width: '297mm', height: '210mm' }]);
});

check('turning nesting off prints full sheets with a cover', async page => {
  await click(page, '#nest');
  assert.match(await text(page, 'summary'), /^3 A4, yatay \+ kapak\./);
  assert.match(await text(page, 'nestSay'), /^Açarsan 3 yerine 1 sayfa$/);
  assert.deepEqual((await printed(page)).map(p => p.label), ['Kapak', 'A1', 'A2', 'A3']);
  await openPaper(page);
  await click(page, '#cover');
  assert.equal((await printed(page)).length, 3);
  await click(page, '[value=portrait]');
  assert.match(await text(page, 'summary'), /^4 A4, dikey\./);
});

check('PDF download is a real PDF named after the text', async page => {
  await fill(page, { text: 'GÜNEŞ IŞIĞI' });
  const { name, data } = await download(page, '#savePdf');
  assert.equal(name, 'stencil-gunes-isigi-600x120mm.pdf');
  assert.equal(data.subarray(0, 8).toString(), '%PDF-1.7');
  assert.match(data.toString('latin1'), /\/PrintScaling \/None/);
  assert.match(await text(page, 'toast'), /PDF indirildi: \d+ sayfa/);
});

check('SVG download is one real-size piece made of outlines', async page => {
  const { name, data } = await download(page, '#saveSvg'), svg = data.toString();
  assert.equal(name, 'stencil-advantage-spring-600x120mm.svg');
  assert.match(svg, /width="600mm" height="120mm"/);
  assert.doesNotMatch(svg, /<text|font-family/);
});

check('sizes accept a comma, follow the unit and step with the arrow keys', async page => {
  await fill(page, { width: '45,5' });
  assert.match(await page.textContent('.mat-svg'), /45,5 cm/);
  await click(page, '[value=mm]');
  assert.equal(await page.inputValue('#width'), '455');
  await page.focus('#width'); await page.keyboard.press('Shift+ArrowUp'); await settle(page);
  assert.equal(await page.inputValue('#width'), '465');
  await click(page, '[value=in]');
  await page.locator('#text').focus(); await settle(page);
  assert.equal(await page.inputValue('#width'), '18,3071');
  await fill(page, { width: 'abc' });
  assert.ok(await page.locator('.entry.bad').count(), 'nonsense is marked');
  await page.locator('#text').focus(); await page.waitForTimeout(30);
  assert.equal(await page.inputValue('#width'), '18,3071', 'and the last good value returns');
});

check('switching to letter height keeps the letters, then sets them', async page => {
  await click(page, '[value=letter]');
  assert.equal(await page.inputValue('#letterHeight'), '3,66');
  await fill(page, { letterHeight: 10 });
  assert.match(await text(page, 'sizeSay'), /^Plaka 162 × 11 cm olur/);
  assert.match(await page.textContent('.mat-svg'), /100 mm/);
});

check('unused height can be trimmed away', async page => {
  assert.match(await text(page, 'sizeSay'), /Yükseklikte .* boş kalıyor/);
  await click(page, '#trim');
  assert.equal(await page.inputValue('#height'), '4,67');
  assert.ok(await page.isHidden('#trim'));
});

check('a plain font is bridged, kept after reload, and can be removed', async page => {
  await page.setInputFiles('#fontFile', path.join(__dirname, 'fixtures/anton.ttf'));
  await page.waitForSelector('[data-face=custom][aria-checked=true]');
  await fill(page, { text: 'ABO' });
  assert.match(await text(page, 'bridgeSay'), /A, B, O içindeki parçalar düşmesin diye köprü eklendi/);
  await click(page, '#bridges');
  assert.match(await text(page, 'bridgeSay'), /A, B, O kesilince ortası düşer/);
  await click(page, '#bridges');
  await page.reload(); await page.waitForSelector('html[data-ready]');
  assert.equal(await page.getAttribute('[data-face=custom]', 'aria-checked'), 'true');
  await page.click('#fontDrop');
  await page.waitForFunction(() => !document.querySelector('[data-face=custom]'));
  await page.click('#toast button');
  await page.waitForSelector('[data-face=custom][aria-checked=true]');
});

check('unreadable fonts are explained and change nothing', async page => {
  await page.setInputFiles('#fontFile', { name: 'x.woff', mimeType: 'font/woff', buffer: Buffer.from('wOF2 something else entirely') });
  await page.waitForFunction(() => /WOFF2 dosyası okunamıyor/.test(document.getElementById('toast').textContent));
  assert.equal(await page.locator('[data-face=custom]').count(), 0);
});

check('missing Turkish letters are built, other missing letters block output', async page => {
  await click(page, '[data-face=stardos]');
  await fill(page, { text: 'ŞİĞ' });
  assert.match(await text(page, 'fontSay'), /Ş, İ, Ğ yoktu/);
  assert.ok(await page.isEnabled('#savePdf'));
  await fill(page, { text: 'AЖ' });
  assert.match(await text(page, 'summary'), /Bu fontta Ж yok/);
  for (const id of ['savePdf', 'print', 'saveSvg']) assert.ok(await page.isDisabled('#' + id), id);
});

check('nothing blank or stale is ever printed', async page => {
  await fill(page, { text: '  ' });
  assert.match(await text(page, 'summary'), /Kesilecek yazıyı gir/);
  assert.deepEqual(await printed(page), []);
  assert.match(await text(page, 'printRoot'), /Kesilecek yazıyı gir/, 'Ctrl+P prints the reason, not a blank page');
  await fill(page, { text: 'DOLU' });
  // Clearing the text and printing before the next frame must still see the change.
  const pages = await printed(page, () => {
    const t = document.getElementById('text');
    t.value = ''; t.dispatchEvent(new Event('input'));
    document.getElementById('savePdf').click(); window.dispatchEvent(new Event('beforeprint'));
  });
  assert.deepEqual(pages, []);
});

check('SVG stays available when only the paper settings are impossible', async page => {
  await openPaper(page);
  await fill(page, { margin: 50, overlap: 100 });
  await click(page, '[value=landscape]');
  await fill(page, { width: 9000, height: 9000 });
  assert.ok(await page.isDisabled('#savePdf'));
  assert.ok(await page.isEnabled('#saveSvg'));
});

check('pages can be opened one by one and reprinted alone', async page => {
  await click(page, '#nest');
  await click(page, '[data-view=sheets]');
  assert.equal(await text(page, 'sheetName'), '3 sayfa');
  await click(page, '#nextSheet'); await click(page, '#nextSheet');
  assert.equal(await text(page, 'sheetName'), 'A2 · 2/3');
  assert.deepEqual((await printed(page, () => document.getElementById('printOne').click())).map(p => p.label), ['A2']);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  assert.equal((await printed(page)).length, 4, 'the next print is complete again');
  await page.locator('#mat').click({ position: { x: 700, y: 60 } }); await settle(page);
  assert.equal(await text(page, 'sheetName'), '3 sayfa', 'clicking the mat closes the sheet');
  await page.keyboard.press('Escape'); await settle(page);
  assert.ok(await page.isHidden('#sheetBar'));
});

check('clicking a piece opens its page; zoom and pan work', async page => {
  const box = await page.locator('.piece').nth(1).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await settle(page);
  assert.equal(await text(page, 'sheetName'), 'A1–A3 · 1/1');
  await click(page, '#zoomIn');
  assert.equal(await text(page, 'zoomValue'), '140');
  const before = await page.locator('.world').getAttribute('transform');
  await page.mouse.move(700, 400); await page.mouse.down(); await page.mouse.move(760, 430, { steps: 4 }); await page.mouse.up();
  assert.notEqual(await page.locator('.world').getAttribute('transform'), before);
  await click(page, '#zoomFit');
  assert.equal(await text(page, 'zoomValue'), '100');
});

check('the draft survives a reload and a reset can be undone', async page => {
  await fill(page, { text: 'KALICI\nYAZI' });
  await page.reload(); await page.waitForSelector('html[data-ready]');
  assert.equal(await page.inputValue('#text'), 'KALICI\nYAZI');
  await click(page, '#reset');
  assert.equal(await page.inputValue('#text'), 'ADVANTAGE SPRING');
  await click(page, '#toast button');
  assert.equal(await page.inputValue('#text'), 'KALICI\nYAZI');
});

check('a version 2 draft opens with its settings', async page => {
  await page.evaluate(() => localStorage.setItem('stencil-maker-project', JSON.stringify({
    v: 2, text: 'ESKI', lineMode: 'single', font: 'usaaf', width: 300, height: 60, letterSpacing: 5, unit: 'mm', pageMargin: 12, overlap: 20, inkMode: 'outline'
  })));
  await page.reload(); await page.waitForSelector('html[data-ready]');
  assert.deepEqual([await page.inputValue('#text'), await page.inputValue('#width'), await page.inputValue('#margin'), await page.inputValue('#overlap')], ['ESKI', '300', '12', '20']);
  assert.equal(await page.getAttribute('[data-face=blackops]', 'aria-checked'), 'true', 'USAAF without a file falls back');
  assert.equal(await page.getAttribute('[value=outline]', 'aria-pressed'), 'true');
  assert.ok(Number(await page.inputValue('#letterSpacing')) > 0, 'millimetre spacing became a share of the letter height');
});

check('fonts are a radio group for the keyboard', async page => {
  await page.focus('[data-face=blackops]');
  await page.keyboard.press('ArrowRight'); await settle(page);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.face), 'bigshoulders');
  assert.equal(await page.getAttribute('[data-face=bigshoulders]', 'aria-checked'), 'true');
  assert.ok(await page.isVisible('#boldRow'));
});

check('nothing overflows a 320 px phone', async page => {
  for (const text of ['UZUN BİR GEMİ ADI\nİSTANBUL', 'A']) {
    await fill(page, { text });
    await openPaper(page);
    const wide = await page.evaluate(() => {
      const panel = document.getElementById('controls');
      return [document.documentElement.scrollWidth - innerWidth, panel.scrollWidth - panel.clientWidth];
    });
    assert.deepEqual(wide, [0, 0]);
  }
  await click(page, '[data-view=sheets]');
  const bar = await page.locator('#sheetBar').boundingBox();
  assert.ok(bar.x >= 0 && bar.x + bar.width <= 320);
}, { viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

check('works from file:// without a server', async page => {
  await open(page, 'file://' + path.join(root, 'index.html'));
  assert.match(await text(page, 'summary'), /^1 A4/);
  assert.ok(await page.evaluate(() => document.fonts.load('16px "National Park"').then(f => f.length > 0)));
});

check('works offline after the first visit', async (page, context) => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload(); await page.waitForSelector('html[data-ready]');
  assert.match(await text(page, 'summary'), /^1 A4/);
}, { serviceWorkers: 'allow' });
