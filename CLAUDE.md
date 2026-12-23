# DIY OBD-II Scanner: guide for Claude Code

A phone-based car scanner in the spirit of the Topdon AD500: engine codes, freeze frame, readiness, live data,
Mode 06 misfire counts and full monitor test results (pass/fail vs limits), fuel trims, **all-systems scan (ABS / airbag / body modules)** with manufacturer data
(Toyota first), a vehicle card (NHTSA VIN decode + photo), a fuel & MPG tracker, and CarPlay / Lock Screen
live gauges. Apple-style UI (SF fonts, grouped lists, sheets, dark/light).

## The owner's setup (design for this first)
- **Vehicle:** 2007 Toyota Tacoma PreRunner Double Cab, 4.0 L V6 (1GR-FE), ~273k miles, CAN 11-bit/500k.
  Known codes: P0441, P0455, P0504. `web/sim_car.py tacoma2007` simulates it.
- **Adapter:** Bluetooth LE ELM327 clone named **V011**. Its exact services are unknown, so the code tries every
  notify+write channel (FFF0 first).
- **Phone:** iPhone, iOS 26.3.1 (doesn't want to update). Today the app runs in the **Bluefy** browser (Web
  Bluetooth). The native app is sideloaded with SideStore + iloader from a personal Windows PC (free Apple ID:
  7-day re-sign, 3 apps / 10 app IDs a week). The owner works from a phone a lot, so keep instructions phone-friendly.

## Layout
```
web/            the app (single-page, vanilla JS, no framework, no bundler)
  app.html      markup + CSS + SVG icons; placeholders /*__THREE__*/ /*__DB__*/ /*__CORE__*/ /*__HEALTH__*/ /*__TRUCK3D__*/ /*__APP__*/
  core.js       transports (BleTransport = Web Bluetooth, NativeTransport = iPhone app bridge), SerialBase,
                Elm (ELM327/STN command layer, OBD services, ISO-TP), AllSystems (UDS 0x19/0x14, KWP 0x18/0x13,
                module addressing incl. Toyota 0x750 + extended address)
  health.js     DriveHealth: pure logic (no DOM) that watches live readings during a drive and raises
                findings (urgent / warn / watch) on sustained patterns: fuel trims, warm-up, charging, rear O2,
                knock, idle, misfires, new pending codes. Takes timestamps from the caller so tests fast-forward.
  db.js         VEHICLE_DB (per-make modules, warnings, enhanced PIDs, DTC text) + DTC_GENERIC
  truck3d.js    T3: the drag-to-turn 3D truck on Home (three.js). Loads the owner's .scannermodel from IndexedDB
                (`scanner-3d`, flag `scanner.3d.<carId>`), studio lighting, soft ground shadow, draws only while
                something moves, double-tap / Front view resets. Also makes a cropped still (`scanner.snap.<carId>`)
                that Diagnose / Service / Trips / Garage / Edit Vehicle show.
  vendor/three-lite.js  the parts of three.js r188 the viewer uses (MIT), bundled offline; rebuild notes in vendor/three-entry.js
  app.js        UI, screens, polling, vehicle card, fuel/MPG, CarPlay gauges feed, Drive Health glue, custom alerts,
                charts (up to 3 readings, own scales, drag cursor) and recordings (search for the "// -----" markers).
                Navigation: the Garage (#garage, first screen, one card per car) sits above a floating tab bar
                (Home · Live · Diagnose · Service · Trips; the Trips tab's root view is still `v-log`). Each tab has its own stack in
                `S.stacks[tab]`; `S.stack` is a getter for the current tab, so `push`/`pop`/`top()` work as before.
                `showStack()` redraws a tab without animation. Swipe from the left edge pops; sheets drag down to close.
                The last tab and segment choices are saved (`scanner.tab`, `scanner.seg.*`).
                `pushH` keeps HT = [time, value] for the last 10 min: graphs and alert recordings read it.
                Recordings and alert rules live in localStorage (`scanner.recs`, `scanner.alerts.*`), metric values.
                Cars: `scanner.garage` (ids), `veh.<id>` (id = VIN for cars the adapter found, `car-...` for hand-added),
                fuel/health/service keyed by the same id (`svc.<id>`). Odometer = last number entered + miles counted on drives
                (`v.odo`, `odoTick`); the 2007 Tacoma doesn't report its odometer. Service intervals are editable general defaults.
                Pump/receipt photos: `takePhoto` -> native op `ocr` (PhotoReader.swift, Vision, on device) -> `parsePump`.
                Look: warm graphite palette, flat panels with hairline edges; depth only on the truck stage and the
                instrument faces. Live = machined tachometer (240° scale, no redline) + sector gauges (C-H, E-F, volts).
                STATUS SYSTEM (don't drift from it): information (codes, counts, due dates, passed/ready) is plain text;
                caution = ONE amber triangle (.sg.caution / .val.orange / .chip.orange) with normal-color words;
                urgent = red octagon + red words, plus the Home banner and a compact banner on the other tabs.
                `attention()` decides the level from existing logic only (readLevel, Drive Health, the MIL). Tab dots:
                Diagnose = MIL on, Home = urgent. Gauge zones are neutral marks that light only while the needle is in
                them. Charts use the series palette (--s1..--s7), never the status hues.
  build.py      concatenates everything into ../index.html
  sim_car.py    ELM327 + car simulator (stdin/stdout) used by the tests
tools/model/convert.py  USDZ -> .scannermodel (see its header). The model file never goes in this repo.
  test_core.js  core.js against the simulator
  tests/        jsdom end-to-end tests (see Testing)
index.html      GENERATED. GitHub Pages serves it (Bluefy URL) and the iOS build bundles it. Commit it.
ios/            native wrapper, built by XcodeGen on GitHub Actions (no local Mac needed). See docs/NATIVE_APP.md.
  project.yml   targets: Scanner (app + LIVE_ACTIVITY, iOS 16.2), ScannerBasic (same app, no extension),
                ScannerGauges (widget extension, iOS 18)
  Engine/       pure Swift, no UIKit/CoreBluetooth: ElmText (reply parsing), TripMeter (trip math, gaps,
                PID 0x31), GaugeFormat (card text). Unit tests: EngineTests/ via Package.swift (`swift test`).
  Sources/      AppDelegate (starts TripEngine + BLEBridge before UI), WebViewController (WKWebView + bridge),
                PhotoReader (camera + on-device text recognition for pump displays and receipts),
                BLEBridge (CoreBluetooth link, pending reconnect, state restoration), ObdLink (page/app take turns
                on the line), TripEngine (background polling, trip, card, page sync), TripStore (files),
                LiveGauges (ActivityKit; stub in Basic)
  Shared/       GaugeAttributes (Live Activity model, in both targets)
  Gauges/       the Live Activity UI (Lock Screen, CarPlay Dashboard = .small family, Dynamic Island)
docs/NATIVE_APP.md   iPhone app architecture, device testing checklist, iOS limits, SideStore steps
.github/workflows/Build.yml   swift test, xcodegen, unsigned builds of both apps + content checks; on main: Scanner.ipa +
                              ScannerBasic.ipa -> release "latest" (build/* branches: no release)
```

## Build, test, ship
- `npm install` once (jsdom), then **`npm test`**: rebuilds index.html and runs every suite. Needs Python 3
  (`PYTHON` env var overrides; Windows defaults to `python`).
- `npm run build` only regenerates index.html.
- **Edit files in `web/`, never `index.html` directly.** Rebuild and commit both.
- Push to `main` and two things happen: GitHub Pages updates the Bluefy URL
  (https://stephenpstrickland-creator.github.io/Scanner/, cached up to ~10 min), and Actions builds
  https://github.com/stephenpstrickland-creator/Scanner/releases/download/latest/Scanner.ipa
- **Mac runners busy?** `.github/workflows/publish.yml` (Actions tab, or REST dispatch) runs on Linux: `web_update`
  drops this commit's index.html into the released apps (page-only changes), `run_id` publishes a passed build/* run.
- **Swift can't be compiled on Windows.** After touching `ios/`, push to a `build/<name>` branch first: Actions runs
  `swift test`, builds both apps and checks their contents, but only `main` publishes the release
  (Scanner.ipa + ScannerBasic.ipa). A failed build leaves the previous release in place.

## Testing
`web/tests/run-all.js` runs:
- `test_core.js`: ELM/ISO-TP/UDS/KWP logic vs the simulator
- `tests/health.js`: Drive Health vs synthetic 25-minute drives, one per fault, plus a healthy drive that must stay quiet
- `tests/e2e.js tacoma2007 1.4b [native]`: the full UI in jsdom over a fake Web Bluetooth device (or the fake
  iPhone bridge with `native`, which also checks readings/config sent to the trip engine, lease release on lock,
  the engine's trip on screen, export / new trip / logging switch)
- `tests/conn.js`: hanging adapter, silent first channel, Cancel, all-silent, and **Bluefy detection**
- `tests/away.js`: keep-screen-on (wake lock + silent video fallback), auto-reconnect (waits while hidden, same
  adapter, same trip), and miles driven with the app closed filled in from PID 0x31
- `tests/natapp.js`: iPhone app with a fake trip engine: lease before writing, header reset on hand-back, reinit after
  an adapter restart, reconnecting UI, resume after a page reload, demo kept separate
- `ios/EngineTests` (`swift test`, CI only): reply parsing, trip math (never fills gaps), gauge text
- `tests/feat.js`: vehicle lookup/photos (mocked fetch), fuel & MPG, fill-ups, Edit Vehicle, pump photo and receipt parsing
- `tests/demo.js`: demo mode in both themes, checks for page errors
- `tests/design.js`: Home states (saved vs live, no stale numbers), the 3D model file check and per-car flag, number
  tweening, tachometer/sector needles and zones, status system (one marker, urgent banner + dots), Reduce Motion, tokens
- `tests/nav.js`: Garage first, add a car by hand, Service (overdue, one visit logs two jobs, odometer), five tabs,
  per-tab stacks, badge, offline code lookup, swipe back, sheet drag, remembered tab, demo keeps your car separate

Add a test with every fix. `window.__scanner` exposes `S, D, H, HT, F, HL, AL, KA, getRECS, getB, odoCheck, refMPG, ACT, connect, push, pop, selectTab, getVEH` for tests.

## Things that bit us (don't undo these)
1. **Bluefy has its own `window.webkit.messageHandlers.ble`.** The iPhone app's bridge is named `scannerApp`, and
   the app injects `window.__scannerNative = true`. `NativeTransport.available()` requires the flag, the handler,
   *and* no `navigator.bluetooth`. Checking for a handler alone made Bluefy spin forever on "Looking for adapters".
2. **Every Web Bluetooth await needs a timeout** (`withTimeout` in core.js). `gatt.connect()` hangs forever if the
   adapter is busy, e.g. Car Scanner still connected. Messages tell the user what to do.
3. **Try every notify/write channel.** If ATZ/ATI get no answer (`err.code === 'NOANSWER'`), RealBackend calls
   `nextChannel()` before giving up.
4. **Native bridge contract** (page -> `nativePost({op, ...})`, app -> `window.__nativeBle.*`):
   - ops: `connect` (answers at once if already linked), `write`, `disconnect` (stops logging + reconnecting), `ocr` {id, kind},
     `haptic` {style: selection | light | soft | success | warning | error} (older builds ignore it)
     (answer: `window.__nativeOcr(id, {lines:[{t,x,y,w,h}], image})` or null),
     `lease` {on}, `readings` {v: {key: [value, ageMs]}, alert}, `config` {cfg: lgCfg + enabled, vin, sup, codes},
     `trip` {action: state | new | export | logging}, `fetch` (host allow-list), `share`, `theme`
   - callbacks: `onStatus`, `onConnected`, `onError`, `onData`, `onDisconnect` (gave up), `onLinkState`
     ('reconnecting' | 'up'), `onLease` {granted, touched, reinit}, `onTrip` {trip, inst, link, recent, logging...}
   - Change both sides together.
5. **In the iPhone app, TripEngine.swift owns the trip** (`natLive()` in app.js; the page's `fuelTick` only
   forwards readings). The page writes only while it holds the lease (`NativeTransport._write` waits for it;
   a hidden page never asks). When the app had the line it resets the adapter (`ATD...`), so `natRegrant` clears
   the page's cached module header. Background waits must stay short (iOS suspends an app with no Bluetooth
   traffic). GaugeFormat.swift duplicates `lgItem` / `lgAlert`; keep them in sync. The Live Activity lays out
   1 / 2 / 3 / 4 items as one value / two columns / three across (CarPlay: 2 + 1) / 2 x 2, dims readings older
   than 6 s (`stale`) and says "Not updating" when iOS marks the card stale. Bluefy and demo mode keep the
   page's own trip math.
6. **Scope is read-only diagnostics plus code clearing.** No resets, coding, adaptations or actuator tests.
   Clearing ABS on older Toyotas wipes the VSC zero-point (C1336), and the app warns about it.
7. **Images:** don't bundle copyrighted photos (dealer/listing sites). Runtime sources only: NHTSA (public domain)
   and Wikimedia Commons (credited), or the owner's own photo. The owner's 3D Tacoma (derived from a MakerWorld
   model whose license was never confirmed) is used, but ONLY as a file he imports on his phone: never commit a
   .usdz/.scannermodel or bake it into index.html or the iOS build, because this repo is public. In that USDZ the
   wheel faces sit in the subset `Dark_Wheel_Recess`; convert.py draws it with the `Silver_Alloy` finish (silver
   wheels, black tyres) and keeps wheels/tyres/body unreduced (reducing them made the tyres cover the faces).
8. Units: internal values are metric (km/h, °C, kPa). `conv()` / `fmt()` handle display. MPG uses MAF
   (gal/h = MAF × 3600 / (14.7 × 2798.7)) or speed-density as a fallback.

10. **Bluefy can't run in the background.** iOS pauses the page when it's off screen. Three things soften that:
   `keepAwake()` (Screen Wake Lock, or a muted looping video as a fallback; setting `keepAwake`), `reconnect()`
   (on `gattserverdisconnected` it reuses `BleTransport.dev` with no picker, waits while the page is hidden, keeps
   the trip; the last working channel goes first via `goodKey`), and `odoCheck()` (each minute and on return,
   compares PID 0x31 km-since-clear with the trip's counted miles; adds the gap with fuel at `refMPG()`, tracked
   in `trip.est` / `trip.estGal`, or `trip.away` when there's no average yet).

9. **Background jobs take turns.** `job()` queues: pending-code / misfire checks (Drive Health, every 3 min) and the
   test-results load must never land in the middle of an All Systems scan (wrong module headers).
   Drive Health and custom alerts only run while the page is active; TripEngine doesn't run them in the background.

## Style
Vanilla JS, small functions, no new dependencies in the shipped page (it must stay one self-contained HTML file
that works offline). Match the existing Apple-like look and the `data-act` / `ACT` action pattern. Keep text plain
and friendly; the owner isn't a programmer.
