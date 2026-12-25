import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";

import {
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  nextThemeChoice,
  parseThemeChoice,
  resolveTheme,
} from "../lib/theme.ts";

test("stored choice falls back to following the system", () => {
  assert.equal(parseThemeChoice("dark"), "dark");
  assert.equal(parseThemeChoice("light"), "light");
  for (const raw of [null, undefined, "", "system", "DARK", "sepia"]) {
    assert.equal(parseThemeChoice(raw), "system");
  }
});

test("explicit choice wins over the system preference", () => {
  assert.equal(resolveTheme("system", true), "dark");
  assert.equal(resolveTheme("system", false), "light");
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("dark", false), "dark");
});

test("toggle cycles through all three choices", () => {
  assert.equal(nextThemeChoice("system"), "light");
  assert.equal(nextThemeChoice("light"), "dark");
  assert.equal(nextThemeChoice("dark"), "system");
});

function runInitScript({ stored, systemDark, storageThrows = false }) {
  const dataset = {};
  const context = {
    document: { documentElement: { dataset } },
    localStorage: {
      getItem(key) {
        if (storageThrows) throw new Error("storage blocked");
        assert.equal(key, THEME_STORAGE_KEY);
        return stored;
      },
    },
    window: { matchMedia: () => ({ matches: systemDark }) },
  };
  vm.runInNewContext(THEME_INIT_SCRIPT, context);
  return dataset.theme;
}

test("pre-paint script agrees with resolveTheme for every combination", () => {
  for (const stored of [null, "system", "light", "dark", "garbage"]) {
    for (const systemDark of [false, true]) {
      assert.equal(
        runInitScript({ stored, systemDark }),
        resolveTheme(parseThemeChoice(stored), systemDark),
        `stored=${stored} systemDark=${systemDark}`,
      );
    }
  }
});

test("pre-paint script stays light when storage is unavailable", () => {
  assert.equal(runInitScript({ stored: null, systemDark: true, storageThrows: true }), "light");
});
