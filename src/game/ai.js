import {
  DT, FIELD, FIELD_H, GOAL_W, PEN_D, PEN_W, PLAYER_CLEARANCE,
} from '../constants.js';
import { clamp, dist, dist2, norm, randRange } from '../util.js';
import { speedForDistance } from '../constants.js';
import { advanceOf, ownGoalY, posFor, targetGoalY } from './state.js';
import { holdTheLine } from './offside.js';
import { RETREAT } from './formations.js';

// The AI runs INSIDE the simulation and only reads state + state.rng. That keeps
// everything deterministic, which is what makes the lockstep netcode work.

/** Difficulty profile for each automatic team. */
function skillOf(state, teamIdx) {
  const team = state.teams[teamIdx];
  return team.ai;
}

// Tried and rejected: keeping every non-chasing defender at least 58px from the
// ball. They all ended up standing at exactly that distance, in a ring around
// the carrier, which crowded him more than before and dropped scoring to 0.2
// goals a match. Spacing the lines apart does the same job without the ring.

function predictBall(state, t = 0.18) {
  const b = state.ball;
  return { x: b.x + b.vx * t, y: b.y + b.vy * t };
}

function nearestOpponent(state, teamIdx, x, y) {
  const opp = state.teams[1 - teamIdx];
  let best = null;
  let bestD = Infinity;
  for (const p of opp.players) {
    if (p.down > 0) continue;
    const d = dist2(x, y, p.x, p.y);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return { player: best, d: Math.sqrt(bestD) };
}

/** Which outfield player of this team chases the ball? */
export function chaserIndex(state, teamIdx) {
  const team = state.teams[teamIdx];
  const spot = predictBall(state, 0.18 - skillOf(state, teamIdx).reactTicks * DT);
  let best = -1;
  let bestD = Infinity;
  for (let i = 1; i < team.players.length; i++) {
    const p = team.players[i];
    if (p.down > 0) continue;
    const receiving = state.ball.lastKick?.kind === 'pass' && state.ball.lastKick.team === teamIdx && state.ball.lastKick.target === i;
    const d = dist(spot.x, spot.y, p.x, p.y) - (receiving ? 60 : 0) + (p.cooldown > 0 ? 35 : 0);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best < 0 ? 1 : best;
}

/** Formation position, shifted along with the ball. */
function homeSpot(state, teamIdx, i) {
  const team = state.teams[teamIdx];
  const f = team.formation[i];
  const b = state.ball;
  const adv = advanceOf(team, b.y);
  // The line moves with the ball, but retreats less eagerly than it advances,
  // and never drops onto its own goal line. Symmetric shifting with a floor of
  // 0.04 put the back four inside their own six yard box whenever they were
  // pinned back, which is exactly as useless as it sounds.
  //
  // Do not push the floor much higher: 0.15 keeps matches at under two goals,
  // 0.24 lets attackers run straight through for eight a match, and 0.28 for
  // nineteen. A high line only works with defenders who know how to hold it.
  // How far each line tracks back when the other side has the ball. Defenders
  // drop all the way, midfielders less, forwards barely: a whole team retreating
  // into its own box left an attacker no room to pass into and nothing to run
  // at. Coming forward is unaffected - everyone joins in with that.
  const retreat = RETREAT[f.role] ?? 1;
  const shift = (adv - 0.5) * (adv < 0.5 ? 0.32 * retreat : 0.55);
  let yFrac = clamp(f.y + shift, 0.15, 0.95);
  // Stay onside while we have the ball, otherwise the forwards camp behind the
  // defence and the game becomes one long whistle.
  if (b.owner && b.owner.team === teamIdx) yFrac = holdTheLine(state, teamIdx, yFrac);
  const xRel = clamp(f.x * 0.85 + ((b.x - FIELD.cx) / (FIELD.right - FIELD.cx)) * 0.28, -1, 1);
  return posFor(team, xRel, yFrac);
}

function keeperMove(state, teamIdx) {
  const team = state.teams[teamIdx];
  const k = team.players[0];
  const b = state.ball;
  const gy = ownGoalY(team);
  const inBox = Math.abs(b.y - gy) < PEN_D && Math.abs(b.x - FIELD.cx) < PEN_W / 2;

  // The keeper plays the same at every difficulty. Anticipate a shot’s
  // cross-goal position, then use the normal movement and collision rules.
  let tx;
  let ty;
  const timeToLine = (gy + team.attackDir * 18 - b.y) / b.vy;
  const interceptX = b.x + b.vx * timeToLine;
  if (!b.owner && b.lastKick?.kind === 'shot' && b.lastKick.team !== teamIdx && timeToLine > 0 && timeToLine < 0.9 && Math.abs(interceptX - FIELD.cx) < GOAL_W / 2 + 16) {
    tx = clamp(interceptX, FIELD.cx - GOAL_W / 2 - 10, FIELD.cx + GOAL_W / 2 + 10);
    ty = gy + team.attackDir * 18;
  } else if (inBox && dist(k.x, k.y, b.x, b.y) < 90) {
    // Come out for the ball.
    tx = b.x;
    ty = b.y;
  } else {
    // Stay on the line, tracking the ball but hugging the middle.
    tx = FIELD.cx + clamp(b.x - FIELD.cx, -GOAL_W / 2 - 14, GOAL_W / 2 + 14) * 0.85;
    const depth = inBox ? 26 : 14;
    ty = gy + team.attackDir * depth;
  }
  const d = norm(tx - k.x, ty - k.y);
  return d.l < 3 ? { x: 0, y: 0 } : { x: d.x, y: d.y };
}

/** Best team-mate to pass to, or null. */
function findPassTarget(state, teamIdx, from) {
  const team = state.teams[teamIdx];
  const opp = state.teams[1 - teamIdx];
  let best = null;
  let bestScore = -Infinity;

  for (let i = 1; i < team.players.length; i++) {
    const m = team.players[i];
    if (m.idx === from.idx || m.down > 0) continue;
    const d = dist(from.x, from.y, m.x, m.y);
    if (d < 55 || d > 340) continue;

    const forward = (advanceOf(team, m.y) - advanceOf(team, from.y)) * FIELD_H;
    if (forward < -60) continue; // do not play it far backwards
    const marker = nearestOpponent(state, teamIdx, m.x, m.y).d;

    // Check the complete lane including the first few metres. A nearby defender
    // can intercept before the pass reaches the middle of the segment.
    const tx = m.x + m.vx * 0.15;
    const ty = m.y + m.vy * 0.15;
    const dx = tx - from.x;
    const dy = ty - from.y;
    const laneLength2 = dx * dx + dy * dy;
    let clearance = Infinity;
    for (const o of opp.players) {
      if (o.down > 0) continue;
      const progress = clamp(((o.x - from.x) * dx + (o.y - from.y) * dy) / Math.max(1, laneLength2), 0.06, 1);
      const time = progress * d / 620;
      const separation = dist(from.x + dx * progress, from.y + dy * progress, o.x + o.vx * time * 0.5, o.y + o.vy * time * 0.5);
      clearance = Math.min(clearance, separation - progress * 12);
    }
    if (clearance < 27 || marker < 26) continue;

    // Similar options vary slightly from one possession to the next.
    const score = forward * 1.15 + marker * 1.1 - d * 0.28 + Math.min(clearance, 65) * 0.65 + randRange(state, -10, 10);
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

/**
 * Decision for the CPU player who has the ball.
 * Returns a running direction plus an optional kick. The kick is NOT executed
 * here: sim.js carries out every kick only after all 22 players have decided
 * their intent from the same snapshot.
 */
function ownerAction(state, teamIdx, i) {
  const team = state.teams[teamIdx];
  const p = team.players[i];
  const skill = skillOf(state, teamIdx);
  const goalY = targetGoalY(team);
  const goalX = FIELD.cx;
  const dGoal = dist(p.x, p.y, goalX, goalY);
  const pressure = nearestOpponent(state, teamIdx, p.x, p.y).d;

  // Keeper: hold on to it briefly, then hoof it upfield.
  if (p.role === 'gk') {
    if (p.holdTicks > 34) {
      const mate = findPassTarget(state, teamIdx, p);
      const tx = mate ? mate.x : FIELD.cx + randRange(state, -180, 180);
      const ty = mate ? mate.y : p.y + team.attackDir * FIELD_H * 0.4;
      const d = norm(tx - p.x, ty - p.y);
      return { x: 0, y: 0, kick: { kind: 'pass', target: mate?.idx ?? null, dx: d.x, dy: d.y, power: speedForDistance(mate ? clamp(dist(p.x, p.y, tx, ty) * 2.4, 390, 830) : 804), lift: mate ? 120 : 300 } };
    }
    const away = norm(0, team.attackDir);
    return { x: away.x * 0.4, y: away.y };
  }

  // Settle the ball and dribble first: without this brake the AI knocks the ball
  // straight back out again and the game turns into midfield ping-pong.
  const settled = p.holdTicks >= skill.settleTicks;

  // Shooting (allowed sooner than passing: a first-time shot is fine).
  if (p.holdTicks >= 5 && dGoal < skill.shootRange && Math.abs(p.x - goalX) < 210) {
    let aimX = goalX + randRange(state, -GOAL_W / 2 - 9, GOAL_W / 2 + 9);
    // Add only the difficulty-specific aiming error.
    if (skill.aimError) aimX += randRange(state, -skill.aimError, skill.aimError);
    const d = norm(aimX - p.x, goalY - p.y);
    const lift = dGoal > 170 ? randRange(state, 0, 155) : randRange(state, 0, 65);
    return { x: d.x, y: d.y, kick: { kind: 'shot', dx: d.x, dy: d.y, power: speedForDistance(randRange(state, 740, 896)), lift } };
  }

  // Under pressure: pass.
  if (settled && (pressure < skill.pressure || p.holdTicks > 32)) {
    const mate = findPassTarget(state, teamIdx, p);
    if (mate && (pressure < skill.pressure || advanceOf(team, mate.y) > advanceOf(team, p.y) + 0.04)) {
      let aimX = mate.x + mate.vx * 0.2;
      let aimY = mate.y + mate.vy * 0.2;
      if (skill.passError) {
        aimX += randRange(state, -skill.passError, skill.passError);
        aimY += randRange(state, -skill.passError, skill.passError);
      }
      const d = norm(aimX - p.x, aimY - p.y);
      const dd = dist(p.x, p.y, mate.x, mate.y);
      // Deliberately overhit: a pass played to the exact distance arrives dead.
      const power = speedForDistance(clamp(dd * 1.65 + 100, 290, 720));
      return { x: d.x, y: d.y, kick: { kind: 'pass', target: mate.idx, dx: d.x, dy: d.y, power, lift: dd > 245 ? 135 : 0 } };
    }
  }

  // Otherwise: dribble towards goal, going wide if the middle is crowded.
  let tx = goalX;
  let ty = goalY;
  if (dGoal > 300) {
    tx = goalX + clamp(p.x - goalX, -240, 240) * 0.85;
  }
  const opp = nearestOpponent(state, teamIdx, p.x, p.y);
  if (opp.player && opp.d < 74 && (opp.player.y - p.y) * team.attackDir > -12) {
    // Run around a defender ahead. Choose the open side rather than driving
    // straight into him or reversing when a defender follows from behind.
    const side = Math.abs(p.x - opp.player.x) > 5 ? Math.sign(p.x - opp.player.x)
      : p.x < FIELD.cx ? 1 : -1;
    tx = p.x + side * 105;
    ty = p.y + team.attackDir * 90;
  }
  tx = clamp(tx, FIELD.left + 24, FIELD.right - 24);
  const d = norm(tx - p.x, ty - p.y);
  return { x: d.x, y: d.y };
}

/** Move towards the exposed side of the ball carrier, going around the body. */
function pressCarrier(state, player) {
  const b = state.ball;
  const carrier = state.teams[b.owner.team].players[b.owner.idx];
  const ballSide = norm(b.x - carrier.x, b.y - carrier.y);
  const fromCarrier = norm(player.x - carrier.x, player.y - carrier.y);
  const sideX = ballSide.l ? ballSide.x : carrier.dirX;
  const sideY = ballSide.l ? ballSide.y : carrier.dirY;
  const lead = clamp(fromCarrier.l / 500, 0.035, 0.16);
  let tx = carrier.x + carrier.vx * lead + sideX * (PLAYER_CLEARANCE - 1);
  let ty = carrier.y + carrier.vy * lead + sideY * (PLAYER_CLEARANCE - 1);
  const alignment = fromCarrier.x * sideX + fromCarrier.y * sideY;
  if (fromCarrier.l < 82 && alignment < 0.6) {
    // Follow a tangent around the carrier until a challenge can reach the ball.
    const turn = fromCarrier.x * sideY - fromCarrier.y * sideX >= 0 ? 1 : -1;
    tx = carrier.x + carrier.vx * lead + (fromCarrier.x - fromCarrier.y * turn) * PLAYER_CLEARANCE;
    ty = carrier.y + carrier.vy * lead + (fromCarrier.y + fromCarrier.x * turn) * PLAYER_CLEARANCE;
  }
  const d = norm(tx - player.x, ty - player.y);
  const gain = clamp(d.l / 14, 0, 1);
  return { x: d.x * gain, y: d.y * gain };
}

/** Small lateral correction when a position-seeking teammate is in the way. */
function avoidCrowd(state, player, intent) {
  if (Math.hypot(intent.x, intent.y) < 0.05) return intent;
  let x = intent.x, y = intent.y;
  for (const team of state.teams) {
    for (const other of team.players) {
      if (other === player) continue;
      const to = norm(other.x - player.x, other.y - player.y);
      if (to.l < 0.001 || to.l >= PLAYER_CLEARANCE + 17 || to.x * intent.x + to.y * intent.y <= 0.25) continue;
      const weight = (PLAYER_CLEARANCE + 17 - to.l) / 17;
      const turn = intent.x * to.y - intent.y * to.x > 0 ? 1 : -1;
      x += (to.y * turn - to.x * 0.35) * weight * 0.65;
      y += (-to.x * turn - to.y * 0.35) * weight * 0.65;
    }
  }
  const magnitude = Math.max(1, Math.hypot(x, y));
  return { x: x / magnitude, y: y / magnitude };
}

/**
 * Works out the running direction for one AI player, and may return a kick
 * (when this player has the ball and the team is CPU-controlled).
 */
export function aiMove(state, teamIdx, i) {
  const team = state.teams[teamIdx];
  const p = team.players[i];
  const b = state.ball;

  if (p.down > 0 || p.slide > 0) return { x: 0, y: 0 };

  const owner = b.owner;
  const weHaveBall = owner && owner.team === teamIdx;
  const iHaveBall = weHaveBall && owner.idx === i;

  if (iHaveBall) return ownerAction(state, teamIdx, i);

  if (p.role === 'gk') return keeperMove(state, teamIdx);

  // Hands off a restart or a keeper holding the ball: drop back into shape
  // rather than stand around pressing something you are not allowed to take.
  const barred = b.protectedFor !== null && b.protectedFor !== teamIdx;

  // Without the ball: the nearest player chases, the rest hold their shape.
  if (!weHaveBall && !barred && i === chaserIndex(state, teamIdx)) {
    if (owner) return pressCarrier(state, p);
    const lead = clamp(dist(p.x, p.y, b.x, b.y) / 400, 0.05, 0.35);
    const spot = predictBall(state, lead - skillOf(state, teamIdx).reactTicks * DT);
    const d = norm(spot.x - p.x, spot.y - p.y);
    return { x: d.x, y: d.y };
  }

  const home = homeSpot(state, teamIdx, i);
  let tx = home.x;
  let ty = home.y;

  if (weHaveBall) {
    // Get available: push up a little towards the opponent's goal.
    ty += team.attackDir * (p.role === 'fw' ? 65 : 46);
    ty = posFor(team, 0, holdTheLine(state, teamIdx, advanceOf(team, ty))).y;
    tx += (home.x - FIELD.cx) * 0.15;
  } else {
    // Defend: get between the ball and our own goal. Dropping off further than
    // this while barred looks tidy but tips the whole side behind the ball, and
    // the shape never comes back up: 0.15 scores 2.4 goals a match, 0.20 scores
    // 0.5. Do not raise it without measuring.
    const gy = ownGoalY(team);
    tx += (b.x - tx) * 0.18;
    ty += (gy - ty) * (barred ? 0.12 : 0.06);

  }

  const d = norm(tx - p.x, ty - p.y);
  if (d.l < 6) return { x: 0, y: 0 };
  const gain = clamp(d.l / 40, 0.35, 1);
  return avoidCrowd(state, p, { x: d.x * gain, y: d.y * gain });
}

/** May this AI player go in for a slide tackle? Only near the ball carrier. */
export function aiWantsSlide(state, teamIdx, i) {
  const b = state.ball;
  if (!b.owner || b.owner.team === teamIdx) return false;
  const team = state.teams[teamIdx];
  const p = team.players[i];
  if (p.cooldown > 0 || p.slide > 0 || p.down > 0 || p.role === 'gk') return false;
  const carrier = state.teams[b.owner.team].players[b.owner.idx];
  const d = dist(p.x, p.y, carrier.x, carrier.y);
  // A slide has to be timed rather than thrown out hopefully from range. At 34
  // a defender could commit from so far back that running at him was pointless:
  // he had a free swing at your ankles before you were ever past him.
  if (d > 48 || d < PLAYER_CLEARANCE - 2 || b.protectedFor !== null) return false;
  const towardBall = norm(b.x - p.x, b.y - p.y);
  if (towardBall.l > 30 || p.dirX * towardBall.x + p.dirY * towardBall.y < 0.35) return false;
  // More aggressive in our own half.
  const own = advanceOf(team, p.y) < 0.4;
  const chance = skillOf(state, teamIdx).slideChance;
  return randRange(state, 0, 1) < (own ? 0.05 : 0.02) * chance;
}
