// App Fair's iOS marketplace release. All App Store Connect requests are scoped to
// this app and the version/build verified in sign.py. Never submit a mixed review.
import { createHash, sign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const appId = "6480579814", bundle = "org.appfair.AppFair";
const app = "apps/" + appId;
const defaults = { reviewType: "NOTARIZATION", releaseType: "AFTER_APPROVAL" };
const rel = (type, id) => ({ data: { type, id } });
const encode = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
const key = () => Buffer.from(process.env.DAY_ASC_KEY_B64, "base64");
function requireThat(ok, message) {
  if (!ok) throw Error(message);
}
function token() {
  const iat = Math.floor(Date.now() / 1000);
  const header = encode({ alg: "ES256", kid: process.env.DAY_ASC_KEY_ID, typ: "JWT" });
  const claims = encode({ iss: process.env.DAY_ASC_ISSUER, iat, exp: iat + 600, aud: "appstoreconnect-v1" });
  const input = header + "." + claims;
  return input + "." + sign("sha256", Buffer.from(input), {
    key: key(), dsaEncoding: "ieee-p1363",
  }).toString("base64url");
}

async function asc(path, data) {
  const response = await fetch("https://api.appstoreconnect.apple.com/v1/" + path, {
    method: data ? (data.id ? "PATCH" : "POST") : "GET",
    headers: { Authorization: "Bearer " + token(), "Content-Type": "application/json" },
    body: data && JSON.stringify({ data }), signal: AbortSignal.timeout(60000),
  });
  if (response.status === 404 && !data && path.endsWith("/appStoreReviewDetail")) return null;
  const json = await response.json();
  if (!response.ok) {
    // Do not log upload URLs, contact data, tokens or response bodies.
    const errors = json.errors?.map(e => [e.id, e.code, e.title, e.source?.pointer].join(" ")).join("\n");
    throw Error(path + " HTTP " + response.status + " " + errors);
  }
  requireThat(!json.links?.next, "Refusing to act on a partial list at " + path);
  return json.data;
}

function upload() {
  const dir = mkdtempSync(join(tmpdir(), "asc-"));
  try {
    const id = process.env.DAY_ASC_KEY_ID;
    requireThat(/^[A-Z0-9]+$/.test(id), "Invalid ASC key identifier");
    writeFileSync(join(dir, "AuthKey_" + id + ".p8"), key(), { mode: 0o600 });
    execFileSync("xcrun", ["altool", "--upload-package", "signed.ipa",
      "--api-key", id, "--api-issuer", process.env.DAY_ASC_ISSUER], {
      stdio: "inherit", env: { ...process.env, API_PRIVATE_KEYS_DIR: dir },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function processedBuild(api, version, build, send = upload, wait = sleep) {
  const path = "builds?filter[app]=" + appId + "&filter[version]=" + build +
    "&filter[preReleaseVersion.version]=" + version + "&filter[preReleaseVersion.platform]=IOS";
  for (let attempt = 0; attempt < 120; attempt++) {
    const rows = await api(path);
    requireThat(rows.length <= 1, "Ambiguous iOS build");
    if (!rows.length && !attempt) send();
    const row = rows[0];
    if (row) {
      const { processingState, expired, version: number } = row.attributes;
      requireThat(!expired && number === build && ["PROCESSING", "VALID"].includes(processingState),
        "Invalid or expired build. Inspect App Store Connect before retrying.");
      if (processingState === "VALID") {
        requireThat(row.attributes.usesNonExemptEncryption === false,
          "Verify export compliance for this build in App Store Connect before submission.");
        return row.id;
      }
    }
    await wait(30000);
  }
  throw Error("Build is still processing. Rerun the failed job once processing completes.");
}

export async function prepareVersion(api, version) {
  const versions = await api(app + "/appStoreVersions?filter[platform]=IOS&limit=200");
  const exact = versions.find(v => v.attributes.versionString === version);
  const first = versions.length === 1 && versions[0].attributes.versionString === "0.0.1";
  const current = exact ?? (first ? versions[0] : undefined);
  if (current) {
    const { appVersionState: state, reviewType } = current.attributes;
    requireThat(reviewType === "NOTARIZATION", "Review type changed. Check App Store Connect.");
    if (exact && ["WAITING_FOR_REVIEW", "IN_REVIEW", "READY_FOR_DISTRIBUTION",
      "ACCEPTED", "PROCESSING_FOR_DISTRIBUTION"].includes(state)) return { ...current, submitted: true };
    if (exact && state === "READY_FOR_REVIEW") return { ...current, ready: true };
    requireThat(state === "PREPARE_FOR_SUBMISSION", "Check existing review state " + state);
    return api("appStoreVersions/" + current.id, { type: "appStoreVersions", id: current.id,
      attributes: { ...defaults, versionString: version } });
  }
  requireThat(versions.every(v => ["READY_FOR_DISTRIBUTION","REPLACED_WITH_NEW_VERSION"].includes(v.attributes.appVersionState)),
    "Another version is pending. Resolve it before tagging.");
  return api("appStoreVersions", { type: "appStoreVersions", attributes: {
    ...defaults, platform: "IOS", versionString: version,
  }, relationships: { app: rel("apps", appId) } });
}

export async function screenshots(api, localization, directory = "shots") {
  const sets = await api("appStoreVersionLocalizations/" + localization + "/appScreenshotSets");
  for (const [device, display, suffix] of [["iphone", "APP_IPHONE_67", ""], ["ipad", "APP_IPAD_PRO_3GEN_129", "-ipad"]]) {
    let set = sets.find(s => s.attributes.screenshotDisplayType === display);
    if (!set) set = await api("appScreenshotSets", { type: "appScreenshotSets",
      attributes: { screenshotDisplayType: display },
      relationships: { appStoreVersionLocalization: rel("appStoreVersionLocalizations", localization) } });
    const existing = await api("appScreenshotSets/" + set.id + "/appScreenshots");
    // Leave a curated listing intact. Only seed missing required display sizes.
    if (existing.some(s => s.attributes.assetDeliveryState?.state === "COMPLETE")) continue;
    const fileName = "01-browse.png";
    const file = readFileSync(join(directory, "screenshots-ios-uikit" + suffix, "ios-uikit", device, "en", fileName));
    let shot = existing[0];
    if (!shot) shot = await api("appScreenshots", { type: "appScreenshots",
      attributes: { fileName, fileSize: file.length }, relationships: { appScreenshotSet: rel("appScreenshotSets", set.id) } });
    if (shot.attributes.assetDeliveryState.state === "AWAITING_UPLOAD") {
      requireThat(shot.attributes.fileName === fileName && shot.attributes.fileSize === file.length,
        "A different screenshot upload is pending");
      for (const op of shot.attributes.uploadOperations) {
        const response = await fetch(op.url, { method: op.method, redirect: "error",
          headers: Object.fromEntries(op.requestHeaders.map(h => [h.name, h.value])),
          body: file.subarray(op.offset, op.offset + op.length), signal: AbortSignal.timeout(60000) });
        requireThat(response.ok, "Screenshot transfer failed for " + device);
      }
      await api("appScreenshots/" + shot.id, { type: "appScreenshots", id: shot.id,
        attributes: { uploaded: true, sourceFileChecksum: createHash("md5").update(file).digest("hex") } });
    }
    for (let i = 0; i < 60; i++) {
      const result = await api("appScreenshots/" + shot.id);
      const state = result.attributes.assetDeliveryState.state;
      if (state === "COMPLETE") break;
      requireThat(i < 59 && state !== "FAILED", "Check screenshot processing for " + device);
      await sleep(5000);
    }
  }
}

const contactKeys = ["contactFirstName", "contactLastName", "contactEmail", "contactPhone"];
const complete = detail => contactKeys.every(k => detail?.attributes?.[k]?.trim());
const detailPath = versionId => "appStoreVersions/" + versionId + "/appStoreReviewDetail";

export async function prepareReview(api, versionId) {
  const current = await api(detailPath(versionId));
  const attributes = { demoAccountRequired: false,
    notes: "App Fair is an alternative app marketplace. No login is required. Open the catalog, select an app and tap Install to start the MarketplaceKit confirmation flow. Installation requires an eligible device and Apple Account. App Fair sells no digital goods." };
  if (!complete(current)) {
    const previous = await api(app + "/appStoreVersions?filter[platform]=IOS&filter[appVersionState]=READY_FOR_DISTRIBUTION&limit=200");
    const source = previous.length ? await api(detailPath(previous[0].id)) : null;
    requireThat(complete(source), "Complete App Fair’s review contact in App Store Connect and rerun this job.");
    for (const k of contactKeys) attributes[k] = current?.attributes[k] || source.attributes[k];
  }
  if (current?.attributes.notes) delete attributes.notes;
  if (current) await api("appStoreReviewDetails/" + current.id, { type: "appStoreReviewDetails", id: current.id, attributes });
  else await api("appStoreReviewDetails", { type: "appStoreReviewDetails", attributes,
    relationships: { appStoreVersion: rel("appStoreVersions", versionId) } });
}

async function listing(api, id) {
  const infos = await api(app + "/appInfos");
  const info = infos.find(i => i.attributes.state === "PREPARE_FOR_SUBMISSION") ?? infos[0];
  const locales = await api("appInfos/" + info.id + "/appInfoLocalizations");
  const en = locales.find(l => l.attributes.locale === "en-US");
  requireThat(en, "Missing App Fair en-US app information");
  if (!en.attributes.privacyPolicyUrl) {
    await api("appInfoLocalizations/" + en.id, { type: "appInfoLocalizations", id: en.id,
      attributes: { privacyPolicyUrl: "https://github.com/App-Fair/App-Fair/blob/main/PRIVACY.md" } });
  }
  const versions = await api("appStoreVersions/" + id + "/appStoreVersionLocalizations");
  const primary = versions.find(l => l.attributes.locale === "en-US");
  requireThat(primary, "Missing App Fair en-US version information");
  const attributes = {};
  if (!primary.attributes.description) attributes.description =
    "Browse free and open source apps, search the App Fair catalog, and install or update available apps with MarketplaceKit.";
  if (!primary.attributes.supportUrl) attributes.supportUrl = "https://appfair.org/";
  if (Object.keys(attributes).length) await api("appStoreVersionLocalizations/" + primary.id,
    { type: "appStoreVersionLocalizations", id: primary.id, attributes });
  await screenshots(api, primary.id);
  await prepareReview(api, id);
  requireThat(info.attributes.appStoreAgeRating, "Complete App Fair’s age rating questionnaire in App Store Connect.");
}

// Require exactly one review item and re-read both the review type and the selected
// build immediately before submitting. Leave unrelated drafts and live submissions alone.
export async function submitReview(api, id, buildId, ready) {
  const drafts = await api(app + "/reviewSubmissions?filter[platform]=IOS&filter[state]=READY_FOR_REVIEW");
  requireThat(drafts.length <= 1, "Check pending reviews before proceeding");
  const draft = drafts[0] ?? await api("reviewSubmissions", { type: "reviewSubmissions",
    attributes: { platform: "IOS" }, relationships: { app: rel("apps", appId) } });
  const path = "reviewSubmissions/" + draft.id;
  const items = () => api(path + "/items?include=appStoreVersion");
  const before = await items();
  if (!before.length && !ready) {
    await api("reviewSubmissionItems", { type: "reviewSubmissionItems", relationships: {
      reviewSubmission: rel("reviewSubmissions", draft.id), appStoreVersion: rel("appStoreVersions", id),
    } });
  }
  const after = await items();
  requireThat(after.length === 1 && after[0].relationships?.appStoreVersion?.data?.id === id,
    "Review contains other items or a different app version");
  const v = await api("appStoreVersions/" + id + "?include=build");
  requireThat(v.attributes.reviewType === "NOTARIZATION" && v.attributes.releaseType === "AFTER_APPROVAL" &&
    v.attributes.platform === "IOS" && v.relationships.build.data?.id === buildId,
    "Refusing to submit the wrong build or review type");
  const result = await api(path, { type: "reviewSubmissions", id: draft.id, attributes: { submitted: true } });
  console.log("Apple submission", result.id, result.attributes.state);
}

export async function release(api, { version, build }, processBuild = processedBuild) {
  requireThat(/^\d+\.\d+\.\d+$/.test(version) && /^\d+$/.test(build), "Invalid version or build");
  const record = await api(app);
  requireThat(record.attributes.bundleId === bundle, "Unexpected marketplace app record");
  const v = await prepareVersion(api, version);
  requireThat(v.attributes.reviewType === "NOTARIZATION" && v.attributes.versionString === version,
    "Expected the exact notarization version");
  if (v.submitted) {
    const linked = await api("appStoreVersions/" + v.id + "/build");
    requireThat(linked.attributes.version === build, "A different build is already submitted");
    console.log("Already submitted", version, build, v.attributes.appVersionState);
    return;
  }
  const buildId = await processBuild(api, version, build);
  if (!v.ready) {
    await listing(api, v.id);
    await api("appStoreVersions/" + v.id, { type: "appStoreVersions", id: v.id, attributes: defaults,
      relationships: { build: rel("builds", buildId) } });
  }
  await submitReview(api, v.id, buildId, v.ready);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const releaseInfo = JSON.parse(readFileSync("signed.json", "utf8"));
  requireThat("v" + releaseInfo.version === process.env.GITHUB_REF_NAME, "Release tag mismatch");
  await release(asc, releaseInfo);
}
