// Driving with the app off screen (Bluefy): keep-awake, auto-reconnect, and miles filled in from the truck's counter.
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const PY = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const { JSDOM } = require('jsdom'); const fs = require('fs'); const { spawn } = require('child_process');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

// A fake V011 that talks to the car simulator and can drop / come back like a real Bluetooth link.
function fakeAdapter() {
  const sim = spawn(PY, ['-I', path.join(ROOT, 'web', 'sim_car.py'), 'tacoma2007', '--elm', '1.4b']);
  sim.stdin.on('error', () => {});
  let notify = null, buf = '';
  sim.stdout.on('data', (d) => { const s = d.toString('latin1'); const dv = new DataView(new Uint8Array([...s].map((c) => c.charCodeAt(0))).buffer); setTimeout(() => notify && notify({ target: { value: dv } }), 2); });
  const listeners = [];
  const dev = {
    name: 'V011', connects: 0, up: true,
    addEventListener: (e, f) => { if (e === 'gattserverdisconnected') listeners.push(f); },
    drop() { dev.gatt.connected = false; listeners.forEach((f) => f()); },
    gatt: {
      connected: false, disconnect() { dev.gatt.connected = false; },
      connect: async () => {
        if (!dev.up) throw new Error('out of range');
        dev.connects++; dev.gatt.connected = true;
        const rx = { uuid: 'fff1', properties: { notify: true }, startNotifications: async () => {}, stopNotifications: async () => {}, addEventListener: (e, f) => { notify = f; }, removeEventListener() {} };
        const tx = { uuid: 'fff2', properties: { write: true }, writeValueWithResponse: async (b) => { buf += Buffer.from(b).toString('latin1'); let i; while ((i = buf.indexOf('\r')) >= 0) { sim.stdin.write(buf.slice(0, i) + '\n'); buf = buf.slice(i + 1); } } };
        return { getPrimaryServices: async () => [{ uuid: '0000fff0-0000-1000-8000-00805f9b34fb', getCharacteristics: async () => [rx, tx] }] };
      },
    },
  };
  return { sim, dev };
}
function page(dev, wake) {
  let hidden = false;
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://example.github.io/scanner/',
    beforeParse(w) {
      w.TextEncoder = require('util').TextEncoder; w.URL.createObjectURL = () => 'blob:x'; w.performance.now = () => Date.now();
      Object.defineProperty(w.navigator, 'bluetooth', { value: { requestDevice: async () => dev } });
      if (wake) Object.defineProperty(w.navigator, 'wakeLock', { value: wake });
      w.HTMLMediaElement.prototype.play = function () { this.__playing = true; return Promise.resolve(); };
      w.HTMLMediaElement.prototype.pause = function () { this.__playing = false; };
      Object.defineProperty(w.document, 'hidden', { configurable: true, get: () => hidden });
    } });
  dom.setHidden = (h) => { hidden = h; dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange')); };
  return dom;
}
const card = (d) => d.querySelector('#carcard').textContent;
const alertOn = (d) => d.querySelector('#alertscrim').classList.contains('on');
async function waitFor(fn, ms) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(100); } return false; }

(async () => {
  // 1) keep-awake with the Screen Wake Lock API, miles filled in from PID 0x31, auto-reconnect
  {
    let locks = 0, released = 0;
    const wake = { request: async () => { locks++; return { release() { released++; }, addEventListener() {} }; } };
    const { sim, dev } = fakeAdapter();
    const dom = page(dev, wake), w = dom.window, d = w.document, sc = w.__scanner; await sleep(300);
    d.querySelector('[data-act="connect"]').click();
    ok(await waitFor(() => /Engine speed/.test(card(d)), 30000), 'connected');
    ok(locks === 1 && sc.KA.lock, 'screen kept on (wake lock) while connected');
    ok(await waitFor(() => sc.F.trip && sc.F.trip.d31, 8000), 'distance counter read after connecting');
    ok(sc.F.trip.d31 && sc.F.trip.d31.km === 0x2F1A, 'counter value ' + (sc.F.trip.d31 && sc.F.trip.d31.km));

    // give the trip an average (20 mpg), then pretend 10 km were driven with the app closed
    const t = sc.F.trip;
    t.miles += 20; t.gal += 1; t.d31.miles = t.miles;
    const B = sc.getB(); B.distKm = async () => 0x2F1A + 10;
    const start = t.start, m0 = t.miles, g0 = t.gal;
    await sc.odoCheck();
    console.log('  added', (t.miles - m0).toFixed(2), 'mi,', (t.gal - g0).toFixed(3), 'gal; est', t.est && t.est.toFixed(2));
    ok(Math.abs(t.miles - m0 - 10 / 1.609) < 0.05, 'missed miles added');
    ok(Math.abs(t.gal - g0 - (10 / 1.609) / 20) < 0.01, 'fuel estimated at the trip average');
    ok(t.d31.km === 0x2F1A + 10, 'counter re-anchored');
    await sc.odoCheck();
    ok(Math.abs(t.miles - m0 - 10 / 1.609) < 0.05, 'not added twice');
    B.distKm = async () => 0x2F1A + 11;   // 1 km = 0.6 mi: too small to trust
    await sc.odoCheck(); ok(Math.abs(t.miles - m0 - 10 / 1.609) < 0.05, 'small difference ignored');
    sc.push('mpg'); await sleep(300);
    ok(/you drove while the app was closed/.test(d.querySelector('#mpgbody').textContent), 'trip screen explains the added miles');
    sc.pop(); await sleep(300);

    // Bluetooth drops while the page is hidden: wait, then reconnect without the device list when it's back
    dom.setHidden(true); await sleep(200);
    ok(released >= 1 && !sc.KA.lock, 'wake lock released while hidden: released=' + released + ' lock=' + !!sc.KA.lock + ' hidden=' + d.hidden + ' mode=' + sc.S.mode);
    const c0 = dev.connects;
    dev.drop(); await sleep(300);
    ok(sc.S.mode === 'connecting' && /Reconnecting/.test(sc.S.status), 'reconnecting, not "disconnected": ' + sc.S.status);
    await sleep(5000);
    ok(dev.connects === c0, 'waits while the page is hidden');
    dom.setHidden(false);
    ok(await waitFor(() => sc.S.mode === 'live' && /Engine speed/.test(card(d)), 30000), 'reconnected by itself');
    ok(dev.connects === c0 + 1, 'used the same adapter (no picker)');
    ok(!alertOn(d), 'no error popup');
    ok(sc.F.trip.start === start && sc.F.trip.miles >= m0, 'same trip kept going');
    ok(await waitFor(() => locks >= 2 && sc.KA.lock, 3000), 'screen kept on again');

    // adapter out of reach for a bit: keeps trying, then gets it
    dev.up = false; dev.drop();
    await sleep(6000); ok(sc.S.mode === 'connecting', 'keeps trying while the truck is off');
    dev.up = true;
    ok(await waitFor(() => sc.S.mode === 'live', 30000), 'reconnects when the adapter is back');

    // Cancel during reconnect and the normal Disconnect both turn everything off
    dev.up = false; dev.drop(); await sleep(300);
    d.querySelector('[data-act="cancelConnect"]').click(); await sleep(300);
    ok(sc.S.mode === 'off' && !sc.KA.lock, 'cancel stops reconnecting and lets the screen sleep');
    sim.kill();
  }
  // 2) no wake lock API (older iOS web view): silent looping video instead; setting turns it off
  {
    const { sim, dev } = fakeAdapter();
    const dom = page(dev, null), w = dom.window, d = w.document, sc = w.__scanner; await sleep(300);
    d.querySelector('[data-act="connect"]').click();
    ok(await waitFor(() => /Engine speed/.test(card(d)), 30000), 'connected (2)');
    await sleep(200);
    const v = d.querySelector('video');
    ok(v && v.__playing && v.muted && v.hasAttribute('playsinline'), 'fallback video playing');
    sc.ACT.kaToggle(); await sleep(100);
    ok(!sc.KA.on && !v.__playing, 'setting off stops it');
    ok(/Keep screen on while connected/.test(d.body.textContent), 'setting shown');
    sc.ACT.kaToggle(); await sleep(100); ok(v.__playing, 'setting back on');
    // no average MPG yet: missed miles are shown but kept out of the MPG
    const t = sc.F.trip; t.miles = 0; t.gal = 0; sc.F.fills.length = 0; sc.F.trips.length = 0;
    t.d31 = { km: 500, miles: 0, vin: sc.getB().vin || '' }; sc.getB().distKm = async () => 510;
    await sc.odoCheck();
    ok(t.miles === 0 && t.away > 6, 'without an average, miles are noted but not counted in MPG');
    sc.ACT.disconnect(); await sleep(100);
    ok(!v.__playing, 'video stops on disconnect');
    sim.kill();
  }
  console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})();
