// Captures the final presentation screenshots from the production build with all six Tripo3D GLBs.
// Usage: node scripts/final-shots.cjs [url]
const path = require('node:path');
const { execSync } = require('node:child_process');

const globalRoot = execSync('npm root -g', { encoding: 'utf8' }).trim();
const puppeteer = require(path.join(globalRoot, 'puppeteer'));
const url = process.argv[2] || 'http://127.0.0.1:4321/?noadapt=1';
const outDir = path.resolve(__dirname, '..', 'docs', 'screenshots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: 'new',
    args: ['--no-sandbox', '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1440,900'],
    defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
  });
  const page = await browser.newPage();
  const logs = [];
  const glbs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[console.${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  page.on('response', (res) => {
    const u = res.url();
    if (u.includes('/assets/models/')) glbs.push({ file: u.split('/').pop(), status: res.status(), bytes: Number(res.headers()['content-length'] || 0) });
    if (res.status() >= 400) logs.push(`[http ${res.status()}] ${u}`);
  });
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__WOK_DEBUG && window.__WOK_DEBUG.phase === 'menu' && !document.querySelector('.loading'), { timeout: 120000 });
  await sleep(1200);
  await page.screenshot({ path: path.join(outDir, '01-menu.png') });
  console.log('shot 01-menu.png');

  await page.evaluate(() => document.querySelector('.menu-item-primary').click());
  await page.waitForFunction(() => window.__WOK_SNAPSHOT().phase === 'playing', { timeout: 15000 });
  await sleep(5000);
  await page.screenshot({ path: path.join(outDir, '02-board-view.png') });
  console.log('shot 02-board-view.png');

  // Select e2 with a real click to show highlights + legal targets.
  const pos = await page.evaluate(() => window.__WOK_ACTIONS.squareToScreen('e2'));
  await page.mouse.move(pos.x, pos.y);
  await sleep(150);
  await page.mouse.click(pos.x, pos.y);
  await sleep(700);
  const sel = await page.evaluate(() => { const s = window.__WOK_SNAPSHOT(); return { selected: s.selected, targets: s.legalTargets }; });
  console.log('selection', JSON.stringify(sel));
  await page.screenshot({ path: path.join(outDir, '03-selection.png') });
  console.log('shot 03-selection.png');
  await page.mouse.click(pos.x, pos.y); // deselect
  await sleep(300);

  // Camera presets.
  for (const [label, file] of [['Tactical', '21-camera-tactical.png'], ['Dramatic', '22-camera-dramatic.png']]) {
    await page.evaluate((l) => {
      const btn = Array.from(document.querySelectorAll('.segmented[aria-label="Camera presets"] button')).find((b) => b.textContent.includes(l));
      btn && btn.click();
    }, label);
    await sleep(3500);
    await page.screenshot({ path: path.join(outDir, file) });
    console.log('shot ' + file);
  }
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('.segmented[aria-label="Camera presets"] button')).find((b) => b.textContent.includes('Default'));
    btn && btn.click();
  });
  await sleep(1500);

  console.log(JSON.stringify({ glbs, logs }, null, 1));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
