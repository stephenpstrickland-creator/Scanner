// End-to-end: index.html in jsdom with a fake Web Bluetooth device backed by sim_car.py
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const PY = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const { JSDOM } = require('jsdom'); const fs = require('fs'); const { spawn } = require('child_process');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const car = process.argv[2] || 'tacoma2007', ver = process.argv[3] || '1.4b', NATIVE = process.argv[4] === 'native';
const sim = spawn(PY, ['-I', path.join(ROOT, 'web', 'sim_car.py'), car, '--elm', ver]);
let gauges = [], nat = { readings: [], config: [], trip: [], lease: [], disconnect: 0 }, notify = null, txbuf = '', log = [], shared = null, theme = null;
sim.stdout.on('data', (d) => { const s = d.toString('latin1'); for (let i = 0; i < s.length; i += 20) { const part = s.slice(i, i + 20); const dv = new DataView(new Uint8Array([...part].map((c) => c.charCodeAt(0))).buffer); setTimeout(() => { if (NATIVE) { dom.window.__nativeBle && dom.window.__nativeBle.onData(part); } else if (notify) notify({ target: { value: dv } }); }, 2); } });
const rx = { properties: { notify: true }, startNotifications: async () => {}, addEventListener: (ev, fn) => { notify = fn; } };
const tx = { properties: { write: true }, writeValueWithResponse: async (b) => { txbuf += Buffer.from(b).toString('latin1'); let i; while ((i = txbuf.indexOf('\r')) >= 0) { const c = txbuf.slice(0, i); txbuf = txbuf.slice(i + 1); log.push(c); sim.stdin.write(c + '\n'); } } };
const device = { name: 'V011', addEventListener() {}, gatt: { connected: true, connect: async () => ({ getPrimaryServices: async () => [{ getCharacteristics: async () => [rx, tx] }] }), disconnect() {} } };
const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://example.github.io/scanner/',
  beforeParse(w) { if (NATIVE) { w.__scannerNative = true; w.webkit = { messageHandlers: { scannerApp: { postMessage: (m) => { if (m.op === 'connect') { setTimeout(() => w.__nativeBle.onStatus('Looking for adapters...'), 5); setTimeout(() => w.__nativeBle.onConnected('V011'), 30); } else if (m.op === 'write') { const c = m.data.replace(/\r$/, ''); log.push(c); sim.stdin.write(c + '\n'); } else if (m.op === 'share') { shared = m; } else if (m.op === 'theme') { theme = m.value; } else if (m.op === 'gauges') { gauges.push(m); } else if (m.op === 'lease') { nat.lease.push(m.on); if (m.on) setTimeout(() => w.__nativeBle.onLease({ granted: true }), 1); } else if (m.op === 'readings') { nat.readings.push(m); } else if (m.op === 'config') { nat.config.push(m.cfg); } else if (m.op === 'trip') { nat.trip.push(m); } else if (m.op === 'disconnect') { nat.disconnect++; } } } } }; } w.TextEncoder = require('util').TextEncoder; w.URL.createObjectURL = () => 'blob:x'; if (!NATIVE) Object.defineProperty(w.navigator, 'bluetooth', { value: { requestDevice: async () => device } }); w.performance.now = () => Date.now(); } });
const w = dom.window, d = w.document, errs = [];
w.addEventListener('error', (e) => errs.push(e.message));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (sel) => { const e = d.querySelector(sel); if (!e) throw new Error('missing ' + sel); e.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };
const txt = (sel) => (d.querySelector(sel) || {}).textContent;
const until = async (fn, ms = 15000, what = '') => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(50); } throw new Error('timeout waiting for ' + what); };
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL', m); } };
(async () => {
  click('[data-act="connect"]');
  try { await until(() => w.__scanner.S.mode === 'live', 20000, 'connect'); } catch (e) { console.log('mode', w.__scanner.S.mode, 'status', w.__scanner.S.status, 'log', log.slice(0,20), 'alert', txt('#al-m')); throw e; }
  await until(() => w.__scanner.S.codes && !w.__scanner.S.codesLoading, 20000, 'codes');
  ok(/Tacoma|Toyota/.test(txt('#carcard h1')) && w.__scanner.getVEH().year == 2007, 'vehicle name: ' + txt('#carcard h1'));
  ok(!w.__scanner.G.shown && w.__scanner.S.car === w.__scanner.getB().vin, 'connecting opened the car from the Garage');
  ok(txt('#h-codes') === '3' && /P0441/.test(txt('#carcard')), 'home codes ' + txt('#h-codes'));
  await until(() => txt('#h-rpm') !== '—', 8000, 'home rpm');
  ok(txt('#h-rpm') === '700', 'rpm ' + txt('#h-rpm'));
  // test results load in the background after codes and show on the Readiness tile
  await until(() => w.__scanner.S.tests && !w.__scanner.S.testsLoading, 20000, 'background tests');
  ok(txt('#h-ready') === '7 of 8' && /Monitor tests2 failed/.test(txt('#diagbody')), 'readiness on home + failed tests on Diagnose ' + txt('#h-ready'));
  // codes screen + sheet
  click('[data-go="codes"]'); await sleep(200);
  ok(d.querySelectorAll('#codesbody [data-act="openCode"]').length === 3, 'codes rows');
  click('[data-code="P0441"]'); await sleep(100);
  ok(/1,840/.test(txt('#sh-b')) && /Purge valve/.test(txt('#sh-b')), 'freeze frame sheet');
  ok(/Related test results/.test(txt('#sh-b')) && /Purge flow/.test(txt('#sh-b')) && /Fail/.test(txt('#sh-b')) && !/Leak test/.test(txt('#sh-b')), 'P0441 related test');
  click('#sh-b [data-act="openTests"]'); await sleep(400);
  ok(!d.querySelector('#sheet').classList.contains('on') && w.__scanner.S.stack.join() === 'home,codes,tests', 'related test opens tests ' + w.__scanner.S.stack);
  ok(txt('#tr-title') === 'EVAP system' && d.querySelectorAll('#testsbody .cap').length === 1 && /Show all/.test(txt('#testsbody')), 'filtered to EVAP');
  click('#testsbody [data-act="openTests"]'); await sleep(100);
  ok(txt('#tr-title') === 'Test Results' && d.querySelectorAll('#testsbody .cap').length > 4, 'show all');
  click('#v-tests [data-pop]'); await sleep(200);
  click('[data-code="P0455"]'); await sleep(100);
  ok(/Leak test \(0\.090"\)/.test(txt('#sh-b')) && !/Purge flow/.test(txt('#sh-b')), 'P0455 related test');
  click('#sheet [data-act="closeSheet"]'); click('#v-codes [data-pop]'); await sleep(100);
  // live gauges / list / graph
  click('[data-go="live"]'); await until(() => txt('#gv-rpm') === '700', 8000, 'gauge');
  click('[data-seg="live"] [data-val="list"]'); await until(() => txt('#lv-volt') === '14.1', 8000, 'list volt');
  click('[data-seg="live"] [data-val="graph"]'); await sleep(800); ok(d.querySelector('#gsvg path') !== null, 'graph drawn');
  // graphs: add a third reading, legend + min/avg/max, time window, drag cursor
  click('#gchips [data-k="cool"]'); await sleep(1500);
  ok(w.__scanner.S.graphKeys.join() === 'rpm,speed,cool' && d.querySelectorAll('#gsvg path').length >= 3, 'three readings ' + w.__scanner.S.graphKeys);
  ok(d.querySelectorAll('#glegend .lg').length === 3 && /700 rpm/.test(txt('#glegend')) && d.querySelectorAll('#gstats .gst').length === 4, 'legend + stats ' + txt('#glegend'));
  click('[data-seg="gwin"] [data-val="300"]'); ok(w.__scanner.S.gWin === 300 && /-5:00/.test(d.querySelector('#gsvg').innerHTML), 'five-minute window');
  d.querySelector('#gchart').dispatchEvent(new w.MouseEvent('pointerdown', { bubbles: true, clientX: 500 }));
  ok(d.querySelector('#glegend .lg.at') && d.querySelector('#gsvg circle'), 'drag cursor shows values');
  d.querySelector('#gchart').dispatchEvent(new w.MouseEvent('pointerup', { bubbles: true }));
  // record -> saved in the app -> replay -> share
  click('#recbtn'); await sleep(900); click('#recbtn'); await sleep(100);
  ok(txt('#sh-t') === 'Recording Saved' && w.__scanner.getRECS().length === 1, 'recording saved');
  click('#sh-b [data-act="openRec"]'); await sleep(300);
  ok(w.__scanner.S.stack.join() === 'home,live,replay' && d.querySelector('#rp-svg path') && d.querySelectorAll('#rp-chips .pill').length >= 4, 'replay ' + w.__scanner.S.stack);
  click('#v-replay [data-act="shareRec"]'); await sleep(200);
  if (NATIVE) ok(shared && /^time_s,/.test(shared.data) && /rpm_rpm/.test(shared.data), 'native share');
  click('#v-replay [data-pop]'); await sleep(200);
  ok(d.querySelectorAll('#grecs [data-act="openRec"]').length === 1, 'recording listed under the graph');
  click('#v-live [data-pop]'); await sleep(100);
  // custom alerts: suggestions, then one that fires (engine speed above 500 rpm; the sim idles at 700)
  click('#v-live [data-go="alerts"]'); await sleep(200);
  ok(/No alerts yet/.test(txt('#alertsbody')) && /Coolant temp above 220°F/.test(txt('#alertsbody')) && /Transmission temp above 230°F/.test(txt('#alertsbody')), 'alert suggestions');
  click('#alertsbody [data-act="addPreset"]'); await sleep(100);
  ok(w.__scanner.AL.rules.length === 1 && w.__scanner.AL.rules[0].k === 'cool' && Math.abs(w.__scanner.AL.rules[0].v - 104.44) < 0.1, 'preset added (stored in °C)');
  click('#alertsbody [data-act="editAlert"]:not([data-id])'); await sleep(100);
  d.querySelector('#al-k').value = 'rpm'; d.querySelector('#al-k').dispatchEvent(new w.Event('change'));
  ok(txt('#al-u') === 'rpm', 'unit follows reading');
  d.querySelector('#al-v').value = '500'; click('#sh-b [data-act="saveAlert"]'); await sleep(100);
  ok(w.__scanner.AL.rules.length === 2 && /Engine speed above 500 rpm/.test(txt('#alertsbody')), 'custom alert saved');
  await until(() => d.querySelector('#alertbar').classList.contains('on'), 12000, 'alert fires');
  ok(/Engine speed above 500 rpm · now 700 rpm/.test(txt('#ab-t')) && /Engine speed above 500 rpm/.test(txt('#alertsbody')) && w.__scanner.AL.log.length === 1, 'alert bar + log ' + txt('#ab-t'));
  w.__scanner.AL.snaps.forEach((s) => { s.until = Date.now(); });   // don't wait the 30 s
  await until(() => w.__scanner.AL.log[0].recId, 8000, 'alert recording');
  const ar = w.__scanner.getRECS().find((r) => r.id === w.__scanner.AL.log[0].recId);
  ok(ar && /^Alert: Engine speed/.test(ar.name) && ar.alertKey === 'rpm' && ar.keys.includes('rpm') && ar.secs >= 60, 'alert recording has the 2 minutes before ' + (ar && ar.secs));
  if (NATIVE) { await sleep(1200); const lu = nat.readings[nat.readings.length - 1]; ok(lu && lu.alert === 'Engine speed above 500 rpm', 'custom alert sent to the app for CarPlay: ' + (lu && lu.alert)); }
  click('#alertbar .abx'); await sleep(50); ok(!d.querySelector('#alertbar').classList.contains('on'), 'snooze hides the bar');
  // Toyota transmission temp is read through Extra Data when an alert uses it
  w.__scanner.AL.rules.push({ id: 'atf1', k: 'atf', op: 'above', v: 150, on: true, run: true, rec: false }); w.__scanner.AL.atfAt = 0;
  await until(() => w.__scanner.D.atf !== undefined, 15000, 'atf read for alert');
  ok(Math.abs(w.__scanner.D.atf * 9 / 5 + 32 - 160) < 1, 'atf value (first ATF sensor, 160°F in the sim) ' + w.__scanner.D.atf);
  click('#v-alerts [data-pop]'); await sleep(200);
  w.__scanner.AL.rules.splice(0); await sleep(600);
  await until(() => txt('#h-rpm') === '700', 8000, 'polling fine after atf');
  // readiness
  click('[data-go="ready"]'); await until(() => /not ready/.test(txt('#readybody')), 10000, 'ready');
  ok(/EVAP system/.test(txt('#readybody')) && /7\/8/.test(txt('#readybody')), 'readiness ' + txt('.ringcard b'));
  // tap a monitor: EVAP -> its tests, Misfire -> misfire screen, Components -> not tappable
  ok(/2 failed/.test(txt('#readybody [data-mon="EVAP system"]')) && !d.querySelector('#readybody [data-mon="Components"]'), 'monitor rows');
  click('#readybody [data-mon="EVAP system"]'); await sleep(300);
  ok(txt('#tr-title') === 'EVAP system' && /Purge flow/.test(txt('#testsbody')) && !/O2 sensor/.test(txt('#testsbody')), 'EVAP monitor -> tests');
  click('#v-tests [data-pop]'); await sleep(200);
  click('#readybody [data-mon="Misfire"]'); await sleep(300);
  ok(w.__scanner.S.stack.join() === 'home,ready,misfire', 'misfire monitor -> misfire');
  click('#v-misfire [data-pop]'); await sleep(200);
  // all test results
  click('#readybody [data-act="openTests"]'); await until(() => /failed/.test(txt('#testsbody')), 15000, 'monitor tests');
  ok(/2 failed/.test(txt('#testsbody .ringcard')) && /Purge flow/.test(txt('#testsbody')) && /Not run/.test(txt('#testsbody')), 'tests summary');
  ok(d.querySelector('#testsbody .cap').textContent === 'EVAP system' && /gas cap/.test(txt('#testsbody .tip')), 'failed group first + tip');
  click('#v-tests [data-pop]'); await sleep(200);
  ok(/2 failed/.test(txt('#readybody [data-act="openTests"]')), 'readiness row chip');
  click('#v-ready [data-pop]'); await sleep(100);
  // misfire
  click('[data-go="misfire"]'); await until(() => d.querySelectorAll('#misbody .bar').length === 6, 10000, 'misfire');
  ok(/Cylinder 3/.test(txt('#misbody')), 'misfire tip');
  click('#v-misfire [data-pop]'); await sleep(100);
  // fuel
  click('[data-go="fuel"]'); await until(() => txt('#f-b1') !== '—', 8000, 'fuel');
  ok(txt('#f-b1') === '+5.5%', 'fuel b1 ' + txt('#f-b1')); click('#v-fuel [data-pop]'); await sleep(100);
  // all systems
  click('[data-go="systems"]'); await sleep(100);
  click('#sysbody [data-act="startScan"]');
  await until(() => w.__scanner.S.scan.state === 'done', 60000, 'scan');
  const names = [...d.querySelectorAll('#sysbody .row .grow')].map((e) => e.textContent);
  ok(names.length === 4 && names.some((n) => /ABS/.test(n)), 'scan rows ' + names);
  const absIdx = names.findIndex((n) => /ABS/.test(n));
  click('#sysbody [data-i="' + absIdx + '"]'); await sleep(300);
  ok(/C0200/.test(txt('#modbody')) && /brake light switch/.test(txt('#modbody')), 'abs module + tip');
  click('#modbody [data-act="clearModule"]'); await sleep(100);
  ok(/C1336/.test(txt('#al-m')), 'abs warning'); click('#al-ok');
  await until(() => /No codes stored/.test(txt('#modbody')), 15000, 'abs cleared');
  click('#v-module [data-pop]'); await sleep(200); click('#v-systems [data-pop]'); await sleep(200);
  // extra
  click('[data-go="extra"]'); await until(() => w.__scanner.S.extra.filter((x) => x.state === 2).length === 3 && w.__scanner.S.extra.filter((x) => x.state === 1).length === 2, 20000, 'extra');
  ok(/175/.test(txt('#xb0') + txt('#xb1')) && /160/.test(txt('#xb0') + txt('#xb1')), 'atf ' + txt('#xb0') + '/' + txt('#xb1'));
  click('#v-extra [data-pop]'); await sleep(400);
  await until(() => txt('#h-rpm') === '700', 8000, 'polling resumes after extra');
  // drive health: card on home, screen with checks, healthy simulated truck raises nothing
  ok(/Watching/.test(txt('#hc-sub')), 'health card ' + txt('#hc-sub'));
  click('[data-go="health"]'); await sleep(300);
  ok(/Engine temperature/.test(txt('#healthbody')) && /Charging system/.test(txt('#healthbody')) && /Catalytic converter/.test(txt('#healthbody')), 'health checks listed');
  ok(w.__scanner.HL.d && w.__scanner.HL.d.list().length === 0, 'no false findings: ' + (w.__scanner.HL.d && w.__scanner.HL.d.list().map((f) => f.id)));
  ok(log.some((c) => /^0115/.test(c)), 'rear O2 sensor polled for health');
  ok(log.includes('07'), 'pending codes checked in the background');
  click('[data-act="finishDrive"]'); await sleep(100); ok(/too short/.test(txt('#hudtxt')), 'short drive not saved');
  click('#v-health [data-pop]'); await sleep(200);
  // adapter check
  click('[data-act="settings"]'); await sleep(100); click('[data-act="check"]');
  await until(() => /Engine answers/.test(txt('#sh-b')), 20000, 'check');
  console.log('  check verdict:', txt('#sh-b .tip'));
  // clear engine codes
  click('#sheet [data-act="closeSheet"]'); click('[data-act="clearEngine"]'); await sleep(50); click('#al-ok');
  await until(() => w.__scanner.S.codes && w.__scanner.S.codes.stored.length === 0, 20000, 'engine clear');
  ok(txt('#h-codes') === '0', 'cleared on home');
  console.log(`  commands sent: ${log.length}; errors: ${errs.length ? errs : 'none'}`);
  ok(!errs.length, 'no js errors');
  if (NATIVE) {
    const w = dom.window, lr = nat.readings[nat.readings.length - 1], lc = nat.config[nat.config.length - 1];
    console.log('  app engine:', nat.readings.length, 'reading rounds; last keys', lr && Object.keys(lr.v).join(','), '| config keys', lc && lc.keys.join(','), '| sup', lc && lc.sup.length);
    ok(nat.readings.length >= 5 && lr.v.speed && lr.v.maf && lr.v.speed.length === 2, 'readings with ages sent to the trip engine');
    ok(lc && lc.keys.length === 4 && lc.enabled === true && lc.sup.includes(0x0D) && lc.vin, 'gauge config + supported PIDs + VIN sent');
    ok(lc.keys.join() === 'cool,volt,tmpg,codes' && lc.labels[3] === 'Codes' && typeof lc.codes === 'number', 'default Live Activity items include Codes: ' + lc.keys + ' codes=' + lc.codes);
    // Settings: pick up to four items for CarPlay and the Lock Screen
    w.__scanner.ACT.lgPicker(); await sleep(50);
    ok(/4 of 4 picked/.test(txt('#sh-b')), 'picker shows 4 of 4: ' + txt('#sh-t') + ' / ' + (txt('#sh-b') || '').slice(0, 80));
    click('#lg-list [data-k="speed"]'); await sleep(50);
    ok(w.__scanner.LG.keys.length === 4 && !w.__scanner.LG.keys.includes('speed') && /Up to 4/.test(txt('#hudtxt')), 'a fifth is refused');
    click('#lg-list [data-k="tmpg"]'); await sleep(50); click('#lg-list [data-k="speed"]'); await sleep(50);
    ok(w.__scanner.LG.keys.join() === 'cool,volt,codes,speed' && /4 of 4 picked/.test(txt('#sh-b')), 'remove one, add another: ' + w.__scanner.LG.keys);
    click('#lg-list [data-k="codes"]'); click('#lg-list [data-k="speed"]'); click('#lg-list [data-k="volt"]'); await sleep(50);
    ok(w.__scanner.LG.keys.join() === 'cool' && /1 of 4/.test(txt('#sh-b')), 'down to one');
    click('#lg-list [data-k="cool"]'); await sleep(50);
    ok(w.__scanner.LG.keys.join() === 'cool', 'keeps at least one');
    await sleep(1300);
    ok(nat.config[nat.config.length - 1].keys.join() === 'cool', 'new choice sent to the app');
    w.__scanner.ACT.closeSheet();
    ok(nat.gauges === undefined && !gauges.length, 'no old-style gauge updates');
    ok(nat.lease.filter((x) => x).length >= 2, 'lease renewed while on screen');
    // phone locks: page gives the line back and stops writing
    Object.defineProperty(w.document, 'hidden', { configurable: true, get: () => true });
    w.document.dispatchEvent(new w.Event('visibilitychange')); await sleep(300);
    ok(nat.lease[nat.lease.length - 1] === false, 'lease released when hidden');
    const n0 = log.length; await sleep(2500); ok(log.length - n0 <= 1, 'page stops writing while locked (' + (log.length - n0) + ' cmds)');
    // the engine's trip shows on the page
    w.__nativeBle.onTrip(JSON.stringify({ trip: { id: 't1', start: Date.now() - 600000, last: Date.now(), miles: 12.3, gal: 0.6, secs: 900, idle: 60, ppg: 3.25, gapMiles: 1.4, gapSecs: 240, gaps: 1 },
      inst: 18.2, gph: 1.1, owner: 'app', link: 'up', logging: true, recent: [{ id: 't0', start: Date.now() - 86400000, last: Date.now() - 80000000, miles: 30, gal: 1.5, secs: 2400, idle: 100, ppg: 3.1, gapMiles: 0 }] }));
    Object.defineProperty(w.document, 'hidden', { configurable: true, get: () => false });
    w.document.dispatchEvent(new w.Event('visibilitychange'));
    await sleep(1500);
    ok(Math.abs(w.__scanner.F.trip.miles - 12.3) < 1e-9 && w.__scanner.F.trip.native, 'trip comes from the app engine');
    ok(log.length > n0 + 2, 'polling resumed after unlocking');
    w.__scanner.push('mpg'); await sleep(400);
    const mt = d.querySelector('#mpgbody').textContent;
    ok(/1 break in the readings \(4 min, 1\.4 mi on the truck/.test(mt), 'trip screen shows the break, not a guess');
    ok(/Export Trip Log/.test(mt), 'export button');
    click('[data-act="exportTrip"]'); click('[data-act="newTrip"]'); await sleep(100);
    ok(nat.trip.some((m) => m.action === 'export' && m.id === 't1') && nat.trip.some((m) => m.action === 'new'), 'export + new trip go to the app');
    ok(nat.trip.some((m) => m.action === 'state'), 'page asks for the trip when it comes back');
    w.__scanner.pop(); await sleep(300);
    w.__scanner.ACT.settings(); await sleep(300);
    ok(/Keep logging when the app isn’t open/.test(d.body.textContent), 'background logging setting');
    click('[data-act="natLogging"]'); await sleep(100);
    ok(nat.trip.some((m) => m.action === 'logging' && m.on === false), 'logging switch goes to the app');
    w.__scanner.ACT.closeSheet && w.__scanner.ACT.closeSheet();
    w.__scanner.ACT.disconnect(); await sleep(100);
    ok(nat.disconnect === 1, 'disconnect tells the app');
  }
  if (NATIVE) ok(theme === 'dark', 'theme posted'); console.log(`${car} ${ver}${NATIVE ? ' native' : ''}: ${pass} passed, ${fail} failed`);
  sim.stdin.end(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('CRASH', e.message, errs); process.exit(2); });
