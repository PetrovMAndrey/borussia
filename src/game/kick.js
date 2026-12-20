import {
  BALL_R, KICK_COOLDOWN, PLAYER_R,
} from '../constants.js';
import { norm } from '../util.js';
import { flagOffside } from './offside.js';

/**
 * One central kick function for AI actions and future control modes. power in px/s, lift in px/s (vertical).
 */
export function kickBall(state, teamIdx, playerIdx, dx, dy, power, lift, kind = 'pass', target = null) {
  const p = state.teams[teamIdx].players[playerIdx];
  const b = state.ball;
  const d = norm(dx, dy);
  if (d.l === 0) {
    d.x = p.dirX;
    d.y = p.dirY;
  }

  b.x = p.x + d.x * (PLAYER_R + BALL_R + 1);
  b.y = p.y + d.y * (PLAYER_R + BALL_R + 1);
  b.vx = d.x * power + p.vx * 0.28;
  b.vy = d.y * power + p.vy * 0.28;
  b.vz = lift;
  b.spin = 0;
  b.owner = null;
  b.lastTouch = { team: teamIdx, idx: playerIdx };
  // The ball has been played, so it is everybody's again.
  if (b.protectedFor === teamIdx) {
    b.protectedFor = null;
    b.protectTicks = 0;
  }
  b.lastKick = { team: teamIdx, idx: playerIdx, kind, target };

  state.events.push({ type: kind, team: teamIdx, idx: playerIdx, power, lift });

  // Who was beyond the line at the moment it was played?
  flagOffside(state, teamIdx, playerIdx);

  p.cooldown = KICK_COOLDOWN;
  p.holdTicks = 0;
  p.dirX = d.x;
  p.dirY = d.y;
}
