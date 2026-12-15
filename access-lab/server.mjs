import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createStore} from './db.mjs';

const assets = new Map([
  ['/', ['index.html','text/html; charset=utf-8']],
  ['/app.js',['app.js','text/javascript; charset=utf-8']],
  ['/app.css',['app.css','text/css; charset=utf-8']],
  ['/golos-text-cyrillic-wght-normal.woff2',['golos-text-cyrillic-wght-normal.woff2','font/woff2']],
  ['/golos-text-latin-wght-normal.woff2',['golos-text-latin-wght-normal.woff2','font/woff2']]
]);

export async function start(port=0) {
  const store = await createStore();
  const server = createServer(async (req,res) => {
    const json = (code,data) => {
      res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify(data));
    };
    res.setHeader('Cache-Control','no-store');
    try {
      const path = req.url.split('?')[0];
      if (req.method==='GET' && assets.has(path)) {
        const [file,type] = assets.get(path);
        const data = await readFile(new URL('./dist/'+file,import.meta.url));
        res.writeHead(200,{'Content-Type':type});
        res.end(data);
        return;
      }
      if (req.method==='GET' && path==='/api/orders') return json(200,await store.perform());
      const target = /^\/api\/orders\/(A\d{3,6})\/(pay|refund)$/.exec(path);
      const general = /^\/api\/(next|reset)$/.exec(path);
      if (!target && !general) return json(404,{error:'not_found'});
      if (req.method!=='POST') return json(405,{error:'method_not_allowed'});
      if (req.headers['x-demo']!=='access-lab') return json(400,{error:'demo_header_required'});
      const state = await store.perform(target?.[2] ?? general[1],target?.[1]);
      const status = state.error === 'unknown_order' ? 404 : state.error ? 409
        : state.result.kind==='paid' ? 201 : 200;
      json(status,state);
    } catch (err) {
      console.error(err.message);
      json(500,{error:'unexpected'});
    }
  });
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(port,'127.0.0.1',resolve);
  });
  return {
    url:'http://127.0.0.1:'+server.address().port,
    async close() {
      await new Promise(resolve=>server.close(resolve));
      await store.close();
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = await start(Number(process.env.PORT ?? 4387));
  console.log('Откройте',app.url);
  const stop = () => app.close().then(()=>process.exit(0));
  process.once('SIGTERM',stop);
  process.once('SIGINT',stop);
}
