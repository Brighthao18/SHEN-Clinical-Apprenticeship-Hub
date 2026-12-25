"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";

import {
  THEME_LABELS,
  THEME_STORAGE_KEY,
  nextThemeChoice,
  parseThemeChoice,
  resolveTheme,
  type ThemeChoice,
} from "@/lib/theme";

const DARK_QUERY = "(prefers-color-scheme: dark)";
const CHANGE_EVENT = "shen:theme-change";
const icons = { system: Monitor, light: Sun, dark: Moon } as const;

function readChoice(): ThemeChoice {
  try {
    return parseThemeChoice(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
}

function applyTheme(choice: ThemeChoice) {
  document.documentElement.dataset.theme = resolveTheme(choice, window.matchMedia(DARK_QUERY).matches);
}

function subscribe(onChange: () => void) {
  const media = window.matchMedia(DARK_QUERY);
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  media.addEventListener("change", onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
    media.removeEventListener("change", onChange);
  };
}

/** Cycles 跟随系统 → 浅色 → 深色. `compact` shows the icon only (mobile bar). */
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const choice = useSyncExternalStore(subscribe, readChoice, () => "system" as ThemeChoice);
  const Icon = icons[choice];

  // Keeps <html data-theme> right when the choice changes in another tab or
  // the system flips between light and dark while "跟随系统" is selected.
  useEffect(() => {
    applyTheme(choice);
    const media = window.matchMedia(DARK_QUERY);
    const sync = () => applyTheme(readChoice());
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [choice]);

  function cycle() {
    const next = nextThemeChoice(choice);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Storage unavailable: the choice still applies to this page view.
    }
    applyTheme(next);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }

  const label = `外观：${THEME_LABELS[choice]}`;
  return (
    <button
      type="button"
      onClick={cycle}
      aria-label={`${label}，点击切换`}
      title={`${label}（点击切换）`}
      className={
        compact
          ? "focus-ring rounded-xl p-3 text-muted hover:bg-raised/70"
          : "focus-ring flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-muted hover:bg-raised/70"
      }
    >
      <Icon aria-hidden="true" size={18} />
      {compact ? null : <span>{label}</span>}
    </button>
  );
}
