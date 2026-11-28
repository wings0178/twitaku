/* X-specific DOM adapter. No network/API interception, no cookie access. */
(()=>{
  const scope='[data-xl-controls]';
  const observed=new WeakSet(), states=new WeakMap(), hrefObservers=new WeakMap(), visible=new Set(), candidates=new Set();
  let settings={categories:[],showButtons:true,autoSaveLikes:true}, scheduled=false, statusTimer;
  const likeAttempts=new WeakMap();
  chrome.runtime.onMessage.addListener((request,sender,respond)=>{
    if(request?.type!=='ownLikesURL'||sender.id!==chrome.runtime.id)return;
    const profile=document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    let url='';
    try{
      const parsed=new URL(profile?.href),handle=parsed.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/?$/)?.[1];
      if(['https://x.com','https://twitter.com'].includes(parsed.origin)&&handle&&!/^(home|explore|notifications|messages|settings|compose|i)$/i.test(handle))url=`https://x.com/${handle}/likes`;
    }catch{}
    respond({url});
  });
  const reloadMessage='ツイ拓との接続が切れました。このXタブを再読み込みしてください。';
  let needsReload=false;
  function showReloadNotice() {
    if(needsReload)return;
    needsReload=true;
    const notice=document.createElement('div');
    notice.dataset.xlReload='';
    const text=document.createElement('span');
    text.setAttribute('role','status');
    text.textContent=reloadMessage;
    const reload=document.createElement('button');
    reload.type='button';
    reload.textContent='Xタブを再読み込み';
    reload.addEventListener('click',event=>{
      if(event.isTrusted)location.reload();
    });
    notice.append(text,reload);
    document.body.append(notice);
  }
  function checkContext() {
    if(!chrome.runtime?.id)showReloadNotice();
    return !needsReload;
  }
  const message=async payload=>{
    if(!checkContext())throw new Error(reloadMessage);
    let response;
    try {
      response=await chrome.runtime.sendMessage(payload);
    } catch(error) {
      if(!chrome.runtime?.id||/extension context invalidated/i.test(error.message||'')){
        showReloadNotice();
        throw new Error(reloadMessage);
      }
      throw error;
    }
    if(!response?.ok)throw new Error(response?.error||'ツイ拓と通信できません。');
    return response.data;
  };
  const checkVisibleTab=()=>{if(document.visibilityState==='visible')checkContext();};
  document.addEventListener('visibilitychange',checkVisibleTab);
  window.addEventListener('focus',checkVisibleTab);
  window.addEventListener('pageshow',checkVisibleTab);
  const postArticle=node=>node instanceof Element?node.closest('article[data-testid="tweet"],article'):null;
  function primary(article){
    for(const time of article.querySelectorAll('time')){
      const a=time.closest('a[href*="/status/"]');
      if(a && postArticle(a)===article) return a;
    }
    return [...article.querySelectorAll('a[href*="/status/"]')].find(a=>postArticle(a)===article)||null;
  }
  function postId(article){return primary(article)?.href.match(/\/status\/(\d+)/)?.[1]||null;}
  function thumbnail(raw){
    try{const u=new URL(raw);return u.protocol==='https:'&&u.hostname==='pbs.twimg.com'&&!u.port&&!u.username&&!u.password&&/^\/(media|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb|card_img|ad_img)\/[\w./-]+$/.test(u.pathname)&&!u.pathname.includes('..')?u.href:'';}catch{return '';}
  }
  function captureImages(article,root=article,exclude=null,id=postId(article)){
    const media=[];
    for(const img of root.querySelectorAll('[data-testid="tweetPhoto"] img')){
      if(postArticle(img)!==article)continue;
      if(exclude?.contains(img))continue;
      const photoLink=img.closest('a[href*="/status/"]');
      // Quoted posts can share the outer article; don't attach their photos to it.
      if(photoLink&&photoLink.href.match(/\/status\/(\d+)/)?.[1]!==id)continue;
      const quote=img.closest('[data-testid="quoteTweet"],[role="link"]');
      if(root===article&&quote&&[...quote.querySelectorAll('a[href*="/status/"]')].some(a=>a.href.match(/\/status\/(\d+)/)?.[1]!==id))continue;
      try{
        const u=new URL(img.currentSrc||img.src);
        if(u.protocol!=='https:'||u.hostname!=='pbs.twimg.com'||u.port||!/^\/media\/[\w.-]+$/.test(u.pathname))continue;
        const key=u.pathname.replace(/\.(jpg|jpeg|png|webp)$/i,'');
        if(media.some(m=>new URL(m.url).pathname.replace(/\.(jpg|jpeg|png|webp)$/i,'')===key))continue;
        media.push({url:u.href,alt:(img.alt==='Image'?'':img.alt).slice(0,2000),width:img.naturalWidth||0,height:img.naturalHeight||0});
        if(media.length===4)break;
      }catch{}
    }
    let avatar_url='';
    for(const img of root.querySelectorAll('[data-testid^="UserAvatar-Container"] img')){
      if(exclude?.contains(img))continue;
      try{const u=new URL(img.currentSrc||img.src);if(u.protocol==='https:'&&u.hostname==='pbs.twimg.com'&&!u.port&&/^\/profile_images\/[\w./-]+$/.test(u.pathname)){avatar_url=u.href;break;}}catch{}
    }
    return {media,avatar_url};
  }
  function extras(root,exclude){
    const own=selector=>[...root.querySelectorAll(selector)].find(e=>!exclude?.contains(e));
    const result={},player=own('video,[data-testid="videoPlayer"],[data-testid="videoComponent"]');
    const body=own('[data-testid="tweetText"]');
    if(body){
      const text=body.innerText,items=[];let cursor=0;
      for(const a of body.querySelectorAll('a[href]')){
        const label=a.innerText,url=expandedLink(a),start=text.indexOf(label,cursor);
        if(label&&url&&start>=0){items.push({text:label.slice(0,2048),url:url.slice(0,2048),start});cursor=start+label.length;}
        if(items.length===50)break;
      }
      if(items.length)result.link_items=items;
    }
    if(player){
      const video=player.matches('video')?player:player.querySelector('video');
      const img=player.querySelector('img');
      const bg=[player,...player.querySelectorAll('[style]')].map(e=>e.style.backgroundImage?.match(/url\(["']?(.*?)["']?\)/)?.[1]).find(Boolean);
      result.video={poster_url:thumbnail(video?.poster||img?.currentSrc||img?.src||bg||'')};
    }
    const wrapper=own('[data-testid="card.wrapper"],[data-testid="card.layoutLarge.media"],[data-testid="card.layoutSmall.media"]');
    if(wrapper){
      const a=wrapper.matches('a[href]')?wrapper:wrapper.querySelector('a[href]')||wrapper.closest('a[href]')||own('[data-testid="tweetText"] a[href]');
      const url=expandedLink(a);
      if(url){const img=wrapper.querySelector('img');result.card={url:url.slice(0,2048),title:(wrapper.innerText||a.title||'').slice(0,500),image_url:thumbnail(img?.currentSrc||img?.src||'')};}
    }
    return result;
  }
  function expandedLink(a){
    if(!a)return '';
    for(const value of [a.getAttribute('data-expanded-url'),a.title,a.href])try{const u=new URL(value);if(['https:','http:'].includes(u.protocol)&&!u.username&&!u.password)return u.href;}catch{}
    return '';
  }
  function capture(article){
    const anchor=primary(article);
    if(!anchor)throw new Error('投稿URLを取得できません。リンクの右クリック保存を利用してください。');
    const quote=[...article.querySelectorAll('a[href*="/status/"]')].find(a=>postArticle(a)===article&&a.href.match(/\/status\/(\d+)/)?.[1]!==postId(article));
    let qr=quote?.closest('[data-testid="quoteTweet"]')||null;
    if(quote&&!qr)for(let parent=quote.parentElement;parent&&parent!==article;parent=parent.parentElement){if(parent.getAttribute('role')==='link'&&parent.querySelector('[data-testid="tweetText"],[data-testid="tweetPhoto"]')){qr=parent;break;}}
    const own=selector=>[...article.querySelectorAll(selector)].find(el=>postArticle(el)===article&&!qr?.contains(el));
    const text=own('[data-testid="tweetText"]'),author=own('[data-testid="User-Name"]');
    const context=extras(article,qr);
    if(quote){
      const q={url:quote.href.slice(0,2048),text:qr?.querySelector('[data-testid="tweetText"]')?.innerText.slice(0,20000)||'',author:qr?.querySelector('[data-testid="User-Name"]')?.innerText.replace(/\n/g,' ').slice(0,512)||'',posted_at:qr?.querySelector('time')?.dateTime||'',media:qr?captureImages(article,qr,null,quote.href.match(/\/status\/(\d+)/)?.[1]).media:[]};
      context.quote={...q,...(qr?extras(qr):{})};
    }
    const links=[...new Set([...(text?[...text.querySelectorAll('a[href]')].map(expandedLink):[]),context.card?.url].filter(Boolean))];
    return {url:anchor.href,text:text?.innerText||'',author:author?.innerText.replace(/\n/g,' ')||'',posted_at:anchor.querySelector('time')?.dateTime||'',links,quote_url:quote?.href||'',scope:text?'visible':'url_only',context,...captureImages(article,article,qr)};
  }
  function notification(container,text,error=false){
    let label=container.querySelector('[data-xl-status]');
    if(!label){label=document.createElement('span');label.dataset.xlStatus='';label.setAttribute('role','status');container.append(label);}
    label.textContent=text;label.className=error?'xl-error':'';
  }
  function icon(kind,saved=false){
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
    const paths={save:saved?'M5 12l4 4L19 6':'M6 4h12v17l-6-4-6 4V4z',open:'M4 4h16v16H4V4zm4 4h8M8 12h8M8 16h5'};
    const path=document.createElementNS(ns,'path');path.setAttribute('d',paths[kind]);svg.append(path);return svg;
  }
  function savedState(b,saved){
    if(!b)return;b.classList.toggle('xl-saved',saved);b.setAttribute('aria-pressed',String(saved));
    b.replaceChildren(icon('save',saved));
    const label=saved?'保存を取り消す（ごみ箱へ移動）':'PC保存庫に登録';
    b.title=label;b.setAttribute('aria-label',label);
  }
  function button(label,kind,id){
    const b=document.createElement('button');b.type='button';b.dataset.xlKind=kind;if(id)b.dataset.xlCategory=id;
    if(kind==='category')b.textContent=label;else b.append(icon(kind));
    const description=kind==='save'?'PC保存庫に保存':kind==='open'?'ツイ拓の一覧を開く':`${label}に保存`;
    b.title=description;b.setAttribute('aria-label',description);if(kind==='save')b.setAttribute('aria-pressed','false');return b;
  }
  function decorate(article){
    if(!article.isConnected||!settings.showButtons)return;
    const id=postId(article);if(!id)return;
    const old=states.get(article);
    if(old?.id===id&&old.controls.isConnected&&old.row.isConnected){position(article);return;}
    article.querySelectorAll(scope).forEach(el=>el.remove());
    const row=[...article.querySelectorAll('[role="group"]')].find(el=>postArticle(el)===article&&el.querySelector('[data-testid="like"],[data-testid="unlike"]'))||article.querySelector('[role="group"]');if(!row)return;
    const controls=document.createElement('div');controls.dataset.xlControls='';controls.dataset.xlPost=id;
    controls.dataset.xlPlacement='utility';
    const open=button('一覧','open');open.setAttribute('aria-label','ツイ拓の一覧を開く');controls.append(open);
    controls.append(button('登録済み','save'));
    row.append(controls);states.set(article,{id,controls,row});position(article);
  }
  function position(article){
    const s=states.get(article);if(!s)return;
    const compact=s.row.clientWidth<350;
    if(compact&&s.controls.parentElement===s.row)s.row.after(s.controls);
    if(!compact&&s.controls.parentElement!==s.row)s.row.append(s.controls);
    s.controls.classList.toggle('xl-below',compact);
  }
  let resizeFrame;
  window.addEventListener('resize',()=>{cancelAnimationFrame(resizeFrame);resizeFrame=requestAnimationFrame(()=>{for(const a of visible)position(a);});},{passive:true});
  function checkStatuses(){
    clearTimeout(statusTimer);statusTimer=setTimeout(async()=>{
      const articles=[...visible].filter(a=>a.isConnected);const ids=articles.map(postId).filter(Boolean).slice(0,150);
      if(!ids.length)return;
      try{
        const result=await message({type:'statuses',source_ids:ids});
        for(const a of articles){const record=states.get(a);if(!record)continue;
          const exists=result[record.id];const b=record.controls.querySelector('[data-xl-kind="save"]');
          savedState(b,!!exists);
        }
      }catch{/* A click will report connection failures; do not interrupt reading. */}
    },250);
  }
  const io=new IntersectionObserver(entries=>{
    for(const e of entries){if(e.isIntersecting){
      visible.add(e.target);candidates.add(e.target);
      if(!hrefObservers.has(e.target)){const narrow=new MutationObserver(()=>{candidates.add(e.target);schedule();});narrow.observe(e.target,{attributes:true,attributeFilter:['href'],subtree:true});hrefObservers.set(e.target,narrow);}
    }else{visible.delete(e.target);hrefObservers.get(e.target)?.disconnect();hrefObservers.delete(e.target);}}
    schedule();checkStatuses();
  },{rootMargin:'250px'});
  function watch(article){if(!observed.has(article)){observed.add(article);io.observe(article);}if(visible.has(article))candidates.add(article);}
  function schedule(){
    if(scheduled)return;scheduled=true;
    requestAnimationFrame(()=>{
      scheduled=false;const start=performance.now();
      for(const a of candidates){candidates.delete(a);decorate(a);if(performance.now()-start>5)break;}
      if(candidates.size)schedule();
    });
  }
  const selector='article[data-testid="tweet"],article';
  function scan(node,remove=false){
    if(!(node instanceof Element)||node.closest(scope))return;
    const articles=[...(node.matches(selector)?[node]:[]),...node.querySelectorAll(selector)];
    for(const a of articles){if(remove){io.unobserve(a);visible.delete(a);candidates.delete(a);observed.delete(a);hrefObservers.get(a)?.disconnect();hrefObservers.delete(a);}else watch(a);}
  }
  const observer=new MutationObserver(records=>{
    for(const r of records){
      if(r.target instanceof Element&&r.target.closest(scope))continue;
      for(const n of r.removedNodes)scan(n,true);
      for(const n of r.addedNodes)scan(n);
      const a=postArticle(r.target);if(a&&visible.has(a))candidates.add(a);
    }
    for(const a of visible)if(!a.isConnected){visible.delete(a);io.unobserve(a);observed.delete(a);hrefObservers.get(a)?.disconnect();hrefObservers.delete(a);}
    schedule();
  });
  function followLike(button){
    const article=postArticle(button),id=article&&postId(article);if(!id||likeAttempts.has(article))return;
    let post;try{post=capture(article);}catch{return;}
    let settle,expiry,watcher;
    const cleanup=()=>{clearTimeout(settle);clearTimeout(expiry);watcher.disconnect();likeAttempts.delete(article);};
    const confirmed=()=>article.isConnected&&postId(article)===id&&[...article.querySelectorAll('[data-testid="unlike"]')].some(b=>postArticle(b)===article);
    const check=()=>{
      clearTimeout(settle);
      if(!article.isConnected||postId(article)!==id){cleanup();return;}
      if(confirmed())settle=setTimeout(async()=>{
        if(!confirmed())return;cleanup();
        const controls=states.get(article)?.controls;
        try{
          const r=await message({type:'save',params:{post}});
          if(r.status==='saved'){if(controls)savedState(controls.querySelector('[data-xl-kind="save"]'),true);}
          else if(controls)notification(controls,'一時保管・一覧から再試行',true);
        }catch(e){if(controls)notification(controls,e.message,true);}
      },450);
    };
    watcher=new MutationObserver(check);likeAttempts.set(article,watcher);
    watcher.observe(article,{childList:true,subtree:true,attributes:true,attributeFilter:['data-testid','aria-pressed']});
    expiry=setTimeout(cleanup,10000);queueMicrotask(check);
  }
  document.addEventListener('click',async e=>{
    if(e.isTrusted&&settings.autoSaveLikes&&e.target instanceof Element){
      const like=e.target.closest('[data-testid="like"]');
      if(like&&!like.closest(scope)&&checkContext())followLike(like);
    }
    const b=e.target instanceof Element?e.target.closest(`${scope} button`):null;if(!b||!e.isTrusted)return;
    e.preventDefault();e.stopPropagation();
    if(!checkContext())return;
    const article=postArticle(b);if(!article)return;const controls=states.get(article)?.controls||b.closest(scope);
    if(b.dataset.xlKind==='open'){try{await message({type:'open'});}catch(e){notification(controls,e.message,true);}return;}
    const all=article.querySelectorAll(`${scope} button`);all.forEach(x=>x.disabled=true);notification(controls,'処理中');
    try{
      const id=postId(article),result=await message({type:'toggleSaved',source_id:id,kind:b.dataset.xlKind,post:capture(article)});
      if(['saved','removed'].includes(result.status)){
        // X may recycle an article while the PC request is in progress.
        if(postId(article)!==id)return;
        const text=result.status==='removed'?'ごみ箱へ移動しました':'PCに保存済み';
        notification(controls,text);savedState(controls.querySelector('[data-xl-kind="save"]'),result.saved);
        checkStatuses();
        setTimeout(()=>{const label=controls.querySelector('[data-xl-status]');if(label?.textContent===text)label.remove();},2500);
      }
      else notification(controls,'一時保管・一覧から再試行',true);
    }catch(e){notification(controls,e.message,true);}finally{all.forEach(x=>x.disabled=false);}
  },true);
  async function refresh(){
    try{settings=await message({type:'settings'});}catch{}
    if(needsReload)return;
    document.querySelectorAll(scope).forEach(x=>x.remove());
    for(const a of visible){states.delete(a);candidates.add(a);}
    schedule();checkStatuses();
  }
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='local'&&['showButtons','autoSaveLikes'].some(key=>Object.hasOwn(changes,key)))refresh();
  });
  refresh().then(()=>{scan(document.body);observer.observe(document.body,{childList:true,subtree:true});schedule();});
})();
