import AppTrackingTransparency
import Capacitor
import FacebookCore

/// Meta (Facebook) App Events for ad measurement. Mirrors the web pixel's rule:
/// nothing reaches Meta before the person agrees. Here the agreement is the
/// system "Allow tracking" prompt; until it is granted the SDK is not even
/// initialised (Info.plist keeps auto-logging and IDFA collection off).
@objc(MetaPlugin)
public class MetaPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MetaPlugin"
    public let jsName = "SlovakGoMeta"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestTracking", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "logEvent", returnType: CAPPluginReturnPromise),
    ]

    private static var started = false

    /// The SDK refuses to run without a client token, so an unconfigured build simply skips Meta.
    private static var configured: Bool {
        let info = Bundle.main.infoDictionary ?? [:]
        let appId = (info["FacebookAppID"] as? String) ?? ""
        let token = (info["FacebookClientToken"] as? String) ?? ""
        return !appId.isEmpty && !token.isEmpty && !token.hasPrefix("$(")
    }

    private static func trackingStatus() -> String {
        switch ATTrackingManager.trackingAuthorizationStatus {
        case .authorized: return "authorized"
        case .denied: return "denied"
        case .restricted: return "restricted"
        default: return "notDetermined"
        }
    }

    private static func startIfAllowed() {
        guard !started, configured, ATTrackingManager.trackingAuthorizationStatus == .authorized else { return }
        started = true
        DispatchQueue.main.async {
            Settings.shared.isAutoLogAppEventsEnabled = true
            Settings.shared.isAdvertiserIDCollectionEnabled = true
            ApplicationDelegate.shared.application(UIApplication.shared, didFinishLaunchingWithOptions: nil)
            AppEvents.shared.activateApp()
        }
    }

    override public func load() {
        Self.startIfAllowed()
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            // Someone may have switched tracking on in iOS Settings since the last launch.
            Self.startIfAllowed()
            if Self.started { AppEvents.shared.activateApp() }
        }
    }

    private func describe() -> JSObject {
        ["status": Self.trackingStatus(), "active": Self.started, "configured": Self.configured]
    }

    @objc func status(_ call: CAPPluginCall) {
        call.resolve(describe())
    }

    @objc func requestTracking(_ call: CAPPluginCall) {
        guard Self.configured, ATTrackingManager.trackingAuthorizationStatus == .notDetermined else {
            Self.startIfAllowed()
            call.resolve(describe())
            return
        }
        DispatchQueue.main.async {
            // iOS only shows the prompt while the app is active.
            ATTrackingManager.requestTrackingAuthorization { _ in
                Self.startIfAllowed()
                call.resolve(self.describe())
            }
        }
    }

    @objc func logEvent(_ call: CAPPluginCall) {
        guard Self.started, let name = call.getString("name"), !name.isEmpty else {
            call.resolve(["logged": false])
            return
        }
        var parameters: [AppEvents.ParameterName: Any] = [:]
        for (key, value) in call.getObject("params") ?? [:] {
            if let text = value as? String { parameters[AppEvents.ParameterName(key)] = text }
            else if let number = value as? NSNumber { parameters[AppEvents.ParameterName(key)] = number }
        }
        DispatchQueue.main.async {
            AppEvents.shared.logEvent(AppEvents.Name(name), parameters: parameters)
            call.resolve(["logged": true])
        }
    }
}
