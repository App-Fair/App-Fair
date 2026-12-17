#!/usr/bin/env python3
"""Sign the Day release artifact for App Store Connect, including its ExtensionKit target."""
import base64
import datetime
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import secrets
import subprocess
import sys
import tempfile
import zipfile

TEAM = "25KG25YA3R"
APP = "org.appfair.AppFair"
GROUP = "com.apple.security.application-groups"
MARKET = "com.apple.developer.marketplace.app-installation"


def check(condition, message):
    if not condition:
        raise SystemExit(message)


def run(*args):
    # Do not include command lines (keychain passwords) in exceptions.
    result = subprocess.run(args, stdout=subprocess.PIPE)
    check(result.returncode == 0, f"{args[0]} failed ({result.returncode})")
    return result.stdout


def unpack(ipa, root, tag):
    check(re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", tag), "Expected a stable release tag")
    with zipfile.ZipFile(ipa) as archive:
        for info in archive.infolist():
            path = Path(info.filename)
            check(not path.is_absolute() and ".." not in path.parts and
                  (info.external_attr >> 28) != 10, "Unsafe IPA entry")
    run("ditto", "-xk", ipa, root)
    app, = (root / "Payload").glob("*.app")
    extension, = app.rglob("*.appex")
    check(extension == app / "Extensions/MarketplaceExtension.appex", "Missing MarketplaceExtension")
    build = None
    for target, identifier in [(app, APP), (extension, APP + ".MarketplaceExtension")]:
        info = plistlib.loads((target / "Info.plist").read_bytes())
        check(info["CFBundleIdentifier"] == identifier and info["CFBundleShortVersionString"] == tag[1:]
              and "iPhoneOS" in info["CFBundleSupportedPlatforms"], "Unexpected bundle, platform or tag")
        check(re.fullmatch(r"[0-9]+", info["CFBundleVersion"]), "Expected integer Day build number")
        check(build is None or build == info["CFBundleVersion"], "Extension build mismatch")
        build = info["CFBundleVersion"]
        if target == app:
            check(info.get("MKSellsDigitalGoods") is False, "Verify digital goods declaration")
            check(info.get("ITSAppUsesNonExemptEncryption") is False,
                  "Verify the iOS export compliance declaration before signing")
        else:
            check(info["EXAppExtensionAttributes"]["EXExtensionPointIdentifier"] ==
                  "com.apple.marketplace.extension", "Wrong extension point")
    return app, extension, build


def provision(target, variable, identity, root):
    path = target / "embedded.mobileprovision"
    path.write_bytes(base64.b64decode(os.environ[variable], validate=True))
    profile = plistlib.loads(run("security", "cms", "-D", "-i", path))
    grants = profile["Entitlements"]
    check(profile["ExpirationDate"] > datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
          and "ProvisionedDevices" not in profile and not profile.get("ProvisionsAllDevices")
          and not grants.get("get-task-allow") and grants.get("beta-reports-active"),
          f"{target.name} requires a current App Store profile")
    check(any(hashlib.sha1(cert).hexdigest().upper() == identity for cert in profile["DeveloperCertificates"]),
          "Distribution certificate not in profile")
    identifier = plistlib.loads((target / "Info.plist").read_bytes())["CFBundleIdentifier"]
    required = {"application-identifier": TEAM + "." + identifier,
                "com.apple.developer.team-identifier": TEAM, GROUP: ["group." + APP],
                "beta-reports-active": True, "get-task-allow": False}
    if identifier == APP:
        required[MARKET] = True
    check(all(grants.get(key) == value for key, value in required.items()), "Wrong profile or missing entitlement")
    ent = root / (target.name + ".plist")
    ent.write_bytes(plistlib.dumps(required))
    return ent, required


def sign(ipa, output, tag):
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        app, extension, build = unpack(ipa, root, tag)
        p12 = root / "signer.p12"
        p12.write_bytes(base64.b64decode(os.environ["DAY_APPLE_CERT_P12"], validate=True))
        keychain = root / "signing.keychain-db"
        password = secrets.token_hex(24)
        run("security", "create-keychain", "-p", password, keychain)
        try:
            run("security", "unlock-keychain", "-p", password, keychain)
            run("security", "import", p12, "-k", keychain, "-P", os.environ["DAY_APPLE_CERT_PASSWORD"],
                "-T", "/usr/bin/codesign")
            run("security", "set-key-partition-list", "-S", "apple-tool:,apple:", "-s", "-k", password, keychain)
            identities = run("security", "find-identity", "-v", "-p", "codesigning", keychain).decode()
            identity, = re.findall(r'([A-F0-9]{40}) "(?:Apple Distribution|iPhone Distribution):[^"]*\(' + TEAM + r'\)"', identities)
            command = ["codesign", "--force", "--sign", identity, "--keychain", keychain, "--timestamp=none"]
            for bundle, variable in [(extension, "MARKETPLACE_EXTENSION_PROFILE_B64"), (app, "DAY_IOS_PROFILE_B64")]:
                ent, expected = provision(bundle, variable, identity, root)
                for pattern in ("*.dylib", "*.framework"):
                    for library in (bundle / "Frameworks").glob(pattern):
                        run(*command, library)
                run(*command, "--entitlements", ent, bundle)
                # Recent SDKs emit DER-only entitlements. Ask Security.framework to
                # evaluate them instead of assuming codesign can extract XML.
                rules = [f'entitlement["application-identifier"] = "{expected["application-identifier"]}"',
                         f'entitlement["{GROUP}"] = "group.{APP}"', '!entitlement["get-task-allow"]']
                if bundle == app:
                    rules.append(f'entitlement["{MARKET}"]')
                run("codesign", "--verify", "--strict", "-R", "=" + " and ".join(rules), bundle)
            run("codesign", "--verify", "--strict", "--deep", app)
            run("ditto", "-ck", "--norsrc", "--keepParent", app.parent, output)
            output.with_suffix(".json").write_text(json.dumps({"version": tag[1:], "build": build}))
            print(f"Signed {APP} {tag} ({build}) with MarketplaceExtension")
        finally:
            run("security", "delete-keychain", keychain)


if __name__ == "__main__":
    sign(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
