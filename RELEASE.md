# App Fair releases

## iOS marketplace notarization

A stable `vX.Y.Z` push to App-Fair/App-Fair triggers the existing Day release build, then the
`ios-notarization` job in [.github/workflows/ci.yml](.github/workflows/ci.yml). Increment the Day
build number and package version together. The existing v1.0.2 tag already uses build 4.
The job checks both targets against the tag and signs the MarketplaceKit extension before the
host app. It reads the unsigned IPA and screenshots from the same workflow run.

Day-Showcase and App Fair both build with `dayapp.yml`. Day 0.8.4 supports
`day sign apply --extension-profile MarketplaceExtension=<file>`, but the shared iOS signing
action passes only the host profile. App Fair's tag-restricted job supplies the second profile
and checks the App Group on both targets and the marketplace entitlement on the host. Like
the shared signer, it registers an ephemeral keychain before signing. It checks that the
imported identity is visible in the normal search list and verifies the leaf certificate
on both signatures before restoring the original list.

Apple’s [notarization review](https://developer.apple.com/help/app-store-connect/managing-alternative-distribution/submit-for-notarization/)
uses the iOS marketplace record `6480579814`, bundle `org.appfair.AppFair`. The first release
can rename the empty 0.0.1 draft. Each new version sets `NOTARIZATION` and `AFTER_APPROVAL`.
The workflow uploads through altool, waits for the exact build to process, seeds missing
English screenshots and listing fields and checks the selected build and review type again.
It refuses mixed submissions. A rerun can reuse a processed build or a matching review.
Apple decides whether to approve the version. Watch its state in
[App Store Connect](https://appstoreconnect.apple.com/apps/6480579814/distribution/ios/version/inflight).

On 2026-12-17 Apple calculated a 4+ rating for App Fair. The review contact is recorded on
the initial draft. Review the answers again if features or content change.

The iOS host declares `ITSAppUsesNonExemptEncryption=false`. HTTPS uses URLSession
and SHA-256 verifies file integrity. The server-side token signer is outside the shipped
iOS dependency graph. Reassess the [encryption declaration](https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations)
when changing encryption, networking or dependencies. CI checks the packaged plist before signing.

Before submission, verify that the website, privacy policy
and screenshots describe the shipped marketplace. The Android metadata in `store/storefront.toml`
is excluded from the iOS upload. After approval, obtain the marketplace’s own package separately.
Apple sends automatic events for participating apps only.

The `ios-notarization` GitHub environment is restricted to tags matching `v*.*.*`. Limit who can
create these tags. The signing step reads `DAY_APPLE_CERT_P12`, `DAY_APPLE_CERT_PASSWORD`,
`DAY_IOS_PROFILE_B64` and `MARKETPLACE_EXTENSION_PROFILE_B64`. The submission step reads
`DAY_ASC_KEY_ID`, `DAY_ASC_ISSUER` and `DAY_ASC_KEY_B64`. Renew the certificate and both
profiles before 2027-09-07. Verify changes with `node --test .github/ios/submit.test.mjs`.
Run the keychain regression tests with `python3 -m unittest discover -s .github/ios -v`.

### Recovering a release after a signing failure

A GitHub rerun checks out the original tag's signing script. For a correction made after
tagging, use the reviewed signer with the original run's `dist-ios-uikit` artifact in a
private temporary directory on a trusted Mac. Verify the artifact against the release digest,
the app and extension versions against the tag, and the build number against the tagged
`Day.toml`. Supply the four signing secrets only for the signing step. The signer writes
`signed.ipa` and `signed.json` together. Verify both bundles before submitting.

Check the existing version, review type and builds in App Store Connect first. The submission
script can reuse an existing matching build, so verify its provenance before proceeding.
For an authorized submission, run the reviewed `submit.mjs` from the private directory with the
original `GITHUB_REF_NAME` and the three App Store Connect credentials. Provide the original
screenshot artifacts under `shots/` for any missing display sizes. This step uploads and
submits for review. The normal Day `ios release` lane does not enforce the per-version
`NOTARIZATION` choice. If issuing a new tag instead, reconcile any earlier editable draft
first. The script only renames the original `0.0.1` placeholder automatically.

## Android release and Google Play review notes

The v1.0.3 tag produced development-signed artifacts and never published a release.
Before tagging v1.0.4, confirm `daybrite/actions@v1` includes the `android-certificate-sha256`
workflow input and the `verify-android` action.

Release tags forward the repository secrets `DAY_ANDROID_KEYSTORE_B64`, `DAY_ANDROID_KEY_ALIAS`,
`DAY_KS_PASS` and `DAY_KEY_PASS` by name. Preflight must select `sign_targets=android-material`.
The signing job verifies the APK and AAB against the App Fair publisher certificate
(`082e7b25ea1120bfb1b5e72a15dd359a5300b7b7d44297271ee0c870285bff38`) before uploading
either signed artifact. A failed check blocks the GitHub release and iOS submission.
Development builds use a different certificate. Play upload is disabled.

## Build a signed release

```sh
export DAY_ANDROID_KEYSTORE=/path/to/keystore.jks \
       DAY_ANDROID_KEY_ALIAS=app \
       DAY_KS_PASS=…  DAY_KEY_PASS=…          # from the keystore's properties file
day sign --check                              # expect: android: ok (release signing ready)
day pack -t android-material                  # → build/day/dist/app-fair-<version>-android-material.{apk,aab}
```

The Android and iOS build projects are generated by Day under `build/`. App Fair keeps three
inputs of its own: its blue Material palette (`platform/android/res/`, applied through
`[android] resource-overlays` in `Day.toml`), the iOS build settings and plist
(`platform/ios/`), and the installer bridge (`android/java/`).

## Store listing & submission (fastlane)

`store/storefront.toml` holds the listing for both stores in English and French: name, subtitle,
descriptions, keywords, release notes, URLs, and the reviewer notes. `day store stage` turns it
into the layouts `fastlane supply` and `fastlane deliver` expect, with their Fastfiles, under
`build/day/store/<target>/`. The Play upload reads the service-account key from
`SUPPLY_JSON_KEY`, which points outside the checkout.

The listing screenshots come from `dayscript/walkthrough.yaml`, which CI runs per target and
locale against the bundled offline catalog. `store/feature-graphic.svg` is the source of the
1024×500 Play feature graphic, which is uploaded in the Play Console.

Google has no API to create a new app listing, so the app must be created once in the Play Console
for `org.appfair.AppFair` before `supply` can validate or upload against it.

## ⚠️ App-review risks — read before submitting

### 1. App Fair is a third-party app store that installs other apps — the biggest risk
App Fair downloads APKs from F-Droid catalogs and installs them. Google Play heavily restricts apps
that **distribute or install other apps** (Developer Program Policy: *Device and Network Abuse* →
"apps that install other apps"). Historically, alternative app stores and F-Droid clients are
routinely rejected from Google Play (F-Droid itself is not distributed on Play for this reason).
**This may block approval regardless of everything else below.** It cannot be "fixed" in code.

What already works in App Fair's favor (keep it this way, and cite it in the review notes):
- It installs **only** through Android's standard `PackageInstaller`, which shows the system's own
  confirmation dialog for **every** install — no silent/background installs.
- It installs **only** from catalogs the user explicitly adds, over HTTPS, and **verifies each APK
  against the catalog's published SHA-256** before installing.
- It ships no bundled payloads and downloads no executable code for itself.

Recommended paths: (a) submit to a **closed testing track** first and be ready to justify the store
functionality to review; (b) plan for likely rejection on production and keep **F-Droid / direct
APK / the `.aab` on GitHub Releases** as the primary distribution; (c) if you pursue Play, expect to
complete the store/installer declarations below and possibly an appeal.

### 2. `REQUEST_INSTALL_PACKAGES` — requires a Play Console declaration
Used to hand a downloaded APK to the system installer. Play requires a **permission declaration**
justifying it; "app store / app installer" is a recognized use case but is reviewed. **Action:**
declare it in Play Console → App content → *Sensitive app permissions*.

### 3. `QUERY_ALL_PACKAGES` — sensitive permission, requires a declaration and is narrowly allowed
Used to show *Install* vs *Update* and to detect already-installed apps. Google restricts this to a
short list of use cases (an app store/launcher/device-management app "that needs awareness of all
apps" can qualify) and rejects apps that don't. **Action:** either (a) declare it as an app store in
Play Console and justify it, or (b) reduce scope — App Fair could instead check only the specific
packages it shows using a `<queries>` element (per-package `<package>` entries or intent filters)
and `getPackageInfo`, avoiding `QUERY_ALL_PACKAGES` entirely. Option (b) is the safer path if
feasible for the catalog sizes involved; it removes one whole review surface.

### 4. Required Play Console items that are not code (must be completed in the console)
- **Privacy policy URL** — required. `PRIVACY.md` is written; verify the public policy and enter its URL in Play Console.
- **Data safety form** — review the shipped Android app and catalog traffic before completing the form.
- **Content rating** questionnaire, **Target audience** (not directed at children), **App category**
  (Tools / or Libraries & Demo), **contact email**, and a **store contact website**.
- **Play App Signing** — enroll; the `keystore.jks` here becomes your **upload key** (Google holds
  the app signing key). Keep the upload key safe.
- **First release / new accounts** — new personal developer accounts must run **closed testing with
  ≥12 testers for 14 days** before production access. Use the `internal` track for your own testing.

### 5. Smaller items
- Signing cert DN is generic (`CN=App, OU=Unknown, …`). Cosmetic; fine for an upload key.
- Store screenshots are honest device captures (1080×2400, 20:9) and include the emulator status
  bar — acceptable, but you may want cleaner captures. If the upload flags the aspect ratio (Play
  historically capped phone screenshots at 2:1), pad them to 1200×2400.
- Target SDK 37 / min SDK 24 meet Play's current requirements; the `.apk` passes 16 KB
  page-alignment (`day pack` runs `zipalign`), which Android 15+ devices require.
- Confirm the "App Fair" name/trademark is clear for your account (these keys belong to the App Fair
  project, so this should be fine).
