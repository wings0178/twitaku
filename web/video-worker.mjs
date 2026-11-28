const EXTENSION = 'chrome-extension://cfmephofikjedcjlapoomdldipbpijnh';
const MAX_JSON = 1024 * 1024;
class UpstreamStatus extends Error {
  constructor(status) { super('X embed HTTP error'); this.status=status; }
}

function cleanMP4(value) {
  try {
    const url = new URL(value);
    if (url.origin !== 'https://video.twimg.com' || url.username || url.password
        || !/^\/(?:ext_tw_video|amplify_video|tweet_video)\/[\w/.-]+\.mp4$/i.test(url.pathname)
        || url.pathname.includes('..')) return '';
    url.hash = '';
    return url.href;
  } catch {
    return '';
  }
}
async function findClips(id) {
  // Same public data used for an embedded X post. No X account session or archived text.
  const endpoint = new URL('https://cdn.syndication.twimg.com/tweet-result');
  const token = (Number(id) / 1e15 * Math.PI).toString(36).replace(/[0.]/g,'');
  endpoint.search = new URLSearchParams({id,lang:'ja',token});
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(),6500);
  let tweet;
  try {
    let response;
    try {
      response = await fetch(endpoint.href,{
        method:'GET', redirect:'manual', headers:{Accept:'application/json','User-Agent':'Mozilla/5.0'},
        signal:controller.signal,
      });
    } catch (error) {
      throw new Error('upstream_connection_'+error.name);
    }
    if (response.status === 404) return [];
    if (!response.ok) throw new UpstreamStatus(response.status);
    if (Number(response.headers.get('content-length')) > MAX_JSON) throw Error('body_limit');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0, json = '';
    try {
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        bytes += value.length;
        if (bytes > MAX_JSON) throw Error('body_limit');
        json += decoder.decode(value,{stream:true});
      }
      json += decoder.decode();
    } finally {
      if (bytes > MAX_JSON) await reader.cancel().catch(()=>{});
      reader.releaseLock();
    }
    tweet = JSON.parse(json);
  } finally {
    clearTimeout(timer);
  }
  if (tweet.id_str !== id || !Array.isArray(tweet.mediaDetails)) return [];
  return tweet.mediaDetails.slice(0,4).flatMap(media => {
    if (!['video','animated_gif'].includes(media.type)) return [];
    const variants = Array.isArray(media.video_info?.variants) ? media.video_info.variants : [];
    const mp4 = variants.filter(x=>x.content_type==='video/mp4')
      .map(x=>({url:cleanMP4(x.url),bitrate:Number(x.bitrate)||0})).filter(x=>x.url).sort((a,b)=>b.bitrate-a.bitrate);
    const choice = mp4.find(x=>x.bitrate<=2_500_000) || mp4.at(-1);
    return choice ? [{url:choice.url,animated:media.type==='animated_gif'}] : [];
  });
}

export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    const match = url.pathname.match(/^\/api\/video\/([0-9]{1,22})$/);
    if (!match) return env.ASSETS.fetch(request);
    const origin = request.headers.get('Origin');
    const site = request.headers.get('Sec-Fetch-Site');
    const headers = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'};
    if (origin === EXTENSION) headers['Access-Control-Allow-Origin'] = EXTENSION;
    if (origin && origin !== EXTENSION && origin !== url.origin || site === 'cross-site' && origin !== EXTENSION) {
      return Response.json({error:'origin'},{status:403,headers});
    }
    if (request.method !== 'GET') return Response.json({error:'method'},{status:405,headers});
    try {
      return Response.json({clips:await findClips(match[1])},{headers});
    } catch (error) {
      const reason = error instanceof UpstreamStatus ? 'upstream' : error instanceof SyntaxError ? 'format'
        : /^[a-z_]+(?:TypeError|AbortError|Error)?$/.test(error.message || '') && error.message || 'processing';
      return Response.json({error:reason,...(error instanceof UpstreamStatus?{status:error.status}:{})},{status:502,headers});
    }
  },
};
