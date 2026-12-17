# App Fair — Privacy Policy

_Last updated 2026-12-17_

App Fair lets you browse App Index, AltStore and F-Droid catalogs. It has no sign-in,
advertising, analytics or crash-reporting service. On iOS the marketplace uses a random
device identifier to authorize and classify downloads.

## Catalogs and downloads

By default, App Fair uses the App Fair App Index on iOS and the App Fair F-Droid repository
on Android. You can add other catalogs. The app requests indexes from enabled catalogs,
images from the hosts listed in them and packages when you choose to install or update apps.
These hosts and their service providers can see ordinary network information such as your
IP address, the request time and the requested file. Other catalog operators have their own
privacy policies.

App Fair stores catalog contents, preferences and local install history on the device.
The marketplace server also keeps the records described below.

## Android installations

App Fair downloads the APK, compares its checksum with the catalog value when supplied
and hands it to Android’s system installer for confirmation.

## iOS installations

App Fair uses MarketplaceKit. When you request an installation or update, App Fair sends
the app and version identifiers, package URL, platform and operating system version to
`api.appfair.cloud`. It also sends a random identifier created on your device. App Fair
stores it in the device keychain, where it can persist across reinstallations. App Fair
does not sync it to your other devices or ask you to provide an Apple Account or email.
Background updates can also use this identifier.

The marketplace records the identifier, app ID and time of the first download authorization
to distinguish downloads from redownloads. An authorization can be recorded even if you cancel
before installation finishes. The licensing service keeps license IDs, app and package asset
identifiers and issuance times to handle renewals. Removing the app does not erase these
server records. Cloudflare hosts the marketplace services and serves packages from GitHub
release assets. Apple handles system installation and eligibility. See the
[App Fair service privacy policy](https://appfair.org/privacy/) for retention and contact options.

## Permissions

- **Internet** — to fetch catalog indexes, images, and app packages from the catalogs you add.
- **Install packages** (`REQUEST_INSTALL_PACKAGES`) — to hand a downloaded package to Android's
  installer for your confirmation.
- **Query installed packages** (`QUERY_ALL_PACKAGES`) — to tell whether a catalog app is already
  installed and whether an update is available, so it can show "Install" versus "Update".

## Children

App Fair is not directed to children.

## Contact

For privacy questions or requests, contact [privacy@appfair.net](mailto:privacy@appfair.net).
