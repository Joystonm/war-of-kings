// Screenshot the model harness with the globally installed Puppeteer + system Chrome.
const path = require('node:path');
const { execSync, spawn } = require('node:child_process');

const globalRoot = execSync('npm root -g', { encoding: 'utf8' }).trim();
const puppeteer = require(path.join(globalRoot, 'puppeteer'));

const url = process.argv[2] || 'http://127.0.0.1:4173/__harness.html';
const out = process.argv[3] || 'docs/asset-previews/pawn-render.png';
const readyFlag = process.argv[4] || '__MODEL_READY';
const errorFlag = process.argv[5] || '__MODEL_ERROR';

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
      '--window-size=1280,900',
    ],
    defaultViewport: { width: 1280, height: 900, deviceScaleFactor: 1 },
  });
  const page = await browser.newPage();
  const logs = [];
  page.on('console', (msg) => logs.push(`[console.${msg.type()}] ${msg.text()}`));
  page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message}`));
  page.on('requestfailed', (req) => logs.push(`[requestfailed] ${req.url()} ${req.failure()?.errorText}`));
  page.on('response', (res) => { if (res.status() >= 400) logs.push(`[http ${res.status()}] ${res.url()}`); });
  await page.goto(url, { waitUntil: 'networkidle0', timeout: 60000 });
  try {
    await page.waitForFunction(
      (r, e) => window[r] === true || typeof window[e] === 'string',
      { timeout: 45000 },
      readyFlag,
      errorFlag,
    );
  } catch (error) {
    logs.push(`[wait-timeout] ${error.message}`);
  }
  const state = await page.evaluate(
    (r, e) => ({ ready: window[r], error: window[e], info: window.__MODEL_INFO ?? window.__GAME_DEBUG ?? null }),
    readyFlag,
    errorFlag,
  );
  await new Promise((resolve) => setTimeout(resolve, 800));
  await page.screenshot({ path: out, fullPage: false });
  console.log(JSON.stringify({ state, logs }, null, 2));
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
