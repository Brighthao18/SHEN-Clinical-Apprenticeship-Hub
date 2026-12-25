import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Colour and type live in app/globals.css. This guard fails when a component
// reintroduces a raw colour or pixel font size, which would also silently
// break the dark theme (it only reassigns the tokens).
const WEB_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Browser-chrome metadata cannot read CSS variables; these files mirror the
// paper/jade tokens by value and say so next to the literal.
const LITERAL_COLOUR_ALLOWED = new Set(["app/manifest.ts", "app/layout.tsx"]);

const FORBIDDEN = [
  [/\[#[0-9a-fA-F]{3,8}\]/, "arbitrary hex colour utility"],
  [/#[0-9a-fA-F]{6}\b/, "hex colour literal"],
  [/(?<![\w-])(?:text|bg|border|divide|ring|outline|placeholder|accent|fill|stroke)-(?:stone|gray|zinc|neutral)-\d{2,3}/, "raw neutral palette class (use ink/muted/subtle/faint, surface/raised/sunken, line)"],
  [/(?<![\w-])(?:bg|border|divide)-white(?![\w-])/, "bg/border white (use bg-raised or a line token)"],
  [/(?<![\w-])text-\[\d+(?:\.\d+)?(?:px|rem)\]/, "pixel font size (use text-2xs/xs/sm/…)"],
];

function sourceFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.(tsx|ts)$/.test(name)) out.push(path);
  }
  return out;
}

test("components use design tokens, not raw colours or pixel sizes", () => {
  const problems = [];
  for (const root of ["app", "components"]) {
    for (const file of sourceFiles(join(WEB_DIR, root))) {
      const name = relative(WEB_DIR, file).split("\\").join("/");
      readFileSync(file, "utf8").split("\n").forEach((line, index) => {
        for (const [pattern, label] of FORBIDDEN) {
          if (!pattern.test(line)) continue;
          if (label.startsWith("hex colour literal") && LITERAL_COLOUR_ALLOWED.has(name)) continue;
          problems.push(`${name}:${index + 1}: ${label}`);
        }
      });
    }
  }
  assert.deepEqual(problems, []);
});

test("every token has a dark value", () => {
  const css = readFileSync(join(WEB_DIR, "app/globals.css"), "utf8");
  const themeBlock = css.match(/@theme static \{([\s\S]*?)\n\}/)[1];
  const darkBlock = css.match(/:root\[data-theme="dark"\] \{([\s\S]*?)\n\}/)[1];
  const names = (block) => new Set([...block.matchAll(/(--color-[a-z0-9-]+):/g)].map((m) => m[1]));
  // Solid label fills carry white text and are deliberately identical in both themes.
  const sameInBothThemes = new Set(["--color-fill-warn", "--color-fill-neutral"]);
  const missing = [...names(themeBlock)].filter((name) => !names(darkBlock).has(name) && !sameInBothThemes.has(name));
  assert.deepEqual(missing, []);
});
