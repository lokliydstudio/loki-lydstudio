const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

test("homepages welcome visitors to Loki Lydstudio in their selected language", () => {
  assert.match(
    read("index.html"),
    /<h1 class="section-title hero-title">VELKOMMEN TIL LOKI LYDSTUDIO<\/h1>/,
  );
  assert.match(
    read("en/index.html"),
    /<h1 class="section-title hero-title">WELCOME TO LOKI LYDSTUDIO<\/h1>/,
  );
  assert.doesNotMatch(read("en/index.html"), /<li><a href="#gallery">WORK<\/a><\/li>/);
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
  assert.match(css, /@keyframes hero-reveal/);
  assert.match(css, /#home \.hero-title\s*\{[^}]*animation: hero-reveal 1100ms/s);
  assert.doesNotMatch(css, /#home \.section-subtitle\s*,/);
  assert.doesNotMatch(css, /#home \.hero-actions\s*\{[^}]*animation: hero-reveal/s);
  assert.match(css, /filter: blur\(7px\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});
