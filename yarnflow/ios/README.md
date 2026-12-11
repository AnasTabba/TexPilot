# Yarnflow native iOS app

A separate SwiftUI application, not a web view. Requires Xcode and an Apple Silicon Mac.

```sh
./yarnflow/ios/scripts/build.sh
xcrun simctl boot 4166467C-9C8F-434D-B0F7-932A7BCC428A
xcrun simctl install booted yarnflow/ios/build/Yarnflow.app
xcrun simctl launch booted com.texpilot.yarnflow
open -a Simulator
```

Open local workspace connects to the development API at `http://127.0.0.1:8788`.
Explore design review is an explicitly separate in-memory workspace. Review mode
never writes to the connected ledger. Server failures never substitute sample data.

Includes login, sidebar, overview, inventory, materials, production, dispatch,
quality, scanner, activity, reports, people, settings, and help/privacy. Stock forms
validate and offer review before saving. Dispatch requires QC approval. Native
camera capture is device-only; Photos picker and label entry work in the simulator.
The model endpoint is configured separately and does not invent inspection results.

The native app uses Dynamic Type, semantic colors, native controls, safe-area
layout, reduced-motion support, and 44-point minimum controls. Physical-device,
VoiceOver, largest Dynamic Type, landscape, and camera acceptance remain to be
completed. This build script produces a simulator app. Device signing and App Store
packaging are separate work. Hosted native authentication is not configured;
local development login is explicitly labeled. Hosted web authentication remains
with the existing account provider.

Debug-only review launch: `xcrun simctl launch booted com.texpilot.yarnflow --review`.
Review a page directly: append `--page inventory` (or any AppPage raw value).

## Matching the web split (Factory + Scanner)

Not done; the Swift code is unchanged. The web app is now two entries (`/` Factory, `/scan` TexPilot Scanner)
that share one PIN session. A matching native split needs:

1. **Second app target** `TexPilot` in `Yarnflow.xcodeproj` (own bundle id, icon, display name) next to
   `Yarnflow`. Both sign with the same Apple team; sharing the PIN session across apps needs a shared
   Keychain access group (or the user signs in twice, which is the cheap option).
2. **Move the scanner code** out of the Factory target: `NativeScanner` (`Workflows.swift`), the `.scanner` page in `AppPage` (`Models.swift`), the
   "Scan fabric" button on Overview and `ScannerOutcomeArtwork.swift` go to a `Scanner/` group in the new target. The `QCClient` network code that calls `/api/v1/*`
   (model check, scan, spec) becomes a small shared Swift package used by both targets, so Factory keeps
   the inspection attach-scan hook and Incoming QC without importing scanner screens.
3. **Remove** the `.scanner` page and the Overview button from the Factory app; keep "Scan batch label" (barcode) and attach-scan.
4. **Scanner app shell**: sign-in (name + PIN), Fabric / Yarn count modes, the same "Waking the scanner,
   this can take up to a minute" state (call `/api/v1/model` on launch, 120 s timeout), No fabric found,
   result with fault heat map, sign out. Copy and Urdu strings move to the target's own
   `Localizable.xcstrings`.
5. **Tests**: split `QCWorkflowTests` UI tests per target; add a boundary check that the Scanner target
   does not import Factory sources.

Estimate: 2 to 3 days with a Mac and a device, mostly project plumbing and the shared Keychain choice.
