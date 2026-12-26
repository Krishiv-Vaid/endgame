// Drives the board, the review page and the packaged extension in a real
// browser. Needs Playwright, the WebAssembly engine and extension/build.sh.
//   node gui/tests/ui.cjs [folder for screenshots]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '../static');
const shots = process.argv[2];
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', wasm: 'application/wasm', png: 'image/png' };
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[file.split('.').pop()] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
const errors = [];
const watch = (p) => { p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); return p; };
const shot = (p, name) => (shots ? p.screenshot({ path: path.join(shots, `${name}.png`) }) : null);

async function square(p, sq, flipped = false) {
  const r = await p.locator('#board').boundingBox();
  let f = 'abcdefgh'.indexOf(sq[0]), k = 8 - +sq[1];
  if (flipped) { f = 7 - f; k = 7 - k; }
  return [r.x + ((f + 0.5) * r.width) / 8, r.y + ((k + 0.5) * r.height) / 8];
}
const click = async (p, sq, flipped) => p.mouse.click(...await square(p, sq, flipped));
async function drag(p, a, b) {
  await p.mouse.move(...await square(p, a));
  await p.mouse.down();
  await p.mouse.move(...await square(p, b), { steps: 4 });
  await p.mouse.up();
}
const moves = (p) => p.locator('#moves .mv[data-ply]').allInnerTexts();
const setting = async (p, key, value) => {
  await p.click('#settingsBtn');
  await p.click(value === undefined ? `input[data-key=${key}]` : `[data-key=${key}][data-value=${value}]`);
  await p.click('[data-close]');
};

async function play(browser, base) {
  const p = watch(await (await browser.newContext({ viewport: { width: 1360, height: 820 } })).newPage());
  await p.goto(base);
  assert.ok(await p.locator('#evalBar').isHidden(), 'no evaluation bar before a game');
  for (const [width, height] of [[1367, 683], [1440, 797], [1360, 820]]) { // sharp pieces: squares on whole pixels
    await p.setViewportSize({ width, height });
    const box = await p.locator('#board').boundingBox();
    assert.ok([box.x, box.y, box.width / 8].every(Number.isInteger), `board on whole pixels: ${JSON.stringify(box)}`);
  }
  await p.click('[data-level="1"]');
  await p.click('#setupPane button[type=submit]');
  await p.waitForSelector('text=Your move');
  assert.ok(await p.locator('#evalBar').isHidden(), 'no evaluation bar during a game');

  // Legal moves: none, of one piece, of all pieces.
  assert.equal(await p.locator('.b-marks i').count(), 0);
  await click(p, 'e2');
  assert.equal(await p.locator('.b-marks i').count(), 2);
  await click(p, 'e5'); // not legal: deselects
  assert.equal((await moves(p)).length, 0);
  // Right-click while holding a piece: it goes back and is not selected, wherever the pointer is.
  for (const away of ['e4', null]) {
    const home = await p.locator('.b-piece').evaluateAll((l) => l.map((x) => x.style.transform));
    await p.mouse.move(...await square(p, 'e2'));
    await p.mouse.down();
    if (away) await p.mouse.move(...await square(p, away), { steps: 4 });
    else await p.mouse.move(5, 400, { steps: 4 });
    assert.equal(await p.locator('.b-piece.dragging').count(), 1);
    await p.mouse.down({ button: 'right' });
    assert.equal(await p.locator('.b-piece.dragging').count(), 0);
    assert.equal(await p.locator('.b-marks i').count(), 0);
    assert.deepEqual(await p.locator('.b-piece').evaluateAll((l) => l.map((x) => x.style.transform)), home);
    await p.mouse.up({ button: 'right' });
    await p.mouse.up();
    assert.equal((await moves(p)).length, 0);
    assert.equal(await p.locator('.b-arrows g').count(), 0);
  }
  await setting(p, 'legal', 'all');
  assert.equal(await p.locator('.b-marks i').count(), 16);
  assert.equal(await p.locator('.b-hl .mover').count(), 10);
  await setting(p, 'legal', 'off');
  await click(p, 'e2');
  assert.equal(await p.locator('.b-marks i').count(), 0);
  await setting(p, 'legal', 'selected');

  await drag(p, 'e2', 'e4');
  await p.waitForFunction(() => document.querySelectorAll('#moves [data-ply]').length === 2);
  assert.equal((await moves(p))[0], 'e4');
  await p.keyboard.press('ArrowLeft');
  assert.ok(await p.locator('#next').isEnabled());
  await p.keyboard.press('End');
  await p.reload(); // the game survives
  assert.equal((await moves(p)).length, 2);
  await p.click('#undoBtn');
  await p.waitForFunction(() => !document.querySelector('#moves [data-ply]'));

  // Promotion, then checkmate and the review of the game.
  await p.click('#newBtn');
  await p.click('summary');
  await p.fill('#fenInput', '7k/P7/6K1/8/8/8/8/8 w - - 0 1');
  await p.click('#setupPane button[type=submit]');
  await click(p, 'a7');
  await click(p, 'a8');
  await p.waitForSelector('.b-promo button');
  await shot(p, 'promotion');
  await p.click('.b-promo [data-p=q]');
  await p.waitForSelector('#gameOver:not([hidden])');
  assert.equal(await p.innerText('#resultTitle'), 'You won!');
  assert.deepEqual(await moves(p), ['a8=Q#']);
  await p.waitForTimeout(400);
  await shot(p, 'game-over');
  await p.click('#reviewBtn');
  await p.waitForSelector('#reviewView:not([hidden])');
  await p.waitForFunction(() => document.querySelector('#stopBtn span').textContent === 'Done', null, { timeout: 30000 });

  // Analysis: three lines, for both sides, with branching.
  await p.goto(`${base}#analysis`);
  await p.waitForFunction(() => document.querySelectorAll('#lines .line span').length === 3, null, { timeout: 20000 });
  await click(p, 'd2'); await click(p, 'd4');
  await click(p, 'd7'); await click(p, 'd5');
  await p.keyboard.press('ArrowLeft');
  await click(p, 'g8'); await click(p, 'f6');
  assert.deepEqual(await moves(p), ['d4', 'Nf6']);
  await p.keyboard.press('f');
  await click(p, 'c2', true); await click(p, 'c4', true);
  assert.equal((await moves(p)).length, 3);
  assert.ok(await p.locator('#evalBar').isVisible(), 'evaluation bar in analysis');
  // Loading a game while the start position is analysed must not report the cancelled search as an error.
  await p.keyboard.press('Home');
  await p.waitForTimeout(300);
  await p.click('#loadBtn');
  await p.fill('#loadText', '1. e4 e5 2. Nf3');
  await p.click('#loadDialog [value=ok]');
  assert.deepEqual(await moves(p), ['e4', 'e5', 'Nf3']);
  await p.waitForTimeout(200);
  assert.equal(await p.innerText('#toast'), '');
  await p.waitForFunction(() => document.querySelectorAll('#lines .line span').length === 3, null, { timeout: 20000 });
  await shot(p, 'analysis');
  await p.click('#navPlay'); // the finished game is still there
  assert.deepEqual(await moves(p), ['a8=Q#']);
}

async function download(browser, base) {
  const p = watch(await (await browser.newContext({ viewport: { width: 1360, height: 820 } })).newPage());
  await p.goto(`${base}review.html`);
  await p.click('nav [aria-label=Download]');
  await p.waitForSelector('text=Load unpacked');
  await shot(p, 'download');
  assert.equal(await p.getAttribute('#zip', 'href'), 'endgame-extension.zip'); // where pages.yml puts it
  await p.setViewportSize({ width: 390, height: 780 });
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling');
  await shot(p, 'download-phone');
  await p.click('main >> text=Review a game');
  await p.waitForSelector('#pgnForm');
  await shot(p, 'review-start');
}

async function phone(browser, base) {
  const p = watch(await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })).newPage());
  await p.goto(base);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling');
  await shot(p, 'phone');
  await p.click('#setupPane button[type=submit]');
  await p.waitForSelector('text=Your move');
  await p.touchscreen.tap(...await square(p, 'e2'));
  await p.touchscreen.tap(...await square(p, 'e4'));
  await p.waitForFunction(() => document.querySelectorAll('#moves [data-ply]').length === 2);
  await p.click('#settingsBtn');
  await shot(p, 'phone-settings');
}

async function extension() {
  const dir = path.join(__dirname, '../../extension/dist/endgame-extension');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'endgame-ext-'));
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`], viewport: { width: 1360, height: 820 },
  });
  try {
    // An unpacked extension's ID comes from its path.
    const id = [...require('node:crypto').createHash('sha256').update(dir).digest('hex').slice(0, 32)].map((c) => 'abcdefghijklmnop'[parseInt(c, 16)]).join('');
    const pop = watch(await ctx.newPage());
    await pop.setViewportSize({ width: 320, height: 420 });
    await pop.goto(`chrome-extension://${id}/popup.html`);
    await pop.waitForFunction(() => document.querySelector('#detected').textContent.startsWith('Open a finished'));
    await shot(pop, 'popup');
    const p = watch(await ctx.newPage());
    await p.goto(`chrome-extension://${id}/review.html?src=pgn`);
    assert.equal(await p.locator('.site-only:visible').count(), 0);
    await p.fill('#pgnText', '[White "A"]\n[Black "B"]\n[Result "*"]\n\n1. e4 *');
    await p.click('#pgnForm button');
    assert.match(await p.innerText('#message'), /\S/); // unfinished games are refused
    await p.fill('#pgnText', '[White "<img src=x onerror=alert(1)>"]\n[Black "B"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1');
    await p.click('#pgnForm button');
    await p.waitForSelector('#reviewView:not([hidden])');
    assert.equal(await p.locator('img[src=x]').count(), 0, 'names are escaped');
    await p.click('[data-speed=fast]');
    await p.waitForFunction(() => document.querySelector('#stopBtn span').textContent === 'Done', null, { timeout: 30000 });
    await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight');
    await p.waitForTimeout(300);
    assert.match(await p.innerText('#coach'), /^\S+\s+g4 is a blunder/);
    await shot(p, 'extension');
  } finally {
    await ctx.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

(async () => {
  await new Promise((r) => { server.listen(0, r); });
  const base = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch();
  try {
    for (const [name, run] of [['play and analysis', () => play(browser, base)], ['download page', () => download(browser, base)], ['phone', () => phone(browser, base)], ['extension', extension]]) {
      await run();
      assert.deepEqual(errors, []);
      console.log(`${name}: ok`);
    }
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
