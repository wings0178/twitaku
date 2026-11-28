import {language, localePicker, words} from './sync/words.mjs';

const details = document.getElementById('development-prompts');
for (const key of ['provenance', 'origin', 'user', 'answer', 'summary']) {
  const element = details.querySelector(`[data-copy="${key}"]`);
  element.textContent = words[key];
  element.lang = language;
}
localePicker(document.getElementById('help-language'), () => location.reload());
