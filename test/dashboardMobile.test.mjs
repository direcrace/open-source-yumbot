import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

const html = await fs.readFile(
  new URL("../src/enterprise/dashboard/index.html", import.meta.url),
  "utf8"
);
const css = await fs.readFile(
  new URL("../src/enterprise/dashboard/styles.css", import.meta.url),
  "utf8"
);
const js = await fs.readFile(
  new URL("../src/enterprise/dashboard/app.js", import.meta.url),
  "utf8"
);

test("dashboard declares a phone viewport and drawer controls", () => {
  assert.match(html, /name="viewport" content="width=device-width, initial-scale=1"/);
  assert.match(html, /id="navToggle"/);
  assert.match(html, /id="navBackdrop"/);
  assert.ok((html.match(/class="chip hide-sm"/g) || []).length >= 5);
});

test("phone media query overrides the tablet layout", () => {
  assert.match(css, /@media \(max-width: 600px\)/);
  assert.ok(
    css.lastIndexOf("@media (max-width: 600px)") >
      css.lastIndexOf("@media (max-width: 820px)")
  );
  assert.match(css, /body\.nav-open \.sidebar \{ transform: translateX\(0\); \}/);
  assert.match(css, /\.nav-backdrop\[hidden\] \{ display: none; \}/);
  assert.match(css, /\.topbar \.chip\.hide-sm \{ display: none; \}/);
  assert.match(
    css,
    /input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\), select, textarea \{ font-size: 16px; \}/
  );
  assert.match(css, /table \{ display: block; overflow-x: auto; white-space: nowrap; \}/);
});

test("drawer closes on tap, backdrop and Escape", () => {
  assert.match(js, /function setNavOpen\(open\)/);
  assert.match(js, /navToggle\?\.addEventListener/);
  assert.match(js, /navBackdrop\?\.addEventListener/);
  assert.ok((js.match(/setNavOpen\(false\)/g) || []).length >= 3);
});
