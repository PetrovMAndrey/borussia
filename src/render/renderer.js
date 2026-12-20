import { FIELD, GOAL_W, TEAM_PRESETS } from '../constants.js';
import { clamp, lerp } from '../util.js';
import { applyWorldTransform, drawPitch, screenToCrossGoal, VIEW_W, VIEW_H, worldToScreen } from './pitch.js';

export function capturePositions(state) {
  return { ball: { x: state.ball.x, y: state.ball.y, z: state.ball.z }, players: state.teams.map(team => team.players.map(p => ({ x: p.x, y: p.y }))) };
}

function position(a, b, alpha, limit = 32) {
  // Kickoff and restart repositioning should appear immediately.
  return Math.hypot(a.x - b.x, a.y - b.y) > limit ? b : { x: lerp(a.x,b.x,alpha), y: lerp(a.y,b.y,alpha) };
}

function disc(ctx, x, y, radius, fill, stroke, width = 1) {
  ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.pitch = document.createElement('canvas');
    this.portraitQuery = matchMedia('(orientation: portrait)');
    this.view = null;
    this.localTeam = 0;
  }

  resize(active) {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, rect.width), height = Math.max(1, rect.height);
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const portrait = active && this.portraitQuery.matches;
    if (this.view && this.view.width === width && this.view.height === height && this.view.portrait === portrait && this.view.ratio === ratio) return;
    const viewWidth = portrait ? VIEW_W : VIEW_H, viewHeight = portrait ? VIEW_H : VIEW_W;
    const scale = Math.min(width / viewWidth, height / viewHeight);
    this.view = { width, height, ratio, portrait, scale, offsetX: (width - viewWidth * scale) / 2, offsetY: (height - viewHeight * scale) / 2 };
    this.canvas.width = this.pitch.width = Math.round(width * ratio);
    this.canvas.height = this.pitch.height = Math.round(height * ratio);
    const ctx = this.pitch.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#174c34'; ctx.fillRect(0, 0, width, height);
    ctx.save(); applyWorldTransform(ctx, this.view); drawPitch(ctx); ctx.restore();
  }

  crossGoalAt(clientX, clientY) {
    this.resize(true);
    if (!this.view) return FIELD.cx;
    const rect = this.canvas.getBoundingClientRect();
    return clamp(screenToCrossGoal(this.view, clientX - rect.left, clientY - rect.top), FIELD.cx - GOAL_W / 2 - 10, FIELD.cx + GOAL_W / 2 + 10);
  }

  draw(state, previous, alpha = 1, active = false) {
    this.resize(active);
    const { ctx, view } = this;
    const { ratio, scale } = view;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.drawImage(this.pitch, 0, 0, view.width, view.height);
    const radius = Math.max(4.6, 14 * scale);
    for (const team of state.teams) {
      for (const player of team.players) {
        const p = position(previous.players[team.index][player.idx], player, alpha);
        const { x, y } = worldToScreen(view, p.x, p.y);
        const controlled = active && state.config.keeperModes[team.index] === 'manual' && team.index === this.localTeam && player.idx === 0;
        const owns = state.ball.owner?.team === team.index && state.ball.owner.idx === player.idx;
        const keeper = player.role === 'gk';
        const outline = team.index === 0 ? '#1b683d' : '#8a302d';
        const fill = keeper ? (team.index === 0 ? '#14673e' : '#e7b759') : TEAM_PRESETS[team.index].shirt;
        disc(ctx, x+1, y+radius*.32, radius+1, '#0c2a2360');
        if (controlled) disc(ctx, x, y, radius+4, null, '#dbf9a9', 2.2);
        if (owns) disc(ctx, x, y, radius+2.6, null, '#f8e071', 1.7);
        if (player.down > 0) ctx.globalAlpha = .65;
        disc(ctx, x, y, radius, fill, keeper ? '#f0f4da' : outline, Math.max(1.1, scale*2.6));
        ctx.font = `800 ${Math.max(8.5, radius*1.12)}px system-ui, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = (team.index === 0 && !keeper) || (team.index === 1 && keeper) ? '#18362b' : '#fff';
        ctx.fillText(player.number, x, y+.2);
        ctx.globalAlpha = 1;
      }
    }
    const ball = position(previous.ball, state.ball, alpha, 65);
    const z = lerp(previous.ball.z, state.ball.z, alpha);
    const point = worldToScreen(view, ball.x, ball.y);
    const r = Math.max(4.7, 9.2 * scale);
    const lift = Math.min(12, z * scale * .13);
    disc(ctx, point.x + 1, point.y + 1.8, r+2, '#0b2d2390');
    disc(ctx, point.x, point.y - lift, r+1.2, '#f9fff3', '#173d2b', 1.1);
    disc(ctx, point.x, point.y - lift, r, '#fcfff8', '#152e24', 1.1);
    disc(ctx, point.x, point.y - lift, r*.38, '#203b31');
  }
}
