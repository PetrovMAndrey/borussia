import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../server/room.js';
import { FIELD } from '../src/constants.js';
const connection=()=>({messages:[],send(raw){this.messages.push(JSON.parse(raw));},close(){this.closed=true;}});
const credential='a'.repeat(32);
test('private rooms, two keepers, shared snapshots, reconnect and rematch',()=>{
  const r=new Room(60,'manual',0), other=new Room(180,'auto',0), a=connection(),b=connection();
  assert.equal(r.authorize(other.invite,credential),-1);
  assert.equal(r.authorize(r.credentials().hostToken),0);
  r.attach(0,a,0);assert.equal(r.status,'waiting');
  assert.equal(r.authorize(r.invite,credential),1);assert.equal(r.authorize(r.invite,'b'.repeat(32)),-1);
  r.attach(1,b,0);assert.equal(r.status,'playing');
  r.receive(0,a,JSON.stringify({type:'input',keeperTarget:FIELD.cx+80}),50);
  r.receive(1,b,JSON.stringify({type:'input',keeperTarget:FIELD.cx-80}),50);
  for(let now=50;now<=1500;now+=50)r.advance(now);
  assert.ok(r.state.teams[0].players[0].x>FIELD.cx);assert.ok(r.state.teams[1].players[0].x<FIELD.cx);
  assert.deepEqual(a.messages.at(-1),b.messages.at(-1));assert.equal(other.state.tick,0);
  r.receive(0,a,'{"type":"mode","mode":"auto"}',1501);assert.deepEqual(r.state.config.keeperModes,['auto','manual']);
  r.detach(1,b,1502);assert.equal(r.state.config.keeperModes[1],'auto');
  const c=connection();assert.equal(r.authorize(credential),1);r.attach(1,c,1503);assert.equal(r.state.config.keeperModes[1],'manual');
  for(let now=1550;now<=61000;now+=50){if(now%4000===0){r.receive(0,a,'{"type":"ping"}',now);r.receive(1,c,'{"type":"ping"}',now);}r.advance(now);}
  assert.equal(r.status,'finished');assert.equal(r.state.tick,3600);assert.deepEqual(a.messages.at(-1),c.messages.at(-1));
  r.receive(0,a,'{"type":"rematch"}',61001);assert.equal(r.status,'finished');r.receive(1,c,'{"type":"rematch"}',61002);assert.equal(r.round,2);assert.equal(r.state.tick,0);assert.deepEqual(r.state.score,[0,0]);
});

test('parallel matches advance independently and reject another room’s credentials', () => {
  const rooms = [new Room(60,'manual',0), new Room(300,'auto',0)];
  const sockets = rooms.map(() => [connection(),connection()]);
  rooms.forEach((room,i) => {
    assert.equal(room.authorize(rooms[1-i].credentials().hostToken),-1);
    assert.equal(room.authorize(room.invite,String(i+1).repeat(32)),1);
    room.attach(0,sockets[i][0],0); room.attach(1,sockets[i][1],0);
  });
  rooms[0].receive(0,sockets[0][0],'{"type":"input","keeperTarget":999999,"keeperAxis":99}',50);
  assert.equal(rooms[0].seats[0].input.keeperTarget,FIELD.cx+83);
  assert.equal(rooms[0].seats[0].input.keeperAxis,1);
  for(let now=50;now<=1000;now+=50) for(const room of rooms) room.advance(now);
  assert.ok(rooms.every(room=>room.state.tick>=59));
  assert.equal(rooms[0].state.config.durationTicks,3600);
  assert.equal(rooms[1].state.config.durationTicks,18000);
  assert.deepEqual(rooms[0].state.config.keeperModes,['manual','manual']);
  assert.deepEqual(rooms[1].state.config.keeperModes,['auto','manual']);
  rooms[0].detach(0,sockets[0][0],1001);
  assert.equal(rooms[0].state.config.keeperModes[0],'auto');
  assert.equal(rooms[1].status,'playing');
});

test('preflight does not reserve guest seat, expired rooms free resources, stale input stops', () => {
  const r=new Room(300,'manual',0), a=connection(), b=connection();
  assert.deepEqual(r.inspect(r.invite,'a'.repeat(32)),{team:1});
  assert.deepEqual(r.inspect(r.invite,'b'.repeat(32)),{team:1});
  assert.equal(r.seats[1].token,null);
  r.attach(0,a,0);assert.equal(r.authorize(r.invite,'a'.repeat(32)),1);r.attach(1,b,0);
  assert.deepEqual(r.inspect(r.invite,'b'.repeat(32)),{error:'INVITE_USED'});
  r.receive(0,a,'{"type":"input","keeperAxis":1}',50);
  r.advance(2100);assert.equal(r.seats[0].input.keeperAxis,0);
  r.detach(0,a,2200);r.detach(1,b,2200);
  assert.equal(r.advance(62201),false);assert.equal(r.status,'expired');
});
