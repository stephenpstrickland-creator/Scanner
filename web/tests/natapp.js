// iPhone app + native trip engine: lease before writing, reconnect after a drop, resume after a page reload.
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const PY = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const { JSDOM } = require('jsdom'); const fs = require('fs'); const { spawn } = require('child_process');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
async function waitFor(fn, ms) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(100); } return false; }

// A stand-in for TripEngine + BLEBridge: lends the line to the page, passes text to the car simulator.
function fakeApp(opts) {
  const sim = spawn(PY, ['-I', path.join(ROOT, 'web', 'sim_car.py'), 'tacoma2007', '--elm', '1.4b']);
  sim.stdin.on('error', () => {});
  const st = { log: [], ops: [], linked: !!opts.linked, grantDelay: opts.grantDelay || 1, grantedAt: 0, firstWriteAt: 0, w: null };
  sim.stdout.on('data', (d) => { const s = d.toString('latin1'); setTimeout(() => st.w && st.w.__nativeBle && st.w.__nativeBle.onData(s), 2); });
  const post = (m) => {
    const w = st.w; st.ops.push(m);
    if (m.op === 'connect') { setTimeout(() => { st.linked = true; w.__nativeBle.onConnected('V011'); }, opts.linked ? 5 : 30); }
    else if (m.op === 'lease' && m.on) setTimeout(() => { if (!st.grantedAt) st.grantedAt = Date.now(); if (w.__nativeBle.onLease) w.__nativeBle.onLease({ granted: true }); }, st.grantDelay);
    else if (m.op === 'haptic') { (st.haptics = st.haptics || []).push(m.style); }
    else if (m.op === 'write') { if (!st.firstWriteAt) st.firstWriteAt = Date.now(); const c = m.data.replace(/\r$/, ''); st.log.push(c); sim.stdin.write(c + '\n'); }
    else if (m.op === 'trip' && m.action === 'state') {
      setTimeout(() => w.__nativeBle.onTrip({ trip: { id: 'a', start: Date.now() - 1e6, last: Date.now(), miles: 4, gal: 0.2, secs: 600, idle: 0, ppg: 3, gapMiles: 0, gapSecs: 0, gaps: 0 },
        inst: null, gph: null, owner: 'app', link: st.linked ? 'up' : 'down', logging: true, recent: [] }), 5);
    }
  };
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'file:///app/index.html',
    beforeParse(w) {
      st.w = w; w.__scannerNative = true; w.webkit = { messageHandlers: { scannerApp: { postMessage: post } } };
      w.TextEncoder = require('util').TextEncoder; w.URL.createObjectURL = () => 'blob:x'; w.performance.now = () => Date.now();
    } });
  return { sim, st, dom };
}
const card = (d) => d.querySelector('#carcard').textContent;
const alertOn = (d) => d.querySelector('#alertscrim').classList.contains('on');

(async () => {
  // A + B: the page waits for the lease before writing; a Bluetooth drop shows "Reconnecting" and recovers
  {
    const { sim, st, dom } = fakeApp({ grantDelay: 800 });
    const w = dom.window, d = w.document, sc = w.__scanner; await sleep(400);
    d.querySelector('[data-act="connect"]').click();
    ok(await waitFor(() => /RPM/.test(card(d)), 30000), 'connected');
    ok(st.grantedAt && st.firstWriteAt >= st.grantedAt, 'first command only after the app lent the line');
    // the app used the line while the page was away: the page forgets its module header; restart -> set up again
    const e = sc.getB().e; e.selTx = 0x7E0; e.enhActive = true;
    w.__nativeBle.onLease({ granted: true, touched: true }); await sleep(50);
    ok(e.selTx === 0 && !e.enhActive, 'page forgets its module header after the app had the line');
    const n1 = st.log.length;
    w.__nativeBle.onLease({ granted: true, reinit: true });
    ok(await waitFor(() => st.log.slice(n1).includes('ATZ'), 10000), 'adapter restarted: page sets it up again');
    await waitFor(() => !sc.S.busy, 10000); await sleep(500);
    ok(sc.S.mode === 'live' && /RPM/.test(card(d)), 'still live after the set-up');
    w.__nativeBle.onLinkState('reconnecting'); await sleep(200);
    ok(sc.S.mode === 'connecting' && /Reconnecting to V011/.test(card(d)), 'reconnecting shown: ' + sc.S.status);
    ok(!alertOn(d) && d.querySelector('[data-act="cancelConnect"]'), 'no error popup; Cancel available');
    const n0 = st.log.length;
    w.__nativeBle.onLinkState('up');
    ok(await waitFor(() => sc.S.mode === 'live' && /RPM/.test(card(d)), 30000), 'live again after the link came back');
    ok(st.log.slice(n0).includes('ATZ'), 'page set the adapter up again');
    // haptics go to the app: a tick for a tab change, nothing for tapping the open tab
    st.haptics = []; sc.selectTab('diag'); sc.selectTab('diag'); sc.selectTab('home');
    ok(st.haptics.join() === 'selection,selection', 'tab changes ask the app for a selection tick: ' + st.haptics.join());
    // a lost "reconnecting" event is caught from the next trip update
    w.__nativeBle.onTrip({ trip: { id: 'a', start: 1, last: 2, miles: 0, gal: 0, secs: 0, idle: 0, ppg: 3, gapMiles: 0, gapSecs: 0, gaps: 0 }, link: 'reconnecting', logging: true, recent: [] });
    await sleep(100); ok(sc.S.mode === 'connecting', 'trip update with link=reconnecting also switches');
    d.querySelector('[data-act="cancelConnect"]').click(); await sleep(200);
    ok(sc.S.mode === 'off' && st.ops.some((m) => m.op === 'disconnect'), 'Cancel stops it in the app too');
    sim.kill();
  }
  // C: the page reloads while the app is still linked: it picks the session back up without the device list
  {
    const { sim, st, dom } = fakeApp({ linked: true });
    const w = dom.window, d = w.document, sc = w.__scanner;
    ok(await waitFor(() => sc.S.mode === 'live' && /RPM/.test(card(d)), 30000), 'resumed the live session after reload');
    ok(st.ops.filter((m) => m.op === 'connect').length === 1, 'reused the existing link');
    await sleep(200); ok(sc.F.trip && sc.F.trip.native && sc.F.trip.miles >= 4, 'trip from the app engine: ' + JSON.stringify(sc.F.trip));
    sim.kill();
  }
  // D: demo mode inside the app keeps its own trip
  {
    const { sim, dom } = fakeApp({});
    const w = dom.window, d = w.document, sc = w.__scanner; await sleep(500);
    d.querySelector('[data-act="demo"]').click(); await waitFor(() => sc.S.mode === 'demo', 10000); await sleep(1500);
    const m = sc.F.trip.miles;
    w.__nativeBle.onTrip({ trip: { id: 'z', start: 1, last: 2, miles: 999, gal: 1, secs: 1, idle: 0, ppg: 3, gapMiles: 0, gapSecs: 0, gaps: 0 }, link: 'down', logging: true, recent: [] });
    ok(sc.F.trip.miles !== 999 && sc.F.trip.miles >= m, 'demo trip untouched by the engine: ' + m + ' -> ' + sc.F.trip.miles + ' mode ' + sc.S.mode);
    sim.kill();
  }
  console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})();
