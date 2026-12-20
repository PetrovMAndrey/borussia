const PRODUCTION_API = 'https://borball-live.borball.workers.dev';
const LAN = location.port === '8791' && location.protocol === 'http:';
export const API = LAN ? location.origin : ['127.0.0.1', 'localhost'].includes(location.hostname)
  ? 'http://127.0.0.1:8790' : PRODUCTION_API;
const key = id => `borball-room-${id}`;
const hexToken = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), v => v.toString(16).padStart(2,'0')).join('');
const validToken = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const save = data => { try { sessionStorage.setItem(key(data.id), JSON.stringify(data)); } catch {} };
const descriptions = {
  INVALID_INVITE: 'Приглашение недействительно. Попросите друга создать новую ссылку.',
  INVALID_SECRET: 'Не удалось подтвердить место участника. Откройте новую ссылку.',
  INVITE_USED: 'Приглашение уже использовано в другой вкладке или браузере. Вернитесь туда либо попросите новую ссылку.',
  ROOM_EXPIRED: 'Комната закрыта или сервер был перезапущен. Создайте новый матч.',
  SESSION_REPLACED: 'Матч открыт в другой вкладке.',
  ORIGIN_DENIED: 'Сервер отклонил адрес страницы. Откройте официальный сайт BORBALL.',
  NETWORK: 'Нет доступа к игровому серверу. Проверьте сеть, VPN или другое подключение.',
  RATE_LIMITED: 'Слишком много новых комнат. Подождите минуту и повторите попытку.',
  SERVER: 'Игровой сервер временно недоступен. Повторите подключение позже.',
};
class ConnectionError extends Error {
  constructor(code) { super(descriptions[code] || descriptions.SERVER); this.code=code; }
}
async function request(path, body, signal) {
  const controller=new AbortController();
  const abort=()=>controller.abort();
  if(signal?.aborted)controller.abort();else signal?.addEventListener('abort',abort,{once:true});
  const timer=setTimeout(abort,6500);
  try {
    const response=await fetch(`${API}${path}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:controller.signal,cache:'no-store'});
    let data;try{data=await response.json();}catch{throw new ConnectionError('SERVER');}
    if(!response.ok)throw new ConnectionError(data.error || 'SERVER');
    return data;
  } catch(error) { throw error instanceof ConnectionError ? error : new ConnectionError('NETWORK'); }
  finally {clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
export function roomFromURL() {
  const url=new URL(location.href),id=url.searchParams.get('room');
  if(!validToken(id))return null;
  const invite=new URLSearchParams(url.hash.slice(1)).get('invite');
  let saved;try{saved=JSON.parse(sessionStorage.getItem(key(id)));}catch{}
  if(saved && validToken(saved.token) && !(saved.host && invite))return {...saved,id,invite:invite||saved.invite};
  if(!validToken(invite))return null;
  const data={id,token:hexToken(),invite};save(data);return data;
}
export async function createRoom(duration,mode) {
  const {id,hostToken,inviteToken}=await request('/rooms',{duration,mode});
  const data={id,token:hostToken,host:true,invite:inviteToken};save(data);
  const url=new URL(location.href);url.searchParams.set('room',id);url.hash='';history.replaceState(null,'',url);
  return data;
}
export function invitation(data) {
  const url=new URL(location.href);url.searchParams.set('room',data.id);url.hash=`invite=${data.invite}`;return url.href;
}

export class FriendClient {
  constructor(data,onMessage,onStatus) {
    this.data=data;this.onMessage=onMessage;this.onStatus=onStatus;
    this.closed=false;this.attempt=0;this.generation=0;this.transport=LAN?'https':'websocket';this.session=hexToken();
    this.input={};this.commands=[];this.lastInputAt=0;this.lastInputKey='';this.interpolationMs=50;
    this.connect();
  }
  credentials(){return {token:this.data.host||this.data.joined?this.data.token:this.data.invite,resume:this.data.token};}
  path(action){return `/rooms/${this.data.id}/${action}`;}
  status(message,connected=false,retry=false){this.onStatus(message,{connected,retry,transport:this.transport});}
  clear(){
    clearTimeout(this.retry);clearTimeout(this.openTimer);clearInterval(this.ping);clearTimeout(this.pollTimer);clearTimeout(this.watchdog);
    this.abort?.abort();const socket=this.socket;this.socket=null;try{socket?.close();}catch{}
  }
  async connect(){
    if(this.closed)return;
    this.clear();const generation=++this.generation;this.abort=new AbortController();
    this.status('Проверка доступа к комнате…');
    try{await request(this.path('check'),this.credentials(),this.abort.signal);}
    catch(error){if(generation===this.generation&&!this.closed)this.fail(error);return;}
    if(generation!==this.generation||this.closed)return;
    if(this.transport==='https'){this.poll(true,generation);return;}
    this.status('Подключение WebSocket…');
    const url=new URL(`${API}${this.path('socket')}`);url.protocol=url.protocol==='https:'?'wss:':'ws:';
    const {token,resume}=this.credentials();url.searchParams.set('token',token);url.searchParams.set('resume',resume);
    let socket;try{socket=new WebSocket(url);}catch{this.fallback();return;}
    this.socket=socket;let joined=false;
    const active=()=>this.socket===socket&&!this.closed;
    this.openTimer=setTimeout(()=>{if(active()&&!joined)this.fallback();},5000);
    const watch=()=>{clearTimeout(this.watchdog);this.watchdog=setTimeout(()=>{if(active())this.fallback();},18000);};
    socket.onmessage=event=>{
      if(!active())return;let msg;try{msg=JSON.parse(event.data);}catch{return;}
      watch();
      if(msg.type==='joined'){joined=true;clearTimeout(this.openTimer);this.joined(msg.team,msg.duration);}
      else if(msg.type!=='pong')this.onMessage(msg);
    };
    socket.onopen=()=>{if(active())this.ping=setInterval(()=>this.send({type:'ping'}),4000);};
    socket.onclose=event=>{
      if(!active())return;clearInterval(this.ping);clearTimeout(this.openTimer);clearTimeout(this.watchdog);
      if(event.code===4001||event.code===4002){this.fail(new ConnectionError(event.code===4001?'SESSION_REPLACED':'ROOM_EXPIRED'));return;}
      this.fallback();
    };
  }
  joined(team,duration){this.data.joined=true;save(this.data);this.attempt=0;this.status(this.transport==='https'?(LAN?'Подключено · локальная сеть':'Подключено · HTTPS'):'Подключено',true);this.onMessage({type:'joined',team,duration});}
  fallback(){if(this.closed)return;this.transport='https';this.interpolationMs=200;this.status('WebSocket недоступен. Пробуем HTTPS…');this.connect();}
  async poll(connect,generation){
    if(this.closed||generation!==this.generation)return;
    const command=this.commands[0];
    const started=performance.now();
    try{
      const data=await request(this.path('poll'),{...this.credentials(),session:this.session,connect,input:this.input,command},this.abort.signal);
      if(this.closed||generation!==this.generation)return;
      if(command)this.commands.shift();
      if(connect)this.joined(data.team,data.duration);
      this.attempt=0;this.onMessage(data.snapshot);
      const interval=data.snapshot.status==='playing'?200:1000;
      this.interpolationMs=Math.max(50,Math.min(400,interval+performance.now()-started));
      if(data.snapshot.status==='expired'){this.fail(new ConnectionError('ROOM_EXPIRED'));return;}
      this.pollTimer=setTimeout(()=>this.poll(false,generation),Math.max(0,interval-(performance.now()-started)));
    }catch(error){if(!this.closed&&generation===this.generation)this.fail(error);}
  }
  fail(error){
    this.clear();++this.generation;
    const retryable=['NETWORK','SERVER'].includes(error.code);
    if(retryable && ++this.attempt<=3){this.status(`${error.message} Попытка ${this.attempt} из 3…`);this.retry=setTimeout(()=>this.connect(),this.attempt*1500);return;}
    this.status(error.message,false,retryable||error.code==='SESSION_REPLACED');
  }
  reconnect(){if(this.closed)return;this.attempt=0;this.transport=LAN?'https':'websocket';this.interpolationMs=LAN?200:50;this.session=hexToken();this.connect();}
  send(message){
    if(message.type==='input'){
      this.input={keeperAxis:message.keeperAxis,keeperTarget:message.keeperTarget};
      if(this.transport==='https')return;
      const value=JSON.stringify(this.input),now=performance.now();
      if(value===this.lastInputKey&&now-this.lastInputAt<1000)return;
      this.lastInputKey=value;this.lastInputAt=now;
    }
    if(this.transport==='https'){if(['mode','rematch'].includes(message.type))this.commands.push(message);return;}
    if(this.socket?.readyState===WebSocket.OPEN)this.socket.send(JSON.stringify(message));
  }
  close(){
    if(this.transport==='https')fetch(`${API}${this.path('poll')}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...this.credentials(),session:this.session,leave:true}),keepalive:true}).catch(()=>{});
    else this.send({type:'leave'});
    this.closed=true;++this.generation;this.clear();try{sessionStorage.removeItem(key(this.data.id));}catch{}
  }
}
