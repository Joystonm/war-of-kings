// End-to-end browser playtest for WAR OF KINGS.
//
// Key interactions are driven with REAL mouse clicks on the 3D canvas (squares are projected through
// the live camera) and real DOM button clicks. Long scripted opening lines are played through the
// store's SAN helper (`__WOK_ACTIONS.moveSan`) and their cinematics skipped, so the suite stays
// practical on a software-rendered headless browser while every feature under test is still
// exercised through the same store/cinematic pipeline.
//
// Usage: node scripts/playtest.cjs [url] [--only=phase1,phase2]
const path = require('node:path');
const fs = require('node:fs');
const { execSync } = require('node:child_process');

const globalRoot = execSync('npm root -g', { encoding: 'utf8' }).trim();
const puppeteer = require(path.join(globalRoot, 'puppeteer'));

const url = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'http://127.0.0.1:4321/?noadapt=1';
const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.slice(7).split(',') : null;
const outDir = path.resolve(__dirname, '..', 'docs', 'screenshots');
const reportPath = path.resolve(__dirname, '..', 'docs', 'playtest-report.json');
fs.mkdirSync(outDir, { recursive: true });

const results = [];
const logs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function check(name, cond, detail) {
  results.push({ name, ok: Boolean(cond), detail: cond ? undefined : detail });
  const mark = cond ? 'PASS' : 'FAIL';
  console.log(`  [${mark}] ${name}${cond ? '' : ' :: ' + JSON.stringify(detail)}`);
  return Boolean(cond);
}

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
      '--window-size=1440,900',
      '--autoplay-policy=no-user-gesture-required',
    ],
    defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
  });
  const page = await browser.newPage();
  page.on('console', (msg) => {
    const t = msg.type();
    if (t === 'error' || t === 'warning') logs.push(`[console.${t}] ${msg.text()}`);
  });
  page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message}`));
  page.on('requestfailed', (req) => logs.push(`[requestfailed] ${req.url()} ${req.failure()?.errorText}`));
  page.on('response', (res) => {
    if (res.status() >= 400) logs.push(`[http ${res.status()}] ${res.url()}`);
  });

  // ---------- helpers ----------
  const POLL = 150;
  const SEQ_TIMEOUT = 240000; // software rendering can be < 1 FPS; a 2 s cinematic may take ~20 s
  const snap = () => page.evaluate(() => window.__WOK_SNAPSHOT());
  const shot = async (name) => {
    await page.screenshot({ path: path.join(outDir, name) });
    console.log(`  (shot ${name})`);
  };
  const waitFor = async (fn, timeout, label) => {
    const start = Date.now();
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() - start > timeout) throw new Error(`waitFor timeout: ${label || fn.toString()}`);
      await sleep(POLL);
    }
  };
  const waitIdle = (timeout = SEQ_TIMEOUT) =>
    waitFor(async () => {
      const s = await snap();
      return s.activeSequence === null && s.phase !== 'loading' ? s : null;
    }, timeout, 'sequence idle');
  const waitPhase = (pred, timeout, label) =>
    waitFor(async () => {
      const s = await snap();
      return pred(s) ? s : null;
    }, timeout, label);
  /** Waits for the running cinematic to reach `fraction` of its duration. Returns null if the
   *  cinematic finished before that moment was observed (screenshots on a slow renderer can take
   *  longer than the remaining sequence). */
  const waitT = async (fraction, timeout = SEQ_TIMEOUT) => {
    const start = Date.now();
    for (;;) {
      const x = await snap();
      if (!x.activeSequence) return null;
      if (x.activeSequence.t >= x.activeSequence.duration * fraction) return x;
      if (Date.now() - start > timeout) throw new Error(`waitFor timeout: sequence t>=${fraction}`);
      await sleep(POLL);
    }
  };
  /** Debug-only slow motion for cinematic captures (1 = normal speed). */
  const setTimeScale = (x) => page.evaluate((v) => window.__WOK_ACTIONS.setTimeScale(v), x);
  const squarePos = (sq) => page.evaluate((s) => window.__WOK_ACTIONS.squareToScreen(s), sq);
  /** Waits until the board camera is back and its projection of a reference square stops moving. */
  const waitCameraStable = async (timeout = 90000) => {
    const start = Date.now();
    let prev = null;
    for (;;) {
      const s = await snap();
      if (s.activeSequence === null && s.phase === 'playing') {
        const p = await squarePos('e4');
        if (prev && p && Math.abs(p.x - prev.x) < 0.6 && Math.abs(p.y - prev.y) < 0.6) return s;
        prev = p;
      } else {
        prev = null;
      }
      if (Date.now() - start > timeout) throw new Error('waitCameraStable timeout');
      await sleep(450);
    }
  };
  const clickSquare = async (sq) => {
    const p = await squarePos(sq);
    if (!p) throw new Error('squareToScreen returned null for ' + sq);
    const hit = await page.evaluate((x, y) => {
      const el = document.elementFromPoint(x, y);
      return el ? `${el.tagName.toLowerCase()}.${String(el.className || '').split(' ').join('.')}` : 'none';
    }, p.x, p.y);
    await page.mouse.move(p.x, p.y);
    await sleep(60);
    await page.mouse.down();
    await sleep(40);
    await page.mouse.up();
    await sleep(80);
    return { sq, x: Math.round(p.x), y: Math.round(p.y), hit };
  };
  const clickDom = (selector, text) =>
    page.evaluate((sel, txt) => {
      const nodes = Array.from(document.querySelectorAll(sel));
      const el = txt ? nodes.find((n) => (n.textContent || '').includes(txt)) : nodes[0];
      if (!el) return false;
      if (el.disabled) return 'disabled';
      el.click();
      return true;
    }, selector, text || '');
  const clickByAria = (label) => page.evaluate((l) => {
    const el = document.querySelector(`[aria-label="${l}"]`);
    if (!el) return false;
    el.click();
    return true;
  }, label);
  const textOf = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent?.trim() || null, sel);

  /** Plays a scripted SAN line through the store, skipping each cinematic (fast setup). */
  const fastLine = async (sans) => {
    const res = await page.evaluate((list) => {
      const a = window.__WOK_ACTIONS;
      const out = [];
      for (const san of list) {
        const r = a.moveSan(san);
        out.push(`${san}:${r}`);
        a.skipSequence();
      }
      return out;
    }, sans);
    const bad = res.filter((r) => !r.endsWith(':moved'));
    if (bad.length) throw new Error('fastLine rejected: ' + bad.join(', '));
    await waitIdle(15000);
    await waitCameraStable();
    return res;
  };
  /** Clicks the HUD Restart button and waits until a fresh board is shown with a settled camera. */
  const restartGame = async () => {
    const ok = await clickDom('.hud-actions button', 'Restart');
    if (ok !== true) throw new Error('Restart button not clickable: ' + ok);
    await waitPhase((x) => x.phase === 'playing' && x.history.length === 0 && x.activeSequence === null, 15000, 'restart');
    await waitCameraStable();
    await sleep(300);
  };

  const step = async (name, fn) => {
    if (only && !only.some((p) => name.startsWith(p))) {
      console.log(`\n== ${name} (skipped)`);
      return;
    }
    console.log(`\n== ${name}`);
    const t0 = Date.now();
    try {
      await fn();
    } catch (e) {
      check(`${name} completed`, false, String(e && e.message ? e.message : e));
    }
    console.log(`  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  };

  // ---------- load ----------
  const started = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__WOK_DEBUG && window.__WOK_DEBUG.phase === 'menu' && !document.querySelector('.loading'), { timeout: 120000 });
  console.log(`loaded in ${Date.now() - started} ms`);

  await step('01 menu', async () => {
    await sleep(900);
    const s = await snap();
    check('phase is menu', s.phase === 'menu', s.phase);
    check('Play button visible', await page.evaluate(() => Boolean(document.querySelector('.menu-item-primary'))));
    await shot('01-menu.png');
  });

  await step('02 start battle', async () => {
    const clicked = await clickDom('.menu-item-primary');
    check('Play button clicked', clicked === true, clicked);
    const s = await waitPhase((x) => x.phase === 'playing', 15000, 'phase playing');
    check('phase playing after Play', s.phase === 'playing', s.phase);
    check('fresh board (32 pieces)', s.fen.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w'), s.fen);
    await sleep(2600); // let the camera settle on the board
    await shot('02-board-view.png');
    const ui = await page.evaluate(() => ({
      hud: Boolean(document.querySelector('.hud')),
      turn: document.querySelector('.hud-turn')?.getAttribute('data-turn'),
      white: document.querySelector('.hud-captures-w')?.textContent?.trim(),
      black: document.querySelector('.hud-captures-b')?.textContent?.trim(),
    }));
    check('HUD present with White to move', ui.hud && ui.turn === 'w', ui);
  });

  await step('03 selection + highlights', async () => {
    const r = await clickSquare('e2');
    check('e2 click lands on canvas', /^canvas/.test(r.hit), r);
    await sleep(250);
    const s = await snap();
    check('e2 selected', s.selected === 'e2', s.selected);
    check('e2 shows 2 legal targets (e3, e4)', JSON.stringify([...s.legalTargets].sort()) === JSON.stringify(['e3', 'e4']), s.legalTargets);
    await shot('03-selection.png');
    // clicking an empty non-target square clears the selection
    await clickSquare('a5');
    const s2 = await snap();
    check('clicking non-target clears selection', s2.selected === null, s2.selected);
  });

  await step('04 quiet move e4 (real clicks)', async () => {
    await clickSquare('e2');
    await clickSquare('e4');
    const during = await snap();
    check('sequence active after e2-e4', Boolean(during.activeSequence), during.activeSequence);
    if (during.activeSequence) {
      check('kind is move', during.activeSequence.kind === 'move', during.activeSequence.kind);
      check('move duration 0.5-0.9s', during.activeSequence.duration >= 0.5 && during.activeSequence.duration <= 0.9, during.activeSequence.duration);
    }
    await waitT(0.45);
    await shot('04-move-in-flight.png');
    const s = await waitIdle();
    check('history is [e4]', JSON.stringify(s.history) === JSON.stringify(['e4']), s.history);
    check('turn passed to Black', s.turn === 'b' && s.displayTurn === 'b', { turn: s.turn, displayTurn: s.displayTurn });
    check('camera back in board view', s.cameraView === 'board', s.cameraView);
    const turnUi = await page.evaluate(() => document.querySelector('.hud-turn')?.getAttribute('data-turn'));
    check('HUD turn medallion shows black', turnUi === 'b', turnUi);
    await waitCameraStable();
  });

  await step('05 capture in Combat View (Nxe5, real clicks)', async () => {
    // 1... e5 2. Nf3 Nc6 3. Bc4 Bc5 via store, then the knight capture by real clicks.
    await fastLine(['e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']);
    await setTimeScale(0.3); // slow motion so every beat of the duel can be captured
    const pre = await snap();
    check('six plies on the board', pre.history.length === 6, pre.history);
    await clickSquare('f3');
    const sel = await snap();
    check('knight f3 selected by click', sel.selected === 'f3' && sel.legalTargets.includes('e5'), { sel: sel.selected, targets: sel.legalTargets });
    await clickSquare('e5');
    const during = await snap();
    check('capture sequence active (Nxe5)', during.activeSequence && during.activeSequence.kind === 'capture', during.activeSequence && during.activeSequence.kind);
    if (during.activeSequence) {
      const d = during.activeSequence.duration;
      check('capture duration 1.5-3s', d >= 1.5 && d <= 3.0, d);
      // Input lock: try to select / move while the battle plays.
      const lockA = await snap();
      await clickSquare('d2');
      const lockB = await snap();
      check('board clicks ignored during combat', lockB.selected === null && lockB.history.length === lockA.history.length, { selected: lockB.selected, hist: lockB.history.length });
      // The duel is a multi-beat fight: approach, a blocked first blow, the defender's
      // counter (parried), the finisher, then the victory flourish.
      const ph = during.activeSequence.phases || {};
      check(
        'duel has three ordered clashes (block, counter, finisher)',
        typeof ph.contact1 === 'number' && typeof ph.contact2 === 'number' && typeof ph.contact3 === 'number' && ph.windup1End < ph.contact1 && ph.contact1 < ph.counterStart && ph.counterStart < ph.contact2 && ph.contact2 < ph.windup2End && ph.windup2End < ph.contact3,
        ph,
      );
      check('finisher lands before the defender falls', ph.contact3 <= ph.deathStart && ph.deathStart < ph.deathEnd && ph.deathEnd <= ph.settleEnd, { contact3: ph.contact3, deathStart: ph.deathStart, deathEnd: ph.deathEnd, settleEnd: ph.settleEnd });
      if (await waitT(0.2)) await shot('05-combat-approach.png');
      if (await waitT(0.36)) await shot('06-combat-strike.png');
      if (await waitT(0.5)) await shot('06b-combat-counter.png');
      if (await waitT(0.7)) await shot('07-combat-death.png');
      if (await waitT(0.82)) await shot('07b-combat-victory.png');
    }
    const s = await waitIdle();
    await setTimeScale(1);
    check('history ends with Nxe5', s.history[s.history.length - 1] === 'Nxe5', s.history);
    check('captured lists include a black pawn', JSON.stringify(s.captured).includes('p'), s.captured);
    check('turn is Black after capture', s.turn === 'b', s.turn);
    check('camera returned to board', s.cameraView === 'board', s.cameraView);
    await waitCameraStable();
    await sleep(400);
    await shot('08-after-capture.png');
    const capUi = await textOf('.hud-captures-w');
    check('HUD captured row for White shows a piece', Boolean(capUi && capUi.length > 0), capUi);
    const histUi = await textOf('.hud-history');
    check('HUD history mentions Nxe5', Boolean(histUi && histUi.includes('Nxe5')), histUi && histUi.slice(0, 120));
  });

  await step('06 undo after capture', async () => {
    const before = await snap();
    const ok = await clickDom('.hud-actions button', 'Undo');
    check('Undo button enabled and clicked', ok === true, ok);
    await sleep(500);
    const s = await snap();
    check('history shrinks by one', s.history.length === before.history.length - 1, { before: before.history.length, after: s.history.length });
    check('turn returns to White', s.turn === 'w', s.turn);
    check('captured list empty again', !s.captured || Object.values(s.captured).every((v) => !v || (Array.isArray(v) ? v.length === 0 : Object.values(v).every((a) => !a || a.length === 0))), s.captured);
    await waitCameraStable();
    const back = await clickSquare('f3');
    const sel = await snap();
    check('knight selectable on f3 after undo', sel.selected === 'f3', { sel: sel.selected, hit: back.hit });
    check('knight can capture e5 again', sel.legalTargets.includes('e5'), sel.legalTargets);
    await clickSquare('f3'); // toggle off
  });

  await step('07 check (not mate) + notice', async () => {
    await restartGame();
    // 1. e4 e5 2. Bc4 Nc6 3. Qh5 g6 4. Qf3 Nf6 5. Qb3 d6 6. Bxf7+ (capture with check, real clicks)
    await fastLine(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'g6', 'Qf3', 'Nf6', 'Qb3', 'd6']);
    await setTimeScale(0.6); // keeps the CHECK banner on screen long enough to assert it
    await clickSquare('c4');
    const sel = await snap();
    check('bishop c4 selected, f7 offered', sel.selected === 'c4' && sel.legalTargets.includes('f7'), { sel: sel.selected, targets: sel.legalTargets });
    await clickSquare('f7');
    const during = await snap();
    check('Bxf7+ sequence active', Boolean(during.activeSequence), during.activeSequence);
    await waitIdle();
    const s = await snap();
    check('history ends Bxf7+', s.history[s.history.length - 1] === 'Bxf7+', s.history[s.history.length - 1]);
    check('status.inCheck true, not mate', s.status.inCheck && !s.status.isCheckmate && s.turn === 'b', s.status);
    check('notice is check', s.notice && s.notice.kind === 'check', s.notice);
    await sleep(250);
    const banner = await textOf('.notice');
    check('CHECK banner visible', Boolean(banner && /check/i.test(banner)), banner);
    await shot('09-check.png');
    const med = await page.evaluate(() => document.querySelector('.hud-turn')?.getAttribute('data-check'));
    check('HUD turn medallion flags check', med === 'true', med);
    await waitFor(async () => !(await page.evaluate(() => Boolean(document.querySelector('.notice')))), 15000, 'banner hidden');
    const after = await snap();
    check('check notice auto-clears', after.notice === null, after.notice);
    await setTimeScale(1);
    await waitCameraStable();
  });

  await step('08 castling (kingside, real clicks)', async () => {
    await restartGame();
    // 1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 via store, then 4. O-O by clicking the king.
    await fastLine(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']);
    await setTimeScale(0.5);
    await clickSquare('e1');
    const sel = await snap();
    check('king e1 selected, g1 offered for castling', sel.selected === 'e1' && sel.legalTargets.includes('g1'), sel.legalTargets);
    await clickSquare('g1');
    const during = await snap();
    check('castle sequence animates a second piece (the rook)', during.activeSequence && during.activeSequence.kind === 'move' && during.activeSequence.secondary === true, during.activeSequence && { kind: during.activeSequence.kind, secondary: during.activeSequence.secondary });
    if (during.activeSequence) {
      if (await waitT(0.45)) await shot('10-castling.png');
    }
    const s = await waitIdle();
    await setTimeScale(1);
    check('history ends O-O', s.history[s.history.length - 1] === 'O-O', s.history);
    const fields = s.fen.split(' ')[0].split('/');
    check('king on g1, rook on f1 (rank 1 = RNBQ1RK1)', fields[7] === 'RNBQ1RK1', fields[7]);
    check('black rank unchanged (r1bqk1nr)', fields[0] === 'r1bqk1nr', fields[0]);
    await waitCameraStable();
    await sleep(300);
    await shot('11-after-castle.png');
  });

  await step('09 en passant', async () => {
    await restartGame();
    // 1. e4 a6 2. e5 d5 via store, then 3. exd6 e.p. by clicking the pawn.
    await fastLine(['e4', 'a6', 'e5', 'd5']);
    await clickSquare('e5');
    const sel = await snap();
    check('pawn e5 selected, d6 offered', sel.selected === 'e5' && sel.legalTargets.includes('d6'), sel.legalTargets);
    await clickSquare('d6');
    const during = await snap();
    check('en passant is a capture sequence', during.activeSequence && during.activeSequence.kind === 'capture', during.activeSequence && during.activeSequence.kind);
    await waitIdle();
    const s = await snap();
    check('history ends exd6', s.history[s.history.length - 1] === 'exd6', s.history[s.history.length - 1]);
    const rows = s.fen.split(' ')[0].split('/');
    check('white pawn on d6, black d-pawn and e-pawn gone', rows[2] === 'p2P4' && rows[3] === '8' && rows[1] === '1pp1pppp', rows.slice(0, 5));
    await waitCameraStable();
    await sleep(300);
    await shot('12-en-passant.png');
  });

  await step('10 promotion chooser (knight via real click)', async () => {
    await restartGame();
    // h2-h4, g7-g5, h4xg5, a7-a6, g5-g6, a6-a5, g6xh7, a5-a4 via store, then h7xg8=? by real clicks.
    await fastLine(['h4', 'g5', 'hxg5', 'a6', 'g6', 'a5', 'gxh7', 'a4']);
    await setTimeScale(0.5);
    await clickSquare('h7');
    const sel = await snap();
    check('pawn h7 selected, g8 offered', sel.selected === 'h7' && sel.legalTargets.includes('g8'), sel.legalTargets);
    await clickSquare('g8');
    const p = await waitPhase((x) => Boolean(x.pendingPromotion), 15000, 'pendingPromotion');
    check('promotion chooser opens', Boolean(p.pendingPromotion), p.pendingPromotion);
    check('engine is locked while choosing', p.activeSequence === null && p.turn === 'w', { seq: p.activeSequence, turn: p.turn });
    await sleep(500);
    const cards = await page.evaluate(() => Array.from(document.querySelectorAll('.promotion-card')).map((c) => c.textContent.trim()));
    check('four promotion cards offered', cards.length === 4, cards);
    await shot('13-promotion.png');
    const picked = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('.promotion-card'));
      const knight = cards.find((el) => /cavalry|knight/i.test(el.textContent || ''));
      if (knight) knight.click();
      return Boolean(knight);
    });
    check('knight card clicked', picked);
    const during = await snap();
    check('promotion capture sequence starts', during.activeSequence && during.activeSequence.kind === 'capture', during.activeSequence && during.activeSequence.kind);
    if (during.activeSequence) {
      if (await waitT(0.5)) await shot('14-promotion-battle.png');
    }
    const s = await waitIdle();
    await setTimeScale(1);
    check('history ends hxg8=N', s.history[s.history.length - 1] === 'hxg8=N' || s.history[s.history.length - 1] === 'hxg8=N+', s.history[s.history.length - 1]);
    const rank8 = s.fen.split(' ')[0].split('/')[0];
    check('a white knight stands on g8', rank8 === 'rnbqkbNr', rank8);
    await waitCameraStable();
    await sleep(300);
    await shot('15-after-promotion.png');
  });

  await step('11 all four promotions resolve (engine-verified)', async () => {
    const line = ['h4', 'g5', 'hxg5', 'a6', 'g6', 'a5', 'gxh7', 'a4'];
    const expected = { q: 'rnbqkbQr', r: 'rnbqkbRr', b: 'rnbqkbBr', n: 'rnbqkbNr' };
    for (const piece of ['q', 'r', 'b', 'n']) {
      await page.evaluate(() => window.__WOK_ACTIONS.restart());
      await sleep(150);
      await fastLine(line);
      await clickSquare('h7');
      await clickSquare('g8');
      const pend = await waitPhase((x) => Boolean(x.pendingPromotion), 15000, 'pendingPromotion ' + piece);
      check(`promotion pending for ${piece}`, Boolean(pend.pendingPromotion), pend.pendingPromotion);
      await page.evaluate((pc) => window.__WOK_ACTIONS.choosePromotion(pc), piece);
      await page.evaluate(() => window.__WOK_ACTIONS.skipSequence());
      const s = await waitIdle(20000);
      const rank8 = s.fen.split(' ')[0].split('/')[0];
      check(`promotes to ${piece}`, rank8 === expected[piece], { rank8, san: s.history[s.history.length - 1] });
      await waitCameraStable();
    }
  });

  await step('12 fool\'s mate: royal cinematic + victory screen', async () => {
    await restartGame();
    // 1. f3 e5 2. g4 via store, then 2... Qh4# by clicking the queen and its target.
    await fastLine(['f3', 'e5', 'g4']);
    await setTimeScale(0.5); // slow motion so approach / royal fall frames can be captured
    await clickSquare('d8');
    const sel = await snap();
    check('queen d8 selected, h4 offered', sel.selected === 'd8' && sel.legalTargets.includes('h4'), sel.legalTargets);
    await clickSquare('h4');
    const during = await snap();
    check('checkmate sequence active', during.activeSequence && during.activeSequence.kind === 'checkmate', during.activeSequence && during.activeSequence.kind);
    if (during.activeSequence) {
      const d = during.activeSequence.duration;
      check('checkmate cinematic 3-5s', d >= 3.0 && d <= 5.0, d);
      if (await waitT(0.2)) await shot('16-checkmate-approach.png');
      if (await waitT(0.52)) await shot('17-checkmate-royal.png');
      if (await waitT(0.78)) await shot('18-checkmate-royal-fall.png');
    }
    const s = await waitIdle();
    await setTimeScale(1);
    check('status checkmate, winner black', s.status.isCheckmate && s.status.winner === 'b', s.status);
    check('phase is gameover', s.phase === 'gameover', s.phase);
    check('camera view victory', s.cameraView === 'victory', s.cameraView);
    await waitPhase(() => true, 100, 'noop');
    await waitFor(async () => page.evaluate(() => Boolean(document.querySelector('.victory'))), 15000, 'victory overlay');
    await sleep(1600);
    const vis = await page.evaluate(() => Boolean(document.querySelector('.victory')));
    check('victory overlay visible', vis);
    const vtext = await textOf('.victory');
    check('victory overlay names Black as victor', Boolean(vtext && /black/i.test(vtext)), vtext && vtext.slice(0, 160));
    await shot('19-victory.png');
    const again = await clickDom('.victory-actions button', 'Play Again');
    check('Play Again clicked', again === true, again);
    const s2 = await waitPhase((x) => x.phase === 'playing' && x.history.length === 0, 10000, 'play again');
    check('new battle started', s2.phase === 'playing' && s2.history.length === 0 && s2.showVictory === false, { phase: s2.phase, hist: s2.history.length, showVictory: s2.showVictory });
    await waitCameraStable();
  });

  await step('13 stalemate draw + overlay', async () => {
    // Sam Loyd's 10-move stalemate through the store's SAN helper (cinematics skipped).
    const line = ['e3', 'a5', 'Qh5', 'Ra6', 'Qxa5', 'h5', 'Qxc7', 'Rah6', 'h4', 'f6', 'Qxd7+', 'Kf7', 'Qxb7', 'Qd3', 'Qxb8', 'Qh7', 'Qxc8', 'Kg6', 'Qe6'];
    await restartGame();
    const ok = await page.evaluate((sans) => {
      const out = [];
      const a = window.__WOK_ACTIONS;
      for (const san of sans) {
        const r = a.moveSan(san);
        out.push(r);
        a.skipSequence();
      }
      return out;
    }, line);
    check('all 19 plies of the stalemate line were legal', ok.every((r) => r === 'moved'), ok);
    const sNow = await waitIdle(20000);
    check('stalemate reached', sNow.status.isStalemate || sNow.status.isDraw, { status: sNow.status, hist: sNow.history });
    if (sNow.status.isDraw) {
      await waitFor(async () => page.evaluate(() => Boolean(document.querySelector('.victory'))), 15000, 'draw overlay');
      await sleep(1400);
      const vis = await page.evaluate(() => Boolean(document.querySelector('.victory')));
      check('draw overlay visible', vis);
      const vt = await textOf('.victory');
      check('draw overlay announces stalemate', Boolean(vt && /stalemate|draw/i.test(vt)), vt && vt.slice(0, 140));
      await shot('20-stalemate-draw.png');
      const undoBtn = await clickDom('.victory-actions button', 'Undo');
      check('Undo from draw overlay returns to play', undoBtn === true, undoBtn);
      await sleep(600);
      const s3 = await snap();
      check('back in playing phase', s3.phase === 'playing', s3.phase);
      await waitCameraStable();
    }
  });

  await step('14 rapid clicks + camera presets', async () => {
    await restartGame();
    const tac = await clickDom('.segmented[aria-label="Camera presets"] button', 'Tactical');
    check('Tactical preset clicked', tac === true, tac);
    await sleep(2600);
    const s1 = await snap();
    check('cameraPreset tactical', s1.cameraPreset === 'tactical', s1.cameraPreset);
    await shot('21-camera-tactical.png');
    const dra = await clickDom('.segmented[aria-label="Camera presets"] button', 'Dramatic');
    check('Dramatic preset clicked', dra === true, dra);
    await sleep(2600);
    await shot('22-camera-dramatic.png');
    await clickDom('.segmented[aria-label="Camera presets"] button', 'Default');
    await sleep(1200);
    await waitCameraStable();
    // Rapid fire: click d2, d4, then hammer other squares during the sequence.
    await clickSquare('d2');
    await clickSquare('d4');
    const during = await snap();
    check('d2-d4 sequence started', Boolean(during.activeSequence), during.activeSequence);
    for (const sq of ['e2', 'e4', 'g1', 'f3', 'b1', 'c3', 'd4', 'e4']) {
      await clickSquare(sq);
    }
    const mid = await snap();
    check('state unchanged by rapid clicks', mid.history.length === 1 && mid.selected === null, { hist: mid.history, sel: mid.selected });
    const fin = await waitIdle();
    check('sequence finishes cleanly, Black to move', fin.turn === 'b' && fin.history.length === 1, { turn: fin.turn, hist: fin.history });
    await waitCameraStable();
    // and Black can move straight away (turn switching after combat)
    await clickSquare('e7');
    await clickSquare('e5');
    const fin2 = await waitIdle();
    check('Black moved immediately after the sequence', fin2.history.length === 2 && fin2.turn === 'w', { hist: fin2.history, turn: fin2.turn });
    await waitCameraStable();
  });

  await step('15 modals', async () => {
    const s = await clickByAria('Open settings');
    check('settings opened', s === true, s);
    await sleep(700);
    const m = await snap();
    check('modal is settings', m.modal === 'settings', m.modal);
    await shot('23-settings.png');
    await page.keyboard.press('Escape');
    await sleep(600);
    check('Escape closes modal', (await snap()).modal === null, (await snap()).modal);
    const menu = await clickDom('.hud-actions button', 'Menu');
    check('Menu button clicked', menu === true, menu);
    await waitPhase((x) => x.phase === 'menu', 10000, 'back to menu');
    await sleep(900);
    await clickDom('.menu-item', 'How to Play');
    await sleep(800);
    check('howto modal open', (await snap()).modal === 'howto', (await snap()).modal);
    await shot('24-howto.png');
    await page.keyboard.press('Escape');
    await sleep(600);
    const menuItems = await page.evaluate(() => Array.from(document.querySelectorAll('.menu-nav .menu-item')).map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim()));
    check('main menu has 5 entries and no Credits button', menuItems.length === 5 && !menuItems.some((t) => /^Credits/.test(t)), menuItems);
  });

  await step('16 mobile layout', async () => {
    const mp = await browser.newPage();
    await mp.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const mlogs = [];
    mp.on('pageerror', (e) => mlogs.push(String(e.message)));
    await mp.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await mp.waitForFunction(() => window.__WOK_DEBUG && window.__WOK_DEBUG.phase === 'menu' && !document.querySelector('.loading'), { timeout: 120000 });
    await sleep(1000);
    await mp.screenshot({ path: path.join(outDir, '26-mobile-menu.png') });
    const overflowMenu = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check('mobile menu has no horizontal overflow', overflowMenu <= 1, overflowMenu);
    await mp.evaluate(() => document.querySelector('.menu-item-primary').click());
    await mp.waitForFunction(() => window.__WOK_SNAPSHOT().phase === 'playing', { timeout: 15000 });
    await sleep(4500);
    await mp.screenshot({ path: path.join(outDir, '27-mobile-board.png') });
    const overflowGame = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check('mobile HUD has no horizontal overflow', overflowGame <= 1, overflowGame);
    const hud = await mp.evaluate(() => {
      const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }; };
      return { top: r('.hud-top'), bottom: r('.hud-bottom'), hist: r('.hud-history'), vw: window.innerWidth, vh: window.innerHeight };
    });
    check('mobile bottom bar inside viewport', hud.bottom && hud.bottom.l >= 0 && hud.bottom.r <= hud.vw, hud);
    check('no mobile page errors', mlogs.length === 0, mlogs);
    await mp.close();
  });

  console.log('\n===== SUMMARY =====');
  const failed = results.filter((r) => !r.ok);
  console.log(`${results.length - failed.length}/${results.length} checks passed`);
  for (const f of failed) console.log(`  FAILED: ${f.name} :: ${JSON.stringify(f.detail)}`);
  console.log(`console issues: ${logs.length}`);
  for (const l of logs.slice(0, 20)) console.log('  ' + l);
  fs.writeFileSync(reportPath, JSON.stringify({ at: new Date().toISOString(), url, results, logs }, null, 2));
  await browser.close();
  process.exit(failed.length ? 2 : 0);
})().catch((error) => {
  console.error('FATAL', error);
  process.exit(1);
});
