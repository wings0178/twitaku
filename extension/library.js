import {words} from './sync/words.mjs';
import {icon,iconOnly} from './icons.js';
import {archiveActions, exportNotice} from './archive-actions.mjs';
import {createAttachments,createAvatar,closeViewer,videoSaveButton,releaseMedia,richText} from './media.js';
import './header.mjs';
const release='1.4.8';
const $=id=>document.getElementById(id);
const state={view:'all',category:'',query:'',offset:0,total:0,categories:[],current:null,prefs:{},busy:false,selectedVersion:null};
const views=[['all','すべて'],['uncategorized','未分類']];
let toastTimer,searchTimer;
const node=(tag,text,className)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el;};
function toast(text){$('toast').textContent=text;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,5500);}
async function request(payload){const r=await chrome.runtime.sendMessage(payload);if(!r?.ok)throw new Error(r?.error||'接続できません。');return r.data;}
const host=(action,params={})=>request({type:'host',action,params});
function safe(fn){return async(...args)=>{try{await fn(...args);}catch(e){toast(e.message);}};}
function filters(){return {view:state.view,category_id:state.category,query:state.query,sort:$('sort').value,from:$('from').value,to:$('to').value};}
function date(value){return value?new Date(value).toLocaleString('ja-JP',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'不明';}
function link(url,label){const a=node('a',label);if(/^https?:\/\//.test(url)){a.href=url;a.target='_blank';a.rel='noreferrer noopener';}return a;}
for(const [id,kind,label]of [['x-likes','likes','Xのいいね'],['x-bookmarks','bookmark','Xのブックマーク']]){
  const entry=$(id),indicator=icon('external');indicator.classList.add('nav-external-mark');
  entry.append(icon(kind),node('span',label,'nav-label'),indicator);
  entry.title=`${label}を別タブで開く`;entry.setAttribute('aria-label',entry.title);
}
$('x-likes').addEventListener('click',safe(async()=>{
  const b=$('x-likes');b.disabled=true;b.setAttribute('aria-busy','true');
  try{await request({type:'openMyLikes'});}finally{b.disabled=false;b.removeAttribute('aria-busy');}
}));
function dirty(){return state.current&&($('note').value!==state.current.note||[...$('detail-categories').querySelectorAll('input:checked')].map(x=>x.value).sort().join('|')!==[...state.current.category_ids].sort().join('|'));}
function allowSwitch(){return !dirty()||confirm('保存していないメモがあります。変更を破棄して移動しますか？');}
function navigation(stats){
  $('views').replaceChildren();$('categories').replaceChildren();
  for(const [id,label]of views){const b=node('button');b.dataset.view=id;b.title=label;b.setAttribute('aria-label',`${label} ${stats.counts[id]||0}件`);b.append(icon(id),node('span',label,'nav-label'),node('span',String(stats.counts[id]||0),'count'));b.classList.toggle('active',state.view===id&&!state.category);if(b.classList.contains('active'))b.setAttribute('aria-current','page');$('views').append(b);}
  for(const c of state.categories){const b=node('button');b.title=c.name;b.setAttribute('aria-label',c.name);b.append(icon('category'),node('span',c.name,'nav-label'));b.dataset.category=c.id;b.classList.toggle('active',state.category===c.id);if(b.classList.contains('active'))b.setAttribute('aria-current','page');$('categories').append(b);}
  const trash=document.querySelector('[data-view="trash"]');trash.classList.toggle('active',state.view==='trash');
  $('storage-path').textContent=stats.path;$('backup-date').textContent='バックアップ: '+(stats.last_backup?date(stats.last_backup):'未作成');
  if(stats.backup_error){$('connection').textContent=stats.backup_error;$('connection').hidden=false;}
}
function card(p){
  const b=node('article',undefined,'post');b.dataset.id=p.id;b.classList.toggle('selected',state.current?.id===p.id);
  const open=node('div',undefined,'post-open');
  const handle=p.author?.match(/@[\w]+/)?.[0]||'',name=(p.author||'投稿').split('@')[0].trim().replace(/\s*·.*$/,'')||handle;
  const avatar=createAvatar(p.avatar_url,name,state.prefs.showImages);
  const content=node('div',undefined,'post-content');
  const top=node('div',undefined,'post-top');
  top.append(node('span',name,'post-author'),node('span',handle,'post-handle'),node('span','·','post-separator'),node('time',(p.posted_at?'':'保存 ')+(p.posted_at||p.saved_at).slice(0,10),'post-date'));
  const trigger=node('button',undefined,'post-detail-trigger');trigger.type='button';trigger.setAttribute('aria-label',`${p.author||'投稿'}の詳細を開く`);trigger.append(top);
  const body=node('div',undefined,'post-preview');richText(body,p.preview||p.url,p);content.append(trigger,body);
  const tags=node('div',undefined,'post-bottom');
  for(const id of p.category_ids){const c=state.categories.find(c=>c.id===id);if(c)tags.append(node('span',c.name,'tag'));}
  if(p.note)tags.append(node('span','メモあり','tag'));
  content.append(tags);open.append(actionsUI.checkbox(p),avatar,content);b.append(open);
  b.append(createAttachments(p,{toast,images:state.prefs.showImages}));
  const actions=node('div',undefined,'post-actions');
  const heart=node('span',undefined,'post-mark likes');
  heart.setAttribute('aria-hidden','true');heart.append(icon('likes'));actions.append(heart);
  const classify=node('button');
  const unclassified = p.category_ids.length === 0;
  iconOnly(classify,'category',unclassified ? '未分類・分類を追加' : '分類を追加・外す');
  classify.classList.toggle('unassigned',unclassified);classify.dataset.action='classify';actions.append(classify);
  const trash=node('button');iconOnly(trash,p.deleted_at?'refresh':'trash',p.deleted_at?'ごみ箱から戻す':'ごみ箱へ移動');trash.dataset.action='trash';actions.append(trash);
  actions.append(actionsUI.shareButton(p));
  const original=link(p.original_url||p.url,'');original.append(icon('external'));original.title='元投稿を開く';original.setAttribute('aria-label','元投稿を開く');actions.append(original);b.append(actions);return b;
}
async function refresh({offset=state.offset,pageHistory=state.pageHistory,fromPagination=false}={}){
  const generation=(state.generation||0)+1;state.generation=generation;
  const data=await host('list',{filters:filters(),offset,limit:50});
  if(generation!==state.generation)return;
  state.offset=offset;state.total=data.total;state.pageSize=data.items.length;
  state.pageHistory=offset?pageHistory:[];
  releaseMedia($('posts'));$('posts').replaceChildren(...data.items.map(card));
  if(!data.items.length)$('posts').append(node('div',state.query?'検索結果はありません':'保存した投稿はありません','empty'));
  $('count').textContent=`${data.total.toLocaleString()}件`;
  $('title').textContent=state.category?state.categories.find(c=>c.id===state.category)?.name||'分類':(views.find(v=>v[0]===state.view)?.[1]||'ごみ箱');
  $('page').textContent=data.total?`${state.offset+1}–${state.offset+data.items.length} / ${data.total.toLocaleString()}`:'0件';
  $('prev').disabled=!state.offset;$('next').disabled=!data.has_more;
  if(fromPagination){
    $('title').focus({preventScroll:true});
    window.scrollTo({top:0,behavior:'instant'});
  }
  const stats=await host('stats');
  if(generation===state.generation)navigation(stats);
}
async function load(){
  try{
    await request({type:'retry'});
    const stats=await host('ping');state.categories=await host('categories');state.prefs=await request({type:'getPreferences'});
    document.documentElement.dataset.theme=state.prefs.theme;
    $('connection').hidden=true;navigation(stats);await refresh();
    const waiting=await request({type:'pending'});
    if(waiting.length){$('connection').textContent=`一時保管 ${waiting.length}件。設定から再試行してください。`;$('connection').hidden=false;}
  }catch(e){$('connection').hidden=false;$('connection').textContent=e.message;$('posts').replaceChildren(node('div','PC保存ツールへの接続を確認してください。','empty'));}
}
function renderDetail(p){
  $('mobile-pin').hidden = !('mobile_pin' in p) || Boolean(p.deleted_at);
  $('mobile-pin').textContent = words.priority;
  $('mobile-pin').setAttribute('aria-pressed', String(Boolean(p.mobile_pin)));
  state.current=p;state.selectedVersion=null;$('detail').hidden=false;
  $('author').textContent=p.author||'投稿';
  const scope={visible:'表示本文のみ',full:'全文確認済み',url_only:'本文未取得'};
  $('metadata').textContent=`保存 ${date(p.saved_at)} · ${scope[p.scope]}`;
  $('original').href=p.original_url||p.url;richText($('body'),p.text||'本文は保存されていません。',p);
  releaseMedia($('detail-media'));$('detail-media').replaceChildren(createAttachments(p,{toast,detail:true,images:state.prefs.showImages}));
  if (!p.context?.video && p.scope==='url_only') $('detail-media').append(videoSaveButton(p,toast));
  $('quote-link').replaceChildren();$('links').replaceChildren();
  $('note').value=p.note;$('detail-categories').replaceChildren();
  for(const c of state.categories){const label=node('label');const input=node('input');input.type='checkbox';input.value=c.id;input.checked=p.category_ids.includes(c.id);label.append(input,document.createTextNode(c.name));$('detail-categories').append(label);}
  iconOnly($('delete'),p.deleted_at?'refresh':'trash',p.deleted_at?'ごみ箱から戻す':'ごみ箱へ移動');
  $('versions').replaceChildren();$('versions-label').hidden=p.snapshots.length<2;
  const current=node('option','通常表示');current.value='';$('versions').append(current);
  for(const s of [...p.snapshots].reverse()){const option=node('option',`${date(s.captured_at)} · ${scope[s.scope]}`);option.value=s.id;$('versions').append(option);}
  for(const b of document.querySelectorAll('.post'))b.classList.toggle('selected',b.dataset.id===p.id);
}
async function apply(changes){
  if(!state.current)return;
  const categories=[...$('detail-categories').querySelectorAll('input:checked')].map(x=>x.value);
  const p=await host('update',{id:state.current.id,revision:state.current.revision,changes:{note:$('note').value,category_ids:categories,...changes}});
  renderDetail(p);await refresh();toast('変更を保存しました。');
}
document.querySelector('nav').addEventListener('click',safe(async e=>{
  const b=e.target.closest('button');if(!b||!b.dataset.view&&!b.dataset.category)return;if(!allowSwitch())return;
  state.view=b.dataset.view||'all';state.category=b.dataset.category||'';state.offset=0;$('detail').hidden=true;state.current=null;await refresh();
}));
let pickerPost;
const picker=node('dialog');picker.id='classify-dialog';picker.setAttribute('aria-label','分類');
const pickerHead=node('div',undefined,'dialog-head'),pickerClose=node('button');iconOnly(pickerClose,'close','閉じる');pickerClose.addEventListener('click',()=>picker.close());pickerHead.append(node('h2','分類'),pickerClose);
const choices=node('div',undefined,'classification-choices'),pickerSave=node('button','変更を保存','accent');pickerSave.id='classify-save';picker.append(pickerHead,choices,pickerSave);document.body.append(picker);
function drawChoices(ids){choices.replaceChildren();for(const c of state.categories){const label=node('label'),input=node('input');input.type='checkbox';input.value=c.id;input.checked=ids.includes(c.id);label.append(input,document.createTextNode(c.name));choices.append(label);}}
pickerSave.addEventListener('click',safe(async()=>{
  pickerSave.disabled=true;
  try{
    const ids=[...choices.querySelectorAll('input:checked')].map(x=>x.value),p=await host('update',{id:pickerPost.id,revision:pickerPost.revision,changes:{category_ids:ids}});
    if(state.current?.id===p.id&&state.current.revision===pickerPost.revision){
      state.current.revision=p.revision;state.current.category_ids=p.category_ids;
      for(const input of $('detail-categories').querySelectorAll('input'))input.checked=ids.includes(input.value);
    }
    picker.close();await refresh();toast('分類を保存しました。');
  }finally{pickerSave.disabled=false;}
}));
$('posts').addEventListener('click',safe(async e=>{
  if(e.target.closest('a,input,[data-share],.post-attachments'))return;
  const b=e.target.closest('[data-id]');if(!b)return;
  const action=e.target.closest('[data-action]')?.dataset.action;
  if(action==='classify'){
    pickerPost=await host('get',{id:b.dataset.id});
    state.categories=await host('categories');
    const ids=state.current?.id===pickerPost.id&&state.current.revision===pickerPost.revision?[...$('detail-categories').querySelectorAll('input:checked')].map(x=>x.value):pickerPost.category_ids;
    drawChoices(ids);picker.showModal();return;
  }
  if(action==='trash'){
    const p=await host('get',{id:b.dataset.id}),del=!p.deleted_at;
    const draft=state.current?.id===p.id&&dirty();
    if(del&&!confirm(draft?'未保存の編集を破棄し、投稿をごみ箱へ移動します。後から戻せます。':'投稿をごみ箱へ移動します。後から戻せます。'))return;
    await host('update',{id:p.id,revision:p.revision,changes:{deleted:del}});
    if(state.current?.id===p.id){state.current=null;$('detail').hidden=true;}await refresh();toast(del?'ごみ箱へ移動しました。':'ごみ箱から戻しました。');return;
  }
  if(!allowSwitch())return;renderDetail(await host('get',{id:b.dataset.id}));
}));
$('close-detail').addEventListener('click',()=>{if(allowSwitch()){$('detail').hidden=true;state.current=null;}});
$('mobile-pin').addEventListener('click',safe(async () => {
  const p = state.current;
  if (!p || p.deleted_at) return;
  const button = $('mobile-pin');
  button.disabled = true;
  try {
    const enabled = await host('mobile_pin', {id: p.id, enabled: !p.mobile_pin});
    if (state.current?.id === p.id) {
      state.current.mobile_pin = enabled;
      button.setAttribute('aria-pressed', String(enabled));
    }
    toast(enabled ? words.pinOn : words.pinOff);
  } finally { button.disabled = false; }
}));
$('save-detail').addEventListener('click',safe(()=>apply({})));
$('delete').addEventListener('click',safe(async()=>{const del=!state.current.deleted_at;if(del&&!confirm('投稿をごみ箱へ移動します。後から戻せます。'))return;await apply({deleted:del});$('detail').hidden=true;state.current=null;}));
$('versions').addEventListener('change',safe(async()=>{const s=$('versions').value?await host('snapshot',{post_id:state.current.id,id:$('versions').value}):state.current;richText($('body'),s.text||'本文未取得',s);releaseMedia($('detail-media'));$('detail-media').replaceChildren(createAttachments({...state.current,...s},{toast,detail:true,images:state.prefs.showImages}));}));
$('search-form').addEventListener('submit',safe(async e=>{e.preventDefault();state.query=$('search').value;state.offset=0;await refresh();}));
$('search').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(safe(async()=>{state.query=$('search').value;state.offset=0;await refresh();}),400);});
for(const id of ['sort','from','to'])$(id).addEventListener('change',safe(async()=>{state.offset=0;await refresh();}));
$('clear-dates').addEventListener('click',safe(async()=>{$('from').value='';$('to').value='';state.offset=0;await refresh();}));
$('refresh').addEventListener('click',safe(load));
$('prev').addEventListener('click',safe(()=>{
  const pageHistory=[...(state.pageHistory??[])];
  const offset=pageHistory.pop()??Math.max(0,state.offset-50);
  return refresh({offset,pageHistory,fromPagination:true});
}));
$('next').addEventListener('click',safe(()=>refresh({
  offset:state.offset+(state.pageSize||50),
  pageHistory:[...(state.pageHistory??[]),state.offset],
  fromPagination:true,
})));
for(const b of document.querySelectorAll('.dialog-close'))b.addEventListener('click',()=>b.closest('dialog').close());
$('add').addEventListener('click',()=>{$('add-dialog').showModal();$('add-url').focus();});
$('add-form').addEventListener('submit',safe(async e=>{
  e.preventDefault();const text=$('add-text').value;
  const r=await request({type:'save',params:{post:{url:$('add-url').value,text,scope:text?($('add-full').checked?'full':'visible'):'url_only'}}});
  $('add-dialog').close();$('add-form').reset();state.offset=0;
  toast(r.status==='saved'?'PC保存庫に保存しました。':'一時保管しました。設定から再試行してください。');await load();
}));
$('new-category').addEventListener('click',safe(async()=>{const name=prompt('分類名');if(!name?.trim())return;await host('category',{name});state.categories=await host('categories');await refresh();}));
async function renderSettings(){
  state.prefs=await request({type:'getPreferences'});
  $('show-buttons').checked=state.prefs.showButtons;$('auto-save-likes').checked=state.prefs.autoSaveLikes;$('theme').value=state.prefs.theme;
  $('show-images').checked=state.prefs.showImages;
  $('quick-categories').replaceChildren();$('manage-categories').replaceChildren();
  for(const c of state.categories){
    const label=node('label'),input=node('input');input.type='checkbox';input.value=c.id;input.checked=state.prefs.quickCategories.includes(c.id);label.append(input,document.createTextNode(c.name));$('quick-categories').append(label);
    const row=node('div',undefined,'manage-row');row.append(node('span',c.name));
    const rename=node('button','名前を変更');rename.addEventListener('click',safe(async()=>{const name=prompt('分類名',c.name);if(!name?.trim())return;await host('category',{id:c.id,name});state.categories=await host('categories');await renderSettings();await refresh();}));
    const del=node('button','削除');del.addEventListener('click',safe(async()=>{if(!confirm(`分類「${c.name}」を削除します。投稿本体は残ります。`))return;await host('category',{id:c.id,delete:true});state.categories=await host('categories');if(state.category===c.id)state.category='';await renderSettings();await refresh();}));row.append(rename,del);$('manage-categories').append(row);
  }
  $('settings-path').textContent=(await host('stats')).path;
  const items=await request({type:'pending'});$('pending-count').textContent=`${items.length}件`;$('pending-list').replaceChildren();
  for(const item of items){const row=node('div',undefined,'pending-row');row.append(node('span',item.url));const del=node('button','破棄');del.addEventListener('click',safe(async()=>{if(!confirm('まだPC保存庫に保存されていない一時保管を破棄しますか？'))return;await request({type:'discard',operation_id:item.operation_id});await renderSettings();}));row.append(del);$('pending-list').append(row);}
}
if (chrome.runtime.getManifest().version !== release) {
  $('extension-update').hidden = false;
  const updateButton = $('apply-extension-update');
  updateButton.addEventListener('click',safe(async () => {
    if (!allowSwitch()) return;
    updateButton.disabled = true;
    try {
      await chrome.storage.local.set({libraryReloadTarget:release});
      chrome.runtime.reload();
    } catch (error) {
      updateButton.disabled = false;
      throw error;
    }
  }));
}
$('settings').addEventListener('click',safe(async()=>{
  $('settings-dialog').showModal();
  try{await renderSettings();}catch(e){$('pending-list').textContent=e.message;const items=await request({type:'pending'});$('pending-count').textContent=`${items.length}件`;}
}));
$('save-settings').addEventListener('click',safe(async()=>{
  const ids=[...$('quick-categories').querySelectorAll('input:checked')].map(x=>x.value);
  if(ids.length>3)throw new Error('分類ボタンは3個まで選べます。');
  state.prefs=await request({type:'preferences',params:{quickCategories:ids,showButtons:$('show-buttons').checked,autoSaveLikes:$('auto-save-likes').checked,showImages:$('show-images').checked,theme:$('theme').value}});
  closeViewer();if(state.current)renderDetail(state.current);await refresh();
  document.documentElement.dataset.theme=$('theme').value;toast('設定を保存しました。');
}));
for(const [id,action]of [['open-folder','open_folder'],['open-desktop','open_desktop'],['choose-library','choose_library'],['import','import'],['restore','restore']])$(id).addEventListener('click',safe(async()=>{const r=await host(action);if(!r.cancelled){await load();await renderSettings();if(id==='import')toast(`${r.imported}件を追加、${r.skipped}件をスキップしました。`);}}));
$('backup').addEventListener('click',safe(async()=>{const r=await host('backup');toast('バックアップを作成しました。');$('settings-path').textContent=r.path;await refresh();}));
$('retry').addEventListener('click',safe(async()=>{const r=await request({type:'retry'});toast(r.remaining?`一時保管 ${r.remaining}件。${r.error||''}`:'一時保管をPC保存庫に保存しました。');await load();await renderSettings();}));
let exportIds = null;
const actionsUI = archiveActions({repaint:()=>void safe(refresh)(), exportPosts:openExport, toast, current:()=>state.current});
function updateExportSummary() {
  const scope = $('export-target').value;
  const count = exportIds?.length ?? state.total;
  $('export-summary').hidden = exportIds === null && scope !== 'filtered';
  $('export-summary').textContent = `${exportIds === null ? '現在の絞り込み' : '選んだ投稿'} ${count.toLocaleString()}件`;
  $('export-hint').textContent = exportNotice($('export-format').value, exportIds, count);
}
function openExport(ids = null) {
  exportIds = ids;
  $('export-target-label').hidden = ids !== null;
  $('export-result').replaceChildren();
  updateExportSummary();
  $('export-dialog').showModal();
}
$('export').addEventListener('click',()=>openExport());
for (const id of ['export-format','export-target']) $(id).addEventListener('change',()=> {
  $('export-result').replaceChildren();
  updateExportSummary();
});
const exportForm = $('export-form');
const exportSubmit = exportForm.querySelector('button[type=submit]');
const exportClose = exportForm.querySelector('.dialog-close');
$('export-dialog').addEventListener('cancel', event => {
  if (exportSubmit.disabled) event.preventDefault();
});
exportForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (exportSubmit.disabled) return;
  const format = $('export-format').value;
  const scope = $('export-target').value;
  const result = $('export-result');
  exportSubmit.disabled = exportClose.disabled = true;
  result.textContent = '保存先を選んでください。';
  try {
    if (exportIds !== null && !exportIds.length) return;
    const target = exportIds === null ? (scope === 'filtered' ? filters() : {view:scope}) : {view:'everything', ids:exportIds};
    const saved = await host('export_as', {format, filters:target});
    if (saved.cancelled) result.textContent = '';
    else {
      const images = saved.image_counts?.join(' · ') || '';
      result.replaceChildren(node('p', `${saved.count.toLocaleString()}件を書き出しました。`), node('p', saved.path, 'path'));
      if (images) result.append(node('p', images));
    }
  } catch (error) {
    result.textContent = error.message === '未対応の操作です。' || (format === 'image_html' && error.message === '書き出し形式が正しくありません。')
      ? 'ツイ拓のPC本体も1.4.4以降に更新してください。'
      : `書き出せませんでした。${error.message}`;
  } finally {
    exportSubmit.disabled = exportClose.disabled = false;
  }
});
for(const [id,name,label]of [['settings','settings','設定'],['refresh','refresh','更新'],['export','export','まとめて書き出す'],['prev','prev','前のページ'],['next','next','次のページ'],['close-detail','close','詳細を閉じる'],['new-category','add','分類を追加']])iconOnly($(id),name,label);
iconOnly(document.querySelector('#search-form button'),'search','検索');
document.querySelector('[data-view="trash"]').prepend(icon('trash'));
window.addEventListener('beforeunload',e=>{if(dirty()){e.preventDefault();e.returnValue='';}});
let folderRefreshPending = false;
const refreshMobileFolders = safe(async () => {
  if (!folderRefreshPending || dirty() || picker.open || $('settings-dialog').open) return;
  const previous = state.current;
  const categories = await host('categories');
  const current = previous && await host('get', {id: previous.id});
  if (previous !== state.current || dirty()) return;
  folderRefreshPending = false;
  state.categories = categories;
  if (state.category && !categories.some(category => category.id === state.category)) {
    state.category = '';
    state.offset = 0;
  }
  if (current && current.revision !== previous.revision) renderDetail(current);
  else if (current) {
    const version = $('versions').value;
    renderDetail(current);
    if (version) {
      $('versions').value = version;
      $('versions').dispatchEvent(new Event('change'));
    }
  }
  await refresh();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.mobileFoldersChanged) {
    folderRefreshPending = true;
    void refreshMobileFolders();
  }
});
window.addEventListener('focus', refreshMobileFolders);
picker.addEventListener('close', refreshMobileFolders);
$('settings-dialog').addEventListener('close', refreshMobileFolders);
await load();
