import {mkdir, copyFile, readFile, writeFile} from 'node:fs/promises';
const api = new URL(process.env.API_BASE_URL);
if (api.protocol !== 'https:' || api.username || api.password || api.origin !== api.href.replace(/\/$/,'')) {
  throw new Error('API_BASE_URL precisa ser a origem HTTPS pública do servidor da call.');
}
await mkdir('dist',{recursive:true});
for (const file of ['app.js','media.js','style.css','banner-shadow.webp','noite-shadow.webp','simbolo-shadow.svg']) await copyFile(file,'dist/'+file);
const html=await readFile('index.html','utf8');
await writeFile('dist/index.html',html.replace('</head>','<meta name="shadow-api" content="'+api.origin+'"></head>'));
