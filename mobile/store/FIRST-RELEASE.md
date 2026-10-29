# First Android release: beginner walkthrough

This builds files for testing and manual upload. It does **not** publish your app.
Keep `PLAY_PUBLISH_ENABLED` disabled until closed testing and production approval
are complete. No Google service-account key or Expo account is needed for this
build-only workflow.

## 1. Create your upload key once

Skip this step if you already have an upload key or have uploaded an AAB. Reuse
that identity instead.

Open a **PowerShell terminal on your own computer**, not a shared terminal or a
screen-sharing session. Java's `keytool` is already installed on this development
computer.

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\KinSplit-signing"
keytool -genkeypair -v -storetype JKS -keystore "$env:USERPROFILE\KinSplit-signing\kinsplit-upload.jks" -alias upload -keyalg RSA -keysize 2048 -validity 10000
```

Follow the prompts:

1. Choose a long, unique keystore password and save it in your password manager.
   The terminal will not display it while you type.
2. Enter accurate certificate identity details when asked. These are certificate
   metadata, not your Play Console login.
3. Confirm the details.
4. If asked for the key password, press Enter to use the same password as the
   keystore. This simplifies the first setup.

Keep the resulting file outside the repository. Back it up in a secure, encrypted
location, along with its alias (`upload`) and passwords. Never email it, paste it
into chat, upload it as a GitHub artifact, or commit it.

Google Play App Signing will manage a separate **app signing key** for store
installs. This file is your **upload key**, which proves an upload is yours.

## 2. Add private GitHub build settings

Open your repository in GitHub:

**Settings -> Secrets and variables -> Actions**.
The build-only workflow uses repository settings, so it does not depend on paid
private-repository environment-secret support. Restrict who can push code or
edit workflows, and run this workflow only from trusted `main`.

On the **Variables** tab, add these **repository variables**:

| Name | Value |
| --- | --- |
| `PUBLIC_API_URL` | `https://kinsplit-api.vercel.app` |
| `PUBLIC_WEB_URL` | `https://kinsplit-web.vercel.app` |

On the **Secrets** tab, add these **repository secrets** (not variables):

| Name | Value |
| --- | --- |
| `ANDROID_KEY_ALIAS` | `upload` |
| `ANDROID_KEYSTORE_PASSWORD` | Your keystore password |
| `ANDROID_KEY_PASSWORD` | Your key password; same as above if you pressed Enter |
| `ANDROID_KEYSTORE_BASE64` | Encoded contents of the upload key, as below |

To copy the encoded key directly to your clipboard without printing it:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:USERPROFILE\KinSplit-signing\kinsplit-upload.jks")) | Set-Clipboard
```

Paste into the `ANDROID_KEYSTORE_BASE64` secret value and save. Clear the
clipboard afterwards:

```powershell
Set-Clipboard -Value ""
```

Base64 is **not encryption**. Treat this value exactly like the private key.
Avoid clipboard-history/sync tools while doing this.

Do **not** set `PLAY_PUBLISH_ENABLED=true`. Do **not** create or provide
`PLAY_SERVICE_ACCOUNT_JSON` yet; it is unnecessary for manual upload.

## 3. Run the build

Open **Actions -> Build signed Android bundle (no publishing) -> Run workflow**.

- Branch: `main`.
- Version code: `1` for the first upload, provided no version has been uploaded.
- App version: `1.0.0`.

Wait for the build to complete successfully. Open that run, scroll to
**Artifacts**, and download `signed-android-1`. Extract the ZIP:

- `app-release.aab`: upload this file to Google Play.
- `app-release.apk`: install this file on a test phone/emulator for local testing.

The files may be in nested `bundle/release` and `apk/release` folders.
An AAB is not directly installable. Do not upload the debug APK from the separate
verification workflow.

The workflow checks that the private key can be unlocked before installing
dependencies or compiling. If it reports "Cannot unlock the Android upload private
key" (or an older build reports "Cannot recover key"), re-enter the four signing
secrets from the same original keystore. Copy only each value, without its label,
quotes or extra whitespace. The key password may differ from the keystore
password. Do not generate a new key to fix a password-copying error.

Each **new Play upload** needs a higher, unused version code. Use `2`, `3`, etc.
for further manual releases, staying below `100000`. Do not upload different
builds under the same code. Automated production releases reserve codes above
`100000`. Changing only the user-visible version does not satisfy this rule.

The local APK uses the upload key. Play-delivered installs use Google's app
signing key, so testing updates from local APK to Play can require uninstalling
the local copy. Test actual update continuity between two Play-delivered releases.

## 4. Validate before requesting closed-test review

Install the signed APK or distribute it through Play internal testing. Verify
real email delivery, registration, verification, login, reset, invitations,
weighted expenses, advance confirmation, exports, offline relaunch, deletion and
sharing. Test both supported themes and large-screen layouts.

Use fictional trip data for screenshots. Capture the native app, not the
website. Emulator screenshots are valid captures; a phone image enlarged or
stretched into a tablet/desktop image is not.

For promotional screenshot formats, use at least four actual captures:

| Device section | Capture target |
| --- | --- |
| Phone | 1080 x 1920 portrait |
| 7-inch tablet | 1920 x 1080 landscape or 1080 x 1920 portrait |
| 10-inch tablet | 1920 x 1080 landscape or 1080 x 1920 portrait |
| Desktop/Chromebook | Actual Android large-window captures, 1920 x 1080 |
| Android XR | Only after XR testing; 8:5, minimum 1920 x 1200 |

These are output pixel sizes, not proof of device class. Use separate virtual
device profiles/window configurations and verify the actual layout. KinSplit
allows device rotation and desktop window resizing; validate landscape and
windowed behavior on the final signed build before claiming optimization.

The four-screenshot promotion recommendation is not a requirement to populate
every device section. Do not claim desktop or XR compatibility without testing.
Unfilled optional device sections do not replace the required phone assets.
See [Google's current screenshot guidance](https://support.google.com/googleplay/android-developer/answer/9866151).

## 5. Upload to closed testing

In Play Console, open **Testing -> Closed testing**:

1. Configure the track, countries and tester email list or Google Group.
2. Create a release. Enroll in Play App Signing when prompted; Google's generated
   app signing key is the normal choice for a new Play-only app.
3. Upload `app-release.aab`. Add accurate release notes.
4. Resolve Console errors and provide working app-review access instructions.
5. Submit for review. After approval, share the opt-in link with testers.

Your Console currently requires at least **12 opted-in testers continuously for
14 days**. Adding email addresses is not opting in. Collect genuine feedback,
fix problems and apply for production access after meeting the requirement.
Approval is not automatic.

Final production automation and the Play service account come later.
The production publish workflow uses its separate `google-play-production`
environment; review its protection and private-repository plan support before
enabling it. The manual build-only workflow never uses that publishing job.
