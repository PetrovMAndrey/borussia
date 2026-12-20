import { Room } from './room.js';
const origins = new Set(['https://petrovmandrey.github.io','http://127.0.0.1:8766','http://localhost:8766']);
const json = (value,status=200,headers={}) => Response.json(value,{status,headers:{'Cache-Control':'no-store',...headers}});
const error = (code,status=400) => json({error:code},status);
async function readBody(request) {
  if(Number(request.headers.get('Content-Length'))>2048) throw Error('size');
  const raw=await request.text();
  if(raw.length>2048) throw Error('size');
  const body=JSON.parse(raw);
  if(!body || typeof body!=='object') throw Error('body');
  return body;
}
export default {
  async fetch(request,env) {
    const url=new URL(request.url), origin=request.headers.get('Origin');
    if(origin && !origins.has(origin)) return error('ORIGIN_DENIED',403);
    const cors={'Access-Control-Allow-Origin':origin||'https://petrovmandrey.github.io','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin'};
    if(request.method==='OPTIONS') return new Response(null,{status:204,headers:cors});
    if(url.pathname==='/health') return json({ok:true,protocol:2,transports:['websocket','https']},200,cors);
    if(url.pathname==='/rooms' && request.method==='POST'){
      if(env.CREATE_LIMIT){
        const {success}=await env.CREATE_LIMIT.limit({key:request.headers.get('CF-Connecting-IP')||'unknown'});
        if(!success)return json({error:'RATE_LIMITED'},429,cors);
      }
      let body;try{body=await readBody(request);}catch{return json({error:'INVALID_REQUEST'},400,cors);}
      const id=crypto.randomUUID().replaceAll('-','');
      const result=await env.ROOMS.get(env.ROOMS.idFromName(id)).fetch('https://room/init',{method:'POST',body:JSON.stringify(body)});
      return json({id,...await result.json()},result.status,cors);
    }
    const match=url.pathname.match(/^\/rooms\/([a-f0-9]{32})\/(socket|check|poll)$/);
    if(match){
      const [,id,action]=match;
      const stub=env.ROOMS.get(env.ROOMS.idFromName(id));
      if(action==='socket' && request.headers.get('Upgrade')?.toLowerCase()==='websocket') return stub.fetch(request);
      if(action!=='socket' && request.method==='POST'){
        let body;try{body=await readBody(request);}catch{return json({error:'INVALID_REQUEST'},400,cors);}
        const result=await stub.fetch(`https://room/${action}`,{method:'POST',body:JSON.stringify(body)});
        return new Response(result.body,{status:result.status,headers:{...cors,'Content-Type':'application/json','Cache-Control':'no-store'}});
      }
    }
    return json({error:'NOT_FOUND'},404,cors);
  }
};
export class MatchRoom {
  constructor(){this.room=null;this.timer=null;}
  startTimer(){
    if(this.timer)return;
    this.timer=setInterval(()=>{if(!this.room.advance()){clearInterval(this.timer);this.timer=null;}},50);
  }
  async fetch(request){
    const url=new URL(request.url);
    if(url.pathname==='/init' && request.method==='POST' && !this.room){
      const body=await request.json();this.room=new Room(body.duration,body.mode);return json(this.room.credentials());
    }
    if(!this.room || this.room.status==='expired')return error('ROOM_EXPIRED',404);
    if(url.pathname==='/check' || url.pathname==='/poll'){
      const body=await request.json();
      const access=this.room.inspect(body.token,body.resume);
      if(access.error)return error(access.error,403);
      if(url.pathname==='/check')return json({ok:true,team:access.team,status:this.room.status});
      if(typeof body.session!=='string' || !/^[a-f0-9]{32}$/.test(body.session))return error('INVALID_SESSION');
      const seat=this.room.seats[access.team];
      let socket=seat.socket;
      if(socket?.pollSession!==body.session){
        if(socket && !body.connect)return error('SESSION_REPLACED',409);
        if(body.leave)return json({ok:true});
        const index=this.room.authorize(body.token,body.resume);
        socket={pollSession:body.session,send(){},close(){}};
        this.room.attach(index,socket);this.startTimer();
      }
      if(body.leave){this.room.detach(access.team,socket);return json({ok:true});}
      this.room.receive(access.team,socket,JSON.stringify({type:'ping'}));
      if(body.input)this.room.receive(access.team,socket,JSON.stringify({type:'input',keeperAxis:body.input.keeperAxis,keeperTarget:body.input.keeperTarget}));
      if(body.command && ['mode','rematch'].includes(body.command.type))this.room.receive(access.team,socket,JSON.stringify(body.command));
      return json({team:access.team,duration:this.room.duration,snapshot:this.room.snapshot()});
    }
    const index=this.room.authorize(url.searchParams.get('token'),url.searchParams.get('resume'));
    if(index<0)return error('INVALID_INVITE',403);
    const pair=new WebSocketPair();const client=pair[0],server=pair[1];server.accept();
    server.addEventListener('message',e=>this.room.receive(index,server,e.data));
    server.addEventListener('close',()=>this.room.detach(index,server));
    server.addEventListener('error',()=>this.room.detach(index,server));
    this.room.attach(index,server);this.startTimer();
    return new Response(null,{status:101,webSocket:client});
  }
}
