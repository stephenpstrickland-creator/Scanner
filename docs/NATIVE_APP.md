# iPhone app: background logging, Live Activity, and how to test it

This covers the installed iPhone app (built by GitHub Actions, installed with SideStore). The web version in
Bluefy is unchanged by this work and still can't run in the background (iOS pauses web pages off screen).

## 1. How the app was built before this change

- `web/` (HTML/JavaScript) is the whole interface and all diagnostics. It's bundled into the app as `index.html`.
- `ios/Sources/WebViewController.swift` shows it full screen in a WKWebView and passes messages back and forth.
- `ios/Sources/BLEBridge.swift` used CoreBluetooth to pass text between the page and the adapter.
- When the phone locked, a small poller (`GaugePoller.swift`) read a few gauges, **but only if the CarPlay
  gauges were turned on**, and it couldn't reconnect or set the adapter up again after the truck was turned off
  and on. Trip totals lived in the page, so if iOS ended the app in the background they were lost.

## 2. What changed

The interface and diagnostics are untouched. Continuous reading and the trip moved into Swift:

| File | Job |
|---|---|
| `ios/Engine/ElmText.swift` | Pure text handling: joins Bluetooth fragments into replies at the `>` prompt, decodes PIDs, `ATRV`, supported-PID bitmaps. Unit-tested. |
| `ios/Engine/TripMeter.swift` | Trip math: distance and fuel from fresh readings only (MAF, or speed-density), gaps, and the truck's distance counter (PID 0x31). Unit-tested. |
| `ios/Engine/GaugeFormat.swift` | Card wording and warnings (same rules as `lgItem` / `lgAlert` in app.js). Unit-tested. |
| `ios/Sources/BLEBridge.swift` | Bluetooth link only. Remembers the adapter and the channel that worked; after a drop it asks iOS for a **pending connection** (no time limit), so the link comes back by itself when the truck is turned on again, even with the phone locked. State restoration lets iOS relaunch the app in the background to finish that connection. |
| `ios/Sources/ObdLink.swift` | One line, two talkers. The page talks while it holds a **lease** (renewed every second on screen); otherwise the app does, one command at a time with time limits. Hand-overs wait for the command in flight. |
| `ios/Sources/TripEngine.swift` | Always on. Takes the line when the page lets go (screen locked, other app, page frozen), sets the adapter up again after a reconnect (`ATZ`, protocol search), polls a small read-only set, adds up the trip, saves it, feeds the Live Activity, and sends the trip to the page about once a second. |
| `ios/Sources/TripStore.swift` | Files in the app's storage: `current.json`, `history.json`, and `logs/<trip>.csv` (a row every ~2 s plus event rows). Kept when SideStore refreshes the app. |
| `ios/Sources/LiveGauges.swift` | The Live Activity: started on connect, kept through drops (shows "Reconnecting…" / "Truck off"). |
| `web/core.js`, `web/app.js` | In the app only: lease before writing, send readings to the engine, show the engine's trip, follow reconnects, pick the session back up after a page reload, Settings › Background logging, Export Trip Log (CSV). |

**What the engine reads in the background** (read-only Mode 01 PIDs only): speed and MAF every round (or
MAP + RPM + intake temp), then every 5th round RPM, coolant, battery (`0142` or `ATRV`), intake, load,
throttle, fuel level and oil temp if supported, plus PID 0x31 once a minute. No clearing, resets or
module commands are ever sent in the background.

**Never guessing:** a reading older than 3 s isn't used, and more than 5 s between readings isn't filled in.
Bluetooth drops, truck-off time and app stops are saved as gaps with a reason. Distance the truck's counter
saw during a gap is shown separately and never added to MPG. (Bluefy still estimates missed miles at your
average MPG, labelled as an estimate, because it has no other choice.)

**Stopping it:** tap **Disconnect** (stops logging and reconnecting until you connect again), or turn off
**Settings › Background logging**.

## 3. Two app files

Each build publishes both to the `latest` release:

- **Scanner.ipa**: everything, including the Live Activity. With a free Apple account it uses **2 App IDs**
  (the app plus its Live Activity extension).
- **ScannerBasic.ipa**: background Bluetooth and trip logging, no Live Activity, **1 App ID**.

Install only one; they share the same bundle ID.

## 4. Installing with SideStore (free Apple account)

One-time setup on your home PC (iOS 26.3.1 needs a pairing file made on a computer):

1. On the iPhone, install **LocalDevVPN** from the App Store.
2. On the PC, install **iTunes from apple.com** (not the Microsoft Store version), then **iloader** from
   github.com/nab138/iloader.
3. Plug in the iPhone, tap **Trust**, open iloader, sign in with your Apple ID, click **Install SideStore**.
4. iPhone: **Settings › General › VPN & Device Management** → trust your Apple ID.
   **Settings › Privacy & Security › Developer Mode** → on, restart.
5. In Safari, download `https://github.com/stephenpstrickland-creator/Scanner/releases/download/latest/Scanner.ipa`
   (or `ScannerBasic.ipa`), then in SideStore: **My Apps › +** and pick it.
6. Open Scanner, allow Bluetooth (and Live Activities if asked).

Every 7 days: open SideStore with LocalDevVPN on and tap **Refresh All**. Your trips are kept.
SideStore counts as 1 of the 3 apps a free account can have installed.

## 5. Testing checklist (do these in the truck)

"Tested here" means automated tests on a simulated 2007 Tacoma (`npm test`, `swift test`). Everything marked
**on the phone** can only be confirmed on your iPhone with the V011.

| # | Test | How | Tested here? |
|---|---|---|---|
| 1 | First connection | Connect, pick V011, see RPM on Home | Page: yes. Real V011 channel: **on the phone** |
| 2 | Foreground logging | Drive 5 min with the app open; Fuel & MPG shows distance, MPG | Trip math: yes (Swift + JS tests) |
| 3 | Other app | Open Maps or Music for 10 min while driving; come back | Hand-over logic: yes. iOS keeping the app awake: **on the phone** |
| 4 | Locked phone | Lock it for 15 min, then for 60 min while driving | **On the phone** |
| 5 | Screen fully asleep | Same as 4 with the phone face down | **On the phone** |
| 6 | CarPlay | Connect to the Sony XAV-AX1000; check the card on the CarPlay Dashboard | **On the phone** |
| 7 | Ignition cycle | Stop for gas (engine off 5 min), restart | Gap + resume logic: yes. Adapter behaviour: **on the phone** |
| 8 | Overnight | Leave it connected, check next morning it reconnects on start | **On the phone** |
| 9 | Bluetooth drop | Turn Bluetooth off 30 s, on again | Page reconnect flow: yes. CoreBluetooth: **on the phone** |
| 10 | App ended by iOS | Open several big apps/games while driving, return | Page reload resume: yes. State restoration relaunch: **on the phone** |
| 11 | Accuracy | Compare a trip's miles with the odometer, and MPG with a full-tank fill-up | **On the phone** |
| 12 | Saved data | Force-quit the app after a trip, reopen: trip and history still there | Store code: compiled; **on the phone** |
| 13 | Dashboard sync | After 4/5, open the app: Home and Fuel & MPG show the background miles | Yes (fake engine) |
| 14 | SideStore refresh | Refresh All, reopen: trips still there | **On the phone** |
| 15 | Export | Fuel & MPG › Export Trip Log (CSV): rows every ~2 s, event rows for gaps | **On the phone** |

After a drive, export the trip log and look for event rows (`Bluetooth disconnected`, `Reconnected`,
`Truck off or not answering`, `Idle: truck off for 15 minutes`) to see exactly what happened.

## 6. iOS limits (what this can't do)

- **Swiping the app away** stops everything. iOS doesn't relaunch an app you closed yourself, except with
  AccessorySetupKit on iOS 26 (see 7).
- **Truck off at the end of a drive:** the engine checks every 2 s for 15 minutes, then goes idle (pausing
  longer could let iOS suspend it for good). It wakes when the adapter reconnects (many adapters sleep with the
  engine off and wake when it starts) or when you open the app. If the V011 stays connected with the engine
  off, open the app once when you start the next drive.
- **Live Activity:** can only be *started* while the app is on screen (connect with the app open), and iOS ends
  it after about 8 hours. If the app reconnected in the background, the card appears the next time you open it.
- **Custom alerts and Drive Health** run in the page, so they only work while the app is on screen. The card
  still shows coolant / battery warnings in the background.
- **7-day signing** with a free Apple account (refresh in SideStore), 3 apps and 10 App IDs per week.
- **Bluefy** can't do any background work at all.

## 7. Research notes (December 2026)

- **Live Activity + Bluetooth (iOS 26):** Apple's Core Bluetooth docs say that if an app has a CBManager and
  starts a Live Activity before going to the background, it keeps its foreground Bluetooth privileges in the
  background. That mostly matters for scanning; a connected adapter already works with the
  `bluetooth-central` mode. The full build starts the Live Activity on connect anyway.
  <https://developer.apple.com/documentation/corebluetooth>
- **CarPlay:** iOS 26 shows ordinary apps' Live Activities on the CarPlay Dashboard. No CarPlay entitlement is
  needed for that; a full CarPlay *app* would need one (and Apple's approval), which this doesn't attempt.
- **State restoration:** iOS relaunches the app only if it was waiting on a Bluetooth event (here: the pending
  reconnect) when the system ended it. Not after a force-quit, unless the app uses AccessorySetupKit (iOS 26+).
  Apple's TN3115 has the rules.
- **AccessorySetupKit:** evaluated, not used yet. It would survive force-quits on iOS 26, but needs the
  adapter's exact advertised service or name, a different pairing screen, and testing with a free account.
  Worth trying once the V011's service UUIDs are known (export a trip log after connecting; the working channel
  is remembered).
- **Free account + extensions:** a Live Activity extension can be sideloaded with a free account; it costs a
  second App ID, hence the Basic build.
