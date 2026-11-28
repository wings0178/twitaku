const $ = id => document.getElementById(id);
const size = 50;
let offset = 0;
let filters = {query:'',uncategorized:true};
async function host(action,params) {
  const response = await chrome.runtime.sendMessage({type:'host',action,params});
  if (!response?.ok) throw Error(response?.error || 'PC保存庫に接続できません。');
  return response.data;
}
async function read(start) {
  const result = await host('organization_rows',{...filters,offset:start,limit:size});
  offset = start;
  $('output').textContent = ['分類: '+JSON.stringify(result.categories), ...result.items.map(row => JSON.stringify(row))].join('\n');
  $('previous').disabled = start === 0;
  $('next').disabled = !result.has_more;
}
async function run(work) {
  if (document.body.getAttribute('aria-busy') === 'true') return;
  document.body.setAttribute('aria-busy','true');
  $('status').textContent = '';
  try {await work();}
  catch (error) {$('status').textContent = error.message;}
  finally {document.body.removeAttribute('aria-busy');}
}
$('read').onsubmit = event => {
  event.preventDefault();
  void run(async () => {
    filters = {query:$('query').value,uncategorized:$('uncategorized').checked};
    await read(0);
  });
};
$('previous').onclick = () => run(() => read(Math.max(0,offset-size)));
$('next').onclick = () => run(() => read(offset+size));
$('write').onsubmit = event => {
  event.preventDefault();
  void run(async () => {
    let assignments;
    try {assignments = JSON.parse($('assignments').value);}
    catch {throw Error('JSONの形式を確認してください。');}
    const saved = await host('organize',{assignments});
    $('assignments').value = '';
    $('status').textContent = saved.posts + '件に分類を追加しました（追加 ' + saved.added + '件）。';
    await read(0);
  });
};
void run(() => read(0));
