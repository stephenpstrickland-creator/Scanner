const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const PY = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const { JSDOM } = require('jsdom'); const fs = require('fs');
const dom = new JSDOM(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.github.io/s/',
  beforeParse(w) { w.fetch = async (u) => ({ json: async () => {
    if (/vpic/.test(u)) return { Results: [{ Make: 'TOYOTA', Model: 'Tacoma', ModelYear: '2007', BodyClass: 'Pickup', DisplacementL: '4', EngineCylinders: '6', DriveType: '4x2' }] };
    if (/SafetyRatings\/modelyear/.test(u)) return { Count: 1, Results: [{ VehicleId: 2172, VehicleDescription: '2007 Toyota Tacoma 4-DR.' }] };
    if (/SafetyRatings\/VehicleId/.test(u)) return { Count: 1, Results: [{ FrontCrashPicture: 'x' }] };
    if (/commons/.test(u)) return { query: { pages: {
      1: { title: 'File:2005-2008 Toyota Tacoma Double Cab front.jpg', imageinfo: [{ thumburl: 'https://upload.wikimedia.org/a.jpg', width: 1600, height: 1000, extmetadata: { Artist: { value: '<a href="x">IFCAR</a>' }, LicenseShortName: { value: 'Public domain' } } }] },
      2: { title: 'File:2007 Toyota Tacoma interior.jpg', imageinfo: [{ thumburl: 'https://upload.wikimedia.org/b.jpg', width: 1600, height: 1000, extmetadata: {} }] },
      3: { title: 'File:2016 Toyota Tacoma TRD.jpg', imageinfo: [{ thumburl: 'https://upload.wikimedia.org/c.jpg', width: 1600, height: 1000, extmetadata: {} }] },
      4: { title: 'File:2007 Toyota Tacoma PreRunner.jpg', imageinfo: [{ thumburl: 'https://upload.wikimedia.org/d.jpg', width: 1600, height: 1100, extmetadata: { Artist: { value: 'Someone' }, LicenseShortName: { value: 'CC BY-SA 4.0' } } }] } } } };
    return {}; } }); } });
const w = dom.window, d = w.document, errs = []; w.addEventListener('error', (e) => errs.push(e.message));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (s) => { const e = d.querySelector(s); if (!e) throw new Error('missing ' + s); e.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL', m); } };
(async () => {
  ok(w.__scanner.G.shown && /No vehicles yet/.test(d.querySelector('#garagebody').textContent), 'Garage is the first screen');
  click('[data-act="demo"]'); await sleep(900);
  ok(!w.__scanner.G.shown, 'demo opens Home');
  const imgs = w.__scanner.getVEH().photos.map((p) => p.url); console.log('  photos:', imgs);
  ok(imgs.length === 2 && imgs.some((u) => u.endsWith('a.jpg')) && imgs.some((u) => u.endsWith('d.jpg')), 'photo filtering (interior + wrong generation dropped)');
  await sleep(300);
  ok(/Tacoma/.test(d.querySelector('#carcard h1').textContent) && w.__scanner.getVEH().year === 2007, 'vin lookup name: ' + d.querySelector('#carcard h1').textContent);
  ok(w.__scanner.getVEH().disp === 4 && w.__scanner.getVEH().cyl === 6, 'engine from the VIN decoder');
  ok(w.__scanner.getVEH().body === 'truck', 'body truck');
  await sleep(30000);
  const t = w.__scanner.F.trip; console.log('  trip after 30s:', t.miles.toFixed(3), 'mi', t.gal.toFixed(4), 'gal', 'mpg', (t.miles / t.gal).toFixed(1), 'home', (d.querySelector('#h-tmpg') || { textContent: 'no trip mpg yet' }).textContent);
  ok(t.miles > 0.01 && t.gal > 0.001, 'trip integrates');
  w.__scanner.ACT.openMpg({ dataset: { mode: 'trip' } }); await sleep(400);
  ok(d.querySelector('#mpg-trip') && d.querySelector('#mpgsvg path'), 'mpg screen');
  console.log('  instant:', d.querySelector('#mpg-inst').textContent, d.querySelector('#mpg-instl').textContent);
  click('[data-seg="mpg"] [data-val="fills"]'); await sleep(100);
  const addFill = async (date, gal, ppg, odo) => { click('[data-act="addFill"]'); await sleep(50); d.querySelector('#ff-date').value = date; d.querySelector('#ff-gal').value = gal; d.querySelector('#ff-ppg').value = ppg; d.querySelector('#ff-odo').value = odo; click('[data-act="saveFill"]'); await sleep(50); };
  const now = new Date(), ym = (o) => { const x = new Date(now.getFullYear(), now.getMonth() - o, 10); return x.toISOString().slice(0, 10); };
  await addFill(ym(2), 15, 3.1, 100000); await addFill(ym(1), 16, 3.2, 100288); await addFill(ym(0), 15.5, 3.3, 100567);
  const chips = [...d.querySelectorAll('#mpgbody .chip')].map((c) => c.textContent); console.log('  fill mpg chips:', chips);
  ok(chips.includes('18.0 mpg') && chips.includes('18.0 mpg'), 'fill mpg calc');
  click('[data-seg="mpg"] [data-val="spend"]'); await sleep(100);
  ok(/\$51\.15/.test(d.querySelector('#mpgbody').textContent), 'this month spend');
  click('#v-mpg [data-pop]'); await sleep(300);
  // the fill-up odometer became the car's odometer (demo car: kept off the Garage)
  ok(w.__scanner.odoNow() === 100567, 'odometer from the last fill-up: ' + w.__scanner.odoNow());
  // edit vehicle: pictures, color, body
  click('#carcard [data-act="vehicle"]'); await sleep(100); ok(/Edit Vehicle/.test(d.querySelector('#sh-t').textContent), 'edit vehicle sheet');
  ok(d.querySelectorAll('.ptile').length === 3, 'picture tiles');
  ok(w.getComputedStyle(d.querySelector('.vprev')).flexShrink === '0' && w.getComputedStyle(d.querySelector('.ptiles')).flexShrink === '0', 'photo preview and tiles keep their size in the sheet');
  click('.ptile[data-k="1"]'); await sleep(50); ok(d.querySelector('.vprev img').src.endsWith('d.jpg'), 'choose photo 2');
  click('.ptile[data-k="art"]'); await sleep(50); ok(d.querySelector('.vprev .carsvg'), 'choose illustration');
  click('[data-act="setPaint"][data-c="#C21F32"]'); await sleep(50); ok(w.__scanner.getVEH().paint === '#C21F32', 'paint');
  click('[data-seg="body"] [data-val="suv"]'); await sleep(50); ok(w.__scanner.getVEH().body === 'suv', 'body change');
  const nm = d.querySelector('#vname'); nm.value = 'Big Red'; nm.dispatchEvent(new w.Event('change')); await sleep(50);
  ok(d.querySelector('#carcard h1').textContent === 'Big Red', 'rename shows on Home');
  click('#sheet [data-act="closeSheet"]');
  // pump photo: numbers read off the display (as the iPhone app would hand them back)
  const P = w.__scanner.parsePump;
  const a = P([{ t: 'SALE', y: 0.1 }, { t: '$ 44.02', y: 0.16 }, { t: 'GALLONS', y: 0.3 }, { t: '14.200', y: 0.36 }, { t: 'PRICE PER GAL', y: 0.5 }, { t: '3.099', y: 0.56 }]);
  ok(a.ok && a.gal === 14.2 && a.ppg === 3.099 && a.total === 44.02, 'pump photo with labels ' + JSON.stringify(a));
  const b = P([{ t: '3.459' }, { t: '41.51' }, { t: '12.001' }, { t: '87 REGULAR' }]);
  ok(b.ok && b.gal === 12.001 && b.ppg === 3.459 && b.total === 41.51, 'pump photo without labels: gallons x price = total ' + JSON.stringify(b));
  const c = P([{ t: 'TOTAL $52.10' }, { t: 'GALLONS 15.47' }]);
  ok(!c.ok && c.total === 52.1 && c.gal === 15.47 && !c.ppg, 'partial read keeps what it found');
  ok(w.__scanner.parseReceiptTotal([{ t: 'OIL FILTER 8.99' }, { t: 'SUBTOTAL 41.50' }, { t: 'TAX 3.11' }, { t: 'TOTAL 44.61' }, { t: 'CASH 50.00' }]) === 44.61, 'receipt total');
  console.log('errors:', errs.length ? errs : 'none'); ok(!errs.length, 'no errors');
  console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('CRASH', e.message, errs); process.exit(2); });
