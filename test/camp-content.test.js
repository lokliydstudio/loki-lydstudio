const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");
const publicCampPages = [
  "index.html",
  "en/index.html",
  "loki-songs-camp.html",
  "en/loki-songs-camp_en.html",
];
const applicationUrl = "https://docs.google.com/forms/d/e/1FAIpQLSf8hGVJe9oeP4GQarVpl-9EagVwY2OVVPrqzBVEVDP7vQNZZw/viewform";

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

test("public homepages promote the open March 2027 application in each locale", () => {
  const norwegian = read("index.html");
  assert.match(norwegian, /<html lang="no">/);
  assert.match(norwegian, /class="camp-announcement"/);
  assert.match(norwegian, /SØKNADEN ER ÅPEN/);
  assert.match(norwegian, /LOKI SONGS · LÅTSKRIVERCAMP · 4\.–6\. MARS 2027/);
  assert.doesNotMatch(norwegian, /<li><a href="\/loki-songs-camp\.html">LOKI NEW VOICES<\/a><\/li>/);
  assert.match(norwegian, /4\.–6\. mars 2027/);
  assert.match(norwegian, /Søknaden til Loki Songs låtskrivercamp 4\.–6\. mars 2027 er åpen\./);
  assert.doesNotMatch(norwegian, /tredagers låtskrivercamp|for unge og fremadstormende/i);
  assert.match(norwegian, /SØK NÅ/);
  assert.ok(norwegian.includes(applicationUrl));
  assert.match(norwegian, /href="\/loki-songs-camp\.html"/);
  assert.doesNotMatch(norwegian, /Applications are now open for Loki New Voices|Søknaden er åpen/);

  const english = read("en/index.html");
  assert.match(english, /<html lang="en">/);
  assert.match(english, /class="camp-announcement"/);
  assert.match(english, /APPLICATIONS OPEN/);
  assert.match(english, /LOKI SONGS · SONGWRITING CAMP · 4–6 MARCH 2027/);
  assert.doesNotMatch(english, /<li><a href="\/en\/loki-songs-camp_en\.html">LOKI NEW VOICES<\/a><\/li>/);
  assert.match(english, /4–6 March 2027/);
  assert.match(english, /Applications for the Loki Songs songwriting camp on 4–6 March 2027 are open\./);
  assert.doesNotMatch(english, /three-day songwriting camp|for emerging songwriters/i);
  assert.match(english, /APPLY NOW/);
  assert.ok(english.includes(applicationUrl));
  assert.match(english, /href="\/en\/loki-songs-camp_en\.html"/);
  assert.doesNotMatch(english, /Søknaden til Loki New Voices er nå åpen|Applications are now open/);
});

test("the completed September campaign is absent from all public camp pages", () => {
  const html = publicCampPages.map(read).join("\n");
  assert.doesNotMatch(html, /Applications open for our songwriting camp/i);
  assert.doesNotMatch(html, /SAVE THE DATE/i);
  assert.doesNotMatch(html, /16[.–-]20\. september 2026/i);
  assert.doesNotMatch(html, /September 16[–-]20, 2026/i);
});

test("dedicated camp pages contain localized March 2027 information", () => {
  const norwegian = read("loki-songs-camp.html");
  assert.match(norwegian, /<title>LOKI SONGS – MARS 2027 \| LOKI LYDSTUDIO<\/title>/);
  assert.match(norwegian, /<h1 class="section-title hero-title">LOKI SONGS – MARS 2027<\/h1>/);
  assert.match(norwegian, /4\.–6\. MARS 2027/);
  assert.match(norwegian, /Skriv sammen/);
  assert.match(norwegian, /Utvikle deg/);
  assert.match(norwegian, /Bygg nettverk/);
  assert.match(norwegian, /Søknaden til Loki Songs låtskrivercamp 4\.–6\. mars 2027 er åpen/);
  assert.match(norwegian, /SØK NÅ/);
  assert.doesNotMatch(norwegian, /tredagers|\bunge\b/i);
  assert.doesNotMatch(norwegian, /SONGWRITING CAMPS FOR EMERGING CREATIVES/);

  const english = read("en/loki-songs-camp_en.html");
  assert.match(english, /<title>LOKI SONGS – MARCH 2027 \| LOKI LYDSTUDIO<\/title>/);
  assert.match(english, /<h1 class="section-title hero-title">LOKI SONGS – MARCH 2027<\/h1>/);
  assert.match(english, /4–6 MARCH 2027/);
  assert.match(english, /Write together/);
  assert.match(english, /Develop your craft/);
  assert.match(english, /Build connections/);
  assert.match(english, /Applications for the Loki Songs songwriting camp on 4–6 March 2027 are open/);
  assert.match(english, /APPLY NOW/);
  assert.doesNotMatch(english, /three-day|\bemerging\b/i);
  assert.doesNotMatch(english, /LÅTSKRIVERCAMPER FOR NYE TALENTER/);
});

test("all campaign pages publish the March application link", () => {
  for (const relativePath of publicCampPages) {
    const html = read(relativePath);
    assert.ok(html.includes(applicationUrl));
    assert.match(html, /target="_blank" rel="noopener noreferrer"/);
    assert.match(html, /href="mailto:camps@lokilyd\.no\?subject=/);
  }
});

test("dedicated camp pages expose valid event metadata", () => {
  for (const relativePath of ["loki-songs-camp.html", "en/loki-songs-camp_en.html"]) {
    const html = read(relativePath);
    const match = html.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
    assert.ok(match);
    const event = JSON.parse(match[1]);
    assert.equal(event["@type"], "MusicEvent");
    assert.equal(event.name, "Loki Songs – March 2027");
    assert.equal(event.startDate, "2027-03-04");
    assert.equal(event.endDate, "2027-03-06");
    assert.equal(event.location.address.streetAddress, "Frydenbølien 17");
  }
});
