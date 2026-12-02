// Presentation and user-requested JPEG download. No archive-wide image fetches.
import {icon,iconOnly} from './icons.js';
const ORIGIN='https://pbs.twimg.com/*',MAX_BYTES=25*1024*1024,MAX_PIXELS=40_000_000;
let downloading=false,viewer=null;
const el=(tag,className)=>{const n=document.createElement(tag);if(className)n.className=className;return n;};
const nearImages=new IntersectionObserver(entries=>{
  for(const e of entries)if(e.isIntersecting){const img=e.target;nearImages.unobserve(img);if(img.isConnected&&img.dataset.source){img.src=img.dataset.source;delete img.dataset.source;}}
},{rootMargin:'200px'});
export function releaseMedia(root){for(const img of root.querySelectorAll('img'))nearImages.unobserve(img);}
export function photoURL(raw,size='small'){
  try{
    const u=new URL(raw);
    if(u.protocol!=='https:'||u.hostname!=='pbs.twimg.com'||u.port||u.username||u.password||!/^\/media\/[\w.-]+$/.test(u.pathname))return '';
    u.pathname=u.pathname.replace(/\.(jpg|jpeg|png|webp)$/i,'');u.search='';u.hash='';
    u.searchParams.set('format','jpg');u.searchParams.set('name',size);return u.href;
  }catch{return '';}
}
function image(url,alt){
  const img=el('img');img.alt=alt;img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';img.style.visibility='hidden';img.addEventListener('load',()=>img.style.visibility='',{once:true});img.dataset.source=url;nearImages.observe(img);return img;
}
export function createAvatar(raw,name,enabled=true){
  const wrap=el('span','avatar');wrap.textContent=name.slice(0,1)||'X';wrap.setAttribute('aria-hidden','true');
  if(enabled&&raw){try{
    const u=new URL(raw);
    if(u.protocol==='https:'&&u.hostname==='pbs.twimg.com'&&!u.port&&!u.username&&!u.password&&/^\/profile_images\/[\w./-]+$/.test(u.pathname)){
      u.pathname=u.pathname.replace(/_(400x400|bigger)(?=\.[^.]+$)/,'_normal');u.search='';u.hash='';
      const img=image(u.href,'');img.width=42;img.height=42;img.addEventListener('error',()=>img.remove(),{once:true});wrap.append(img);
    }
  }catch{}}
  return wrap;
}
function button(kind,label){const b=el('button');b.type='button';iconOnly(b,kind,label);return b;}
export function closeViewer(){if(viewer?.open)viewer.close();}
function openViewer(items,index,post,toast,downloads){
  if(!viewer){
    viewer=el('dialog','media-viewer');viewer.setAttribute('aria-label','投稿の画像');document.body.append(viewer);
    viewer.addEventListener('close',()=>{releaseMedia(viewer);viewer.replaceChildren();});
    viewer.addEventListener('click',e=>{if(e.target===viewer)viewer.close();});
  }
  const draw=i=>{
    releaseMedia(viewer);
    const m=items[i],bar=el('div','viewer-bar'),count=el('span');count.textContent=`${i+1} / ${items.length}`;
    const save=button('download','JPEGで保存');save.addEventListener('click',()=>downloadJPEG(m,post,i,save,toast));
    const original=el('a');original.href=post.original_url||post.url;original.target='_blank';original.rel='noreferrer noopener';original.textContent='元投稿';
    const close=button('close','画像を閉じる');close.addEventListener('click',()=>viewer.close());bar.append(count,original);if(downloads)bar.append(save);bar.append(close);
    const stage=el('div','viewer-stage'),img=image(photoURL(m.url,'large'),m.alt||`投稿画像 ${i+1}`);img.loading='eager';
    nearImages.unobserve(img);img.src=img.dataset.source;delete img.dataset.source;
    img.width=m.width||1200;img.height=m.height||900;
    const error=el('p','media-error');error.textContent=downloads?'画像を読み込めません。元投稿を確認してください。':'配信元の画像を読み込めません。元投稿か、PCで保存した画像をご確認ください。';error.hidden=true;
    img.addEventListener('error',()=>{img.hidden=true;error.hidden=false;},{once:true});stage.append(img,error);
    const nav=el('div','viewer-navigation');
    for(const [kind,label,delta]of [['prev','前の画像',-1],['next','次の画像',1]]){const b=button(kind,label);b.disabled=i+delta<0||i+delta>=items.length;b.addEventListener('click',()=>draw(i+delta));nav.append(b);}
    viewer.replaceChildren(bar,stage,nav);
  };
  draw(index);if(!viewer.open)viewer.showModal();
}
export function createGallery(media,post,{toast,detail=false,downloads=true}){
  const items=media.filter(m=>photoURL(m.url)).slice(0,4),grid=el('div',`media-grid${detail?' detail-gallery':''}`);grid.dataset.count=items.length;
  if(items.length===1&&items[0].width&&items[0].height)grid.style.aspectRatio=String(Math.max(.67,Math.min(1.9,items[0].width/items[0].height)));
  for(const [i,m]of items.entries()){
    const tile=el('div','media-tile'),open=button('image',`画像 ${i+1}を拡大`);open.className='media-open';
    const img=image(photoURL(m.url),m.alt||`投稿画像 ${i+1}`);img.width=m.width||680;img.height=m.height||510;
    const fallback=el('span','media-fallback');fallback.textContent='画像を読み込めません';fallback.hidden=true;
    img.addEventListener('error',()=>{img.hidden=true;fallback.hidden=false;},{once:true});
    open.replaceChildren(img,fallback);open.addEventListener('click',()=>openViewer(items,i,post,toast,downloads));
    const save=button('download','JPEGで保存');save.classList.add('media-download');save.addEventListener('click',()=>downloadJPEG(m,post,i,save,toast));
    tile.append(open);if(downloads)tile.append(save);grid.append(tile);
  }
  return grid;
}
function webLink(url,label,className){
  const a=el('a',className);a.textContent=label;
  try{const u=new URL(url);if(['https:','http:'].includes(u.protocol)&&!u.username&&!u.password){a.href=u.href;a.target='_blank';a.rel='noreferrer noopener';}}catch{}
  return a;
}
function linkSpans(text,post={}){
  const spans=[],add=(start,label,url)=>{
    if(!label||text.slice(start,start+label.length)!==label)return;
    const a=webLink(url,label);if(!a.hasAttribute('href'))return;
    if(spans.some(s=>start<s.end&&start+label.length>s.start))return;
    spans.push({start,end:start+label.length,label,url:a.href});
  };
  for(const item of post.context?.link_items||post.link_items||[])if(Number.isInteger(item.start))add(item.start,item.text,item.url);
  for(const match of text.matchAll(/https?:\/\/[^\s<>「」『』]+/g)){
    const url=match[0].replace(/[.,。)、]+$/,'');add(match.index,url,url);
  }
  // Older captures have URLs but no DOM labels. Match only unambiguous URL prefixes.
  const labels=[...text.matchAll(/(?<![\w@.-])(?:[a-z\d-]+\.)+[a-z]{2,}(?:\/[^\s<>「」『』]*)?/gi)],known=[...new Set(post.links||[])];
  for(const match of labels){
    const label=match[0].replace(/[.,。)、]+$/,''),prefix=label.replace(/(?:…|\.\.\.)$/,'');
    const candidates=known.filter(url=>url.replace(/^https?:\/\//,'').startsWith(prefix));
    if(candidates.length===1)add(match.index,label,candidates[0]);
    else if(labels.length===1&&known.length===1){try{if(new URL(known[0]).hostname==='t.co')add(match.index,label,known[0]);}catch{}}
  }
  return spans.sort((a,b)=>a.start-b.start);
}
export function richText(target,text,post={}){
  text=String(text);target.replaceChildren();let offset=0;
  for(const span of linkSpans(text,post)){
    target.append(document.createTextNode(text.slice(offset,span.start)),webLink(span.url,span.label));offset=span.end;
  }
  target.append(document.createTextNode(text.slice(offset)));
}
function thumbnailURL(raw){
  try{const u=new URL(raw);if(u.protocol!=='https:'||u.hostname!=='pbs.twimg.com'||u.port||u.username||u.password||!/^\/(media|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb|card_img|ad_img)\/[\w./-]+$/.test(u.pathname)||u.pathname.includes('..'))return '';
    if(u.pathname.startsWith('/media/'))return photoURL(raw);
    if(u.searchParams.has('name'))u.searchParams.set('name','small');u.hash='';return u.href;
  }catch{return '';}
}
export function videoSaveButton(post,toast) {
  const animated = post.context?.video?.poster_url?.includes('/tweet_video_thumb/');
  const label = animated ? 'GIFを保存' : post.context?.video ? '動画を保存' : '動画・GIFを探す';
  const action = el('button','video-save');
  action.type = 'button';
  action.append(icon('download'),document.createTextNode(label));
  action.addEventListener('click',async()=>{
    try { await (await import('./video-save.mjs')).saveVideo(post); }
    catch(error) { toast(error.message || '動画を確認できませんでした。'); }
  });
  return action;
}
function videoCard(video,post,images){
  const a=webLink(post.url,'','video-poster');a.title='動画を元投稿で開く';a.setAttribute('aria-label',a.title);
  const url=images?thumbnailURL(video.poster_url):'';
  if(url){const img=image(url,'動画の静止画');img.addEventListener('error',()=>img.remove(),{once:true});a.append(img);}
  const play=el('span','movie-play');play.append(icon('play'));play.setAttribute('aria-hidden','true');
  const badge=el('span','movie-badge');badge.textContent='movie';a.append(play,badge);return a;
}
function siteCard(card,images){
  const a=webLink(card.url,'','site-card'),url=images?thumbnailURL(card.image_url):'';
  if(url){const img=image(url,'');img.addEventListener('error',()=>img.remove(),{once:true});a.append(img);}
  const info=el('div','site-card-info'),domain=el('span','site-card-domain');
  try{domain.textContent=new URL(card.url).hostname;}catch{}
  const title=el('span','site-card-title');title.textContent=card.title||domain.textContent;
  info.append(domain,title);a.append(info);return a;
}
export function createAttachments(post,{toast,detail=false,images=true,downloads=true}){
  const wrap=el('div',`post-attachments${detail?' detail-attachments':''}`),ctx=post.context||{};
  if(images&&post.media?.length)wrap.append(createGallery(post.media,post,{toast,detail:true,downloads}));
  if(ctx.video)wrap.append(videoCard(ctx.video,post,images));
  if(downloads && detail && ctx.video) wrap.append(videoSaveButton(post,toast));
  if(ctx.card)wrap.append(siteCard(ctx.card,images));
  const q=ctx.quote;
  if(q){
    const quote=el('section','quote-card'),source=webLink(q.url,q.author||'引用元の投稿','quote-source');
    source.title='引用元を開く';quote.append(source);
    if(q.posted_at){const time=el('time','quote-date');time.textContent=q.posted_at.slice(0,10);quote.append(time);}
    const body=el('div','quote-body');richText(body,q.text||'本文未取得',q);quote.append(body);
    const nested={...q,source_id:q.url.match(/\/status\/(\d+)/)?.[1],context:{video:q.video,card:q.card,link_items:q.link_items}};
    quote.append(createAttachments(nested,{toast,detail,images,downloads}));wrap.append(quote);
  }else if(post.quote_url)wrap.append(webLink(post.quote_url,'引用元を開く','quote-source'));
  const represented=new Set(linkSpans(String(post.preview??post.text??''),post).map(s=>s.url));
  const urls=[...new Set(post.links||[])].filter(url=>{try{return url!==ctx.card?.url&&!represented.has(new URL(url).href);}catch{return false;}});
  if(urls.length){const links=el('div','post-links');for(const url of urls){const a=webLink(url,url);a.title=url;links.append(a);}wrap.append(links);}
  return wrap;
}
async function boundedBlob(response, limit = MAX_BYTES){
  if(!response.ok)throw Error('画像を取得できません。元投稿を確認してください。');
  if(Number(response.headers.get('content-length'))>limit)throw Object.assign(new Error('画像が取得上限を超えています。元投稿から保存してください。'),{reason:'size'});
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw Object.assign(new Error('画像が取得上限を超えています。元投稿から保存してください。'),{reason:'size'});chunks.push(value);}}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  return new Blob(chunks,{type:response.headers.get('content-type')||'application/octet-stream'});
}
async function jpeg(blob, {edge = Infinity, quality = .92} = {}){
  let bitmap, imageURL;
  try {
    bitmap=await createImageBitmap(blob);
  } catch {
    imageURL=URL.createObjectURL(blob);
    bitmap=new Image();
    bitmap.src=imageURL;
    try { await bitmap.decode(); } catch {
      URL.revokeObjectURL(imageURL);
      throw Error('画像を読み取れません。元投稿を確認してください。');
    }
  }
  try{
    if(bitmap.width*bitmap.height>MAX_PIXELS)throw Error('画像が大きすぎます。元投稿から保存してください。');
    const magic=new Uint8Array(await blob.slice(0,3).arrayBuffer());
    // Keep existing JPEG bytes and quality instead of recompressing them.
    if(edge===Infinity&&magic[0]===255&&magic[1]===216&&magic[2]===255)return new Blob([blob],{type:'image/jpeg'});
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
    const canvas=el('canvas');
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    try{
      const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const out=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
      if(!out)throw Error('JPEGへ変換できません。');return out;
    }finally{canvas.width=canvas.height=1;}
  }finally{bitmap.close?.();if(imageURL)URL.revokeObjectURL(imageURL);}
}
async function downloadJPEG(m,post,index,b,toast){
  if(downloading){toast('画像を保存中です。完了してから操作してください。');return;}
  downloading=true;b.disabled=true;b.setAttribute('aria-busy','true');
  let href;
  try{
    // Call directly from this click, before any await; optional permission keeps updates enabled.
    const permission = globalThis.chrome?.permissions
      ? chrome.permissions.request({origins: [ORIGIN]}) : true;
    if(!await permission)throw Error('JPEG保存には画像配信元へのアクセス許可が必要です。');
    toast('JPEGを取得中');
    const response=await fetch(photoURL(m.url,'orig'),{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(30000)});
    const data=await jpeg(await boundedBlob(response));
    href=URL.createObjectURL(data);const a=el('a');a.href=href;a.download=`x-${String(post.source_id||'image').replace(/[^\w-]/g,'').slice(0,80)}-${String(index+1).padStart(2,'0')}.jpeg`;document.body.append(a);a.click();a.remove();
    const revoked=href;setTimeout(()=>URL.revokeObjectURL(revoked),60000);href=null;
    toast('JPEGのダウンロードを開始しました。');
  }catch(e){toast(e.message==='Failed to fetch'?'画像を取得できません。接続と元投稿を確認してください。':e.message||'JPEGを保存できません。');}
  finally{if(href)URL.revokeObjectURL(href);downloading=false;b.disabled=false;b.removeAttribute('aria-busy');}
}

export async function compactImage(raw, signal) {
  const thumb = thumbnailURL(raw);
  if (!thumb || signal.aborted) return {reason:'network'};
  const original = new URL(raw);
  original.hash = '';
  const preferred = new URL(thumb);
  if (original.pathname.startsWith('/media/')) {
    const format = original.searchParams.get('format') || original.pathname.match(/\.(jpeg|jpg|webp|png|gif)$/i)?.[1];
    if (/^(jpeg|jpg|webp|png|gif)$/i.test(format)) preferred.searchParams.set('format',format.toLowerCase());
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, 9_000);
  signal.addEventListener('abort', abort, {once:true});
  try {
    let failure = 'gone';
    for (const url of new Set([preferred.href, original.href])) {
      try {
        const response = await fetch(url, {
          credentials:'omit', referrerPolicy:'no-referrer', redirect:'error', signal:controller.signal,
        });
        if (!response.ok) {
          if (![404,410].includes(response.status)) failure = 'network';
          await response.body?.cancel().catch(()=>{});
          continue;
        }
        const source = await boundedBlob(response, 2 * 1024 * 1024);
        const image = await jpeg(source,{edge:560,quality:.52});
        const data = await new Promise((resolve,reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(image);
        });
        return {data};
      } catch (error) {
        failure = error.reason || 'network';
        if (controller.signal.aborted) break;
      }
    }
    return {reason:failure};
  } finally {
    signal.removeEventListener('abort', abort);
    clearTimeout(timer);
  }
}
