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

test("dashboard CSS is one token-driven system", () => {
  for (const token of [
    "--font-ui",
    "--font-mono",
    "--surface",
    "--surface-2",
    "--line-hi",
    "--accent",
    "--ok",
    "--warn",
    "--err",
    "--radius-sm",
    "--sh-sm",
    "--spark",
  ]) {
    assert.match(css, new RegExp(`${token}\\s*:`), `missing token ${token}`);
  }
  assert.equal((css.match(/:root\s*\{/g) || []).length, 1);
  assert.equal((css.match(/@media \(max-width: 600px\)/g) || []).length, 1);
  assert.ok(css.indexOf("@media (max-width: 820px)") < css.indexOf("@media (max-width: 600px)"));
});

test("second visual pass and glow stacks are gone", () => {
  assert.doesNotMatch(css, /body::before/);
  assert.doesNotMatch(css, /button::after/);
  assert.doesNotMatch(css, /@supports \(background-clip/);
  assert.doesNotMatch(css, /@supports \(color: color-mix/);
  assert.doesNotMatch(css, /@keyframes aurora/);
  assert.match(css, /\.toast\.fade \{ opacity: 0; \}/);
  const rootStart = css.indexOf(":root {");
  const rootEnd = css.indexOf("\n}", rootStart);
  const outsideTokens = css.slice(0, rootStart) + css.slice(rootEnd);
  assert.doesNotMatch(outsideTokens, /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
});

test("markup uses components instead of static inline styles", () => {
  assert.doesNotMatch(html, /style="/);
  const inline = [...js.matchAll(/style="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(inline.length > 0, "data-driven widths still use inline styles");
  for (const value of inline) {
    assert.match(value, /^width:\$\{/);
  }
  assert.doesNotMatch(js, /style="background:/);
  assert.doesNotMatch(js, /#58a6ff|#3fb950|#8b949e|#bc8cff|#f85149/);
});

test("shared component classes exist in CSS and markup", () => {
  for (const cls of [
    "section-head",
    "panel--wide",
    "danger-zone",
    "field--num",
    "bar-label",
    "mlcard-label",
    "state--loading",
    "scope-user",
    "scope-mini",
  ]) {
    assert.match(css, new RegExp(`\\.${cls}\\b`), `missing CSS for ${cls}`);
    assert.match(html + js, new RegExp(cls), `unused class ${cls}`);
  }
  assert.match(css, /\.tone-accent\b/);
  assert.match(js, /tone-\$\{tone\}/);
});

test("console shell status comes from the existing snapshot", () => {
  for (const id of [
    "navMinisCount",
    "navFlagsCount",
    "sideDot",
    "sideState",
    "tbSection",
    "hApiDot",
    "hApiTxt",
    "miStats",
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `missing shell hook ${id}`);
  }
  assert.match(js, /setNavCount\("navMinisCount", D\.minis\?\.length\)/);
  assert.match(js, /setNavCount\("navFlagsCount", D\.flagsTotal\)/);
  assert.match(js, /setSideState\(m\)/);
  assert.match(js, /setApi\("ok", "on"\)/);
  assert.match(js, /renderMiniStats\(minis\)/);
});
