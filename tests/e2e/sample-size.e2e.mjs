// End-to-end check of the eyedropper sample size (3×3 and 5×5 average) in a real Chromium with
// the built extension. The page is white with one black pixel at (50, 50) in a canvas, so the
// expected averages are exact: 8/9 of 255 = #e3e3e3 for 3×3, 24/25 of 255 = #f5f5f5 for 5×5.
// The 1 px setting uses the browser's native EyeDropper, which has no headless UI to drive;
// its routing is checked as "no averaging layer appears".
//
//   pnpm exec wxt build
//   PLAYWRIGHT=/path/to/playwright/index.mjs CHROME=/path/to/chrome node tests/e2e/sample-size.e2e.mjs
//
// Exits non-zero when any check fails.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const CHROME = process.env.CHROME;
if (!CHROME) throw new Error('Set CHROME to a Chromium or Chrome for Testing binary');
const BUILT = path.join(repo, '.output/chrome-mv3');
if (!fs.existsSync(path.join(BUILT, 'manifest.json'))) throw new Error('Run `pnpm exec wxt build` first');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dtp-e2e-'));
const EXT = path.join(work, 'ext');
fs.cpSync(BUILT, EXT, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
// Test copy only; the shipped manifest has none. captureVisibleTab accepts <all_urls> or activeTab, and a
// headless run cannot click the toolbar icon to be given activeTab.
manifest.host_permissions = ['<all_urls>'];
fs.writeFileSync(path.join(EXT, 'manifest.json'), JSON.stringify(manifest));
const sleep = ms => new Promise(r => setTimeout(r, ms));

const PAGE = `<!doctype html><meta charset="utf-8"><title>Sample size</title>
<style>html, body { margin: 0; background: #fff; } canvas { position: absolute; left: 0; top: 0; }
  #tall { height: 3000px; }</style>
<canvas id="c" width="100" height="100"></canvas><div id="tall"></div>
<script>
  const ctx = document.getElementById('c').getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 100, 100);
  ctx.fillStyle = '#000'; ctx.fillRect(50, 50, 1, 1);
</script>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(PAGE);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;

const PORT = 9300 + Math.floor(Math.random() * 300);
const proc = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(work, 'profile')}`, '--no-first-run', '--no-default-browser-check',
  '--enable-unsafe-extension-debugging', `--load-extension=${EXT}`, '--disable-features=DisableLoadExtensionCommandLineSwitch', '--headless=new', '--no-sandbox', '--window-size=1280,900', 'about:blank',
], { stdio: 'ignore' });

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  if (!ok) failures++;
};

let browser;
for (let i = 0; i < 80 && !browser; i++) {
  try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`); } catch { await sleep(250); }
}
if (!browser) throw new Error('Could not reach the browser');
const bcdp = await browser.newBrowserCDPSession();
let extId;
for (let i = 0; i < 80 && !extId; i++) {
  // Newer Chrome builds carry component extensions with service workers of their own, so the id is
  // read from the welcome tab this extension opens on install, not from the first worker found.
  const welcome = (await bcdp.send('Target.getTargets')).targetInfos.find(t => t.type === 'page' && /^chrome-extension:\/\/[a-p]{32}\/welcome\.html/.test(t.url));
  extId = welcome && new URL(welcome.url).host;
  if (!extId) await sleep(250);
}
if (!extId) throw new Error('The extension did not load');

try {
  const ctx = browser.contexts()[0];
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(ORIGIN, { waitUntil: 'load' });
  await page.bringToFront();

  // Same arrangement as palette.e2e.mjs: the test copy has host permissions, so the service
  // worker can inject and capture as the toolbar click's activeTab grant would allow.
  const target = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.type === 'service_worker' && t.url.includes(extId));
  const workerSocket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => { workerSocket.onopen = r; });
  let seq = 0;
  /** Evaluate an async expression in the extension's service worker. */
  const inWorker = expression => new Promise((resolve, reject) => {
    const id = ++seq;
    const onMessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id !== id) return;
      workerSocket.removeEventListener('message', onMessage);
      if (m.result?.exceptionDetails) reject(new Error(m.result.exceptionDetails.exception?.description));
      else resolve(m.result?.result?.value);
    };
    workerSocket.addEventListener('message', onMessage);
    workerSocket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  const setSample = value => inWorker(`chrome.storage.local.set({ eyedropperSample: ${JSON.stringify(value)} })`);
  const recent = async () => JSON.parse(await inWorker("chrome.storage.local.get('recentColors').then(v => JSON.stringify(v.recentColors ?? []))"));
  const started = await inWorker(`(async () => {
    const [tab] = await chrome.tabs.query({ url: ${JSON.stringify(`${ORIGIN}/*`)} });
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['/content-scripts/content.js'] });
    return chrome.tabs.sendMessage(tab.id, { action: 'dtp:activate', toolId: 'color-picker' });
  })()`);
  check('the Color Picker started', started?.ok === true, JSON.stringify(started));
  await sleep(300);

  // The inspector is in a closed shadow root; a point it covers hit-tests to its host element.
  const hostAt = (x, y) => page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.localName === 'dtp-inspector', [x, y]);
  const layerUp = () => hostAt(640, 300);
  const alive = () => page.evaluate(() => Boolean(document.querySelector('dtp-inspector')));

  /** Press E and wait for the capture (Chrome's rate limit spaces captures 550 ms apart). */
  const startPick = async () => {
    await page.mouse.move(10, 400);
    await page.keyboard.press('e');
    await sleep(1600);
  };

  check('no averaging layer before E', !(await layerUp()));

  // 3×3 around the black pixel.
  await setSample(3);
  await startPick();
  check('3×3: the crosshair layer covers the page after E', await layerUp());
  await page.mouse.move(50.5, 50.5);
  await page.mouse.click(50.5, 50.5);
  await sleep(300);
  check('3×3: the layer is gone after the click', !(await layerUp()));
  check('3×3: the pick is the mean of nine pixels, #e3e3e3', (await recent())[0] === '#e3e3e3', JSON.stringify(await recent()));
  check('3×3: the tool is still running', await alive());

  // 5×5 around the same pixel.
  await setSample(5);
  await startPick();
  await page.mouse.click(50.5, 50.5);
  await sleep(300);
  check('5×5: the pick is the mean of twenty-five pixels, #f5f5f5', (await recent())[0] === '#f5f5f5', JSON.stringify(await recent()));

  // A point on a pixel next to the black one: the 3×3 window still reaches it, 5×5 too.
  await setSample('3'); // a form value stored as text is still understood
  await startPick();
  await page.mouse.click(51.5, 50.5);
  await sleep(300);
  check('3×3 on a neighbour still includes the black pixel', (await recent())[0] === '#e3e3e3', JSON.stringify(await recent()));

  // At the very corner the window is cut off, over white only.
  await setSample(5);
  await startPick();
  await page.mouse.click(0.5, 0.5);
  await sleep(300);
  check('a pick at the corner averages the pixels that exist, #ffffff', (await recent())[0] === '#ffffff', JSON.stringify(await recent()));

  // Our own tool bar is hidden while the page is captured: the pixel under it is the page's white.
  const barY = await page.evaluate(() => window.innerHeight - 20);
  check('precondition: the tool bar is under the point', await hostAt(640, barY));
  await setSample(3);
  await startPick();
  await page.mouse.click(640, barY);
  await sleep(300);
  check('the tool bar is not in the sample (#ffffff)', (await recent())[0] === '#ffffff', JSON.stringify(await recent()));

  // Esc cancels the pick and leaves the tool running.
  const before = JSON.stringify(await recent());
  await startPick();
  check('Esc test: the layer is up', await layerUp());
  await page.keyboard.press('Escape');
  await sleep(300);
  check('Esc removes the layer', !(await layerUp()));
  check('Esc picked nothing', JSON.stringify(await recent()) === before);
  check('Esc cancelled the pick, not the tool', await alive());

  // Scrolling would misalign the capture, so it cancels.
  await startPick();
  check('scroll test: the layer is up', await layerUp());
  await page.evaluate(() => window.scrollTo(0, 40));
  await sleep(300);
  check('a scroll removes the layer', !(await layerUp()));
  check('a scroll picked nothing', JSON.stringify(await recent()) === before);
  await page.evaluate(() => window.scrollTo(0, 0));

  // Esc, a scroll, or a second E while the capture is still pending (it takes about a second).
  await setSample(3);
  await page.mouse.move(10, 400);
  await page.keyboard.press('e');
  await sleep(50);
  await page.keyboard.press('Escape');
  await sleep(1800);
  check('Esc during the capture cancels the pick, not the tool', !(await layerUp()) && (await alive()));
  check('Esc during the capture picked nothing', JSON.stringify(await recent()) === before);

  await page.keyboard.press('e');
  await sleep(50);
  await page.evaluate(() => window.scrollTo(0, 60));
  await sleep(1800);
  check('a scroll during the capture cancels the pick', !(await layerUp()));
  check('a scroll during the capture picked nothing', JSON.stringify(await recent()) === before);
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(200);

  await page.keyboard.press('e');
  await sleep(50);
  await page.keyboard.press('e');
  await sleep(1800);
  check('E twice runs one pick: the layer is up', await layerUp());
  await page.keyboard.press('Escape');
  await sleep(300);
  check('E twice runs one pick: one Esc clears it', !(await layerUp()) && (await alive()));

  // The swatch shows before the mouse moves again, and keys other than Esc are left to the page.
  await startPick();
  check('keys other than Esc do not end the pick', await (async () => { await page.keyboard.press('x'); await sleep(200); return layerUp(); })());
  await page.keyboard.press('Escape');
  await sleep(300);

  // 1 px, and anything that is not an offered size, stay on the native picker: no layer.
  for (const value of [1, undefined, 2, 'big', 9]) {
    await inWorker(value === undefined ? "chrome.storage.local.remove('eyedropperSample')" : `chrome.storage.local.set({ eyedropperSample: ${JSON.stringify(value)} })`);
    await page.mouse.move(10, 400);
    await page.keyboard.press('e');
    await sleep(900);
    check(`sample size ${JSON.stringify(value)} does not open the averaging layer`, !(await layerUp()));
    await page.keyboard.press('Escape');
    await sleep(200);
    if (!(await alive())) {
      await inWorker(`(async () => {
        const [tab] = await chrome.tabs.query({ url: ${JSON.stringify(`${ORIGIN}/*`)} });
        await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['/content-scripts/content.js'] });
        return chrome.tabs.sendMessage(tab.id, { action: 'dtp:activate', toolId: 'color-picker' });
      })()`);
      await sleep(300);
    }
  }
} finally {
  proc.kill();
  server.close();
}
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
