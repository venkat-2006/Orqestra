const storageKey = 'orqestra:theme';
export const scheme = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : undefined;

export function readTheme() {
  try {
    const saved = globalThis.localStorage?.getItem(storageKey);
    if (['dark', 'light', 'system'].includes(saved)) return saved;
  } catch { /* Storage can be unavailable in private browser contexts. */ }
  return 'dark';
}

export function applyTheme(theme) {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme === 'system' ? (scheme?.matches ? 'dark' : 'light') : theme;
  }
}

export function saveTheme(theme) {
  try { localStorage.setItem(storageKey, theme); } catch { /* Use the selected theme for this page. */ }
  applyTheme(theme);
}
