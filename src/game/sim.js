import {
  AIR_DRAG, BALL_R, BOUNCE_XY, BOUNCE_Z, CONTROL_R, CONTROL_Z, CROSSBAR_H,
  DRIBBLE_DIST, DRIBBLE_LERP, DT, FIELD, GOAL_CELEBRATION_TICKS,
  GOAL_DEPTH, GOAL_W, GRAVITY, GROUND_FRICTION, KEEPER_CONTROL_R,
  KEEPER_CONTROL_Z, KEEPER_SPEED, KEEPER_HOLD_MAX, KEEPER_HOLD_TICKS,
  PEN_D, PEN_W, PLAYER_ACC, PLAYER_DAMP, PLAYER_R, PLAYER_SPEED,
  PLAYER_SPEED_BALL, PROTECT_TICKS, ROLL_DRAG, RESTART_TICKS, RUN_ADVANCE,
  SAVE_SPEED, SIX_D, SLIDE_COOLDOWN, SLIDE_DECAY, SLIDE_REACH, SLIDE_SPEED,
  SLIDE_TICKS, SPIN_DECAY, WORLD_H, WORLD_W,
} from '../constants.js';
import { clamp, dist, dist2, len, norm } from '../util.js';
import { aiMove, aiWantsSlide } from './ai.js';
import { kickBall } from './kick.js';
import { advanceOf, ownGoalY, setupKickoff } from './state.js';
import { clearOffside } from './offside.js';
import { keeperIntent, isGoalBound } from './keeper.js';
import { separatePlayers } from './contact.js';

/** Advance one fixed tick. Input is independent of browser APIs and serializable. */
export function step(state, input = {}) {
  state.events.length = 0;
  if (state.phase === 'fulltime') return state;

  state.tick++;
  advancePhase(state);

  if (state.phase === 'play') {
    updateProtection(state);
    updateOwnership(state);
    // Offside may have stopped play during ownership resolution.
    if (state.phase === 'play') {
      const owner = state.ball.owner;
      const carrier = owner && state.teams[owner.team].players[owner.idx];
      const previousCarrier = carrier && { x: carrier.x, y: carrier.y };
      updatePlayers(state, input);
      separatePlayers(state);
      if (state.ball.owner === owner && carrier) moveControlledBall(state, carrier, previousCarrier);
      resolveTackles(state);
      updateBall(state);
      if (!checkGoal(state)) checkOutOfPlay(state);
      if (state.ball.owner) state.stats[state.ball.owner.team].possessionTicks++;
    }
  } else if (state.phase === 'goal') {
    updateBall(state);
  }
  if (state.phase === 'restart' || state.phase === 'kickoff') separatePlayers(state);

  for (const event of state.events) {
    const stat = state.stats[event.team];
    if (!stat) continue;
    if (event.type === 'shot') stat.shots++;
    if (event.type === 'save') stat.saves++;
    if (event.type === 'pass') stat.passes++;
    if (event.type === 'passComplete') stat.completedPasses++;
    if (event.type === 'tackle' || event.type === 'intercept') stat.tackles++;
  }

  // One continuous timed match. Brief stoppages count towards its duration.
  if (state.tick >= state.config.durationTicks) {
    state.phase = 'fulltime';
    state.phaseTimer = 0;
    state.message = 'FULL TIME';
    state.events.push({ type: 'fulltime', score: [...state.score] });
  }
  return state;
}

function advancePhase(state) {
  if (state.phaseTimer <= 0 || --state.phaseTimer > 0) return;
  if (state.phase === 'goal') {
    setupKickoff(state, 1 - state.lastGoalTeam, 'goal');
  } else if (state.phase === 'kickoff' || state.phase === 'restart') {
    const kickoff = state.phase === 'kickoff';
    state.phase = 'play';
    state.message = '';
    if (kickoff) state.events.push({ type: 'kickoff', team: state.kickoffTeam, reason: state.kickoffReason });
  }
}

// --------------------------------------------------------------------------
// Ball possession
// --------------------------------------------------------------------------

/** Is this player inside his own penalty area? */
function inOwnBox(state, teamIdx, p) {
  const team = state.teams[teamIdx];
  const gy = team.attackDir < 0 ? FIELD.bottom : FIELD.top;
  return Math.abs(p.y - gy) < PEN_D && Math.abs(p.x - FIELD.cx) < PEN_W / 2;
}

function canControl(state, team, p) {
  const b = state.ball;
  if (p.down > 0 || p.slide > 0 || p.cooldown > 0) return false;
  // A restart that has not been taken, or a keeper with the ball: hands off.
  if (b.protectedFor !== null && b.protectedFor !== team.index) return false;
  const isKeeper = p.role === 'gk';
  const r = isKeeper ? KEEPER_CONTROL_R : CONTROL_R;
  const zMax = isKeeper ? KEEPER_CONTROL_Z : CONTROL_Z;
  if (b.z > zMax) return false;
  return dist2(b.x, b.y, p.x, p.y) < r * r;
}

function updateOwnership(state) {
  const b = state.ball;

  if (b.owner) {
    const p = state.teams[b.owner.team].players[b.owner.idx];
    const r = p.role === 'gk' ? KEEPER_CONTROL_R : CONTROL_R;
    if (p.down > 0 || p.slide > 0 || p.cooldown > 0 || dist2(b.x, b.y, p.x, p.y) > (r * 2) ** 2) {
      b.owner = null;
      p.holdTicks = 0;
    } else {
      p.holdTicks++;
      // Topped up for as long as he really has it, but not past the six second
      // rule, and only inside his own box. Carry the ball out of the area and
      // you are just another player with the ball - otherwise a keeper could
      // stroll the length of the pitch untouchable.
      if (p.role === 'gk') {
        if (p.holdTicks < KEEPER_HOLD_MAX && inOwnBox(state, b.owner.team, p)) {
          protectFor(state, b.owner.team, 'untilPlayed', KEEPER_HOLD_TICKS);
        } else if (b.protectMode === 'untilPlayed') {
          clearProtection(state);
        }
      }
      return;
    }
  }

  let best = null;
  let bestD = Infinity;
  for (let t = 0; t < 2; t++) {
    const team = state.teams[t];
    for (let i = 0; i < team.players.length; i++) {
      const p = team.players[i];
      if (!canControl(state, team, p)) continue;
      const d = dist2(b.x, b.y, p.x, p.y);
      if (d < bestD) {
        bestD = d;
        best = { team: t, idx: i };
      }
    }
  }
  if (best) {
    const struck = len(b.vx, b.vy);
    const stopped = state.teams[best.team].players[best.idx];
    const incoming = b.lastTouch && b.lastTouch.team !== best.team;
    const keeperSave = stopped.role === 'gk' && incoming && struck > SAVE_SPEED
      && inOwnBox(state, best.team, stopped) && isGoalBound(state, best.team);
    if (keeperSave) {
      // A fast, off-centre contact is a deflection. A well-positioned keeper catches.
      const relativeSpeed = len(b.vx - stopped.vx, b.vy - stopped.vy);
      const offset = Math.abs(b.x - stopped.x);
      const parry = relativeSpeed > 650 && (offset > 10 || Math.abs(stopped.vx) > 105);
      state.events.push({ type: 'save', team: best.team, idx: 0, parry });
      if (parry) {
        const side = offset > 1 ? Math.sign(b.x - stopped.x) : (b.vx < 0 ? -1 : 1);
        b.vx = side * struck * 0.39 + stopped.vx * 0.25;
        b.vy = state.teams[best.team].attackDir * struck * 0.44;
        b.vz = 90;
        b.lastTouch = best;
        b.lastKick = null;
        stopped.cooldown = 12;
        clearProtection(state);
        clearOffside(state);
        return;
      }
    }

    if (!stopped.offside && b.lastKick?.kind === 'pass') {
      if (b.lastKick.team === best.team && b.lastKick.idx !== best.idx) {
        state.events.push({ type: 'passComplete', team: best.team, idx: best.idx });
      } else if (b.lastKick.team !== best.team) {
        state.events.push({ type: 'intercept', team: best.team, idx: best.idx });
      }
    }

    b.owner = best;
    b.lastTouch = { team: best.team, idx: best.idx };
    b.lastKick = null;
    const p = state.teams[best.team].players[best.idx];
    p.holdTicks = 0;
    // Where this run started, and whether it has already been remarked upon.
    p.runFrom = advanceOf(state.teams[best.team], p.y);
    p.ran = false;

    if (p.offside) {
      whistleOffside(state, best.team, p);
      return;
    }
    // Anyone touching the ball ends the previous pass, flags and all.
    clearOffside(state);

    // A restart is over the moment the taker has the ball: that is the touch
    // that puts it back in play.
    if (b.protectedFor === best.team && b.protectMode === 'untilTouch') {
      clearProtection(state);
      state.restartTaker = null;
    }

    // A keeper who has gathered the ball in his own box gets to clear it in peace.
    if (p.role === 'gk' && inOwnBox(state, best.team, p)) {
      protectFor(state, best.team, 'untilPlayed', KEEPER_HOLD_TICKS);
    }
  }
}

function protectFor(state, teamIdx, mode, ticks) {
  const b = state.ball;
  b.protectedFor = teamIdx;
  b.protectMode = mode;
  b.protectTicks = ticks;
}

function updateProtection(state) {
  const b = state.ball;
  if (b.protectedFor === null) return;
  b.protectTicks--;
  if (b.protectTicks <= 0) clearProtection(state);
}

export function clearProtection(state) {
  state.ball.protectedFor = null;
  state.ball.protectTicks = 0;
}

// --------------------------------------------------------------------------
// Players
// --------------------------------------------------------------------------

/** All 22 intents are decided from the same state before any movement. */
function updatePlayers(state, input) {
  for (const team of state.teams) {
    for (const p of team.players) if (p.cooldown > 0) p.cooldown--;
  }
  const intents = state.teams.map((team, t) => team.players.map((p, i) => {
    if (p.down > 0) return { x: 0, y: 0 };
    const manual = i === 0 && state.config.keeperModes[t] === 'manual';
    const ownsBall = state.ball.owner?.team === t && state.ball.owner.idx === i;
    const takingRestart = state.restartTaker === 0 && state.ball.protectedFor === t
      && state.ball.protectMode === 'untilTouch';
    if (manual && !ownsBall && !takingRestart) return keeperIntent(state, t, Array.isArray(input) ? input[t] ?? {} : t === 0 ? input : {});
    const mv = aiMove(state, t, i);
    return { ...mv, slide: aiWantsSlide(state, t, i) };
  }));

  for (const team of state.teams) {
    for (const p of team.players) {
      const it = intents[team.index][p.idx];
      if (it.kick) kickBall(state, team.index, p.idx, it.kick.dx, it.kick.dy, it.kick.power, it.kick.lift, it.kick.kind, it.kick.target);
      if (it.slide) startSlide(state, p, it);
    }
  }
  for (const team of state.teams) {
    for (const p of team.players) {
      if (p.down > 0) {
        p.down--;
        p.vx *= 0.86;
        p.vy *= 0.86;
        integratePlayer(p);
      } else {
        movePlayer(state, team.index, p, intents[team.index][p.idx]);
      }
    }
  }
}

function startSlide(state, p, intent) {
  const b = state.ball;
  p.slide = SLIDE_TICKS;
  const intended = norm(intent.x, intent.y);
  const d = intended.l ? intended : norm(p.dirX, p.dirY);
  p.vx = (d.l ? d.x : 0) * SLIDE_SPEED;
  p.vy = (d.l ? d.y : 1) * SLIDE_SPEED;
  if (b.owner) {
    const op = state.teams[b.owner.team].players[b.owner.idx];
    if (op === p) b.owner = null;
  }
}

function movePlayer(state, t, p, mv) {
  const b = state.ball;
  const owns = b.owner && b.owner.team === t && b.owner.idx === p.idx;

  if (p.slide > 0) {
    p.slide--;
    p.vx *= SLIDE_DECAY;
    p.vy *= SLIDE_DECAY;
    if (p.slide === 0) p.cooldown = SLIDE_COOLDOWN;
  } else {
    // A CPU team runs at a fraction of full speed on the easier settings. Human
    // teams (including your AI team-mates) always run at full speed.
    const handicap = state.teams[t].ai.speed;
    const speed = (p.role === 'gk'
      ? KEEPER_SPEED
      : owns ? PLAYER_SPEED_BALL : PLAYER_SPEED) * handicap;
    const l = len(mv.x, mv.y);
    if (l > 0.02) {
      p.dirX = mv.x / l;
      p.dirY = mv.y / l;
      const tvx = mv.x * speed;
      const tvy = mv.y * speed;
      p.vx += clamp(tvx - p.vx, -PLAYER_ACC * DT, PLAYER_ACC * DT);
      p.vy += clamp(tvy - p.vy, -PLAYER_ACC * DT, PLAYER_ACC * DT);
    } else {
      p.vx *= PLAYER_DAMP;
      p.vy *= PLAYER_DAMP;
    }
  }
  integratePlayer(p);
  if (mv.goalLine) {
    const edge = GOAL_W / 2 + 10;
    const limited = clamp(p.x, FIELD.cx - edge, FIELD.cx + edge);
    if (p.x !== limited) { p.x = limited; p.vx = 0; }
  }

  // Carrying it a good way up the pitch is worth a word - once per run, and only
  // for ground actually gained towards their goal, or dribbling in circles would
  // earn you a commentary line.
  if (owns && !p.ran && p.role !== 'gk') {
    const here = advanceOf(state.teams[t], p.y);
    // A run has to start somewhere. Normally that is the moment he takes the
    // ball; if he has it without that ever happening - a restart, a scenario in
    // a test - it starts here rather than silently never counting.
    if (p.runFrom === null || p.runFrom === undefined) p.runFrom = here;
    const gained = here - p.runFrom;
    if (gained > RUN_ADVANCE) {
      p.ran = true;
      state.events.push({ type: 'run', team: t, idx: p.idx });
    }
  }
}

function integratePlayer(p) {
  p.x = clamp(p.x + p.vx * DT, 8, WORLD_W - 8);
  p.y = clamp(p.y + p.vy * DT, 8, WORLD_H - 8);
}

/** A defender reaching the exposed ball may poke it free while standing or sliding. */
function resolveTackles(state) {
  const b = state.ball;
  const owner = b.owner;
  const carrier = owner && state.teams[owner.team].players[owner.idx];
  if (!carrier) {
    // A slide may also deflect a free pass. Stop after one contact per tick.
    if (b.z >= 20) return;
    for (const team of state.teams) {
      if (b.protectedFor !== null && b.protectedFor !== team.index) continue;
      for (const p of team.players) {
        if (p.slide <= 0 || p.down > 0 || p.cooldown > 0) continue;
        if (dist(p.x, p.y, b.x, b.y) > PLAYER_R + BALL_R + SLIDE_REACH) continue;
        const direction = norm(p.vx, p.vy);
        b.vx = direction.x * 230; b.vy = direction.y * 230; b.vz = 30;
        b.lastTouch = { team: team.index, idx: p.idx };
        b.lastKick = null;
        p.slide = 0; p.cooldown = 5;
        clearOffside(state);
        return;
      }
    }
    return;
  }
  if (b.protectedFor === owner.team || carrier.role === 'gk') return;

  const defenders = state.teams[1 - owner.team];
  let tackler = null;
  let bestDistance = Infinity;
  for (const p of defenders.players) {
    if (p.role === 'gk' || p.down > 0 || p.cooldown > 0) continue;
    const reach = p.slide > 0 ? PLAYER_R + BALL_R + SLIDE_REACH + 3 : CONTROL_R + 3;
    const distance = dist(p.x, p.y, b.x, b.y);
    if (distance > reach || distance >= bestDistance) continue;
    // A standing challenge needs the ball in front of, or alongside, the defender.
    const direction = norm(b.x - p.x, b.y - p.y);
    if (!p.slide && direction.l > 12 && p.dirX * direction.x + p.dirY * direction.y < 0.05) continue;
    bestDistance = distance;
    tackler = p;
  }
  if (!tackler) return;

  // One challenge, one loss of possession. Let the freed ball be collected by
  // either side, with a brief recovery delay for the player who lost it.
  const direction = norm(b.x - carrier.x, b.y - carrier.y);
  b.vx = tackler.vx * 0.55 + direction.x * 115;
  b.vy = tackler.vy * 0.55 + direction.y * 115;
  b.vz = tackler.slide > 0 ? 30 : 0;
  b.owner = null;
  b.lastTouch = { team: defenders.index, idx: tackler.idx };
  b.lastKick = null;
  carrier.holdTicks = 0;
  carrier.cooldown = Math.max(carrier.cooldown, 18);
  if (tackler.slide > 0) {
    tackler.slide = 0;
    tackler.vx *= 0.5; tackler.vy *= 0.5;
    tackler.cooldown = 5;
    carrier.down = 12;
  }
  clearOffside(state);
  state.events.push({ type: 'tackle', team: defenders.index, idx: tackler.idx });
}

function moveControlledBall(state, carrier, previous) {
  const ball = state.ball;
  const keeper = carrier.role === 'gk';
  const distance = keeper ? DRIBBLE_DIST : 23;
  const tx = carrier.x + carrier.dirX * distance;
  const ty = carrier.y + carrier.dirY * distance;
  if (!keeper) {
    // Move with the carrier before smoothing changes in foot direction. The
    // old absolute lerp dragged the ball through the player's centre at speed.
    ball.x += carrier.x - previous.x;
    ball.y += carrier.y - previous.y;
  }
  ball.x += (tx - ball.x) * DRIBBLE_LERP;
  ball.y += (ty - ball.y) * DRIBBLE_LERP;
  if (!keeper) {
    const offset = norm(ball.x - carrier.x, ball.y - carrier.y);
    const length = clamp(offset.l, 20, distance);
    const dx = offset.l ? offset.x : carrier.dirX;
    const dy = offset.l ? offset.y : carrier.dirY;
    ball.x = carrier.x + dx * length;
    ball.y = carrier.y + dy * length;
  }
  ball.vx = carrier.vx;
  ball.vy = carrier.vy;
  ball.z = 0;
  ball.vz = 0;
  ball.spin = 0;
}

// --------------------------------------------------------------------------
// Ball
// --------------------------------------------------------------------------

function updateBall(state) {
  const b = state.ball;

  if (state.phase === 'goal') {
    b.vx *= 0.88;
    b.vy *= 0.88;
    b.x += b.vx * DT;
    b.y += b.vy * DT;
    b.z = Math.max(0, b.z + b.vz * DT);
    b.vz -= GRAVITY * DT;
    if (b.z <= 0) {
      b.z = 0;
      b.vz = 0;
    }
    return;
  }

  if (b.owner) return;

  const airborne = b.z > 0.5;
  const damp = airborne ? AIR_DRAG : GROUND_FRICTION;
  b.vx *= damp;
  b.vy *= damp;

  // Rolling resistance on the ground: a flat amount off the speed, which is
  // what stops a slow ball rather than letting it trickle across the pitch.
  if (!airborne) {
    const speed = len(b.vx, b.vy);
    if (speed > 0) {
      const slowed = Math.max(0, speed - ROLL_DRAG * DT);
      b.vx *= slowed / speed;
      b.vy *= slowed / speed;
    }
  }

  // Spin: slowly rotates the velocity vector, which is what bends the ball.
  if (Math.abs(b.spin) > 1e-4) {
    const c = Math.cos(b.spin * DT);
    const s = Math.sin(b.spin * DT);
    const vx = b.vx * c - b.vy * s;
    const vy = b.vx * s + b.vy * c;
    b.vx = vx;
    b.vy = vy;
    b.spin *= SPIN_DECAY;
  }

  b.x += b.vx * DT;
  b.y += b.vy * DT;
  b.z += b.vz * DT;
  b.vz -= GRAVITY * DT;

  if (b.z <= 0) {
    b.z = 0;
    if (b.vz < -40) {
      b.vz = -b.vz * BOUNCE_Z;
      b.vx *= BOUNCE_XY;
      b.vy *= BOUNCE_XY;
    } else {
      b.vz = 0;
    }
  }

  if (Math.abs(b.vx) < 2) b.vx = 0;
  if (Math.abs(b.vy) < 2) b.vy = 0;
}

// --------------------------------------------------------------------------
// Rules of the game
// --------------------------------------------------------------------------

function checkGoal(state) {
  const b = state.ball;
  if (Math.abs(b.x - FIELD.cx) > GOAL_W / 2 || b.z > CROSSBAR_H) return false;

  let scoringTeam = -1;
  if (b.y < FIELD.top - 2) {
    scoringTeam = state.teams[0].attackDir < 0 ? 0 : 1;
    b.y = Math.max(b.y, FIELD.top - GOAL_DEPTH + 8);
  } else if (b.y > FIELD.bottom + 2) {
    scoringTeam = state.teams[0].attackDir > 0 ? 0 : 1;
    b.y = Math.min(b.y, FIELD.bottom + GOAL_DEPTH - 8);
  }
  if (scoringTeam < 0) return false;

  state.score[scoringTeam]++;
  state.lastGoalTeam = scoringTeam;
  state.phase = 'goal';
  state.phaseTimer = GOAL_CELEBRATION_TICKS;
  state.message = 'GOAL!';
  state.events.push({ type: 'goal', team: scoringTeam, idx: b.lastTouch?.team === scoringTeam ? b.lastTouch.idx : null });
  b.owner = null;
  b.lastKick = null;
  b.vx *= 0.3;
  b.vy *= 0.3;
  return true;
}

/** Free kick to the other side, taken where the offside player got involved. */
function whistleOffside(state, teamIdx, player) {
  const x = clamp(player.x, FIELD.left + 20, FIELD.right - 20);
  const y = clamp(player.y, FIELD.top + 20, FIELD.bottom - 20);
  clearOffside(state);
  setRestart(state, x, y, 1 - teamIdx, 'OFFSIDE');
}

function checkOutOfPlay(state) {
  const b = state.ball;
  const lastTeam = b.lastTouch ? b.lastTouch.team : state.kickoffTeam;

  // Touchline -> throw-in
  if (b.x < FIELD.left - BALL_R || b.x > FIELD.right + BALL_R) {
    const x = b.x < FIELD.cx ? FIELD.left + 4 : FIELD.right - 4;
    const y = clamp(b.y, FIELD.top + 24, FIELD.bottom - 24);
    setRestart(state, x, y, 1 - lastTeam, 'THROW-IN');
    return;
  }

  if (b.y >= FIELD.top - BALL_R && b.y <= FIELD.bottom + BALL_R) return;

  // Goal line -> corner or goal kick
  const topEnd = b.y < FIELD.cy;
  const goalY = topEnd ? FIELD.top : FIELD.bottom;
  const defender = state.teams[0].attackDir < 0
    ? (topEnd ? 1 : 0) // team 0 attacks the top, so team 1 defends the top
    : (topEnd ? 0 : 1);

  if (lastTeam === defender) {
    // Corner for the attacking side
    const x = b.x < FIELD.cx ? FIELD.left + 8 : FIELD.right - 8;
    const y = topEnd ? FIELD.top + 8 : FIELD.bottom - 8;
    setRestart(state, x, y, 1 - defender, 'CORNER');
  } else {
    // Goal kick for the defending side
    const x = FIELD.cx + (b.x < FIELD.cx ? -58 : 58);
    const y = topEnd ? FIELD.top + SIX_D : FIELD.bottom - SIX_D;
    setRestart(state, x, y, defender, 'GOAL KICK', 0); // the keeper takes it
  }
}

function setRestart(state, x, y, teamIdx, message, forcedTaker = null) {
  const b = state.ball;
  b.x = x;
  b.y = y;
  b.z = 0;
  b.vx = 0;
  b.vy = 0;
  b.vz = 0;
  b.spin = 0;
  b.owner = null;
  b.lastKick = null;

  clearOffside(state);
  protectFor(state, teamIdx, 'untilTouch', PROTECT_TICKS);

  state.phase = 'restart';
  state.phaseTimer = RESTART_TICKS;
  state.restartTeam = teamIdx;
  state.message = message;
  state.events.push({ type: 'whistle', kind: 'restart' });
  // Which restart, and whose. The message on screen carries the same
  // information, but reading text back is no way to build an interface.
  state.events.push({ type: 'restart', kind: message, team: teamIdx });

  // Nearest outfield player takes it - unless the restart names someone, which
  // a goal kick does: that is the keeper's to take.
  const team = state.teams[teamIdx];
  let takerIdx = forcedTaker === null ? 1 : forcedTaker;
  let bestD = Infinity;
  for (let i = 1; forcedTaker === null && i < team.players.length; i++) {
    const p = team.players[i];
    if (p.down > 0) continue;
    const d = dist2(x, y, p.x, p.y);
    if (d < bestD) {
      bestD = d;
      takerIdx = i;
    }
  }
  const taker = team.players[takerIdx];
  const gy = team.attackDir < 0 ? FIELD.bottom : FIELD.top;
  const back = norm(FIELD.cx - x, gy - y);
  taker.x = x + back.x * 12;
  taker.y = y + back.y * 12;
  taker.vx = 0;
  taker.vy = 0;
  taker.dirX = -back.x;
  taker.dirY = -back.y;
  taker.cooldown = 0;
  taker.slide = 0;
  taker.down = 0;
  state.restartTaker = takerIdx;

  // Push opponents back to a fair distance.
  const opp = state.teams[1 - teamIdx];
  for (const o of opp.players) {
    const d = dist(o.x, o.y, x, y);
    if (d < 46 && d > 0.01) {
      const n = norm(o.x - x, o.y - y);
      o.x = x + n.x * 46;
      o.y = y + n.y * 46;
      o.vx = 0;
      o.vy = 0;
    }
  }
}
