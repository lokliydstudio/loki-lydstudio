const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const { asciiStorageFilename } = require("../lib/crm-filenames");

function browserFilenameHelper() {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, "crmplatform/filename.js"), "utf8"), sandbox);
  return sandbox.window.LokiFilenames.safeFilename;
}

test("Blob storage filenames are ASCII-stable for Norwegian names", () => {
  const browserSafeFilename = browserFilenameHelper();
  const cases = [
    ["FØLA-NÅGE_DEMO.mp3", "FOLA-NAGE_DEMO.mp3"],
    ["FØLA-NÅGE_DEMO.mp3", "FOLA-NAGE_DEMO.mp3"],
    ["Øving i blått.wav", "Oving-i-blatt.wav"],
    ["Kjære ÆØÅ.flac", "Kjaere-AEOA.flac"],
    ["🔥.wav", "fil.wav"],
  ];

  for (const [input, expected] of cases) {
    assert.equal(asciiStorageFilename(input), expected);
    assert.equal(browserSafeFilename(input), expected);
    assert.doesNotMatch(expected, /[^\x20-\x7e]/);
  }
});

test("all CRM browser uploads load the shared filename normalizer before upload code", () => {
  const html = fs.readFileSync(path.join(root, "crmplatform/index.html"), "utf8");
  const helperIndex = html.indexOf("/crmplatform/filename.js?v=20261216-blob-paths");
  const blobIndex = html.indexOf("/crmplatform/blob-upload.js?v=20261216-blob-2-9");
  const studioIndex = html.indexOf("/crmplatform/studio.js?v=20261216-blob-paths");
  assert.ok(helperIndex >= 0 && helperIndex < blobIndex && blobIndex < studioIndex);
  for (const relativePath of ["crmplatform/studio.js", "crmplatform/documents.js", "crmplatform/receipts.js"]) {
    assert.match(fs.readFileSync(path.join(root, relativePath), "utf8"), /window\.LokiFilenames\.safeFilename/);
  }
});
