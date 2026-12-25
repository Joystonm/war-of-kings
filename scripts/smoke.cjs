// Quick smoke test: load the built game, wait for the menu, report console errors, screenshot.
// Usage: node scripts/smoke.cjs [url] [out.png] [width] [height]
const path = require('node:path');
const { execSync } = require('node:child_process');

const globalRoot = execSync('npm root -g', { encoding: 'utf8' }).trim();
const puppeteer = require(path.join(globalRoot, 'puppeteer'));

const url = process.argv[2] || 'http://127.0.0.1:4321/?noadapt=1';
const out = process.argv[3] || 'docs/screenshots/smoke-menu.png';
const width = Number(process.argv[4] || 1440);
const height = Number(process.argv[5] || 900);

(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: 'new',
    args: [
      '--no-sandbox',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--window-size=' + width + ',' + height,
      '--autoplay-policy=no-user-gesture-required',
    ],
    defaultViewport: { width, height, deviceScaleFactor: 1 },
  });
  const page = await browser.newPage();
  const logs = [];
  page.on('console', (msg) => {
    const t = msg.type();
    if (t === 'error' || t === 'warning') logs.push(`[console.${t}] ${msg.text()}`);
  });
  page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message}`));
  page.on('requestfailed', (req) => logs.push(`[requestfailed] ${req.url()} ${req.failure()?.errorText}`));
  page.on('response', (res) => {
    if (res.status() >= 400) logs.push(`[http ${res.status()}] ${res.url()}`);
  });

  const started = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  try {
    await page.waitForFunction(() => window.__WOK_DEBUG && window.__WOK_DEBUG.phase === 'menu' && !document.querySelector('.loading'), { timeout: 90000 });
  } catch (error) {
    logs.push(`[wait-timeout] ${error.message}`);
  }
  const elapsed = Date.now() - started;
  const state = await page.evaluate(() => ({
    debug: window.__WOK_DEBUG || null,
    canvasReady: Boolean(window.__WOK_CANVAS_READY),
    loading: Boolean(document.querySelector('.loading')),
    menu: Boolean(document.querySelector('.menu')),
    bodyText: document.body.innerText.slice(0, 400),
  }));
  await new Promise((r) => setTimeout(r, 1200));
  await page.screenshot({ path: out });
  console.log(JSON.stringify({ elapsedMs: elapsed, state, logs }, null, 2));
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
