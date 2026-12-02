const extension = location.protocol === 'chrome-extension:';
document.documentElement.dataset.surface = 'pc';
if (!extension) {
  for (const element of document.querySelectorAll('[data-extension-only]')) element.hidden = true;
}
