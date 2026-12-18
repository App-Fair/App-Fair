"""Synthetic macOS command responses. No keychains, certificates or network required."""
import base64
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import sign


class SigningTests(unittest.TestCase):
    fingerprint = "AB" * 20
    valid = f'  1) {fingerprint} "iPhone Distribution: Fixture ({sign.TEAM})"\n'.encode()
    original = ["/Users/runner/Login Keychain.keychain-db", "/tmp/other.keychain-db"]

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.keychain = self.root.resolve() / "signing.keychain-db"
        self.search = ["security", "list-keychains", "-d", "user", "-s"]
        self.commands = []
        self.imported = self.visible = self.valid
        env = patch.dict(os.environ, DAY_APPLE_CERT_P12=base64.b64encode(b"fixture").decode(),
                         DAY_APPLE_CERT_PASSWORD="fixture")
        env.start()
        self.addCleanup(env.stop)
        runner = patch.object(sign, "run", self.run_command)
        runner.start()
        self.addCleanup(runner.stop)

    def run_command(self, *args):
        self.commands.append(list(args))
        if list(args) == self.search[:-1]:
            return "".join(f'    "{path}"\n' for path in self.original).encode()
        if args[1] == "find-identity":
            return self.imported if args[-1] == self.keychain else self.visible
        return b""

    def assert_clean(self):
        self.assertFalse((self.root / "signer.p12").exists())
        self.assertEqual(self.commands[-2:], [
            self.search + self.original, ["security", "delete-keychain", self.keychain]])

    def test_register_before_lookup_and_restore_after_failure(self):
        with self.assertRaisesRegex(RuntimeError, "signing failed"):
            with sign.signing_identity(self.root) as fingerprint:
                self.assertEqual(fingerprint, self.fingerprint)
                self.assertFalse((self.root / "signer.p12").exists())
                find = ["security", "find-identity", "-v", "-p", "codesigning"]
                self.assertEqual(self.commands[-3:], [
                    self.search + [self.keychain, *self.original], find + [self.keychain], find])
                raise RuntimeError("signing failed")
        self.assert_clean()

    def test_local_identity_must_be_visible_to_normal_lookup(self):
        self.visible = self.valid.replace(b"AB", b"CD")
        with self.assertRaisesRegex(SystemExit, "search list"):
            with sign.signing_identity(self.root):
                self.fail("An unrelated identity must not be used")
        self.assert_clean()

    def test_ambiguous_or_wrong_team(self):
        for self.imported in (self.valid * 2, self.valid.replace(sign.TEAM.encode(), b"OTHERTEAM0")):
            with self.assertRaisesRegex(SystemExit, "Expected one valid"):
                with sign.signing_identity(self.root):
                    self.fail("Expected an unambiguous team match")
            self.assert_clean()

    def test_import_failure(self):
        def fail_import(*args):
            if args[1] == "import":
                raise SystemExit("bad certificate")
            return self.run_command(*args)

        with patch.object(sign, "run", fail_import), self.assertRaisesRegex(SystemExit, "bad certificate"):
            with sign.signing_identity(self.root):
                self.fail("Import failed")
        self.assert_clean()

    def test_signs_extension_then_app_by_exact_fingerprint(self):
        app = self.root / "AppFair.app"
        ext = app / "Extensions/MarketplaceExtension.appex"
        grants = {"application-identifier": "fixture"}
        with patch.object(sign, "unpack", return_value=(app, ext, "6")), \
             patch.object(sign, "provision", return_value=("entitlements.plist", grants)):
            sign.sign(self.root / "fixture.ipa", self.root / "signed.ipa", "v1.0.4")
        signing = [cmd for cmd in self.commands if "--sign" in cmd]
        self.assertEqual([cmd[-1] for cmd in signing], [ext, app])
        for cmd in signing:
            self.assertNotIn("--keychain", cmd)
            self.assertEqual(cmd[cmd.index("--sign") + 1], self.fingerprint)
        checks = [cmd for cmd in self.commands if "-R" in cmd]
        self.assertEqual([cmd[-1] for cmd in checks], [ext, app])
        for cmd in checks:
            self.assertIn(f'certificate leaf = H"{self.fingerprint}"', cmd[-2])
