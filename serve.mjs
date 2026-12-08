import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {openDb} from './sqlite.mjs';
import {api} from './backend.mjs';
import {pages,headers} from './assets.mjs';
const db=openDb(process.env.DB_PATH || 'shadow.sqlite');
const env={...process.env,DB:db};
const port=Number(process.env.PORT || 3780);
const lobby = 'https://vhzzinx.github.io/SHADOW-CALL/';
function invitePage(code, name) {
  const escape = text => text.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const title = name ? name + ' • SHADOW CALL' : 'Convite encerrado • SHADOW CALL';
  const description = name ? 'Entre para conversar e assistir à transmissão da galera direto no navegador.' : 'Esta sala já encerrou. Você pode criar uma nova call.';
  const target = name ? lobby + '?sala=' + code : lobby;
  const banner = lobby + 'banner-shadow.webp';
  const button = (label,url) => ({type:2,style:5,label,url});
  const buttons = [button('Criar minha sala',lobby+'?criar=1')];
  if (name) buttons.unshift(button('Entrar na sala',target));
  const safeTitle = title.replace(/[\`*_~|<>@()[\]#]/g, c => '\\' + c);
  const embed = {component:{type:17,accent_color:0x8650df,components:[
    {type:10,content:'## '+safeTitle+'\n'+description},
    {type:12,items:[{media:{url:banner},description:'SHADOW COMMUNITY'}]},
    {type:1,components:buttons}
  ]}};
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escape(title)}</title>
<meta property="og:title" content="${escape(title)}"><meta property="og:description" content="${description}">
<meta property="og:image" content="${banner}"><meta property="og:type" content="website"><meta property="og:site_name" content="SHADOW COMMUNITY">
<meta name="theme-color" content="#8650df"><meta name="twitter:card" content="summary_large_image">
<script id="discord:component-embed" type="application/json">${JSON.stringify(embed).replace(/</g,'\\u003c')}</script>
</head><body><h1>${escape(title)}</h1><p>${description}</p><a href="${target}">${name?'Entrar na sala':'Abrir lobby'}</a>
${name?'<script>location.replace('+JSON.stringify(target)+')</script>':''}</body></html>`;
}
const server=createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,'http://localhost');
    const invite = /^\/convite\/([A-Z0-9]{8})\/?$/i.exec(url.pathname);
    if (invite && ['GET','HEAD'].includes(req.method)) {
      const code = invite[1].toUpperCase();
      const room = await db.prepare('SELECT name FROM rooms WHERE code=? AND closed=0 AND EXISTS(SELECT 1 FROM peers WHERE room=? AND seen>=?)').bind(code,code,Date.now()-120000).first();
      res.writeHead(room ? 200 : 404,headers('text/html')).end(req.method==='HEAD' ? undefined : invitePage(code,room?.name));
      return;
    }
    if(url.pathname.startsWith('/api/')) {
      const origin = req.headers.origin;
      if (origin && origin === process.env.PAGES_ORIGIN) {
        res.setHeader('Access-Control-Allow-Origin',origin);
        res.setHeader('Vary','Origin');
        res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');
        if (req.method === 'OPTIONS') {res.writeHead(204).end();return;}
      }
      const chunks=[];
      let size=0;
      for await(const chunk of req) {
        size+=chunk.length;
        if(size>100000){ res.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      const h=new Headers();
      for(const key of ['authorization','content-type','origin']) if(req.headers[key]) h.set(key,req.headers[key]);
      // The supplied reverse proxy replaces the client address header.
      h.set('cf-connecting-ip', process.env.TRUST_PROXY==='1' ? (req.headers['x-real-ip']||req.socket.remoteAddress) : req.socket.remoteAddress);
      const request=new Request(url,{method:req.method,headers:h,body:chunks.length ? Buffer.concat(chunks) : undefined});
      const result=await api(request,env);
      res.writeHead(result.status,Object.fromEntries(result.headers)).end(Buffer.from(await result.arrayBuffer()));
      return;
    }
    const asset=Object.hasOwn(pages,url.pathname) && pages[url.pathname];
    if(!asset || req.method!=='GET'){res.writeHead(404).end();return;}
    res.writeHead(200,headers(asset[1])).end(await readFile(new URL(asset[0],import.meta.url)));
  } catch(error) {
    console.error(error.message);
    if(!res.headersSent) res.writeHead(500,{'Content-Type':'application/json'});
    res.end(JSON.stringify({error:'Não foi possível completar a solicitação.'}));
  }
});
server.listen(port,process.env.HOST || '127.0.0.1',()=>console.log('SHADOW LIVE em http://localhost:'+port));

