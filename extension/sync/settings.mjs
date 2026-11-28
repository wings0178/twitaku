import {language, words} from './words.mjs';
import {defaults} from './config.mjs';

const $ = id => document.getElementById(id);
const status = $('sync-status');
const form = $('sync-login');
const site = $('site');
if (defaults.siteUrl) {
  site.href = defaults.siteUrl;
  site.hidden = false;
}
if (defaults.projectId && defaults.apiKey) $('connection-setup').hidden = true;

async function request(type, params) {
  const response = await chrome.runtime.sendMessage({type, params});
  if (!response?.ok) throw new Error(response?.error || '拡張機能を更新してから開き直してください。');
  return response.data;
}

function render(info) {
  if (!info) return;
  form.hidden = info.running;
  $('sync-actions').hidden = !info.running;
  $('account').textContent = info.email;
  if (document.activeElement !== $('project')) $('project').value = info.projectId || defaults.projectId;
  if (document.activeElement !== $('key')) $('key').value = info.apiKey || defaults.apiKey;
  const usage = info.running && info.usage;
  const capacity = usage && words.usage(usage.count, usage.total, usage.bytes, usage.pins);
  status.textContent = [info.status, capacity, info.syncedAt && words.lastSync(new Date(info.syncedAt).toLocaleString(language))].filter(Boolean).join(' · ');
}

let busy = false;
async function run(action) {
  if (busy) return;
  busy = true;
  const buttons = document.querySelectorAll('button');
  for (const button of buttons) button.disabled = true;
  try { await action(); }
  catch (error) { status.textContent = error.message; }
  finally { busy = false; for (const button of buttons) button.disabled = false; }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  const create = event.submitter?.id === 'create-account';
  const password = $('password').value;
  $('password').value = '';
  run(async () => {
    status.textContent = create ? 'アカウントを作成中…' : 'ログイン中…';
    render(await request('mobileSyncConnect', {
      projectId: $('project').value, apiKey: $('key').value,
      email: $('email').value.trim(), password, create,
    }));
    status.textContent = '同期中…';
    render(await request('mobileSyncNow'));
  });
});
$('sync-now').addEventListener('click', () => run(async () => {
  status.textContent = '同期中…';
  render(await request('mobileSyncNow'));
}));
$('disconnect').addEventListener('click', () => run(async () => render(await request('mobileSyncDisconnect'))));
run(async () => render(await request('mobileSyncInfo')));
setInterval(async () => {
  if (busy || document.hidden || !form.hidden) return;
  try { render(await request('mobileSyncInfo')); } catch {}
}, 5000);
