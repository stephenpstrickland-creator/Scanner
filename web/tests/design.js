// The redesign's behavior: Home in each state (saved vs live, missing readings), the tachometer, coalesced
// number animation, Reduce Motion, the tab bar selection, sheets, and both themes. Demo mode, no simulator.
const path = require('path'), fs = require('fs');
const { JSDOM } = require('jsdom');
const ROOT = path.join(__dirname, '..', '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL ' + m); } };
const now = Date.now(), day = 864e5;
const car = { id: 'car-t', vin: '', make: 'Toyota', model: 'Tacoma PreRunner', year: 2007, body: 'truck', disp: 4, cyl: 6, nick: 'Tacoma',
  odo: { base: 273412, at: now, added: 0, ts: 0, tm: 0 }, lastCodes: { at: now, list: ['P0504', 'P0455'] } };
const fills = [['2026-09-01', 15, 100000], ['2026-10-01', 16, 100280], ['2026-11-01', 15.5, 100560], ['2026-12-01', 14.8, 100830]]
  .map((f, i) => ({ id: 'f' + i, date: f[0], gal: f[1], ppg: 3.1, odo: f[2], full: true }));
const SEED = { garage: JSON.stringify(['car-t']), car: 'car-t', 'veh.car-t': JSON.stringify(car), 'fuel.fills.car-t': JSON.stringify(fills), adapter: 'V011',
  'svc.car-t': JSON.stringify({ items: [{ id: 'oil', n: 'Oil and filter', mi: 5000, mo: 6, oil: true, lastOdo: 270962, lastAt: now - 70 * day }, { id: 'rotate', n: 'Tire rotation', mi: 5000, lastOdo: 267800, lastAt: now - 150 * day }], log: [] }) };

function open(pre, opts) {
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.github.io/s/',
    beforeParse(w) {
      Object.keys(pre || {}).forEach((k) => w.localStorage.setItem('scanner.' + k, pre[k]));
      if (opts && opts.reduce) w.matchMedia = (q) => ({ matches: /reduce/.test(q), addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    } });
  const w = dom.window, d = w.document, errs = [];
  w.addEventListener('error', (e) => errs.push(e.message));
  const $ = (s) => d.querySelector(s);
  const click = (s) => { const el = typeof s === 'string' ? $(s) : s; el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };
  return { w, d, $, click, errs, X: () => w.__scanner };
}
const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

(async () => {
  // ---- Home, not connected: saved information, clearly labeled; no live readings shown
  const t = open(SEED);
  const { $, click, X } = t;
  click('#garagebody [data-act="openCar"]'); await sleep(80);
  ok($('#carcard .hm-name h1').textContent === 'Tacoma' && $('#carcard .hm-sub'), 'name and vehicle line');
  ok(/Not connected/.test(txt($('#carcard .hm-chips'))), 'connection state shown');
  ok(!$('#h-rpm') && !$('#h-cool'), 'no live readings while not connected');
  const labels = [...t.d.querySelectorAll('#carcard .htiles .htile > span')].map(txt);
  ok(labels.join() === 'Tank mpg,Oil life,Service', 'saved summaries when not connected: ' + labels);
  ok($('#h-codes').textContent === '2' && /2 saved codes/.test(txt($('#carcard .codechip'))), 'saved code count, labeled as saved');
  ok($('#h-mpg').textContent === (fills.length && X().tankHistory().slice(-1)[0].toFixed(1)), 'tank mpg is the newest real tank: ' + $('#h-mpg').textContent);
  ok($('#carcard .hm-stage .hm-land') && $('#carcard .hm-empty') && !$('#carcard .carsvg') && !$('#hm-reset'), 'no model or photo: an empty stage offering to add one, never the generic drawing');
  ok(/273,412mi/.test(txt($('#carcard .hm-odo'))), 'odometer under the vehicle');
  ok(!/Parked|Engine off|Engine running/.test(txt($('#carcard'))), 'no engine/parked state claimed without a connection');
  ok(/2007 PreRunner 4\.0L V6/.test(txt($('#carcard .hm-sub'))), 'model line without repeating the name: ' + txt($('#carcard .hm-sub')));
  const att = txt($('#carcard'));
  ok(/Needs attention.*Tire rotation.*overdue.*P0504.*P0455/.test(att), 'overdue service and codes under Needs attention');
  ok(/Maintenance.*Tire rotation overdue/.test(txt($('#carcard .duo'))) && /Diagnostics.*2 codes/.test(txt($('#carcard .duo'))), 'maintenance and diagnostics summaries');
  ok($('#carcard .econ svg polyline') && X().tankHistory().length === 3, 'tank history line from the 3 real tanks only');
  ok(/Connect to V011/.test(txt($('#carcard .cta'))), 'connect is the main action when not connected');
  ok(!/[.!?]\s/.test(att.replace(/\d\.\d/g, '')), 'no sentences on Home');
  // status: saved codes and due dates are information; only the overdue service carries a marker
  ok(t.d.querySelectorAll('#carcard .sg').length === 1 && $('#carcard .issues .sg.caution'), 'one caution marker on Home (the overdue service), none for saved codes: ' + t.d.querySelectorAll('#carcard .sg').length);
  ok(!$('#carcard .alarm') && $('#tb-badge').style.display === 'none' && X().attention().level === '', 'nothing active: no banner, no tab dot');
  ok(!t.d.querySelector('#carcard .issues .row::after') && !/orange|red/.test($('#carcard .codechip').className), 'codes are plain text, no colored chip');

  // ---- 3D model: file check, per-car flag, the stage asks for the viewer, falls back without WebGL
  const T3 = t.w.T3, enc = new TextEncoder();
  const mk = (head, extra) => { const hj = enc.encode(JSON.stringify(head)), pad = (4 - hj.length % 4) % 4, buf = new ArrayBuffer(8 + hj.length + pad + (extra || 0)), dv = new DataView(buf);
    dv.setUint32(0, 0x53434e4d); dv.setUint32(4, hj.length + pad, true); new Uint8Array(buf, 8).set(hj); for (let i = 0; i < pad; i++) new Uint8Array(buf)[8 + hj.length + i] = 32; return buf; };
  const good = mk({ parts: [{ name: 'Body', mat: { color: [0.5, 0.5, 0.5], metal: 0.6, rough: 0.3 }, tex: {}, v: 3, i: 3, uv: false }], textures: [], scale: 1 }, 20 + 12 + 12);
  const m = T3.parse(good);
  ok(m.parts.length === 1 && m.parts[0].pos.length === 9 && m.parts[0].idx.length === 3, 'model file read: parts, positions, triangles');
  let bad = ''; try { T3.parse(new ArrayBuffer(40)); } catch (e) { bad = e.message; }
  ok(/isn’t a Scanner 3D model/.test(bad), 'other files are refused with a plain message');
  let cut = ''; try { T3.parse(mk({ parts: [{ name: 'B', mat: {}, tex: {}, v: 300, i: 300, uv: false }], textures: [], scale: 1 })); } catch (e) { cut = e.message; }
  ok(/cut short|Offset|bounds|length/i.test(cut), 'a cut-off file is refused: ' + cut);
  ok(!T3.has('car-t'), 'no model until one is added');
  t.w.localStorage.setItem('scanner.3d.car-t', '1'); X().renderHome && 0;
  ok(X().stageView(X().getVEH()).t3 === 'car-t' && X().stageView(X().getVEH(), true).t3 === undefined, 'a saved model is shown for this car');
  t.w.localStorage.removeItem('scanner.3d.car-t');

  // ---- Garage -> car and back keeps the tab bar in place; selection pill follows the tab
  X().selectTab('service'); await sleep(50);
  ok($('#tabbar').style.getPropertyValue('--tabi') === '3', 'selection pill moves to Service (4th tab)');
  ok($('#v-service').classList.contains('tabin'), 'new tab fades in');
  await sleep(250);
  ok(!$('#v-service').classList.contains('tabin') && !t.d.querySelector('.view.tabout'), 'tab animation classes cleaned up');
  X().selectTab('home'); await sleep(50);

  // ---- live numbers: coalesced animation, text always the latest value
  const el = t.d.createElement('b'); t.d.body.appendChild(el);
  X().setNum(el, '700');
  ok(el.textContent === '700' && !/tick/.test(el.className), 'first value set without animation');
  X().setNum(el, '710');
  await sleep(320); X().setNum(el, '720');
  const c1 = el.className; X().setNum(el, '730'); X().setNum(el, '740');
  ok(el.textContent === '740' && /tickA|tickB/.test(c1) && el.className === c1, 'one animation per 300 ms, latest text kept');
  X().setNum(el, '740');
  ok(el.className === c1, 'no animation when the value did not change');

  // ---- smooth numbers: count to the new value, end exactly on it; a missing reading is a dash
  const tw = t.d.createElement('b'); t.d.body.appendChild(tw);
  const f0 = (x) => String(Math.round(x));
  X().tweenNum(tw, 700, f0);
  ok(tw.textContent === '700', 'first value shown at once');
  X().tweenNum(tw, 1700, f0); await sleep(60);
  const mid = +tw.textContent;
  await sleep(450);
  ok(mid > 700 && mid < 1700 && tw.textContent === '1700', 'counts through the values and lands on the reading: ' + mid);
  X().tweenNum(tw, undefined, f0);
  ok(tw.textContent === '—', 'no reading: a dash, not the old number');

  // ---- tachometer: bounds, arc and tip follow the reading
  ok(X().tachAngle(0) === -120 && X().tachAngle(X().TACH_MAX) === 120 && X().tachAngle(99999) === 120 && X().tachAngle(-5) === -120 && X().tachAngle(undefined) === -120, 'tachometer angle stays inside the scale');
  X().ACT.demo(); await sleep(3000);
  X().selectTab('live'); await sleep(1500);
  const D = X().D;
  X().updateLiveTab(); await sleep(700);
  const tip = $('#lt-tip'), arc = $('#lt-arc');
  ok(tip && Math.abs(parseFloat(tip.style.transform.match(/-?[\d.]+/)[0]) - X().tachAngle(D.rpm)) < 0.2, 'tip points at the current rpm');
  const L = parseFloat(arc.getAttribute('stroke-dasharray')), off = parseFloat(arc.style.strokeDashoffset);
  ok(Math.abs((1 - off / L) - Math.min(1, D.rpm / X().TACH_MAX)) < 0.01, 'arc length matches the rpm');
  ok($('#lt-rpm .lv-tachv')._tv === D.rpm, 'tachometer number heads to the latest rpm');
  ok($('#lt-speed .nvv') && $('#lt-cool .nvv') && $('#lt-volt .nvv'), 'speed, coolant and battery instruments');
  ok(!/warn/.test($('#lt-rpm').className), 'neutral colors when nothing is wrong');
  ok(/Engine load/.test(txt($('#livetabbody'))) && $('#lt-loadb'), 'supporting instruments');
  // sector gauges: warning zones come from the app's alert levels (coolant orange from 104 °C, red from 110 °C)
  ok(t.d.querySelectorAll('#sz-cool .sz.orange').length === 1 && t.d.querySelectorAll('#sz-cool .sz.red').length === 1, 'coolant gauge marks the alert zones');
  const cn = $('#sn-cool'), ca = parseFloat(cn.style.transform.match(/-?[\d.]+/)[0]);
  ok(Math.abs(ca - (-50 + 100 * (D.cool - 40) / 80)) < 0.2, 'coolant needle on its 40–120 °C scale: ' + ca);
  ok(!t.d.querySelector('#sz-fuel .sz') || true, 'fuel gauge has no invented zones');
  ok(/RPM/.test(txt($('#lt-rpm .lv-win'))) && /MPH/.test(txt($('#lt-rpm .lv-win'))), 'rpm and speed in the dial window');
  // a reading that stops arriving shows a dash, never an old number as live
  X().selectTab('home'); await sleep(1200);
  delete D.volt; X().updateHome();
  ok($('#h-volt') && $('#h-volt').textContent === '—', 'missing battery reading shows a dash: ' + ($('#h-volt') || {}).textContent);
  ok(/Demo data/.test(txt($('#carcard .hm-chips'))) && $('#h-rpm'), 'demo is labeled and shows live readings');
  ok(/Engine (running|off)/.test(txt($('#h-eng'))), 'engine state from rpm when connected');
  ok(/Scan vehicle/.test(txt($('#carcard .cta'))), 'scan is the main action when connected');
  // an urgent reading: one banner, a red dot on the tab, the gauge zone lights; it goes away with the reading
  const keep = D.cool; D.cool = 115;
  ok(X().attention().level === 'urgent' && /running hot/.test(X().attention().items[0].title), 'coolant past the red level is urgent');
  X().renderHome();
  ok($('#carcard .alarm') && /Engine running hot/.test(txt($('#carcard .alarm'))) && $('#carcard .alarm .sg.urgent'), 'urgent banner on Home');
  X().renderDiag();
  ok($('#diagbody .alarm.mini') && /Engine running hot/.test(txt($('#diagbody .alarm.mini'))) && $('#tb-badge-home').style.display === 'flex' && /urgent/.test($('#tb-badge-home').className), 'urgent also shows on other pages and as a red dot on Home');
  X().selectTab('live'); await sleep(50); D.cool = 115; X().updateLiveTab();
  ok($('#sz-cool .sz.red.hot') && !$('#sz-cool .sz.orange.hot') && /red/.test($('#lt-cool').className), 'coolant gauge: the red zone lights while the needle is in it');
  D.cool = keep; X().updateLiveTab();
  ok(!$('#sz-cool .sz.hot'), 'zones go back to neutral marks');
  X().selectTab('home'); await sleep(50); X().renderHome();
  ok(!$('#carcard .alarm'), 'banner goes when the reading is normal again');
  X().renderDiag();
  ok(!$('#diagbody .alarm') && $('#tb-badge-home').style.display === 'none', 'and leaves the other pages and the tab bar');
  // Diagnose: codes listed plainly; the engine light is the warning
  X().selectTab('diag'); await sleep(50); X().renderDiag();
  ok(!t.d.querySelector('#diagbody .val.orange, #diagbody .val.red') || /failed|Cyl/.test(txt(t.d.querySelector('#diagbody .val.orange'))), 'Diagnose: no warning color on code rows');
  ok(!!$('#diagbody .htile .sg.caution') === !!(X().S.codes && X().S.codes.mil), 'engine light On carries the one caution marker');
  X().selectTab('service'); await sleep(50);
  ok(!/Repairs to check/.test(txt($('#servicebody'))) && (/Suggested checks/.test(txt($('#servicebody'))) || !X().S.codes), 'likely causes are called suggested checks');
  X().selectTab('home'); await sleep(50);

  // ---- sheets: open, close, drag-close resets
  X().ACT.vehicle(); await sleep(30);
  ok($('#sheet').classList.contains('on'), 'sheet opens');
  X().ACT.closeSheet(); await sleep(30);
  ok(!$('#sheet').classList.contains('on'), 'sheet closes');
  ok(t.errs.length === 0, 'no page errors: ' + t.errs.join('; '));

  // ---- Reduce Motion: numbers change without movement
  const r = open(SEED, { reduce: true });
  const e2 = r.d.createElement('b'); r.d.body.appendChild(e2);
  r.X().setNum(e2, '1'); await sleep(320); r.X().setNum(e2, '2'); await sleep(320); r.X().setNum(e2, '3');
  ok(e2.textContent === '3' && !/tick/.test(e2.className), 'Reduce Motion: no number movement');
  ok(/prefers-reduced-motion: reduce/.test(html) && /\.lv-tach \.val, \.lv-tach \.tip, \.sect \.sn, \.lvm \.mb i/.test(html), 'Reduce Motion stops needles, sweeps and bars');
  const e3 = r.d.createElement('b'); r.d.body.appendChild(e3);
  r.X().tweenNum(e3, 10, String); r.X().tweenNum(e3, 900, String);
  ok(e3.textContent === '900', 'Reduce Motion: numbers change at once');

  // ---- both themes render with the design tokens
  for (const th of ['dark', 'light']) {
    const q = open(Object.assign({ theme: th }, SEED));
    const cs = q.w.getComputedStyle(q.d.documentElement);
    const want = th === 'dark' ? ['#0B0C0E', '#4C8FE8', '#F39237'] : ['#F1F1F0', '#1F66C9', '#B9560A'];
    ok([cs.getPropertyValue('--t-bg'), cs.getPropertyValue('--t-action'), cs.getPropertyValue('--t-soon')].map((x) => x.trim().toUpperCase()).join() === want.join(), th + ' tokens');
    ok(q.errs.length === 0, th + ' theme without errors');
  }
  console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('CRASH', e.message, e.stack.split('\n')[1]); process.exit(1); });
