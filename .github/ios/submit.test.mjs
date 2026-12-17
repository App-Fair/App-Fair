// Synthetic App Store Connect records. No network, signing or upload.
import test from "node:test";
import assert from "node:assert/strict";
import { processedBuild, prepareVersion, submitReview, release } from "./submit.mjs";

const version = { id: "v", attributes: { reviewType: "NOTARIZATION", releaseType: "AFTER_APPROVAL",
  platform: "IOS", versionString: "1.2.3", appVersionState: "PREPARE_FOR_SUBMISSION" },
  relationships: { build: { data: { id: "b" } } } };
const item = { relationships: { appStoreVersion: { data: { id: "v" } } } };
const detail = { version: "1.2.3", build: "10" };
test("renames only the initial placeholder and always selects notarization", async () => {
  for (const initial of [[], [{...version,attributes:{...version.attributes,versionString:"0.0.1"}}]]) {
    const result = await prepareVersion(async (path,data) => data || initial, detail.version);
    assert.equal(result.id, initial[0]?.id);
    assert.equal(result.attributes.reviewType,"NOTARIZATION");
    assert.equal(result.attributes.releaseType,"AFTER_APPROVAL");
    assert.equal(result.attributes.versionString,detail.version);
  }
  await assert.rejects(prepareVersion(async () => [{...version, attributes:{...version.attributes,reviewType:"APP_STORE"}}],
    detail.version), /Review type/);
});
test("uploads once and reuses a processed matching build", async () => {
  let sent = 0;
  const states = [[], ["PROCESSING"], ["VALID"], ["VALID"]];
  const api = async path => {
    assert.match(path, /filter\[app\]=6480579814/);
    return states.shift().map(processingState => ({id:"b",attributes:{version:"10",processingState,usesNonExemptEncryption:false}}));
  };
  for (let i = 0; i < 2; i++)
    assert.equal(await processedBuild(api,detail.version,detail.build,()=>sent++,async()=>{}),"b");
  assert.equal(sent,1);
});
test("a processed build must have its export declaration confirmed by Apple", async () => {
  for (const usesNonExemptEncryption of [null, undefined, true]) {
    const api = async () => [{id:"b",attributes:{version:"10",processingState:"VALID",usesNonExemptEncryption}}];
    await assert.rejects(processedBuild(api, detail.version, detail.build, () => assert.fail()), /export compliance/);
  }
});
test("submits a single verified review and rejects a changed build, review type or mixed draft", async () => {
  for (const mode of ["ok","wrong","store","mixed"]) {
    let submitted = false;
    const api = async (path,data) => {
      if (path.startsWith("apps/")) return [{id:"draft"}];
      if (path.includes("/items")) return mode==="mixed" ? [item,item] : [item];
      if (path.startsWith("appStoreVersions/")) return mode==="store"
        ? {...version,attributes:{...version.attributes,reviewType:"APP_STORE"}} : version;
      assert.equal(path,"reviewSubmissions/draft");
      submitted = data.attributes.submitted;
      return {id:"draft",attributes:{state:"WAITING_FOR_REVIEW"}};
    };
    const result = submitReview(api,"v",mode==="wrong"?"other":"b",true);
    if (mode==="ok") await result;
    else await assert.rejects(result);
    assert.equal(submitted,mode==="ok");
  }
});
test("a retry of a submitted version neither uploads nor submits again", async () => {
  const api = async (path,data) => {
    assert.equal(data,undefined);
    if (path.endsWith("/build")) return {attributes:{version:"10"}};
    if (path.includes("/appStoreVersions")) return [{...version,attributes:{...version.attributes,appVersionState:"IN_REVIEW"}}];
    return {attributes:{bundleId:"org.appfair.AppFair"}};
  };
  await release(api,detail,()=>assert.fail());
  await assert.rejects(release(api,{...detail, build:"11"}),/different build/);
});

test("the full first submission seeds both required screenshot sizes and selects only the signed build", async t => {
  const requests = [];
  const contact = {contactEmail:"review@example.test",contactPhone:"000",contactFirstName:"Test",contactLastName:"User"};
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = oldFetch; });
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://upload.example.test/");
    assert.equal(options.method, "PUT");
    assert.equal(options.headers.Authorization, undefined);
    return new Response(null, {status:200});
  };
  const {mkdtempSync, mkdirSync, writeFileSync, rmSync} = await import("node:fs");
  const {tmpdir} = await import("node:os");
  const {join} = await import("node:path");
  const initial = process.cwd();
  const dir = mkdtempSync(join(tmpdir(),"appfair-submit-"));
  process.chdir(dir);
  t.after(() => { process.chdir(initial); rmSync(dir,{recursive:true,force:true}); });
  for (const [target,suffix] of [["iphone",""],["ipad","-ipad"]]) {
    const path = join("shots","screenshots-ios-uikit"+suffix,"ios-uikit",target,"en");
    mkdirSync(path,{recursive:true});
    writeFileSync(join(path,"01-browse.png"),"test");
  }
  let attached = false;
  const api = async (path,data) => {
    if (data) requests.push(data);
    if (path === "apps/6480579814") return {attributes:{bundleId:"org.appfair.AppFair"}};
    if (path.includes("/appStoreVersions?")) return [{...version,attributes:{...version.attributes,versionString:"0.0.1"}}];
    if (path.startsWith("appStoreVersions/v?")) return version;
    if (path === "appStoreVersions/v") return version;
    if (path.endsWith("/appInfos")) return [{id:"info",attributes:{appStoreAgeRating:"AGE_17_PLUS"}}];
    if (path.endsWith("Localizations")) return [{id:"en",attributes:{locale:"en-US"}}];
    if (path.endsWith("/appScreenshotSets") || path.endsWith("/appScreenshots")) return [];
    if (path === "appScreenshotSets") return {id:data.attributes.screenshotDisplayType};
    if (path === "appScreenshots") return {id:"shot",attributes:{...data.attributes,
      assetDeliveryState:{state:"AWAITING_UPLOAD"},
      uploadOperations:[{url:"https://upload.example.test/",method:"PUT",requestHeaders:[],offset:0,length:4}]}};
    if (path === "appScreenshots/shot") return {attributes:{assetDeliveryState:{state:"COMPLETE"}}};
    if (path.endsWith("/appStoreReviewDetail")) return {id:"review",attributes:contact};
    if (path.includes("/reviewSubmissions?")) return [];
    if (path === "reviewSubmissions") return {id:"draft"};
    if (path === "reviewSubmissionItems") attached = true;
    if (path.includes("/items?")) return attached ? [item] : [];
    if (path === "reviewSubmissions/draft") return {id:"draft",attributes:{state:"WAITING_FOR_REVIEW"}};
    if (!data) assert.fail(path);
    return data;
  };
  await release(api, detail, async () => "b");
  assert.equal(requests.filter(x=>x.type==="appScreenshots" && x.attributes.uploaded).length,2);
  assert.ok(requests.find(x=>x.relationships?.build?.data.id==="b"));
  assert.equal(requests.at(-1).attributes.submitted,true);
});
