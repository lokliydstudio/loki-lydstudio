const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

test("homepages use the concise Loki Lydstudio hero heading", () => {
  for (const relativePath of ["index.html", "en/index.html"]) {
    const html = read(relativePath);
    assert.match(html, /<h1 class="section-title hero-title">LOKI LYDSTUDIO<\/h1>/);
    assert.doesNotMatch(html, /WELCOME TO LOKI LYDSTUDIO|VELKOMMEN TIL LOKI LYDSTUDIO/);
  }
});

test("homepage shortcuts have one responsive professional action group", () => {
  const norwegian = read("index.html");
  const english = read("en/index.html");
  const css = read("templatemo-parallax-starter.css");

  assert.match(norwegian, /class="hero-actions"/);
  assert.match(english, /class="hero-actions"/);
  assert.match(norwegian, /class="btn-scroll hero-action-primary">KONTAKT OSS/);
  assert.match(english, /class="btn-scroll hero-action-primary">CONTACT US/);
  assert.match(css, /#home \.hero-actions \.btn-scroll/);
  assert.match(css, /#home \.hero-actions \.btn-scroll\s*\{[^}]*min-height: 46px/s);
  assert.match(css, /#home \.hero-actions \.btn-scroll\s*\{[^}]*width: 100%/s);
});
