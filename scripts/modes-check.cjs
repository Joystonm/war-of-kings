// Browser verification of the two new game modes in the real app:
//   Solo  — bot difficulty (Low / Medium / Expert), colour choice, the bot replying through its
//           Web Worker, the player being unable to move the bot's army, undo cancelling/rewinding.
//   Lobby — two isolated browser contexts (host + guest) and a third player: create a lobby, read
//           the code, join via invite link, moves syncing both ways with chess.js validation,
//           full-lobby refusal, bad code messages, fool's mate checkmate, VICTORY/DEFEAT overlays,
//           the two-sided rematch handshake, host reload/resume and the host leaving.
//
// Cinematics are completed with the debug `skipSequence` action (as in playtest.cjs) because the
// headless software renderer is far slower than real time; every move still goes through the real
// store, the real worker/engine and the real network relay.
//
// Usage: node scripts/modes-check.cjs [url] [--only=solo,lobby]
const path = require('node:path');
const fs = require('node:fs');
const { execSync } = require('node:child_process');

const globalRoot = execSync('npm root -g', { encoding: 'utf8' }).trim();
const puppeteer = require(path.join(globalRoot, 'puppeteer'));

const argUrl = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'http://127.0.0.1:4321/?noadapt=1';
const base = new URL(argUrl);
const outDir = path.resolve(__dirname, '..', 'docs', 'screenshots');
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const ONLY = onlyArg ? onlyArg.slice(7).split(',').map((x) => x.trim().toLowerCase()) : null;
const run = (id) => !ONLY || ONLY.includes(id);

const results = [];
const logs = [];
const shotsTaken = [];
function check(name, cond, detail) {
  results.push({ name, ok: Boolean(cond), detail: cond ? undefined : detail });
  console.log(`  [${cond ? 'PASS' : 'FAIL'}] ${name}${cond ? '' : ' :: ' + JSON.stringify(detail)}`);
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
      // Hidden tabs must keep their lobby timers (heartbeat / reconnect) running in this multi-page test.
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
    defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
  });

  // ---------- helpers ----------
  const pagesByLabel = new Map();
  // Compact state fingerprint used in failure diagnostics.
  const compact = (s) =>
    s && {
      phase: s.phase,
      mode: s.mode,
      turn: s.turn,
      hist: s.history,
      seq: s.activeSequence ? s.activeSequence.kind : null,
      victory: s.showVictory,
      color: s.onlineColor,
      lobby: s.lobby && {
        phase: s.lobby.phase,
        broker: s.lobby.broker,
        socket: s.lobby.socket,
        peerOnline: s.lobby.peerOnline,
        gameId: s.lobby.gameId,
        admitted: s.lobby.admitted,
        error: s.lobby.error,
        room: s.lobby.room && { status: s.lobby.room.status, gameId: s.lobby.room.gameId, moves: s.lobby.room.moves },
      },
    };
  const attach = (pg, label) => {
    pg.on('console', (msg) => {
      const t = msg.type();
      if (t === 'error' || t === 'warning') logs.push(`[${label} console.${t}] ${msg.text()}`);
    });
    pg.on('pageerror', (err) => logs.push(`[${label} pageerror] ${err.message}`));
    pg.on('error', (err) => logs.push(`[${label} page crashed] ${err && err.message}`));
    pg.on('response', (res) => {
      if (res.status() >= 400) logs.push(`[${label} http ${res.status()}] ${res.url()}`);
    });
  };
  const newPage = async (label, width = 1440, height = 900) => {
    const ctx = await browser.createBrowserContext();
    const pg = await ctx.newPage();
    pagesByLabel.set(label, pg);
    await pg.setViewport({ width, height, deviceScaleFactor: 1 });
    pg.on('requestfailed', (req) => {
      // Broker WebSocket failover is handled by the lobby client itself; anything else is a real failure.
      if (req.resourceType() === 'websocket') return;
      logs.push(`[${label} requestfailed] ${req.url()} ${(req.failure() && req.failure().errorText) || ''}`);
    });
    attach(pg, label);
    return pg;
  };

  const snap = (pg) => pg.evaluate(() => window.__WOK_SNAPSHOT());
  const text = (pg, sel) =>
    pg.evaluate((s) => {
      const el = document.querySelector(s);
      return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null;
    }, sel);
  const value = (pg, sel) =>
    pg.evaluate((s) => {
      const el = document.querySelector(s);
      return el ? el.value : null;
    }, sel);
  const count = (pg, sel) => pg.evaluate((s) => document.querySelectorAll(s).length, sel);
  const clickDom = (pg, sel, txt) =>
    pg.evaluate(
      (s, t) => {
        const nodes = Array.from(document.querySelectorAll(s));
        const el = t ? nodes.find((n) => (n.textContent || '').includes(t)) : nodes[0];
        if (!el) return 'missing';
        if (el.disabled) return 'disabled';
        el.click();
        return true;
      },
      sel,
      txt || '',
    );
  const shot = async (pg, name) => {
    await pg.screenshot({ path: path.join(outDir, name) });
    shotsTaken.push(name);
    console.log(`  (shot ${name})`);
  };
  const waitFor = async (fn, timeout, label, poll = 150) => {
    const start = Date.now();
    for (;;) {
      let v = null;
      try {
        v = await fn();
      } catch {
        v = null;
      }
      if (v) return v;
      if (Date.now() - start > timeout) throw new Error(`waitFor timeout: ${label}`);
      await sleep(poll);
    }
  };
  const waitSnap = async (pg, pred, timeout, label, poll = 150) => {
    try {
      return await waitFor(async () => {
        const s = await snap(pg);
        return pred(s) ? s : null;
      }, timeout, label, poll);
    } catch (err) {
      let s;
      try {
        s = await snap(pg);
      } catch (e2) {
        s = { snapshotError: String((e2 && e2.message) || e2) };
      }
      throw new Error(`${String((err && err.message) || err)} :: page ${JSON.stringify(s && s.snapshotError ? s : compact(s))}`);
    }
  };
  const waitMenuReady = (pg, timeout = 150000) =>
    pg.waitForFunction(() => window.__WOK_DEBUG && window.__WOK_DEBUG.phase === 'menu' && !document.querySelector('.loading'), { timeout });
  const openApp = async (pg, target, menuTimeout = 150000) => {
    await pg.goto(target || argUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await waitMenuReady(pg, menuTimeout);
    await pg.evaluate(() => window.__WOK_ACTIONS.setSetting('quality', 'low'));
  };
  // Software-rendered pages occasionally abort a load when several boot at once: try again.
  const openAppRetry = async (pg, target, menuTimeout = 150000, attempts = 3) => {
    for (let i = 1; ; i += 1) {
      try {
        await openApp(pg, target, menuTimeout);
        return;
      } catch (err) {
        if (i >= attempts) throw err;
        console.log(`  (load attempt ${i} failed for ${target || argUrl}: ${String((err && err.message) || err).split('\n')[0]} — retrying)`);
        await sleep(2000);
      }
    }
  };
  const typeInto = async (pg, sel, val) => {
    // Select the whole field through the DOM: a synthetic triple-click does not select the text in
    // headless Chrome, so Backspace would only remove one character before the new text is typed.
    await pg.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el) return;
      el.focus();
      if (typeof el.select === 'function') el.select();
    }, sel);
    await pg.keyboard.press('Backspace');
    await pg.type(sel, val, { delay: 12 });
  };
  const skip = (pg) => pg.evaluate(() => window.__WOK_ACTIONS.skipSequence());
  const moveSan = (pg, san) => pg.evaluate((s) => window.__WOK_ACTIONS.moveSan(s), san);
  const waitIdle = (pg, timeout = 90000) =>
    waitSnap(pg, (s) => s.activeSequence === null, timeout, 'sequence idle');
  const squarePos = (pg, sq) => pg.evaluate((s) => window.__WOK_ACTIONS.squareToScreen(s), sq);
  const clickSquare = async (pg, sq) => {
    const p = await squarePos(pg, sq);
    if (!p) throw new Error('squareToScreen returned null for ' + sq);
    await pg.mouse.move(p.x, p.y);
    await sleep(50);
    await pg.mouse.down();
    await sleep(35);
    await pg.mouse.up();
    await sleep(70);
  };
  const waitCameraStable = async (pg, timeout = 60000) => {
    const start = Date.now();
    let prev = null;
    for (;;) {
      const s = await snap(pg);
      if (s.activeSequence === null && s.phase === 'playing') {
        const p = await squarePos(pg, 'e4');
        if (prev && p && Math.abs(p.x - prev.x) < 0.6 && Math.abs(p.y - prev.y) < 0.6) return s;
        prev = p;
      } else {
        prev = null;
      }
      if (Date.now() - start > timeout) throw new Error('waitCameraStable timeout');
      await sleep(400);
    }
  };
  const step = async (name, fn) => {
    const t0 = Date.now();
    console.log(`\n== ${name}`);
    try {
      await fn();
    } catch (e) {
      check(`${name} completed`, false, String(e && e.stack ? e.stack : e));
      for (const [label, pg] of pagesByLabel) {
        if (pg.isClosed()) continue;
        try {
          console.log(`  [diag ${label}] ${JSON.stringify(compact(await snap(pg)))}`);
        } catch (err) {
          console.log(`  [diag ${label}] snapshot failed: ${String((err && err.message) || err).split('\n')[0]}`);
        }
      }
    }
    console.log(`  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  };

  try {
    // =====================================================================
    // SOLO
    // =====================================================================
    if (run('solo')) {
      const solo = await newPage('solo');

      await step('solo-01 menu entries', async () => {
        await openApp(solo);
        await sleep(800);
        const nav = await solo.evaluate(() => Array.from(document.querySelectorAll('.menu-nav .menu-item')).map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim()));
        check('menu shows 5 entries (no Credits button)', nav.length === 5 && !nav.some((n) => /^Credits/.test(n)), nav);
        check('menu has Play (local), Solo and Lobby entries', nav.length === 5 && /^Play/.test(nav[0]) && /^Solo/.test(nav[1]) && /^Lobby/.test(nav[2]), nav);
        check('Solo entry mentions Low / Medium / Expert', nav[1] && /Low \/ Medium \/ Expert/.test(nav[1]), nav[1]);
        check('Solo and Lobby are distinct buttons', (await count(solo, '.menu-item[data-mode="solo"]')) === 1 && (await count(solo, '.menu-item[data-mode="lobby"]')) === 1);
        await shot(solo, 'modes-menu.png');
      });

      await step('solo-02 panel', async () => {
        const clicked = await clickDom(solo, '.menu-item[data-mode="solo"]');
        check('Solo menu item clicked', clicked === true, clicked);
        const s = await waitSnap(solo, (x) => x.panel === 'solo', 5000, 'solo panel open');
        check('menu panels to solo', s.panel === 'solo' && s.phase === 'menu', { panel: s.panel, phase: s.phase });
        check('three difficulty cards', (await count(solo, '.bot-level')) === 3, await count(solo, '.bot-level'));
        const levels = await solo.evaluate(() => Array.from(document.querySelectorAll('.bot-level')).map((n) => ({ label: n.querySelector('strong')?.textContent, active: n.getAttribute('data-active'), checked: n.getAttribute('aria-checked'), meta: n.querySelector('.bot-level-meta')?.textContent })));
        check('cards are Low, Medium, Expert in order', levels.map((l) => l.label).join(',') === 'Low,Medium,Expert', levels);
        check('Medium is preselected by default', levels[1] && levels[1].active === 'true' && levels[1].checked === 'true' && levels[0].active === 'false' && levels[2].active === 'false', levels);
        check('cards state their search depth', levels[0].meta === '1 move ahead' && levels[1].meta === '2 moves ahead' && levels[2].meta === '5 moves ahead', levels.map((l) => l.meta));
        check('colour toggle offers White (pressed) and Black', (await solo.evaluate(() => Array.from(document.querySelectorAll('.mpanel .segmented button')).map((b) => `${b.textContent.trim()}:${b.getAttribute('aria-pressed')}`))).join(',') === 'White:true,Black:false');
        check('call to action names the selected level', /Begin Battle vs Medium/.test((await text(solo, '.mpanel-cta')) || ''), await text(solo, '.mpanel-cta'));
        await shot(solo, 'modes-solo-panel.png');
      });

      await step('solo-03 difficulty + colour selection', async () => {
        await clickDom(solo, '.bot-level', 'Low');
        await sleep(80);
        check('Low selectable; CTA follows', /Begin Battle vs Low/.test((await text(solo, '.mpanel-cta')) || '') && (await solo.evaluate(() => document.querySelector('.bot-level[data-active="true"] strong').textContent)) === 'Low');
        await clickDom(solo, '.bot-level', 'Expert');
        await sleep(80);
        const expertBtn = await solo.evaluate(() => {
          const b = document.querySelector('.bot-level[data-active="true"]');
          return { label: b.querySelector('strong').textContent, blurb: b.querySelector('em').textContent };
        });
        check('Expert selectable with its blurb', expertBtn.label === 'Expert' && /alpha-beta/.test(expertBtn.blurb), expertBtn);
        check('CTA names Expert', /Begin Battle vs Expert/.test((await text(solo, '.mpanel-cta')) || ''), await text(solo, '.mpanel-cta'));
        check('colour toggle: Black pressed', (await clickDom(solo, '.mpanel .segmented button', 'Black')) === true && (await solo.evaluate(() => document.querySelectorAll('.mpanel .segmented button')[1].getAttribute('aria-pressed'))) === 'true');
        await clickDom(solo, '.bot-level', 'Low');
        await sleep(60);
        await shot(solo, 'modes-solo-panel-low-black.png');
        // Back to White + Low for the first battle.
        await clickDom(solo, '.mpanel .segmented button', 'White');
        await sleep(60);
      });

      await step('solo-04 battle vs Low as White', async () => {
        check('start button clicked', (await clickDom(solo, '.mpanel-cta')) === true);
        let s = await waitSnap(solo, (x) => x.phase === 'playing', 15000, 'solo playing');
        check('store is in solo mode vs Low as White', s.mode === 'solo' && s.botLevel === 'low' && s.playerColor === 'w' && s.onlineColor === null, { mode: s.mode, botLevel: s.botLevel, playerColor: s.playerColor });
        check('fresh board, white to move, empty history', s.fen === 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' && s.history.length === 0 && s.turn === 'w', { fen: s.fen, history: s.history });
        check('bot is not thinking on the human turn', s.botThinking === false, s.botThinking);
        const chip = await text(solo, '.hud-mode[data-mode="solo"]');
        check('HUD shows the solo chip', chip && /Solo/.test(chip) && /vs Low bot/.test(chip) && /You are White/.test(chip), chip);
        await waitCameraStable(solo);

        // Real mouse clicks on the 3D board: e2 → e4.
        await clickSquare(solo, 'e2');
        await sleep(150);
        s = await snap(solo);
        check('clicking e2 selects the pawn with legal targets', s.selected === 'e2' && s.legalTargets.includes('e4'), { selected: s.selected, targets: s.legalTargets });
        await clickSquare(solo, 'e4');
        s = await waitSnap(solo, (x) => x.history.length === 1, 8000, 'e4 committed');
        check('e4 played and its cinematic started', s.history[0] === 'e4' && s.activeSequence !== null, { history: s.history, seq: s.activeSequence && s.activeSequence.kind });
        check('bot waits for the cinematic to finish', s.botThinking === false, s.botThinking);

        // Finish the cinematic: the bot should start thinking right away.
        const afterSkip = await solo.evaluate(() => {
          const a = window.__WOK_ACTIONS;
          a.skipSequence();
          return window.__WOK_SNAPSHOT();
        });
        check('bot starts thinking once the cinematic ends', afterSkip.botThinking === true && afterSkip.turn === 'b', { thinking: afterSkip.botThinking, turn: afterSkip.turn });
        const sub = await text(solo, '.hud-turn-sub');
        check('HUD announces the bot is plotting', /Low bot is plotting/.test(sub || ''), sub);
        check('HUD chip shows the thinking indicator', /thinking/.test((await text(solo, '.hud-mode[data-mode="solo"]')) || ''), await text(solo, '.hud-mode[data-mode="solo"]'));

        const tReply = Date.now();
        s = await waitSnap(solo, (x) => x.history.length === 2 && x.botThinking === false, 20000, 'bot reply', 60);
        const replyMs = Date.now() - tReply;
        check('bot replies with a Black move (SAN) and the turn returns to White', s.history.length === 2 && typeof s.history[1] === 'string' && s.history[1].length > 0 && s.history[1] !== 'e4' && s.turn === 'w' && s.fen !== 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', { history: s.history, turn: s.turn, fen: s.fen });
        check(`bot reply arrived in ${replyMs} ms (think pause 350 ms + search)`, replyMs >= 250 && replyMs < 8000, replyMs);
        check('bot search ran in the Web Worker', s.botWorker === true, s.botWorker);
        await sleep(250);
        await shot(solo, 'modes-solo-battle.png');
        check('bot cannot be moved by the player (Black piece blocked)', (await solo.evaluate(() => window.__WOK_ACTIONS.move('e7', 'e5'))) === 'illegal' && (await snap(solo)).history.length === 2);
        await skip(solo);
        s = await waitIdle(solo, 30000);
        check('board settles on the human turn after the bot cinematic', s.turn === 'w' && s.activeSequence === null && s.botThinking === false, { turn: s.turn, thinking: s.botThinking });
      });

      await step('solo-05 undo and restart', async () => {
        const undoResult = await solo.evaluate(() => window.__WOK_ACTIONS.undo());
        await sleep(400);
        let s = await snap(solo);
        check('undo accepted', undoResult === true, undoResult);
        check('undo rewinds the human move together with the bot reply', s.history.length === 0 && s.turn === 'w' && s.activeSequence === null, { history: s.history, turn: s.turn });
        await sleep(1300);
        s = await snap(solo);
        check('bot does not move after undo (it is the human turn)', s.history.length === 0 && s.botThinking === false, { history: s.history, thinking: s.botThinking });

        // Play one more move, let the bot reply, then Restart.
        check('second e4 accepted', (await moveSan(solo, 'e4')) === 'moved');
        await skip(solo);
        s = await waitSnap(solo, (x) => x.history.length === 2 && !x.botThinking, 20000, 'second reply');
        await skip(solo);
        await waitIdle(solo, 30000);
        const restarted = await solo.evaluate(() => {
          window.__WOK_ACTIONS.restart();
          return window.__WOK_SNAPSHOT();
        });
        check('Restart resets the solo board immediately', restarted.phase === 'playing' && restarted.history.length === 0 && restarted.mode === 'solo' && restarted.botLevel === 'low' && restarted.playerColor === 'w', { phase: restarted.phase, history: restarted.history, mode: restarted.mode });
        // The bot needs the player to move first; nothing should happen while it is the human's turn.
        await sleep(900);
        s = await snap(solo);
        check('no stray bot move after Restart', s.history.length === 0, s.history);
      });

      await step('solo-06 battle vs Expert as Black', async () => {
        await solo.evaluate(() => window.__WOK_ACTIONS.menu());
        let s = await waitSnap(solo, (x) => x.phase === 'menu', 10000, 'back to menu');
        await sleep(700);
        check('returning to the menu reopens the Solo panel', s.panel === 'solo' && (await count(solo, '.bot-level')) === 3, { panel: s.panel });
        await clickDom(solo, '.bot-level', 'Expert');
        await clickDom(solo, '.mpanel .segmented button', 'Black');
        await sleep(80);
        check('Expert + Black chosen', /Begin Battle vs Expert/.test((await text(solo, '.mpanel-cta')) || ''));
        check('start clicked', (await clickDom(solo, '.mpanel-cta')) === true);
        s = await waitSnap(solo, (x) => x.phase === 'playing' && x.mode === 'solo', 15000, 'expert solo playing');
        check('solo vs Expert as Black', s.botLevel === 'expert' && s.playerColor === 'b', { botLevel: s.botLevel, playerColor: s.playerColor });
        const chip = await text(solo, '.hud-mode[data-mode="solo"]');
        check('HUD chip: Expert bot, You are Black', chip && /vs Expert bot/.test(chip) && /You are Black/.test(chip), chip);
        check('player cannot open the game as Black', (await solo.evaluate(() => window.__WOK_ACTIONS.move('e2', 'e4'))) === 'illegal');

        // White is the bot: it must open the game by itself.
        const tOpen = Date.now();
        s = await waitSnap(solo, (x) => x.history.length === 1 && !x.botThinking, 30000, 'expert opening');
        const openMs = Date.now() - tOpen;
        check(`bot opens as White in ${openMs} ms (Expert) and used the worker`, s.history.length === 1 && s.botWorker === true && s.turn === 'b', { history: s.history, worker: s.botWorker });
        await skip(solo);
        s = await waitIdle(solo, 30000);
        check('after the bot opening it is the human turn', s.turn === 'b' && s.botThinking === false, { turn: s.turn });
        check('human Black move e7-e5 accepted', (await solo.evaluate(() => window.__WOK_ACTIONS.move('e7', 'e5'))) === 'moved');
        await skip(solo);
        s = await waitSnap(solo, (x) => x.history.length === 3 && !x.botThinking, 30000, 'expert reply');
        check('Expert replies (3 plies on the board)', s.history.length === 3 && s.turn === 'b', s.history);
        await skip(solo);
        await waitIdle(solo, 30000);
        s = await snap(solo);
        check('Expert used the Web Worker for its reply', s.botWorker === true, s.botWorker);
        const firstSan = s.history[0];
        const undoOk = await solo.evaluate(() => window.__WOK_ACTIONS.undo());
        await sleep(200);
        s = await snap(solo);
        check('undo as Black rewinds the bot reply and the human move', undoOk === true && s.history.length === 1 && s.history[0] === firstSan && s.turn === 'b', { undoOk, history: s.history, turn: s.turn });
        await sleep(1200);
        s = await snap(solo);
        check('undo back to the human turn does not trigger the bot again', s.history.length === 1 && s.botThinking === false, { history: s.history, thinking: s.botThinking });
        await solo.evaluate(() => window.__WOK_ACTIONS.menu());
        await waitSnap(solo, (x) => x.phase === 'menu', 10000, 'back to menu 2');
      });

      await solo.close();
    }

    // =====================================================================
    // LOBBY
    // =====================================================================
    if (run('lobby')) {
      const host = await newPage('host');
      // The guest and third-player pages use a smaller viewport: three 1440×900 contexts booting at
      // once on the software renderer took ~4 minutes and once aborted mid-load.
      const guest = await newPage('guest', 1024, 640);
      const third = await newPage('third', 1024, 640);
      let code = null;
      // Guest (invite link) and third player are loaded in parallel while the host idles in the
      // waiting room — software-rendered WebGL is far too slow to boot them one at a time mid-match.
      let preload = null;

      await step('lobby-01 idle panel', async () => {
        await openAppRetry(host);
        await sleep(600);
        check('host: Lobby menu item clicked', (await clickDom(host, '.menu-item[data-mode="lobby"]')) === true);
        const s = await waitSnap(host, (x) => x.panel === 'lobby', 5000, 'lobby panel');
        check('host: lobby panel open, store idle', s.panel === 'lobby' && s.lobby.phase === 'idle', { panel: s.panel, phase: s.lobby.phase });
        check('host: two lobby cards (create / join)', (await count(host, '.lobby-card')) === 2);
        check('host: join button disabled with an empty code', (await host.evaluate(() => document.querySelector('.lobby-join button[type="submit"]').disabled)) === true);
        await typeInto(host, '.lobby-field .lobby-input', 'Arthur');
        check('host: name typed', (await value(host, '.lobby-field .lobby-input')) === 'Arthur');
        await shot(host, 'modes-lobby-panel.png');
      });

      await step('lobby-02 host creates the lobby', async () => {
        check('host: Create lobby clicked', (await clickDom(host, '.lobby-card .btn', 'Create lobby')) === true);
        let s = await waitSnap(host, (x) => x.lobby.phase === 'waiting', 20000, 'host waiting');
        check('host: lobby is waiting for an opponent', s.lobby.phase === 'waiting' && s.lobby.role === 'host' && s.phase === 'menu', { phase: s.lobby.phase, role: s.lobby.role });
        code = ((await text(host, '[data-testid="lobby-code"]')) || '').replace(/\s+/g, '');
        check(`host: 6-character code shown (${code})`, /^[A-HJ-NP-Z2-9]{6}$/.test(code), code);
        check('host: code matches the store', s.lobby.code === code, { shown: code, store: s.lobby.code });
        check('host: share URL carries the code', typeof s.lobby.shareUrl === 'string' && s.lobby.shareUrl.includes(`?lobby=${code}`), s.lobby.shareUrl);
        check('host: invite link points at this app', s.lobby.shareUrl.startsWith(base.origin + base.pathname), s.lobby.shareUrl);
        s = await waitSnap(host, (x) => x.lobby.broker === 'connected' && x.lobby.socket === true, 30000, 'host relay connected');
        check('host: relay connected', s.lobby.broker === 'connected' && s.lobby.socket === true, s.lobby.broker);
        const badge = await text(host, '.relay-badge');
        check('host: relay badge says online', (await host.evaluate(() => document.querySelector('.relay-badge')?.getAttribute('data-live'))) === 'true' && /online/i.test(badge || ''), badge);
        check('host: waiting text mentions the opponent entering the code', /Waiting for an opponent to enter the code/.test((await text(host, '.lobby-wait')) || ''), await text(host, '.lobby-wait'));
        check('host: copy buttons offered', (await count(host, '.lobby-copy-row .btn')) >= 1);
        await shot(host, 'modes-lobby-waiting.png');
        if (code) {
          const inviteUrl = `${base.origin}${base.pathname}?noadapt=1&lobby=${code}`;
          preload = Promise.all([openAppRetry(guest, inviteUrl, 240000), openAppRetry(third, undefined, 240000)]);
          preload.catch(() => {}); // reported when awaited in lobby-03
        }
      });

      await step('lobby-03 guest joins via the invite link', async () => {
        check('invite code captured', Boolean(code));
        if (preload) await preload;
        check('guest + third player loaded', (await snap(guest)) !== null && (await snap(third)) !== null);
        const s0 = await waitSnap(guest, (x) => x.panel === 'lobby', 15000, 'guest lobby panel via invite');
        check('guest: invite link opens the Lobby panel', s0.panel === 'lobby' && s0.phase === 'menu', { panel: s0.panel, phase: s0.phase });
        check('guest: code prefilled from the link', (await value(guest, '.lobby-code-input')) === code, await value(guest, '.lobby-code-input'));
        const urlAfter = await guest.evaluate(() => window.location.search);
        check('guest: lobby parameter removed from the URL after use', !/lobby=/.test(urlAfter), urlAfter);
        await typeInto(guest, '.lobby-field .lobby-input', 'Morgana');
        check('guest: name typed', (await value(guest, '.lobby-field .lobby-input')) === 'Morgana');
        check('guest: join button enabled with a full code', (await guest.evaluate(() => document.querySelector('.lobby-join button[type="submit"]').disabled)) === false);
        await shot(guest, 'modes-lobby-invite.png');
        check('guest: Join lobby clicked', (await clickDom(guest, '.lobby-join button[type="submit"]')) === true);
        const joining = await waitSnap(guest, (x) => x.lobby.phase === 'joining' || x.lobby.phase === 'in-game', 5000, 'guest joining');
        check('guest: enters the joining state', joining.lobby.phase === 'joining' || joining.lobby.phase === 'in-game', joining.lobby.phase);
        const sg = await waitSnap(guest, (x) => x.lobby.phase === 'in-game' && x.phase === 'playing', 45000, 'guest in-game');
        check('guest seated as Black in an online battle', sg.mode === 'online' && sg.onlineColor === 'b' && sg.history.length === 0 && sg.turn === 'w', { mode: sg.mode, color: sg.onlineColor, history: sg.history });
        check('guest knows the host name', sg.lobby.peerName === 'Arthur' && sg.lobby.peerOnline === true, { peer: sg.lobby.peerName, online: sg.lobby.peerOnline });
        check('guest: lobby code + gameId 1', sg.lobby.code === code && sg.lobby.gameId === 1, { code: sg.lobby.code, gameId: sg.lobby.gameId });
      });

      await step('lobby-04 both sides in the match', async () => {
        const sh = await waitSnap(host, (x) => x.lobby.phase === 'in-game' && x.phase === 'playing', 45000, 'host in-game');
        check('host seated as White in an online battle', sh.mode === 'online' && sh.onlineColor === 'w' && sh.history.length === 0 && sh.turn === 'w', { mode: sh.mode, color: sh.onlineColor });
        check('host knows the guest name', sh.lobby.peerName === 'Morgana' && sh.lobby.peerOnline === true, { peer: sh.lobby.peerName, online: sh.lobby.peerOnline });
        check('host: gameId 1, code kept', sh.lobby.gameId === 1 && sh.lobby.code === code, { gameId: sh.lobby.gameId, code: sh.lobby.code });
        const hostChip = await text(host, '.hud-mode[data-mode="online"]');
        check('host HUD chip: code, You are White, vs Morgana, opponent online', hostChip && hostChip.includes(code) && /You are White/.test(hostChip) && /vs Morgana/.test(hostChip) && /opponent online/.test(hostChip), hostChip);
        const guestChip = await text(guest, '.hud-mode[data-mode="online"]');
        check('guest HUD chip: code, You are Black, vs Arthur, opponent online', guestChip && guestChip.includes(code) && /You are Black/.test(guestChip) && /vs Arthur/.test(guestChip) && /opponent online/.test(guestChip), guestChip);
        const btns = async (pg) => pg.evaluate(() => Array.from(document.querySelectorAll('.hud-actions .btn')).map((b) => ({ label: (b.textContent || '').trim(), disabled: b.disabled })));
        const hb = await btns(host);
        const gb = await btns(guest);
        check('host: Undo and Restart are disabled online', hb.filter((b) => b.label === 'Undo' || b.label === 'Restart').every((b) => b.disabled), hb);
        check('guest: Undo and Restart are disabled online', gb.filter((b) => b.label === 'Undo' || b.label === 'Restart').every((b) => b.disabled), gb);
        check('host: undo action is refused in online mode', (await host.evaluate(() => window.__WOK_ACTIONS.undo())) === false);
        check('host cannot move a Black piece', (await host.evaluate(() => window.__WOK_ACTIONS.move('e7', 'e5'))) === 'illegal');
        check('guest cannot move a White piece', (await guest.evaluate(() => window.__WOK_ACTIONS.move('e2', 'e4'))) === 'illegal');
        await sleep(1200);
        await shot(host, 'modes-lobby-ingame-host.png');
        await shot(guest, 'modes-lobby-ingame-guest.png');
      });

      await step('lobby-05 moves sync both ways', async () => {
        check('host plays e4', (await moveSan(host, 'e4')) === 'moved');
        await skip(host);
        await waitIdle(host, 20000);
        let sg = await waitSnap(guest, (x) => x.history.length === 1 && x.history[0] === 'e4' && x.turn === 'b', 45000, 'guest receives e4');
        check('guest received e4 (its own cinematic has started or already finished)', sg.history.join(',') === 'e4' && sg.turn === 'b', { history: sg.history });
        await skip(guest);
        await waitIdle(guest, 30000);
        check('guest plays e5 (real canvas context: SAN helper)', (await moveSan(guest, 'e5')) === 'moved');
        await skip(guest);
        await waitIdle(guest, 30000);
        let sh = await waitSnap(host, (x) => x.history.join(',') === 'e4,e5', 45000, 'host receives e5');
        check('host received e5 in order', sh.history.join(',') === 'e4,e5' && sh.turn === 'w', sh.history);
        await skip(host);
        await waitIdle(host, 30000);
        sh = await snap(host);
        sg = await snap(guest);
        check('both boards show the same position', sh.fen === sg.fen && sh.fen !== 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', { host: sh.fen, guest: sg.fen });
        check('move histories agree', sh.history.join(',') === sg.history.join(','), { host: sh.history, guest: sg.history });
        check('no desync / error state on either side', sh.lobby.phase === 'in-game' && sg.lobby.phase === 'in-game' && sh.phase === 'playing' && sg.phase === 'playing', { host: sh.lobby.phase, guest: sg.lobby.phase });
      });

      await step('lobby-06 third player: bad codes, unknown lobby, full lobby', async () => {
        await sleep(300);
        await clickDom(third, '.menu-item[data-mode="lobby"]');
        await waitSnap(third, (x) => x.panel === 'lobby', 5000, 'third lobby panel');
        const disabled = () => third.evaluate(() => document.querySelector('.lobby-join button[type="submit"]').disabled);

        // Short code: button stays disabled.
        await typeInto(third, '.lobby-code-input', 'AB3');
        await sleep(80);
        check('short code keeps Join disabled', (await disabled()) === true && (await value(third, '.lobby-code-input')) === 'AB3', await value(third, '.lobby-code-input'));

        // Malformed code: enabled (6 chars) but rejected locally with a clear message.
        await typeInto(third, '.lobby-code-input', 'AB3!5@');
        await sleep(80);
        check('6-character junk enables the button', (await disabled()) === false);
        await clickDom(third, '.lobby-join button[type="submit"]');
        let e = await waitSnap(third, (x) => x.lobby.phase === 'error', 5000, 'malformed code error');
        check('malformed code rejected with an explanation', /doesn't look right/.test(e.lobby.error || ''), e.lobby.error);
        check('error box rendered', /doesn't look right/.test((await text(third, '.lobby-error')) || ''), await text(third, '.lobby-error'));
        await clickDom(third, '.mpanel-actions .btn', 'Try again');
        await waitSnap(third, (x) => x.lobby.phase === 'idle' && (x.panel === 'lobby'), 5000, 'third back to idle');
        check('Try again returns to the create/join cards', (await count(third, '.lobby-card')) === 2);

        // The real lobby mid-match: typed by hand, lowercase, with a dash (normalisation).
        const typed = code.slice(0, 3).toLowerCase() + '-' + code.slice(3).toLowerCase();
        await typeInto(third, '.lobby-code-input', typed);
        await sleep(80);
        check('code input is uppercased as typed', (await value(third, '.lobby-code-input')) === typed.toUpperCase(), await value(third, '.lobby-code-input'));
        check('typed code accepted by the form', (await disabled()) === false);
        await clickDom(third, '.lobby-join button[type="submit"]');
        const st = await waitSnap(third, (x) => x.lobby.phase === 'joining' || x.lobby.phase === 'error', 5000, 'third joining');
        check('third player starts knocking (joining state shown)', st.lobby.phase === 'joining' && /Looking for lobby/.test((await text(third, '.lobby-wait')) || ''), { phase: st.lobby.phase, wait: await text(third, '.lobby-wait') });
        e = await waitSnap(third, (x) => x.lobby.phase === 'error', 45000, 'full lobby error');
        check('a lobby in a match refuses a third player', /already in a match/.test(e.lobby.error || ''), e.lobby.error);
        await shot(third, 'modes-lobby-full.png');
        await clickDom(third, '.mpanel-actions .btn', 'Try again');
        await waitSnap(third, (x) => x.lobby.phase === 'idle', 5000, 'third idle 2');

        // A well-formed code nobody hosts: times out with a helpful message.
        await typeInto(third, '.lobby-code-input', 'ZZZZZZ');
        await clickDom(third, '.lobby-join button[type="submit"]');
        await waitSnap(third, (x) => x.lobby.phase === 'joining', 5000, 'third knocking unknown');
        e = await waitSnap(third, (x) => x.lobby.phase === 'error', 45000, 'unknown lobby timeout');
        check('unknown code: "No lobby answered" after the join timeout', /No lobby answered with code ZZZZZZ/.test(e.lobby.error || ''), e.lobby.error);
        await clickDom(third, '.mpanel-actions .btn', 'Try again');
        await waitSnap(third, (x) => x.lobby.phase === 'idle', 5000, 'third idle 3');
        // The failed attempts must not have disturbed the match.
        const sh = await snap(host);
        const sg = await snap(guest);
        check('match unaffected by the failed joins', sh.lobby.phase === 'in-game' && sg.lobby.phase === 'in-game' && sh.lobby.peerName === 'Morgana' && sg.lobby.peerName === 'Arthur', { host: sh.lobby.phase, guest: sg.lobby.phase });
        // The third player is done: closing that context frees the software renderer for the rest of the run.
        await third.close().catch(() => {});
      });

      await step('lobby-07 fool\'s mate: checkmate, VICTORY/DEFEAT overlays', async () => {
        // 1.e4 e5 2.f3 d6 3.g4 Qh4# — moves 1 (e4, e5) are already on the board. Black's d6 is a
        // harmless waiting move that keeps the d8–h4 diagonal open for the queen.
        check('host plays f3', (await moveSan(host, 'f3')) === 'moved');
        await skip(host);
        await waitIdle(host, 20000);
        await waitSnap(guest, (x) => x.history.length === 3 && x.history[2] === 'f3', 45000, 'guest receives f3');
        await skip(guest);
        await waitIdle(guest, 20000);
        check('guest replies d6 (waiting move)', (await moveSan(guest, 'd6')) === 'moved');
        await skip(guest);
        await waitIdle(guest, 20000);
        await waitSnap(host, (x) => x.history.length === 4 && x.history[3] === 'd6', 45000, 'host receives d6');
        await skip(host);
        await waitIdle(host, 20000);
        check('host plays g4', (await moveSan(host, 'g4')) === 'moved');
        await skip(host);
        await waitIdle(host, 20000);
        await waitSnap(guest, (x) => x.history.length === 5 && x.history[4] === 'g4', 45000, 'guest receives g4');
        await skip(guest);
        await waitIdle(guest, 20000);

        check('guest delivers Qh4#', (await moveSan(guest, 'Qh4')) === 'moved');
        let sg = await waitSnap(guest, (x) => x.activeSequence !== null && x.activeSequence.kind === 'checkmate', 8000, 'guest checkmate cinematic');
        check('guest sees a checkmate sequence with Black winning', sg.status.isCheckmate === true && sg.status.winner === 'b', sg.status);
        await skip(guest);
        sg = await waitSnap(guest, (x) => x.phase === 'gameover' && x.showVictory === true, 20000, 'guest gameover');
        check('guest overlay: VICTORY, gold card, Lobby vs Arthur', (await text(guest, '.victory-title')) === 'VICTORY' && (await guest.evaluate(() => document.querySelector('.victory-card')?.getAttribute('data-side'))) === 'w' && /Lobby vs Arthur/.test((await text(guest, '.victory-eyebrow')) || ''), { title: await text(guest, '.victory-title'), eyebrow: await text(guest, '.victory-eyebrow') });
        check('guest overlay: result subtitle names the defeated host', /You have defeated Arthur/.test((await text(guest, '.victory-sub')) || ''), await text(guest, '.victory-sub'));
        check('guest overlay: Request Rematch enabled, no Undo, Main Menu present', (await text(guest, '[data-action="rematch"]')) === 'Request Rematch' && (await guest.evaluate(() => document.querySelector('[data-action="rematch"]').disabled)) === false && (await count(guest, '[data-action="undo"]')) === 0 && (await count(guest, '[data-action="menu"]')) === 1);
        await sleep(500);
        await shot(guest, 'modes-lobby-victory-guest.png');

        // Host receives Qh4# through the relay and plays its own checkmate cinematic.
        let sh = await waitSnap(host, (x) => x.history.length === 6 && x.activeSequence !== null, 45000, 'host receives Qh4#');
        check('host received the mate and plays the checkmate sequence', sh.history[5] === 'Qh4#' && sh.activeSequence.kind === 'checkmate', { history: sh.history, kind: sh.activeSequence && sh.activeSequence.kind });
        await skip(host);
        sh = await waitSnap(host, (x) => x.phase === 'gameover' && x.showVictory === true, 20000, 'host gameover');
        check('host overlay: DEFEAT, crimson card, Lobby vs Morgana', (await text(host, '.victory-title')) === 'DEFEAT' && (await host.evaluate(() => document.querySelector('.victory-card')?.getAttribute('data-side'))) === 'b' && /Lobby vs Morgana/.test((await text(host, '.victory-eyebrow')) || ''), { title: await text(host, '.victory-title'), eyebrow: await text(host, '.victory-eyebrow') });
        check('host overlay: result subtitle names the victor', /Morgana has claimed the crown/.test((await text(host, '.victory-sub')) || ''), await text(host, '.victory-sub'));
        check('host overlay: Request Rematch enabled, no Undo', (await text(host, '[data-action="rematch"]')) === 'Request Rematch' && (await host.evaluate(() => document.querySelector('[data-action="rematch"]').disabled)) === false && (await count(host, '[data-action="undo"]')) === 0);
        await sleep(500);
        await shot(host, 'modes-lobby-victory-host.png');
      });

      await step('lobby-08 rematch handshake', async () => {
        // Guest asks first.
        check('guest clicks Request Rematch', (await clickDom(guest, '[data-action="rematch"]')) === true);
        await waitSnap(guest, (x) => x.lobby.iWantRematch === true, 5000, 'guest wants rematch');
        await sleep(120);
        check('guest button shows waiting (disabled)', /Waiting for opponent/.test((await text(guest, '[data-action="rematch"]')) || '') && (await guest.evaluate(() => document.querySelector('[data-action="rematch"]').disabled)) === true, await text(guest, '[data-action="rematch"]'));
        const sh = await waitSnap(host, (x) => x.lobby.peerWantsRematch === true, 10000, 'host sees rematch offer');
        check('host is told the opponent wants a rematch', sh.lobby.peerWantsRematch === true && /Your opponent wants a rematch/.test((await text(host, '.victory-rematch-note')) || ''), await text(host, '.victory-rematch-note'));
        await sleep(150);
        check('host button becomes Accept Rematch (enabled)', (await text(host, '[data-action="rematch"]')) === 'Accept Rematch' && (await host.evaluate(() => document.querySelector('[data-action="rematch"]').disabled)) === false, await text(host, '[data-action="rematch"]'));
        await shot(host, 'modes-lobby-rematch-offer.png');
        check('host clicks Accept Rematch', (await clickDom(host, '[data-action="rematch"]')) === true);

        const fresh = async (pg) => waitSnap(pg, (x) => x.phase === 'playing' && x.showVictory === false && x.history.length === 0 && x.lobby.gameId === 2 && x.activeSequence === null && x.rematchRequested === false, 20000, 'fresh rematch board');
        const fh = await fresh(host);
        const fg = await fresh(guest);
        check('rematch starts a new game on both sides (gameId 2)', fh.lobby.gameId === 2 && fg.lobby.gameId === 2, { host: fh.lobby.gameId, guest: fg.lobby.gameId });
        check('host: board reset to the start position', fh.fen === 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' && fh.mode === 'online' && fh.onlineColor === 'w', { fen: fh.fen, mode: fh.mode, color: fh.onlineColor });
        check('guest: board reset to the start position', fg.fen === 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' && fg.mode === 'online' && fg.onlineColor === 'b', { fen: fg.fen, mode: fg.mode, color: fg.onlineColor });
        check('victory overlays are gone on both sides', (await count(host, '.victory')) === 0 && (await count(guest, '.victory')) === 0);
        check('rematch flags cleared', fh.lobby.iWantRematch === false && fh.lobby.peerWantsRematch === false && fg.lobby.iWantRematch === false && fg.lobby.peerWantsRematch === false, { h: [fh.lobby.iWantRematch, fh.lobby.peerWantsRematch], g: [fg.lobby.iWantRematch, fg.lobby.peerWantsRematch] });

        // The new game syncs like the first one.
        check('host opens the rematch with d4', (await moveSan(host, 'd4')) === 'moved');
        await skip(host);
        await waitIdle(host, 20000);
        await waitSnap(guest, (x) => x.history.length === 1 && x.history[0] === 'd4', 45000, 'guest receives d4');
        await skip(guest);
        await waitIdle(guest, 20000);
        check('guest received the rematch opening move', (await snap(guest)).history.join(',') === 'd4');
      });

      await step('lobby-09 host reloads and resumes the match', async () => {
        await host.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
        await waitMenuReady(host, 300000);
        const sh = await waitSnap(host, (x) => x.phase === 'playing' && x.mode === 'online' && x.lobby.phase === 'in-game' && x.history.length === 1, 120000, 'host resumed after reload');
        check('host: reload reopens the lobby and resumes as White', sh.onlineColor === 'w' && sh.lobby.role === 'host' && sh.lobby.code === code, { color: sh.onlineColor, role: sh.lobby.role, code: sh.lobby.code });
        check('host: position restored from the room document (d4)', sh.fen !== 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' && sh.turn === 'b' && sh.rematchRequested === false, { fen: sh.fen, turn: sh.turn });
        check('host: gameId 2 and opponent name restored', sh.lobby.gameId === 2 && sh.lobby.peerName === 'Morgana', { gameId: sh.lobby.gameId, peer: sh.lobby.peerName });
        check('host: no victory overlay after resume', (await count(host, '.victory')) === 0);

        check('guest plays d5', (await moveSan(guest, 'd5')) === 'moved');
        await skip(guest);
        await waitIdle(guest, 20000);
        const sh2 = await waitSnap(host, (x) => x.history.length === 2 && x.history[1] === 'd5', 20000, 'host receives d5 after reload');
        check('host received d5 after the reload', sh2.history.join(',') === 'd4,d5' && sh2.turn === 'w', sh2.history);
        await skip(host);
        await waitIdle(host, 30000);
        const sg = await snap(guest);
        check('boards agree after the resume', (await snap(host)).fen === sg.fen && sg.lobby.phase === 'in-game', { guestPhase: sg.lobby.phase });
      });

      await step('lobby-10 host leaves the lobby', async () => {
        const clicked = await clickDom(host, '.hud-actions .btn', 'Menu');
        check('host clicks Menu', clicked === true, clicked);
        await waitSnap(host, (x) => x.phase === 'menu', 10000, 'host back to menu');
        let sg = await waitSnap(guest, (x) => x.lobby.phase === 'error', 20000, 'guest told host left');
        check('guest is told the host has left', /host has left the lobby/i.test(sg.lobby.error || ''), sg.lobby.error);
        check('guest is returned to the menu with the Lobby panel showing the message', sg.phase === 'menu' && sg.panel === 'lobby' && /host has left the lobby/i.test((await text(guest, '.lobby-error')) || ''), { phase: sg.phase, panel: sg.panel, box: await text(guest, '.lobby-error') });
        check('victory overlay gone after the host left', (await count(guest, '.victory')) === 0);
        await sleep(500);
        await shot(guest, 'modes-lobby-host-left.png');
        check('guest clicks Try again', (await clickDom(guest, '.mpanel-actions .btn', 'Try again')) === true);
        await waitSnap(guest, (x) => x.lobby.phase === 'idle', 5000, 'guest idle after leave');
        check('guest can create or join again', (await count(guest, '.lobby-card')) === 2, await count(guest, '.lobby-card'));

        // The host's lobby store was reset too: the panel offers create/join again.
        await waitFor(async () => (await count(host, '.lobby-card')) === 2, 5000, 'host idle panel').catch(() => {});
        check('host lobby reset to idle (create/join cards back)', (await snap(host)).lobby.phase === 'idle' && (await count(host, '.lobby-card')) === 2, { phase: (await snap(host)).lobby.phase });
      });

      await Promise.all([host.close(), guest.close(), third.close()]).catch(() => {});
    }
  } catch (err) {
    check('modes-check completed without throwing', false, String(err && err.stack ? err.stack : err));
  }

  await browser.close();

  const passed = results.filter((r) => r.ok).length;
  console.log('\n===== SUMMARY =====');
  console.log(`${passed}/${results.length} checks passed`);
  console.log(`screenshots: ${shotsTaken.join(', ') || 'none'}`);
  console.log(`console issues: ${logs.length}`);
  for (const l of logs.slice(0, 20)) console.log('  ' + l);
  fs.writeFileSync(
    path.resolve(__dirname, '..', 'docs', 'modes-check-report.json'),
    JSON.stringify({ date: new Date().toISOString(), passed, total: results.length, results, logs, shotsTaken }, null, 2),
  );
  process.exit(passed === results.length && logs.length === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
