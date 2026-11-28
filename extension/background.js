import {publisher} from './sync/publisher.mjs';

const HOST = 'jp.local.x_library';
const ownOrigin = chrome.runtime.getURL('');
let flushing;
// Keep saves, removals and retries in order, including an automatic like save.
let saveActions=Promise.resolve();
function serialSave(action) {
  const result=saveActions.then(action,action);
  saveActions=result.catch(()=>{});
  return result;
}

function connectionError(message) {
  if (/forbidden|access.*denied/i.test(message||'')) return 'この拡張IDはPC接続に登録されていません。正式なextensionフォルダーを読み込んでください。';
  if (/not found|not registered/i.test(message||'')) return 'PC接続が未登録です。本体の「接続設定を登録.cmd」を実行してから、一覧を開き直してください。';
  if (/exited|failed to start/i.test(message||'')) return 'PC保存ツールを起動できません。本体が移動している場合は「接続設定を登録.cmd」を再実行してください。';
  return 'PC保存ツールとの接続が切れました。一覧を開き直してください。';
}

function createNativeConnection() {
  let connection, idleTimer;
  const inflight = new Map();
  function disconnectSoon() {
    clearTimeout(idleTimer);
    if (!inflight.size) idleTimer = setTimeout(() => { connection?.disconnect(); connection = null; }, 5000);
  }
  return function native(action, params = {}) {
    return new Promise((resolve, reject) => {
      clearTimeout(idleTimer);
      if (!connection) {
        try { connection = chrome.runtime.connectNative(HOST); }
        catch (e) { reject(e); return; }
        const port = connection;
        port.onMessage.addListener(response => {
          const task = inflight.get(response.id);
          if (!task) return;
          inflight.delete(response.id); clearTimeout(task.timer);
          if (response.ok) task.resolve(response.data);
          else task.reject(new Error(response.error || '保存ツールで処理できませんでした。'));
          disconnectSoon();
        });
        port.onDisconnect.addListener(() => {
          const error = chrome.runtime.lastError?.message;
          if (connection === port) connection = null;
          for (const [id, task] of inflight) { clearTimeout(task.timer); task.reject(new Error(connectionError(error))); inflight.delete(id); }
        });
      }
      const id = crypto.randomUUID();
      const timer = setTimeout(() => { inflight.delete(id); reject(new Error(action === 'export_as' ? '保存処理の応答がありません。保存先を確認してください。' : '処理の応答がありません。一時保管は残っています。')); disconnectSoon(); }, action === 'export_as' && params.format === 'image_html' ? 900000 : ['choose_library','import','restore','export_as'].includes(action) ? 240000 : 20000);
      inflight.set(id, {resolve, reject, timer});
      try { connection.postMessage({version:1, id, action, params}); }
      catch (e) { clearTimeout(timer); inflight.delete(id); reject(e); }
    });
  };
}
const native = createNativeConnection();
// A save dialog must not hold up likes and other archive requests.
const nativeExport = createNativeConnection();
const mobileSync = publisher(createNativeConnection(), undefined, () =>
  chrome.storage.local.set({mobileFoldersChanged: crypto.randomUUID()}));

function database() {
  return new Promise((resolve,reject) => {
    const req = indexedDB.open('x-library-outbox', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('requests', {keyPath:'operation_id'});
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new Error('一時保管領域を開けません。'));
  });
}
async function outbox(mode, run) {
  const db = await database();
  return new Promise((resolve,reject) => {
    const tx = db.transaction('requests',mode); const store = tx.objectStore('requests');
    let value;
    try { run(store, x=>value=x); } catch(e) { tx.abort(); reject(e); }
    tx.oncomplete = () => { db.close(); resolve(value); };
    tx.onerror = tx.onabort = () => { db.close(); reject(new Error('一時保管できません。容量を確認してください。')); };
  });
}
const pending = () => outbox('readonly', (s, done) => { const r=s.getAll(); r.onsuccess=()=>done(r.result); });
const remove = id => outbox('readwrite', s=>s.delete(id));
async function enqueue(params) {
  const list = await pending();
  const bytes = new TextEncoder().encode(JSON.stringify(list)).length;
  if (list.length >= 1000 || bytes + new TextEncoder().encode(JSON.stringify(params)).length > 40*1024*1024) throw new Error('一時保管が上限です。保存庫に接続して再試行してください。');
  await outbox('readwrite', s=>s.put({...params,queued_at:new Date().toISOString()}));
}
async function flush() {
  if (flushing) return flushing;
  flushing = (async()=> {
    const results={};
    for (const item of await pending()) {
      try { results[item.operation_id]=await native('save',item); await remove(item.operation_id); }
      catch(e) { return {results,remaining:(await pending()).length,error:e.message}; }
    }
    return {results,remaining:0};
  })().finally(()=>{flushing=null;});
  return flushing;
}
async function prefs() {
  return (await chrome.storage.local.get({quickCategories:['reference','idea'],showButtons:true,autoSaveLikes:true,showImages:true,theme:'light'}));
}
async function publicSettings() {
  return {...await prefs(),categories:[]};
}
async function save(params) {
  if (!params || typeof params.post?.url !== 'string' || !/^https?:\/\//.test(params.post.url)) throw new Error('保存するURLを確認してください。');
  const item={post:params.post,category_ids:params.category_ids||[],important:params.important===true,liked:params.liked===true,operation_id:params.operation_id||crypto.randomUUID()};
  await enqueue(item);
  let result=await flush();
  // An earlier flush may have finished before this item was enqueued.
  if (!result.results[item.operation_id] && (await pending()).some(x=>x.operation_id===item.operation_id)) result=await flush();
  if (result.results[item.operation_id]) return result.results[item.operation_id];
  return {status:'pending',operation_id:item.operation_id,error:result.error||'一時保管しました。保存一覧から再試行してください。'};
}
// Only the two added X buttons may change their own post's saved state.
const postActions=new Map();
async function toggleSaved(message) {
  const sid=message.source_id,kind=message.kind;
  if(typeof sid!=='string'||!/^\d{1,30}$/.test(sid)||kind!=='save')throw new Error('操作する投稿を確認してください。');
  const url=new URL(message.post?.url);
  if(!['https://x.com','https://twitter.com'].includes(url.origin)||url.pathname.match(/\/status\/(\d+)(?:\/|$)/)?.[1]!==sid)throw new Error('投稿URLが一致しません。');
  if(postActions.has(sid))throw new Error('処理中です。少し待って再試行してください。');
  const task=serialSave(async()=>{
    // Commit older queued saves first so retry cannot silently undo a removal.
    const queued=await flush();
    if(queued.remaining)throw new Error('一時保管を送信できません。一覧から再試行してから取り消してください。');
    const exists=(await native('statuses',{source_ids:[sid]}))[sid];
    if(exists){
      const record=await native('get',{id:exists.id});
      if(record.source!=='x'||record.source_id!==sid||record.deleted_at)throw new Error('保存状態が変わりました。もう一度押してください。');
      const changes={deleted:true};
      await native('update',{id:record.id,revision:record.revision,changes});
      return {status:'removed',saved:false};
    }
    const result=await save({post:message.post});
    if(result.status!=='saved')return result;
    const state=(await native('statuses',{source_ids:[sid]}))[sid];
    return {...result,saved:!!state};
  });
  postActions.set(sid,task);
  try{return await task;}finally{postActions.delete(sid);}
}
async function openMyLikes() {
  const tab=await chrome.tabs.create({url:'https://x.com/home'});
  const deadline=Date.now()+15000;
  while(Date.now()<deadline){
    let response;
    try{response=await chrome.tabs.sendMessage(tab.id,{type:'ownLikesURL'});}catch{/* The new tab's content script may not be ready. */}
    if(response?.url){
      const url=new URL(response.url);
      if(url.origin==='https://x.com'&&/^\/[A-Za-z0-9_]{1,15}\/likes$/.test(url.pathname)&&!url.search&&!url.hash){
        await chrome.tabs.update(tab.id,{url:url.href});return {opened:true};
      }
    }
    // Only while opening this requested page; never scan other tabs or accounts.
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  throw new Error('開いたXでログインを確認し、「Xのいいね」をもう一度押してください。');
}
async function route(message,sender) {
  if (!message || typeof message.type!=='string') throw new Error('要求形式が正しくありません。');
  const trusted=sender.url?.startsWith(ownOrigin);
  let xPage=false;
  try { xPage=['https://x.com','https://twitter.com'].includes(new URL(sender.url).origin); } catch {}
  if (!trusted && !xPage) throw new Error('このページからは利用できません。');
  if (message.type==='settings') return publicSettings();
  if (message.type==='save') return serialSave(()=>save(message.params));
  if (message.type==='toggleSaved') return toggleSaved(message);
  if (message.type==='statuses') return native('statuses',{source_ids:message.source_ids});
  if (message.type==='open') { await chrome.tabs.create({url:chrome.runtime.getURL('library.html')}); return {}; }
  if (!trusted) throw new Error('保存一覧から操作してください。');
  if (sender.url === chrome.runtime.getURL('sync.html')) {
    if (message.type === 'mobileSyncInfo') return mobileSync.info();
    if (message.type === 'mobileSyncConnect') return mobileSync.connect(message.params);
    if (message.type === 'mobileSyncNow') return mobileSync.syncNow();
    if (message.type === 'mobileSyncDisconnect') return mobileSync.disconnect();
  }
  if (message.type==='openMyLikes') return openMyLikes();
  if (message.type==='host') {
    const send = message.action === 'export_as' ? nativeExport : native;
    return send(message.action,message.params);
  }
  if (message.type==='retry') return serialSave(flush);
  if (message.type==='pending') return (await pending()).map(x=>({operation_id:x.operation_id,url:x.post.url,queued_at:x.queued_at}));
  if (message.type==='discard') { await remove(message.operation_id); return {}; }
  if (message.type==='preferences') { await chrome.storage.local.set(message.params); return prefs(); }
  if (message.type==='getPreferences') return prefs();
  throw new Error('未対応の操作です。');
}
chrome.runtime.onMessage.addListener((message,sender,respond) => {
  route(message,sender).then(data=>respond({ok:true,data})).catch(e=>respond({ok:false,error:e.message})); return true;
});
chrome.action.onClicked.addListener(()=>chrome.tabs.create({url:chrome.runtime.getURL('library.html')}));
chrome.runtime.onInstalled.addListener(async()=> {
  chrome.contextMenus.removeAll(()=> {
    chrome.contextMenus.create({id:'xl-save-link',title:'ツイ拓に保存',contexts:['link'],targetUrlPatterns:['https://x.com/*/status/*','https://twitter.com/*/status/*']});
    chrome.contextMenus.create({id:'xl-save-page',title:'ツイ拓にページを保存',contexts:['page','selection']});
  });
  const marker=await chrome.storage.local.get('libraryReloadTarget');
  if(marker.libraryReloadTarget===chrome.runtime.getManifest().version){
    await chrome.storage.local.remove('libraryReloadTarget');
    await chrome.tabs.create({url:chrome.runtime.getURL('library.html')});
  }
});
chrome.contextMenus.onClicked.addListener(async(info,tab)=> {
  const url=info.linkUrl||info.pageUrl||tab?.url;
  if (!/^https?:\/\//.test(url||'')) return;
  try {
    await serialSave(()=>save({post:{url,text:info.selectionText||'',scope:info.selectionText?'visible':'url_only'}}));
    await chrome.tabs.create({url:chrome.runtime.getURL('library.html')});
  } catch { await chrome.tabs.create({url:chrome.runtime.getURL('library.html')}); }
});
chrome.runtime.onStartup.addListener(()=>serialSave(flush).catch(()=>{}));
