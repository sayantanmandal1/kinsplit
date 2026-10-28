# Native screenshot drafts

These are real Android emulator captures, not browser images or resized phone
screens. All data is fictional and was seeded into an isolated local database.
No live accounts, payments or production records were used.

| Folder | Virtual device | Native PNG dimensions | Count |
| --- | --- | --- | --- |
| [Phone](draft/phone/) | Pixel 2, Android 16 | 1080 x 1920 | 4 |
| [7-inch tablet](draft/tablet-7-inch/) | Nexus 7 profile, Android 16 | 1200 x 1920 | 4 |
| [10-inch tablet](draft/tablet-10-inch/) | Nexus 10 profile, Android 16 | 2560 x 1600 | 4 |
| [Desktop](draft/desktop/) | Android desktop system image, Android 14 | 1920 x 1080 | 4 |

Each set shows:

1. Trip overview: INR 75,600 expenses and INR 20,000 advances kept separate.
2. Family membership and balances.
3. Category insights, budget and suggested settlements.
4. An unsaved INR 10,000 expense preview with a 4:2:3 split; one family excluded.

The phone set has the exact 9:16 promotional format. Desktop is 16:9.
Tablet sets retain their actual 16:10/10:16 device aspect ratios and exceed the
1080-pixel minimum on both sides; do not assume every promotional placement
accepts those aspect ratios. Four screenshots do not guarantee promotion.

## Approval status

**Drafts, not an assertion of signed production acceptance.** Captures use a
debug-signed, self-contained native test build with release JavaScript and no
development overlays. Before store submission, compare with the signed release
build, recheck readability and cropping, and recapture any changed UI.

Each folder contains a capture manifest recording dimensions, source commit and
Android version. Phone/tablet captures use source `ea9a5c3`; desktop uses
`8e0e79a`, which removes the portrait-only restriction that caused desktop
letterboxing. Rotation and window resizing still require final signed-device
acceptance, and these four configurations do not prove every possible screen.

Android XR assets are **not supplied**. No XR validation or compatibility claim
has been completed; do not upload tablet/desktop captures into the XR section.
That section requires genuine XR captures, 8:5, minimum 1920 x 1200.

## Recapturing

Use the isolated E2E API at `127.0.0.1:3101` and its inbox at port `3102`. Configure
it explicitly with a disposable local PostgreSQL database, never the ignored
hosted backend environment. Start it with `scripts/e2e-server.mts`, then seed
the fictional trip:

```powershell
node scripts\seed-store-captures.mjs
```

The seeder writes local-only fixture login details under ignored `.tools`.
Set `ANDROID_HOME` to your SDK and `KINSPLIT_CAPTURE_SOURCE_COMMIT` to the full
source commit of the installed APK, then run from the repository root:

```powershell
node scripts\capture-store-android.mjs emulator-5554 mobile\store\screenshots\draft\phone
```

This clears KinSplit's data on the specified emulator. Never use a physical
customer device or production account. Select the actual hardware profile for
each device class; do not stretch PNG files into another device category.

For the API 34 desktop image, use the medium desktop profile at 1920 x 1080,
160 dpi, with a hardware keyboard, and set `KINSPLIT_CAPTURE_DESKTOP=true`.
The helper operates the native maximize control and checks that it expanded the
window. It does not force Android to ignore an app orientation restriction.
