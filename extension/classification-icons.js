import {classificationEntries, classificationGroups} from './classification-catalog.js';

const svgNS = 'http://www.w3.org/2000/svg';
const normalize = value => (value || '').normalize('NFKC').toLowerCase();
const tokenize = value => normalize(value).split(/[\s・、／/＆&+]+/u).filter(Boolean);
const entries = classificationEntries.map(([id, label, words, paths]) => ({
  id, label, paths, aliases: tokenize(label), keywords: tokenize(words),
  searchable: normalize(`${id} ${label} ${words}`),
}));
const byId = new Map(entries.map(entry => [entry.id, entry]));
const preferences = new Map();

export function validClassificationIcon(value) {
  return typeof value === 'string' && (value === '' || value === 'none' || /^[a-z0-9][a-z0-9-]{0,39}$/.test(value));
}

export function suggestedClassificationIcons(name) {
  if (preferences.has(name)) return preferences.get(name);
  const parts = tokenize(name);
  const fullName = normalize(name).trim();
  const score = entry => (normalize(entry.label) === fullName ? 20 : 0) + parts.reduce((total, part) => {
    if (entry.aliases.includes(part)) return total + 8;
    if (entry.keywords.includes(part)) return total + 5;
    if (entry.keywords.some(word => word.length > 1 && /[^\x00-\x7f]/u.test(word) && part.includes(word))) return total + 3;
    return total;
  }, 0);
  const result = entries.map(entry => ({entry, score: score(entry)})).filter(choice => choice.score > 0)
    .sort((a, b) => b.score - a.score).slice(0, 6).map(({entry}) => entry);
  if (preferences.size >= 256) preferences.clear();
  preferences.set(name, result);
  return result;
}

export function classificationIcon(item, fallback = '') {
  if (item?.icon === 'none') return null;
  const automatic = item?.icon ? undefined : suggestedClassificationIcons(item?.name)[0];
  const entry = byId.get(item?.icon) || automatic || byId.get(fallback);
  if (!entry) return null;
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'classification-icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '24');
  svg.setAttribute('height', '24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.innerHTML = entry.paths;
  return svg;
}

function make(tag, className, label) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (label) element.textContent = label;
  return element;
}

export function prependClassificationIcon(element, item, fallback = '') {
  const svg = classificationIcon(item, fallback);
  if (svg) element.prepend(svg);
  return element;
}

export function classificationPicker(nameInput, value = '', fallback = 'tag') {
  let selected = validClassificationIcon(value) ? value : '';
  const element = make('fieldset', 'classification-picker');
  element.append(make('legend', '', 'アイコン'));
  const primary = make('div', 'classification-options');
  const suggested = make('div', 'classification-grid');
  const browsing = make('details', 'classification-browse');
  const search = make('input', 'classification-search');
  search.type = 'search';
  search.placeholder = 'アイコンを検索';
  search.setAttribute('aria-label', 'アイコンを検索');
  const results = make('div', 'classification-results');
  const empty = make('p', 'classification-empty', '該当するアイコンはありません。');
  browsing.append(make('summary', '', 'すべてのアイコン'), search, results, empty);
  element.append(primary, suggested, browsing);

  function choice(id, label, icon = id) {
    const button = make('button', 'classification-option');
    button.type = 'button';
    button.dataset.classificationChoice = id;
    button.setAttribute('aria-pressed', String(id === selected));
    const image = classificationIcon({icon});
    if (image) button.append(image);
    button.append(make('span', '', label));
    return button;
  }

  function refreshSuggestions() {
    const matches = suggestedClassificationIcons(nameInput.value);
    primary.replaceChildren(choice('', '自動', matches[0]?.id || fallback), choice('none', 'アイコンなし'));
    const current = byId.get(selected);
    if (current && !matches.includes(current)) primary.append(choice(current.id, current.label));
    suggested.replaceChildren(...matches.map(entry => choice(entry.id, entry.label)));
    suggested.hidden = !matches.length;
  }

  function browse() {
    const query = tokenize(search.value);
    const groupNodes = [];
    for (const [label, start, end] of classificationGroups) {
      const items = entries.slice(start, end).filter(entry => query.every(part => entry.searchable.includes(part) || label.includes(part)));
      if (!items.length) continue;
      const section = make('section', 'classification-group');
      const grid = make('div', 'classification-grid');
      grid.replaceChildren(...items.map(entry => choice(entry.id, entry.label)));
      section.append(make('h3', '', label), grid);
      groupNodes.push(section);
    }
    results.replaceChildren(...groupNodes);
    empty.hidden = !!groupNodes.length;
  }

  element.addEventListener('click', event => {
    const button = event.target.closest('button[data-classification-choice]');
    if (!button) return;
    const old = primary.lastElementChild;
    selected = button.dataset.classificationChoice;
    if (old?.dataset.classificationChoice && old.dataset.classificationChoice !== 'none' && old !== button) old.remove();
    if (byId.has(selected) && ![...suggested.children].some(choice => choice.dataset.classificationChoice === selected) &&
        ![...primary.children].some(choice => choice.dataset.classificationChoice === selected)) {
      primary.append(choice(selected, byId.get(selected).label));
    }
    for (const item of element.querySelectorAll('[data-classification-choice]')) {
      item.setAttribute('aria-pressed', String(selected === item.dataset.classificationChoice));
    }
  });
  browsing.addEventListener('toggle', () => { if (browsing.open && !results.hasChildNodes()) browse(); });
  search.addEventListener('input', browse);
  search.addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault(); });
  nameInput.addEventListener('input', refreshSuggestions);
  refreshSuggestions();
  return {element, get value() { return selected; }, dispose() { nameInput.removeEventListener('input', refreshSuggestions); }};
}
