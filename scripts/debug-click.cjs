// Quick probe: does a real mouse click on the canvas select a square?
const path = require('node:path');
const { execSync } = require('node:child_process');
const puppeteer = require(path.join(execSync('npm root -g', { encoding: 'utf8' }).trim(), 'puppeteer'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new',
    args: ['--no-sandbox', '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1280,800'],
    defaultViewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
  });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('console.error', m.text()); });
  await page.goto(process.argv[2] || 'http://127.0.0.1:4321/?noadapt=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__WOK_DEBUG && window.__WOK_DEBUG.phase === 'menu' && !document.querySelector('.loading'), { timeout: 90000 });
  await page.evaluate(() => document.querySelector('.menu-item-primary').click());
  await page.waitForFunction(() => window.__WOK_SNAPSHOT().phase === 'playing', { timeout: 10000 });
  await sleep(3000);
  for (const sq of ['e2', 'e4', 'g1', 'f3', 'a1', 'h8', 'e7']) {
    const p = await page.evaluate((s) => window.__WOK_ACTIONS.squareToScreen(s), sq);
    const hit = await page.evaluate((x, y) => { const el = document.elementFromPoint(x, y); return el ? el.tagName + '.' + el.className : 'none'; }, p.x, p.y);
    console.log(sq, JSON.stringify({ x: Math.round(p.x), y: Math.round(p.y), hit }));
  }
  const p = await page.evaluate(() => window.__WOK_ACTIONS.squareToScreen('e2'));
  await page.mouse.click(p.x, p.y);
  await sleep(400);
  console.log('after click e2:', JSON.stringify(await page.evaluate(() => { const s = window.__WOK_SNAPSHOT(); return { selected: s.selected, targets: s.legalTargets }; })));
  const p4 = await page.evaluate(() => window.__WOK_ACTIONS.squareToScreen('e4'));
  await page.mouse.click(p4.x, p4.y);
  await sleep(300);
  console.log('after click e4:', JSON.stringify(await page.evaluate(() => { const s = window.__WOK_SNAPSHOT(); return { hist: s.history, seq: s.activeSequence && s.activeSequence.kind }; })));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
