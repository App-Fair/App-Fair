# App Fair

App Fair is an open app store for free and open source software. It is written in Rust with [Day](https://daybrite.dev).

It reads three catalog formats: [App Index](https://appfair.org/schemas/appindex/) (its own, and
the primary one), F-Droid's Index V2, and AltStore sources.

- **Android**: it downloads, verifies, installs and updates APKs through Android's system
  installer.
- **iOS**: it is an alternative app marketplace (the EU, Japan, and Brazil). It installs, updates,
  opens and deletes apps through Apple's MarketplaceKit (`marketplace/`, `src/market.rs`), with a
  marketplace extension for automatic updates (`platform/ios/MarketplaceExtension/`). The server
  side and the steps for going live are in [docs/marketplace-server.md](docs/marketplace-server.md).

## Build and run

```sh
cargo install day-cli
day launch -t android-material
day launch -t ios-uikit
```

`APP_FAIR_MOCK=1` runs against a bundled offline catalog, and `APP_FAIR_MARKETPLACE=https://…`
points an iOS build at a staging marketplace server.

## Release dependency policy

Tagged App Fair releases use external Rust dependencies from crates.io and a checked-in
`Cargo.lock`. First-party crates within this repository remain workspace/path dependencies.
Pull requests, branch pushes, and release tags validate the committed lock with
`cargo metadata --locked` and use the matching published Day CLI. Dependabot's two daily
groups update this lock. Nightly CI checks the latest compatible published Day crates.
Select **day-main** on a manual branch run to test the Day main branch.

Prepare the release lock in a clean checkout without machine-local `.cargo` patches, run the
app's tests against that crates.io graph, and include the validated lock in the release commit
before tagging. Missing published dependencies must be released first; a Git fallback is not
permitted. After local patched development, regenerate/validate the crates.io lock in isolation
so the release does not inherit machine-local sources. App Fair submission rebuilds use the
same pinned lock and CLI. Committing or pushing still requires the maintainer's permission.

## Resource license

Original artwork and other app-owned resources, including translations, icons, audio, and data, are licensed under [Creative Commons Attribution-ShareAlike 4.0 International](https://creativecommons.org/licenses/by-sa/4.0/) (`CC-BY-SA-4.0`). Third-party resources retain their own licenses and attribution.
