import { createMatch, setKeeperMode } from '../src/game/state.js';
import { step } from '../src/game/sim.js';
import { FIELD, TICK_RATE } from '../src/constants.js';

const roundPosition = value => Math.round(value * 10) / 10;
const token = () => crypto.randomUUID().replaceAll('-', '');
const validToken = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const modeOf = value => value === 'auto' ? 'auto' : 'manual';
const emptyInput = () => ({keeperAxis: 0, keeperTarget: null});
const visibleEvents = new Set(['kickoff','goal','save','shot','restart','fulltime']);

export class Room {
  constructor(duration, mode, now = Date.now()) {
    this.duration = [60,180,300].includes(duration) ? duration : 180;
    this.invite = token();
    this.seats = [modeOf(mode), 'manual'].map((mode, i) => ({token: i === 0 ? token() : null, mode, socket: null, input: emptyInput(), seen: now, ready: false, lastInput: 0, windowStart: now, messages: 0, sentEvent: 0}));
    this.status = 'waiting';
    this.round = 0;
    this.events = [];
    this.sequence = 0;
    this.last = now;
    this.activity = now;
    this.state = createMatch({duration: this.duration});
  }
  credentials() { return {hostToken: this.seats[0].token, inviteToken: this.invite}; }
  inspect(credential, resume) {
    if (!validToken(credential)) return { error: 'INVALID_INVITE' };
    const existing = this.seats.findIndex(seat => seat.token === credential);
    if (existing >= 0) return { team: existing };
    if (credential !== this.invite) return { error: 'INVALID_INVITE' };
    if (!validToken(resume) || resume === this.seats[0].token || resume === this.invite) return { error: 'INVALID_SECRET' };
    if (this.seats[1].token && resume !== this.seats[1].token) return { error: 'INVITE_USED' };
    return { team: 1 };
  }
  authorize(credential, resume) {
    const { team } = this.inspect(credential, resume);
    if (team === undefined) return -1;
    if (team === 1 && !this.seats[1].token) this.seats[1].token = resume;
    return team;
  }

  attach(index, socket, now = Date.now()) {
    const seat = this.seats[index];
    const old = seat.socket;
    seat.socket = socket;
    if (old) { try { old.close(4001, 'Replaced'); } catch {} }
    seat.seen = now; seat.input = emptyInput(); seat.sentEvent = 0; this.activity = now;
    setKeeperMode(this.state,index,seat.mode);
    socket.send(JSON.stringify({type:'joined', team:index, duration:this.duration}));
    if (this.status === 'waiting' && this.seats.every(s=>s.socket)) this.start(now);
    this.broadcast();
  }
  detach(index, socket, now = Date.now()) {
    const seat = this.seats[index];
    if (seat.socket !== socket) return;
    seat.socket = null; seat.input = emptyInput(); seat.ready = false;
    setKeeperMode(this.state,index,'auto');
    this.activity = now;
    this.broadcast();
  }
  receive(index, socket, raw, now = Date.now()) {
    const seat = this.seats[index];
    if (seat.socket !== socket || typeof raw !== 'string' || raw.length > 512) return;
    if (now-seat.windowStart>=1000) {seat.windowStart=now;seat.messages=0;}
    if (++seat.messages>50) return;
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'leave') { this.detach(index, socket, now); try { socket.close(1000, 'Left'); } catch {} return; }
    if (msg.type === 'ping') { seat.seen=now; if(!socket.pollSession){try{socket.send(JSON.stringify({type:'pong'}));}catch{}} return; }
    if (msg.type === 'input' && this.status === 'playing') {
      if (now-seat.lastInput < 25) return;
      seat.lastInput=now; seat.seen=now;
      seat.input = {keeperAxis: Number.isFinite(msg.keeperAxis) ? Math.max(-1,Math.min(1,msg.keeperAxis)) : 0, keeperTarget: Number.isFinite(msg.keeperTarget) ? Math.max(FIELD.cx-83, Math.min(FIELD.cx+83,msg.keeperTarget)) : null};
    } else if (msg.type === 'mode' && ['auto','manual'].includes(msg.mode)) {
      seat.mode=msg.mode; seat.input=emptyInput(); seat.seen=now;
      setKeeperMode(this.state,index,seat.mode); this.broadcast();
    } else if (msg.type === 'rematch' && this.status === 'finished') {
      seat.ready=true; seat.seen=now;
      if (this.seats.every(s=>s.ready && s.socket)) this.start(now);
      this.broadcast();
    }
  }
  start(now) {
    this.round++; this.status='playing'; this.events=[]; this.sequence=0; this.last=now;
    for (const seat of this.seats) { seat.ready=false; seat.input=emptyInput(); seat.sentEvent=0; }
    this.state=createMatch({duration:this.duration,seed:crypto.getRandomValues(new Uint32Array(1))[0],keeperModes:this.seats.map(s=>s.socket?s.mode:'auto')});
  }
  advance(now = Date.now()) {
    for (let i=0;i<2;i++) {
      const s=this.seats[i];
      if (now-s.lastInput>2000 && (s.input.keeperAxis || s.input.keeperTarget!==null))s.input=emptyInput();
      if (s.socket && now-s.seen>15000) { const socket=s.socket; this.detach(i,socket,now); try {socket.close(4000,'Timeout');} catch {} }
    }
    if (this.status === 'playing') {
      let ticks=Math.min(120,Math.floor((now-this.last)*TICK_RATE/1000));
      while (ticks-->0 && this.state.phase!=='fulltime') {
        step(this.state,this.seats.map(s=>s.input)); this.last+=1000/TICK_RATE;
        for (const event of this.state.events) if (visibleEvents.has(event.type)) {
          this.events.push({...event,id:++this.sequence,tick:this.state.tick,score:[...this.state.score]});
          if(this.events.length>30) this.events.shift();
        }
      }
      if(this.state.phase==='fulltime'){this.status='finished';this.activity=now;}
      this.broadcast();
    }
    const timeout=this.status==='waiting'?600000:300000;
    const empty = !this.seats.some(s => s.socket);
    if ((empty && now-this.activity>60000) || (this.status!=='playing' && now-this.activity>timeout)){this.status='expired';this.broadcast();for(const s of this.seats){try{s.socket?.close(4002,'Expired');}catch{}} return false;}
    return true;
  }
  snapshot(events = this.events) {
    const {tick,config,phase,message,score,stats,lastGoalTeam,restartTeam,ball,teams}=this.state;
    return {type:'snapshot',status:this.status,round:this.round,connected:this.seats.map(s=>!!s.socket),ready:this.seats.map(s=>s.ready),events,state:{tick,config,phase,message,score,stats,lastGoalTeam,restartTeam,ball:{x:roundPosition(ball.x),y:roundPosition(ball.y),z:roundPosition(ball.z),owner:ball.owner},teams:teams.map(t=>({index:t.index,players:t.players.map(({idx,number,role,x,y,down})=>({idx,number,role,x:roundPosition(x),y:roundPosition(y),down}))}))}};
  }
  broadcast() {
    for(const seat of this.seats) if(seat.socket && !seat.socket.pollSession) {
      const events=this.events.filter(e=>e.id>seat.sentEvent);
      try{seat.socket.send(JSON.stringify(this.snapshot(events)));seat.sentEvent=this.sequence;}catch{}
    }
  }
}
