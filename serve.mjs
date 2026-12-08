import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {openDb} from './sqlite.mjs';
import {api} from './backend.mjs';
import {pages,headers} from './assets.mjs';
const db=openDb(process.env.DB_PATH || 'shadow.sqlite');
const env={...process.env,DB:db};
const port=Number(process.env.PORT || 3780);
const server=createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,'http://localhost');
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

