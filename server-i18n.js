import en from './locales/en.json' with {type: 'json'};
import zhCN from './locales/zh-CN.json' with {type: 'json'};

const resources = {
  en,
  'zh-CN': zhCN
};

export function requestLocale(request) {
  const headers = request?.headers;
  const header = String(
    typeof headers?.get === 'function'
      ? headers.get('accept-language') ?? ''
      : headers?.['accept-language'] ?? ''
  );
  for (const part of header.split(',')) {
    const language = part.trim().split(';')[0].toLowerCase();
    if (language === 'zh' || language.startsWith('zh-')) return 'zh-CN';
    if (language === 'en' || language.startsWith('en-')) return 'en';
  }
  return 'en';
}

export function serverT(locale, key, variables = {}) {
  const template = resources[locale]?.[key] ?? resources.en[key] ?? key;
  return String(template).replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(variables, name) ? String(variables[name]) : match);
}
