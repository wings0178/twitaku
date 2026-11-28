const extension = location.protocol === 'chrome-extension:';
const phone = location.protocol === 'https:' || location.protocol === 'http:';
document.documentElement.dataset.surface = phone ? 'web' : 'pc';
if (!extension) {
  for (const element of document.querySelectorAll('[data-extension-only]')) element.hidden = true;
}
if (phone && location.hash.startsWith('#mobile-')) {
  const target = document.getElementById(location.hash.slice(1));
  requestAnimationFrame(() => target?.scrollIntoView());
}
