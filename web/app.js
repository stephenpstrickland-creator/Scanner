// ============================================================================
// Scanner app UI. Backends: RealBackend (Bluetooth adapter) and DemoBackend.
// ============================================================================
(function () {
'use strict';
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.prototype.slice.call(document.querySelectorAll(s));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const store = {
  get(k, d) { try { const v = localStorage.getItem('scanner.' + k); return v === null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('scanner.' + k, v); } catch (e) { /* private mode */ } },
};

// ---------------------------------------------------------------- live data definitions (metric)
const PIDS = [
  { k: 'rpm', pid: 0x0C, n: 'Engine speed', g: 'Engine', u: 'rpm', d: 0, min: 0, max: 4000, col: 'blue' },
  { k: 'speed', pid: 0x0D, n: 'Vehicle speed', g: 'Speed', conv: 'speed', d: 0, min: 0, max: 130, col: 'green' },
  { k: 'cool', pid: 0x05, n: 'Coolant temp', g: 'Coolant', conv: 'temp', d: 0, min: 40, max: 115, col: 'orange' },
  { k: 'load', pid: 0x04, n: 'Engine load', g: 'Load', u: '%', d: 0, min: 0, max: 100, col: 'indigo' },
  { k: 'tps', pid: 0x11, n: 'Throttle position', g: 'Throttle', u: '%', d: 0, min: 0, max: 100, col: 'teal' },
  { k: 'volt', pid: 0x42, n: 'Battery voltage', g: 'Battery', u: 'V', d: 1, min: 11, max: 15.5, col: 'yellow' },
  { k: 'iat', pid: 0x0F, n: 'Intake air temp', conv: 'temp', d: 0, min: 0, max: 70, col: 'teal' },
  { k: 'maf', pid: 0x10, n: 'Mass airflow', u: 'g/s', d: 1, min: 0, max: 60, col: 'blue' },
  { k: 'map', pid: 0x0B, n: 'Manifold pressure', u: 'kPa', d: 0, min: 0, max: 110, col: 'indigo' },
  { k: 'timing', pid: 0x0E, n: 'Timing advance', u: '°', d: 1, min: 0, max: 40, col: 'indigo' },
  { k: 'stft1', pid: 0x06, n: 'Short trim B1', u: '%', d: 1, min: -15, max: 15, col: 'blue', sign: true },
  { k: 'ltft1', pid: 0x07, n: 'Long trim B1', u: '%', d: 1, min: -15, max: 15, col: 'blue', sign: true },
  { k: 'stft2', pid: 0x08, n: 'Short trim B2', u: '%', d: 1, min: -15, max: 15, col: 'orange', sign: true },
  { k: 'ltft2', pid: 0x09, n: 'Long trim B2', u: '%', d: 1, min: -15, max: 15, col: 'orange', sign: true },
  { k: 'o2', pid: 0x14, n: 'O2 sensor B1S1', u: 'V', d: 2, min: 0, max: 1, col: 'green' },
  { k: 'o2b', pid: 0x15, n: 'O2 sensor B1S2', u: 'V', d: 2, min: 0, max: 1, col: 'green' },
  { k: 'fuel', pid: 0x2F, n: 'Fuel level', u: '%', d: 0, min: 0, max: 100, col: 'green' },
  { k: 'baro', pid: 0x33, n: 'Barometric pressure', u: 'kPa', d: 0, min: 60, max: 110, col: 'teal' },
  { k: 'amb', pid: 0x46, n: 'Outside air temp', conv: 'temp', d: 0, min: -20, max: 50, col: 'teal' },
  { k: 'oil', pid: 0x5C, n: 'Oil temp', conv: 'temp', d: 0, min: 40, max: 140, col: 'orange' },
  { k: 'runtime', pid: 0x1F, n: 'Run time', u: 's', d: 0, min: 0, max: 3600, col: 'indigo' },
];
const P = {}; PIDS.forEach((p) => { P[p.k] = p; });
// Toyota transmission temp comes from Extra Data (manufacturer PID), not a standard PID; alerts and graphs can use it.
P.atf = { k: 'atf', n: 'Transmission temp', conv: 'temp', d: 0, min: 40, max: 140, col: 'red' };
const GAUGES = ['rpm', 'speed', 'cool', 'load', 'tps', 'volt'];
const GRAPH_KEYS = ['rpm', 'speed', 'cool', 'load', 'tps', 'maf', 'map', 'timing', 'volt', 'stft1', 'ltft1', 'stft2', 'ltft2', 'iat', 'o2', 'o2b', 'oil', 'fuel', 'atf'];
const SHORT = { rpm: 'RPM', speed: 'Speed', cool: 'Coolant', load: 'Load', tps: 'Throttle', maf: 'Airflow', map: 'Manifold', timing: 'Timing', volt: 'Voltage',
  stft1: 'Short trim 1', ltft1: 'Long trim 1', stft2: 'Short trim 2', ltft2: 'Long trim 2', iat: 'Intake temp', o2: 'O2 front', o2b: 'O2 rear', oil: 'Oil temp',
  fuel: 'Fuel level', atf: 'Trans temp', baro: 'Baro', amb: 'Outside temp', runtime: 'Run time' };
const NH = 150, HT_MS = 10 * 60000;
const D = {}, H = {}, HT = {};   // H: recent values for sparklines; HT: [time, value] for the last 10 minutes (graphs, alert recordings)
const pushH = (k, v) => {
  (H[k] = H[k] || []).push(v); if (H[k].length > NH) H[k].shift();
  const a = HT[k] || (HT[k] = []), t = Date.now();
  a.push([t, v]);
  if (a.length % 200 === 0) { let i = 0; while (i < a.length && t - a[i][0] > HT_MS) i++; if (i) a.splice(0, i); }
  if (a.length > 6000) a.splice(0, a.length - 6000);
};

const CAUSES = {
  P0441: ['Purge valve (VSV) stuck or not opening', 'Cracked EVAP hose at the purge valve', 'Charcoal canister problem'],
  P0455: ['Loose, cracked or wrong gas cap', 'Disconnected or cracked EVAP hose', 'Canister or vent valve leaking'],
  P0442: ['Gas cap seal worn', 'Small crack in an EVAP hose', 'Leaking purge or vent valve'],
  P0456: ['Gas cap seal worn', 'Tiny EVAP hose or seal leak', 'Vent valve not sealing'],
  P0504: ['Worn brake light switch (most common)', 'Wiring or connector at the switch', 'Blown stop-light fuse'],
  P0171: ['Vacuum leak (hoses, intake gasket)', 'Dirty MAF sensor', 'Weak fuel pump or clogged filter'],
  P0174: ['Vacuum leak (hoses, intake gasket)', 'Dirty MAF sensor', 'Weak fuel pump or clogged filter'],
  P0420: ['Worn catalytic converter', 'Exhaust leak before the O2 sensor', 'Lazy downstream O2 sensor'],
  P0430: ['Worn catalytic converter', 'Exhaust leak before the O2 sensor', 'Lazy downstream O2 sensor'],
  P0128: ['Thermostat stuck open', 'Coolant temp sensor reading low', 'Low coolant'],
  P0300: ['Worn spark plugs or coils', 'Vacuum leak', 'Low fuel pressure'],
};
for (let c = 1; c <= 8; c++) CAUSES['P030' + c] = ['Spark plug or ignition coil on that cylinder', 'Injector on that cylinder', 'Low compression (valve, rings)'];

// ---------------------------------------------------------------- state
const S = {
  mode: 'off', status: '', theme: store.get('theme', 'dark'), tempU: store.get('tempU', 'F'), speedU: store.get('speedU', 'mph'),
  liveMode: ['gauges', 'list', 'graph'].includes(store.get('seg.live', '')) ? store.get('seg.live', '') : 'gauges',
  misMode: store.get('seg.mis', '') === 'avg' ? 'avg' : 'cur', mpgMode: ['trip', 'fills', 'spend'].includes(store.get('seg.mpg', '')) ? store.get('seg.mpg', '') : 'trip',
  graphKeys: (store.get('graph.keys', 'rpm,speed') || 'rpm').split(',').filter((k) => GRAPH_KEYS.includes(k)).slice(0, 3), gWin: +store.get('graph.win', '60') || 60,
  codes: null, codesLoading: false, ff: null, ready: null, readyLoading: false, mis: null, misLoading: false, tests: null, testsLoading: false,
  scan: { state: 'intro', results: [], i: 0, n: 0, name: '' }, makeKey: null, selMod: null,
  extra: [], busy: 0, inRead: false, rec: false, recObj: null, recStart: 0, lastRec: 0,
};
let B = null;

// ---------------------------------------------------------------- units
function conv(k, v) {
  const p = P[k];
  if (p && p.conv === 'temp' && S.tempU === 'F') return v * 9 / 5 + 32;
  if (p && p.conv === 'speed' && S.speedU === 'mph') return v / 1.609;
  return v;
}
function unit(k) {
  const p = P[k];
  if (p.conv === 'temp') return S.tempU === 'F' ? '°F' : '°C';
  if (p.conv === 'speed') return S.speedU === 'mph' ? 'mph' : 'km/h';
  return p.u;
}
function fmt(k, v) {
  if (v === undefined || v === null || isNaN(v)) return '—';
  const p = P[k], x = conv(k, v);
  let s = Math.abs(x) >= 1000 && p.d === 0 ? Math.round(x).toLocaleString('en-US') : x.toFixed(p.d);
  if (p.sign && x > 0) s = '+' + s;
  return s;
}
const tempStr = (c) => (c === null || c === undefined ? '—' : Math.round(S.tempU === 'F' ? c * 9 / 5 + 32 : c) + (S.tempU === 'F' ? '°F' : '°C'));
// Reading colors for charts and legends. They never use the status hues (amber/orange/red/green), so a
// colored line can't be mistaken for a warning.
const SERIES = { blue: 's1', green: 's2', orange: 's3', indigo: 's4', teal: 's5', red: 's6', yellow: 's7' };
const colVar = (c) => 'var(--' + (SERIES[c] || c) + ')';
const pct = (v) => (v > 0 ? '+' : '') + v.toFixed(1) + '%';

// ---------------------------------------------------------------- real backend
class RealBackend {
  constructor() {
    this.t = NativeTransport.available() ? new NativeTransport() : new BleTransport(); this.e = new Elm(this.t); this.a = new AllSystems(this.e); this.adapterName = '';
    this.t.onRegrant = (d) => natRegrant(this, d);
  }
  async connect(status) {
    this.t.onStatus = status;
    this.adapterName = await this.t.connect();
    this.t.onStatus = null;
    this.t.onDisconnect = () => onDisconnected();
    for (;;) {
      try { await this.e.connect(status); if (this.t.markGood) this.t.markGood(); return; }
      catch (err) {
        if (this.cancelled) { const c = new Error('Cancelled'); c.name = 'NotFoundError'; throw c; }
        if (err.code !== 'NOANSWER') throw err;
        // the adapter may talk on a different channel: try the next one before giving up
        if (this.t.nextChannel && await this.t.nextChannel()) { status('Trying another channel...'); continue; }
        throw new Error(this.adapterName + ' connected but didn’t answer. Unplug it for 10 seconds, plug it back in, turn the key on, then try again.' +
          (this.t.channelInfo ? ' (Channels tried: ' + this.t.channelInfo() + ')' : ''));
      }
    }
  }
  cancel() { this.cancelled = true; if (this.t.cancel) this.t.cancel(); else this.disconnect(); }
  canReconnect() { return !!(this.t.reconnect && this.t.dev); }
  async reconnect(status) {
    this.cancelled = false;
    this.t.onStatus = status;
    await this.t.reconnect();
    this.t.onStatus = null;
    await this.e.connect(status);
    if (this.t.markGood) this.t.markGood();
  }
  async distKm() { await this._func(); return this.e.sup[0x31] ? this.e.readPID(0x31) : null; }
  get vin() { return this.e.vin; }
  get protoDesc() { return this.e.protoDesc; }
  get chip() { return this.e.stn || this.e.id; }
  get isCAN() { return this.e.isCAN(); }
  async _func() { if (this.e.enhActive) await this.e.enhEnd(); }
  supported(k) { return k === 'volt' || !!this.e.sup[P[k].pid]; }
  async readPid(k) {
    await this._func();
    if (k === 'volt' && !this.e.sup[0x42]) return this.e.readVoltage();
    return this.e.readPID(P[k].pid);
  }
  async codes() {
    await this._func();
    const rd = await this.e.readiness();
    const st = await this.e.readDTCs(3), pe = await this.e.readDTCs(7), pm = this.e.isCAN() ? await this.e.readDTCs(0x0A) : [];
    const ff = st && st.length ? await this.e.freezeFrame() : null;
    return { ok: st !== null, mil: rd ? rd.mil : false, stored: st || [], pending: pe || [], permanent: pm || [], ff, ready: rd };
  }
  async clearCodes() { await this._func(); return (await this.e.lines('04', 6000)).some((s) => s.startsWith('44')); }
  async readiness() { await this._func(); return this.e.readiness(); }
  async misfire() { await this._func(); return this.e.misfire(); }
  async monitorTests() { await this._func(); return this.e.monitorTests(); }
  async pendingCodes() { await this._func(); return this.e.readDTCs(7); }
  async scan(mods, step) {
    await this._func();
    this.e.enhBegin();
    const out = [];
    for (let i = 0; i < mods.length; i++) { step(i, mods[i], out); const r = await this.a.scanModule(mods[i]); if (r.present) out.push(r); }
    await this.e.enhEnd();
    return out;
  }
  async reread(r) { await this.a.readCodes(r.mod, r); await this.e.enhEnd(); }
  async clearModule(r) { const x = await this.a.clear(r.mod, r.svc); await this.e.enhEnd(); return x; }
  readExtra(p) { return this.a.readLive(p); }
  async check() { await this._func(); return this.a.adapterCheck(S.makeKey); }
  disconnect() { this.t.onDisconnect = null; this.t.disconnect(); }
}

// ---------------------------------------------------------------- demo backend
class DemoBackend {
  async distKm() { return null; }
  constructor() {
    this.vin = '5TETU62N37Z412345'; this.protoDesc = 'ISO 15765-4 (CAN 11/500)'; this.chip = 'Demo adapter'; this.adapterName = 'Demo'; this.isCAN = true;
    this.T = 45; this.codesList = ['P0441', 'P0455', 'P0504']; this.abs = [{ code: 'C0200', status: 8 }, { code: 'C1249', status: 8 }];
    this.misCur = [0, 0, 4, 0, 1, 0]; this.misAvg = [1, 0, 6, 0, 2, 1];
    for (let i = 0; i < NH; i++) {   // pre-fill about 30 s of history, spaced in time like real readings
      this.sim(); Object.keys(this.D).forEach((k) => { pushH(k, this.D[k]); const a = HT[k]; a[a.length - 1][0] = Date.now() - (NH - i) * 200; }); this.T += 0.2;
    }
    this.timer = setInterval(() => {
      this.sim(); this.T += 0.1; this.tick = (this.tick || 0) + 1;
      Object.assign(D, this.D);
      if (this.tick % 2 === 0) Object.keys(this.D).forEach((k) => pushH(k, this.D[k]));
      if (this.tick % 5 === 0) Object.keys(this.D).forEach((k) => { hlFeed(k, this.D[k]); alCheck(k, this.D[k]); });
      updateAll();
    }, 100);
  }
  async connect() { await sleep(600); }
  sim() {
    const t = this.T, ph = t % 40, rnd = (a) => (Math.random() * 2 - 1) * a, ease = (x) => x * x * (3 - 2 * x);
    let mph;
    if (ph < 8) mph = 0; else if (ph < 16) mph = 45 * ease((ph - 8) / 8); else if (ph < 30) mph = 45 + 2 * Math.sin(ph * 0.9);
    else if (ph < 36) mph = 45 * (1 - ease((ph - 30) / 6)); else mph = 0;
    const moving = mph > 0.5, accel = ph >= 8 && ph < 16, decel = ph >= 30 && ph < 36;
    let rpm;
    if (!moving) rpm = 700 + 14 * Math.sin(t * 2 * Math.PI * 1.6) + rnd(6);
    else { const g = mph < 12 ? 1 : mph < 24 ? 2 : mph < 36 ? 3 : 4; rpm = Math.max(820, mph * [0, 118, 66, 44, 33][g] + (accel ? 260 : 0)) + rnd(10); }
    const load = !moving ? 21 + rnd(1) : accel ? 62 + rnd(3) : decel ? 12 + rnd(1) : 52 + rnd(2);
    const f2c = (f) => (f - 32) * 5 / 9;
    this.D = {
      rpm, speed: mph * 1.609, load, tps: !moving ? 14.5 + rnd(.2) : accel ? 38 + rnd(2) : decel ? 13.7 : 18 + rnd(1),
      cool: f2c(150 + 46 * (1 - Math.exp(-t / 40)) + rnd(.3)), iat: f2c(88 + rnd(.4) - (moving ? 3 : 0)),
      maf: rpm * load / 100 * 0.0306 + rnd(.1), map: 30 + load * 0.6 + rnd(1), timing: !moving ? 10 + rnd(1) : accel ? 18 + rnd(1) : 32 + rnd(1),
      // bank 1 runs lean at idle only (a small vacuum leak on that side), so Drive Health has something to show
      stft1: 1.4 * Math.sin(t * 1.3) + rnd(.8) + (moving ? 0 : 7.5), stft2: 1.1 * Math.sin(t * 1.1 + 1) + rnd(.8), ltft1: 4.7, ltft2: 3.1,
      o2: (Math.sin(t * 5) > 0 ? 0.78 : 0.12) + rnd(.03), o2b: 0.68 + rnd(.03), volt: 14.1 + rnd(.03), fuel: 62, baro: 101, runtime: t,
      atfA: f2c(140 + 35 * (1 - Math.exp(-t / 90)) + (moving ? 1.5 * Math.sin(t / 3) : 0) + rnd(.15)), atfB: f2c(130 + 30 * (1 - Math.exp(-t / 120)) + rnd(.1)),
    };
    this.D.atf = this.D.atfA;
    if (!moving && Math.random() < 0.012) this.misCur[2]++;
  }
  supported(k) { return !['amb', 'oil'].includes(k); }
  async readPid(k) { await sleep(15); return this.D[k]; }
  async codes() {
    await sleep(700);
    return { ok: true, mil: this.codesList.length > 0, stored: this.codesList.slice(), pending: [], permanent: [],
      ff: this.codesList.length ? { code: 'P0441', rpm: 1840, speed: 61, cool: 90, load: 31, stft1: 2.3, ltft1: 4.7 } : null };
  }
  async clearCodes() { await sleep(800); this.codesList = []; return true; }
  async readiness() {
    await sleep(600);
    return { mil: this.codesList.length > 0, count: this.codesList.length, diesel: false, monitors: ['Misfire', 'Fuel system', 'Components', 'Catalyst', 'EVAP system', 'O2 sensor', 'O2 heater', 'EGR / VVT'].map((n) => ({ name: n, ready: n !== 'EVAP system' })) };
  }
  async misfire() { await sleep(700); return this.misCur.map((c, i) => ({ cyl: i + 1, cur: c, avg: this.misAvg[i] })); }
  async pendingCodes() { await sleep(300); return []; }
  async monitorTests() {
    await sleep(900);
    const T = [[0x01, 0x05, 0x10, 70, 0, 150], [0x01, 0x06, 0x10, 82, 0, 150], [0x02, 0x08, 0x0A, 6557, 4918, 0xFFFF],
      [0x21, 0x91, 0x20, 52, 0, 128], [0x22, 0x91, 0x20, 61, 0, 128], [0x35, 0x91, 0x1D, 6, 0, 40],
      [0x3A, 0xC9, 0xFE, 1840, 0, 1200], [0x3B, 0xC9, 0xFE, 0, 0, 0], [0x3D, 0x91, 0xFE, 40, 200, 0x7FFF], [0x41, 0x91, 0x0E, 1800, 1000, 4000]];
    return T.flatMap(([mid, tid, uas, v, lo, hi]) => mode06Parse([0x46, mid, tid, uas, v >> 8, v & 255, lo >> 8, lo & 255, hi >> 8, hi & 255], mid));
  }
  async scan(mods, step) {
    const out = [];
    for (let i = 0; i < mods.length; i++) {
      step(i, mods[i], out);
      await sleep(170);
      const n = mods[i].name;
      if (/Engine \(ECM\)/.test(n)) out.push({ mod: mods[i], present: true, readOk: true, svc: 'obd', dtcs: this.codesList.map((c) => ({ code: c, status: 8 })), note: '' });
      if (/ABS/.test(n)) out.push({ mod: mods[i], present: true, readOk: true, svc: 'kwp', dtcs: this.abs.slice(), note: '' });
      if (/^Airbag \(SRS\)$/.test(n)) out.push({ mod: mods[i], present: true, readOk: true, svc: 'kwp', dtcs: [], note: '' });
      if (/Body control/.test(n)) out.push({ mod: mods[i], present: true, readOk: true, svc: 'kwp', dtcs: [], note: '' });
    }
    return out;
  }
  async reread(r) { await sleep(500); if (/ABS/.test(r.mod.name)) r.dtcs = this.abs.slice(); if (/Engine/.test(r.mod.name)) r.dtcs = this.codesList.map((c) => ({ code: c, status: 8 })); }
  async clearModule(r) {
    await sleep(700);
    if (/ABS/.test(r.mod.name)) this.abs = [];
    if (/Engine/.test(r.mod.name)) this.codesList = [];
    return { ok: true, msg: 'Codes cleared' };
  }
  async readExtra(p) { await sleep(40); if (p.req === '21D9') return p.bytes[0] === 4 ? this.D.atfA : this.D.atfB; return null; }
  async check() {
    await sleep(900);
    return [
      { name: 'Adapter responds', ok: true, detail: 'Demo' }, { name: 'Chip', ok: true, detail: 'Simulated' },
      { name: 'Vehicle connection', ok: true, detail: this.protoDesc }, { name: 'Custom headers (ATSH)', ok: true, detail: 'Supported' },
      { name: 'Extended addressing', ok: false, detail: 'Example of an unsupported feature' }, { name: 'ABS module test', ok: true, detail: 'Read 2 code(s)' },
    ];
  }
  disconnect() { clearInterval(this.timer); }
}

// ---------------------------------------------------------------- navigation
// Five tabs, each with its own stack of screens. S.stack is always the current tab's stack.
// The Garage sits above them all (it's the first screen); picking a car opens its Home.
const TITLES = { mpg: 'Fuel', home: 'Home', live: 'Live', codes: 'Codes', ready: 'Readiness', systems: 'Systems', module: 'Module', misfire: 'Misfire', tests: 'Tests', health: 'Health', alerts: 'Alerts', replay: 'Replay', fuel: 'Fuel Trim', extra: 'Extra',
  livetab: 'Live', diag: 'Diagnose', log: 'Trips', recs: 'Recordings', service: 'Service' };
const TABS = { home: 'home', live: 'livetab', diag: 'diag', service: 'service', trips: 'log' };
S.stacks = { home: ['home'], live: ['livetab'], diag: ['diag'], service: ['service'], trips: ['log'] };
S.tab = (() => { const t = store.get('tab', 'home') === 'log' ? 'trips' : store.get('tab', 'home'); return TABS[t] ? t : 'home'; })();
Object.defineProperty(S, 'stack', { get: () => S.stacks[S.tab], set: (v) => { S.stacks[S.tab] = v; }, enumerable: true });
const view = (n) => $('#v-' + n);
const top = () => S.stack[S.stack.length - 1];
function setBack(n, prev) { const bk = view(n).querySelector('.back span'); if (bk) bk.textContent = TITLES[prev] || 'Back'; }
function push(n) {
  const cur = top();
  if (cur === n) return;
  if (S.stack.includes(n)) { while (top() !== n) pop(); return; }   // already further down this tab: go back to it
  view(cur).classList.remove('active'); view(cur).classList.add('behind');
  const v = view(n); v.style.zIndex = S.stack.length + 1; v.classList.remove('behind');
  setBack(n, cur);
  void v.offsetWidth; v.classList.add('active');
  S.stack.push(n); onShow(n);
}
function pop() {
  if (S.stack.length < 2) return;
  const cur = S.stack.pop(); view(cur).classList.remove('active');
  const prev = top(); view(prev).classList.remove('behind'); view(prev).classList.add('active');
  onShow(prev);
}
// Show the current tab's stack without animating (switching tabs, or on launch).
function showStack() {
  const st = S.stack, all = $$('.view');
  all.forEach((v) => { v.classList.add('notrans'); v.classList.remove('active', 'behind'); v.style.zIndex = ''; v.style.transform = ''; v.style.filter = ''; });
  st.forEach((n, i) => { const v = view(n); v.style.zIndex = i + 1; v.classList.add(i === st.length - 1 ? 'active' : 'behind'); if (i) setBack(n, st[i - 1]); });
  void document.body.offsetWidth;
  all.forEach((v) => v.classList.remove('notrans'));
  renderTabbar();
  onShow(top());
}
// Haptics go through the iPhone app only (Bluefy and the demo page have none).
function haptic(style) { try { if (typeof NativeTransport !== 'undefined' && NativeTransport.available()) nativePost({ op: 'haptic', style }); } catch (e) { /* none here */ } }
function selectTab(t) {
  if (!TABS[t]) return;
  if (t !== S.tab) haptic('selection');
  if (t === S.tab) {   // tapping the open tab goes back to its first screen, or scrolls it to the top
    if (S.stack.length > 1) { while (S.stack.length > 1) pop(); } else { const c = view(top()).querySelector('.content'); if (c) c.scrollTop = 0; }
    return;
  }
  const old = view(top());
  S.tab = t; store.set('tab', t); showStack();
  // the old tab fades out under the new one, which fades in and settles 2px (the tab bar stays put)
  const nw = view(top());
  if (old && old !== nw) { old.classList.add('tabout'); setTimeout(() => old.classList.remove('tabout'), 120); }
  if (nw) { nw.classList.remove('tabin'); void nw.offsetWidth; nw.classList.add('tabin'); setTimeout(() => nw.classList.remove('tabin'), 200); }
}
function goHome() {
  Object.keys(TABS).forEach((t) => { S.stacks[t] = [TABS[t]]; });
  S.tab = 'home'; showStack();
}
function renderTabbar() {
  const tabs = Object.keys(TABS), tb = $('#tabbar');
  if (tb) tb.style.setProperty('--tabi', String(Math.max(0, tabs.indexOf(S.tab))));
  $$('#tabbar [data-tab]').forEach((b) => { const on = b.dataset.tab === S.tab; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  const n = S.codes ? S.codes.stored.length + S.codes.pending.length : 0, bd = $('#tb-badge'), at = attention();
  // the check engine light marks Diagnose; an urgent condition marks Home, where its banner is
  const mil = at.items.some((x) => x.attr === 'data-go="codes"'), hb = $('#tb-badge-home');
  bd.style.display = mil ? 'flex' : 'none'; bd.textContent = ''; bd.className = 'tbadge caution';
  if (hb) { hb.style.display = at.level === 'urgent' ? 'flex' : 'none'; hb.className = 'tbadge urgent'; }
  $('#tabbar [data-tab="diag"]').setAttribute('aria-label', 'Diagnose' + (n ? ', ' + n + ' trouble code' + (n > 1 ? 's' : '') : '') + (mil ? ', check engine light on' : ''));
  $('#tabbar [data-tab="home"]').setAttribute('aria-label', 'Home' + (at.level === 'urgent' ? ', ' + at.items[0].title : ''));
}
function onShow(n) {
  if (n === 'livetab') renderLiveTab();
  if (n === 'diag') renderDiag();
  if (n === 'log') renderLog();
  if (n === 'service') renderService();
  if (n === 'recs') renderRecs();
  if (n === 'home') renderHome();
  if (n === 'codes') { renderCodes(); if (!S.codes && !S.codesLoading) loadCodes(); }
  if (n === 'ready') { renderReady(); if (!S.ready && !S.readyLoading) loadReady(); }
  if (n === 'systems') renderSystems();
  if (n === 'module') renderModule();
  if (n === 'misfire') { renderMis(); if (!S.mis && !S.misLoading) loadMis(); }
  if (n === 'health') renderHealth();
  if (n === 'alerts') renderAlerts();
  if (n === 'replay') renderReplay();
  if (n === 'tests') { renderTests(); if (!S.tests && !S.testsLoading) loadTests(); }
  if (n === 'live') { buildLive(); updateLive(); }
  if (n === 'extra') initExtra();
  if (n === 'fuel') drawFuel();
  if (n === 'mpg') renderMpg();
}

// ---------------------------------------------------------------- overlays
function alertBox(o) {
  $('#al-t').textContent = o.title; $('#al-m').textContent = o.msg || '';
  const ok = $('#al-ok'), no = $('#al-no'), acts = $('#al-acts');
  ok.textContent = o.ok || 'OK'; ok.className = o.dest ? 'dest' : 'bold';
  no.style.display = o.cancel === false ? 'none' : ''; acts.classList.toggle('one', o.cancel === false);
  no.textContent = o.cancel || 'Cancel';
  const sc = $('#alertscrim'); sc.classList.add('on');
  const close = () => sc.classList.remove('on');
  no.onclick = () => { close(); if (o.onCancel) o.onCancel(); };
  ok.onclick = () => { close(); if (o.onOk) o.onOk(); };   // synchronous: keeps the tap gesture for Bluetooth
}
function openSheet(title, html) { S.sheetCode = null; $('#sh-t').textContent = title; $('#sh-b').innerHTML = html; $('#sheetscrim').classList.add('on'); $('#sheet').classList.add('on'); document.body.classList.add('sheeton'); }
function closeSheet() { S.sheetCode = null; $('#sheetscrim').classList.remove('on'); $('#sheet').classList.remove('on'); document.body.classList.remove('sheeton'); }

// ---- gestures: swipe from the left edge to go back, drag a sheet down to close it
const SW = { kind: null, block: 0 };
const swNow = () => (window.performance ? performance.now() : Date.now());
function swTrack(p) { const t = swNow(); if (SW.lt !== undefined && t > SW.lt) SW.v = (p - SW.lp) / (t - SW.lt); SW.lp = p; SW.lt = t; }
document.addEventListener('pointerdown', (e) => {
  if (e.button) return;
  const sheetOn = $('#sheet').classList.contains('on'), r = $('#app').getBoundingClientRect();
  if (!sheetOn && !$('#alertscrim').classList.contains('on') && S.stack.length > 1 && e.clientX - r.left <= 20) {
    Object.assign(SW, { kind: 'back', x0: e.clientX, y0: e.clientY, d: 0, v: 0, lt: undefined, moved: false, w: r.width || window.innerWidth || 390,
      cur: view(top()), prev: view(S.stack[S.stack.length - 2]) });
    swTrack(e.clientX); return;
  }
  if (sheetOn && e.target.closest('#sheet .grab, #sheet .sh') && !e.target.closest('button')) {
    Object.assign(SW, { kind: 'sheet', y0: e.clientY, d: 0, v: 0, lt: undefined, moved: false, h: $('#sheet').offsetHeight || (window.innerHeight || 800) * 0.86 });
    swTrack(e.clientY);
  }
});
document.addEventListener('pointermove', (e) => {
  if (!SW.kind) return;
  if (SW.kind === 'back') {
    const dx = Math.max(0, e.clientX - SW.x0);
    if (!SW.moved) { if (Math.abs(e.clientY - SW.y0) > 12 && dx < 12) { SW.kind = null; return; } if (dx < 8) return; SW.moved = true; }
    SW.d = dx; swTrack(e.clientX);
    const f = Math.min(1, dx / SW.w);
    SW.cur.style.transition = 'none'; SW.cur.style.transform = 'translateX(' + dx + 'px)';
    SW.prev.style.transition = 'none'; SW.prev.style.transform = 'translateX(' + (-28 * (1 - f)) + '%)'; SW.prev.style.filter = 'brightness(' + (0.6 + 0.4 * f) + ')';
  } else {
    const dy = Math.max(0, e.clientY - SW.y0);
    if (!SW.moved) { if (dy < 6) return; SW.moved = true; }
    SW.d = dy; swTrack(e.clientY);
    const sh = $('#sheet'); sh.style.transition = 'none'; sh.style.transform = 'translateY(' + dy + 'px)';
    $('#sheetscrim').style.opacity = String(Math.max(0, 1 - dy / SW.h));
  }
});
function swEnd() {
  const k = SW.kind; SW.kind = null;
  if (!k || !SW.moved) return;
  SW.block = Date.now() + 350;   // the release mustn't also count as a tap
  if (k === 'back') {
    const go = SW.d > SW.w * 0.35 || SW.v > 0.5;
    [SW.cur, SW.prev].forEach((v) => { v.style.transition = ''; v.style.transform = ''; v.style.filter = ''; });
    if (go) pop();
  } else {
    const go = SW.d > SW.h * 0.25 || SW.v > 0.5, sh = $('#sheet');
    $('#sheetscrim').style.opacity = '';
    if (go) {   // dragged far enough: it fades out where it is, then resets
      sh.style.transition = 'opacity .22s ease-out, visibility 0s linear .22s'; closeSheet();
      setTimeout(() => { if (!sh.classList.contains('on')) { sh.style.transition = ''; sh.style.transform = ''; } }, 260);
    } else { sh.style.transition = ''; sh.style.transform = ''; }
  }
}
document.addEventListener('pointerup', swEnd);
document.addEventListener('pointercancel', () => {
  if (SW.kind === 'back' && SW.moved) [SW.cur, SW.prev].forEach((v) => { v.style.transition = ''; v.style.transform = ''; v.style.filter = ''; });
  if (SW.kind === 'sheet' && SW.moved) { const sh = $('#sheet'); sh.style.transition = ''; sh.style.transform = ''; $('#sheetscrim').style.opacity = ''; }
  SW.kind = null;
});
document.addEventListener('click', (e) => { if (Date.now() < SW.block) { e.stopPropagation(); e.preventDefault(); } }, true);
let hudT;
function hud(txt, icon) {
  $('#hudtxt').textContent = txt; $('#hudic').innerHTML = '<use href="#' + (icon || 'i-check') + '"/>';
  const h = $('#hud'); h.classList.add('on'); clearTimeout(hudT); hudT = setTimeout(() => h.classList.remove('on'), 1500);
}

// ---------------------------------------------------------------- segmented controls
function segSet(seg, val) {
  const btns = $$('[data-seg="' + seg + '"] button'), ind = $('[data-seg="' + seg + '"] .ind');
  if (!ind) return;
  let idx = 0;
  btns.forEach((b, i) => { const on = b.dataset.val === val; b.classList.toggle('on', on); if (on) idx = i; });
  ind.style.width = 'calc((100% - 4px) / ' + btns.length + ')';
  ind.style.transform = 'translateX(' + idx * 100 + '%)';
}
function onSeg(seg, val) {
  segSet(seg, val);
  haptic('selection');
  if (['live', 'mis', 'mpg'].includes(seg)) store.set('seg.' + seg, val);   // remembered for next launch
  if (seg === 'svcview') { S.svcView = val; renderService(); }
  if (seg === 'trips') { S.tripSeg = val; store.set('seg.trips', val); renderLog(); }
  if (seg === 'live') { S.liveMode = val; ['gauges', 'list', 'graph'].forEach((m) => $('#p-' + m).classList.toggle('on', m === val)); updateLive(); }
  if (seg === 'mis') { S.misMode = val; renderMis(); }
  if (seg === 'gwin') { S.gWin = +val; store.set('graph.win', val); GL.cur = null; drawGraph(true); }
  if (seg === 'alop' && AL.edit) AL.edit.op = val;
  if (seg === 'mpg') { S.mpgMode = val; renderMpg(); }
  if (seg === 'body' && VEH) { VEH.body = val; VEH.bodyUser = val; saveVeh(VEH); const pv = $('.vprev'); if (pv) pv.innerHTML = heroArt(''); renderHome(); }
  if (seg === 'theme') { S.theme = val; store.set('theme', val); applyTheme(); }
  if (seg === 'temp') { S.tempU = val; store.set('tempU', val); liveBuilt = ''; buildLive(); refreshAll(); }
  if (seg === 'speedu') { S.speedU = val; store.set('speedU', val); liveBuilt = ''; buildLive(); refreshAll(); }
}
if (window.T3) T3.onSnap = () => { renderDiag(); renderService(); renderLog(); };
function applyTheme() {
  document.documentElement.dataset.theme = S.theme;
  if (window.T3) T3.theme(S.theme !== 'light');
  if (NativeTransport.available()) { try { nativePost({ op: 'theme', value: S.theme }); } catch (e) { /* ignore */ } }
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = S.theme === 'dark' ? '#000000' : '#F2F2F7';
}

// ---------------------------------------------------------------- connection
function vehicleName() { return VEH ? vehTitle(VEH) : (B ? 'Vehicle' : 'No vehicle'); }
async function connect(demo) {
  if (S.mode !== 'off') return;
  const b = demo ? new DemoBackend() : new RealBackend();
  S.pending = b;
  S.mode = 'connecting'; S.status = demo ? 'Starting demo...' : NativeTransport.available() ? 'Looking for adapters...' : 'Choose your adapter...'; renderHome();
  try {
    await b.connect((s) => { if (S.pending === b) { S.status = s; renderHome(); } });
    if (S.pending !== b) { try { b.disconnect(); } catch (e) { /* ignore */ } return; }
  } catch (err) {
    if (S.pending === b && G.shown) renderGarage();
    if (S.pending !== b) return;
    S.pending = null;
    S.mode = 'off'; S.status = '';
    try { b.disconnect(); } catch (e) { /* ignore */ }
    renderHome();
    if (err && (err.name === 'NotFoundError' || /cancel/i.test(err.message))) return;
    alertBox({ title: 'Couldn’t connect', msg: (err && err.message) || String(err), cancel: false });
    return;
  }
  S.pending = null;
  B = b; S.status = 'Identifying your vehicle...';
  S.makeKey = makeFromVIN(B.vin) || store.get('make', null);
  resetData();
  if (!demo && B.adapterName) store.set('adapter', B.adapterName);
  if (B.vin) {
    if (demo) { G.before = S.car; VEH = Object.assign(loadVeh('demo') || basicVeh(B.vin, 'demo'), { id: 'demo' }); }
    else { store.set('lastVin', B.vin); const id = garageClaim(B.vin); VEH = loadVeh(id) || basicVeh(B.vin, id); VEH.id = id; saveVeh(VEH); useCar(id, true); }
    loadFuel(carId(VEH));
    // Wait briefly for the exact model (cached after the first time) so the right vehicle shows.
    const look = lookupVehicle(B.vin, carId(VEH)).then(ensurePhotos);
    const v = await Promise.race([look, sleep(2500).then(() => null)]);
    if (v) VEH = Object.assign(v, demo ? { id: 'demo' } : {});
    else look.then((x) => { if (x && B && x.vin === B.vin) { VEH = Object.assign(x, S.mode === 'demo' ? { id: 'demo' } : {}); renderHome(); renderGarage(); } });
  } else if (!VEH) { loadFuel('none'); }
  hlLoad(carId(VEH));
  if (G.shown && (demo || store.get('autoOpen', '1') === '1')) hideGarage();
  S.mode = demo ? 'demo' : 'live';
  hlStart();
  S.arrive = true; S.arriveUntil = Date.now() + 2600;
  renderHome();
  S.arrive = false;
  hud(demo ? 'Demo running' : 'Connected', demo ? 'i-gauge' : 'i-check');
  pollLoop();
  loadEngine();
  keepAwake();
  if (S.mode === 'live') setTimeout(odoCheck, 4000);
  if (NAT.on && S.mode === 'live') { try { nativePost({ op: 'trip', action: 'state' }); } catch (e) { /* ignore */ } }   // show the app's trip right away
}
function resetData() {
  S.codes = null; S.ff = null; S.ready = null; S.mis = null; S.tests = null; S.scan = { state: 'intro', results: [], i: 0, n: 0, name: '' }; S.selMod = null; S.extra = [];
  Object.keys(D).forEach((k) => { delete D[k]; });
  if (S.mode === 'live') { Object.keys(H).forEach((k) => { delete H[k]; }); Object.keys(HT).forEach((k) => { delete HT[k]; }); }
  AL.st = {}; AL.snaps = []; alBar();
}
function disconnect() {
  lgEnd();
  if (F.trip) saveFuel();
  hlFinish(false, true);
  if (B) B.disconnect();
  const wasDemo = S.mode === 'demo';
  B = null; S.mode = 'off'; S.rec = false; resetData();
  if (wasDemo) { const id = G.before; G.before = null; if (id) useCar(id); else { VEH = null; loadFuel('none'); hlLoad('none'); } }
  goHome(); renderHome(); closeSheet(); keepAwake();
}
function onDisconnected() {
  if (S.mode !== 'live') return;
  if (B && B.canReconnect && B.canReconnect()) { reconnect(); return; }
  lgEnd();
  hlFinish(false, true);
  B = null; S.mode = 'off'; resetData(); goHome(); renderHome();
  alertBox({ title: 'Adapter disconnected', msg: 'The Bluetooth connection dropped. Check the adapter is plugged in, then connect again.', cancel: false });
}
function needConnection() {
  alertBox({ title: 'Not connected', msg: 'Plug the adapter in, turn the key on, then connect. Or try the demo.', cancel: 'Try Demo', ok: 'Connect',
    onOk: () => connect(false), onCancel: () => connect(true) });
}

// Long operations pause live polling so they have the adapter to themselves.
// Jobs also take turns with each other: a background check must never land in the middle of a module scan.
let jobQ = Promise.resolve();
async function job(fn) {
  S.busy++;
  const run = jobQ.then(async () => { while (S.inRead) await sleep(20); return fn(); });
  jobQ = run.catch(() => {});
  try { return await run; }
  finally { S.busy--; }
}

// ---------------------------------------------------------------- polling
let polling = false;
function fuelKeys() {
  if (!B) return [];
  if (B.supported('maf')) return ['maf', 'speed'];
  return ['map', 'rpm', 'iat', 'speed'].filter((k) => B.supported(k));
}
function pollKeys() {
  const k = basePollKeys();
  if (k === 'extra') return k;
  const out = k.concat(fuelKeys().filter((x) => !k.includes(x)));
  lgPollKeys().forEach((x) => { if (!out.includes(x)) out.push(x); });
  hlPollKeys().forEach((x) => { if (!out.includes(x)) out.push(x); });
  alPollKeys().forEach((x) => { if (!out.includes(x)) out.push(x); });
  return out;
}
function basePollKeys() {
  const t = top();
  if (t === 'live') {
    if (S.liveMode === 'gauges') return GAUGES;
    if (S.liveMode === 'graph') return S.graphKeys.filter((k) => k !== 'atf');
    return PIDS.map((p) => p.k);
  }
  if (t === 'fuel') return ['stft1', 'ltft1', 'stft2', 'ltft2'];
  if (t === 'home') return ['rpm', 'speed', 'cool', 'volt'];
  if (t === 'livetab') return ['rpm', 'speed', 'cool', 'volt', 'stft1', 'ltft1'];
  if (t === 'extra') return 'extra';
  return ['volt'];
}
async function pollLoop() {
  if (polling) return; polling = true;
  while (S.mode === 'live' || S.mode === 'demo') {
    if (S.busy) { await sleep(80); continue; }
    const keys = pollKeys();
    let did = 0;
    if (keys === 'extra') {
      for (let i = 0; i < S.extra.length; i++) {
        const x = S.extra[i];
        if (S.busy || top() !== 'extra' || !B || x.state === 2) continue;
        S.inRead = true;
        let v = null;
        try { v = await B.readExtra(x.p); } finally { S.inRead = false; }
        if (v !== null && v !== undefined) { x.v = v; x.state = 1; x.fails = 0; x.h.push(v); if (x.h.length > 80) x.h.shift(); }
        else if (++x.fails >= 2) x.state = 2;
        did++;
        if (top() === 'extra') drawExtra();
      }
    } else {
      for (const k of keys) {
        if (S.busy || !B || (S.mode !== 'live' && S.mode !== 'demo')) break;
        if (!B.supported(k)) continue;
        S.inRead = true;
        let v = null;
        try { v = await B.readPid(k); } catch (e) { v = null; } finally { S.inRead = false; }
        if (S.mode === 'live' && v !== null && v !== undefined) { D[k] = v; pushH(k, v); hlFeed(k, v); alCheck(k, v); }
        did++;
      }
      await alReadAtf();
      if (S.mode === 'live') updateAll();
    }
    await sleep(did ? (S.mode === 'demo' ? 150 : 5) : 300);
  }
  polling = false;
}

// ---------------------------------------------------------------- vehicle identity & artwork
// (inserted into app.js; shares its scope: S, D, H, B, store, esc, $, $$, etc.)
const PAINTS = [['Silver', '#B8BCC2'], ['White', '#EDEDED'], ['Black', '#2A2B30'], ['Gray', '#6E7178'], ['Red', '#C21F32'],
  ['Blue', '#2457B5'], ['Green', '#2F6B45'], ['Tan', '#B69C74'], ['Orange', '#E8731C']];
const BODY_STYLES = [['truck', 'Pickup'], ['suv', 'SUV'], ['sedan', 'Car'], ['van', 'Van']];
let VEH = null;            // current vehicle {vin, make, model, year, body, disp, paint, ...}
let fetchSeq = 0;
const fetchWait = {};
window.__nativeFetch = (id, text) => { const w = fetchWait[id]; if (w) { delete fetchWait[id]; w(text); } };

// JSON GET. Inside the iPhone app the request goes through Swift (no browser CORS limits).
function getJSON(url, ms) {
  ms = ms || 8000;
  if (NativeTransport.available()) {
    return new Promise((res, rej) => {
      const id = 'f' + (++fetchSeq);
      const t = setTimeout(() => { delete fetchWait[id]; rej(new Error('timeout')); }, ms);
      fetchWait[id] = (text) => { clearTimeout(t); try { res(JSON.parse(text)); } catch (e) { rej(e); } };
      nativePost({ op: 'fetch', id, url });
    });
  }
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = setTimeout(() => { if (ctl) ctl.abort(); }, ms);
  return fetch(url, ctl ? { signal: ctl.signal } : {}).then((r) => r.json()).finally(() => clearTimeout(t));
}

const vehKey = (id) => 'veh.' + (id || 'none');
const carId = (v) => (v ? v.id || v.vin || 'none' : 'none');
function loadVeh(id) { try { const v = JSON.parse(store.get(vehKey(id), 'null')); if (v && !v.id) v.id = id; return v; } catch (e) { return null; } }
function saveVeh(v) { if (v && v.id !== 'demo') store.set(vehKey(carId(v)), JSON.stringify(v)); }
const titleCase = (s) => String(s || '').toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(Bmw|Gmc|Ram|Mg|Byd)\b/g, (m) => m.toUpperCase());
function bodyFromClass(c) {
  c = (c || '').toLowerCase();
  if (/pickup/.test(c)) return 'truck';
  if (/sport utility|suv|multi-purpose|crossover/.test(c)) return 'suv';
  if (/van/.test(c)) return 'van';
  return 'sedan';
}
function basicVeh(vin, id) {
  const mk = vin ? makeFromVIN(vin) : null;
  return { id: id || vin, vin: vin || '', make: mk ? VEHICLE_DB[mk].name.split(' /')[0] : '', model: '', year: (vin && modelYear(vin)) || '', body: 'truck', disp: null, paint: '#B8BCC2', src: vin ? 'vin' : 'hand' };
}
// Exact year/make/model/body from the free NHTSA VIN decoder; cached per VIN.
async function lookupVehicle(vin, id) {
  if (!vin) return null;
  let v = loadVeh(id || vin) || basicVeh(vin, id);
  if (S.mode === 'demo' || (S.pending && S.pending instanceof DemoBackend)) v.id = 'demo';
  if (v.src !== 'nhtsa') {
    try {
      const j = await getJSON('https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/' + encodeURIComponent(vin) + '?format=json');
      const x = j && j.Results && j.Results[0];
      if (x && x.Make) {
        Object.assign(v, {
          make: titleCase(x.Make), model: x.Model || v.model, year: +x.ModelYear || v.year, bodyClass: x.BodyClass || '',
          body: v.bodyUser || bodyFromClass(x.BodyClass), disp: parseFloat(x.DisplacementL) || v.disp, cyl: +x.EngineCylinders || null,
          fuelType: x.FuelTypePrimary || '', drive: x.DriveType || '', trim: x.Trim || '', src: 'nhtsa',
        });
      }
    } catch (e) { /* offline - keep the VIN-based basics */ }
  }
  saveVeh(v);
  return v;
}

// Real photos of the exact model: NHTSA studio shots (public domain, mostly 2011+),
// then freely licensed photos from Wikimedia Commons (credited on screen).
function scorePhoto(title, ii, v) {
  const t = title.toLowerCase().replace(/^file:/, ''), model = String(v.model || '').toLowerCase().split(/\s+/)[0];
  if (!ii || !ii.thumburl || !model || !t.includes(model)) return 0;
  if (/\.(svg|gif|pdf|tiff?|webm|ogv|png)$/.test(t)) return 0;
  if (/\b(interior|engine|dashboard|badge|logo|emblem|wheels?|rims?|seats?|cockpit|tail ?lights?|headlights?|lamps?|grilles?|steering|trunk|cargo|toys?|model car|diecast|die-cast|lego|crash(ed)?|wreck(ed)?|damaged?|accident|burn(ed|t)?|rust(y)?|police|ambulance|fire|taxi|racing|race|rally|drift|parts|brochure)\b/.test(t)) return 0;
  let s = 1;
  const y = +v.year;
  if (y && t.includes(String(y))) s += 5;
  const r = t.match(/((?:19|20)\d{2})\s*[–-]\s*((?:19|20)?\d{2})/);
  if (r && y) { const a = +r[1], b = +(r[2].length === 2 ? r[1].slice(0, 2) + r[2] : r[2]); if (y >= a && y <= b) s += 4; }
  const years = (t.match(/\b(?:19|20)\d{2}\b/g) || []).map(Number);
  if (y && years.length && !r && years.every((x) => Math.abs(x - y) > 3)) s -= 4;
  if (/front|3\/4|three.quarter/.test(t)) s += 2;
  if (/\brear\b|\bback\b/.test(t)) s -= 1;
  if (ii.width && ii.height) s += ii.width > ii.height * 1.2 ? 2 : -3;
  if (/nhtsa/.test(t)) s += 1;
  return s;
}
const stripTags = (h) => String(h || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
async function findStockPhotos(v) {
  const out = [];
  if (!v || !v.make || !v.model || !v.year) return out;
  try {
    const list = await getJSON('https://api.nhtsa.gov/SafetyRatings/modelyear/' + v.year + '/make/' + encodeURIComponent(v.make) + '/model/' + encodeURIComponent(v.model));
    const rows = (list && (list.Results || list)) || [];
    const ids = (Array.isArray(rows) ? rows : []).slice(0, 4).map((r) => r.VehicleId).filter(Boolean);
    for (const id of ids) {
      const d = await getJSON('https://api.nhtsa.gov/SafetyRatings/VehicleId/' + id);
      const r = d && d.Results && d.Results[0];
      if (r && r.VehiclePicture && !out.some((o) => o.url === r.VehiclePicture)) out.push({ url: r.VehiclePicture, credit: 'Photo: NHTSA (public domain)', title: r.VehicleDescription || '' });
    }
  } catch (e) { /* none */ }
  try {
    const q = v.year + ' ' + v.make + ' ' + v.model;
    const j = await getJSON('https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=40&gsrsearch=' +
      encodeURIComponent(q) + '&prop=imageinfo&iiprop=url%7Cextmetadata%7Csize&iiurlwidth=1000');
    const pages = Object.values((j && j.query && j.query.pages) || {});
    pages.map((p) => ({ p, ii: p.imageinfo && p.imageinfo[0] })).map((x) => Object.assign(x, { s: scorePhoto(x.p.title, x.ii, v) }))
      .filter((x) => x.s > 1).sort((a, b) => b.s - a.s).slice(0, 8).forEach((x) => {
        const m = x.ii.extmetadata || {}, artist = stripTags(m.Artist && m.Artist.value).slice(0, 48), lic = stripTags(m.LicenseShortName && m.LicenseShortName.value);
        out.push({ url: x.ii.thumburl, credit: 'Photo: ' + (artist || 'Wikimedia Commons') + (lic ? ' · ' + lic : '') + ' · Wikimedia Commons', title: x.p.title.replace(/^File:/, '').replace(/\.[a-z]+$/i, '') });
      });
  } catch (e) { /* offline */ }
  return out;
}
async function ensurePhotos(v) {
  if (!v || v.photos || v.src !== 'nhtsa') return v;
  const ph = await findStockPhotos(v);
  v.photos = ph; v.photoIdx = ph.length ? 0 : -1; saveVeh(v);
  return v;
}
window.__heroImgFail = (img) => {
  if (VEH && VEH.photos && VEH.photoIdx >= 0) { VEH.photos.splice(VEH.photoIdx, 1); VEH.photoIdx = VEH.photos.length ? 0 : -1; saveVeh(VEH); }
  const wrap = img.closest('.stage, .vprev');
  if (wrap) { wrap.classList.remove('photo'); wrap.innerHTML = carSVG(VEH ? VEH.body : 'sedan', VEH ? VEH.paint : '#8E8E93', 'on'); }
};
function vehTitle(v) {
  if (!v) return 'Vehicle';
  return [v.year, v.make, v.model].filter(Boolean).join(' ') || carNick(v);
}
// Short name shown as the big title (Tacoma, Montero). You can rename it in Edit Vehicle.
function carNick(v) {
  if (!v) return 'Scanner';
  const saved = v.nick || store.get('vname.' + carId(v), '');
  if (saved) return saved;
  const m = String(v.model || '').split(/[\s/]+/)[0];
  return m || v.make || 'Vehicle';
}
const carFull = (v) => (v ? [v.year, v.make, v.model].filter(Boolean).join(' ') + (v.disp ? ' ' + (+v.disp).toFixed(1) : '') : '');
function vehSub(v) {
  if (!v) return '';
  return [v.disp ? v.disp.toFixed(1) + 'L' + (v.cyl ? ' V' + v.cyl : '') : '', v.drive, v.bodyClass].filter(Boolean).join(' · ');
}
const photoKey = (vin) => 'photo.' + (vin || 'none');

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255];
  const t = f < 0 ? 0 : 255, p = Math.abs(f);
  return '#' + c.map((x) => Math.round((t - x) * p + x).toString(16).padStart(2, '0')).join('');
}

// Original side-view illustrations by body style (not any brand's design).
const CAR_SHAPES = {
  truck: { body: 'M18,128 L18,80 Q18,76 22,76 L188,76 L196,40 Q198,32 208,32 L268,32 Q280,32 288,42 L308,72 L370,78 Q388,80 391,96 L392,120 Q392,128 384,128 Z',
    glass: ['M204,40 L264,40 Q272,40 277,47 L294,70 L200,70 Z'], pillars: [[238, 38, 7, 34]], seams: [[188, 78, 188, 124], [196, 74, 196, 124], [298, 74, 298, 124]],
    wheels: [92, 316], wy: 128, head: [380, 90], headPath: 'M376,84 L391,86 L391,95 L374,92 Z', tail: [18, 82, 6, 16], handles: [[264, 82]], line: 96 },
  suv: { body: 'M20,128 L20,40 Q20,22 40,22 L268,22 Q281,22 290,31 L322,64 L372,71 Q390,75 392,92 L392,120 Q392,128 384,128 Z',
    glass: ['M34,32 L100,32 L100,60 L34,60 Z', 'M108,32 L266,32 Q276,32 283,39 L304,60 L108,60 Z'], pillars: [[196, 30, 7, 32], [250, 30, 7, 32]],
    seams: [[200, 64, 200, 122], [306, 66, 306, 122], [104, 62, 104, 122]], wheels: [96, 306], wy: 128, head: [384, 87], headPath: 'M378,81 L392,85 L392,94 L376,91 Z',
    tail: [20, 50, 6, 20], handles: [[170, 72], [270, 72]], line: 88 },
  sedan: { body: 'M16,126 L18,96 Q20,84 40,82 L108,74 L148,46 Q156,40 170,40 L252,40 Q266,40 276,50 L306,74 L366,80 Q388,84 390,100 L390,120 Q390,126 382,126 Z',
    glass: ['M158,48 L250,48 Q260,48 268,56 L290,74 L124,76 L150,54 Q154,48 158,48 Z'], pillars: [[208, 46, 7, 32]],
    seams: [[212, 78, 212, 120], [296, 78, 296, 120], [128, 80, 128, 120]], wheels: [96, 306], wy: 126, head: [382, 93], headPath: 'M374,88 L390,90 L390,98 L372,96 Z',
    tail: [16, 92, 6, 12], handles: [[176, 86], [256, 86]], line: 100 },
  van: { body: 'M18,128 L18,40 Q18,24 34,24 L250,24 Q266,24 278,36 L330,76 L374,82 Q390,86 392,100 L392,120 Q392,128 384,128 Z',
    glass: ['M30,34 L120,34 L120,64 L30,64 Z', 'M128,34 L210,34 L210,64 L128,64 Z', 'M218,34 L256,34 Q264,34 270,40 L300,64 L218,64 Z'], pillars: [],
    seams: [[214, 68, 214, 124], [310, 72, 310, 124]], wheels: [92, 312], wy: 128, head: [384, 96], headPath: 'M376,90 L392,92 L392,101 L374,98 Z',
    tail: [18, 70, 6, 20], handles: [[234, 82]], line: 104 },
};
function carSVG(body, paint, cls) {
  const s = CAR_SHAPES[body] || CAR_SHAPES.sedan, id = 'c' + Math.random().toString(36).slice(2, 8), wy = s.wy;
  paint = paint || '#B8BCC2';
  const hi = shade(paint, 0.3), lo = shade(paint, -0.35), well = shade(paint, -0.72);
  let g = '<svg class="carsvg ' + (cls || '') + '" viewBox="0 0 400 170" role="img" aria-label="Vehicle illustration"><defs>' +
    '<linearGradient id="' + id + 'b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + hi + '"/><stop offset=".5" stop-color="' + paint + '"/><stop offset="1" stop-color="' + lo + '"/></linearGradient>' +
    '<linearGradient id="' + id + 'g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a6878"/><stop offset="1" stop-color="#11161c"/></linearGradient>' +
    '<linearGradient id="' + id + 'r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9dbde"/><stop offset="1" stop-color="#7b7f86"/></linearGradient>' +
    '<radialGradient id="' + id + 's"><stop offset="0" stop-color="#000" stop-opacity=".6"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>' +
    '<radialGradient id="' + id + 'h"><stop offset="0" stop-color="#FFF7D6" stop-opacity="1"/><stop offset="1" stop-color="#FFF7D6" stop-opacity="0"/></radialGradient>' +
    '<clipPath id="' + id + 'c"><path d="' + s.body + '"/></clipPath></defs>' +
    '<ellipse cx="205" cy="' + (wy + 28) + '" rx="195" ry="13" fill="url(#' + id + 's)"/>' +
    '<path d="' + s.body + '" fill="url(#' + id + 'b)"/>';
  s.glass.forEach((p) => { g += '<path d="' + p + '" fill="url(#' + id + 'g)"/>'; });
  s.pillars.forEach((p) => { g += '<rect x="' + p[0] + '" y="' + p[1] + '" width="' + p[2] + '" height="' + p[3] + '" fill="' + paint + '"/>'; });
  g += '<line x1="30" x2="378" y1="' + s.line + '" y2="' + s.line + '" stroke="#fff" stroke-opacity=".16" stroke-width="2"/>';
  s.seams.forEach((p) => { g += '<line x1="' + p[0] + '" y1="' + p[1] + '" x2="' + p[2] + '" y2="' + p[3] + '" stroke="#000" stroke-opacity=".22" stroke-width="1.5"/>'; });
  s.handles.forEach((p) => { g += '<rect x="' + p[0] + '" y="' + p[1] + '" width="14" height="4" rx="2" fill="#000" fill-opacity=".3"/>'; });
  g += '<path d="' + s.headPath + '" fill="#FFF3C4"/><rect x="' + s.tail[0] + '" y="' + s.tail[1] + '" width="' + s.tail[2] + '" height="' + s.tail[3] + '" rx="2" fill="#E0302A"/>';
  g += '<g clip-path="url(#' + id + 'c)">' + s.wheels.map((x) => '<circle cx="' + x + '" cy="' + wy + '" r="35" fill="' + well + '"/>').join('') + '</g>';
  s.wheels.forEach((x) => {
    g += '<circle cx="' + x + '" cy="' + wy + '" r="30" fill="#17171a"/>' +
      '<circle cx="' + x + '" cy="' + wy + '" r="19" fill="url(#' + id + 'r)"/><circle cx="' + x + '" cy="' + wy + '" r="19" fill="none" stroke="#000" stroke-opacity=".25" stroke-width="2"/>';
    for (let k = 0; k < 5; k++) { const a = (k * 72 - 90) * Math.PI / 180; g += '<line x1="' + x + '" y1="' + wy + '" x2="' + (x + 16 * Math.cos(a)).toFixed(1) + '" y2="' + (wy + 16 * Math.sin(a)).toFixed(1) + '" stroke="#5d6168" stroke-width="3" stroke-linecap="round"/>'; }
    g += '<circle cx="' + x + '" cy="' + wy + '" r="5.5" fill="#3a3a3c"/>';
  });
  g += '<ellipse class="glow" cx="' + s.head[0] + '" cy="' + s.head[1] + '" rx="34" ry="20" fill="url(#' + id + 'h)" opacity="0"/></svg>';
  return g;
}

function heroPhoto(v) {
  v = v === undefined ? VEH : v;
  const own = v ? store.get(photoKey(carId(v)), '') : '';
  if (own && !(v && v.useOwn === false)) return { url: own, credit: '' };
  if (v && v.photos && v.photoIdx >= 0 && v.photos[v.photoIdx]) return v.photos[v.photoIdx];
  return null;
}
function heroArt(cls, v) {
  const sid = (v || VEH) && carId(v || VEH), sn = sid && window.T3 ? T3.snap(sid) : '';
  if (sn) return '<img class="carphoto snap ' + cls + '" src="' + sn + '" alt="' + esc(carNick(v || VEH)) + '">';
  v = v === undefined ? VEH : v;
  const ph = heroPhoto(v);
  if (ph) return '<img class="carphoto ' + (cls || '') + '" src="' + esc(ph.url) + '" alt="' + esc(v ? vehTitle(v) : 'Your vehicle') + '"' + (v === VEH ? ' onerror="__heroImgFail(this)"' : '') + '>' +
    (ph.credit ? '<span class="credit">' + esc(ph.credit) + '</span>' : '');
  return carSVG(v ? v.body : 'truck', v ? v.paint : '#8E8E93', cls);
}

function vehicleSheet() {
  if (!VEH) { hud('Pick a car in the Garage', 'i-info'); return; }
  const v = VEH, own = store.get(photoKey(carId(v)), ''), photos = v.photos || [];
  const sel = own && v.useOwn !== false ? 'own' : v.photoIdx >= 0 && photos[v.photoIdx] ? v.photoIdx : 'art';
  const tile = (key, inner, label) => '<button class="ptile tap' + (String(sel) === String(key) ? ' on' : '') + '" data-act="choosePic" data-k="' + key + '" aria-label="' + esc(label) + '">' + inner + '</button>';
  let tiles = '';
  if (own) tiles += tile('own', '<img src="' + own + '" alt="">', 'Your photo');
  photos.forEach((p, i) => { tiles += tile(i, '<img src="' + esc(p.url) + '" alt="" loading="lazy">', p.title || 'Photo ' + (i + 1)); });
  tiles += tile('art', carSVG(v.body, v.paint, ''), 'Illustration');
  const sw = PAINTS.map((p) => '<button class="swatch tap' + (p[1] === v.paint ? ' on' : '') + '" data-act="setPaint" data-c="' + p[1] + '" aria-label="' + p[0] + '" style="background:' + p[1] + '"></button>').join('');
  const searching = v.photos === undefined && v.src === 'nhtsa';
  const F_ = (id, label, val, ph, type) => '<div class="row"><span class="grow">' + label + '</span><input type="' + (type || 'text') + '" ' + (type === 'number' ? 'inputmode="decimal" ' : '') + 'id="' + id + '" value="' + esc(val === null || val === undefined ? '' : val) + '" placeholder="' + esc(ph || '') + '" aria-label="' + label + '"></div>';
  openSheet('Edit Vehicle',
    '<div class="vprev' + (sel === 'art' ? '' : ' photo') + '">' + heroArt('') + '</div>' +
    '<div class="ptiles">' + tiles + '</div>' +
    (searching ? '<p class="foot">Looking for photos of your model…</p>' : '') +
    '<div class="group"><button class="row tap act" data-act="pickPhoto"><span class="grow">' + (own ? 'Replace my photo' : 'Use my own photo') + '</span></button>' +
    (own ? '<button class="row tap dest" data-act="removePhoto"><span class="grow">Remove my photo</span></button>' : '') + '</div>' +
    '<div class="cap">3D model</div><div class="group">' + (window.T3 && T3.has(carId(v))
      ? '<div class="row"><svg class="ic rowic"><use href="#i-orbit"/></svg><span class="grow">On Home, drag sideways to turn it</span></div><button class="row tap act" data-act="pick3D"><span class="grow">Replace 3D model</span></button><button class="row tap dest" data-act="remove3D"><span class="grow">Remove 3D model</span></button>'
      : '<button class="row tap act" data-act="pick3D"><span class="grow">Add 3D model</span></button>') + '</div>' +
    '<p class="foot">A Scanner model file (.scannermodel). It stays on this phone.</p>' +
    (sel === 'art' ? '<div class="swatches">' + sw + '</div>' +
      '<div class="seg" data-seg="body"><span class="ind"></span>' + BODY_STYLES.map((b) => '<button data-val="' + b[0] + '">' + b[1] + '</button>').join('') + '</div>' : '') +
    '<div class="cap">Details</div><div class="group">' +
    F_('vname', 'Name', carNick(v), 'Tacoma') + F_('v-year', 'Year', v.year, '2007', 'number') + F_('v-make', 'Make', v.make, 'Toyota') + F_('v-model', 'Model', v.model, 'Tacoma') +
    F_('vdisp', 'Engine (L)', v.disp, '4.0', 'number') + F_('v-vin', 'VIN', v.vin, '17 characters') + F_('v-plate', 'Plate', v.plate, 'Add') + F_('v-color', 'Color', v.color, 'Add') +
    F_('v-tires', 'Tires', v.tires, 'Add size') + F_('v-oil', 'Oil', v.oil, '5W-30') + '</div>' +
    (v.vin ? '<div class="group"><button class="row tap act" data-act="vinLookup"><span class="grow">Fill in from VIN</span></button></div>' : '') +
    '<div class="cap">Mileage</div><div class="group">' + F_('v-odo', 'Odometer (mi)', odoNow(v), 'Add', 'number') + '</div>' +
    '<p class="foot">Your number plus the miles the app counts on drives. Fill-ups and service visits update it.</p>' +
    (store.get('adapter', '') && v.vin ? '<div class="group"><div class="row"><span class="grow">Adapter</span><span class="val">' + esc(store.get('adapter', '')) + '</span></div></div>' : '') +
    (v.id !== 'demo' ? '<button class="btn danger tap" data-act="removeCar">Remove from Garage</button>' : ''));
  if (sel === 'art') segSet('body', v.body);
  const on = (id, f) => { const e = $('#' + id); if (e) e.addEventListener('change', () => { f(e.value.trim()); saveVeh(v); renderHome(); renderGarage(); }); };
  on('vname', (x) => { v.nick = x; store.set('vname.' + carId(v), x); });
  on('v-year', (x) => { v.year = parseInt(x, 10) || v.year; });
  on('v-make', (x) => { v.make = x; }); on('v-model', (x) => { v.model = x; });
  on('vdisp', (x) => { const d = parseFloat(x); v.disp = d > 0 && d < 10 ? d : v.disp; });
  on('v-vin', (x) => { const z = x.toUpperCase().replace(/[^A-Z0-9]/g, ''); if (!z || z.length === 17) v.vin = z; });
  on('v-plate', (x) => { v.plate = x; }); on('v-color', (x) => { v.color = x; }); on('v-tires', (x) => { v.tires = x; }); on('v-oil', (x) => { v.oil = x; });
  on('v-odo', (x) => { const n = parseInt(String(x).replace(/,/g, ''), 10); if (n > 0) setOdo(v, n, true); renderService(); });
  if (searching) ensurePhotos(v).then(() => { if ($('#sh-t').textContent === 'Edit Vehicle') vehicleSheet(); renderGarage(); });
}
function pickPhoto() {
  let inp = $('#photoin');
  if (!inp) {
    inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.id = 'photoin'; inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.addEventListener('change', () => {
      const f = inp.files && inp.files[0]; if (!f || !VEH) return;
      const img = new Image(), url = URL.createObjectURL(f);
      img.onload = () => {
        const max = 1100, k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        let data = c.toDataURL('image/jpeg', 0.82);
        if (data.length > 1500000) data = c.toDataURL('image/jpeg', 0.6);
        store.set(photoKey(carId(VEH)), data); VEH.useOwn = true; saveVeh(VEH);
        URL.revokeObjectURL(url); inp.value = '';
        vehicleSheet(); renderHome(); renderGarage(); hud('Photo saved');
      };
      img.onerror = () => { hud('Couldn’t read that photo', 'i-info'); };
      img.src = url;
    });
  }
  inp.click();
}

// A 3D model file from Files. It's checked, then kept in this phone's storage for this car only.
function pick3D() {
  if (!VEH || !window.T3) return;
  let inp = $('#modelin');
  if (!inp) {
    inp = document.createElement('input'); inp.type = 'file'; inp.id = 'modelin'; inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.addEventListener('change', async () => {
      const f = inp.files && inp.files[0]; inp.value = ''; if (!f || !VEH) return;
      hud('Adding 3D model…', 'i-orbit');
      try { await T3.save(carId(VEH), await f.arrayBuffer()); hud('3D model added'); vehicleSheet(); renderHome(); }
      catch (e) { hud(e && /Scanner|cut short/.test(e.message) ? e.message : 'Couldn’t add that file', 'i-info'); }
    });
  }
  inp.click();
}

// ---------------------------------------------------------------- fuel & MPG tracker
const GAL_PER_GRAM_HR = 3600 / (14.7 * 2798.7);   // MAF (g/s) -> gal/h at 14.7:1, 6.17 lb/gal gasoline
const F = { vin: null, price: 3.25, fills: [], trips: [], trip: null, lastT: 0, inst: null, gph: null, lastSave: 0 };
const fk = (n) => 'fuel.' + n + '.' + (F.vin || 'none');
const newTrip = () => ({ start: Date.now(), last: Date.now(), miles: 0, gal: 0, secs: 0, idle: 0 });
function loadFuel(vin) {
  F.vin = vin || 'none';
  const j = (k, d) => { try { return JSON.parse(store.get(fk(k), 'null')) || d; } catch (e) { return d; } };
  F.fills = j('fills', []); F.trips = j('trips', []); F.trip = j('trip', null);
  F.price = parseFloat(store.get('fuel.price', '')) || (F.fills.length ? F.fills[F.fills.length - 1].ppg : 3.25);
  if (!F.trip || Date.now() - F.trip.last > 2 * 3600 * 1000) archiveTrip(true);
  F.lastT = 0;
}
function saveFuel() {
  store.set(fk('fills'), JSON.stringify(F.fills)); store.set(fk('trips'), JSON.stringify(F.trips.slice(-100)));
  store.set(fk('trip'), JSON.stringify(F.trip)); F.lastSave = Date.now();
}
function archiveTrip(quiet) {
  if (F.trip && F.trip.miles >= 0.2) F.trips.push(Object.assign({}, F.trip, { ppg: F.price }));
  F.trip = newTrip(); F.lastT = 0;
  saveFuel();
  if (!quiet) hud('New trip started', 'i-pump');
}
function fuelRate() {
  if (D.maf !== undefined && D.maf !== null && !isNaN(D.maf)) return D.maf * GAL_PER_GRAM_HR;
  if (D.map !== undefined && D.rpm !== undefined && D.iat !== undefined) {
    const disp = (VEH && VEH.disp) || 2.5;
    const maf = (D.map * 1000) / (287.05 * (D.iat + 273.15)) * (disp / 1000) * (D.rpm / 120) * 0.85 * 1000;   // speed-density
    return maf * GAL_PER_GRAM_HR;
  }
  return null;
}
function fuelTick() {
  if (natLive()) { if (!document.hidden) natReadings(); return; }   // the app's trip engine adds it up
  if (!F.trip || !(S.mode === 'live' || S.mode === 'demo')) return;
  const now = performance.now();
  if (!F.lastT) { F.lastT = now; return; }
  let dt = (now - F.lastT) / 1000; F.lastT = now;
  if (dt <= 0) return; if (dt > 5) dt = 5;
  const gph = fuelRate(), mph = D.speed !== undefined ? D.speed / 1.609 : null;
  if (gph === null || mph === null) return;
  const t = F.trip;
  t.gal += gph * dt / 3600; t.miles += mph * dt / 3600; t.secs += dt; if (mph < 1) t.idle += dt; t.last = Date.now();
  F.gph = gph; F.inst = mph >= 2 ? Math.min(99, mph / Math.max(gph, 0.05)) : null;
  pushH('mpg', F.inst === null ? 0 : F.inst);
  if (Date.now() - F.lastSave > 10000) saveFuel();
}
const tripMPG = (t) => (t && t.gal > 0.02 && t.miles > 0.1 ? t.miles / t.gal : null);
const money = (x) => '$' + (x || 0).toFixed(2);
function fillMPGs() {
  const f = F.fills.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.odo || 0) - (b.odo || 0)));
  const out = {};
  let prev = null, galSince = 0;
  f.forEach((x) => {
    if (prev) galSince += x.gal;
    if (x.full && x.odo) {
      if (prev && x.odo > prev.odo && galSince > 0) out[x.id] = (x.odo - prev.odo) / galSince;
      prev = x; galSince = 0;
    }
  });
  return { sorted: f, mpg: out };
}
function monthKey(d) { return d.slice(0, 7); }
function spendStats() {
  const now = new Date(), cur = now.toISOString().slice(0, 7), lastD = new Date(now.getFullYear(), now.getMonth() - 1, 15), last = lastD.toISOString().slice(0, 7);
  const by = {};
  F.fills.forEach((x) => { const k = monthKey(x.date); by[k] = (by[k] || 0) + x.gal * x.ppg; });
  const months = [];
  for (let i = 5; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 15); const k = d.toISOString().slice(0, 7); months.push({ k, label: d.toLocaleString('en-US', { month: 'short' }), v: by[k] || 0 }); }
  const keys = Object.keys(by), total = keys.reduce((a, k) => a + by[k], 0);
  const odos = F.fills.filter((x) => x.odo).map((x) => x.odo), miles = odos.length > 1 ? Math.max.apply(null, odos) - Math.min.apply(null, odos) : 0;
  const firstGal = F.fills.length ? F.fills.slice().sort((a, b) => (a.odo || 0) - (b.odo || 0))[0] : null;
  const costForMiles = firstGal ? total - firstGal.gal * firstGal.ppg : total;
  return { cur: by[cur] || 0, last: by[last] || 0, avg: keys.length ? total / keys.length : 0, perMile: miles > 0 ? costForMiles / miles : null, months, total };
}

function renderMpg() {
  const el = $('#mpgbody'); if (!el) return;
  const mode = S.mpgMode || 'trip';
  let h = '<div class="seg" data-seg="mpg"><span class="ind"></span><button data-val="trip">Live Trip</button><button data-val="fills">Fill-Ups</button><button data-val="spend">Spending</button></div>';
  if (mode === 'trip') {
    const live = S.mode === 'live' || S.mode === 'demo';
    h += '<div class="mpggauge"><svg viewBox="0 0 220 128" aria-hidden="true"><path d="M20,118 A90,90 0 0 1 200,118" fill="none" stroke="var(--fill)" stroke-width="16" stroke-linecap="round"/>' +
      '<path id="mpgarc" d="M20,118 A90,90 0 0 1 200,118" fill="none" stroke="var(--t-sweep)" stroke-width="12" stroke-linecap="round" pathLength="100" stroke-dasharray="0 100" style="transition:stroke-dasharray .4s"/></svg>' +
      '<div class="mg"><b class="num" id="mpg-inst">—</b><span id="mpg-instl">' + (live ? 'Instant MPG' : 'Connect to track') + '</span></div></div>' +
      '<div class="stats4">' + ['Trip MPG|mpg-trip', 'Distance|mpg-mi', 'Fuel used|mpg-gal', 'Trip cost|mpg-cost', 'Idle time|mpg-idle', 'Cost / mile|mpg-cpm']
        .map((x) => { const p = x.split('|'); return '<div class="stat"><span class="cap in">' + p[0] + '</span><b class="num" id="' + p[1] + '">—</b></div>'; }).join('') + '</div>' +
      '<div class="chart" style="height:120px"><svg id="mpgsvg" viewBox="0 0 360 120" preserveAspectRatio="none"></svg></div>' +
      '<div class="btns"><button class="btn tap" data-act="newTrip">Start New Trip</button><button class="btn tap" data-act="setPrice">Gas $' + F.price.toFixed(2) + '/gal</button></div>' +
      (NAT.on && F.trip && F.trip.native ? '<div class="btns"><button class="btn tap" data-act="exportTrip">Export Trip Log (CSV)</button></div>' : '');
    const recent = F.trips.slice(-6).reverse();
    if (recent.length) {
      h += '<div class="cap">Recent trips</div><div class="group">' + recent.map((t) => {
        const m = tripMPG(t), d = new Date(t.start);
        return '<div class="row"><span class="grow"><span>' + d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' · ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) +
          '</span><span class="sub num">' + t.miles.toFixed(1) + ' mi · ' + t.gal.toFixed(2) + ' gal</span></span><span class="val num"><b style="color:var(--label)">' + (m ? m.toFixed(1) + ' mpg' : '—') +
          '</b><br><span style="font-size:13px">' + money(t.gal * (t.ppg || F.price)) + '</span></span></div>';
      }).join('') + '</div>';
    }
    const t = F.trip;
    if (t && t.native && (t.gaps > 0 || t.gapMiles > 0.05)) {
      h += '<p class="foot" style="text-align:left;margin:0 4px">' + t.gaps + ' break' + (t.gaps === 1 ? '' : 's') + ' in the readings (' + Math.round((t.gapSecs || 0) / 60) + ' min' +
        (t.gapMiles > 0.05 ? ', ' + t.gapMiles.toFixed(1) + ' mi on the truck’s counter' : '') + '). That time isn’t counted in the MPG: nothing is guessed.</p>';
    }
    if (t && (t.est > 0.05 || t.away > 0.05)) {
      h += '<p class="foot" style="text-align:left;margin:0 4px">' + (t.est > 0.05 ? 'Includes ' + t.est.toFixed(1) + ' mi you drove while the app was closed (fuel for those miles estimated from your average).' : '') +
        (t.away > 0.05 ? ' ' + t.away.toFixed(1) + ' mi driven while away aren’t in the MPG yet: it needs a few miles of your own average first.' : '') + '</p>';
    }
    h += '<p class="foot">Live MPG is estimated from the engine’s airflow sensor (usually within about 10%). Keep the app on screen while driving; miles you drive with it closed are added from the truck’s own distance counter when you come back. Log fill-ups for exact numbers.</p>';
  } else if (mode === 'fills') {
    const r = fillMPGs(), vals = Object.values(r.mpg);
    const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    const lastId = r.sorted.length ? r.sorted[r.sorted.length - 1].id : null;
    h += '<button class="btn primary tap" data-act="addFill"><svg class="ic"><use href="#i-pump"/></svg>Add Fill-Up</button>' +
      '<div class="stats"><div class="stat"><span class="cap in">Average MPG</span><b class="num">' + (avg ? avg.toFixed(1) : '—') + '</b></div>' +
      '<div class="stat"><span class="cap in">Last tank</span><b class="num">' + (lastId && r.mpg[lastId] ? r.mpg[lastId].toFixed(1) : '—') + '</b></div></div>';
    if (!r.sorted.length) h += '<div class="empty"><svg class="ic" style="color:var(--sec)"><use href="#i-pump"/></svg><b>No fill-ups yet</b>Each time you get gas, add the gallons, price and odometer. Two full tanks in a row give your real MPG.</div>';
    else h += '<div class="group">' + r.sorted.slice().reverse().map((x) => {
      const m = r.mpg[x.id], d = new Date(x.date + 'T12:00:00');
      return '<button class="row tap" data-act="editFill" data-id="' + x.id + '"><span class="grow"><span>' + d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) +
        '</span><span class="sub num">' + x.gal.toFixed(2) + ' gal @ $' + x.ppg.toFixed(2) + (x.odo ? ' · ' + x.odo.toLocaleString('en-US') + ' mi' : '') + (x.full ? '' : ' · partial') + '</span></span>' +
        (m ? '<span class="chip green num">' + m.toFixed(1) + ' mpg</span>' : '') + '<span class="val num" style="min-width:64px">' + money(x.gal * x.ppg) + '</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>';
    }).join('') + '</div>';
  } else {
    const s = spendStats(), mx = Math.max(1, Math.max.apply(null, s.months.map((m) => m.v)));
    h += '<div class="stats4">' + [['This month', money(s.cur)], ['Last month', money(s.last)], ['Avg / month', money(s.avg)], ['Cost / mile', s.perMile ? '$' + s.perMile.toFixed(3) : '—']]
      .map((x) => '<div class="stat"><span class="cap in">' + x[0] + '</span><b class="num">' + x[1] + '</b></div>').join('') + '</div>' +
      '<div class="bars" style="height:220px">' + s.months.map((m) => '<div class="bar"><b class="num" style="font-size:13px">' + (m.v ? '$' + Math.round(m.v) : '') + '</b><div class="track"><div class="fillb" style="height:' + Math.max(2, m.v / mx * 100) + '%;background:var(--t-sweep)"></div></div><span>' + m.label.toUpperCase() + '</span></div>').join('') + '</div>' +
      (F.fills.length ? '' : '<p class="foot">Spending comes from your fill-ups. Add one on the Fill-Ups tab.</p>') +
      '<div class="group"><button class="row tap" data-act="setPrice"><span class="grow">Gas price for trip costs</span><span class="val num">$' + F.price.toFixed(2) + '/gal</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button></div>';
  }
  el.innerHTML = h;
  segSet('mpg', mode);
  updateMpg();
}
function updateMpg() {
  if (top() !== 'mpg' || (S.mpgMode || 'trip') !== 'trip') return;
  const t = F.trip || newTrip(), m = tripMPG(t), set = (id, v) => { const e = $('#' + id); if (e) e.textContent = v; };
  const live = S.mode === 'live' || S.mode === 'demo';
  set('mpg-inst', !live ? '—' : F.inst !== null ? F.inst.toFixed(1) : F.gph !== null ? F.gph.toFixed(2) : '—');
  set('mpg-instl', !live ? 'Connect to track' : F.inst !== null ? 'Instant MPG' : F.gph !== null ? 'Idling · gal/hour' : 'Waiting for data');
  const a = $('#mpgarc'); if (a) a.setAttribute('stroke-dasharray', (live && F.inst !== null ? Math.min(100, F.inst / 40 * 100) : 0).toFixed(1) + ' 100');
  set('mpg-trip', m ? m.toFixed(1) : '—'); set('mpg-mi', t.miles.toFixed(1) + ' mi'); set('mpg-gal', t.gal.toFixed(2) + ' gal');
  set('mpg-cost', money(t.gal * F.price)); set('mpg-idle', Math.floor(t.idle / 60) + ' min'); set('mpg-cpm', t.miles > 0.5 ? '$' + (t.gal * F.price / t.miles).toFixed(2) : '—');
  const svg = $('#mpgsvg'), arr = (H.mpg || []).slice(-120);
  if (svg) svg.innerHTML = arr.length > 1 ? '<path d="' + spath(arr, 360, 120, 0, 40, 6) + '" fill="none" stroke="var(--t-sweep)" stroke-width="2.2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
    '<text x="352" y="16" text-anchor="end" font-size="11" fill="var(--sec)">40 mpg</text><text x="352" y="114" text-anchor="end" font-size="11" fill="var(--sec)">0</text>' : '';
}
// Add or edit a fill-up. `pre` comes from a pump photo: the numbers read off the display, and the picture.
function fillSheet(id, pre) {
  const x = id ? F.fills.find((f) => f.id === id) : null;
  pre = pre || {};
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const lastOdo = F.fills.reduce((a, f) => Math.max(a, f.odo || 0), 0), odo = x ? x.odo : odoNow();
  const n3 = (v) => (v === null || v === undefined || isNaN(v) ? '' : String(+(+v).toFixed(3)));
  S.fillPhoto = x ? x.photo || '' : pre.photo || '';
  const read = !x && pre.read, gotAll = read && pre.gal && pre.ppg && pre.total;
  openSheet(x ? 'Fill-up' : pre.photo !== undefined ? 'Fill-up' : 'Add Fill-Up',
    (S.fillPhoto ? '<img class="shot" src="' + S.fillPhoto + '" alt="Pump photo">' : '') +
    (pre.photo !== undefined && !x ? '<div class="cap" style="margin-top:2px">' + (read ? (gotAll ? 'Read from photo' : 'Check these numbers') : 'Type in the numbers') + '</div>' : '') +
    '<div class="group">' +
    '<div class="row"><span class="grow">Gallons</span><input type="number" inputmode="decimal" step="0.001" id="ff-gal" placeholder="12.500" value="' + (x ? x.gal : n3(pre.gal)) + '"></div>' +
    '<div class="row"><span class="grow">Price per gallon</span><input type="number" inputmode="decimal" step="0.001" id="ff-ppg" placeholder="' + F.price.toFixed(2) + '" value="' + (x ? x.ppg : n3(pre.ppg)) + '"></div>' +
    '<div class="row"><span class="grow">Total</span><input type="number" inputmode="decimal" step="0.01" id="ff-tot" placeholder="$0.00" value="' + (x && x.total ? x.total : pre.total ? (+pre.total).toFixed(2) : '') + '"></div>' +
    '<div class="row"><span class="grow">Math check</span><span class="val" id="ff-chk">–</span></div></div>' +
    '<div class="group">' +
    '<div class="row"><span class="grow">Date</span><input type="date" id="ff-date" value="' + (x ? x.date : today) + '"></div>' +
    '<div class="row"><span class="grow">Odometer (mi)</span><input type="number" inputmode="numeric" id="ff-odo" placeholder="' + (lastOdo ? 'last ' + lastOdo : 'optional') + '" value="' + (odo || '') + '"></div>' +
    '<div class="row"><span class="grow">Filled the tank</span><button class="switch tap' + (!x || x.full ? ' on' : '') + '" id="ff-full" data-act="toggleSwitch" aria-label="Filled the tank"><i></i></button></div>' +
    '</div>' +
    '<button class="btn primary tap" data-act="saveFill" data-id="' + (x ? x.id : '') + '">Save</button>' +
    (x ? '<button class="btn danger tap" data-act="deleteFill" data-id="' + x.id + '">Delete Fill-Up</button>' : '') +
    (pre.photo !== undefined && !read && !NativeTransport.available() ? '<p class="foot">Reading the numbers from the photo works in the iPhone app.</p>' : ''));
  const upd = () => {
    const g = parseFloat($('#ff-gal').value) || 0, p = parseFloat($('#ff-ppg').value) || 0, t = parseFloat($('#ff-tot').value) || 0;
    const ck = $('#ff-chk');
    if (g && p && t) { const ok = Math.abs(g * p - t) <= 0.03 + t * 0.004; ck.textContent = ok ? 'Adds up' : money(g * p) + ' vs ' + money(t); ck.className = 'val' + (ok ? '' : ' orange'); }
    else { ck.textContent = '–'; ck.className = 'val'; }
  };
  ['#ff-gal', '#ff-ppg', '#ff-tot'].forEach((q) => $(q).addEventListener('input', upd)); upd();
}
function saveFill(el) {
  let gal = parseFloat($('#ff-gal').value), ppg = parseFloat($('#ff-ppg').value);
  const tot = parseFloat($('#ff-tot').value) || null, odo = parseInt($('#ff-odo').value, 10) || null, date = $('#ff-date').value;
  if (!(ppg > 0) && gal > 0 && tot) ppg = tot / gal;
  if (!(gal > 0) && ppg > 0 && tot) gal = tot / ppg;
  if (!(ppg > 0)) ppg = F.price;
  if (!(gal > 0) || !(ppg > 0) || !date) { haptic('error'); hud('Enter gallons and price', 'i-info'); return; }
  haptic('success');
  const full = $('#ff-full').classList.contains('on');
  const id = el.dataset.id || ('f' + Date.now());
  const rec = { id, date, gal, ppg, odo, full };
  if (tot) rec.total = tot;
  if (S.fillPhoto) rec.photo = S.fillPhoto;
  const i = F.fills.findIndex((f) => f.id === id);
  if (i >= 0) F.fills[i] = rec; else F.fills.push(rec);
  // photos take room: keep them on the newest 12 fill-ups
  F.fills.filter((f) => f.photo).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(12).forEach((f) => { delete f.photo; });
  F.price = ppg; store.set('fuel.price', String(ppg));
  if (odo) noteOdo(VEH, odo);
  saveFuel(); closeSheet(); renderMpg(); renderTiles();
  const m = fillMPGs().mpg[id];
  hud(m ? m.toFixed(1) + ' mpg this tank' : 'Fill-up saved', 'i-pump');
}
function priceSheet() {
  openSheet('Gas Price', '<div class="group"><div class="row"><span class="grow">Price per gallon</span><input type="number" inputmode="decimal" step="0.001" id="gp" value="' + F.price.toFixed(2) + '"></div></div>' +
    '<button class="btn primary tap" data-act="savePrice">Save</button><p class="foot">Used for trip cost estimates. Adding a fill-up updates it automatically.</p>');
}

// ---------------------------------------------------------------- garage: your cars
// The Garage is the first screen. Each car keeps its own data (keyed by car id: the VIN for cars the adapter
// found, 'car-...' for ones added by hand). Picking a car opens its Home; connecting opens the car it found.
const G = { shown: false, before: null };
const garageIds = () => { try { return JSON.parse(store.get('garage', '[]')) || []; } catch (e) { return []; } };
const garageSave = (ids) => store.set('garage', JSON.stringify(ids.filter((x, i) => x && ids.indexOf(x) === i)));
function garageCars() { return garageIds().map((id) => (VEH && carId(VEH) === id ? VEH : loadVeh(id))).filter(Boolean); }
// The car that owns this VIN: a car already in the garage, else a car you added by hand that has no VIN yet
// (the one you have open), else a new car.
function garageClaim(vin) {
  const ids = garageIds();
  const have = ids.find((id) => { const v = loadVeh(id); return v && v.vin === vin; });
  if (have) return have;
  if (VEH && VEH.id !== 'demo' && !VEH.vin && ids.includes(carId(VEH))) { VEH.vin = vin; saveVeh(VEH); return carId(VEH); }
  garageSave(ids.concat(vin));
  return vin;
}
function useCar(id, keepData) {
  S.car = id; store.set('car', id);
  if (!keepData) { VEH = loadVeh(id); loadFuel(id); hlLoad(id); }
}
function showGarage(instant) {
  const g = $('#garage'); G.shown = true;
  if (instant) g.classList.add('notrans');
  g.classList.add('on'); document.body.classList.add('garageon');
  if (instant) { void g.offsetWidth; g.classList.remove('notrans'); }
  renderGarage();
}
function hideGarage() {
  G.shown = false; $('#garage').classList.remove('on'); document.body.classList.remove('garageon');
  goHome(); renderHome();
}
function openCar(id) {
  const go = () => { if (id !== S.car || !VEH) useCar(id); hideGarage(); };
  if (S.mode === 'live' && VEH && carId(VEH) !== id) {
    alertBox({ title: 'Disconnect from ' + carNick(VEH) + '?', msg: 'The adapter is reading ' + carNick(VEH) + '. Disconnect to open ' + carNick(loadVeh(id)) + '.', ok: 'Disconnect', onOk: () => { disconnect(); go(); } });
    return;
  }
  if (S.mode === 'demo') disconnect();
  go();
}
function carStats(v) {
  const id = carId(v), mine = VEH && carId(VEH) === id;
  const fills = mine ? F.fills : (() => { try { return JSON.parse(store.get('fuel.fills.' + id, '[]')) || []; } catch (e) { return []; } })();
  const tank = fillMPGsOf(fills), codes = mine && S.codes && isOnM() ? S.codes.stored.length + S.codes.pending.length : v.lastCodes ? v.lastCodes.list.length : null;
  const due = svcStatus(v).filter((x) => x.state === 'over' || x.state === 'soon')[0] || null;
  return { odo: odoNow(v), tank, codes, due };
}
function renderGarage() {
  const el = $('#garagebody'); if (!el || !G.shown) return;
  const cars = garageCars();
  let h = '<div class="hhead"><button class="iconbtn tap" data-act="settings" aria-label="Settings" style="margin:0"><svg class="ic"><use href="#i-gear"/></svg></button><span class="grow"></span>' +
    '<button class="iconbtn tap" data-act="addCar" aria-label="Add vehicle" style="margin:0"><svg class="ic"><use href="#i-plus"/></svg></button></div>' +
    '<div class="htitle"><h1>Garage</h1></div>';
  if (!cars.length) {
    h += '<div class="firstrun"><svg class="ic"><use href="#i-truck"/></svg><b>No vehicles yet</b><span>Plug in the adapter and turn the key.</span>' +
      (S.mode === 'connecting' ? '<div class="loading" style="padding:16px 0 0"><div class="spin"></div>' + esc(S.status) + '</div>' : '<button class="btn primary tap" data-act="connect">Connect adapter</button>') +
      '<button class="btn link tap" data-act="addCar">Add by hand</button><button class="btn link tap" data-act="demo">Try demo</button>' +
      (S.noBt ? '<span style="font-size:13px">Connecting needs the iPhone app or the Bluefy browser.</span>' : '') + '</div>';
  }
  cars.forEach((v) => {
    const st = carStats(v), id = carId(v), live = isOnM() && S.mode === 'live' && VEH && carId(VEH) === id;
    const ad = live ? (B && B.adapterName) || 'Connected' : S.mode === 'connecting' && S.car === id ? 'Connecting' : '';
    h += '<button class="carcardg tap" data-act="openCar" data-id="' + esc(id) + '" aria-label="Open ' + esc(carNick(v)) + '">' +
      '<div class="gph' + (window.T3 && T3.snap(id) ? ' snap' : heroPhoto(v) ? ' photo' : '') + '">' + heroArt('', v) + '</div><div class="gb">' +
      '<div class="gt"><strong>' + esc(carNick(v)) + '</strong>' + (ad ? '<span><i class="dot" style="background:' + (live ? 'var(--green)' : 'var(--orange)') + '"></i>' + esc(ad) + '</span>' : '') + '</div>' +
      '<span class="gf">' + esc(carFull(v) || 'Add details') + '</span>' +
      '<div class="gs num"><span><b>' + (st.odo !== null ? nf(st.odo) : '–') + '</b><span>Miles</span></span><span><b>' + (st.tank ? st.tank.toFixed(1) : '–') + '</b><span>Tank mpg</span></span>' +
      '<span><b>' + (st.codes === null ? '–' : st.codes) + '</b><span>Codes</span></span></div>' +
      (st.due ? '<div class="gd">' + (st.due.state === 'over' ? '<i class="sg caution" aria-hidden="true"></i>' : '<svg class="ic"><use href="#i-wrench"/></svg>') + '<span class="grow">' + esc(st.due.n) + '</span><span class="v">' + esc(st.due.label.replace(/ over$/, ' overdue')) + '</span></div>' : '') +
      '</div></button>';
  });
  if (cars.length) {
    h += '<div class="group" style="margin-top:12px"><div class="row"><span class="grow">Open connected car on launch</span><button class="switch tap' + (store.get('autoOpen', '1') === '1' ? ' on' : '') + '" data-act="autoOpen" aria-label="Open connected car on launch"><i></i></button></div></div>';
    if (S.mode === 'off') h += '<button class="btn tap" data-act="connect" style="flex-shrink:0">Connect adapter</button>';
  }
  el.innerHTML = h;
}
function addCarSheet() {
  openSheet('Add Vehicle', '<div class="group"><button class="row tap act" data-act="connect"><span class="grow">Read from the adapter</span><span class="val">Plug in, key on</span></button></div>' +
    '<div class="cap">Or enter it</div><div class="group">' +
    '<div class="row"><span class="grow">VIN</span><input type="text" id="ac-vin" placeholder="17 characters" autocapitalize="characters" spellcheck="false" maxlength="17" aria-label="VIN"></div>' +
    '<div class="row"><span class="grow">Year</span><input type="number" inputmode="numeric" id="ac-year" placeholder="2003" aria-label="Year"></div>' +
    '<div class="row"><span class="grow">Make</span><input type="text" id="ac-make" placeholder="Mitsubishi" aria-label="Make"></div>' +
    '<div class="row"><span class="grow">Model</span><input type="text" id="ac-model" placeholder="Montero" aria-label="Model"></div>' +
    '<div class="row"><span class="grow">Odometer</span><input type="number" inputmode="numeric" id="ac-odo" placeholder="miles" aria-label="Odometer in miles"></div></div>' +
    '<button class="btn primary tap" data-act="saveCar">Add to Garage</button>');
}
async function saveCarSheet() {
  const vin = ($('#ac-vin').value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const year = parseInt($('#ac-year').value, 10) || '', make = $('#ac-make').value.trim(), model = $('#ac-model').value.trim(), odo = parseInt($('#ac-odo').value, 10);
  if (vin && vin.length !== 17) { hud('A VIN has 17 characters', 'i-info'); return; }
  if (!vin && !make && !model) { hud('Enter a VIN or the make and model', 'i-info'); return; }
  const ids = garageIds();
  if (vin && ids.some((id) => { const v = loadVeh(id); return v && v.vin === vin; })) { hud('Already in your garage', 'i-info'); return; }
  const id = vin || 'car-' + Date.now().toString(36);
  let v = basicVeh(vin, id);
  if (year) v.year = year; if (make) v.make = make; if (model) v.model = model;
  if (/montero|pajero|4runner|explorer|tahoe|suburban|wrangler|cherokee|blazer|bronco|land cruiser|sequoia|pathfinder|durango|expedition/i.test(model)) v.body = 'suv';
  if (odo > 0) v.odo = { base: odo, at: Date.now(), added: 0, ts: 0, tm: 0 };
  saveVeh(v); garageSave(ids.concat(id));
  closeSheet(); hud('Added to Garage', 'i-check'); renderGarage();
  if (vin) { const x = await lookupVehicle(vin, id); if (x) { if (year) x.year = year; if (make) x.make = make; if (model) x.model = model; saveVeh(x); renderGarage(); } }
}
function removeCar() {
  if (!VEH) return;
  const id = carId(VEH);
  alertBox({ title: 'Remove ' + carNick(VEH) + '?', msg: 'Its trips, fill-ups and service history stay saved on this phone and come back if you add it again.', ok: 'Remove', dest: true,
    onOk: () => { if (S.mode !== 'off') disconnect(); garageSave(garageIds().filter((x) => x !== id)); closeSheet(); VEH = null; S.car = null; store.set('car', ''); showGarage(); } });
}

// ---------------------------------------------------------------- odometer
// The truck doesn't report its odometer over OBD-II (2007 Tacoma), so: the last number you entered (vehicle,
// fill-up or service) plus the miles the app has counted on drives since. Kept per car in v.odo.
const nf = (x) => Math.round(x).toLocaleString('en-US');
function odoNow(v) { v = v === undefined ? VEH : v; return v && v.odo ? Math.round(v.odo.base + (v.odo.added || 0)) : null; }
function setOdo(v, miles, quiet) {
  if (!v || !(miles > 0)) return;
  const t = VEH && carId(VEH) === carId(v) ? F.trip : null;
  v.odo = { base: miles, at: Date.now(), added: 0, ts: t ? t.start : 0, tm: t ? (t.miles || 0) + (t.away || 0) : 0 };
  saveVeh(v);
  if (!quiet) { renderHome(); renderService(); }
}
// A newer reading you typed in (fill-up, service) resets the counted part.
function noteOdo(v, miles) { if (v && miles > 0 && (odoNow(v) === null || miles >= odoNow(v) - 50)) setOdo(v, miles, true); }
let odoSaved = 0;
function odoTick() {
  const v = VEH, t = F.trip;
  if (!v || !v.odo || !t || v.id === 'demo' || S.mode === 'demo') return;
  const o = v.odo, m = (t.miles || 0) + (t.away || 0);
  if (o.ts === t.start) { if (m > o.tm) { o.added += m - o.tm; o.tm = m; } else if (m < o.tm) o.tm = m; }
  else { o.ts = t.start; o.added += m; o.tm = m; }
  if (Date.now() - odoSaved > 15000) { odoSaved = Date.now(); saveVeh(v); }
}
// Miles per day lately (from trips), to guess when service comes due.
function milesPerDay() {
  const since = Date.now() - 45 * 864e5, list = F.trips.concat(F.trip ? [F.trip] : []).filter((t) => t.start >= since);
  const mi = list.reduce((a, t) => a + (t.miles || 0), 0);
  if (mi < 20 || !list.length) return null;
  const days = Math.max(7, (Date.now() - Math.min.apply(null, list.map((t) => t.start))) / 864e5);
  return mi / days;
}

// ---------------------------------------------------------------- service
// Items with an interval (miles and/or months), when they were last done, and a log of visits. The intervals
// below are general starting points, not your maker's schedule: each one can be changed.
const SVC_DEFAULTS = [
  { id: 'oil', n: 'Oil and filter', mi: 5000, mo: 6, oil: true },
  { id: 'rotate', n: 'Tire rotation', mi: 5000 },
  { id: 'air', n: 'Engine air filter', mi: 15000, mo: 24 },
  { id: 'cabin', n: 'Cabin air filter', mi: 15000, mo: 12 },
  { id: 'brakefluid', n: 'Brake fluid', mo: 36 },
  { id: 'plugs', n: 'Spark plugs', mi: 60000 },
  { id: 'coolant', n: 'Coolant', mi: 100000, mo: 120 },
  { id: 'wipers', n: 'Wiper blades', mo: 12 },
];
const IDLE_MI_PER_HR = 25;   // an hour of idling wears oil about like 25 miles of driving
const svcKey = (v) => 'svc.' + carId(v);
function svcLoad(v) {
  if (!v) return { items: [], log: [] };
  if (v === VEH && S.svc && S.svc.car === carId(v)) return S.svc;
  let d = null; try { d = JSON.parse(store.get(svcKey(v), 'null')); } catch (e) { d = null; }
  if (!d) d = { items: SVC_DEFAULTS.map((x) => Object.assign({}, x)), log: [] };
  d.car = carId(v);
  if (v === VEH) S.svc = d;
  return d;
}
function svcSave() { if (S.svc && VEH && VEH.id !== 'demo') store.set(svcKey(VEH), JSON.stringify(S.svc)); }
const addMonths = (t, m) => { const d = new Date(t); d.setMonth(d.getMonth() + m); return d.getTime(); };
const monYr = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
const shortDate = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
function idleSince(at) {
  return F.trips.concat(F.trip ? [F.trip] : []).filter((t) => t.start >= at).reduce((a, t) => a + (t.idle || 0), 0) / 3600;
}
// Where each item stands: state over | soon | ok | unset, plus a short label for the list.
function svcItemState(it, v) {
  const odo = odoNow(v), mine = v === VEH;
  const r = { it, id: it.id, n: it.n, state: 'unset', label: 'Set up', left: null, life: null, days: null, idleH: 0, idleMi: 0, driven: null };
  if (!it.lastOdo && !it.lastAt) return r;
  if (it.mi && it.lastOdo && odo !== null) {
    r.driven = Math.max(0, odo - it.lastOdo);
    if (it.oil && mine && it.lastAt) { r.idleH = idleSince(it.lastAt); r.idleMi = r.idleH * IDLE_MI_PER_HR; }
    r.left = it.mi - r.driven - r.idleMi;
    r.life = Math.max(0, r.left / it.mi);
  }
  if (it.mo && it.lastAt) {
    const due = addMonths(it.lastAt, it.mo);
    r.days = Math.round((due - Date.now()) / 864e5); r.dueAt = due;
    const f = Math.max(0, (due - Date.now()) / (due - it.lastAt));
    r.life = r.life === null ? f : Math.min(r.life, f);
  }
  const overMi = r.left !== null && r.left < 0, overD = r.days !== null && r.days < 0;
  if (overMi || overD) { r.state = 'over'; r.label = overMi ? nf(-r.left) + ' mi over' : -r.days + ' days over'; return r; }
  const soonMi = r.left !== null && r.left < 500, soonD = r.days !== null && r.days < 30;
  r.state = soonMi || soonD ? 'soon' : 'ok';
  const pace = mine ? milesPerDay() : null, byMiDays = r.left !== null && pace ? r.left / pace : null;
  if (r.left !== null && (r.days === null || (byMiDays !== null && byMiDays < r.days))) r.label = nf(r.left) + ' mi';
  else if (r.days !== null) r.label = r.days < 60 ? r.days + ' days' : monYr(r.dueAt);
  else r.label = nf(r.left) + ' mi';
  if (byMiDays !== null || r.days !== null) r.expect = Date.now() + 864e5 * Math.min(byMiDays === null ? Infinity : byMiDays, r.days === null ? Infinity : r.days);
  return r;
}
const SVC_RANK = { over: 0, soon: 1, ok: 2, unset: 3 };
function svcStatus(v) {
  v = v === undefined ? VEH : v;
  if (!v) return [];
  return svcLoad(v).items.map((it) => svcItemState(it, v)).sort((a, b) => SVC_RANK[a.state] - SVC_RANK[b.state] || (a.left === null ? 1e9 : a.left) - (b.left === null ? 1e9 : b.left));
}
const SVC_IC = { oil: 'i-oilcan', rotate: 'i-wheel', air: 'i-filter', cabin: 'i-filter', brakefluid: 'i-drop', coolant: 'i-thermo', plugs: 'i-bolt', trans: 'i-gears' };
function renderService() {
  const el = $('#servicebody'); if (!el) return;
  let h = '<div class="hhead"><span class="grow"></span>' + connLink() + '</div><div class="pghead"><div><h1>Service</h1></div></div>' + alarmStrip();
  if (!VEH) { el.innerHTML = h + '<div class="firstrun"><svg class="ic"><use href="#i-wrench"/></svg><b>No vehicle open</b><span>Pick one in the Garage.</span><button class="cta tap" data-act="garage">Open Garage</button></div>'; return; }
  const v = VEH, d = svcLoad(v), st = svcStatus(v), oil = st.find((x) => x.id === 'oil'), odo = odoNow();
  const lines = [[v.year, (v.model || '').replace(/^Tacoma\s*/, '') || v.make].filter(Boolean).join(' '), v.disp ? (+v.disp).toFixed(1) + 'L' + (v.cyl ? ' V' + v.cyl : '') : ''].filter(Boolean);
  const life = oil && oil.life !== null ? Math.round(oil.life * 100) : null;
  h += '<div class="card3 svhero"><div class="top"><div><b>' + esc(carNick(v)) + '</b>' + lines.map((x) => '<span>' + esc(x) + '</span>').join('') + '</div>' + vehPic(v) + '</div>' +
    '<div class="bot"><button class="tap" data-act="openSvc" data-id="oil"><span>Oil life</span><b>' + (life === null ? '–' : life + '<small>%</small>') + '</b>' + (life === null ? '' : '<span class="bar"><i style="width:' + Math.max(0, Math.min(100, life)) + '%"></i></span>') + '</button>' +
    '<button class="tap" data-act="vehicle"><span>Odometer</span><b>' + (odo !== null ? nf(odo) + '<small>mi</small>' : '<span style="font-size:17px;color:var(--blueT);font-weight:550">Add</span>') + '</b></button></div></div>';
  h += '<div class="btnrow"><button class="cta tap" data-act="logService"><svg class="ic"><use href="#i-plus"/></svg>Log service</button><button class="cta ghost tap" data-act="scanReceipt"><svg class="ic"><use href="#i-receipt"/></svg>Scan receipt</button></div>';
  // upcoming: overdue is the one thing here that carries a marker
  h += '<div class="caprow"><div class="cap">Upcoming</div><button class="linkbtn tap" data-act="addSvc">Add item</button></div><div class="group">' + st.map((x) =>
    '<button class="row tap" data-act="openSvc" data-id="' + esc(x.id) + '"><svg class="ic rowic" aria-hidden="true"><use href="#' + (SVC_IC[x.id] || 'i-wrench') + '"/></svg><span class="grow">' + esc(x.n) + '</span><span class="val num' + (x.state === 'over' ? ' orange' : '') + '">' +
    esc(x.state === 'over' ? x.label.replace(/ over$/, ' overdue') : x.label) + '</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>').join('') + '</div>';
  const codes = repairCodes();
  if (codes.length) h += '<div class="cap">Suggested checks</div><div class="group">' + codes.map((c) => '<button class="row tap" data-act="openCode" data-code="' + esc(c) + '"><svg class="ic rowic" aria-hidden="true"><use href="#i-wrench"/></svg><span class="grow">' + esc(repairName(c)) + '</span><span class="val">' + esc(c) + '</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>').join('') + '</div>';
  const log = d.log.slice().sort((a, b) => (a.date < b.date ? 1 : -1)), yr = String(new Date().getFullYear());
  const spent = d.log.filter((x) => (x.date || '').startsWith(yr)).reduce((a, x) => a + (x.cost || 0), 0);
  h += '<div class="caprow"><div class="cap">Service history</div>' + (log.length > 3 ? '<button class="linkbtn tap" data-act="svcHistory">All ' + log.length + '</button>' : '') + '</div><div class="group">' +
    (log.length ? log.slice(0, 3).map((x) => '<button class="row tap" data-act="logService" data-log="' + esc(x.id) + '"><svg class="ic rowic" aria-hidden="true"><use href="#' + (SVC_IC[(x.jobs || [])[0]] || 'i-wrench') + '"/></svg><span class="grow">' + esc(logJobs(x)) +
      '<span class="sub2">' + esc([x.odo ? nf(x.odo) + ' mi' : '', shortDate(x.date + 'T12:00:00')].filter(Boolean).join(' · ')) + '</span></span><span class="val num">' + (x.cost ? money(x.cost) : '') + '</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>').join('')
      : '<div class="row"><span class="grow" style="color:var(--sec)">Nothing logged yet</span></div>') +
    '<div class="row"><svg class="ic rowic" aria-hidden="true"><use href="#i-coins"/></svg><span class="grow">Spent in ' + yr + '</span><span class="val num">' + money(spent) + '</span></div></div>';
  const pace = milesPerDay();
  if (pace) h += '<div class="group"><div class="row"><svg class="ic rowic" aria-hidden="true"><use href="#i-cal"/></svg><span class="grow">Average month</span><span class="val num">' + nf(pace * 30.4) + ' mi</span></div></div>';
  el.innerHTML = h;
}
const logRow = (x) => '<button class="row tap" data-act="logService" data-log="' + esc(x.id) + '"><span class="grow">' + esc(shortDate(x.date + 'T12:00:00') + ', ' + logJobs(x).toLowerCase()) + '</span><span class="val num">' + (x.cost ? money(x.cost) : '') + '</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>';
function logJobs(x) {
  const names = (x.jobs || []).map((j) => { const it = (S.svc || { items: [] }).items.find((i) => i.id === j); return it ? it.n : j; });
  if (x.other) names.push(x.other);
  const s = names.join(', ');
  return s.length > 34 ? s.slice(0, 32) + '…' : s || 'Service';
}
// Each code's most likely cause to check first (from the common causes list). A suggestion, not a diagnosis.
function repairCodes() {
  const list = S.codes && isOnM() ? S.codes.stored.concat(S.codes.pending) : VEH && VEH.lastCodes ? VEH.lastCodes.list : [];
  return list.filter((c, i) => list.indexOf(c) === i).slice(0, 6);
}
const REPAIR = { P0441: 'Purge valve and EVAP hoses', P0455: 'Gas cap and EVAP hoses', P0442: 'Gas cap seal', P0456: 'Gas cap seal', P0504: 'Brake light switch',
  P0171: 'Vacuum leak or dirty MAF', P0174: 'Vacuum leak or dirty MAF', P0420: 'Catalytic converter', P0430: 'Catalytic converter', P0128: 'Thermostat', P0300: 'Spark plugs and coils' };
for (let c = 1; c <= 8; c++) REPAIR['P030' + c] = 'Plug and coil, cylinder ' + c;
function repairName(c) {
  const k = c.split('-')[0];
  if (REPAIR[k]) return REPAIR[k];
  const z = CAUSES[k];
  return z ? z[0].replace(/\s*\(.*\)$/, '') : dtcShort(c);
}
function svcSheet(id) {
  const d = svcLoad(VEH), it = d.items.find((x) => x.id === id); if (!it) return;
  const r = svcItemState(it, VEH), dIn = (t) => (t ? new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 10) : '');
  let h = '<div class="bign"><span><b class="num' + '">' + (r.left !== null ? nf(Math.max(0, r.left)) : r.days !== null ? Math.max(0, r.days) : '–') + '</b><span>' + (r.left !== null ? 'Miles left' : 'Days left') + '</span></span>' +
    '<span' + (r.state === 'over' ? ' class="orange"' : '') + '><b class="num">' + (r.life !== null ? Math.round(r.life * 100) + '%' : '–') + '</b><span>' + (it.oil ? 'Oil life' : 'Left') + '</span></span></div>';
  if (r.state !== 'unset') {
    const rows = [];
    if (r.driven !== null) rows.push(['Driven', nf(r.driven) + ' mi']);
    if (it.oil && r.idleH > 0.05) rows.push(['Idling, ' + r.idleH.toFixed(r.idleH < 10 ? 1 : 0) + ' h', '+' + nf(r.idleMi) + ' mi']);
    if (it.oil && it.lastAt) { const sh = F.trips.filter((t) => t.start >= it.lastAt && t.miles > 0.2 && t.miles < 5).length; if (sh) rows.push(['Short trips', String(sh)]); }
    if (r.state === 'over') rows.push(['Status', r.label]);
    else if (r.expect) rows.push(['Expected', 'Around ' + shortDate(r.expect)]);
    if (rows.length) h += '<div class="cap">Since ' + (it.lastAt ? shortDate(it.lastAt) : 'last time') + '</div><div class="group">' + rows.map((x) => '<div class="row"><span class="grow">' + esc(x[0]) + '</span><span class="val num">' + esc(x[1]) + '</span></div>').join('') + '</div>';
  }
  h += '<div class="cap">Schedule</div><div class="group">' +
    '<div class="row"><span class="grow">Every (miles)</span><input type="number" inputmode="numeric" id="si-mi" value="' + (it.mi || '') + '" placeholder="none" aria-label="Every how many miles"></div>' +
    '<div class="row"><span class="grow">Or every (months)</span><input type="number" inputmode="numeric" id="si-mo" value="' + (it.mo || '') + '" placeholder="none" aria-label="Every how many months"></div></div>' +
    '<div class="cap">Last done</div><div class="group">' +
    '<div class="row"><span class="grow">Date</span><input type="date" id="si-at" value="' + dIn(it.lastAt) + '" aria-label="Last done date"></div>' +
    '<div class="row"><span class="grow">Odometer</span><input type="number" inputmode="numeric" id="si-odo" value="' + (it.lastOdo || '') + '" placeholder="miles" aria-label="Odometer when last done"></div></div>';
  const hist = d.log.filter((x) => (x.jobs || []).includes(id)).sort((a, b) => (a.date < b.date ? 1 : -1));
  if (hist.length) h += '<div class="cap">History</div><div class="group">' + hist.slice(0, 6).map((x) => '<button class="row tap" data-act="logService" data-log="' + esc(x.id) + '"><span class="grow">' + esc(new Date(x.date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })) + '</span><span class="val num">' + (x.odo ? nf(x.odo) + ' mi' : '') + '</span></button>').join('') + '</div>';
  h += '<button class="btn primary tap" data-act="logService" data-pre="' + esc(id) + '">Log ' + esc(it.n.toLowerCase()) + '</button>' +
    '<button class="btn danger tap" data-act="delSvc" data-id="' + esc(id) + '">Remove item</button>' +
    '<p class="foot">Starting intervals are general. Set yours from the owner’s manual.</p>';
  openSheet(it.n, h);
  const save = () => {
    it.mi = parseInt($('#si-mi').value, 10) || null; it.mo = parseInt($('#si-mo').value, 10) || null;
    const at = $('#si-at').value; it.lastAt = at ? new Date(at + 'T12:00:00').getTime() : null;
    it.lastOdo = parseInt($('#si-odo').value, 10) || null;
    svcSave(); renderService(); renderHome();
  };
  ['#si-mi', '#si-mo', '#si-at', '#si-odo'].forEach((s) => $(s).addEventListener('change', save));
}
function addSvcSheet() {
  openSheet('Add Service Item', '<div class="group"><div class="row"><span class="grow">Name</span><input type="text" id="as-n" placeholder="Transmission fluid" aria-label="Name"></div>' +
    '<div class="row"><span class="grow">Every (miles)</span><input type="number" inputmode="numeric" id="as-mi" placeholder="30000" aria-label="Every how many miles"></div>' +
    '<div class="row"><span class="grow">Or every (months)</span><input type="number" inputmode="numeric" id="as-mo" placeholder="optional" aria-label="Every how many months"></div></div>' +
    '<button class="btn primary tap" data-act="saveSvcItem">Add</button>');
}
// Log a visit: several jobs at once, one cost, an optional receipt photo.
function logSheet(logId, pre, prefill) {
  const d = svcLoad(VEH), x = logId ? d.log.find((l) => l.id === logId) : null;
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const jobs = x ? x.jobs || [] : pre ? [pre] : [];
  S.logDraft = { id: x ? x.id : '', jobs: jobs.slice(), photo: x ? x.photo || '' : (prefill && prefill.photo) || '' };
  const odo = x ? x.odo : odoNow();
  openSheet(x ? 'Service Visit' : 'Log Service',
    '<button class="row tap act group" data-act="scanReceipt" style="border-radius:12px"><svg class="ic li" style="color:var(--blueT)"><use href="#i-camera"/></svg><span class="grow">' + (NativeTransport.available() ? 'Scan receipt' : 'Add receipt photo') + '</span></button>' +
    '<div class="group"><div class="row"><span class="grow">Date</span><input type="date" id="ls-date" value="' + (x ? x.date : today) + '"></div>' +
    '<div class="row"><span class="grow">Odometer</span><input type="number" inputmode="numeric" id="ls-odo" value="' + (odo || '') + '" placeholder="miles" aria-label="Odometer"></div></div>' +
    (!x && odo ? '<p class="foot" style="margin-top:-6px">From your last entry plus drives the app counted</p>' : '') +
    '<div class="cap">Work done</div><div class="group" role="group" aria-label="Work done" id="ls-jobs">' + d.items.map((it) => {
      const on = jobs.includes(it.id);
      return '<button class="row tap" data-act="logJob" data-id="' + esc(it.id) + '" aria-pressed="' + on + '"><span class="chk' + (on ? ' on' : '') + '">' + (on ? '<svg class="ic"><use href="#i-check"/></svg>' : '') + '</span><span class="grow">' + esc(it.n) + '</span></button>';
    }).join('') + '<div class="row"><span class="grow">Other</span><input type="text" id="ls-other" value="' + esc(x ? x.other || '' : '') + '" placeholder="Brake pads, battery…" aria-label="Other work"></div></div>' +
    '<div class="cap">Cost</div><div class="group"><div class="row"><span class="grow">Total</span><input type="number" inputmode="decimal" step="0.01" id="ls-cost" value="' + (x && x.cost ? x.cost : prefill && prefill.total ? prefill.total : '') + '" placeholder="$0.00" aria-label="Total cost"></div>' +
    '<div class="row"><span class="grow">Done by</span><input type="text" id="ls-by" value="' + esc(x ? x.by || '' : '') + '" placeholder="Me" aria-label="Done by"></div>' +
    '<div class="row"><span class="grow">Notes</span><input type="text" id="ls-notes" value="' + esc(x ? x.notes || '' : '') + '" placeholder="optional" aria-label="Notes"></div></div>' +
    (S.logDraft.photo ? '<img class="shot" id="ls-photo" src="' + S.logDraft.photo + '" alt="Receipt">' : '') +
    '<button class="btn primary tap" data-act="saveLog">Save</button>' +
    (x ? '<button class="btn danger tap" data-act="delLog" data-id="' + esc(x.id) + '">Delete Visit</button>' : ''));
}
function saveLogSheet() {
  const d = svcLoad(VEH), dr = S.logDraft || { jobs: [] };
  const date = $('#ls-date').value, odo = parseInt($('#ls-odo').value, 10) || null, other = $('#ls-other').value.trim();
  if (!date) { haptic('error'); hud('Pick a date', 'i-info'); return; }
  if (!dr.jobs.length && !other) { haptic('error'); hud('Pick the work done', 'i-info'); return; }
  haptic('success');
  const rec = { id: dr.id || 'v' + Date.now().toString(36), date, odo, jobs: dr.jobs.slice(), other, cost: parseFloat($('#ls-cost').value) || 0,
    by: $('#ls-by').value.trim(), notes: $('#ls-notes').value.trim(), photo: dr.photo || '' };
  const i = d.log.findIndex((l) => l.id === rec.id);
  if (i >= 0) d.log[i] = rec; else d.log.push(rec);
  const at = new Date(date + 'T12:00:00').getTime();
  rec.jobs.forEach((j) => { const it = d.items.find((x) => x.id === j); if (it && (!it.lastAt || at >= it.lastAt)) { it.lastAt = at; if (odo) it.lastOdo = odo; } });
  if (odo) noteOdo(VEH, odo);
  svcSave(); closeSheet(); renderService(); renderHome(); hud('Service saved', 'i-check');
}

// ---------------------------------------------------------------- photos: pump display, receipts
// In the iPhone app the camera picture is read on the phone (Apple's text recognition, offline, free) and the
// numbers come back here. In Bluefy the photo is kept with the entry and you type the numbers.
const OCR = { seq: 0, wait: {} };
window.__nativeOcr = (id, json) => { const f = OCR.wait[id]; if (!f) return; delete OCR.wait[id]; let j = null; try { j = typeof json === 'string' ? JSON.parse(json) : json; } catch (e) { j = null; } f(j); };
function takePhoto(kind) {
  if (NativeTransport.available()) {
    return new Promise((res) => {
      const id = 'o' + (++OCR.seq);
      OCR.wait[id] = res;
      try { nativePost({ op: 'ocr', id, kind }); } catch (e) { delete OCR.wait[id]; res(null); }
    });
  }
  return new Promise((res) => {
    let inp = $('#ocrin');
    if (!inp) { inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.setAttribute('capture', 'environment'); inp.id = 'ocrin'; inp.style.display = 'none'; document.body.appendChild(inp); }
    inp.onchange = () => {
      const f = inp.files && inp.files[0]; inp.value = '';
      if (!f) { res(null); return; }
      const img = new Image(), url = URL.createObjectURL(f);
      img.onload = () => { const k = Math.min(1, 480 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); res({ lines: [], image: c.toDataURL('image/jpeg', 0.7) }); };
      img.onerror = () => res(null);
      img.src = url;
    };
    inp.click();
  });
}
// Numbers on a pump display: total ($), gallons (3 decimals), price per gallon. Labels win when the camera read
// them; otherwise we look for the three numbers where gallons x price = total.
function parsePump(lines) {
  const nums = [];
  (lines || []).forEach((l, li) => {
    const t = String(l.t || l.text || '').toUpperCase();
    const re = /(\$\s*)?(\d{1,4}[.,]\d{1,3})(?:\s*(\d)\s*\/\s*10)?/g; let m;
    while ((m = re.exec(t))) {
      let x = parseFloat(m[2].replace(',', '.')); if (m[3]) x += +m[3] / 1000;
      const dec = (m[2].split(/[.,]/)[1] || '').length + (m[3] ? 1 : 0);
      nums.push({ v: x, dec, dollar: !!m[1], li, y: l.y || li, text: t });
    }
  });
  const near = (n, re) => re.test(n.text) || (lines || []).some((l, i) => i !== n.li && Math.abs((l.y || i) - n.y) < 0.12 && (l.y || i) <= n.y && re.test(String(l.t || l.text || '').toUpperCase()) && !/\d[.,]\d/.test(String(l.t || l.text || '')));
  const lab = { total: /SALE|TOTAL|AMOUNT|\$/, gal: /GAL|VOLUME/, ppg: /PRICE|PER|PPG|\/G/ };
  let best = null;
  for (const t of nums) for (const g of nums) for (const p of nums) {
    if (t === g || t === p || g === p) continue;
    if (!(g.v > 0.5 && g.v < 80 && p.v > 0.8 && p.v < 12 && t.v > 1 && t.v < 400)) continue;
    const diff = Math.abs(g.v * p.v - t.v);
    if (diff > 0.03 + t.v * 0.004) continue;
    const score = (near(t, lab.total) ? 3 : 0) + (near(g, lab.gal) ? 3 : 0) + (near(p, lab.ppg) ? 3 : 0) + (g.dec === 3 ? 1 : 0) + (t.dec === 2 ? 1 : 0) - diff * 10;
    if (!best || score > best.score) best = { score, gal: g.v, ppg: p.v, total: t.v };
  }
  if (best) return Object.assign(best, { ok: true });
  // no three numbers that add up: take what the labels say
  const pick = (re, f) => { const n = nums.find((x) => near(x, re) && f(x.v)); return n ? n.v : null; };
  return { ok: false, total: pick(lab.total, (v) => v > 1 && v < 400), gal: pick(lab.gal, (v) => v > 0.5 && v < 80), ppg: pick(lab.ppg, (v) => v > 0.8 && v < 12) };
}
function parseReceiptTotal(lines) {
  let best = null;
  (lines || []).forEach((l, i) => {
    const t = String(l.t || l.text || '').toUpperCase(), m = t.match(/(\d{1,5}[.,]\d{2})\s*$/) || t.match(/\$\s*(\d{1,5}[.,]\d{2})/);
    if (!m) return;
    const v = parseFloat(m[1].replace(',', '.')), w = /TOTAL|AMOUNT DUE|BALANCE|GRAND/.test(t) && !/SUB/.test(t) ? 2 : 0;
    if (!best || w > best.w || (w === best.w && v > best.v)) best = { v, w, i };
  });
  return best ? best.v : null;
}
async function pumpPhoto() {
  const r = await takePhoto('pump');
  if (!r) return;
  const p = parsePump(r.lines);
  fillSheet(null, { gal: p.gal, ppg: p.ppg, total: p.total, photo: r.image || '', read: !!(r.lines && r.lines.length), ok: p.ok });
}
async function scanReceipt() {
  const r = await takePhoto('receipt');
  if (!r) return;
  if (S.logDraft) S.logDraft.photo = r.image || S.logDraft.photo;
  const tot = parseReceiptTotal(r.lines);
  const keep = { date: $('#ls-date') && $('#ls-date').value, odo: $('#ls-odo') && $('#ls-odo').value, other: $('#ls-other') && $('#ls-other').value, by: $('#ls-by') && $('#ls-by').value, notes: $('#ls-notes') && $('#ls-notes').value };
  const dr = S.logDraft;
  logSheet(dr && dr.id, null, { total: tot, photo: dr && dr.photo });
  S.logDraft.jobs = dr ? dr.jobs : []; S.logDraft.photo = dr ? dr.photo : '';
  $$('#ls-jobs [data-act="logJob"]').forEach((b) => { const on = S.logDraft.jobs.includes(b.dataset.id); b.setAttribute('aria-pressed', on); b.firstChild.className = 'chk' + (on ? ' on' : ''); b.firstChild.innerHTML = on ? '<svg class="ic"><use href="#i-check"/></svg>' : ''; });
  Object.keys(keep).forEach((k) => { const e = $('#ls-' + k); if (e && keep[k]) e.value = keep[k]; });
  if (tot !== null) { $('#ls-cost').value = tot.toFixed(2); hud('Total ' + money(tot) + ' read', 'i-check'); }
  else if (r.lines && r.lines.length) hud('Couldn’t find the total', 'i-info');
}

// ---------------------------------------------------------------- home: one car, a couple of taps from anything
const isOnM = () => S.mode === 'live' || S.mode === 'demo';
function connLink() {
  if (S.mode === 'demo') return '<button class="connlink tap" data-act="disconnect" style="color:var(--blueT);font-size:17px">Exit demo</button>';
  const name = (B && B.adapterName) || (S.pending && S.pending.adapterName) || store.get('adapter', '') || 'Adapter';
  const c = S.mode === 'live' ? 'var(--green)' : S.mode === 'connecting' ? 'var(--orange)' : 'var(--sec)';
  return '<button class="connlink tap" data-act="settings" aria-label="Adapter ' + (S.mode === 'live' ? 'connected' : S.mode === 'connecting' ? 'connecting' : 'not connected') + '"><i class="dot" style="background:' + c + '"></i>' + esc(name) + '</button>';
}
// Needs attention: Drive Health findings and engine codes (maintenance has its own section below them).
function homeIssues() {
  const out = [], on = isOnM(), sev = { urgent: 0, warn: 1, watch: 2 };
  if (on && HL.d) HL.d.list().forEach((f) => out.push({ sev: f.level, title: f.title, sub: '', attr: 'data-go="health"', glyph: f.level === 'urgent' ? 'urgent' : f.level === 'warn' ? 'caution' : '', icon: 'i-pulse' }));
  const code = (c, s) => out.push({ sev: s, title: c, sub: dtcShort(c) + (s === 'watch' && on ? ' · pending' : ''), attr: 'data-act="openCode" data-code="' + esc(c) + '"', code: true, icon: 'i-engine' });
  if (on && S.codes) { S.codes.stored.forEach((c) => code(c, 'warn')); S.codes.pending.forEach((c) => code(c, 'watch')); }
  else if (!on && VEH && VEH.lastCodes) VEH.lastCodes.list.forEach((c) => code(c, 'watch'));
  if (VEH) svcStatus().filter((x) => x.state === 'over').forEach((x) => out.push({ sev: 'warn', title: x.n, sub: x.label.replace(/ over$/, ' overdue'), attr: 'data-act="openSvc" data-id="' + esc(x.id) + '"', icon: 'i-wrench', glyph: 'caution' }));
  return out.sort((a, b) => sev[a.sev] - sev[b.sev]);
}
function dtcShort(c) {
  const t = dtcText(c, makeKeyNow()) || c;
  return t.replace(/\s*\(.*?\)\s*/g, ' ').replace(/Evaporative Emission( Control)? System/i, 'Fuel vapor system').replace(/\s+/g, ' ').trim();
}
// What needs the driver's attention right now, from the existing severity logic only: the check engine
// light, Drive Health findings, and live readings past the app's alert levels. Saved codes, due dates and
// counts are information and never raise this.
// The urgent banner, small, for the top of the other pages, so it can't be missed away from Home.
function alarmStrip() {
  const at = attention(); if (at.level !== 'urgent') return '';
  const u = at.items.filter((x) => x.level === 'urgent');
  return '<button class="alarm mini tap' + (Date.now() - (S.alarmAt || 0) < 600 ? ' enter' : '') + '" ' + u[0].attr + ' role="alert"><i class="sg urgent" aria-hidden="true"></i><span><b>' + esc(u[0].title) + '</b></span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>';
}
function attention() {
  const items = [], on = isOnM();
  if (on) {
    const R = { cool: 1, volt: 1 };
    Object.keys(R).forEach((k) => {
      const l = readLevel(k, D[k]); if (!l) return;
      const title = k === 'cool' ? (l === 'red' ? 'Engine running hot' : 'Coolant temperature high') : (l === 'red' ? 'Battery voltage low' : 'Battery voltage out of range');
      items.push({ level: l === 'red' ? 'urgent' : 'caution', title, sub: k === 'cool' ? tempStr(D.cool) : D.volt.toFixed(1) + ' V', attr: 'data-go="live"' });
    });
    if (HL.d) HL.d.list().forEach((f) => { if (f.level === 'urgent' || f.level === 'warn') items.push({ level: f.level === 'urgent' ? 'urgent' : 'caution', title: f.title, sub: '', attr: 'data-go="health"' }); });
    if (S.codes && S.codes.mil) items.push({ level: 'caution', title: 'Check engine light on', sub: '', attr: 'data-go="codes"' });
  }
  items.sort((a, b) => (a.level === 'urgent' ? 0 : 1) - (b.level === 'urgent' ? 0 : 1));
  return { level: items.length ? items[0].level : '', items };
}
const ISSUE_IC = { urgent: ['i-oct', 'red', 'Urgent'], warn: ['i-warn', 'orange', 'Check soon'], watch: ['i-eye', 'amber', 'Watch'] };
const reducedMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
// Set a changing number. The new value rises 3px into place, at most once every 300 ms so fast
// updates don't keep restarting it; the text itself is always the latest reading.
function setNum(el, txt) {
  if (!el || el.textContent === txt) return;
  el.textContent = txt;
  const now = Date.now();
  if (reducedMotion() || now - (el._tk || 0) < 300 || el._tk === undefined) { if (el._tk === undefined) el._tk = 0; return; }
  el._tk = now;
  const b = el.classList.contains('tickA');
  el.classList.toggle('tickA', !b); el.classList.toggle('tickB', b);
}
function vehLine(v) {
  if (!v) return '';
  return [v.year, v.make, v.model].filter(Boolean).join(' ') + (v.disp ? ' ' + (+v.disp).toFixed(1) + 'L' + (v.cyl ? ' V' + v.cyl : '') : '');
}
// Big vehicle picture: a photo fills the stage edge to edge; a cut-out (transparent PNG) or the
// drawing stands on the page.
function vehStage(v) {
  const ph = heroPhoto(v), cut = ph && /^data:image\/png/.test(ph.url);
  return '<div class="vstage' + (ph ? (cut ? ' cut' : ' photo') : ' art') + '" aria-label="' + esc(v ? carNick(v) : 'Vehicle') + '">' + heroArt('', v) + '</div>';
}
// The Home stage: a seamless studio (wall into floor, a pool of light where the truck stands). Pure CSS.
function landSVG() { return '<div class="hm-land" aria-hidden="true"></div>'; }
function homeSub(v) {
  if (!v) return '';
  const nick = carNick(v).toLowerCase(), words = String(v.model || '').split(/\s+/).filter((w) => w && !nick.includes(w.toLowerCase()));
  const model = words.length && words.length < String(v.model || '').split(/\s+/).length ? words.join(' ') : [v.make, v.model].filter(Boolean).join(' ');
  return [v.year, model].filter(Boolean).join(' ') + (v.disp ? ' ' + (+v.disp).toFixed(1) + 'L' + (v.cyl ? ' V' + v.cyl : '') : '');
}
// The picture in the stage: the 3D model if one is saved for this car, else a photo, else nothing made up.
function stageView(v, no3d) {
  const id = v && carId(v);
  if (!no3d && id && window.T3 && T3.has(id)) return { html: '', t3: id };
  const ph = heroPhoto(v);
  if (ph) {
    const cut = /^data:image\/png/.test(ph.url);
    return { html: '<img class="carphoto' + (cut ? '' : ' fill') + '" src="' + esc(ph.url) + '" alt="' + esc(vehTitle(v)) + '"' + (v === VEH ? ' onerror="__heroImgFail(this)"' : '') + '>' + (ph.credit ? '<span class="credit">' + esc(ph.credit) + '</span>' : '') };
  }
  return { html: '<div class="hm-empty"><svg class="ic"><use href="#i-truck"/></svg>' + (v ? '<button class="linkbtn tap" data-act="vehicle">Add a 3D model or photo</button>' : '') + '</div>' };
}
// Real tank mpg history (full-to-full fill-ups), oldest first; nothing is made up.
function tankHistory() {
  const r = fillMPGs();
  return r.sorted.filter((x) => r.mpg[x.id]).map((x) => r.mpg[x.id]);
}
function sparkSVG(vals) {
  if (vals.length < 3) return '';
  const v = vals.slice(-12), mn = Math.min.apply(null, v), mx = Math.max.apply(null, v), W = 180, H = 60, p = 5;
  const pt = (x, i) => [p + (i * (W - 2 * p)) / (v.length - 1), H - p - (mx === mn ? 0.5 : (x - mn) / (mx - mn)) * (H - 2 * p)];
  const pts = v.map(pt), last = pts[pts.length - 1], line = pts.map((q) => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join(' ');
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Tank mpg over the last ' + v.length + ' fill-ups, from ' + v[0].toFixed(1) + ' to ' + v[v.length - 1].toFixed(1) + '">' +
    '<defs><linearGradient id="sp-a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--blueT)" stop-opacity=".28"/><stop offset="1" stop-color="var(--blueT)" stop-opacity="0"/></linearGradient></defs>' +
    '<polygon class="spark-area" fill="url(#sp-a)" points="' + pts[0][0].toFixed(1) + ',' + H + ' ' + line + ' ' + last[0].toFixed(1) + ',' + H + '"/>' +
    '<polyline class="spark" points="' + line + '"/><circle class="spark-dot" cx="' + last[0].toFixed(1) + '" cy="' + last[1].toFixed(1) + '" r="4"/></svg>';
}
// Smoothly count a number to its new value (about a third of a second). The final text is always the
// exact latest reading; with Reduce Motion it just changes.
const TW = new Set();
let twRaf = 0;
function tweenNum(el, v, f) {
  if (!el) return;
  if (v === undefined || v === null || Number.isNaN(v)) { el._tv = undefined; el._tw = null; TW.delete(el); el.textContent = '—'; return; }
  const from = el._tw ? el._tw.cur : el._tv;
  el._tv = v; el._fmt = f;
  if (from === undefined || reducedMotion() || Math.abs(from - v) < 1e-9) { el._tw = null; TW.delete(el); el.textContent = f(v); return; }
  el._tw = { a: from, b: v, t0: performance.now(), cur: from };
  TW.add(el);
  if (!twRaf) twRaf = requestAnimationFrame(twStep);
}
function twStep(t) {
  twRaf = 0;
  TW.forEach((el) => {
    const w = el._tw; if (!w || !el.isConnected) { TW.delete(el); return; }
    const k = Math.min(1, (t - w.t0) / 360), e = 1 - Math.pow(1 - k, 3);
    w.cur = w.a + (w.b - w.a) * e;
    el.textContent = el._fmt(k >= 1 ? w.b : w.cur);
    if (k >= 1) { el._tw = null; TW.delete(el); }
  });
  if (TW.size) twRaf = requestAnimationFrame(twStep);
}
const f0 = (x) => nf(Math.round(x)), f1 = (x) => x.toFixed(1);
function renderHome() {
  const c = $('#carcard'); if (!c) return;
  const on = isOnM(), v = VEH, hc = $('#h-conn');
  if (hc) hc.innerHTML = S.mode === 'demo' ? '<button class="connlink tap" data-act="disconnect" style="color:var(--blueT);font-size:17px">Exit demo</button>' : '';
  const name = (B && B.adapterName) || (S.pending && S.pending.adapterName) || store.get('adapter', '') || 'adapter';
  const engineOn = D.rpm !== undefined && D.rpm > 300;
  const conn = S.mode === 'demo' ? ['demo', 'Demo data'] : S.mode === 'live' ? ['live', name + ' connected'] :
    S.mode === 'connecting' ? ['conn', /Reconnect/.test(S.status) ? 'Reconnecting…' : 'Connecting…'] : ['', 'Not connected'];
  if (!v && S.mode === 'off') {
    c.innerHTML = '<div class="hm-id" style="position:static"><div class="hm-name"><h1>Scanner</h1></div></div><div class="firstrun"><svg class="ic"><use href="#i-truck"/></svg><b>No vehicle yet</b><span>Plug in the adapter and turn the key.</span>' +
      '<button class="cta tap" data-act="connect">Connect adapter</button><button class="linkbtn tap" data-act="demo">Try demo</button></div>';
    renderRoots();
    return;
  }
  const sv = stageView(v);
  let h = '<div class="hm-stage">' + landSVG() +
    '<div class="hm-id"><div class="hm-name"><h1>' + esc(v ? carNick(v) : 'Scanner') + '</h1>' +
    (v ? '<button class="iconbtn tap" data-act="vehicle" aria-label="Edit ' + esc(carNick(v)) + '"><svg class="ic" style="width:21px;height:21px"><use href="#i-pencil"/></svg></button>' : '') + '</div>' +
    (v ? '<div class="hm-sub">' + esc(homeSub(v)) + '</div>' : '') +
    '<div class="hm-chips"><button class="lamp tap ' + conn[0] + '" data-act="settings"><i class="dot"></i>' + esc(conn[1]) + '</button>' +
    (on ? '<span class="lamp" id="h-eng"' + (D.rpm === undefined ? ' hidden' : '') + '><span>' + (engineOn ? 'Engine running' : 'Engine off') + '</span></span>' : '') +
    (on && S.codes && S.codes.mil ? '<button class="lamp tap" data-go="codes" style="color:var(--label)"><i class="sg caution" aria-hidden="true"></i>Check engine light on</button>' : '') + '</div></div>' +
    '<div class="hm-view" id="hm-view">' + sv.html + '</div>' +
    (sv.t3 ? '<button class="hm-reset tap" id="hm-reset"><svg class="ic"><use href="#i-orbit"/></svg>Front view</button>' : '') + '</div>';
  const at = attention();
  if (at.level === 'urgent') { const u = at.items.filter((x) => x.level === 'urgent');
    h += '<button class="alarm tap' + (Date.now() - (S.alarmAt || 0) < 600 ? ' enter' : '') + '" ' + u[0].attr + ' role="alert"><i class="sg urgent" aria-hidden="true"></i><span><b>' + esc(u[0].title) + '</b>' + (u.length > 1 ? '<span>and ' + (u.length - 1) + ' more</span>' : u[0].sub ? '<span>' + esc(u[0].sub) + '</span>' : '') + '</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>'; }
  // odometer and codes
  const odo = odoNow();
  const n = on && S.codes ? S.codes.stored.length + S.codes.pending.length : !on && v && v.lastCodes ? v.lastCodes.list.length : null;
  h += '<div class="hm-odo vstate"><button class="odo tap" data-act="tab" data-t="service" aria-label="Odometer">' + (odo !== null ? '<b>' + nf(odo) + '</b><small>mi</small>' : '<span class="add">Add odometer</span>') + '</button>' +
    (n ? '<button class="codechip tap" data-go="codes"><svg class="ic"><use href="#i-engine"/></svg><span><span id="h-codes">' + n + '</span> ' + (on ? (n === 1 ? 'code' : 'codes') : 'saved ' + (n === 1 ? 'code' : 'codes')) + '</span></button>'
      : n === 0 ? '<button class="codechip ok tap" data-go="codes"><svg class="ic"><use href="#i-check"/></svg><span><span id="h-codes">0</span> codes</span></button>' : '') + '</div>';
  if (S.mode === 'connecting') {
    h += '<div class="carrow card3" style="padding:14px 16px"><div class="spin"></div><div class="grow"><b style="font-size:17px">' + (/Reconnect/.test(S.status) ? 'Reconnecting' : 'Connecting') + '</b><span class="s">' + esc(S.status) + '</span></div>' +
      '<button class="btn tap" data-act="cancelConnect" style="height:40px;flex-shrink:0">Cancel</button></div>';
  }
  // three tiles: live readings when connected; saved summaries (labeled) when not
  const tank = fillMPGsOf(F.fills), tm = tripMPG(F.trip);
  const T_ = (cls, attr, icon, inner, label) => '<button class="htile tap ' + cls + '" ' + attr + '><svg class="ic"><use href="#' + icon + '"/></svg><span>' + label + '</span><b>' + inner + '</b></button>';
  const due = svcStatus().filter((x) => x.state === 'over' || x.state === 'soon');
  if (on || (S.mode === 'connecting' && B === null && NAT.held)) {
    h += '<div class="htiles metrics">' +
      T_('', 'data-go="live"', 'i-gaugeic', '<span class="readv" id="h-rpm">—</span>', 'RPM') +
      T_('', 'data-go="live" id="h-coolc"', 'i-thermo', '<span class="readv" id="h-cool">—</span><small>°' + (unit('cool') === '°C' ? 'C' : 'F') + '</small>', 'Coolant') +
      T_('', 'data-go="live" id="h-voltc"', 'i-batt', '<span class="readv" id="h-volt">—</span><small>V</small>', 'Battery') +
      '<button class="levelbar tap" data-go="live" id="h-fuelc"' + (D.fuel === undefined ? ' hidden' : '') + ' aria-label="Fuel level"><svg class="ic"><use href="#i-pump"/></svg><span class="lb">Fuel</span>' +
      '<span class="scale"><span class="trk"><i id="h-fuelbar" style="width:' + (D.fuel || 0) + '%"></i></span><span class="ef"><span>E</span><span>½</span><span>F</span></span></span><b><span id="h-fuel">' + (D.fuel === undefined ? '—' : Math.round(D.fuel)) + '</span><small>%</small></b></button></div>';
  } else {
    const o = svcStatus().find((x) => x.id === 'oil');
    h += '<div class="htiles metrics">' +
      T_('', 'data-act="openMpg" data-mode="fills"', 'i-pump', '<span id="h-mpg">' + (tank ? tank.toFixed(1) : '–') + '</span>', 'Tank mpg') +
      T_('', 'data-act="tab" data-t="service"', 'i-oilcan', o && o.life !== null ? Math.round(o.life * 100) + '<small>%</small>' : '–', 'Oil life') +
      T_('', 'data-act="tab" data-t="service"', 'i-wrench', due.length + '<small>due</small>', 'Service') + '</div>';
  }
  // the main action
  if (on) h += '<button class="cta tap" data-act="scanVehicle"><svg class="ic"><use href="#i-scan"/></svg>' + (S.codesLoading ? 'Scanning…' : 'Scan vehicle') + '</button>';
  else if (S.mode === 'off') h += '<button class="cta tap" data-act="connect"><svg class="ic"><use href="#i-bt"/></svg>Connect to ' + esc(store.get('adapter', '') || 'adapter') + '</button>' +
    (store.get('adapter', '') ? '' : '<button class="linkbtn tap" data-act="demo">Try demo</button>');
  // maintenance and diagnostics
  const over = due.filter((x) => x.state === 'over'), first = over[0] || due[0];
  const msub = first ? [first.n + (first.state === 'over' ? ' overdue' : ' due soon'), first.state === 'over' ? 'orange' : 'amber'] : [svcStatus().some((x) => x.state !== 'unset') ? 'Up to date' : 'Set up', ''];
  const dsub = n ? [n + (n === 1 ? ' code' : ' codes'), ''] : n === 0 ? ['No codes', ''] : [on ? 'Not read yet' : 'Connect to read', ''];
  const chev = '<svg class="ic chev"><use href="#i-chev-r"/></svg>';
  h += '<div class="duo"><button class="tap" data-act="tab" data-t="service"><span class="bubble"><svg class="ic"><use href="#i-wrench"/></svg></span><b>Maintenance</b><span class="s">' + esc(msub[0]) + '</span>' + chev + '</button>' +
    '<button class="tap" data-act="tab" data-t="diag"><span class="bubble"><svg class="ic"><use href="#i-search"/></svg></span><b>Diagnostics</b><span class="s">' + esc(dsub[0]) + '</span>' + chev + '</button></div>';
  // problems, most serious first
  const iss = homeIssues();
  if (iss.length) {
    h += '<div class="cap">Needs attention</div><div class="group issues">' + iss.slice(0, 6).map((x) => {
      const g = x.glyph ? '<i class="sg ' + x.glyph + '" role="img" aria-label="' + (x.glyph === 'urgent' ? 'Urgent' : 'Needs attention') + '"></i>' : '';
      return '<button class="row tap two issue" ' + x.attr + '><svg class="ic rowic" aria-hidden="true"><use href="#' + (x.icon || 'i-info') + '"/></svg><span class="grow"><b' + (x.glyph === 'urgent' ? ' style="color:var(--redT)"' : '') + '>' + g + esc(x.title) + '</b>' +
        (x.sub ? '<span>' + esc(x.sub) + '</span>' : '') + '</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>';
    }).join('') + '</div>';
  }
  // fuel economy: trip mpg while driving, else the tank average with its real history
  const hist = tankHistory();
  if (on && tm) h += '<button class="econ tap" data-act="openMpg" data-mode="trip"><span class="top"><span>Fuel economy</span><em>This trip</em></span><span class="mid"><b class="num"><span id="h-tmpg">' + tm.toFixed(1) + '</span><small>mpg</small></b>' + sparkSVG(hist) + '</span></button>';
  else if (tank) h += '<button class="econ tap" data-act="openMpg" data-mode="fills"><span class="top"><span>Fuel economy</span><em>' + (hist.length >= 3 ? 'Last ' + Math.min(12, hist.length) + ' tanks' : 'Last tank') + '</em></span><span class="mid"><b class="num">' + tank.toFixed(1) + '<small>mpg</small></b>' + sparkSVG(hist) + '</span></button>';
  const rd = S.ready;
  h += '<div class="group">' +
    '<button class="row tap" data-go="ready"><svg class="ic rowic"><use href="#i-leaf"/></svg><span class="grow">Emissions readiness</span><span class="val num" id="h-ready">' + (on && rd ? rd.monitors.filter((m) => m.ready).length + ' of ' + rd.monitors.length : on ? 'Check' : '–') + '</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>' +
    '<button class="row tap" data-go="health"><svg class="ic rowic"><use href="#i-pulse"/></svg><span class="grow">Drive Health</span><span class="val" id="hc-sub"></span><svg class="ic chev"><use href="#i-chev-r"/></svg></button></div>';
  c.innerHTML = h;
  if (sv.t3) T3.attach($('#hm-view'), sv.t3, $('#hm-reset')).then((ok) => {
    const vv = $('#hm-view'); if (ok || !vv || vv.querySelector('canvas')) return;
    vv.innerHTML = stageView(v, true).html; const rb = $('#hm-reset'); if (rb) rb.remove();   // no WebGL or no file: photo instead
  });
  renderRoots();
  renderHealthCard();
  updateHome();
}
// Something changed (codes, readiness, scan...): redraw Home, the other tab roots and the badge.
function renderTiles() { renderHome(); }
function renderRoots() {
  renderTabbar();
  renderDiag(); renderLiveTab(); renderLog(); renderService();
  if (G.shown) renderGarage();
}
function updateHome() {
  if (!isOnM()) { updateFuelCard(); return; }
  const lv = (k, v) => { const l = readLevel(k, v); return l === 'red' ? 'red' : l === 'orange' ? 'orange' : ''; };
  const wrap = (id, lvl) => { const w = $(id); if (w) w.className = 'htile tap' + (lvl ? ' ' + lvl : ''); };
  tweenNum($('#h-rpm'), D.rpm, f0);
  tweenNum($('#h-cool'), D.cool === undefined ? undefined : conv('cool', D.cool), f0); wrap('#h-coolc', lv('cool', D.cool));
  tweenNum($('#h-volt'), D.volt || undefined, f1); wrap('#h-voltc', lv('volt', D.volt));
  const fc = $('#h-fuelc');
  if (fc) { fc.hidden = D.fuel === undefined; if (D.fuel !== undefined) { tweenNum($('#h-fuel'), D.fuel, f0); const b = $('#h-fuelbar'); b.style.width = Math.max(0, Math.min(100, D.fuel)) + '%'; b.classList.toggle('low', D.fuel < 15); } }
  const eng = $('#h-eng');
  if (eng) { eng.hidden = D.rpm === undefined; eng.lastChild.textContent = D.rpm > 300 ? 'Engine running' : 'Engine off'; }
  updateFuelCard();
  if (Date.now() - (HL.cardAt || 0) > 2000) { HL.cardAt = Date.now(); renderHealthCard(); }
}
function updateFuelCard() {
  const t = F.trip, m = tripMPG(t), e = $('#h-tmpg');
  if (e && isOnM() && m) setNum(e, m.toFixed(1));
  odoTick();
}
// Tank mpg from any car's fill-ups (newest full-to-full).
function fillMPGsOf(fills) {
  const f = (fills || []).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.odo || 0) - (b.odo || 0)));
  let prev = null, gal = 0, last = null;
  f.forEach((x) => { if (prev) gal += x.gal; if (x.full && x.odo) { if (prev && x.odo > prev.odo && gal > 0) last = (x.odo - prev.odo) / gal; prev = x; gal = 0; } });
  return last;
}

// ---------------------------------------------------------------- codes
async function loadCodes() {
  if (!B || S.codesLoading) return;
  S.codesLoading = true; renderCodes(); renderTiles();
  try {
    const r = await job(() => B.codes());
    S.codes = r; S.ff = r.ff; if (r.ready) S.ready = r.ready;
    if (r.ok && VEH && S.mode === 'live') { VEH.lastCodes = { at: Date.now(), list: r.stored.concat(r.pending) }; saveVeh(VEH); }
    haptic(r.ok ? 'success' : 'error');
  } catch (e) { S.codes = { ok: false, mil: false, stored: [], pending: [], permanent: [] }; haptic('error'); }
  S.codesLoading = false; renderCodes(); renderTiles();
}
function codeRows(list, tag, cls) {
  return list.map((c) => '<button class="row tap" data-act="openCode" data-code="' + c + '"><span class="grow"><b style="font-weight:600">' + c + '</b><span class="sub">' + esc(dtcText(c, S.makeKey)) +
    '</span></span><span class="chip ' + cls + '">' + tag + '</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>').join('');
}
function renderCodes() {
  const el = $('#codesbody');
  if (!B) { el.innerHTML = ''; return; }
  if (S.codesLoading && !S.codes) { el.innerHTML = '<div class="loading"><div class="spin"></div>Reading codes...</div>'; return; }
  if (!S.codes) { el.innerHTML = ''; return; }
  const c = S.codes, n = c.stored.length + c.pending.length + c.permanent.length;
  let h = '<div style="display:flex;align-items:center;gap:8px;flex-shrink:0">' + (c.mil ? '<i class="sg caution" aria-hidden="true"></i>' : '<span class="dot" style="background:var(--ter)"></span>') + '<b style="font-size:17px;font-weight:600;flex:1">Check engine light ' + (c.mil ? 'on' : 'off') + '</b>' +
    (S.codesLoading ? '<div class="spin" style="width:18px;height:18px"></div>' : '') + '</div>';
  if (!c.ok) h += '<div class="empty"><svg class="ic" style="color:var(--orangeT)"><use href="#i-warn"/></svg><b>Couldn’t read codes</b>Check the key is on, then tap Refresh.</div>';
  else if (!n) h += '<div class="empty"><svg class="ic" style="color:var(--sec)"><use href="#i-checkc"/></svg><b>No codes stored</b>The engine computer has no trouble codes.</div>';
  else {
    if (c.stored.length) h += '<div class="cap">Stored</div><div class="group">' + codeRows(c.stored, 'Stored', 'gray') + '</div>';
    if (c.pending.length) h += '<div class="cap">Pending</div><div class="group">' + codeRows(c.pending, 'Pending', 'orange') + '</div>';
    if (c.permanent.length) h += '<div class="cap">Permanent</div><div class="group">' + codeRows(c.permanent, 'Permanent', 'gray') + '</div><p class="foot">Permanent codes clear themselves after the repair and a few drive cycles.</p>';
  }
  h += '<div class="btns" style="margin-top:6px"><button class="btn tap" data-act="loadCodes"><svg class="ic"><use href="#i-refresh"/></svg>Refresh</button><button class="btn danger tap" data-act="clearEngine">Clear Codes</button></div>';
  el.innerHTML = h;
}
function openCode(code) {
  const ff = S.ff, cell = (v, l) => '<div><b class="num">' + v + '</b><span>' + l + '</span></div>';
  let h = '<div style="font-size:19px;font-weight:600;line-height:24px">' + esc(dtcText(code, makeKeyNow())) + '</div>';
  if (ff && ff.code === code) {
    h += '<div class="cap in">Freeze frame · conditions when it set</div><div class="ff">' +
      cell(ff.rpm !== undefined ? Math.round(ff.rpm).toLocaleString('en-US') : '—', 'RPM') + cell(ff.speed !== undefined ? Math.round(conv('speed', ff.speed)) : '—', unit('speed').toUpperCase()) +
      cell(ff.cool !== undefined ? tempStr(ff.cool).replace(/°[FC]/, '°') : '—', 'COOLANT') + cell(ff.load !== undefined ? Math.round(ff.load) + '%' : '—', 'LOAD') +
      cell(ff.stft1 !== undefined ? pct(ff.stft1) : '—', 'SHORT TRIM') + cell(ff.ltft1 !== undefined ? pct(ff.ltft1) : '—', 'LONG TRIM') + '</div>';
  } else if (ff) h += '<p class="foot" style="text-align:left">The freeze frame was saved for ' + ff.code + ', not this code.</p>';
  const cz = CAUSES[code.split('-')[0]];
  if (cz) h += '<div class="cap in">Common causes</div><ul class="causes">' + cz.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>';
  h += relatedTests(code);
  h += '<p class="foot" style="text-align:left">Look the code up for your exact model before buying parts.</p>';
  openSheet(code, h);
  S.sheetCode = code;   // refreshed when test results arrive
}

// ---------------------------------------------------------------- readiness
async function loadReady() {
  if (!B || S.readyLoading) return;
  S.readyLoading = true; renderReady();
  try { S.ready = await job(() => B.readiness()); } catch (e) { S.ready = null; }
  S.readyLoading = false; renderReady(); renderTiles();
}
function renderReady() {
  const el = $('#readybody');
  if (S.readyLoading && !S.ready) { el.innerHTML = '<div class="loading"><div class="spin"></div>Reading monitors...</div>'; return; }
  if (!S.ready) { el.innerHTML = B ? '<div class="empty"><b>No monitor data</b>Tap Refresh with the key on.</div>' : ''; return; }
  const mons = S.ready.monitors, done = mons.filter((m) => m.ready).length, N = mons.length || 1;
  const r = 46, C = 2 * Math.PI * r, seg = C / N, gap = N > 1 ? 6 : 0;
  let ring = '<circle cx="55" cy="55" r="' + r + '" fill="none" stroke="var(--fill)" stroke-width="11"/>';
  mons.forEach((m, i) => {
    ring += '<circle cx="55" cy="55" r="' + r + '" fill="none" stroke="' + (m.ready ? 'var(--label)' : 'var(--t-ink2)') + '" stroke-opacity="' + (m.ready ? '.85' : '.45') + '" stroke-width="9" stroke-linecap="round" stroke-dasharray="' +
      Math.max(1, seg - gap - 5).toFixed(2) + ' ' + (C - seg + gap + 5).toFixed(2) + '" stroke-dashoffset="' + (-(i * seg) - gap / 2).toFixed(2) + '" transform="rotate(-90 55 55)"/>';
  });
  const notReady = mons.filter((m) => !m.ready);
  el.innerHTML = '<div class="ringcard"><div class="big"><svg viewBox="0 0 110 110" width="110" height="110" role="img" aria-label="' + done + ' of ' + mons.length + ' monitors ready">' + ring + '</svg><b>' + done + '/' + mons.length + '</b></div>' +
    '<p><b>' + (notReady.length ? notReady.length + ' not ready' : 'All ready') + '</b>' + (notReady.length ? 'Many states allow one incomplete monitor on 2001+ vehicles. Monitors complete after normal driving.' : 'Ready for an emissions inspection.') + '</p></div>' +
    '<div class="group">' + mons.map((m) => {
      const link = monLink(m.name), bad = link === 'tests' ? groupFails(MON_GROUP[m.name]) : 0;
      const inner = '<span class="grow">' + m.name + '</span>' + (bad ? '<span class="chip orange">' + bad + ' failed</span>' : '') +
        (m.ready ? '<svg class="ic" style="color:var(--ter)"><use href="#i-check"/></svg><span class="val" style="width:84px">Ready</span>'
          : '<svg class="ic" style="color:var(--ter)"><use href="#i-clock"/></svg><span class="val" style="width:84px;color:var(--label);font-weight:500">Not ready</span>');
      return link ? '<button class="row tap" data-act="openMon" data-mon="' + esc(m.name) + '">' + inner + '<svg class="ic chev"><use href="#i-chev-r"/></svg></button>' : '<div class="row">' + inner + '<span style="width:15px"></span></div>';
    }).join('') + '</div>' +
    (B && B.isCAN ? '<div class="group"><button class="row tap" data-act="openTests"><span class="grow">All test results<span class="sub">The pass/fail numbers behind each monitor</span></span>' +
      (S.tests ? testsChip() : '') + '<svg class="ic chev"><use href="#i-chev-r"/></svg></button></div>' : '') +
    (B && B.isCAN ? '<p class="foot">Tap a monitor to see its test results.</p>' : '');
}
// Readiness monitor -> test-result group (or the Misfire screen)
const MON_GROUP = { 'Catalyst': 'Catalytic converter', 'Heated catalyst': 'Catalytic converter', 'EVAP system': 'EVAP system', 'Secondary air': 'Secondary air',
  'O2 sensor': 'Oxygen sensors', 'O2 heater': 'Oxygen sensor heaters', 'EGR / VVT': 'EGR / VVT', 'Fuel system': 'Fuel system' };
function monLink(name) {
  if (name === 'Misfire') return 'misfire';
  if (!B || !B.isCAN || !MON_GROUP[name]) return null;
  if (S.tests && !S.tests.some((t) => t.group === MON_GROUP[name])) return null;   // nothing reported for it
  return 'tests';
}
const groupFails = (g) => (S.tests ? S.tests.filter((t) => t.group === g && !t.notRun && !t.pass).length : 0);
function openTests(group) {
  S.testsFilter = group || null;
  if (top() === 'tests') renderTests(); else push('tests');
}

// ---------------------------------------------------------------- monitor tests (mode 06)
async function loadTests() {
  if (!B || S.testsLoading) return;
  S.testsLoading = true; renderTests();
  try { S.tests = await job(() => B.monitorTests()); } catch (e) { S.tests = null; }
  S.testsLoading = false; S.testsTried = true; renderTests(); renderTiles();
  if (top() === 'ready') renderReady();
  if (S.sheetCode && $('#sheet').classList.contains('on')) openCode(S.sheetCode);   // fill in "related tests"
}
// Codes first, then test results in the background so the badges and links are ready.
async function loadEngine() {
  S.tests = null; S.testsTried = false;
  await loadCodes();
  if (B && B.isCAN) loadTests();
}

// Which test results go with a trouble code: { group, mids } (mids empty = whole group), or 'misfire'.
function codeTests(code) {
  const m = /^P0(\d{3})$/.exec(code.split('-')[0]);
  if (!m) return null;
  const n = +m[1], at = (a, b) => n >= a && n <= b;
  if (at(300, 312)) return 'misfire';
  if (at(420, 424)) return { group: 'Catalytic converter', mids: [0x21] };
  if (at(430, 434)) return { group: 'Catalytic converter', mids: [0x22] };
  if (n === 441 || n === 496) return { group: 'EVAP system', mids: [0x3D] };
  if (n === 442) return { group: 'EVAP system', mids: [0x3B] };
  if (n === 455) return { group: 'EVAP system', mids: [0x39, 0x3A] };
  if (n === 456) return { group: 'EVAP system', mids: [0x3C] };
  if (n === 457) return { group: 'EVAP system', mids: [0x39] };
  if (at(440, 459)) return { group: 'EVAP system', mids: [] };
  const heater = { 30: 0x41, 31: 0x41, 32: 0x41, 36: 0x42, 37: 0x42, 38: 0x42, 50: 0x45, 51: 0x45, 52: 0x45, 56: 0x46, 57: 0x46, 58: 0x46, 135: 0x41, 141: 0x42, 155: 0x45, 161: 0x46 };
  if (heater[n]) return { group: 'Oxygen sensor heaters', mids: [heater[n]] };
  if (at(130, 167)) return { group: 'Oxygen sensors', mids: [[0x01, 0x02, 0x05, 0x06][Math.floor(n / 10) - 13]] };
  if (n === 171 || n === 172) return { group: 'Fuel system', mids: [0x81] };
  if (n === 174 || n === 175) return { group: 'Fuel system', mids: [0x82] };
  if (at(10, 19)) return { group: 'EGR / VVT', mids: [0x35] };
  if (at(20, 25)) return { group: 'EGR / VVT', mids: [0x36] };
  if (at(400, 409)) return { group: 'EGR / VVT', mids: [0x31] };
  return null;
}
function relatedTests(code) {
  const ct = codeTests(code);
  if (ct === 'misfire') return '<div class="cap in">Related data</div><div class="group"><button class="row tap" data-act="openMisfire"><span class="grow">Misfire counts<span class="sub">Which cylinder is misfiring</span></span><svg class="ic chev"><use href="#i-chev-r"/></svg></button></div>';
  if (!ct || !B || !B.isCAN) return '';
  if (!S.tests) return S.testsLoading ? '<div class="cap in">Related test results</div><div class="loading" style="padding:10px 0"><div class="spin" style="width:18px;height:18px"></div>Reading test results...</div>' : '';
  let list = S.tests.filter((t) => t.group === ct.group && (!ct.mids.length || ct.mids.includes(t.mid)));
  if (!list.length) list = S.tests.filter((t) => t.group === ct.group);
  if (!list.length) return '';
  return '<div class="cap in">Related test results</div><div class="group">' + list.map((t) => '<button class="row tap" data-act="openTests" data-group="' + esc(t.group) + '"><span class="grow"><b style="font-weight:600">' + esc(t.name) + '</b><span class="sub">' + esc(testLimits(t)) + '</span></span>' +
    '<span class="val num"' + (!t.notRun && !t.pass ? ' style="font-weight:600"' : '') + '>' + (t.notRun ? '—' : esc(testVal(t, t.value))) + '</span>' + testChip(t) + '<svg class="ic chev"><use href="#i-chev-r"/></svg></button>').join('') + '</div>';
}
const testChip = (t) => (t.notRun ? '<span class="chip gray">Not run</span>' : t.pass ? '<span class="chip green">Pass</span>' : '<span class="chip orange">Fail</span>');
function testsChip() {
  const bad = S.tests.filter((t) => !t.notRun && !t.pass).length;
  return '<span class="chip ' + (bad ? 'orange">' + bad + ' failed' : 'green">All passed') + '</span>';
}
function testVal(t, x) {
  if (t.unit === '°C') return tempStr(x);
  return x.toLocaleString('en-US', { minimumFractionDigits: t.dec, maximumFractionDigits: t.dec }) + (t.unit ? ' ' + t.unit : '');
}
function testLimits(t) {
  if (t.noMin && t.noMax) return 'No limits set';
  if (t.noMin) return 'Pass: up to ' + testVal(t, t.max);
  if (t.noMax) return 'Pass: at least ' + testVal(t, t.min);
  return 'Pass: ' + testVal(t, t.min) + ' to ' + testVal(t, t.max);
}
const TEST_TIPS = {
  'EVAP system': 'A failed leak test means the system can’t hold vacuum: check the gas cap seal first, then the filler neck, hoses and charcoal canister. A failed purge flow test points to the purge valve (VSV) or its hoses. These go with codes like P0441, P0455 and P0456.',
  'Catalytic converter': 'A failing catalyst test usually sets P0420 / P0430. Fix any misfires or O2 sensor problems first, since they can make a good converter look bad.',
  'Oxygen sensors': 'Slow switch times or a narrow voltage range mean a lazy O2 sensor. It often fails here before it sets a code.',
  'Oxygen sensor heaters': 'A failed heater test usually means the sensor’s heater is open, or there’s a fuse or wiring problem. It usually means replacing the sensor.',
};
function renderTests() {
  const el = $('#testsbody');
  if (S.testsLoading && !S.tests) { el.innerHTML = '<div class="loading"><div class="spin"></div>Reading test results...</div>'; return; }
  const f = S.testsFilter;
  $('#tr-title').textContent = f || 'Test Results';
  if (!S.tests) { el.innerHTML = B ? '<div class="empty"><svg class="ic" style="color:var(--orangeT)"><use href="#i-info"/></svg><b>No test results</b>' + (B.isCAN ? 'This engine computer didn’t report any monitor tests. Try again with the key on.' : 'Test results need a CAN vehicle (most 2008 and newer).') + '</div>' : ''; return; }
  const showAll = '<button class="btn tap" data-act="openTests" style="flex-shrink:0">Show all test results</button>';
  const all = f ? S.tests.filter((t) => t.group === f) : S.tests;
  if (!all.length) { el.innerHTML = '<div class="empty"><svg class="ic" style="color:var(--sec)"><use href="#i-info"/></svg><b>Nothing reported</b>The engine computer has no test results for this monitor.</div>' + showAll; return; }
  const bad = all.filter((t) => !t.notRun && !t.pass), run = all.filter((t) => !t.notRun);
  const groups = [];
  all.forEach((t) => { let g = groups.find((x) => x.name === t.group); if (!g) groups.push(g = { name: t.group, tests: [] }); g.tests.push(t); });
  const hasBad = (g) => g.tests.some((t) => !t.notRun && !t.pass);
  groups.sort((a, b) => hasBad(b) - hasBad(a));
  let h = '<div class="ringcard"><span class="sq" style="background:var(--fill2);color:var(--label);width:52px;height:52px;border-radius:14px;display:flex;align-items:center;justify-content:center;color:#fff;flex-shrink:0"><svg class="ic" style="width:30px;height:30px"><use href="#' + (bad.length ? 'i-warn' : 'i-check') + '"/></svg></span>' +
    '<p><b>' + (bad.length ? bad.length + ' failed' : 'All tests passed') + '</b>' + run.length + ' of ' + all.length + ' tests have run' +
    (all.length > run.length ? '. The rest run during normal driving.' : '.') + '</p></div>';
  groups.forEach((g) => {
    h += '<div class="cap">' + esc(g.name) + '</div><div class="group">' + g.tests.map((t) => {
      const chip = testChip(t);
      return '<div class="row"><span class="grow"><b style="font-weight:600">' + esc(t.name) + '</b><span class="sub">' + esc(t.test) + ' · ' + esc(testLimits(t)) + '</span></span>' +
        '<span class="val num"' + (!t.notRun && !t.pass ? ' style="font-weight:600"' : '') + '>' + (t.notRun ? '—' : esc(testVal(t, t.value))) + '</span>' + chip + '</div>';
    }).join('') + '</div>';
    if (hasBad(g) && TEST_TIPS[g.name]) h += '<div class="tip"><svg class="ic"><use href="#i-info"/></svg><span>' + TEST_TIPS[g.name] + '</span></div>';
  });
  if (f) h += showAll;
  h += '<p class="foot">Results from the engine computer’s last run of each test (Mode 06). Clearing codes erases them until the tests run again. Test numbers 80 and up are defined by the manufacturer. Misfire counts are on the Misfire screen.</p>';
  el.innerHTML = h;
}

// ---------------------------------------------------------------- all systems
const MOD_ICON = (n) => /Engine/.test(n) ? ['i-engine', '#0A84FF'] : /Trans/.test(n) ? ['i-gears', '#30B0C7'] : /ABS|Brake|parking/i.test(n) ? ['i-wheel', '#FF9500']
  : /Airbag/.test(n) ? ['i-seat', '#FF2D55'] : /steer/i.test(n) ? ['i-steer', '#34C759'] : /Hybrid/.test(n) ? ['i-bolt', '#30C452'] : ['i-car', '#5E5CE6'];
function renderSystems() {
  const el = $('#sysbody'), sc = S.scan;
  $('#rescan').style.visibility = sc.state === 'done' ? 'visible' : 'hidden';
  if (!B) { el.innerHTML = ''; return; }
  if (!B.isCAN) { el.innerHTML = '<div class="empty"><svg class="ic" style="color:var(--orangeT)"><use href="#i-info"/></svg><b>Needs a CAN vehicle</b>All Systems works on most 2008+ vehicles (many 2004+). Engine diagnostics still work.</div>'; return; }
  const mk = S.makeKey && VEHICLE_DB[S.makeKey];
  if (sc.state === 'intro') {
    el.innerHTML = '<button class="carcard tap" data-act="pickMake" style="border:0;text-align:left;width:100%"><div class="carrow"><span class="sq" style="background:var(--fill2);color:var(--label);width:46px;height:46px;border-radius:12px"><svg class="ic" style="width:26px;height:26px"><use href="#i-car"/></svg></span>' +
      '<div class="grow"><b>' + esc(mk ? mk.name : 'Choose make') + '</b><span class="s">' + (mk ? mk.modules.length + ' modules in database · tap to change' : 'Tap to choose the vehicle make') + '</span></div><svg class="ic chev" style="color:var(--sec)"><use href="#i-chev-r"/></svg></div></button>' +
      '<p class="foot" style="text-align:left;margin:0 4px">Checks ABS, airbag, transmission, body and more for codes. Key on, engine off is best. Takes 20–60 seconds.</p>' +
      (mk && mk.warnings && mk.warnings._all ? '<div class="tip"><svg class="ic"><use href="#i-info"/></svg><span>' + esc(mk.warnings._all) + '</span></div>' : '') +
      '<button class="btn primary tap" data-act="startScan"' + (mk ? '' : ' disabled') + '>Start Scan</button>';
  } else if (sc.state === 'scanning') {
    const p = sc.n ? (sc.i + 1) / sc.n : 0, C = 2 * Math.PI * 42;
    el.innerHTML = '<div class="center" style="padding-top:30px"><div style="position:relative;width:100px;height:100px"><svg width="100" height="100" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="42" fill="none" stroke="var(--fill)" stroke-width="8"/>' +
      '<circle cx="50" cy="50" r="42" fill="none" stroke="var(--blue)" stroke-width="8" stroke-linecap="round" stroke-dasharray="' + (p * C).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 50 50)" style="transition:stroke-dasharray .2s"/></svg>' +
      '<b class="num" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:700">' + Math.round(p * 100) + '%</b></div>' +
      '<div style="display:flex;flex-direction:column;gap:3px"><b style="font-size:21px;font-weight:600;letter-spacing:-.3px">' + esc(sc.name) + '</b><span class="num" style="font-size:15px;color:var(--sec)">Module ' + (sc.i + 1) + ' of ' + sc.n + ' · ' + sc.results.length + ' found</span></div>' +
      '<div class="found">' + sc.results.map((r) => '<span class="chip green">' + esc(r.mod.name.replace(/ \(.*\)/, '')) + '</span>').join('') + '</div></div>';
  } else {
    const withCodes = sc.results.filter((r) => r.dtcs.length).length;
    el.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:baseline;padding:0 4px"><b style="font-size:17px;font-weight:600">' + sc.results.length + ' modules responded</b><span style="font-size:15px;font-weight:600;color:' + (withCodes ? 'var(--redT)' : 'var(--greenT)') + '">' + (withCodes ? withCodes + ' with codes' : 'All clear') + '</span></div>' +
      (sc.results.length ? '<div class="group">' + sc.results.map((r, i) => {
        const ic = MOD_ICON(r.mod.name), n = r.dtcs.length;
        const right = !r.readOk ? '<span class="val">No access</span>' : n ? '<span class="val" style="color:var(--label);font-weight:600">' + n + (n === 1 ? ' code' : ' codes') + '</span>'
          : '<span class="val">No codes</span>';
        return '<button class="row ic-row tap" data-act="openModule" data-i="' + i + '"><span class="sq sm" style="background:' + ic[1] + '"><svg class="ic"><use href="#' + ic[0] + '"/></svg></span><span class="grow">' + esc(r.mod.name) + '</span>' + right + '<svg class="ic chev"><use href="#i-chev-r"/></svg></button>';
      }).join('') + '</div>' : '<div class="empty"><b>No modules answered</b>Is the key on? Is the right make selected?</div>') +
      '<p class="foot">Modules your vehicle doesn’t have are hidden.</p>';
  }
}
async function startScan() {
  if (!B || S.scan.state === 'scanning' || !S.makeKey) return;
  const mods = modulesFor(S.makeKey);
  S.scan = { state: 'scanning', results: [], i: 0, n: mods.length, name: mods[0].name };
  renderSystems(); renderTiles();
  try {
    const res = await job(() => B.scan(mods, (i, m, out) => { S.scan.i = i; S.scan.name = m.name; S.scan.results = out; if (top() === 'systems') renderSystems(); }));
    S.scan = { state: 'done', results: res, i: 0, n: mods.length, name: '' };
  } catch (e) { S.scan.state = 'intro'; alertBox({ title: 'Scan stopped', msg: e.message || String(e), cancel: false }); }
  renderSystems(); renderTiles();
}
function pickMake() {
  const keys = Object.keys(VEHICLE_DB);
  openSheet('Vehicle Make', '<div class="group">' + keys.map((k) => '<button class="row tap" data-act="setMake" data-k="' + k + '"><span class="grow">' + esc(VEHICLE_DB[k].name) + '</span>' +
    (k === S.makeKey ? '<svg class="ic" style="color:var(--blueT)"><use href="#i-check"/></svg>' : '') + '</button>').join('') + '</div><p class="foot">Detected from the VIN when possible.</p>');
}
function renderModule() {
  const r = S.selMod, el = $('#modbody');
  if (!r) { el.innerHTML = ''; return; }
  $('#m-title').textContent = r.mod.name.replace(/ \/ Brakes/, '');
  const addr = r.mod.tx.toString(16).toUpperCase() + (r.mod.ext >= 0 ? '/' + r.mod.ext.toString(16).toUpperCase().padStart(2, '0') : '');
  const lang = { uds: 'UDS', kwp: 'KWP2000', obd: 'OBD-II' }[r.svc] || '';
  let h = '<span style="font-size:15px;color:var(--sec);padding:0 4px">Module ' + addr + (lang ? ' · ' + lang : '') + '</span>';
  if (r.loading) h += '<div class="loading"><div class="spin"></div>Working...</div>';
  else if (!r.readOk) h += '<div class="empty"><svg class="ic" style="color:var(--orangeT)"><use href="#i-warn"/></svg><b>Codes not readable</b>' + esc(r.note || '') + '</div>';
  else if (!r.dtcs.length) h += '<div class="empty"><svg class="ic" style="color:var(--sec)"><use href="#i-checkc"/></svg><b>No codes stored</b></div>';
  else {
    h += '<div class="group">' + r.dtcs.map((d) => {
      const tag = AllSystems.tag(r.svc, d.status), cls = tag === 'Active' ? 'orange' : 'gray';   // a fault present right now is caution; stored/pending are information
      return '<div class="row"><span class="grow"><b style="font-weight:600">' + d.code + '</b><span class="sub">' + esc(dtcText(d.code, S.makeKey)) + '</span></span><span class="chip ' + cls + '">' + tag + '</span></div>';
    }).join('') + '</div>';
    const eng = S.codes ? S.codes.stored.concat(S.codes.pending) : [];
    if (r.dtcs.some((d) => d.code === 'C1249') && eng.includes('P0504')) h += '<div class="tip"><svg class="ic"><use href="#i-info"/></svg><span>C1249 together with engine code P0504 usually points to the brake light switch.</span></div>';
    if (r.dtcs.some((d) => d.code === 'C1201')) h += '<div class="tip"><svg class="ic"><use href="#i-info"/></svg><span>C1201 means the engine computer has a code. Fix the engine code first; C1201 usually clears with it.</span></div>';
  }
  h += '<div class="btns" style="margin-top:6px"><button class="btn tap" data-act="rereadModule">Re-read</button>' + (r.readOk && r.dtcs.length ? '<button class="btn danger tap" data-act="clearModule">Clear Codes</button>' : '<span></span>') + '</div>';
  el.innerHTML = h;
}
async function rereadModule() {
  const r = S.selMod; if (!r || r.loading) return;
  r.loading = true; renderModule();
  try { await job(() => B.reread(r)); } finally { r.loading = false; }
  renderModule(); renderTiles();
}
function clearModule() {
  const r = S.selMod; if (!r) return;
  let warn = r.mod.warn;
  if (!warn && /Airbag/.test(r.mod.name)) warn = 'If the fault is still there, the airbag light comes straight back. Crash data can’t be erased with any scan tool.';
  if (!warn) warn = 'Erases this module’s stored codes. Lights for faults that are still present will come back.';
  alertBox({ title: 'Clear ' + r.mod.name.replace(/ \/ Brakes/, '') + ' codes?', msg: warn, ok: 'Clear', dest: true, onOk: async () => {
    r.loading = true; renderModule();
    let x;
    try { x = await job(() => B.clearModule(r)); } catch (e) { x = { ok: false, msg: e.message }; }
    if (x.ok) { await job(() => B.reread(r)); hud('Codes cleared'); if (/Engine/.test(r.mod.name)) { S.codes = null; loadEngine(); } }
    else alertBox({ title: 'Clear failed', msg: x.msg, cancel: false });
    r.loading = false; renderModule(); renderTiles();
  } });
}

// ---------------------------------------------------------------- live data screens
let liveBuilt = '';
function gaugeSvg(k) {
  return '<svg viewBox="0 0 112 112" aria-hidden="true"><circle cx="56" cy="56" r="46" fill="none" stroke="var(--t-track)" stroke-width="6" stroke-linecap="round" stroke-dasharray="216.8 289" transform="rotate(135 56 56)"/>' +
    '<circle id="ga-' + k + '" cx="56" cy="56" r="46" fill="none" stroke="var(--t-sweep)" stroke-width="6" stroke-linecap="round" stroke-dasharray="0 289" transform="rotate(135 56 56)" style="transition:stroke-dasharray .3s linear"/></svg>';
}
function buildLive() {
  const key = S.tempU + S.speedU + S.graphKeys.join() + (B ? B.vin : '') + S.makeKey;
  if (liveBuilt === key) return; liveBuilt = key;
  const sup = (k) => !B || B.supported(k);
  $('#gauges').innerHTML = GAUGES.map((k) => '<div class="gauge">' + gaugeSvg(k) + '<div class="gv"><b class="num" id="gv-' + k + '">—</b><span>' + unit(k).toUpperCase() + '</span></div><span class="gl">' + P[k].g + (sup(k) ? '' : ' · n/a') + '</span></div>').join('');
  $('#pidlist').innerHTML = PIDS.filter((p) => sup(p.k)).map((p) => '<div class="row"><span class="grow">' + p.n + '</span><svg class="spark" viewBox="0 0 64 24" preserveAspectRatio="none" aria-hidden="true"><path id="sp-' + p.k + '" fill="none" stroke="' + colVar(p.col) + '" stroke-width="1.8" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>' +
    '<span class="v num"><span id="lv-' + p.k + '">—</span><small>' + unit(p.k) + '</small></span></div>').join('');
  $('#gchips').innerHTML = GRAPH_KEYS.filter(graphable).map((k) => {
    const i = S.graphKeys.indexOf(k);
    return '<button class="pill tap' + (i >= 0 ? ' on' : '') + '" data-act="graphKey" data-k="' + k + '"' + (i >= 0 ? ' style="background:var(--' + SER_COL[i] + ');color:#fff"' : '') + '>' + SHORT[k] + '</button>';
  }).join('');
  segSet('gwin', String(S.gWin));
  renderRecList();
}
const graphable = (k) => (k === 'atf' ? atfItems().length > 0 || (HT.atf && HT.atf.length > 0) : !B || B.supported(k));
function spath(arr, w, h, min, max, pad) {
  pad = pad || 0;
  const n = arr.length, span = (max - min) || 1;
  let d = '';
  for (let i = 0; i < n; i++) {
    const x = n > 1 ? (i / (n - 1)) * w : w;
    const y = pad + (1 - Math.min(1, Math.max(0, (arr[i] - min) / span))) * (h - 2 * pad);
    d += (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
  }
  return d;
}
function range(arr, lo, hi) {
  if (!arr.length) return [0, 1];
  let mn = Math.min.apply(null, arr), mx = Math.max.apply(null, arr);
  if (lo !== undefined) mn = Math.min(mn, lo);
  if (hi !== undefined) mx = Math.max(mx, hi);
  const pad = (mx - mn) * 0.12 || 1;
  return [mn - pad, mx + pad];
}
function updateLive() {
  if (top() !== 'live') return;
  if (S.liveMode === 'gauges') {
    GAUGES.forEach((k) => {
      const p = P[k], v = D[k];
      const f = v === undefined ? 0 : Math.min(1, Math.max(0, (v - p.min) / (p.max - p.min)));
      const a = $('#ga-' + k), lv = readLevel(k, v);
      if (a) { a.setAttribute('stroke-dasharray', (f * 216.8).toFixed(1) + ' 289'); a.setAttribute('stroke', lv === 'red' ? 'var(--red)' : lv === 'orange' ? 'var(--orange)' : 'var(--t-sweep)'); }
      const e = $('#gv-' + k); if (e) { e.textContent = fmt(k, v); e.style.color = lv === 'red' ? 'var(--redT)' : lv === 'orange' ? 'var(--orangeT)' : ''; }
    });
  } else if (S.liveMode === 'list') {
    PIDS.forEach((p) => {
      const e = $('#lv-' + p.k); if (e) e.textContent = fmt(p.k, D[p.k]);
      const sp = $('#sp-' + p.k), arr = (H[p.k] || []).slice(-40);
      if (sp && arr.length > 1) { const r = range(arr); sp.setAttribute('d', spath(arr, 64, 24, r[0], r[1], 2)); }
    });
  } else drawGraph();
}
// ---- charts: up to 3 readings on one chart, each on its own scale; drag across to read values at any moment.
const SER_COL = ['blue', 'orange', 'green'];
const mmss = (ms) => { const s = Math.round(Math.abs(ms) / 1000); return (ms < 0 ? '-' : '') + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const valStr = (k, v) => (v === null || v === undefined ? '—' : fmt(k, v) + (unit(k)[0] === '°' ? '' : ' ') + unit(k));
// ser: [{k, col, pts: [[t, metricValue]]}] -> {svg, stats: [{k, col, min, max, avg, at}]}
function chartSvg(ser, t0, t1, cursorT, live) {
  const W = 360, Ht = 220, top = 12, bot = 22, ph = Ht - top - bot, span = (t1 - t0) || 1;
  const X = (t) => ((t - t0) / span) * W;
  let g = '';
  for (let i = 0; i <= 3; i++) { const y = (top + (i / 3) * ph).toFixed(1); g += '<line x1="0" x2="' + W + '" y1="' + y + '" y2="' + y + '" stroke="var(--sep)" stroke-width="1" vector-effect="non-scaling-stroke"/>'; }
  const stats = ser.map((s, si) => {
    const p = P[s.k], vals = s.pts.map((x) => conv(s.k, x[1]));
    const st = { k: s.k, col: s.col, min: null, max: null, avg: null, at: null };
    if (!vals.length) return st;
    st.min = Math.min.apply(null, s.pts.map((x) => x[1])); st.max = Math.max.apply(null, s.pts.map((x) => x[1]));
    st.avg = s.pts.reduce((a, x) => a + x[1], 0) / s.pts.length;
    const r = s.k === 'rpm' ? range(vals, 0) : s.k === 'speed' ? range(vals, 0, conv('speed', 60)) : p.sign ? range(vals, -10, 10) : range(vals);
    const minSpan = Math.abs(conv(s.k, p.max) - conv(s.k, p.min)) * 0.1;   // a 1-degree wobble shouldn't fill the chart
    if (r[1] - r[0] < minSpan) { const c = (r[0] + r[1]) / 2; r[0] = c - minSpan / 2; r[1] = c + minSpan / 2; }
    if (!p.sign && Math.min.apply(null, vals) >= 0 && r[0] < 0) { r[1] -= r[0]; r[0] = 0; }   // no negative axis for things that can't go negative
    const Y = (v) => top + (1 - Math.min(1, Math.max(0, (v - r[0]) / ((r[1] - r[0]) || 1)))) * ph;
    const step = Math.max(1, Math.floor(s.pts.length / 500));
    let d = '';
    for (let i = 0; i < s.pts.length; i += step) d += (d ? 'L' : 'M') + X(s.pts[i][0]).toFixed(1) + ' ' + Y(vals[i]).toFixed(1);
    if (step > 1) { const l = s.pts.length - 1; d += 'L' + X(s.pts[l][0]).toFixed(1) + ' ' + Y(vals[l]).toFixed(1); }
    if (ser.length === 1 && s.pts.length > 1) g += '<defs><linearGradient id="gfill' + si + '" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="' + colVar(s.col) + '" stop-opacity=".28"/><stop offset="1" stop-color="' + colVar(s.col) + '" stop-opacity="0"/></linearGradient></defs>' +
      '<path d="' + d + 'L' + X(s.pts[s.pts.length - 1][0]).toFixed(1) + ' ' + (top + ph) + 'L' + X(s.pts[0][0]).toFixed(1) + ' ' + (top + ph) + 'Z" fill="url(#gfill' + si + ')"/>';
    g += '<path d="' + d + '" fill="none" stroke="' + colVar(s.col) + '" stroke-width="2.2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>';
    if (si === 0) [0, 3].forEach((i) => { const v = r[1] - (i / 3) * (r[1] - r[0]); g += '<text x="6" y="' + (top + (i / 3) * ph + (i ? -4 : 12)).toFixed(1) + '" font-size="11" fill="' + colVar(s.col) + '">' + (Math.abs(v) >= 1000 ? (v / 1000).toFixed(1) + 'k' : v.toFixed(Math.abs(v) < 20 && p.d ? 1 : 0)) + '</text>'; });
    let pt = s.pts[s.pts.length - 1];
    if (cursorT !== null) { pt = null; for (let i = s.pts.length - 1; i >= 0; i--) if (s.pts[i][0] <= cursorT) { pt = s.pts[i]; break; } }
    st.at = pt ? pt[1] : null;
    if (cursorT !== null && pt) g += '<circle cx="' + X(cursorT).toFixed(1) + '" cy="' + Y(conv(s.k, pt[1])).toFixed(1) + '" r="4" fill="' + colVar(s.col) + '" stroke="var(--card)" stroke-width="2"/>';
    return st;
  });
  if (cursorT !== null) g += '<line x1="' + X(cursorT).toFixed(1) + '" x2="' + X(cursorT).toFixed(1) + '" y1="' + top + '" y2="' + (top + ph) + '" stroke="var(--label)" stroke-opacity=".5" stroke-width="1" vector-effect="non-scaling-stroke"/>';
  const lab = (t) => (live ? (t1 - t < 500 ? 'now' : mmss(t - t1)) : mmss(t - t0));
  g += '<text x="6" y="' + (Ht - 7) + '" font-size="11" fill="var(--sec)">' + lab(t0) + '</text><text x="' + W / 2 + '" y="' + (Ht - 7) + '" font-size="11" fill="var(--sec)" text-anchor="middle">' + lab(t0 + span / 2) + '</text>' +
    '<text x="' + (W - 6) + '" y="' + (Ht - 7) + '" font-size="11" fill="var(--sec)" text-anchor="end">' + lab(t1) + '</text>';
  return { svg: g, stats };
}
function legendHtml(out, cursorT, t0, t1, live) {
  return out.stats.map((s) => '<span class="lg"><i style="background:' + colVar(s.col) + '"></i>' + SHORT[s.k] + ' <b class="num">' + valStr(s.k, s.at) + '</b></span>').join('') +
    (cursorT !== null ? '<span class="lg at num">' + (live ? mmss(cursorT - t1) : mmss(cursorT - t0)) + '</span>' : '');
}
function statsHtml(out) {
  if (!out.stats.some((s) => s.min !== null)) return '';
  return '<div class="row gst"><span class="grow"></span><span>Min</span><span>Avg</span><span>Max</span></div>' + out.stats.map((s) => '<div class="row gst"><span class="grow"><i style="background:' + colVar(s.col) + '"></i>' + SHORT[s.k] + '</span>' +
    ['min', 'avg', 'max'].map((m) => '<span class="num">' + (s[m] === null ? '—' : fmt(s.k, s[m])) + '</span>').join('') + '</div>').join('');
}
// Drag (or tap) across a chart to put a cursor on it; ctx.cur is 0..1 across the chart.
function bindScrub(el, ctx, redraw) {
  if (!el || el.dataset.scrub) return;
  el.dataset.scrub = '1';
  const pos = (e) => { const r = el.getBoundingClientRect(); return Math.min(1, Math.max(0, ((e.clientX || 0) - r.left) / (r.width || 1))); };
  el.addEventListener('pointerdown', (e) => { ctx.hold = true; if (ctx.cur === null) ctx.t1 = Date.now(); ctx.cur = pos(e); clearTimeout(ctx.tm); redraw(true); });
  el.addEventListener('pointermove', (e) => { if (ctx.hold) { ctx.cur = pos(e); redraw(true); } });
  const up = () => { if (!ctx.hold) return; ctx.hold = false; if (!ctx.sticky) ctx.tm = setTimeout(() => { ctx.cur = null; redraw(true); }, 2500); };
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((n) => el.addEventListener(n, up));
}
const GL = { cur: null, hold: false, t1: 0, drawn: 0 };
function drawGraph(force) {
  if (!force && Date.now() - GL.drawn < 250) return;
  GL.drawn = Date.now();
  bindScrub($('#gchart'), GL, drawGraph);
  const t1 = GL.cur !== null ? GL.t1 : Date.now(), t0 = t1 - S.gWin * 1000;
  const ser = S.graphKeys.map((k, i) => ({ k, col: SER_COL[i], pts: (HT[k] || []).filter((p) => p[0] >= t0 && p[0] <= t1) }));
  const cursorT = GL.cur === null ? null : t0 + GL.cur * (t1 - t0);
  const out = chartSvg(ser, t0, t1, cursorT, true);
  $('#gsvg').innerHTML = out.svg;
  $('#glegend').innerHTML = legendHtml(out, cursorT, t0, t1, true);
  $('#gstats').innerHTML = statsHtml(out);
}
function drawFuel() {
  if (top() !== 'fuel') return;
  const W = 360, Ht = 230, lo = -20, hi = 20, y = (v) => ((1 - (v - lo) / (hi - lo)) * Ht).toFixed(1);
  let g = '<rect x="0" y="' + y(10) + '" width="' + W + '" height="' + (y(-10) - y(10)).toFixed(1) + '" fill="var(--label)" opacity=".05"/>' +
    '<line x1="0" x2="' + W + '" y1="' + y(0) + '" y2="' + y(0) + '" stroke="var(--sep)" stroke-width="1" vector-effect="non-scaling-stroke"/>';
  [10, -10].forEach((v) => { g += '<text x="' + (W - 8) + '" y="' + (parseFloat(y(v)) - 4) + '" text-anchor="end" font-size="11" fill="var(--sec)">' + (v > 0 ? '+' : '') + v + '%</text>'; });
  [['stft1', 'blue', 1], ['ltft1', 'blue', .45], ['stft2', 'orange', 1], ['ltft2', 'orange', .45]].forEach((s) => {
    const a = H[s[0]] || []; if (a.length > 1) g += '<path d="' + spath(a, W, Ht, lo, hi) + '" fill="none" stroke="' + colVar(s[1]) + '" stroke-opacity="' + s[2] + '" stroke-width="2.2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>';
  });
  $('#fsvg').innerHTML = g;
  const tot = (a, b) => (D[a] !== undefined ? D[a] + (D[b] || 0) : null);
  const b1 = tot('stft1', 'ltft1'), b2 = tot('stft2', 'ltft2');
  $('#f-b1').textContent = b1 === null ? '—' : pct(b1); $('#f-b2').textContent = b2 === null ? 'n/a' : pct(b2);
  const st = $('#f-status');
  if (b1 === null) { st.textContent = '—'; st.className = 'chip gray'; }
  else { const ok = Math.abs(b1) < 10 && (b2 === null || Math.abs(b2) < 10); st.textContent = ok ? 'Normal' : 'Check'; st.className = 'chip ' + (ok ? 'green' : 'orange'); }
}

// ---------------------------------------------------------------- misfire
async function loadMis() {
  if (!B || S.misLoading) return;
  S.misLoading = true; renderMis();
  try { S.mis = await job(() => B.misfire()); } catch (e) { S.mis = null; }
  S.misLoading = false; renderMis(); renderTiles();
}
function renderMis() {
  const el = $('#misbody');
  if (S.misLoading && !S.mis) { el.innerHTML = '<div class="loading"><div class="spin"></div>Reading misfire counters...</div>'; return; }
  if (!S.mis) { el.innerHTML = B ? '<div class="empty"><svg class="ic" style="color:var(--orangeT)"><use href="#i-info"/></svg><b>No misfire data</b>' + (B.isCAN ? 'This engine computer doesn’t report per-cylinder counts.' : 'Per-cylinder counts need a CAN vehicle.') + '</div>' : ''; return; }
  const key = S.misMode, data = S.mis.map((m) => m[key]), mx = Math.max(8, Math.max.apply(null, data));
  const worst = data.indexOf(Math.max.apply(null, data));
  el.innerHTML = '<div class="seg" data-seg="mis"><span class="ind"></span><button data-val="cur">This drive</button><button data-val="avg">Recent average</button></div>' +
    '<div class="bars">' + S.mis.map((m, i) => '<div class="bar"><b class="num">' + data[i] + '</b><div class="track"><div class="fillb" style="height:' + Math.max(3, data[i] / mx * 100) + '%;background:' + (i === worst && data[i] >= 3 ? 'var(--orange)' : 'var(--t-sweep)') + '"></div></div><span>CYL ' + m.cyl + '</span></div>').join('') + '</div>' +
    '<div class="tip"><svg class="ic"><use href="#i-info"/></svg><span>' + (data[worst] >= 3 ? 'Cylinder ' + S.mis[worst].cyl + ' is misfiring most. Swap its coil with a neighbouring cylinder; if the misfires move, it’s the coil.' : 'No cylinder stands out. A few counts per drive are normal.') + '</span></div>' +
    '<p class="foot">Counts come from the engine computer’s own misfire monitor (Mode 06). Tap Refresh after a drive.</p>';
  segSet('mis', key);
}

// ---------------------------------------------------------------- extra data
function initExtra() {
  const mk = S.makeKey && VEHICLE_DB[S.makeKey];
  if (!S.extra.length && mk && mk.live) S.extra = mk.live.map((p) => ({ p, v: null, state: 0, fails: 0, h: [] }));
  drawExtra(true);
}
function drawExtra(full) {
  const el = $('#extrabody');
  if (!B) { el.innerHTML = ''; return; }
  if (!S.extra.length) { el.innerHTML = '<div class="empty"><svg class="ic" style="color:var(--sec)"><use href="#i-thermo"/></svg><b>Nothing for this make yet</b>Extra data is only defined for Toyota so far.</div>'; return; }
  const ok = S.extra.filter((x) => x.state === 1).slice(0, 2);
  const key = ok.map((x) => x.p.name).join('|') + S.extra.map((x) => x.state).join('');
  if (full || el.dataset.key !== key) {
    el.dataset.key = key;
    el.innerHTML = (ok.length ? '<div class="bigcards">' + ok.map((x, i) => '<div class="bigcard"><span class="cap in">' + esc(x.p.name) + '</span><div class="bv num"><b id="xb' + i + '">—</b><span>' + (S.tempU === 'F' ? '°F' : '°C') + '</span></div><svg id="xs' + i + '" viewBox="0 0 160 28" preserveAspectRatio="none" aria-hidden="true"></svg></div>').join('') + '</div>' : '') +
      '<div class="group">' + S.extra.map((x, i) => '<div class="row"><span class="grow">' + esc(x.p.name) + '</span><span class="val num" id="xr' + i + '"></span></div>').join('') + '</div>' +
      '<p class="foot">Rows are model-year specific; only the matching ones show values. Transmission temperature formulas come from owner forums. Sanity-check them against outside temperature on a cold start.</p>';
  }
  ok.forEach((x, i) => {
    const b = $('#xb' + i); if (b) b.textContent = tempStr(x.v).replace(/°[FC]/, '');
    const s = $('#xs' + i); if (s && x.h.length > 1) { const r = range(x.h); s.innerHTML = '<path d="' + spath(x.h, 160, 28, r[0], r[1], 3) + '" fill="none" stroke="var(--' + (i ? 'green' : 'orange') + ')" stroke-width="2.2" stroke-linecap="round" vector-effect="non-scaling-stroke"/>'; }
  });
  S.extra.forEach((x, i) => {
    const e = $('#xr' + i); if (!e) return;
    e.textContent = x.state === 1 ? tempStr(x.v) : x.state === 2 ? 'Not on this vehicle' : 'Checking...';
    e.style.color = x.state === 1 ? 'var(--label)' : '';
  });
}

// ---------------------------------------------------------------- recording
// Recordings are kept in the app (last 12, metric values) so they can be replayed on the chart or shared as CSV.
// A custom alert saves one by itself from the last 10 minutes of history: 2 minutes before it fired and 30 seconds after.
let RECS = [];
const REC_KEYS = () => PIDS.map((p) => p.k).concat(['atf']);
const r2 = (v) => Math.round(v * 100) / 100;
function recsLoad() { try { RECS = JSON.parse(store.get('recs', '[]')) || []; } catch (e) { RECS = []; } }
function recsSave() {
  for (let tries = 0; tries < 8; tries++) {
    try { localStorage.setItem('scanner.recs', JSON.stringify(RECS)); return true; } catch (e) { if (RECS.length <= 1) return false; RECS.shift(); }
  }
  return false;
}
function recNew(name, at) { return { id: 'r' + Date.now().toString(36) + Math.floor(Math.random() * 1e4), name, at, vehicle: vehicleName(), secs: 0, keys: [], t: [], v: {} }; }
// Keep only readings that have data, store it, and return it (null if too short)
function recFinish(r) {
  r.keys = Object.keys(r.v).filter((k) => P[k] && r.v[k].some((x) => x !== null));
  Object.keys(r.v).forEach((k) => { if (!r.keys.includes(k)) delete r.v[k]; });
  r.secs = r.t.length ? r.t[r.t.length - 1] : 0;
  if (r.t.length < 3 || !r.keys.length) return null;
  RECS.push(r); RECS = RECS.slice(-12);
  if (!recsSave()) hud('Saved for now (storage full)', 'i-info');
  return r;
}
function recFromHistory(from, until, name) {
  const keys = Object.keys(HT).filter((k) => P[k] && HT[k].some((p) => p[0] >= from && p[0] <= until));
  if (!keys.length) return null;
  const r = recNew(name, from), idx = {};
  keys.forEach((k) => { idx[k] = 0; r.v[k] = []; });
  for (let t = from; t <= until; t += 500) {
    r.t.push(+((t - from) / 1000).toFixed(1));
    keys.forEach((k) => {
      const a = HT[k]; let i = idx[k];
      while (i + 1 < a.length && a[i + 1][0] <= t) i++;
      idx[k] = i;
      const p = a[i];
      r.v[k].push(p && p[0] <= t && t - p[0] < 15000 ? r2(p[1]) : null);
    });
  }
  return recFinish(r);
}
function recTick() {
  if (!S.rec) return;
  const now = performance.now();
  if (now - S.lastRec < 200) return;
  S.lastRec = now;
  const r = S.recObj;
  r.t.push(+((now - S.recStart) / 1000).toFixed(1));
  REC_KEYS().forEach((k) => { (r.v[k] = r.v[k] || []).push(D[k] === undefined || D[k] === null ? null : r2(D[k])); });
  const s = Math.floor((now - S.recStart) / 1000);
  $('#rectxt').textContent = 'REC ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  if (r.t.length >= 9000) ACT.rec();   // 30-minute cap keeps storage in check
}
const recWhen = (r) => new Date(r.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function renderRecList() {
  const el = $('#grecs');
  if (el) el.innerHTML = RECS.length ? '<div class="cap">Saved recordings</div><div class="group">' + recListHtml() + '</div>' : '';
  if (top() === 'recs') renderRecs();
}
function recCsv(r) {
  const header = ['time_s'].concat(r.keys.map((k) => k + '_' + unit(k).replace('°', 'deg').replace('/', 'per')));
  return [header.join(',')].concat(r.t.map((t, i) => [t].concat(r.keys.map((k) => { const v = r.v[k][i]; return v === null || v === undefined ? '' : (+conv(k, v).toFixed((P[k].d || 0) + 1)).toString(); })).join(','))).join('\n');
}
// ---- replay a saved recording on the same chart
const GR = { rec: null, keys: [], cur: null, hold: false, sticky: true, t1: 0 };
function openRec(id) {
  const r = RECS.find((x) => x.id === id);
  if (!r) return;
  const pref = ['cool', 'atf', 'rpm', 'speed', 'volt', 'load'];
  GR.rec = r; GR.cur = null;
  GR.keys = (r.alertKey ? [r.alertKey] : []).concat(pref, r.keys).filter((k, i, a) => r.keys.includes(k) && a.indexOf(k) === i).slice(0, 3);
  GR.order = GR.keys.concat(r.keys.filter((k) => !GR.keys.includes(k)));   // chosen readings first so they're all on screen
  closeSheet();
  if (top() === 'replay') renderReplay(); else push('replay');
}
function renderReplay() {
  const r = GR.rec;
  if (!r) return;
  $('#rp-title').textContent = r.name.length > 26 ? r.name.slice(0, 25) + '…' : r.name;
  $('#rp-chips').innerHTML = (GR.order || r.keys).map((k) => { const i = GR.keys.indexOf(k); return '<button class="pill tap' + (i >= 0 ? ' on' : '') + '" data-act="replayKey" data-k="' + k + '"' + (i >= 0 ? ' style="background:var(--' + SER_COL[i] + ');color:#fff"' : '') + '>' + SHORT[k] + '</button>'; }).join('');
  $('#rp-info').textContent = recWhen(r) + ' · ' + mmss(r.secs * 1000) + (r.vehicle ? ' · ' + r.vehicle : '');
  drawReplay();
}
function drawReplay() {
  const r = GR.rec;
  if (!r) return;
  bindScrub($('#rp-chart'), GR, drawReplay);
  const t0 = 0, t1 = Math.max(1000, r.secs * 1000);
  const ser = GR.keys.map((k, i) => ({ k, col: SER_COL[i], pts: r.t.map((t, j) => [t * 1000, r.v[k][j]]).filter((p) => p[1] !== null && p[1] !== undefined) }));
  const cursorT = GR.cur === null ? null : t0 + GR.cur * (t1 - t0);
  const out = chartSvg(ser, t0, t1, cursorT, false);
  $('#rp-svg').innerHTML = out.svg;
  $('#rp-legend').innerHTML = legendHtml(out, cursorT, t0, t1, false);
  $('#rp-stats').innerHTML = statsHtml(out);
}
function recSavedSheet(r) {
  openSheet('Recording Saved', '<div style="font-size:19px;font-weight:600;line-height:24px">' + esc(r.name) + '</div><p class="foot" style="text-align:left;margin:0">' + mmss(r.secs * 1000) + ' · ' + r.keys.length + ' readings. It’s saved under Live Data › Graph.</p>' +
    '<div class="btns"><button class="btn primary tap" data-act="openRec" data-id="' + r.id + '">View</button><button class="btn tap" data-act="shareRec" data-id="' + r.id + '">Share CSV</button></div>');
}
async function shareRec(id) {
  const r = RECS.find((x) => x.id === id);
  if (r) await shareCsv(recCsv(r), 'scan_' + new Date(r.at).toISOString().slice(0, 16).replace(/[-:T]/g, '') + '.csv');
}
async function shareCsv(csv, name) {
  if (NativeTransport.available()) { nativePost({ op: 'share', name, data: csv }); return; }
  try {
    const file = new File([csv], name, { type: 'text/csv' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    hud('Saved ' + name);
  } catch (e) { alertBox({ title: 'Couldn’t save the log', msg: 'This browser blocked the download.', cancel: false }); }
}

// ---------------------------------------------------------------- settings & adapter check
function settings() {
  const seg = (name, opts, cur) => '<div class="seg" data-seg="' + name + '" style="width:170px"><span class="ind"></span>' + opts.map((o) => '<button data-val="' + o[0] + '">' + o[1] + '</button>').join('') + '</div>';
  const row = (l, ctl) => '<div class="row"><span class="grow">' + l + '</span>' + ctl + '</div>';
  const info = (l, v) => '<div class="row"><span class="grow">' + l + '</span><span class="val num" style="max-width:60%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(v) + '</span></div>';
  let h = '<div class="group">' + row('Appearance', seg('theme', [['dark', 'Dark'], ['light', 'Light']])) + row('Temperature', seg('temp', [['F', '°F'], ['C', '°C']])) + row('Speed', seg('speedu', [['mph', 'mph'], ['kmh', 'km/h']])) + '</div>';
  if (B) {
    h += '<div class="cap">Vehicle</div><div class="group"><button class="row tap" data-act="vehicle"><span class="grow">' + esc(vehicleName()) + '</span><span class="val">Photo, color, details</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>' +
      info('VIN', B.vin || 'Not reported') + info('Make', S.makeKey ? VEHICLE_DB[S.makeKey].name : 'Unknown') + info('Protocol', B.protoDesc || '—') + '</div>';
    h += '<div class="cap">Adapter</div><div class="group">' + info('Device', B.adapterName) + info('Chip', B.chip || '—') +
      '<button class="row tap" data-act="check"><span class="grow" style="color:var(--blueT)">Run Adapter Check</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>' +
      '<button class="row tap" data-act="disconnect"><span class="grow" style="color:var(--redT)">' + (S.mode === 'demo' ? 'Exit Demo' : 'Disconnect') + '</span></button></div>';
  } else {
    h += '<div class="group"><button class="row tap" data-act="connect"><span class="grow" style="color:var(--blueT)">Connect Adapter</span></button><button class="row tap" data-act="demo"><span class="grow" style="color:var(--blueT)">Try Demo</span></button></div>';
  }
  h += '<div class="group"><button class="row tap" data-act="openAlerts"><span class="grow">Custom Alerts<span class="sub">' + (AL.rules.filter((r) => r.on).length ? AL.rules.filter((r) => r.on).length + ' on' : 'Set your own limits') + '</span></span><svg class="ic chev"><use href="#i-chev-r"/></svg></button></div>';
  h += '<div class="cap">While driving</div><div class="group"><div class="row"><span class="grow">Keep screen on while connected</span><button class="switch tap' + (KA.on ? ' on' : '') + '" data-act="kaToggle" aria-label="Keep screen on while connected"><i></i></button></div></div>' +
    '<p class="foot" style="text-align:left;margin:0 4px">iPhone pauses the app when the screen locks, and MPG stops counting. Leave this on (with the phone on a charger) for full trips.</p>';
  h += natSettingsHtml();
  h += lgSettingsHtml();
  h += '<p class="foot">Works with Bluetooth LE OBD adapters (ELM327-compatible or OBDLink CX)' + (NativeTransport.available() ? '.' : ' in the Bluefy browser.') + '</p>';
  openSheet('Settings', h);
  segSet('theme', S.theme); segSet('temp', S.tempU); segSet('speedu', S.speedU);
}
async function runCheck() {
  if (!B) return;
  openSheet('Adapter Check', '<div class="loading"><div class="spin"></div>Testing the adapter...</div>');
  let res;
  try { res = await job(() => B.check()); } catch (e) { res = [{ name: 'Check failed', ok: false, detail: e.message || String(e) }]; }
  const icon = (ok) => ok === true ? '<span class="sq sm" style="background:var(--fill2);color:var(--sec)"><svg class="ic"><use href="#i-check"/></svg></span>'
    : ok === false ? '<span class="sq sm" style="background:var(--red)"><svg class="ic"><use href="#i-x"/></svg></span>' : '<span class="sq sm" style="background:#8E8E93"><svg class="ic"><use href="#i-minus"/></svg></span>';
  const bad = res.filter((r) => r.ok === false).map((r) => r.name);
  const verdict = !bad.length ? 'Everything this app needs works with your adapter.'
    : bad.some((b) => /addressed|headers|filter/.test(b)) ? 'Engine diagnostics work, but this adapter can’t talk to individual modules. All Systems and Extra Data need a better adapter (e.g. OBDLink CX).'
    : bad.includes('Extended addressing') ? 'Almost everything works. Toyota body/gateway modules will be skipped in All Systems.' : 'Some features may not work. See the red items.';
  $('#sh-b').innerHTML = '<div class="tip"><svg class="ic"><use href="#i-info"/></svg><span>' + verdict + '</span></div><div class="group">' +
    res.map((r) => '<div class="row ic-row">' + icon(r.ok) + '<span class="grow"><span>' + esc(r.name) + '</span><span class="sub" style="white-space:normal">' + esc(r.detail) + '</span></span></div>').join('') + '</div>';
}


// ---------------------------------------------------------------- CarPlay / Lock Screen gauges (iPhone app only)
// The page sends the chosen values to the iPhone app about once a second; the app shows them as a Live Activity,
// which iOS 26 puts on the CarPlay Dashboard and the Lock Screen. When the phone locks, the app keeps reading
// these gauges itself (BLEBridge.swift) and hands the trip totals back when you return.
const LG_ITEMS = {
  cool: { n: 'Coolant', pids: ['cool'] },
  volt: { n: 'Battery', pids: ['volt'] },
  tmpg: { n: 'Trip mpg', pids: 'fuel' },
  speed: { n: 'Speed', pids: ['speed'] },
  rpm: { n: 'Engine speed', pids: ['rpm'] },
  codes: { n: 'Codes', pids: [] },
  impg: { n: 'Instant mpg', pids: 'fuel' },
  cost: { n: 'Trip cost', pids: 'fuel' },
  dist: { n: 'Distance', pids: 'fuel' },
  time: { n: 'Trip time', pids: 'fuel' },
  fuel: { n: 'Fuel level', pids: ['fuel'] },
  oil: { n: 'Oil temp', pids: ['oil'] },
  iat: { n: 'Intake temp', pids: ['iat'] },
  load: { n: 'Engine load', pids: ['load'] },
  tps: { n: 'Throttle', pids: ['tps'] },
};
const LG_MAX = 4;   // the card has room for four; Settings lets you pick 1 to 4
const LG = { on: store.get('lg.on', '1') === '1', keys: (store.get('lg.keys', 'cool,volt,tmpg,codes') || '').split(',').filter((k) => LG_ITEMS[k]).slice(0, LG_MAX), last: 0, started: false, paused: false };
if (!LG.keys.length) LG.keys = ['cool', 'volt', 'tmpg', 'codes'];
const lgActive = () => LG.on && NativeTransport.available() && S.mode === 'live' && !!B;
const codeCount = () => (S.codes ? S.codes.stored.length + S.codes.pending.length : -1);
function lgPollKeys() {
  if (!lgActive()) return [];
  const out = [];
  LG.keys.forEach((k) => { const p = LG_ITEMS[k].pids; (p === 'fuel' ? fuelKeys() : p).forEach((x) => { if (!out.includes(x)) out.push(x); }); });
  return out;
}
function lgItem(k) {
  const it = { label: LG_ITEMS[k].n, value: '—', unit: '', level: 0 };
  const has = (x) => D[x] !== undefined && D[x] !== null && !isNaN(D[x]);
  switch (k) {
    case 'cool': case 'oil': case 'iat':
      if (has(k)) { it.value = String(Math.round(conv(k, D[k]))); it.unit = unit(k); if (k !== 'iat' && D[k] >= (k === 'oil' ? 130 : 110)) it.level = 2; else if (k !== 'iat' && D[k] >= (k === 'oil' ? 120 : 104)) it.level = 1; }
      break;
    case 'tmpg': { const m = tripMPG(F.trip); it.unit = 'mpg'; if (m !== null) it.value = m.toFixed(1); break; }
    case 'impg': it.unit = 'mpg'; if (F.inst !== null && F.inst !== undefined) it.value = F.inst.toFixed(1); break;
    case 'cost': it.label = 'Trip cost'; if (F.trip) it.value = money(F.trip.gal * F.price); break;
    case 'volt': if (has('volt')) { it.value = D.volt.toFixed(1); it.unit = 'V'; it.level = D.volt < 11.8 ? 2 : D.volt < 12.2 ? 1 : 0; } break;
    case 'speed': if (has('speed')) { it.value = fmt('speed', D.speed); it.unit = unit('speed'); } break;
    case 'codes': { const n = codeCount(); if (n >= 0) it.value = String(n); break; }   // a count is information, never colored
    case 'dist': if (F.trip) { it.value = (S.speedU === 'mph' ? F.trip.miles : F.trip.miles * 1.609).toFixed(1); it.unit = S.speedU === 'mph' ? 'mi' : 'km'; } break;
    case 'time': if (F.trip) { const m = Math.floor((F.trip.secs || 0) / 60); it.value = m >= 60 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : m + 'm'; } break;
    default: if (has(k)) { it.value = fmt(k, D[k]); it.unit = unit(k); }
  }
  return it;
}
function lgAlert() {
  if (D.cool !== undefined && D.cool >= 110) return 'Engine hot: ' + tempStr(D.cool);
  if (D.volt !== undefined && D.volt < 11.8) return 'Battery low: ' + D.volt.toFixed(1) + ' V';
  if (D.volt !== undefined && D.rpm > 500 && D.volt < 12.6) return 'Not charging: ' + D.volt.toFixed(1) + ' V';
  const ca = alActive()[0];
  if (ca) return alText(ca);
  const w = HL.d && HL.d.worst();
  if (w && w.level !== 'watch') return w.title;
  return null;
}
function lgCfg() {
  return { vehicle: vehicleName(), keys: LG.keys, tempF: S.tempU === 'F', mph: S.speedU === 'mph', fuel: B && B.supported('maf') ? 'maf' : (B && ['map', 'rpm', 'iat'].every((k) => B.supported(k)) ? 'sd' : ''),
    disp: (VEH && VEH.disp) || 2.5, price: F.price, miles: F.trip ? F.trip.miles : 0, gal: F.trip ? F.trip.gal : 0, voltPid: !!(B && B.e && B.e.sup && B.e.sup[0x42]),
    labels: LG.keys.map((k) => LG_ITEMS[k].n), codes: codeCount() };
}
function lgTick(force) {
  if (NAT.on || !lgActive() || LG.paused) return;   // the app's engine fills the card itself
  const now = Date.now();
  if (!force && now - LG.last < 1000) return;
  LG.last = now; LG.started = true;
  try { nativePost({ op: 'gauges', action: 'update', vehicle: vehicleName(), items: LG.keys.map(lgItem), alert: lgAlert() || '', cfg: lgCfg() }); } catch (e) { /* ignore */ }
}
function lgEnd() { if (NAT.on) return; if (LG.started) { LG.started = false; try { nativePost({ op: 'gauges', action: 'end' }); } catch (e) { /* ignore */ } } }
function lgSettingsHtml() {
  if (!NativeTransport.available()) return '<div class="cap">CarPlay and Lock Screen</div><div class="group"><div class="row"><span class="grow">Live gauges</span><span class="val">iPhone app only</span></div></div>';
  return '<div class="cap">CarPlay and Lock Screen</div><div class="group"><div class="row"><span class="grow">Live gauges</span><button class="switch tap' + (LG.on ? ' on' : '') + '" data-act="lgToggle" aria-label="Live gauges"><i></i></button></div>' +
    (LG.on ? '<button class="row tap" data-act="lgPicker"><span class="grow">Shown</span><span class="val">' + esc(LG.keys.map((k) => LG_ITEMS[k].n).join(', ')) + '</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>' : '') + '</div>';
}
// Pick up to four items for the Live Activity. Order = the order you picked them.
function lgPicker() {
  const n = LG.keys.length;
  openSheet('CarPlay and Lock Screen', '<div class="cap" id="lg-count">' + n + ' of ' + LG_MAX + ' picked</div><div class="group" id="lg-list">' + Object.keys(LG_ITEMS).map((k) => {
    const i = LG.keys.indexOf(k);
    return '<button class="row tap" data-act="lgPick" data-k="' + k + '" aria-pressed="' + (i >= 0) + '"><span class="grow">' + LG_ITEMS[k].n + '</span>' +
      (i >= 0 ? '<span class="val num">' + (i + 1) + '</span><svg class="ic" style="color:var(--blueT)"><use href="#i-check"/></svg>' : '<span class="ic"></span>') + '</button>';
  }).join('') + '</div><p class="foot" style="text-align:left;margin:0 4px">Shown in the order you pick them. Tap one to remove it.</p>');
}
// ---------------------------------------------------------------- drive health
// health.js does the thinking; this feeds it live readings, runs the slower checks every few minutes,
// shows what it finds, and keeps a short history of drives per vehicle (for trends later).
const HL = { d: null, rot: 0, loop: 0, deepAt: 0, deepBusy: false, offSince: 0, drives: [], vin: null, demo0: 0, lastDraw: 0 };
const hlNow = () => (S.mode === 'demo' ? HL.demo0 + (Date.now() - HL.demo0) * 8 : Date.now());   // the demo runs 8x so findings show up quickly
const hlKey = () => 'health.drives.' + (HL.vin || 'none');
const HL_LEVEL = { urgent: ['red', 'Urgent'], warn: ['orange', 'Worth a look'], watch: ['gray', 'Keep an eye on'] };
function hlLoad(vin) {
  HL.vin = vin || 'none';
  try { HL.drives = JSON.parse(store.get(hlKey(), '[]')) || []; } catch (e) { HL.drives = []; }
}
function hlStart() {
  HL.demo0 = Date.now(); HL.offSince = 0; HL.deepAt = 0;
  HL.d = new DriveHealth({ disp: (VEH && VEH.disp) || 0, temp: tempStr, describe: (c) => dtcText(c, S.makeKey),
    has: (k) => !!B && (k === 'misfire' ? !!B.isCAN : B.supported(k)) });
}
function hlPollKeys() {
  if (!HL.d || !B) return [];
  HL.loop++;
  if (top() === 'live' && S.liveMode === 'graph' && HL.loop % 4) return [];   // keep the graph fast
  const ks = HEALTH_KEYS.filter((k) => B.supported(k)), out = ['rpm', 'speed'];
  for (let i = 0; i < 2 && ks.length; i++) out.push(ks[HL.rot++ % ks.length]);
  return out;
}
function hlFeed(k, v) {
  if (!HL.d) return;
  const t = hlNow();
  HL.d.feed(t, k, v);
  if (k === 'rpm') {   // engine off for 15 s after running = the drive is over
    if (v < 50 && HL.d.runMs > 0) { if (!HL.offSince) HL.offSince = t; else if (t - HL.offSince > 15000) { hlFinish(true); return; } }
    else HL.offSince = 0;
  }
  hlEvents();
}
function hlEvents() {
  if (!HL.d) return;
  const ev = HL.d.drain();
  if (!ev.length) return;
  const u = ev.find((f) => f.level === 'urgent');
  if (u) { hud(u.title, 'i-warn'); lgTick(true); }
  else if (ev.some((f) => f.level === 'warn')) hud('Drive Health: worth a look', 'i-pulse');
  renderHealthCard();
  if (top() === 'health') renderHealth();
}
// Pending codes and misfire counts need their own requests, so they run every 3 minutes, not every poll.
function hlDeep() {
  if (!HL.d || HL.deepBusy || !B || LG.paused || document.hidden || !HL.d.running()) return;
  const now = Date.now();
  if (!HL.deepAt) { HL.deepAt = now + 20000; return; }
  if (now < HL.deepAt) return;
  HL.deepAt = now + 180000; HL.deepBusy = true;
  const d = HL.d;
  job(async () => ({ p: await B.pendingCodes(), m: B.isCAN ? await B.misfire() : null }))
    .then((r) => { if (HL.d === d) { d.setPending(r.p); if (r.m) d.setMisfire(r.m); hlEvents(); } })
    .catch(() => {}).finally(() => { HL.deepBusy = false; });
}
// Save the drive (if it was a real one) and start watching the next. show = open the summary.
function hlFinish(show, end) {
  const d = HL.d;
  HL.d = null; HL.offSince = 0;
  if (d && d.runMs >= 2 * 60000) {
    const s = d.summary();
    s.vehicle = vehicleName();
    if (S.mode === 'live') { HL.drives.push(s); HL.drives = HL.drives.slice(-30); store.set(hlKey(), JSON.stringify(HL.drives)); }
    if (show) openDriveSheet(s, true);
  }
  if (!end && (S.mode === 'live' || S.mode === 'demo')) hlStart();
  renderHealthCard();
  if (top() === 'health') renderHealth();
}
function renderHealthCard() {
  const sub = $('#hc-sub');
  if (!sub) return;
  const on = (S.mode === 'live' || S.mode === 'demo') && HL.d;
  const w = on ? HL.d.worst() : null, n = on ? HL.d.list().filter((f) => f.level !== 'watch').length : 0;
  sub.className = 'val';
  if (!on) { sub.textContent = HL.drives.length ? 'Last drive saved' : ''; return; }
  if (w && w.level === 'urgent') { sub.textContent = 'Urgent'; sub.className = 'val red'; }
  else if (n) { sub.textContent = n + ' to look at'; sub.className = 'val orange'; }
  else sub.textContent = w ? '1 to watch' : 'Watching';
}
function driveVerdict(s) {
  const n = s.findings.filter((f) => f.level !== 'watch').length;
  return s.findings.some((f) => f.level === 'urgent') ? 'something urgent' : n ? n + ' thing' + (n > 1 ? 's' : '') + ' to look at' : 'nothing looked off';
}
function findingCards(list) {
  return list.map((f) => '<div class="hfind"><div class="hft"><span class="chip ' + HL_LEVEL[f.level][0] + '">' + HL_LEVEL[f.level][1] + '</span><b>' + esc(f.title) + '</b></div><p>' + esc(f.detail) + '</p></div>').join('');
}
function checkRows(checks) {
  return '<div class="group">' + checks.map((c) => {
    const right = c.state === 'ok' ? '<svg class="ic" style="color:var(--ter)"><use href="#i-check"/></svg>'
      : c.state === 'wait' ? '<svg class="ic" style="color:var(--sec)"><use href="#i-clock"/></svg>'
        : '<span class="chip ' + HL_LEVEL[c.state][0] + '">' + HL_LEVEL[c.state][1] + '</span>';
    return '<div class="row"><span class="grow">' + esc(c.name) + (c.note ? '<span class="sub">' + esc(c.note) + '</span>' : '') + '</span>' + right + '</div>';
  }).join('') + '</div>';
}
const driveWhen = (s) => new Date(s.start).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const driveLen = (s) => Math.max(1, Math.round(s.secs / 60)) + ' min';
function openDriveSheet(s, justEnded) {
  let h = '<div style="font-size:19px;font-weight:600;line-height:24px">' + (justEnded ? 'Drive finished' : esc(driveWhen(s))) + ' · ' + driveLen(s) + '</div>';
  h += s.findings.length ? findingCards(s.findings) : '<div class="tip"><svg class="ic"><use href="#i-check"/></svg><span>Nothing looked off on this drive.</span></div>';
  const ran = s.checks.filter((c) => c.state !== 'wait');
  if (ran.length) h += '<div class="cap in">Checked</div>' + checkRows(ran.map((c) => Object.assign({}, c, { note: '' })));
  h += '<p class="foot" style="text-align:left">Hints from patterns in the live data, not a diagnosis.</p>';
  openSheet(justEnded ? 'Drive Health' : 'Past drive', h);
}
function renderHealth() {
  HL.lastDraw = Date.now();
  const el = $('#healthbody');
  const on = (S.mode === 'live' || S.mode === 'demo') && HL.d;
  let h = '';
  if (!on) {
    h += '<div class="ringcard"><span class="hsq" style="background:var(--fill);color:var(--sec)"><svg class="ic"><use href="#i-pulse"/></svg></span><p><b>Not connected</b>Connect and drive with the app open. It watches the live data and tells you if something looks off.</p></div>';
  } else {
    const list = HL.d.list(), w = list[0], checks = HL.d.checks(), okN = checks.filter((c) => c.state === 'ok').length;
    const col = w && w.level === 'urgent' ? 'var(--red)' : 'var(--fill2);color:var(--label)';   // only urgent fills the tile
    const n = list.filter((f) => f.level !== 'watch').length;
    const head = !w ? (okN ? 'Looking good' : 'Watching') : w.level === 'urgent' ? w.title : n ? n + ' thing' + (n > 1 ? 's' : '') + ' worth a look' : 'Something to keep an eye on';
    const sub = !w ? (okN ? okN + ' checks passed so far. More fill in as you drive.' : 'Keep the app open while you drive. Checks fill in as the engine warms up and you idle and cruise.')
      : 'Details are below. These are hints from the data, not a diagnosis.';
    h += '<div class="ringcard"><span class="hsq" style="background:' + col + '"><svg class="ic"><use href="#' + (w ? 'i-warn' : 'i-pulse') + '"/></svg></span><p><b>' + esc(head) + '</b>' + sub + '</p></div>';
    if (list.length) h += '<div class="cap">This drive</div>' + findingCards(list);
    h += '<div class="cap">Checks</div>' + checkRows(checks);
    h += '<button class="btn tap" data-act="finishDrive" style="flex-shrink:0">Finish drive &amp; save summary</button>';
  }
  if (HL.drives.length) {
    h += '<div class="cap">Past drives</div><div class="group">' + HL.drives.slice().reverse().slice(0, 10).map((s, i) => {
      const u = s.findings.some((f) => f.level === 'urgent'), n = s.findings.filter((f) => f.level !== 'watch').length;
      return '<button class="row tap" data-act="openDrive" data-i="' + (HL.drives.length - 1 - i) + '"><span class="grow">' + esc(driveWhen(s)) + '<span class="sub">' + driveLen(s) + ' · ' + esc(driveVerdict(s)) + '</span></span>' +
        '<span class="chip ' + (u ? 'red">Urgent' : n ? 'orange">' + n : 'green">OK') + '</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>';
    }).join('') + '</div>';
  }
  h += '<div class="group"><button class="row tap" data-act="openAlerts"><span class="grow">Custom alerts<span class="sub">Your own limits, like coolant above 220°F</span></span><svg class="ic chev"><use href="#i-chev-r"/></svg></button></div>';
  h += '<p class="foot">Drive Health looks for patterns in the live data, like fuel trims, warm-up, charging voltage and misfires. It only flags things that last, but it can’t see everything, so it isn’t a diagnosis. Keep the app open while you drive.</p>';
  el.innerHTML = h;
}

// ---------------------------------------------------------------- custom alerts
// The owner's own limits ("coolant above 220°F"). A rule fires after its condition lasts 3 s, clears after 5 s back
// inside the limit, beeps (optional), shows a bar at the bottom and on CarPlay, logs it, and saves a recording.
const AL_KEYS = ['cool', 'atf', 'volt', 'speed', 'rpm', 'oil', 'iat', 'load', 'tps', 'maf', 'map', 'timing', 'stft1', 'ltft1', 'stft2', 'ltft2', 'fuel', 'amb'];
const AL = { rules: [], sound: true, log: [], st: {}, snaps: [], audio: null, snooze: 0, atfAt: 0, atfIdx: -1, edit: null };
const AL_PRESETS = [
  { k: 'cool', op: 'above', v: (220 - 32) * 5 / 9, run: true, why: 'Running hot' },
  { k: 'atf', op: 'above', v: (230 - 32) * 5 / 9, run: true, why: 'Towing or hauling' },
  { k: 'volt', op: 'below', v: 13.0, run: true, why: 'Charging problem' },
  { k: 'speed', op: 'above', v: 80 * 1.609, run: false, why: 'Speed reminder' },
];
const atfItems = () => ((S.makeKey && VEHICLE_DB[S.makeKey] && VEHICLE_DB[S.makeKey].live) || []).filter((p) => /ATF/.test(p.name));
const alAvail = (k) => (k === 'atf' ? atfItems().length > 0 : !B || B.supported(k));
const unconv = (k, x) => { const p = P[k]; if (p.conv === 'temp' && S.tempU === 'F') return (x - 32) * 5 / 9; if (p.conv === 'speed' && S.speedU === 'mph') return x * 1.609; return x; };
const alText = (r) => P[r.k].n + (r.op === 'below' ? ' below ' : ' above ') + valStr(r.k, r.v);
function alLoad() {
  try { AL.rules = JSON.parse(store.get('alerts.rules', '[]')) || []; } catch (e) { AL.rules = []; }
  try { AL.log = JSON.parse(store.get('alerts.log', '[]')) || []; } catch (e) { AL.log = []; }
  AL.sound = store.get('alerts.sound', '1') === '1';
}
function alSave() {
  store.set('alerts.rules', JSON.stringify(AL.rules)); store.set('alerts.log', JSON.stringify(AL.log.slice(-30))); store.set('alerts.sound', AL.sound ? '1' : '0');
}
function alPollKeys() {
  if (!B) return [];
  const out = [];
  AL.rules.forEach((r) => { if (r.on && r.k !== 'atf' && !out.includes(r.k)) out.push(r.k); if (r.on && r.run && !out.includes('rpm')) out.push('rpm'); });
  return out;
}
// Toyota transmission temp needs a manufacturer request, so it's read every 15 s (5 s while it's on the graph).
async function alReadAtf() {
  if (!B || S.mode !== 'live' || S.busy || top() === 'extra') return;
  const onGraph = top() === 'live' && S.liveMode === 'graph' && S.graphKeys.includes('atf');
  if (!onGraph && !AL.rules.some((r) => r.on && r.k === 'atf')) return;
  if (Date.now() - AL.atfAt < (onGraph ? 5000 : 15000)) return;
  AL.atfAt = Date.now();
  const items = atfItems(), order = AL.atfIdx >= 0 ? [items[AL.atfIdx]] : items;
  for (const p of order) {
    if (!p || S.busy) return;
    S.inRead = true;
    let v = null;
    try { v = await B.readExtra(p); } catch (e) { v = null; } finally { S.inRead = false; }
    if (v !== null && v !== undefined) { AL.atfIdx = items.indexOf(p); D.atf = v; pushH('atf', v); alCheck('atf', v); return; }
  }
}
function alCheck(k, v) {
  if (v === null || v === undefined || isNaN(v)) return;
  const now = Date.now();
  for (const r of AL.rules) {
    if (!r.on || r.k !== k) continue;
    const run = !r.run || D.rpm > 400, hyst = (P[k].max - P[k].min) * 0.02;
    const st = AL.st[r.id] || (AL.st[r.id] = { since: 0, clear: 0, active: false, peak: null, cur: null });
    const bad = run && (r.op === 'above' ? v > r.v : v < r.v);
    const back = !run || (r.op === 'above' ? v < r.v - hyst : v > r.v + hyst);
    if (!st.active) {
      if (!bad) { st.since = 0; continue; }
      if (!st.since) st.since = now;
      if (now - st.since >= 3000) alFire(r, st, v);
    } else {
      st.cur = v; st.peak = r.op === 'above' ? Math.max(st.peak, v) : Math.min(st.peak, v);
      if (back) { if (!st.clear) st.clear = now; if (now - st.clear >= 5000) { st.active = false; st.since = 0; st.clear = 0; } } else st.clear = 0;
      alBar();
    }
  }
}
function alFire(r, st, v) {
  const now = Date.now(), title = alText(r);
  Object.assign(st, { active: true, peak: v, cur: v, at: now, clear: 0 });
  const entry = { id: r.id, k: r.k, title, at: now, peak: v };
  AL.log.push(entry); AL.log = AL.log.slice(-30); alSave();
  if (r.rec !== false) AL.snaps.push({ name: 'Alert: ' + title, from: now - 120000, until: now + 30000, entry, k: r.k });
  AL.snooze = 0;
  hud(title, 'i-bell'); alBeep(); alBar(); lgTick(true);
  if (top() === 'alerts') renderAlerts();
}
// Alert recordings wait until 30 s after the alert, then are cut from the last 10 minutes of history.
function alSnaps() {
  if (!AL.snaps.length) return;
  const now = Date.now();
  AL.snaps = AL.snaps.filter((s) => {
    if (now < s.until) return true;
    const r = recFromHistory(s.from, s.until, s.name);
    if (r) { r.alertKey = s.k; recsSave(); s.entry.recId = r.id; alSave(); if (top() === 'alerts') renderAlerts(); }
    return false;
  });
}
function alActive() { return AL.rules.filter((r) => r.on && AL.st[r.id] && AL.st[r.id].active); }
function alBar() {
  const bar = $('#alertbar');
  if (!bar) return;
  const a = alActive()[0];
  if (!a || Date.now() < AL.snooze) { bar.classList.remove('on'); document.body.classList.remove('hasbar'); return; }
  const st = AL.st[a.id];
  $('#ab-t').textContent = alText(a) + ' · now ' + valStr(a.k, st.cur);
  bar.classList.add('on'); document.body.classList.add('hasbar');
}
function alAudio() {
  try {
    if (!AL.audio) { const C = window.AudioContext || window.webkitAudioContext; if (C) AL.audio = new C(); }
    if (AL.audio && AL.audio.state === 'suspended') AL.audio.resume();
  } catch (e) { /* no audio */ }
}
function alBeep() {
  if (!AL.sound) return;
  try {
    alAudio();
    const a = AL.audio; if (!a) return;
    [0, 0.28].forEach((d) => {
      const o = a.createOscillator(), g = a.createGain(), t = a.currentTime + d;
      o.frequency.value = 880; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + 0.22);
    });
  } catch (e) { /* no audio */ }
}
function renderAlerts() {
  const el = $('#alertsbody');
  const sw = (on, act, id) => '<button class="switch tap' + (on ? ' on' : '') + '" data-act="' + act + '"' + (id ? ' data-id="' + id + '"' : '') + ' aria-label="On or off"><i></i></button>';
  let h = '';
  const act = alActive();
  if (act.length) h += '<div class="cap">Active now</div><div class="group">' + act.map((r) => { const st = AL.st[r.id]; return '<div class="row"><span class="dot" style="background:var(--red)"></span><span class="grow"><b style="font-weight:600">' + esc(alText(r)) + '</b><span class="sub">Now ' + esc(valStr(r.k, st.cur)) + ' · ' + (r.op === 'above' ? 'peak ' : 'lowest ') + esc(valStr(r.k, st.peak)) + '</span></span></div>'; }).join('') + '</div>';
  h += '<div class="cap">Your alerts</div>';
  if (!AL.rules.length) h += '<div class="empty"><svg class="ic" style="color:var(--sec)"><use href="#i-bell"/></svg><b>No alerts yet</b>Set your own limits, like coolant above 220°F. Start from a suggestion below or add your own.</div>';
  else h += '<div class="group">' + AL.rules.map((r) => '<div class="row"><button class="grow rowbtn tap" data-act="editAlert" data-id="' + r.id + '"><span>' + esc(alText(r)) + '</span><span class="sub">' +
    [r.run ? 'Engine running' : 'Any time', r.rec !== false ? 'records it' : ''].filter(Boolean).join(' · ') + (alAvail(r.k) ? '' : ' · not on this vehicle') + '</span></button>' + sw(r.on, 'toggleAlert', r.id) + '</div>').join('') + '</div>';
  h += '<button class="btn primary tap" data-act="editAlert" style="flex-shrink:0">Add Alert</button>';
  const sug = AL_PRESETS.map((p, i) => Object.assign({ i }, p)).filter((p) => alAvail(p.k) && !AL.rules.some((r) => r.k === p.k && r.op === p.op));
  if (sug.length) h += '<div class="cap">Suggestions</div><div class="group">' + sug.map((p) => '<button class="row tap" data-act="addPreset" data-i="' + p.i + '"><span class="grow">' + esc(alText(p)) + '<span class="sub">' + p.why + '</span></span><span class="textbtn" style="height:auto">Add</span></button>').join('') + '</div>';
  h += '<div class="group"><div class="row"><span class="grow">Sound<span class="sub">Two short beeps when an alert goes off</span></span>' + sw(AL.sound, 'alertSound') + '</div></div>';
  if (AL.log.length) h += '<div class="cap">Recent alerts</div><div class="group">' + AL.log.slice().reverse().slice(0, 10).map((l) => {
    const sub = new Date(l.at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) + ' · reached ' + valStr(l.k, l.peak);
    const has = l.recId && RECS.some((r) => r.id === l.recId);
    return (has ? '<button class="row tap" data-act="openRec" data-id="' + l.recId + '">' : '<div class="row">') + '<span class="grow">' + esc(l.title) + '<span class="sub">' + esc(sub) + (has ? ' · recording' : '') + '</span></span>' + (has ? '<svg class="ic chev"><use href="#i-chev-r"/></svg></button>' : '</div>');
  }).join('') + '</div>';
  h += '<p class="foot">Alerts work while the app is open and connected. One goes off after the reading stays past your limit for 3 seconds, shows at the bottom of the screen' + (NativeTransport.available() ? ' and on CarPlay' : '') + ', and saves a recording of the 2 minutes before and 30 seconds after.</p>';
  el.innerHTML = h;
}
function editAlert(id) {
  const r = id ? AL.rules.find((x) => x.id === id) : null;
  AL.edit = Object.assign({ id: '', k: 'cool', op: 'above', v: (220 - 32) * 5 / 9, on: true, run: true, rec: true }, r || {});
  const e = AL.edit, keys = AL_KEYS.filter((k) => alAvail(k) || k === e.k);
  const sw = (on, act) => '<button class="switch tap' + (on ? ' on' : '') + '" data-act="' + act + '" aria-label="On or off"><i></i></button>';
  openSheet(r ? 'Edit Alert' : 'New Alert',
    '<div class="group"><div class="row"><span class="grow">Reading</span><select id="al-k" class="sel">' + keys.map((k) => '<option value="' + k + '"' + (k === e.k ? ' selected' : '') + '>' + esc(P[k].n) + '</option>').join('') + '</select></div>' +
    '<div class="row"><span class="grow">Alert when it goes</span><div class="seg" data-seg="alop" style="width:150px"><span class="ind"></span><button data-val="above">Above</button><button data-val="below">Below</button></div></div>' +
    '<div class="row"><span class="grow">Limit</span><input type="number" id="al-v" inputmode="decimal" step="any" value="' + (+conv(e.k, e.v).toFixed(P[e.k].d || 0)) + '"><span class="val" id="al-u" style="min-width:34px;text-align:left">' + esc(unit(e.k)) + '</span></div></div>' +
    '<div class="group"><div class="row"><span class="grow">Only with the engine running</span>' + sw(e.run, 'alRun') + '</div><div class="row"><span class="grow">Save a recording when it goes off</span>' + sw(e.rec !== false, 'alRec') + '</div></div>' +
    '<button class="btn primary tap" data-act="saveAlert">Save</button>' + (r ? '<button class="btn danger tap" data-act="deleteAlert">Delete Alert</button>' : ''));
  segSet('alop', e.op);
  $('#al-k').onchange = (ev) => { const k = ev.target.value, x = parseFloat($('#al-v').value); e.v = isNaN(x) ? e.v : unconv(e.k, x); e.k = k; $('#al-u').textContent = unit(k); };
}
function saveAlert() {
  const e = AL.edit, x = parseFloat($('#al-v').value);
  if (isNaN(x)) { hud('Enter a number', 'i-info'); return; }
  e.k = $('#al-k').value; e.v = unconv(e.k, x);
  if (!e.id) { e.id = 'a' + Date.now().toString(36); AL.rules.push(e); } else AL.rules = AL.rules.map((r) => (r.id === e.id ? e : r));
  delete AL.st[e.id];
  alSave(); closeSheet(); renderAlerts(); alBar(); hud('Alert saved', 'i-bell');
}

// ---------------------------------------------------------------- tab roots: Live, Diagnose, Log
const isOn = () => S.mode === 'live' || S.mode === 'demo';
function makeKeyNow() { return S.makeKey || (VEH && VEH.vin && makeFromVIN(VEH.vin)) || store.get('make', null); }
function makeName() { const k = makeKeyNow(); return k && VEHICLE_DB[k] ? VEHICLE_DB[k].name.split(' / ')[0] : 'Maker'; }
// Same limits Drive Health uses, so a number turns orange/red where a finding would show up.
function readLevel(k, v) {
  if (v === undefined || v === null || isNaN(v)) return '';
  if (k === 'cool') return v >= 110 ? 'red' : v >= 104 ? 'orange' : '';
  if (k === 'volt') { const run = D.rpm > 500; return run ? (v < 12.6 ? 'red' : v < 13.0 || v > 15.0 ? 'orange' : '') : v < 12.2 ? 'orange' : ''; }
  if (k === 'trim') return Math.abs(v) >= 25 ? 'red' : Math.abs(v) >= 10 ? 'orange' : '';
  return '';
}
const LT_TILES = [['rpm', 'Engine speed', 0, 6000], ['speed', 'Speed', 0, 160], ['cool', 'Coolant', 40, 120], ['volt', 'Battery', 10, 16]];
const TACH_MAX = 7000;   // scale only; no redline is drawn (we don't know a verified one)
const TACH_A = 120;   // the scale runs from -120° to +120°
const tachAngle = (rpm) => -TACH_A + 2 * TACH_A * Math.max(0, Math.min(1, (rpm || 0) / TACH_MAX));
const navRow = (o) => '<button class="row tap" ' + o.attr + '>' + (o.icon ? '<svg class="ic rowic" aria-hidden="true"><use href="#' + o.icon + '"/></svg>' : '') + '<span class="grow">' + esc(o.label) + '</span>' +
  '<span class="val' + (o.cls ? ' ' + o.cls : '') + '"' + (o.id ? ' id="' + o.id + '"' : '') + '>' + (o.val || '') + '</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>';
function connectCard(msg) {
  const conn = S.mode === 'connecting';
  return conn ? '<div class="loading" style="padding:8px 4px;justify-content:flex-start"><div class="spin"></div>' + esc(S.status || 'Connecting...') + '</div>'
    : '<div class="group" style="margin-top:12px"><button class="row tap act" data-act="connect"><span class="grow">Connect Adapter</span></button>' +
      (store.get('adapter', '') ? '' : '<button class="row tap act" data-act="demo"><span class="grow">Try Demo</span></button>') + '</div>';
}
const rootHead = (title, extra) => '<div class="hhead"><span class="grow"></span>' + (extra || '') + connLink() + '</div><div class="htitle"><h1>' + title + '</h1></div>';
// Instrument panel. The dials are drawn once; each reading only turns a needle and moves a sweep
// (CSS eases both), and the digital windows count to the new number.
const arcPt = (cx, cy, r, a) => [cx + r * Math.sin(a * Math.PI / 180), cy - r * Math.cos(a * Math.PI / 180)];
const arcD = (cx, cy, r, a0, a1) => { const p = arcPt(cx, cy, r, a0), q = arcPt(cx, cy, r, a1); return 'M' + p[0].toFixed(2) + ' ' + p[1].toFixed(2) + ' A' + r + ' ' + r + ' 0 ' + (a1 - a0 > 180 ? 1 : 0) + ' 1 ' + q[0].toFixed(2) + ' ' + q[1].toFixed(2); };
const TACH_R = 134, TACH_LEN = TACH_R * 240 * Math.PI / 180;
// Tachometer: machined bezel, graduated chapter ring, a thin sweep outside the marks, a tapered needle
// over a metal hub, and a recessed window for rpm and speed. 0-7000 is the scale only; no redline is drawn.
function tachSVG() {
  const c = 150;
  let ticks = '';
  for (let k = 0; k <= TACH_MAX / 250; k++) {
    const a = -TACH_A + 2 * TACH_A * k / (TACH_MAX / 250), mj = k % 4 === 0, md = !mj && k % 2 === 0;
    const p1 = arcPt(c, c, 126, a), p2 = arcPt(c, c, mj ? 110 : md ? 116 : 119, a);
    ticks += '<line class="tk' + (mj ? ' mj' : md ? ' md' : '') + '" x1="' + p1[0].toFixed(1) + '" y1="' + p1[1].toFixed(1) + '" x2="' + p2[0].toFixed(1) + '" y2="' + p2[1].toFixed(1) + '"/>';
    if (mj) { const q = arcPt(c, c, 95, a); ticks += '<text class="tl" x="' + q[0].toFixed(1) + '" y="' + q[1].toFixed(1) + '">' + k / 4 + '</text>'; }
  }
  const arc = arcD(c, c, TACH_R, -TACH_A, TACH_A);
  return '<svg viewBox="0 0 300 300" aria-hidden="true"><defs>' +
    '<radialGradient id="tg-face" cx=".5" cy=".38" r=".62"><stop offset="0" stop-color="var(--t-face)"/><stop offset="1" stop-color="var(--t-face2)"/></radialGradient>' +
    '<linearGradient id="tg-bezel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--t-bezel1)"/><stop offset="1" stop-color="var(--t-bezel2)"/></linearGradient>' +
    '<radialGradient id="tg-hub" cx=".38" cy=".32" r=".8"><stop offset="0" stop-color="#F7F7F5"/><stop offset=".55" stop-color="#9A9DA1"/><stop offset="1" stop-color="#4B4E52"/></radialGradient></defs>' +
    '<circle class="well" cx="150" cy="150" r="149"/><circle class="face" cx="150" cy="150" r="145"/><circle class="bezel" cx="150" cy="150" r="145"/>' +
    '<path class="trk" d="' + arc + '"/>' +
    '<path class="val" id="lt-arc" d="' + arc + '" stroke-dasharray="' + TACH_LEN.toFixed(1) + ' 999" stroke-dashoffset="' + TACH_LEN.toFixed(1) + '"/>' + ticks +
    '<circle class="ring2" cx="150" cy="150" r="76"/>' +
    '<text class="unit" x="150" y="96">×1000 RPM</text>' +
    '<g class="tip" id="lt-tip" style="transform:rotate(-' + TACH_A + 'deg)"><path class="nshade" d="M147.2 172 L148.9 30 L151.1 30 L152.8 172 Z" transform="translate(1.5 2)"/>' +
    '<path class="needle" d="M146.6 172 L149.2 27 L150.8 27 L153.4 172 Z"/></g>' +
    '<circle class="hub" cx="150" cy="150" r="12"/><circle class="hubc" cx="150" cy="150" r="3.5"/>' +
    '<rect class="win" x="70" y="204" width="160" height="60" rx="14"/></svg>';
}
// Sector gauges (coolant C-H, fuel E-F, battery volts): 100 degrees of arc, marks, and zones taken from the
// app's own alert levels (readLevel), so nothing here is a made-up limit.
const SECT = {
  cool: { lo: 40, hi: 120, ends: ['C', 'H'], mid: 3 },
  fuel: { lo: 0, hi: 100, ends: ['E', 'F'], mid: 3 },
  volt: { lo: 10, hi: 16, ends: ['10', '16'], mid: 5 },
};
const sectAng = (k, v) => { const g = SECT[k]; return -50 + 100 * Math.max(0, Math.min(1, (v - g.lo) / (g.hi - g.lo))); };
function sectZones(k) {
  const g = SECT[k], out = []; let cur = null;
  for (let i = 0; i <= 100; i++) {
    const v = g.lo + (g.hi - g.lo) * i / 100, l = k === 'fuel' ? '' : readLevel(k, v);
    if (l !== (cur && cur.l)) { if (cur && cur.l) out.push(cur); cur = { l, a: i }; }
    if (cur) cur.b = i;
  }
  if (cur && cur.l) out.push(cur);
  return out.map((z) => '<path class="sz ' + z.l + '" d="' + arcD(60, 58, 46, -50 + z.a, -50 + Math.max(z.b, z.a + 1)) + '"/>').join('');
}
function sectSVG(k) {
  const g = SECT[k];
  let t = '';
  for (let i = 0; i <= g.mid + 1; i++) {
    const a = -50 + 100 * i / (g.mid + 1), mj = i === 0 || i === g.mid + 1, p1 = arcPt(60, 58, 41, a), p2 = arcPt(60, 58, mj ? 33 : 36, a);
    t += '<line class="stk' + (mj ? ' mj' : '') + '" x1="' + p1[0].toFixed(1) + '" y1="' + p1[1].toFixed(1) + '" x2="' + p2[0].toFixed(1) + '" y2="' + p2[1].toFixed(1) + '"/>';
  }
  const l0 = arcPt(60, 58, 25, -50), l1 = arcPt(60, 58, 25, 50);
  return '<svg viewBox="0 6 120 58" aria-hidden="true"><path class="st" d="' + arcD(60, 58, 46, -50, 50) + '"/><g id="sz-' + k + '">' + sectZones(k) + '</g>' + t +
    '<text class="sl" x="' + l0[0].toFixed(1) + '" y="' + (l0[1] + 3).toFixed(1) + '">' + g.ends[0] + '</text><text class="sl" x="' + l1[0].toFixed(1) + '" y="' + (l1[1] + 3).toFixed(1) + '">' + g.ends[1] + '</text>' +
    '<g class="sn" id="sn-' + k + '" style="transform-origin:60px 58px;transform:rotate(-50deg)"><path d="M58.6 60 L59.6 15 L60.4 15 L61.4 60 Z"/></g><circle class="sp" cx="60" cy="58" r="3.2"/></svg>';
}
function liveRingKey() { return D.fuel !== undefined || (B && B.supported && B.supported('fuel')) ? 'fuel' : null; }
function renderLiveTab() {
  const el = $('#livetabbody'); if (!el) return;
  const on = isOn(), alOn = AL.rules.filter((r) => r.on).length, v = VEH, fk = liveRingKey();
  const name = (B && B.adapterName) || store.get('adapter', '') || 'adapter';
  const conn = S.mode === 'demo' ? ['demo', 'Demo data'] : S.mode === 'live' ? ['live', name + ' connected'] : S.mode === 'connecting' ? ['conn', 'Connecting…'] : ['', 'Not connected'];
  let h = '<div class="hhead"><span class="grow"></span>' + connLink() + '</div>' +
    '<div class="lv-head"><h1>Live</h1>' + (v ? '<div class="sub">' + esc(carNick(v) + ' · ' + homeSub(v)) + '</div>' : '') +
    '<div class="hm-chips"><button class="lamp tap ' + conn[0] + '" data-act="settings"><i class="dot"></i>' + esc(conn[1]) + '</button>' +
    (S.rec ? '<button class="lamp tap" data-go="live" style="color:var(--redT)"><i class="dot" style="background:var(--red)"></i>Recording</button>' : '') + '</div></div>' + alarmStrip();
  const G = (k, label, u) => '<button class="sect tap' + (on ? '' : ' off') + '" data-go="live" id="lt-' + k + '">' + sectSVG(k) + '<b><span class="nvv">—</span><small>' + u + '</small></b><span>' + label + '</span></button>';
  h += '<div class="lv-cluster instr"><button class="lv-tach tap' + (on ? '' : ' off') + '" data-go="live" id="lt-rpm" aria-label="Engine speed">' + tachSVG() +
    '<span class="lv-win"><span><b class="lv-tachv nvv">—</b><small>RPM</small></span><i></i><span id="lt-speed"><b class="nvv">—</b><small>' + unit('speed').toUpperCase() + '</small></span></span></button>' +
    '<div class="sects"' + (fk ? '' : ' style="grid-template-columns:repeat(2,minmax(0,1fr))"') + '>' + G('cool', 'Coolant', '°' + (unit('cool') === '°C' ? 'C' : 'F')) + (fk ? G('fuel', 'Fuel', '%') : '') + G('volt', 'Battery', 'V') + '</div></div>';
  if (!on) h += S.mode === 'connecting' ? '<div class="loading" style="padding:8px 4px;justify-content:center"><div class="spin"></div>' + esc(S.status || 'Connecting...') + '</div>'
    : '<button class="cta tap" data-act="connect"><svg class="ic"><use href="#i-bt"/></svg>Connect to ' + esc(store.get('adapter', '') || 'adapter') + '</button>' + (store.get('adapter', '') ? '' : '<button class="linkbtn tap" data-act="demo">Try demo</button>');
  else {
    const M = (id, label, u, bi) => '<button class="lvm tap" data-go="' + (id === 'trim' ? 'fuel' : 'live') + '" id="lt-' + id + 'c"><span>' + label + '</span><b><span id="lt-' + id + '">—</span><small>' + u + '</small></b><span class="mb' + (bi ? ' bi' : '') + '"><i id="lt-' + id + 'b" style="width:0"></i></span></button>';
    h += '<div class="minis card3">' + M('load', 'Engine load', '%') + M('tps', 'Throttle', '%') + M('trim', 'Fuel trim', '%', true) + '</div>';
  }
  const n = on && B ? PIDS.filter((p) => B.supported(p.k)).length : 0, xa = S.extra.find((x) => x.state === 1);
  h += '<div class="acts"><button class="tap" data-go="live"><svg class="ic"><use href="#i-chart"/></svg>All readings' + (n ? '<small>' + n + ' live</small>' : '') + '</button>' +
    '<button class="tap' + (S.rec ? ' recon' : '') + '" data-act="' + (on ? 'liveRec' : 'connect') + '"><svg class="ic"><use href="#i-recdot"/></svg>' + (S.rec ? 'Stop' : 'Record') + (S.rec ? '<small>Recording</small>' : '') + '</button>' +
    '<button class="tap" data-go="alerts"><svg class="ic"><use href="#i-bell"/></svg>Alerts' + (alOn ? '<small>' + alOn + ' on</small>' : '') + '</button></div>';
  h += '<div class="group">' + navRow({ attr: 'data-go="recs"', label: 'Recordings', val: RECS.length ? String(RECS.length) : '' }) +
    navRow({ attr: 'data-go="extra"', label: makeName() + ' data', val: on && xa ? 'Trans ' + tempStr(xa.v) : '' }) + '</div>';
  el.innerHTML = h;
  LV.run = null;
  updateLiveTab();
}
const LV = { run: null };
// Only needles, sweeps and numbers move on each reading; nothing else is redrawn.
function updateLiveTab() {
  if (!isOn()) return;
  const rpm = D.rpm, t = $('#lt-rpm');
  if (t) {
    const f = Math.max(0, Math.min(1, (rpm || 0) / TACH_MAX)), lv = readLevel('rpm', rpm);
    t.className = 'lv-tach tap' + (lv ? ' warn' : '') + (rpm === undefined ? ' off' : '');
    $('#lt-arc').style.strokeDashoffset = (TACH_LEN * (1 - f)).toFixed(1);
    $('#lt-tip').style.transform = 'rotate(' + tachAngle(rpm).toFixed(1) + 'deg)';
    t.setAttribute('aria-label', 'Engine speed ' + (rpm === undefined ? 'not available' : Math.round(rpm) + ' rpm') + (D.speed === undefined ? '' : ', ' + Math.round(conv('speed', D.speed)) + ' ' + unit('speed')));
    tweenNum(t.querySelector('.lv-tachv'), rpm, f0);
  }
  tweenNum($('#lt-speed .nvv'), D.speed === undefined ? undefined : conv('speed', D.speed), f0);
  // the battery's warning zones depend on whether the engine runs, like the alert itself
  const run = D.rpm > 500;
  if (LV.run !== run) { LV.run = run; const z = $('#sz-volt'); if (z) z.innerHTML = sectZones('volt'); }
  ['cool', 'volt', 'fuel'].forEach((k) => {
    const e = $('#lt-' + k); if (!e) return;
    const v = D[k], lv = k === 'fuel' ? (v !== undefined && v < 15 ? 'orange' : '') : readLevel(k, v);
    e.className = 'sect tap' + (lv ? ' ' + lv : '') + (v === undefined ? ' off' : '');
    const nd = $('#sn-' + k); if (nd && v !== undefined) nd.style.transform = 'rotate(' + sectAng(k, v).toFixed(1) + 'deg)';
    $$('#sz-' + k + ' .sz').forEach((z) => z.classList.toggle('hot', !!lv && z.classList.contains(lv)));
    e.setAttribute('aria-label', e.lastChild.textContent + ' ' + (v === undefined ? 'not available' : (k === 'cool' ? Math.round(conv('cool', v)) + unit('cool') : k === 'volt' ? v.toFixed(1) + ' volts' : Math.round(v) + ' percent')));
    tweenNum(e.querySelector('.nvv'), v === undefined ? undefined : k === 'cool' ? conv('cool', v) : v, k === 'volt' ? f1 : f0);
  });
  const bar = (id, v, lo, hi, bi) => {
    const b = $('#lt-' + id + 'b'); if (!b) return;
    if (v === undefined) { b.style.width = '0'; return; }
    if (bi) { const x = Math.max(-1, Math.min(1, v / hi)); b.style.left = (50 + Math.min(0, x) * 50) + '%'; b.style.width = Math.abs(x) * 50 + '%'; }
    else b.style.width = Math.max(0, Math.min(100, (v - lo) / (hi - lo) * 100)) + '%';
  };
  tweenNum($('#lt-load'), D.load, f0); bar('load', D.load, 0, 100);
  tweenNum($('#lt-tps'), D.tps, f0); bar('tps', D.tps, 0, 100);
  const tt = D.stft1 !== undefined && D.ltft1 !== undefined ? D.stft1 + D.ltft1 : undefined, tl = readLevel('trim', tt), tr = $('#lt-trim');
  if (tr) { tr.textContent = tt === undefined ? '—' : (tt > 0 ? '+' : '') + tt.toFixed(1); $('#lt-trimc').className = 'lvm tap' + (tl ? ' orange' : ''); bar('trim', tt, -25, 25, true); }
}
function diagStatus() {
  const on = isOn(), c = S.codes, sc = S.scan, rd = S.ready;
  const n = c ? c.stored.length + c.pending.length : null;
  const codes = !on ? ['', ''] : S.codesLoading && !c ? ['Reading...', ''] : n === null ? ['Not read', ''] : n ? [String(n), 'orange'] : ['None', ''];
  const sys = !on ? ['', ''] : sc.state === 'scanning' ? ['Scanning...', ''] : sc.state === 'done' ? (() => { const w = sc.results.filter((r) => r.dtcs.length).length; return w ? [w + ' with codes', ''] : ['No codes', '']; })() : ['Not scanned', ''];
  const nr = rd ? rd.monitors.filter((m) => !m.ready).length : null;
  const ready = !on ? ['', ''] : nr === null ? ['Not checked', ''] : [rd.monitors.length - nr + ' of ' + rd.monitors.length, ''];
  let mis = !on ? ['', ''] : ['Not read', ''];
  if (on && S.mis && S.mis.length) { const w = S.mis.reduce((a, x) => (x.cur > a.cur ? x : a), S.mis[0]); mis = w.cur ? ['Cyl ' + w.cyl + ', ' + w.cur, w.cur >= 3 ? 'orange' : ''] : ['None', '']; }
  const tf = on && S.tests ? S.tests.filter((t) => !t.notRun && !t.pass).length : 0;
  const tests = !on ? ['', ''] : S.tests ? (tf ? [tf + ' failed', 'orange'] : ['All passed', '']) : S.testsLoading ? ['Reading...', ''] : ['Not read', ''];
  return { codes, sys, ready, mis, tests };
}
// The truck picture for page headers: the still of the 3D model, else a photo, else nothing.
function vehPic(v) {
  const id = v && carId(v), sn = id && window.T3 ? T3.snap(id) : '';
  if (sn) return '<img class="vpic" src="' + sn + '" alt="">';
  const ph = v && heroPhoto(v);
  return ph ? '<img class="vpic photo" src="' + esc(ph.url) + '" alt="">' : '';
}
function pageHead(title, v) {
  return '<div class="hhead"><span class="grow"></span>' + connLink() + '</div><div class="pghead"><div><h1>' + title + '</h1>' +
    (v ? '<div class="sub">' + esc([v.year, v.make, (v.model || '').replace(/^Tacoma /, 'Tacoma ')].filter(Boolean).join(' ') + (v.disp ? ' · ' + (+v.disp).toFixed(1) + 'L' + (v.cyl ? ' V' + v.cyl : '') : '')) + '</div>' : '') + '</div>' + vehPic(v) + '</div>';
}
function renderDiag() {
  const el = $('#diagbody'); if (!el) return;
  const on = isOn(), st = diagStatus(), c = S.codes, sc = S.scan, v = VEH;
  const saved = !on && v && v.lastCodes ? v.lastCodes.list : null;
  const n = on && c ? c.stored.length + c.pending.length : saved ? saved.length : null;
  const mil = on && c ? c.mil : null;
  let h = pageHead('Diagnose', v) + alarmStrip();
  // three facts: how many codes, whether the truck is warning (the lamp), how much has been checked
  const T_ = (attr, icon, label, inner, id) => '<button class="htile tap" ' + attr + '><svg class="ic"><use href="#' + icon + '"/></svg><span>' + label + '</span><b' + (id ? ' id="' + id + '"' : '') + '>' + inner + '</b></button>';
  h += '<div class="htiles">' + T_('data-go="codes"', 'i-engine', 'Codes', n === null ? '–' : String(n), 'd-codes') +
    T_('data-go="codes"', 'i-warn', 'Engine light', mil === null ? '–' : mil ? '<i class="sg caution" role="img" aria-label="Warning"></i>On' : 'Off') +
    T_('data-go="systems"', 'i-layers', 'Systems', sc.state === 'done' ? String(sc.results.length) : '–') + '</div>';
  if (on) h += '<div class="btnrow"><button class="cta tap" data-act="loadCodes"><svg class="ic"><use href="#i-scan"/></svg>' + (S.codesLoading ? 'Reading…' : 'Scan codes') + '</button>' +
    '<button class="cta ghost tap" data-go="systems"><svg class="ic"><use href="#i-layers"/></svg>All systems</button></div>';
  else h += S.mode === 'connecting' ? connectCard() : '<button class="cta tap" data-act="connect"><svg class="ic"><use href="#i-bt"/></svg>Connect to ' + esc(store.get('adapter', '') || 'adapter') + '</button>';
  // the codes themselves: information, listed plainly; stored / pending / saved is said in words
  const list = on && c ? c.stored.map((x) => [x, 'Stored']).concat(c.pending.map((x) => [x, 'Pending'])) : saved ? saved.map((x) => [x, 'Saved']) : [];
  if (list.length) {
    h += '<div class="cap">' + (on ? 'Engine codes' : 'Saved codes') + '</div><div class="group">' + list.map((x) =>
      '<button class="row tap" data-act="openCode" data-code="' + esc(x[0]) + '"><svg class="ic rowic" aria-hidden="true"><use href="#i-engine"/></svg><span class="grow"><span style="font-weight:600">' + esc(x[0]) + '</span><span class="sub2">' + esc(dtcShort(x[0])) + '</span></span><span class="val">' + (x[1] === 'Pending' ? 'Pending' : '') + '</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>').join('') +
      (on ? '<button class="row tap dest" data-act="clearEngine"><span class="grow">Clear engine codes</span></button>' : '') + '</div>';
  }
  h += '<div class="cap">All systems</div><div class="group">' + (sc.state === 'done' && sc.results.length ? sc.results.map((r, i) =>
    '<button class="row tap" data-act="openModule" data-i="' + i + '"><svg class="ic rowic" aria-hidden="true"><use href="#i-layers"/></svg><span class="grow">' + esc(r.name) + '</span><span class="val">' + (r.dtcs.length ? r.dtcs.length + ' code' + (r.dtcs.length > 1 ? 's' : '') : 'No codes') + '</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>').join('')
    : navRow({ attr: 'data-go="systems"', icon: 'i-layers', label: 'Brakes, airbags, body and more', val: esc(st.sys[0]) })) + '</div>';
  h += '<div class="cap">Emissions and tests</div><div class="group">' + navRow({ attr: 'data-go="ready"', icon: 'i-leaf', label: 'Readiness', val: esc(st.ready[0]) }) +
    navRow({ attr: 'data-go="tests"', icon: 'i-gauge', label: 'Monitor tests', val: esc(st.tests[0]), cls: st.tests[1] }) + navRow({ attr: 'data-go="misfire"', icon: 'i-bolt', label: 'Misfires', val: esc(st.mis[0]), cls: st.mis[1] }) + '</div>';
  const fN = on && HL.d ? HL.d.list().length : null;
  h += '<div class="cap">Drive Health</div><div class="group">' + navRow({ attr: 'data-go="health"', icon: 'i-pulse', label: 'Findings', val: fN === null ? '' : fN ? String(fN) : 'None' }) +
    navRow({ attr: 'data-go="alerts"', icon: 'i-bell', label: 'Custom alerts', val: AL.rules.filter((r) => r.on).length ? AL.rules.filter((r) => r.on).length + ' on' : '' }) + '</div>';
  el.innerHTML = h;
  renderDtcResults();
}
// Look up any code offline: generic text plus the maker's own (Toyota ABS codes and so on).
function dtcSearch(q) {
  q = (q || '').trim(); if (!q) return [];
  const mk = makeKeyNow(), all = {};
  Object.keys(DTC_GENERIC).forEach((c) => { all[c] = DTC_GENERIC[c]; });
  Object.keys(VEHICLE_DB).forEach((k) => { const t = VEHICLE_DB[k].dtc_text; if (t && (!mk || k === mk)) Object.keys(t).forEach((c) => { all[c] = t[c]; }); });
  if (mk && VEHICLE_DB[mk] && VEHICLE_DB[mk].dtc_text) Object.assign(all, VEHICLE_DB[mk].dtc_text);
  const Q = q.toUpperCase().replace(/\s+/g, ''), words = q.toLowerCase();
  let out = Object.keys(all).filter((c) => c.startsWith(Q)).sort();
  if (words.length >= 2) Object.keys(all).sort().forEach((c) => { if (!out.includes(c) && all[c].toLowerCase().includes(words)) out.push(c); });
  if (/^[PCBU][0-3][0-9A-F]{3}$/.test(Q) && !out.includes(Q)) out.unshift(Q);
  return out.slice(0, 8).map((c) => ({ code: c, text: all[c] || dtcText(c, mk) }));
}
function renderDtcResults() {
  const el = $('#dtcres'), q = $('#dtcq'); if (!el || !q) return;
  const v = q.value.trim();
  if (!v) { el.innerHTML = ''; return; }
  const res = dtcSearch(v);
  el.innerHTML = res.length ? '<div class="group">' + res.map((x) => '<button class="row tap" data-act="lookupCode" data-code="' + esc(x.code) + '"><span class="grow"><b style="font-weight:600">' + esc(x.code) + '</b><span class="sub">' + esc(x.text) + '</span></span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>').join('') + '</div>'
    : '<p class="foot" style="margin:0">No match. Codes look like P0441 or C1249.</p>';
}
// Trips tab: this trip, recent trips, fuel (with the pump photo), past drives.
const durStr = (secs) => { const m = Math.floor((secs || 0) / 60); return m >= 60 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min' : m + ' min'; };
// Bars for the real mpg of recent trips (oldest left), with the average as a dashed line. Nothing is filled in.
function tripChart(trips) {
  const pts = trips.map((x) => ({ m: tripMPG(x), d: new Date(x.start) })).filter((x) => x.m).slice(-16);
  if (pts.length < 3) return '';
  const W = 320, H = 128, L = 24, B = 18, vals = pts.map((x) => x.m), mx = Math.ceil(Math.max.apply(null, vals) / 4) * 4, mn = Math.max(0, Math.floor(Math.min.apply(null, vals) / 4) * 4 - 4);
  const y = (v) => H - B - (v - mn) / (mx - mn || 1) * (H - B - 6), bw = (W - L) / pts.length, avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  let g = '';
  [mn, (mn + mx) / 2, mx].forEach((t) => { g += '<line class="gl" x1="' + L + '" x2="' + W + '" y1="' + y(t).toFixed(1) + '" y2="' + y(t).toFixed(1) + '"/><text class="ax" x="0" y="' + (y(t) + 3.5).toFixed(1) + '">' + Math.round(t) + '</text>'; });
  pts.forEach((p, i) => { const x = L + i * bw + bw * 0.18, top = y(p.m); g += '<rect class="bar' + (i === pts.length - 1 ? ' last' : '') + '" x="' + x.toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + (bw * 0.64).toFixed(1) + '" height="' + (H - B - top).toFixed(1) + '" rx="2"/>'; });
  g += '<line class="avg" x1="' + L + '" x2="' + W + '" y1="' + y(avg).toFixed(1) + '" y2="' + y(avg).toFixed(1) + '"/>';
  const dl = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  g += '<text class="ax" x="' + L + '" y="' + H + '">' + dl(pts[0].d) + '</text><text class="ax" x="' + W + '" y="' + H + '" text-anchor="end">' + dl(pts[pts.length - 1].d) + '</text>';
  const reveal = !S.chartShown; S.chartShown = true;
  return '<button class="card3 chart tap' + (reveal ? ' reveal' : '') + '" data-act="openMpg" data-mode="trip" style="border:1px solid var(--t-cardEdge);font:inherit;color:inherit;text-align:left;width:100%"><div class="top"><b>Fuel economy</b><span>Last ' + pts.length + ' trips · average ' + avg.toFixed(1) + ' mpg</span></div>' +
    '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Mpg of the last ' + pts.length + ' trips, average ' + avg.toFixed(1) + '">' + g + '</svg></button>';
}
function renderLog() {
  const el = $('#logbody'); if (!el) return;
  const t = F.trip, s = spendStats(), seg = S.tripSeg || store.get('seg.trips', 'trip');
  const R = (label, val, attr, icon) => attr ? navRow({ attr, label, val: esc(val), icon }) : '<div class="row">' + (icon ? '<svg class="ic rowic" aria-hidden="true"><use href="#' + icon + '"/></svg>' : '') + '<span class="grow">' + esc(label) + '</span><span class="val num">' + esc(val) + '</span></div>';
  const A = (label, attr, icon) => '<button class="row tap act" ' + attr + '>' + (icon ? '<svg class="ic rowic" aria-hidden="true" style="color:var(--blueT)"><use href="#' + icon + '"/></svg>' : '') + '<span class="grow">' + esc(label) + '</span></button>';
  let h = pageHead('Trips', VEH) + alarmStrip();
  h += '<div class="seg" data-seg="trips"><span class="ind"></span><button data-val="trip">This trip</button><button data-val="tank">Last tank</button><button data-val="all">All trips</button></div>';
  // the summary for the chosen period, from recorded trips and fill-ups only
  let big = null, bigLabel = '', rows = [], gal = null, cost = null, mode = 'trip';
  if (seg === 'tank') {
    const r = fillMPGs(), f = r.sorted.filter((x) => r.mpg[x.id]).pop(); mode = 'fills';
    if (f) { const m = r.mpg[f.id]; big = m; bigLabel = 'Tank mpg'; gal = f.gal; cost = f.total || f.gal * f.ppg; rows = [['Distance', (m * f.gal).toFixed(0), 'mi'], ['Filled', new Date(f.date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), ''], ['Price', '$' + (+f.ppg).toFixed(2), '/gal']]; }
  } else if (seg === 'all') {
    const all = F.trips.concat(t && t.miles >= 0.05 ? [t] : []), mi = all.reduce((a, x) => a + (x.miles || 0), 0), g2 = all.reduce((a, x) => a + (x.gal || 0), 0), secs = all.reduce((a, x) => a + (x.secs || 0), 0);
    if (all.length) { big = g2 > 0.05 ? mi / g2 : null; bigLabel = 'Average mpg'; gal = g2; cost = g2 * F.price; rows = [['Trips', String(all.length), ''], ['Distance', nf(Math.round(mi)), 'mi'], ['Time', durStr(secs), '']]; }
  } else {
    const x = t && (t.miles >= 0.05 || isOn()) ? t : F.trips[F.trips.length - 1];
    if (x) { big = tripMPG(x); bigLabel = x === t ? 'Trip mpg' : 'Last trip mpg'; gal = x.gal; cost = x.gal * F.price;
      rows = [['Distance', x.miles.toFixed(1), 'mi'], ['Duration', durStr(x.secs), ''], ['Avg speed', x.secs > 60 ? Math.round(x.miles / (x.secs / 3600)) : '–', x.secs > 60 ? 'mph' : '']]; }
  }
  h += '<button class="card3 tripcard tap" data-act="openMpg" data-mode="' + mode + '"><span class="big"><span>' + (bigLabel || (seg === 'tank' ? 'Tank mpg' : 'Trip mpg')) + '</span><b class="num" id="tr-mpg">' + (big ? big.toFixed(1) : '–') + '</b>' + (big ? '<b><small>mpg</small></b>' : '') + '</span>' +
    (rows.length ? '<dl>' + rows.map((r) => '<dt>' + r[0] + '</dt><dd>' + esc(String(r[1])) + (r[2] ? '<small>' + r[2] + '</small>' : '') + '</dd>').join('') + '</dl>' : '<span style="font-size:14px;color:var(--sec)">' + (seg === 'tank' ? 'Two full fill-ups give the first tank mpg' : 'Drive with the adapter connected') + '</span>') + '</button>';
  if (gal !== null) h += '<div class="card3 pair"><div><svg class="ic"><use href="#i-pump"/></svg><div><span>Fuel used</span><b>' + gal.toFixed(2) + '<small>gal</small></b></div></div><div><svg class="ic"><use href="#i-coins"/></svg><div><span>' + (seg === 'tank' ? 'Fill-up' : 'Cost') + '</span><b>' + money(cost) + '</b></div></div></div>';
  h += tripChart(F.trips);
  const recent = F.trips.slice(-3).reverse();
  h += '<div class="caprow"><div class="cap">Recent trips</div></div><div class="group">' + recent.map((x) => {
    const mm = tripMPG(x), d = new Date(x.start);
    return '<button class="row tap" data-act="openMpg" data-mode="trip"><svg class="ic rowic" aria-hidden="true"><use href="#i-route"/></svg><span class="grow">' + esc(d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })) +
      '<span class="sub2">' + esc(x.miles.toFixed(1) + ' mi · ' + durStr(x.secs)) + '</span></span><span class="val num strong">' + (mm ? mm.toFixed(1) + ' mpg' : '') + '</span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>';
  }).join('') + A('Trips and MPG', 'data-act="openMpg" data-mode="trip"', 'i-chart') + '</div>';
  const fills = F.fills.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 2), mon = new Date().toLocaleString('en-US', { month: 'long' });
  h += '<div class="cap">Fuel</div><div class="group">' + R('Spent in ' + mon, money(s.cur), null, 'i-coins') +
    fills.map((x) => R(new Date(x.date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' fill-up', money(x.total || x.gal * x.ppg), 'data-act="editFill" data-id="' + esc(x.id) + '"', 'i-pump')).join('') +
    R('Fuel price', '$' + F.price.toFixed(2), 'data-act="setPrice"', 'i-receipt') +
    A('Snap pump photo', 'data-act="pumpPhoto"', 'i-camera') + A('Type in fill-up', 'data-act="addFill"', 'i-plus') +
    (F.fills.length > 2 ? A('All fill-ups', 'data-act="openMpg" data-mode="fills"', 'i-recs') : '') + '</div>';
  h += '<div class="cap">Drives</div><div class="group">' + R('Past drives', HL.drives.length ? String(HL.drives.length) : '', 'data-go="health"', 'i-pulse') +
    R('Recordings', RECS.length ? String(RECS.length) : '', 'data-go="recs"', 'i-recs') + R('Spending', s.cur ? money(s.cur) : '', 'data-act="openMpg" data-mode="spend"', 'i-coins') + '</div>';
  el.innerHTML = h;
  segSet('trips', seg);
}
function recListHtml() {
  return RECS.slice().reverse().map((r) => '<button class="row tap" data-act="openRec" data-id="' + r.id + '"><span class="grow">' + esc(r.name) +
    '<span class="sub">' + esc(recWhen(r)) + ' · ' + mmss(r.secs * 1000) + ' · ' + r.keys.length + ' readings</span></span><svg class="ic chev"><use href="#i-chev-r"/></svg></button>').join('');
}
function renderRecs() {
  const el = $('#recsbody'); if (!el) return;
  el.innerHTML = RECS.length ? '<div class="group">' + recListHtml() + '</div><p class="foot">Tap one to replay it on the graph or share it as a spreadsheet.</p>'
    : '<div class="empty"><svg class="ic" style="color:var(--sec)"><use href="#i-recs"/></svg><b>No recordings yet</b>Tap Record on Live Data, or turn on an alert. Alerts save the minute around them.</div>';
}


// ---------------------------------------------------------------- miles driven while the app was away
// Bluefy (and any web page) is paused by iOS when it isn't on screen, so live MPG can't count that driving.
// The truck keeps its own distance counter (PID 0x31, km since codes were cleared). Each minute, and whenever
// the app comes back, we compare it with what the trip counted and add the difference. Fuel for those miles is
// estimated from your average MPG.
const GAP = { busy: false, last: 0 };
function refMPG() {
  const t = F.trip;
  if (t) { const mi = t.miles - (t.est || 0), g = t.gal - (t.estGal || 0); if (mi > 3 && g > 0.1) return mi / g; }
  const fm = Object.values(fillMPGs().mpg); if (fm.length) return fm[fm.length - 1];
  const past = F.trips.filter((x) => x.miles > 3 && x.gal > 0.1);
  if (past.length) return past.reduce((s, x) => s + x.miles, 0) / past.reduce((s, x) => s + x.gal, 0);
  return null;
}
async function odoCheck() {
  if (NAT.on) return;   // the app's engine measures missed distance itself (and never estimates fuel)
  if (GAP.busy || !B || !F.trip || S.mode !== 'live' || !B.distKm) return;
  GAP.busy = true; GAP.last = Date.now();
  try {
    const km = await job(() => B.distKm());
    if (km === null || km === undefined || isNaN(km) || !F.trip) return;
    const t = F.trip, prev = t.d31, vin = (B && B.vin) || '';
    if (prev && prev.vin === vin && km >= prev.km) {
      const odoMi = (km - prev.km) / 1.609, counted = t.miles - prev.miles, missing = odoMi - counted;
      // the counter moves in whole km, so ignore small differences
      if (missing >= 1 && odoMi < 800) {
        const ref = refMPG();
        if (ref) {
          const g = missing / ref;
          t.miles += missing; t.gal += g; t.est = (t.est || 0) + missing; t.estGal = (t.estGal || 0) + g;
          hud('Added ' + missing.toFixed(1) + ' mi you drove while away', 'i-check');
        } else {
          t.away = (t.away || 0) + missing;   // no average yet: show it, but keep it out of the MPG
        }
        t.last = Date.now(); updateFuelCard();
        if (top() === 'mpg') renderMpg();
      }
    }
    t.d31 = { km, miles: t.miles, vin };
    saveFuel();
  } catch (e) { /* keep going */ } finally { GAP.busy = false; }
}

// ---------------------------------------------------------------- keep the screen on while connected
// If the phone auto-locks, iOS pauses the page and stops reading the truck.
const KA = { on: store.get('keepAwake', '1') === '1', lock: null, vid: null };
const KEEP_MP4 = 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAZUbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAD6AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwAAAqF0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAD6AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAA+gAACAAAABAAAAAAIZbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAABAABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABxG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAYRzdGJsAAAAwHN0c2QAAAAAAAAAAQAAALBhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABFUxhdmM2MC4zMS4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAANmF2Y0MBZAAK/+EAGWdkAAqscgRewEQAAAMABAAAAwAIPEiWEYABAAZo6EOxMhP9+PgAAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAABfQAAAX0AAAAGHN0dHMAAAAAAAAAAQAAAAQAAEAAAAAAFHN0c3MAAAAAAAAAAQAAAAEAAAAoY3R0cwAAAAAAAAADAAAAAQAAgAAAAAABAAEAAAAAAAIAAEAAAAAAKHN0c2MAAAAAAAAAAgAAAAEAAAACAAAAAQAAAAIAAAABAAAAAQAAACRzdHN6AAAAAAAAAAAAAAAEAAAC0wAAAA0AAAANAAAADQAAABxzdGNvAAAAAAAAAAMAAAaEAAAJeQAACaYAAALddHJhawAAAFx0a2hkAAAAAwAAAAAAAAAAAAAAAgAAAAAAAA+gAAAAAAAAAAAAAAABAQAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAJGVkdHMAAAAcZWxzdAAAAAAAAAABAAAPoAAABAAAAQAAAAACVW1kaWEAAAAgbWRoZAAAAAAAAAAAAAAAAAAAH0AAAIEAVcQAAAAAAC1oZGxyAAAAAAAAAABzb3VuAAAAAAAAAAAAAAAAU291bmRIYW5kbGVyAAAAAgBtaW5mAAAAEHNtaGQAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAcRzdGJsAAAAfnN0c2QAAAAAAAAAAQAAAG5tcDRhAAAAAAAAAAEAAAAAAAAAAAABABAAAAAAH0AAAAAAADZlc2RzAAAAAAOAgIAlAAIABICAgBdAFQAAAAAAH0AAAAEgBYCAgAUViFblAAaAgIABAgAAABRidHJ0AAAAAAAAH0AAAAEgAAAAIHN0dHMAAAAAAAAAAgAAACAAAAQAAAAAAQAAAQAAAAA0c3RzYwAAAAAAAAADAAAAAQAAAAEAAAABAAAAAgAAAAgAAAABAAAAAwAAABgAAAABAAAAmHN0c3oAAAAAAAAAAAAAACEAAAAVAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAcc3RjbwAAAAAAAAADAAAJZAAACYYAAAmzAAAAGnNncGQBAAAAcm9sbAAAAAIAAAAB//8AAAAcc2JncAAAAAByb2xsAAAAAQAAACEAAAABAAAAYnVkdGEAAABabWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAtaWxzdAAAACWpdG9vAAAAHWRhdGEAAAABAAAAAExhdmY2MC4xNi4xMDAAAAAIZnJlZQAAA5dtZGF0AAACvgYF//+63EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NCByMzEwOCAzMWUxOWY5IC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyMyAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTEgcmVmPTE2IGRlYmxvY2s9MTotMzotMyBhbmFseXNlPTB4MzoweDEzMyBtZT11bWggc3VibWU9MTAgcHN5PTEgcHN5X3JkPTIuMDA6MC43MCBtaXhlZF9yZWY9MSBtZV9yYW5nZT0yNCBjaHJvbWFfbWU9MSB0cmVsbGlzPTIgOHg4ZGN0PTEgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9LTQgdGhyZWFkcz0xIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBzdGl0Y2hhYmxlPTEgY29uc3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTggYl9weXJhbWlkPTIgYl9hZGFwdD0yIGJfYmlhcz0wIGRpcmVjdD0zIHdlaWdodGI9MSBvcGVuX2dvcD0wIHdlaWdodHA9MiBrZXlpbnQ9MjUwIGtleWludF9taW49MSBzY2VuZWN1dD00MCBpbnRyYV9yZWZyZXNoPTAgcmNfbG9va2FoZWFkPTYwIHJjPWNyZiBtYnRyZWU9MSBjcmY9NTEuMCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9NjkgcXBzdGVwPTQgaXBfcmF0aW89MS40MCBhcT0xOjEuMjAAgAAAAA1liIEAOc/+yk+BS51nAAAACUGaCG2KnP+rgN4CAExhdmM2MC4zMS4xMDIAAjBADgAAAAlBnhAnFTn/5YEBGCAHARggBwEYIAcBGCAHARggBwEYIAcBGCAHARggBwAAAAkBnhhNSpz/5YABGCAHARggBwEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAc=';
async function keepAwake() {
  const want = KA.on && S.mode === 'live' && !document.hidden;
  if (!want) {
    if (KA.lock) { try { KA.lock.release(); } catch (e) { /* ignore */ } KA.lock = null; }
    if (KA.vid) { try { KA.vid.pause(); } catch (e) { /* ignore */ } }
    return;
  }
  if (KA.lock) return;
  if (navigator.wakeLock && navigator.wakeLock.request) {
    try {
      KA.lock = await navigator.wakeLock.request('screen');
      KA.lock.addEventListener('release', () => { KA.lock = null; });
      return;
    } catch (e) { KA.lock = null; }
  }
  // Older iOS web views: a tiny silent video playing on a loop keeps the screen from locking.
  try {
    if (!KA.vid) {
      const v = document.createElement('video');
      v.muted = true; v.loop = true; v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('aria-hidden', 'true');
      v.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:0;bottom:0';
      v.src = KEEP_MP4; document.body.appendChild(v); KA.vid = v;
    }
    const pr = KA.vid.play(); if (pr && pr.catch) pr.catch(() => {});
  } catch (e) { /* not available */ }
}

// coming back to the page: re-take the wake lock, check the truck's distance counter (Bluefy)
document.addEventListener('visibilitychange', () => {
  keepAwake();
  if (!document.hidden && S.mode === 'live') { F.lastT = 0; setTimeout(odoCheck, 1500); }
});

// ---------------------------------------------------------------- reconnect after the link drops
// When you switch apps, iOS may drop the Bluetooth link. Come back and the app reconnects to the same adapter
// by itself (no device list), keeps the trip going, and adds the miles you missed.
async function reconnect() {
  const old = B;
  if (!old || !old.canReconnect || !old.canReconnect()) return false;
  lgEnd(); if (F.trip) saveFuel();
  B = null; S.pending = old; S.mode = 'connecting';
  S.status = 'Reconnecting to ' + (old.adapterName || 'the adapter') + '...'; F.lastT = 0;
  keepAwake(); renderHome();
  const until = Date.now() + 120000;
  while (S.pending === old && Date.now() < until) {
    if (!document.hidden) {
      try {
        await old.reconnect((s) => { if (S.pending === old) { S.status = s; renderHome(); } });
        if (S.pending !== old) return false;
        S.pending = null; B = old; S.mode = 'live'; S.status = '';
        hud('Reconnected', 'i-check'); renderHome(); keepAwake();
        pollLoop(); odoCheck();
        return true;
      } catch (e) {
        if (S.pending !== old) return false;
        S.status = 'Reconnecting to ' + (old.adapterName || 'the adapter') + '... (make sure the truck is on)'; renderHome();
      }
    }
    await sleep(4000);
  }
  if (S.pending !== old) return false;
  S.pending = null; S.mode = 'off'; S.status = '';
  try { old.disconnect(); } catch (e) { /* ignore */ }
  hlFinish(false, true); resetData(); goHome(); renderHome(); keepAwake();
  alertBox({ title: 'Adapter disconnected', msg: 'Couldn’t reconnect. Check the adapter is plugged in and the truck is on, then connect again. Your trip is saved.', cancel: false });
  return false;
}


// ---------------------------------------------------------------- iPhone app: the native trip engine
// In the installed app (not Bluefy) TripEngine.swift owns the trip: it keeps logging with the phone locked or
// another app open, saves trips to the phone, and drives the Live Activity. The page:
// - holds a lease on the adapter line while on screen (renewed every second; released when hidden),
// - sends each round of its readings to the engine (op 'readings'), which adds up distance and fuel,
// - shows the engine's trip (onTrip, about once a second), and follows its link state (reconnecting / up).
// Demo mode and Bluefy keep the page's own trip math.
const NAT = { on: NativeTransport.available(), j: null, held: null, cfgSent: '', resumed: false, logging: true, initing: false };
const natLive = () => NAT.on && S.mode === 'live';
function natCfg() {
  const c = lgCfg();
  delete c.miles; delete c.gal;
  c.enabled = LG.on; c.vin = (B && B.vin) || '';
  c.sup = B && B.e && B.e.sup ? Object.keys(B.e.sup).filter((k) => B.e.sup[k]).map(Number) : [];
  return c;
}
function natReadings() {
  const v = {}, now = Date.now();
  ['speed', 'maf', 'map', 'rpm', 'iat', 'cool', 'volt', 'load', 'tps', 'fuel', 'oil'].forEach((k) => {
    if (D[k] === undefined || D[k] === null || isNaN(D[k])) return;
    const h = HT[k], t = h && h.length ? h[h.length - 1][0] : now;
    v[k] = [D[k], Math.max(0, now - t)];
  });
  // lgAlert includes your custom alerts, so they keep showing on the card while the page is reading
  if (Object.keys(v).length) { try { nativePost({ op: 'readings', v, alert: lgAlert() || '' }); } catch (e) { /* ignore */ } }
}
if (NAT.on) {
  setInterval(() => {
    const real = (x) => !!x && x instanceof RealBackend;
    const busyLinking = S.mode === 'connecting' && (real(S.pending) || NAT.held);
    if (!document.hidden && ((S.mode === 'live' && real(B)) || busyLinking)) { try { nativePost({ op: 'lease', on: true }); } catch (e) { /* ignore */ } }
    if (S.mode === 'live' && B) {
      const c = JSON.stringify(natCfg());
      if (c !== NAT.cfgSent) { NAT.cfgSent = c; try { nativePost({ op: 'config', cfg: JSON.parse(c) }); } catch (e) { /* ignore */ } }
    }
  }, 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (B && B.t && B.t.releaseLease) B.t.releaseLease(); }
    else { try { nativePost({ op: 'trip', action: 'state' }); } catch (e) { /* ignore */ } }
  });
  setTimeout(() => { try { nativePost({ op: 'trip', action: 'state' }); } catch (e) { /* ignore */ } }, 300);
}
window.__nativeBle = Object.assign(window.__nativeBle || {}, {
  onTrip: (j) => natTrip(j),
  onLinkState: (st) => natLink(st),
});
function natTrip(j) {
  if (typeof j === 'string') { try { j = JSON.parse(j); } catch (e) { return; } }
  if (!j || !j.trip) return;
  NAT.j = j; NAT.logging = j.logging !== false;
  const demoing = S.mode === 'demo' || (S.pending && S.pending instanceof DemoBackend);
  if (!demoing) {
    const t = j.trip;
    F.trip = Object.assign(F.trip || {}, { id: t.id, start: t.start, last: t.last, miles: t.miles, gal: t.gal, secs: t.secs, idle: t.idle,
      ppg: t.ppg, gapMiles: t.gapMiles, gapSecs: t.gapSecs, gaps: t.gaps, est: 0, estGal: 0, away: 0, native: true });
    F.trips = (j.recent || []).map((x) => ({ id: x.id, start: x.start, last: x.last, miles: x.miles, gal: x.gal, secs: x.secs, idle: x.idle, ppg: x.ppg, gapMiles: x.gapMiles }));
    if (S.mode === 'live') {
      F.inst = j.inst === null || j.inst === undefined ? null : j.inst; F.gph = j.gph;
      pushH('mpg', F.inst === null ? 0 : F.inst);
    }
    updateFuelCard();
    if (top() === 'mpg') updateMpg();
  }
  // the page was reloaded (or reopened) while the app stayed linked to the adapter: pick the session back up
  if (!NAT.resumed) { NAT.resumed = true; if (S.mode === 'off' && j.link === 'up') { connect(false); return; } }
  if (j.link === 'reconnecting' && S.mode === 'live') natLink('reconnecting');
  else if (j.link === 'up' && NAT.held) natLink('up');
}
async function natLink(st) {
  if (st === 'reconnecting') {
    if (B && B.t) B.t.leased = false;
    if (S.mode === 'live' && B) {
      lgEnd(); NAT.held = B; B = null; S.pending = NAT.held; S.mode = 'connecting';
      S.status = 'Reconnecting to ' + (NAT.held.adapterName || 'the adapter') + '...'; F.lastT = 0; renderHome();
    }
    return;
  }
  if (st !== 'up' || !NAT.held || S.pending !== NAT.held || NAT.initing) return;
  const b = NAT.held; NAT.initing = true;
  try {
    S.status = 'Setting up the adapter...'; renderHome();
    await b.e.connect((x) => { if (S.pending === b) { S.status = x; renderHome(); } });
    if (S.pending !== b) return;
    NAT.held = null; S.pending = null; B = b; S.mode = 'live'; S.status = '';
    hud('Reconnected', 'i-check'); renderHome(); pollLoop();
  } catch (e) {
    if (S.pending === b) {
      NAT.held = null; S.pending = null; S.mode = 'off'; S.status = '';
      try { b.disconnect(); } catch (er) { /* ignore */ }
      resetData(); goHome(); renderHome();
      alertBox({ title: 'Adapter disconnected', msg: 'The adapter came back but didn’t answer. Turn the truck on, then connect again. Your trip is saved.', cancel: false });
    }
  } finally { NAT.initing = false; }
}
// The app used the adapter while the page was away: it reset the adapter to plain OBD-II settings, so forget
// which module header the page had selected. If the adapter restarted, set it up again from scratch.
function natRegrant(b, d) {
  const e = b.e;
  e.selTx = 0; e.selExt = -1; e.extUsed = false; e.enhActive = false;
  if (d.reinit && B === b && S.mode === 'live' && !NAT.initing) {
    NAT.initing = true;
    job(() => e.connect(() => {})).catch(() => {}).finally(() => { NAT.initing = false; });
  }
}
function natSettingsHtml() {
  if (!NAT.on) return '';
  return '<div class="cap">Background logging</div><div class="group"><div class="row"><span class="grow">Keep logging when the app isn’t open</span>' +
    '<button class="switch tap' + (NAT.logging ? ' on' : '') + '" data-act="natLogging" aria-label="Keep logging when the app isn’t open"><i></i></button></div></div>' +
    '<p class="foot" style="text-align:left;margin:0 4px">With the phone locked or another app open, Scanner keeps reading the truck and adding to your trip. ' +
    'It reconnects by itself when you start the truck. Tap Disconnect to stop it until you connect again.</p>';
}

// ---------------------------------------------------------------- refresh
function updateAll() {
  fuelTick();
  odoTick();
  if (S.mode === 'live' && Date.now() - GAP.last > 60000) odoCheck();
  lgTick();
  hlDeep();
  alSnaps();
  const t = top(), al = attention().level;
  if (al !== S.attnLv) { if (al === 'urgent') { S.alarmAt = Date.now(); haptic('warning'); } S.attnLv = al; renderRoots(); if (t === 'home') renderHome(); }
  if (t === 'health' && Date.now() - HL.lastDraw > 2000) renderHealth();
  if (t === 'mpg') updateMpg();
  if (t === 'home') updateHome();
  if (t === 'livetab') updateLiveTab();
  if (t === 'live') updateLive();
  if (t === 'fuel') drawFuel();
  if (S.rec) recTick();
}
function refreshAll() { renderHome(); const t = top(); if (t !== 'home') onShow(t); }

// ---------------------------------------------------------------- actions
const ACT = {
  garage: () => { closeSheet(); showGarage(); },
  openCar: (el) => openCar(el.dataset.id),
  addCar: () => addCarSheet(),
  saveCar: () => saveCarSheet(),
  removeCar: () => removeCar(),
  autoOpen: (el) => { const on = store.get('autoOpen', '1') !== '1'; store.set('autoOpen', on ? '1' : '0'); el.classList.toggle('on', on); },
  vinLookup: async () => { if (!VEH || !VEH.vin) return; VEH.src = 'vin'; const x = await lookupVehicle(VEH.vin, carId(VEH)); if (x) { VEH = Object.assign(VEH, x); saveVeh(VEH); hud(x.src === 'nhtsa' ? 'Filled in' : 'Couldn’t reach the VIN decoder', x.src === 'nhtsa' ? 'i-check' : 'i-info'); vehicleSheet(); renderHome(); } },
  tab: (el) => { closeSheet(); selectTab(el.dataset.t); },
  openSvc: (el) => { if (!VEH) return; svcSheet(el.dataset.id); },
  addSvc: () => addSvcSheet(),
  saveSvcItem: () => {
    const n = $('#as-n').value.trim(); if (!n) { hud('Give it a name', 'i-info'); return; }
    const d = svcLoad(VEH); d.items.push({ id: 'i' + Date.now().toString(36), n, mi: parseInt($('#as-mi').value, 10) || null, mo: parseInt($('#as-mo').value, 10) || null });
    svcSave(); closeSheet(); renderService();
  },
  delSvc: (el) => alertBox({ title: 'Remove this item?', msg: 'Past visits stay in your history.', ok: 'Remove', dest: true, onOk: () => { const d = svcLoad(VEH); d.items = d.items.filter((x) => x.id !== el.dataset.id); svcSave(); closeSheet(); renderService(); renderHome(); } }),
  logService: (el) => { if (!VEH) { hud('Pick a car in the Garage', 'i-info'); return; } logSheet(el.dataset.log || '', el.dataset.pre || ''); },
  logJob: (el) => {
    const dr = S.logDraft; if (!dr) return;
    const id = el.dataset.id, i = dr.jobs.indexOf(id), on = i < 0;
    if (on) dr.jobs.push(id); else dr.jobs.splice(i, 1);
    el.setAttribute('aria-pressed', on); const c = el.querySelector('.chk'); c.className = 'chk' + (on ? ' on' : ''); c.innerHTML = on ? '<svg class="ic"><use href="#i-check"/></svg>' : '';
  },
  saveLog: () => saveLogSheet(),
  delLog: (el) => alertBox({ title: 'Delete this visit?', ok: 'Delete', dest: true, onOk: () => { const d = svcLoad(VEH); d.log = d.log.filter((x) => x.id !== el.dataset.id); svcSave(); closeSheet(); renderService(); } }),
  svcHistory: () => { const d = svcLoad(VEH); openSheet('Service History', '<div class="group">' + d.log.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).map(logRow).join('') + '</div>'); },
  scanReceipt: () => scanReceipt(),
  pumpPhoto: () => pumpPhoto(),
  vehicle: () => vehicleSheet(),
  pickPhoto: () => pickPhoto(),
  choosePic: (el) => {
    if (!VEH) return;
    const k = el.dataset.k;
    if (k === 'own') VEH.useOwn = true;
    else { VEH.useOwn = false; VEH.photoIdx = k === 'art' ? -1 : +k; }
    saveVeh(VEH);
    vehicleSheet(); renderHome();
  },
  removePhoto: () => { if (VEH) { store.set(photoKey(carId(VEH)), ''); VEH.useOwn = true; saveVeh(VEH); vehicleSheet(); renderHome(); } },
  setPaint: (el) => { if (!VEH) return; VEH.paint = el.dataset.c; saveVeh(VEH); vehicleSheet(); renderHome(); },
  newTrip: () => {
    if (NAT.on && S.mode !== 'demo') { try { nativePost({ op: 'trip', action: 'new' }); } catch (e) { /* ignore */ } hud('New trip started', 'i-pump'); return; }
    archiveTrip(false); renderMpg(); updateFuelCard();
  },
  exportTrip: () => { try { nativePost({ op: 'trip', action: 'export', id: F.trip && F.trip.id }); } catch (e) { /* ignore */ } },
  natLogging: () => { NAT.logging = !NAT.logging; try { nativePost({ op: 'trip', action: 'logging', on: NAT.logging }); } catch (e) { /* ignore */ } settings(); },
  setPrice: () => priceSheet(),
  savePrice: () => { const x = parseFloat($('#gp').value); if (x > 0) { F.price = x; store.set('fuel.price', String(x)); } closeSheet(); renderMpg(); updateFuelCard(); },
  addFill: () => fillSheet(null),
  editFill: (el) => fillSheet(el.dataset.id),
  saveFill: (el) => saveFill(el),
  deleteFill: (el) => alertBox({ title: 'Delete this fill-up?', ok: 'Delete', dest: true, onOk: () => { F.fills = F.fills.filter((f) => f.id !== el.dataset.id); saveFuel(); closeSheet(); renderMpg(); updateFuelCard(); } }),
  toggleSwitch: (el) => el.classList.toggle('on'),
  kaToggle: () => { KA.on = !KA.on; store.set('keepAwake', KA.on ? '1' : '0'); keepAwake(); settings(); },
  lgToggle: () => { LG.on = !LG.on; store.set('lg.on', LG.on ? '1' : '0'); if (!LG.on) lgEnd(); else lgTick(true); settings(); },
  lgPicker: () => lgPicker(),
  lgPick: (el) => {
    const k = el.dataset.k, i = LG.keys.indexOf(k);
    if (i >= 0) { if (LG.keys.length === 1) { haptic('error'); hud('Keep at least one', 'i-info'); return; } LG.keys.splice(i, 1); }
    else { if (LG.keys.length >= LG_MAX) { haptic('error'); hud('Up to ' + LG_MAX + '. Remove one first.', 'i-info'); return; } LG.keys.push(k); }
    store.set('lg.keys', LG.keys.join(',')); lgTick(true); lgPicker();
  },
  connect: () => { closeSheet(); connect(false); },
  demo: () => { closeSheet(); connect(true); },
  cancelConnect: () => {
    const b = S.pending; S.pending = null;
    if (b) { try { b.cancel ? b.cancel() : b.disconnect(); } catch (e) { /* ignore */ } }
    NAT.held = null;
    S.mode = 'off'; S.status = ''; renderHome(); keepAwake();
  },
  disconnect,
  settings, closeSheet,
  check: runCheck,
  loadCodes: () => loadCodes(),
  liveRec: () => { if (top() !== 'live') push('live'); setTimeout(() => { ACT.rec(); renderLiveTab(); }, 0); },
  scanVehicle: () => { selectTab('diag'); loadCodes(); },
  pick3D: () => pick3D(),
  remove3D: () => alertBox({ title: 'Remove the 3D model?', msg: 'You can add it again from the file any time.', ok: 'Remove', dest: true, onOk: async () => { await T3.remove(carId(VEH)); vehicleSheet(); renderHome(); } }),
  loadReady: () => loadReady(),
  loadMis: () => loadMis(),
  loadTests: () => loadTests(),
  openTests: (el) => { closeSheet(); openTests(el.dataset.group); },
  openMon: (el) => { const l = monLink(el.dataset.mon); if (l === 'misfire') push('misfire'); else if (l) openTests(MON_GROUP[el.dataset.mon]); },
  openMisfire: () => { closeSheet(); push('misfire'); },
  openCode: (el) => openCode(el.dataset.code),
  finishDrive: () => { if (HL.d && HL.d.runMs < 2 * 60000) { hud('Drive too short to save', 'i-info'); return; } hlFinish(true); },
  openDrive: (el) => openDriveSheet(HL.drives[+el.dataset.i], false),
  clearEngine: () => {
    if (!B) return needConnection();
    alertBox({ title: 'Clear engine codes?', msg: 'This also erases freeze frame data and resets readiness monitors, so the vehicle won’t pass an emissions test until they re-run. Key on, engine off.',
      ok: 'Clear', dest: true, onOk: async () => {
        let ok = false;
        try { ok = await job(() => B.clearCodes()); } catch (e) { ok = false; }
        if (ok) { hud('Codes cleared'); S.codes = null; S.ready = null; loadEngine(); }
        else alertBox({ title: 'Clear failed', msg: 'The engine computer didn’t confirm. Try with the key on and the engine off.', cancel: false });
      } });
  },
  startScan: () => startScan(),
  pickMake,
  setMake: (el) => { S.makeKey = el.dataset.k; store.set('make', S.makeKey); S.extra = []; closeSheet(); renderSystems(); },
  openModule: (el) => { S.selMod = S.scan.results[+el.dataset.i]; push('module'); },
  rereadModule, clearModule,
  graphKey: (el) => {
    const k = el.dataset.k, i = S.graphKeys.indexOf(k);
    if (i >= 0) { if (S.graphKeys.length > 1) S.graphKeys.splice(i, 1); }
    else { if (S.graphKeys.length >= 3) S.graphKeys.shift(); S.graphKeys.push(k); }
    store.set('graph.keys', S.graphKeys.join()); liveBuilt = ''; buildLive(); drawGraph(true);
  },
  replayKey: (el) => {
    const k = el.dataset.k, i = GR.keys.indexOf(k);
    if (i >= 0) { if (GR.keys.length > 1) GR.keys.splice(i, 1); } else { if (GR.keys.length >= 3) GR.keys.shift(); GR.keys.push(k); }
    renderReplay();
  },
  openRec: (el) => openRec(el.dataset.id),
  lookupCode: (el) => { const q = $('#dtcq'); if (q) q.blur(); openCode(el.dataset.code); },
  openMpg: (el) => { S.mpgMode = el.dataset.mode; store.set('seg.mpg', S.mpgMode); if (top() === 'mpg') renderMpg(); else push('mpg'); },
  shareRec: (el) => shareRec(el.dataset.id || (GR.rec && GR.rec.id)),
  deleteRec: () => alertBox({ title: 'Delete this recording?', ok: 'Delete', dest: true, onOk: () => { RECS = RECS.filter((r) => r !== GR.rec); recsSave(); GR.rec = null; pop(); renderRecList(); } }),
  openAlerts: () => { closeSheet(); if (top() !== 'alerts') push('alerts'); },
  editAlert: (el) => editAlert(el.dataset.id),
  saveAlert: () => saveAlert(),
  deleteAlert: () => { AL.rules = AL.rules.filter((r) => r.id !== AL.edit.id); delete AL.st[AL.edit.id]; alSave(); closeSheet(); renderAlerts(); alBar(); },
  toggleAlert: (el) => { const r = AL.rules.find((x) => x.id === el.dataset.id); if (!r) return; r.on = !r.on; delete AL.st[r.id]; alSave(); renderAlerts(); alBar(); },
  addPreset: (el) => { const p = AL_PRESETS[+el.dataset.i]; AL.rules.push({ id: 'a' + Date.now().toString(36), k: p.k, op: p.op, v: p.v, on: true, run: p.run, rec: true }); alSave(); renderAlerts(); hud('Alert added', 'i-bell'); },
  alertSound: (el) => { AL.sound = !AL.sound; el.classList.toggle('on', AL.sound); alSave(); if (AL.sound) alBeep(); },
  alRun: (el) => { AL.edit.run = !AL.edit.run; el.classList.toggle('on', AL.edit.run); },
  alRec: (el) => { AL.edit.rec = AL.edit.rec === false; el.classList.toggle('on', AL.edit.rec); },
  snoozeAlert: () => { AL.snooze = Date.now() + 10 * 60000; alBar(); hud('Hidden for 10 minutes', 'i-bell'); },
  rec: () => {
    S.rec = !S.rec; $('#recbtn').classList.toggle('on', S.rec);
    if (S.rec) { S.recObj = recNew('Recording', Date.now()); S.recStart = performance.now(); S.lastRec = 0; $('#rectxt').textContent = 'REC 0:00'; }
    else { $('#rectxt').textContent = 'Record'; const r = S.recObj && recFinish(S.recObj); S.recObj = null; if (r) { r.name = 'Recording ' + recWhen(r); recsSave(); renderRecList(); recSavedSheet(r); } else hud('Too short to save', 'i-info'); }
  },
};

document.addEventListener('click', (e) => {
  if (AL.sound && !AL.audio) alAudio();   // iOS only allows sound after a tap
  const segBtn = e.target.closest('.seg button');
  if (segBtn) { onSeg(segBtn.parentElement.dataset.seg, segBtn.dataset.val); return; }
  const tb = e.target.closest('[data-tab]');
  if (tb) { selectTab(tb.dataset.tab); return; }
  const g = e.target.closest('[data-go]');
  if (g) { if (S.mode === 'live' || S.mode === 'demo' || ['mpg', 'health', 'alerts', 'recs', 'replay'].includes(g.dataset.go)) push(g.dataset.go); else if (S.mode === 'off') needConnection(); return; }
  if (e.target.closest('[data-pop]')) { pop(); return; }
  const a = e.target.closest('[data-act]');
  if (a && ACT[a.dataset.act]) ACT[a.dataset.act](a);
});

// ---------------------------------------------------------------- start
applyTheme();
segSet('live', S.liveMode); ['gauges', 'list', 'graph'].forEach((m) => $('#p-' + m).classList.toggle('on', m === S.liveMode));
(function () {
  // first time with the Garage: the car you already had becomes its first car
  const lv = store.get('lastVin', '');
  if (store.get('garage', null) === null) garageSave(lv && loadVeh(lv) ? [lv] : []);
  const ids = garageIds(), id = ids.includes(store.get('car', '')) ? store.get('car', '') : ids[0] || '';
  if (id) { S.car = id; VEH = loadVeh(id); }
  loadFuel(id || 'none'); hlLoad(id || 'none');
})();
alLoad(); recsLoad();
renderHome();
showStack();   // opens the tab used last time
showGarage(true);   // the Garage is the first screen; connecting opens the car it finds
document.addEventListener('input', (e) => { if (e.target.id === 'dtcq') renderDtcResults(); });
if (!navigator.bluetooth && !NativeTransport.available()) S.noBt = true;
window.__scanner = { S, D, H, HT, F, HL, AL, KA, G, getRECS: () => RECS, getB: () => B, odoCheck, refMPG, connect, push, pop, selectTab, ACT, getVEH: () => VEH, parsePump, parseReceiptTotal, odoNow, svcStatus, showGarage, hideGarage, LG, setNum, tweenNum, homeSub, stageView, attention, renderHome, renderDiag, updateHome, updateLiveTab, tachAngle, TACH_MAX, tankHistory };
})();
