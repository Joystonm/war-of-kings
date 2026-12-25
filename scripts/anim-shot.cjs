// Screenshot the animation harness (dev tool). Usage:
//   node scripts/anim-shot.cjs "<harness url>" <out.png> [w h]
// The harness page renders a contact sheet of skinned clones posed at sampled clip times.
const path = require('node:path');
const { execSync } = require('node:child_process');

const globalRoot = execSync('npm root -g', { encoding: 'utf8' }).trim();
const puppeteer = require(path.join(globalRoot, 'puppeteer'));

const url = process.argv[2];
const out = process.argv[3] || 'docs/_rigtest/sheet.png';
const width = Number(process.argv[4] || 1600);
const height = Number(process.argv[5] || 560);

(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: 'new',
    args: [
      '--no-sandbox', '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader', `--window-size=${width},${height}`,
    ],
    defaultViewport: { width, height, deviceScaleFactor: 1 },
  });
  const page = await browser.newPage();
  const logs = [];
  page.on('console', (msg) => logs.push(`[console.${msg.type()}] ${msg.text()}`));
  page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message}`));
  page.on('requestfailed', (req) => logs.push(`[requestfailed] ${req.url()} ${req.failure()?.errorText}`));
  page.on('response', (res) => { if (res.status() >= 400) logs.push(`[http ${res.status()}] ${res.url()}`); });
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  try {
    await page.waitForFunction(() => window.__ANIM_READY === true || typeof window.__ANIM_ERROR === 'string', { timeout: 90000 });
  } catch (error) {
    logs.push(`[wait-timeout] ${error.message}`);
  }
  const info = await page.evaluate(() => ({ ready: window.__ANIM_READY, error: window.__ANIM_ERROR, info: window.__ANIM_INFO ?? null }));
  await new Promise((resolve) => setTimeout(resolve, 400));
  await page.screenshot({ path: out, fullPage: false });
  console.log(JSON.stringify({ info, logs }, null, 1));
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
