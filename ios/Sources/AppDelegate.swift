import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Start the trip engine and Bluetooth before any UI: iOS may have relaunched the app in the background to
        // finish a pending connection to the adapter (Bluetooth state restoration).
        _ = TripEngine.shared
        BLEBridge.shared.startAtLaunch()
        let w = UIWindow(frame: UIScreen.main.bounds)
        w.backgroundColor = .black
        w.rootViewController = WebViewController()
        w.makeKeyAndVisible()
        window = w
        return true
    }

    // Keep the screen on while the scanner is open (handy in the truck).
    func applicationDidBecomeActive(_ application: UIApplication) { application.isIdleTimerDisabled = true }
    func applicationWillResignActive(_ application: UIApplication) { application.isIdleTimerDisabled = false }
}
