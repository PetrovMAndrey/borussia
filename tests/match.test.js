import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELD, GOAL_W, TICK_RATE, KEEPER_SPEED, DT, PLAYER_CLEARANCE } from '../src/constants.js';
import { createMatch, hashState } from '../src/game/state.js';
import { step } from '../src/game/sim.js';
import { separatePlayers } from '../src/game/contact.js';

function run(duration, seed, keeperMode = 'auto') {
  const state = createMatch({ duration, seed, keeperMode });
  assert.equal(state.teams.length, 2);
  assert.ok(state.teams.every(team => team.players.length === 11));
  const goalEvents = [0,0];
  let completed = 0, saves = 0, shots = 0, tackles = 0, fulltime = 0, moving = 0;
  const maxTicks = duration * TICK_RATE;
  const players = state.teams.flatMap(team => team.players);
  let minDistance = Infinity;
  let challenges = 0;
  for (let i = 0; i < maxTicks; i++) {
    const input = keeperMode === 'manual' ? { keeperTarget: FIELD.cx + Math.sin(i / 90) * 65 } : {};
    step(state, input);
    assert.equal(state.tick, i+1);
    assert.ok(state.score.every(x => Number.isInteger(x) && x >= 0));
    for (const team of state.teams) for (const p of team.players) {
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
      if (p.idx !== 0 && Math.hypot(p.vx,p.vy) > 10) moving++;
    }
    for (let a = 0; a < players.length; a++) {
      for (let b = a + 1; b < players.length; b++) {
        const gap = Math.hypot(players[a].x - players[b].x, players[a].y - players[b].y);
        minDistance = Math.min(minDistance, gap);
        assert.ok(gap >= PLAYER_CLEARANCE - 1.5, `player overlap at tick ${state.tick}: ${gap.toFixed(2)}`);
      }
    }
    if (state.ball.owner) {
      const p = state.teams[state.ball.owner.team].players[state.ball.owner.idx];
      if (p.role !== 'gk') {
        const distance = Math.hypot(state.ball.x-p.x,state.ball.y-p.y);
        assert.ok(distance >= 19.99 && distance <= 23.01, `controlled ball incorrectly positioned: ${distance}`);
      }
    }
    assert.ok([state.ball.x,state.ball.y,state.ball.z,state.ball.vx,state.ball.vy].every(Number.isFinite));
    for (const e of state.events) {
      if (e.type === 'goal') goalEvents[e.team]++;
      if (e.type === 'fulltime') fulltime++;
      if (e.type === 'shot') shots++;
      if (e.type === 'save') saves++;
      if (e.type === 'passComplete') completed++;
      if (e.type === 'tackle' || e.type === 'intercept') tackles++;
      if (e.type === 'tackle') challenges++;
    }
    if (i < maxTicks-1) assert.notEqual(state.phase,'fulltime');
  }
  assert.equal(state.phase, 'fulltime');
  assert.deepEqual(state.score, goalEvents);
  assert.equal(fulltime,1);
  assert.equal(completed,state.stats[0].completedPasses+state.stats[1].completedPasses);
  assert.equal(saves,state.stats[0].saves+state.stats[1].saves);
  assert.equal(shots,state.stats[0].shots+state.stats[1].shots);
  assert.ok(moving > maxTicks * 5, 'outfield players stay active');
  assert.ok(completed > 0, 'completed passes occur');
  assert.ok(tackles > 0, 'interceptions or tackles occur');
  const hash = hashState(state);
  step(state);
  assert.equal(state.tick,maxTicks);
  assert.equal(hashState(state),hash);
  assert.deepEqual(state.events,[]);
  return { score: state.score.join(':'), shots, saves, completed, tackles, challenges, minDistance: Math.round(minDistance * 100) / 100, hash };
}

for (const duration of [60,180,300]) {
  test(`automatic ${duration / 60} min: eight complete matches`, () => {
    const results = Array.from({length: 8}, (_, i) => run(duration,i+1));
    assert.ok(results.some(r => r.shots > 0));
    assert.ok(results.some(r => r.score !== '0:0'));
    console.log(`AUTO ${duration}s`, JSON.stringify(results));
  });
  test(`manual ${duration / 60} min: three complete matches`, () => {
    const results = Array.from({length: 3}, (_, i) => run(duration,i+10,'manual'));
    console.log(`MANUAL ${duration}s`,JSON.stringify(results));
  });
}

function freePlay(mode = 'manual') {
  const s = createMatch({ duration:60, keeperMode:mode });
  s.phase = 'play'; s.phaseTimer = 0;
  s.ball.protectedFor = null;
  s.ball.x = FIELD.cx; s.ball.y = FIELD.cy; s.ball.vx = 0; s.ball.vy = 0;
  for (const team of s.teams) for (const p of team.players) if (p.idx > 0) p.down = 300;
  return s;
}

test('manual goalkeeper follows absolute target and keyboard axis with limited speed', () => {
  const s = freePlay(); const k = s.teams[0].players[0];
  const start = k.x;
  step(s,{keeperTarget:FIELD.cx+1000});
  assert.ok(k.x-start <= KEEPER_SPEED*DT+1e-6);
  for (let i=0;i<55;i++) step(s,{keeperTarget:FIELD.cx+1000});
  assert.ok(k.x >= FIELD.cx+GOAL_W/2-2);
  assert.ok(k.x <= FIELD.cx+GOAL_W/2+10+.1);
  for (let i=0;i<60;i++) step(s,{keeperAxis:-1});
  assert.ok(k.x < FIELD.cx-30);
  for (let i=0;i<50;i++) step(s,{keeperAxis:-1});
  assert.ok(k.x >= FIELD.cx-GOAL_W/2-10-.1);
});

test('automatic keeper tracks danger without manual input', () => {
  const s=freePlay('auto'), k=s.teams[0].players[0];
  s.ball.x=FIELD.cx+100; s.ball.y=FIELD.bottom-180;
  for(let i=0;i<20;i++) step(s);
  assert.ok(k.x>FIELD.cx+15);
});

function shot(mode, offset, speed, horizontalSpeed = 0) {
  const s=freePlay(mode), k=s.teams[0].players[0];
  k.x=FIELD.cx; k.y=FIELD.bottom-18; k.vx=horizontalSpeed;
  s.ball.x=k.x+offset; s.ball.y=k.y-6; s.ball.vy=speed; s.ball.vx=0;
  s.ball.lastTouch={team:1,idx:9}; s.ball.lastKick={team:1,idx:9,kind:'shot'};
  return s;
}

test('centred shot is caught, then automatically distributed in both modes', () => {
  for(const mode of ['manual','auto']){
    const s=shot(mode,0,550); step(s,{keeperTarget:FIELD.cx+60});
    assert.deepEqual(s.ball.owner,{team:0,idx:0});
    assert.equal(s.stats[0].saves,1);
    assert.ok(s.events.some(e=>e.type==='save'&&!e.parry));
    let passed=false;
    for(let i=0;i<50;i++){step(s,{keeperTarget:FIELD.cx+60});if(s.events.some(e=>e.type==='pass'&&e.team===0&&e.idx===0))passed=true;}
    assert.ok(passed, 'keeper automatically distributes ball');
  }
});

test('strong off-centre shot is parried away from goal', () => {
  const s=shot('manual',15,800,120); step(s);
  assert.equal(s.ball.owner,null);
  assert.equal(s.stats[0].saves,1);
  assert.ok(s.ball.vy<0);
  assert.ok(s.events.some(e=>e.type==='save'&&e.parry));
});

test('missed shot crosses the goal line once, score and kickoff are consistent', () => {
  const s=shot('manual',55,600);let goals=0;
  for(let i=0;i<110;i++){step(s);goals+=s.events.filter(e=>e.type==='goal').length;}
  assert.equal(goals,1); assert.deepEqual(s.score,[0,1]);
  assert.ok(['kickoff','play'].includes(s.phase));
});

test('identical state and input give identical final state', () => {
  assert.deepEqual(run(60,77,'manual'), run(60,77,'manual'));
});


test('coincident and crowded players separate without leaving closing velocity', () => {
  const s = freePlay('auto');
  const p = s.teams[0].players[5], q = s.teams[1].players[5], r = s.teams[0].players[6];
  Object.assign(p, { x: FIELD.cx, y: FIELD.cy, vx: 80, vy: 0 });
  Object.assign(q, { x: FIELD.cx, y: FIELD.cy, vx: -80, vy: 0 });
  Object.assign(r, { x: FIELD.cx + 5, y: FIELD.cy + 5, vx: 0, vy: 0 });
  separatePlayers(s);
  for (const [a,b] of [[p,q],[p,r],[q,r]]) {
    assert.ok(Math.hypot(a.x-b.x,a.y-b.y) >= PLAYER_CLEARANCE-0.5);
  }
  const dx=q.x-p.x, dy=q.y-p.y;
  assert.ok((p.vx-q.vx)*dx+(p.vy-q.vy)*dy <= 0.1);
});

function duel() {
  const s = freePlay('auto');
  s.rng = 5;
  for (const team of s.teams) for (const p of team.players) {
    p.x=FIELD.left+30+p.idx*39; p.y=team.index===0?FIELD.bottom-60:FIELD.top+60; p.vx=p.vy=0;
  }
  const carrier=s.teams[0].players[5], defender=s.teams[1].players[5];
  Object.assign(carrier,{x:FIELD.cx,y:FIELD.cy,dirX:0,dirY:-1,down:0,holdTicks:0});
  Object.assign(defender,{x:FIELD.cx,y:FIELD.cy-31,dirX:0,dirY:1,down:0});
  Object.assign(s.ball,{x:carrier.x,y:carrier.y-23,z:0,owner:{team:0,idx:5},lastTouch:{team:0,idx:5}});
  return { s, carrier, defender };
}

test('standing defender wins an exposed ball without merging with the carrier', () => {
  const { s, carrier, defender } = duel();
  let challenges=0;
  for (let i=0;i<8;i++) {
    step(s);
    challenges+=s.events.filter(event=>event.type==='tackle').length;
    assert.ok(Math.hypot(carrier.x-defender.x,carrier.y-defender.y)>=PLAYER_CLEARANCE-0.5);
  }
  assert.equal(challenges,1);
  assert.deepEqual(s.ball.owner,{team:1,idx:5});
  assert.ok(carrier.cooldown>0);
  assert.equal(carrier.down,0);
});


test('a defender following at running speed moves around the carrier instead of sticking to his back', () => {
  const { s, carrier, defender } = duel();
  carrier.vy = -140;
  Object.assign(defender, { y: carrier.y + PLAYER_CLEARANCE, vy: -140, dirY: -1 });
  let contact = 0, longestContact = 0, lateral = 0;
  for (let i=0;i<150;i++) {
    step(s);
    const distance = Math.hypot(carrier.x-defender.x,carrier.y-defender.y);
    assert.ok(distance >= PLAYER_CLEARANCE-0.5);
    contact = distance < PLAYER_CLEARANCE+2 ? contact+1 : 0;
    longestContact = Math.max(longestContact,contact);
    lateral = Math.max(lateral, Math.abs(carrier.x-defender.x));
  }
  assert.ok(longestContact < 20, `prolonged rear contact: ${longestContact} ticks`);
  assert.ok(lateral > 20, 'defender moves to the side of the carrier');
});
