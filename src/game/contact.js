import { PLAYER_CLEARANCE, WORLD_W, WORLD_H } from '../constants.js';
import { clamp } from '../util.js';

/** Resolve player contacts, including coincident centres and multi-player crowds. */
export function separatePlayers(state) {
  const players = state.teams.flatMap(team => team.players);
  const manualKeeperOwns = state.ball.owner?.team === 0 && state.ball.owner.idx === 0;
  const manualKeeperRestart = state.restartTaker === 0 && state.ball.protectedFor === 0;
  const manualKeeper = state.config.keeperMode === 'manual' && !manualKeeperOwns && !manualKeeperRestart
    ? state.teams[0].players[0] : null;
  const restartTaker = state.phase === 'restart' ? state.teams[state.restartTeam].players[state.restartTaker] : null;
  const anchored = player => player === manualKeeper || player === restartTaker;

  // Revisit contacts: separating A and B may push B into C. Small tolerances
  // avoid repeated corrections to already separated bodies.
  const minDistance = PLAYER_CLEARANCE;
  const minDistance2 = minDistance * minDistance;
  for (let iteration = 0; iteration < 10; iteration++) {
    let corrected = false;
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      for (let j = i + 1; j < players.length; j++) {
        const q = players[j];
        const dx = q.x - p.x, dy = q.y - p.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= minDistance2) continue;
        const distance = Math.sqrt(d2);
        // Coincident centres have no geometric normal. Use relative movement
        // if available, otherwise a stable direction based on the pair.
        const dvx = p.vx - q.vx, dvy = p.vy - q.vy;
        const relative = Math.hypot(dvx, dvy);
        const angle = ((i * 7 + j * 13) % 16) * Math.PI / 8;
        const nx = distance > 1e-5 ? dx / distance : relative > 1e-5 ? dvx / relative : Math.cos(angle);
        const ny = distance > 1e-5 ? dy / distance : relative > 1e-5 ? dvy / relative : Math.sin(angle);
        const pFixed = anchored(p), qFixed = anchored(q);
        const pWeight = pFixed === qFixed ? 0.5 : pFixed ? 0 : 1;
        const qWeight = 1 - pWeight;
        const overlap = minDistance - distance;
        if (overlap > 0.03) {
          corrected = true;
          p.x = clamp(p.x - nx * overlap * pWeight, 8, WORLD_W - 8);
          p.y = clamp(p.y - ny * overlap * pWeight, 8, WORLD_H - 8);
          q.x = clamp(q.x + nx * overlap * qWeight, 8, WORLD_W - 8);
          q.y = clamp(q.y + ny * overlap * qWeight, 8, WORLD_H - 8);
        }
        // Remove only the velocity that drives the pair into one another.
        // Tangential movement remains available for turning and running past.
        const closing = dvx * nx + dvy * ny;
        if (closing > 0) {
          p.vx -= nx * closing * pWeight; p.vy -= ny * closing * pWeight;
          q.vx += nx * closing * qWeight; q.vy += ny * closing * qWeight;
        }
      }
    }
    if (!corrected) break;
  }
}
