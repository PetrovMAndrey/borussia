import { Room } from './room.js';
const origins = new Set(['https://petrovmandrey.github.io','http://127.0.0.1:8766','http://localhost:8766']);
const json = (value,status=200,headers={}) => Response.json(value,{status,headers});
export default {
  async fetch(request,env) {
    const url=new URL(request.url), origin=request.headers.get('Origin');
    if(origin && !origins.has(origin)) return json({error:'Origin denied'},403);
    const cors={'Access-Control-Allow-Origin':origin||'https://petrovmandrey.github.io','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin'};
    if(request.method==='OPTIONS') return new Response(null,{status:204,headers:cors});
    if(url.pathname==='/health') return json({ok:true},200,cors);
    if(url.pathname==='/rooms' && request.method==='POST'){
      if(Number(request.headers.get('Content-Length'))>512) return json({error:'Invalid request'},400,cors);
      let body;try{const raw=await request.text();if(raw.length>512)throw Error();body=JSON.parse(raw);}catch{return json({error:'Invalid request'},400,cors);}
      const id=crypto.randomUUID().replaceAll('-','');
      const result=await env.ROOMS.get(env.ROOMS.idFromName(id)).fetch('https://room/init',{method:'POST',body:JSON.stringify(body)});
      return json({id,...await result.json()},result.status,cors);
    }
    const match=url.pathname.match(/^\/rooms\/([a-f0-9]{32})\/socket$/);
    if(match && request.headers.get('Upgrade')?.toLowerCase()==='websocket') return env.ROOMS.get(env.ROOMS.idFromName(match[1])).fetch(request);
    return json({error:'Not found'},404,cors);
  }
};
export class MatchRoom {
  constructor(){this.room=null;this.timer=null;}
  async fetch(request){
    const url=new URL(request.url);
    if(url.pathname==='/init' && request.method==='POST' && !this.room){const body=await request.json();this.room=new Room(body?.duration,body?.mode);return json(this.room.credentials());}
    if(!this.room || this.room.status==='expired')return json({error:'Room expired'},404);
    const index=this.room.authorize(url.searchParams.get('token'),url.searchParams.get('resume'));
    if(index<0)return json({error:'Invalid invitation'},403);
    const pair=new WebSocketPair();const client=pair[0],server=pair[1];server.accept();
    server.addEventListener('message',e=>this.room.receive(index,server,e.data));
    server.addEventListener('close',()=>this.room.detach(index,server));
    server.addEventListener('error',()=>this.room.detach(index,server));
    this.room.attach(index,server);
    if(!this.timer)this.timer=setInterval(()=>{if(!this.room.advance()){clearInterval(this.timer);this.timer=null;}},50);
    return new Response(null,{status:101,webSocket:client});
  }
}
