// Focused browser verification of the skeletal (Tripo3D clip) playback in the real game.
//
// Plays four scripted cinematic lines in slow motion and records the debug snapshot's
// `activeSequence.anim` labels (role@clipTime) for every rendered frame, then asserts that each
// fighter's clip playhead lands on the duel beats (slash impact at each contact, hit clip on the
// block, fall clip on the death beat, arms overhead by victoryEnd, royal hit/fall on the checkmate
// beat). Also saves a few screenshots as visual evidence.
//
// The headless software renderer (SwiftShader) renders skinned meshes slowly, so the check runs at
// the "low" quality preset and 0.25x slow motion: the battle clock then advances at most
// 0.25 * 0.25 = 0.0625 s per rendered frame, which bounds the sampling error below one frame-step.
//
// Usage: node scripts/anim-check.cjs [url]
const path = require('node:path');
const fs = require('node:fs');
const { execSync } = require('node:child_process');

const globalRoot = execSync('npm root -g', { encoding: 'utf8' }).trim();
const puppeteer = require(path.join(globalRoot, 'puppeteer'));

const url = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'http://127.0.0.1:4321/?noadapt=1';
const outDir = path.resolve(__dirname, '..', 'docs', 'screenshots');
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const ONLY = onlyArg ? onlyArg.slice(7).split(",").map((x) => x.trim().toUpperCase()) : null;
const run = (id) => !ONLY || ONLY.includes(id);

const SLOW_MO = 0.25;
/** Largest battle-time step between two sampled frames (BattleDirector clamps delta to 0.25 s). */
const MAX_STEP = 0.25 * SLOW_MO;

const results = [];
const logs = [];
const shotsTaken = [];
function check(name, cond, detail) {
  results.push({ name, ok: Boolean(cond), detail: cond ? undefined : detail });
  console.log(`  [${cond ? 'PASS' : 'FAIL'}] ${name}${cond ? '' : ' :: ' + JSON.stringify(detail)}`);
  return Boolean(cond);
}

function parseLabel(label) {
  if (!label) return null;
  const at = label.lastIndexOf('@');
  if (at < 0) return { role: label, time: NaN };
  return { role: label.slice(0, at), time: Number(label.slice(at + 1)) };
}

function collapse(roles) {
  const out = [];
  for (const r of roles) {
    if (r && out[out.length - 1] !== r) out.push(r);
  }
  return out;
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
  page.on('response', (res) => {
    if (res.status() >= 400) logs.push(`[http ${res.status()}] ${res.url()}`);
  });

  const snap = () => page.evaluate(() => window.__WOK_SNAPSHOT());
  const waitFor = async (fn, timeout, label) => {
    const start = Date.now();
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() - start > timeout) throw new Error(`waitFor timeout: ${label}`);
      await sleep(200);
    }
  };
  const setTimeScale = (x) => page.evaluate((v) => window.__WOK_ACTIONS.setTimeScale(v), x);
  const squarePos = (sq) => page.evaluate((s) => window.__WOK_ACTIONS.squareToScreen(s), sq);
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
  const waitIdle = (timeout = 180000) =>
    waitFor(async () => {
      const s = await snap();
      return s.activeSequence === null ? s : null;
    }, timeout, 'sequence idle');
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
    await waitIdle(20000);
    await waitCameraStable();
    return res;
  };
  const restart = async () => {
    await page.evaluate(() => window.__WOK_ACTIONS.setTimeScale(1));
    await page.evaluate(() => window.__WOK_ACTIONS.restart());
    await waitFor(async () => {
      const s = await snap();
      return s.phase === 'playing' && s.history.length === 0 && s.activeSequence === null ? s : null;
    }, 20000, 'restart');
    await waitCameraStable();
  };

  // ---------------------------------------------------------------------------
  // Scenario runner: slow-motion play of one move + per-frame clip sampling.
  // ---------------------------------------------------------------------------
  const near = (samples, time) => samples.reduce((best, s) => (Math.abs(s.t - time) < Math.abs(best.t - time) ? s : best), samples[0]);
  const maxClip = (samples, who, role) => {
    const times = samples.filter((s) => s[who] && s[who].role === role).map((s) => s[who].time);
    return times.length ? Math.max(...times) : NaN;
  };
  const minClip = (samples, who, role) => {
    const times = samples.filter((s) => s[who] && s[who].role === role).map((s) => s[who].time);
    return times.length ? Math.min(...times) : NaN;
  };

  async function observe(name, san, shots) {
    console.log(`\n== ${name} (${san})`);
    await setTimeScale(SLOW_MO);
    const r = await page.evaluate((m) => window.__WOK_ACTIONS.moveSan(m), san);
    if (r !== 'moved') throw new Error(`moveSan(${san}) -> ${r}`);
    const taken = new Set();
    const samples = [];
    const start = Date.now();
    let quiet = 0;
    // Screenshots are queued without blocking the sampling loop (capturing a 1440x900 software-
    // rendered frame takes seconds); while one is in flight the battle clock is slowed to 0.1x so
    // the captured pose stays close to the triggered beat.
    let shotChain = Promise.resolve();
    const fireShot = (trig, st, rec) => {
      taken.add(trig.name);
      shotsTaken.push(trig.name);
      console.log(`  (shot ${trig.name} at ${trig.who} ${trig.role}@${st.time}, battle t=${rec.t.toFixed(2)})`);
      shotChain = shotChain
        .then(async () => {
          await setTimeScale(0.1);
          await page.screenshot({ path: path.join(outDir, trig.name) });
          await setTimeScale(SLOW_MO);
          console.log(`  (saved ${trig.name})`);
        })
        .catch((e) => logs.push('[shot] ' + String(e && e.message ? e.message : e)));
    };
    for (;;) {
      if (Date.now() - start > 540000) throw new Error(`observe timeout: ${name} after ${samples.length} samples (t=${samples[samples.length - 1]?.t})`);
      const s = await snap();
      const a = s.activeSequence;
      if (!a) {
        quiet += 1;
        if (samples.length && quiet >= 2) break;
        if (!samples.length && quiet > 100) throw new Error(`sequence never started: ${name}`);
        await sleep(100);
        continue;
      }
      quiet = 0;
      const rec = {
        t: a.t,
        kind: a.kind,
        move: a.move,
        phases: a.phases,
        attacker: parseLabel(a.anim.attacker),
        defender: parseLabel(a.anim.defender),
        secondary: parseLabel(a.anim.secondary),
        king: parseLabel(a.anim.king),
      };
      samples.push(rec);
      if (samples.length % 10 === 0) console.log(`  .. t=${rec.t.toFixed(2)} A=${a.anim.attacker || '-'} D=${a.anim.defender || '-'} K=${a.anim.king || '-'} (${((Date.now() - start) / 1000).toFixed(0)}s)`);
      for (const trig of shots) {
        if (taken.has(trig.name)) continue;
        const st = rec[trig.who];
        if (st && st.role === trig.role && st.time >= trig.min) fireShot(trig, st, rec);
      }
      await sleep(40);
    }
    await shotChain;
    await setTimeScale(1);
    console.log(`  ${samples.length} frames sampled over battle t=${samples[0].t.toFixed(2)}..${samples[samples.length - 1].t.toFixed(2)} (${((Date.now() - start) / 1000).toFixed(0)}s)`);
    return { samples, phases: samples[0].phases, kind: samples[0].kind, move: samples[0].move };
  }

  function checkRoles(name, samples, who, expected) {
    const roles = collapse(samples.map((s) => (s[who] ? s[who].role : null)));
    check(`${name}: ${who} clip order is ${expected.join(' → ')}`, JSON.stringify(roles) === JSON.stringify(expected), roles);
  }

  function checkWindows(name, samples, who, limits) {
    for (const [role, [lo, hi]] of Object.entries(limits)) {
      const times = samples.filter((s) => s[who] && s[who].role === role).map((s) => s[who].time);
      if (!times.length) continue;
      const mn = Math.min(...times);
      const mx = Math.max(...times);
      check(`${name}: ${who} ${role} playhead stays inside [${lo}, ${hi}] (seen ${mn}..${mx})`, mn >= lo - 1e-9 && mx <= hi + 1e-9, { mn, mx, lo, hi });
    }
  }

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => window.__WOK_DEBUG && window.__WOK_DEBUG.phase === 'menu' && !document.querySelector('.loading'), { timeout: 120000 });
    // Low quality (no shadow pass, no MSAA) so the software renderer can feed the slow-motion clock.
    await page.evaluate(() => window.__WOK_ACTIONS.setSetting('quality', 'low'));
    await sleep(500);
    await page.evaluate(() => window.__WOK_ACTIONS.start());
    await waitFor(async () => {
      const s = await snap();
      return s.phase === 'playing' && s.activeSequence === null ? s : null;
    }, 30000, 'playing');
    await waitCameraStable();

    // -------------------------------------------------------------------------
    // A. Pawn exd5: humanoid slash attacker vs humanoid defender (counter exchange)
    // -------------------------------------------------------------------------
    if (run('A')) {
    await fastLine(['e4', 'd5']);
    const A = await observe('A pawn exd5', 'exd5', [
      { who: 'attacker', role: 'attack', min: 2.12, name: 'clip-01-slash-impact.png' },
      { who: 'attacker', role: 'victory', min: 0.38, name: 'clip-02-victory.png' },
      { who: 'defender', role: 'fall', min: 1.9, name: 'clip-03-fallen.png' },
    ]);
    check('A: kind is capture', A.kind === 'capture', A.kind);
    checkRoles('A', A.samples, 'attacker', ['run', 'attack', 'guard', 'attack', 'victory', 'idle']);
    checkRoles('A', A.samples, 'defender', ['guard', 'hit', 'attack', 'hit', 'guard', 'hit', 'fall']);
    checkWindows('A', A.samples, 'attacker', { attack: [1.39, 2.55], guard: [0, 0.75], victory: [0.35, 1.15], run: [0, 0.75], idle: [0, 15.375] });
    checkWindows('A', A.samples, 'defender', { hit: [0, 0.4], guard: [0, 0.75], attack: [1.39, 2.2], fall: [1.05, 2.05] });
    {
      const p = A.phases;
      const c1 = near(A.samples, p.contact1);
      check('A: attacker slash playhead is on the downswing/impact (≈2.20) at contact1', c1.attacker && c1.attacker.role === 'attack' && c1.attacker.time >= 2.0 && c1.attacker.time <= 2.35, { t: c1.t, c1: p.contact1, a: c1.attacker });
      const firstHit = A.samples.find((s) => s.defender && s.defender.role === 'hit');
      check('A: defender enters the hit clip right at contact1', firstHit && firstHit.t >= p.contact1 - 1e-6 && firstHit.t <= p.contact1 + 0.07 && firstHit.defender.time <= 0.2, { t: firstHit && firstHit.t, c1: p.contact1, d: firstHit && firstHit.defender });
      const dAtk = A.samples.filter((s) => s.defender && s.defender.role === 'attack');
      check('A: defender counter swing starts at the counter beat', dAtk.length > 0 && dAtk[0].t >= p.counterStart - 1e-6 && dAtk[0].t <= p.counterStart + 0.07, { t: dAtk[0] && dAtk[0].t, cs: p.counterStart });
      check('A: defender counter slash reaches the impact pose (2.20) by contact2', dAtk.length > 0 && maxClip(A.samples, 'defender', 'attack') >= 1.95 && maxClip(A.samples, 'defender', 'attack') <= 2.2001, maxClip(A.samples, 'defender', 'attack'));
      const c2 = near(A.samples, p.contact2);
      check('A: attacker is in the guard clip at contact2', c2.attacker && c2.attacker.role === 'guard' && c2.attacker.time >= 0.25 && c2.attacker.time <= 0.65, { t: c2.t, c2: p.contact2, a: c2.attacker });
      const c3 = near(A.samples, p.contact3);
      check('A: attacker finisher slash playhead is on the impact (≈2.20) at contact3', c3.attacker && c3.attacker.role === 'attack' && c3.attacker.time >= 1.95 && c3.attacker.time <= 2.21, { t: c3.t, c3: p.contact3, a: c3.attacker });
      const vmax = maxClip(A.samples, 'attacker', 'victory');
      check('A: victory clip reaches the arms-overhead pose (1.15) before settling', vmax >= 1.0 && vmax <= 1.1501, vmax);
      const last = A.samples[A.samples.length - 1];
      check('A: attacker settles into the idle clip before the ghost retires', last.attacker && last.attacker.role === 'idle', last.attacker);
      const de = near(A.samples, p.deathEnd);
      check('A: defender is on the ground (fall playhead ≈ 2.05) at deathEnd', de.defender && de.defender.role === 'fall' && de.defender.time >= 1.9 && de.defender.time <= 2.05, { t: de.t, de: p.deathEnd, d: de.defender });
      check('A: fallen defender holds the ground pose at 2.05', minClip(A.samples, 'defender', 'fall') >= 1.04 && Math.abs(maxClip(A.samples, 'defender', 'fall') - 2.05) < 1e-9, { min: minClip(A.samples, 'defender', 'fall'), max: maxClip(A.samples, 'defender', 'fall') });
      const lastDef = [...A.samples].reverse().find((s) => s.defender && s.defender.role === 'fall');
      check('A: fallen defender is still held at the end of the sequence', lastDef && Math.abs(lastDef.defender.time - 2.05) < 1e-9 && lastDef.t >= A.samples[A.samples.length - 1].t - 0.08, lastDef && lastDef.defender);
    }

    }

    // -------------------------------------------------------------------------
    // B. Bishop Bxf7+: the battle cleric casts with cast_a_spell (two bolts)
    // -------------------------------------------------------------------------
    if (run('B')) {
    await restart();
    await fastLine(['e4', 'e5', 'Bc4', 'Nc6']);
    const B = await observe('B bishop Bxf7+', 'Bxf7+', [
      { who: 'attacker', role: 'attack', min: 2.64, name: 'clip-04-cast-release.png' },
    ]);
    check('B: kind is capture', B.kind === 'capture', B.kind);
    checkRoles('B', B.samples, 'attacker', ['run', 'attack', 'guard', 'attack', 'victory', 'idle']);
    checkRoles('B', B.samples, 'defender', ['guard', 'hit', 'attack', 'hit', 'guard', 'hit', 'fall']);
    checkWindows('B', B.samples, 'attacker', { attack: [0.99, 3.0], guard: [0, 0.75], victory: [0.35, 1.15] });
    {
      const p = B.phases;
      const c1 = near(B.samples, p.contact1);
      check('B: cast playhead is on the release thrust (≈2.65) at contact1', c1.attacker && c1.attacker.role === 'attack' && c1.attacker.time >= 2.4 && c1.attacker.time <= 2.78, { t: c1.t, c1: p.contact1, a: c1.attacker });
      const c3 = near(B.samples, p.contact3);
      check('B: cast playhead is on the release thrust (≈2.65) at contact3', c3.attacker && c3.attacker.role === 'attack' && c3.attacker.time >= 2.4 && c3.attacker.time <= 2.78, { t: c3.t, c3: p.contact3, a: c3.attacker });
      const c2 = near(B.samples, p.contact2);
      check('B: cleric is in the guard clip when the counter comes', c2.attacker && c2.attacker.role === 'guard', { t: c2.t, a: c2.attacker });
      check('B: pawn defender counters with the slash clip reaching the impact pose (2.20) by contact2', maxClip(B.samples, 'defender', 'attack') >= 1.95 && maxClip(B.samples, 'defender', 'attack') <= 2.2001, maxClip(B.samples, 'defender', 'attack'));
    }

    }

    // -------------------------------------------------------------------------
    // C. Pawn exf6: mounted defender walks through the fight, freezes when cut down
    // -------------------------------------------------------------------------
    if (run('C')) {
    await restart();
    await fastLine(['e4', 'Nf6', 'e5', 'd5']);
    const C = await observe('C pawn exf6 (knight defender)', 'exf6', []);
    check('C: kind is capture', C.kind === 'capture', C.kind);
    checkRoles('C', C.samples, 'attacker', ['run', 'attack', 'guard', 'attack', 'victory', 'idle']);
    checkRoles('C', C.samples, 'defender', ['walk', 'fall']);
    {
      const p = C.phases;
      const walks = C.samples.filter((s) => s.defender && s.defender.role === 'walk');
      const lastWalk = walks[walks.length - 1];
      check('C: mounted defender keeps walking until the finisher lands at contact3', lastWalk && lastWalk.t <= p.contact3 + 1e-6 && lastWalk.t >= p.contact3 - 0.07, { t: lastWalk && lastWalk.t, c3: p.contact3 });
      const fallSamples = C.samples.filter((s) => s.defender && s.defender.role === 'fall');
      check('C: cut-down knight freezes on its last stride (2.05) and stays there', fallSamples.length > 0 && fallSamples.every((s) => Math.abs(s.defender.time - 2.05) < 1e-9), fallSamples.slice(0, 3).map((s) => s.defender));
      check('C: the fall role starts right after contact3', fallSamples[0] && fallSamples[0].t >= p.contact3 - 1e-6 && fallSamples[0].t <= p.contact3 + 0.07, { t: fallSamples[0] && fallSamples[0].t, c3: p.contact3 });
    }

    }

    // -------------------------------------------------------------------------
    // D. Fool's mate 1. f3 e5 2. g4 Qh4#: quiet-move mate, royal beat
    // -------------------------------------------------------------------------
    if (run('D')) {
    await restart();
    await fastLine(['f3', 'e5', 'g4']);
    const D = await observe("D fool's mate Qh4#", 'Qh4#', [
      { who: 'king', role: 'hit', min: 0.3, name: 'clip-05-royal-stagger.png' },
      { who: 'king', role: 'fall', min: 1.98, name: 'clip-06-royal-down.png' },
    ]);
    check('D: kind is checkmate', D.kind === 'checkmate', D.kind);
    checkRoles('D', D.samples, 'attacker', ['run', 'idle', 'victory', 'idle']);
    checkRoles('D', D.samples, 'king', ['guard', 'hit', 'fall']);
    check('D: no defender ghost on a quiet move', D.samples.every((s) => !s.defender), D.samples.find((s) => s.defender));
    checkWindows('D', D.samples, 'king', { hit: [0, 0.4], fall: [1.05, 2.05] });
    {
      const p = D.phases;
      const midHit = near(D.samples, (p.royalStart + p.royalFallAt) / 2);
      check('D: checkmated king is on the hit clip mid-stagger', midHit.king && midHit.king.role === 'hit' && midHit.king.time >= 0.1 && midHit.king.time <= 0.35, { t: midHit.t, k: midHit.king });
      const fmin = minClip(D.samples, 'king', 'fall');
      const fmax = maxClip(D.samples, 'king', 'fall');
      check('D: king topples with the fall clip (1.05 → 2.05) and stays down', fmin >= 1.04 && fmin <= 1.2 && fmax >= 2.0 && fmax <= 2.0501, { fmin, fmax });
      const atEnd = D.samples[D.samples.length - 1];
      check('D: king is still on the ground pose when the sequence ends', atEnd.king && atEnd.king.role === 'fall' && Math.abs(atEnd.king.time - 2.05) < 1e-9, atEnd.king);
      const vmax = maxClip(D.samples, 'attacker', 'victory');
      check('D: delivering queen raises both arms in the victory clip', vmax >= 1.0, vmax);
      const lastA = atEnd.attacker;
      check('D: delivering queen is back on idle when the sequence ends', lastA && lastA.role === 'idle', lastA);
    }
    }
  } catch (err) {
    check('anim-check completed without throwing', false, String(err && err.stack ? err.stack : err));
  }

  await browser.close();

  const passed = results.filter((r) => r.ok).length;
  console.log('\n===== SUMMARY =====');
  console.log(`${passed}/${results.length} checks passed`);
  console.log(`screenshots: ${shotsTaken.join(', ') || 'none'}`);
  console.log(`console issues: ${logs.length}`);
  for (const l of logs.slice(0, 20)) console.log('  ' + l);
  fs.writeFileSync(path.resolve(__dirname, '..', 'docs', 'anim-check-report.json'), JSON.stringify({ date: new Date().toISOString(), passed, total: results.length, results, logs, shotsTaken }, null, 2));
  process.exit(passed === results.length && logs.length === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
