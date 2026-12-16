import en from './locales/en.json';
import zhCN from './locales/zh-CN.json';

export const SUPPORTED_LOCALES = ['en', 'zh-CN'];
export const STORAGE_KEY = 'bridgetap.locale';

const resources = {
  en,
  'zh-CN': zhCN
};
const listeners = new Set();
let currentLocale = 'en';
let initialized = false;

function readStoredLocale() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return SUPPORTED_LOCALES.includes(value) ? value : null;
  } catch {
    return null;
  }
}

function writeStoredLocale(locale) {
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // The language still switches for this page when storage is unavailable.
  }
}

export function detectLocale(languages = [navigator.language, ...(navigator.languages ?? [])]) {
  const stored = readStoredLocale();
  if (stored) return stored;
  for (const language of languages) {
    const tag = String(language ?? '').toLowerCase();
    if (tag === 'zh' || tag.startsWith('zh-')) return 'zh-CN';
    if (tag === 'en' || tag.startsWith('en-')) return 'en';
  }
  return 'en';
}

export function hasTranslation(key, locale = currentLocale) {
  return Object.prototype.hasOwnProperty.call(resources[locale] ?? {}, key) ||
    Object.prototype.hasOwnProperty.call(resources.en, key);
}

export function t(key, variables = {}, locale = currentLocale) {
  const template = resources[locale]?.[key] ?? resources.en[key] ?? key;
  return String(template).replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(variables, name) ? String(variables[name]) : match);
}

export function errorMessage(error, fallbackKey = 'error.invalidArchive', variables = {}) {
  const key = error?.i18nKey ?? (typeof error?.message === 'string' && hasTranslation(error.message) ? error.message : null);
  return t(key ?? fallbackKey, {...variables, ...(error?.variables ?? {})});
}

export function getLocale() {
  return currentLocale;
}

export function applyTranslations(root = document) {
  root.querySelectorAll('[data-i18n]').forEach(element => {
    element.textContent = t(element.dataset.i18n);
  });
  root.querySelectorAll('[data-i18n-attr]').forEach(element => {
    for (const binding of element.dataset.i18nAttr.split(';')) {
      const separator = binding.indexOf(':');
      if (separator < 1) continue;
      const attribute = binding.slice(0, separator).trim();
      const key = binding.slice(separator + 1).trim();
      element.setAttribute(attribute, t(key));
    }
  });
}

function updateSwitcher() {
  document.querySelectorAll('.language-switch [data-locale]').forEach(button => {
    const active = button.dataset.locale === currentLocale;
    button.setAttribute('aria-pressed', String(active));
  });
}

export function setLocale(locale, {persist = true, notify = true} = {}) {
  if (!SUPPORTED_LOCALES.includes(locale)) return currentLocale;
  const changed = locale !== currentLocale;
  currentLocale = locale;
  if (persist) writeStoredLocale(locale);
  document.documentElement.lang = locale;
  applyTranslations();
  updateSwitcher();
  if (changed && notify) {
    for (const listener of listeners) listener(locale);
  }
  return currentLocale;
}

export function onLocaleChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function initI18n() {
  if (initialized) return currentLocale;
  initialized = true;
  currentLocale = detectLocale();
  document.addEventListener('click', event => {
    const button = event.target.closest('.language-switch [data-locale]');
    if (button) setLocale(button.dataset.locale);
  });
  setLocale(currentLocale, {persist: false, notify: false});
  return currentLocale;
}
