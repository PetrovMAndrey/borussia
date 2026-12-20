// Local network alternative when the public Cloudflare endpoint is unreachable.
// The same Room and protocol are used; no external packages or services.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import worker, { MatchRoom } from './worker.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = 8791;
const rooms = new Map();
const environment = { CREATE_LIMIT: { limit: async () => ({success:rooms.size<20}) }, ROOMS: {
  idFromName: id => id,
  get(id) {
    if (!rooms.has(id)) rooms.set(id, { instance: new MatchRoom(), created: Date.now() });
    return { fetch: (url, options) => rooms.get(id).instance.fetch(new Request(url, options)) };
  },
} };
const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.ico':'image/x-icon', '.webmanifest':'application/manifest+json' };
const staticFiles = new Set(['/index.html','/styles.css','/favicon.ico','/manifest.webmanifest']);
const server = createServer(async (req,res) => {
  const base = `http://${req.headers.host}`;
  try {
    const url = new URL(req.url,base);
    if (url.pathname === '/health' || url.pathname === '/rooms' || url.pathname.startsWith('/rooms/')) {
      // Only same-origin clients use this server. No public Cloudflare CORS bypass.
      if (req.headers.origin && req.headers.origin !== base) {res.writeHead(403);res.end();return;}
      const chunks=[];let size=0;
      for await(const chunk of req){size+=chunk.length;if(size>2048){res.writeHead(413);res.end();return;}chunks.push(chunk);}
      const headers=new Headers(req.headers);headers.delete('origin');
      const request=new Request(url,{method:req.method,headers,body:chunks.length?Buffer.concat(chunks):undefined});
      const response=await worker.fetch(request,environment);
      res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));return;
    }
    const pathname=url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname);
    if(req.method!=='GET'||!(staticFiles.has(pathname)||pathname.startsWith('/src/')||pathname.startsWith('/assets/'))){res.writeHead(404);res.end();return;}
    const file=resolve(root,`.${pathname}`);
    if(!file.startsWith(resolve(root)+sep)||!types[extname(file)]){res.writeHead(404);res.end();return;}
    const content=await readFile(file);res.writeHead(200,{'Content-Type':types[extname(file)],'Cache-Control':'no-store'});res.end(content);
  } catch {res.writeHead(404);res.end();}
});
// Expired rooms and unclaimed creations are removed from the local registry.
setInterval(()=>{for(const [id,entry] of rooms){if(entry.instance.room?.status==='expired'||(!entry.instance.timer&&Date.now()-entry.created>600000))rooms.delete(id);}},60000).unref();
server.listen(port,'0.0.0.0',()=>{
  console.log('BORBALL — локальная сеть. Откройте один из адресов на обоих устройствах:');
  for(const addresses of Object.values(networkInterfaces()))for(const address of addresses??[])if(address.family==='IPv4'&&!address.internal)console.log(`http://${address.address}:${port}/`);
});
