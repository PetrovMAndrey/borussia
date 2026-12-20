import { DT, FIELD, GOAL_W, KEEPER_SPEED, CROSSBAR_H } from '../constants.js';
import { clamp } from '../util.js';
import { ownGoalY } from './state.js';

const LIMIT = GOAL_W / 2 + 10;
const DEPTH = 18;

/** A desired cross-goal position, limited by the same movement physics as AI. */
export function keeperIntent(state, teamIdx, input) {
  const team = state.teams[teamIdx];
  const keeper = team.players[0];
  const axis = Number.isFinite(input.keeperAxis) ? clamp(input.keeperAxis, -1, 1) : 0;
  const target = Number.isFinite(input.keeperTarget)
    ? clamp(input.keeperTarget, FIELD.cx - LIMIT, FIELD.cx + LIMIT)
    : clamp(keeper.x + axis * KEEPER_SPEED * DT * 4, FIELD.cx - LIMIT, FIELD.cx + LIMIT);
  const dx = target - keeper.x;
  const dy = ownGoalY(team) + team.attackDir * DEPTH - keeper.y;
  const x = clamp(dx / 12, -1, 1);
  const y = clamp(dy / 16, -1, 1);
  const magnitude = Math.max(1, Math.hypot(x, y));
  return { x: x / magnitude, y: y / magnitude, goalLine: true };
}

/** Is the incoming ball travelling towards the goal mouth? */
export function isGoalBound(state, teamIdx) {
  const ball = state.ball;
  const gy = ownGoalY(state.teams[teamIdx]);
  if (Math.abs(ball.vy) < 1) return false;
  const time = (gy - ball.y) / ball.vy;
  if (time < 0 || time > 0.7) return false;
  const x = ball.x + ball.vx * time;
  const z = Math.max(0, ball.z + ball.vz * time - 490 * time * time);
  return Math.abs(x - FIELD.cx) <= GOAL_W / 2 && z <= CROSSBAR_H;
}
