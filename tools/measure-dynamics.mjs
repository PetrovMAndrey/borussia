import { createMatch, advanceOf } from '../src/game/state.js';
import { step } from '../src/game/sim.js';
import { isGoalBound } from '../src/game/keeper.js';
import { FIELD, TICK_RATE } from '../src/constants.js';
const seeds = [17, 81, 202, 391, 755, 12345];
for (const duration of [60, 180, 300]) {
  const totals = [0,1].map(() => ({ attacks:0, shots:0, onTarget:0, dangerous:0, goals:0, saves:0, active:0, gaps:[], maxGap:0 }));
  for (const seed of seeds) {
    const s = createMatch({duration, seed});
    const attacking = [false,false], danger = [false,false], last = [0,0], activeUntil = [0,0];
    while (s.phase !== 'fulltime') {
      step(s);
      const b = s.ball;
      for (const i of [0,1]) {
        const t = totals[i];
        const adv = advanceOf(s.teams[i], b.y);
        if (b.owner?.team === 1-i || adv < .55) attacking[i] = false;
        if (b.owner?.team === i && adv >= .67 && !attacking[i]) { attacking[i] = true; t.attacks++; }
        const threat = s.phase === 'play' && (b.owner?.team === i && adv > .80 && Math.abs(b.x-FIELD.cx)<170 || b.lastKick?.team===i && b.lastKick.kind==='shot' && isGoalBound(s,1-i));
        if (threat && !danger[i]) { t.dangerous++; t.gaps.push((s.tick-last[i])/TICK_RATE); last[i]=s.tick; }
        danger[i] = threat;
        if (threat || b.owner?.team===1-i && b.owner.idx===0) activeUntil[i]=s.tick+60;
        if (s.tick <= activeUntil[i]) t.active++;
      }
      for (const e of s.events) if (e.type==='shot' && b.lastKick?.team===e.team && isGoalBound(s,1-e.team)) totals[e.team].onTarget++;
    }
    for (const i of [0,1]) { const t=totals[i]; t.shots+=s.stats[i].shots; t.saves+=s.stats[1-i].saves; t.goals+=s.score[i]; t.gaps.push((s.tick-last[i])/TICK_RATE); }
  }
  console.log(JSON.stringify({duration,seeds:seeds.length,teams:totals.map(t=>({...Object.fromEntries(['attacks','shots','onTarget','dangerous','goals','saves'].map(k=>[k,+(t[k]/seeds.length).toFixed(2)])), inactive: +(duration-t.active/TICK_RATE/seeds.length).toFixed(1), meanGap: +(t.gaps.reduce((a,b)=>a+b,0)/t.gaps.length).toFixed(1), maxGap: +Math.max(...t.gaps).toFixed(1)}))}));
}
