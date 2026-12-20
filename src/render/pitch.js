import { FIELD, FIELD_W, FIELD_H, GOAL_W, GOAL_DEPTH, PEN_W, PEN_D, SIX_W, SIX_D, PEN_SPOT, CENTER_R, ARC_R, CORNER_R } from '../constants.js';

const MARGIN = 42;
export const VIEW_W = FIELD_W + MARGIN * 2;
export const VIEW_H = FIELD_H + MARGIN * 2;
const left = FIELD.left, top = FIELD.top, right = FIELD.right, bottom = FIELD.bottom;

function line(ctx, x1, y1, x2, y2) {
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}

function circle(ctx, x, y, radius, fill = false) {
  ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2);
  if (fill) ctx.fill(); else ctx.stroke();
}

function drawGoal(ctx, end, direction) {
  const x = FIELD.cx - GOAL_W / 2;
  const depth = GOAL_DEPTH * direction;
  const y = Math.min(end, end + depth);
  ctx.fillStyle = '#b4ccb333'; ctx.fillRect(x, y, GOAL_W, GOAL_DEPTH);
  ctx.strokeStyle = '#c4d6c065'; ctx.lineWidth = 1;
  for (let i = 0; i <= GOAL_W; i += 12) line(ctx, x + i, y, x + i, y + GOAL_DEPTH);
  for (let i = 0; i <= GOAL_DEPTH; i += 8) line(ctx, x, y + i, x + GOAL_W, y + i);
  ctx.strokeStyle = '#f4f8ea'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(x, end); ctx.lineTo(x, end + depth); ctx.lineTo(x + GOAL_W, end + depth); ctx.lineTo(x + GOAL_W, end); ctx.stroke();
  ctx.fillStyle = '#fff'; circle(ctx, x, end, 3.3, true); circle(ctx, x + GOAL_W, end, 3.3, true);
}

/** Draw in the original WebSoccer coordinate system. */
export function drawPitch(ctx) {
  ctx.fillStyle = '#174c34'; ctx.fillRect(left - MARGIN, top - MARGIN, VIEW_W, VIEW_H);
  ctx.fillStyle = '#367d4d'; ctx.fillRect(left, top, FIELD_W, FIELD_H);
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = i % 2 ? '#34794a' : '#3b8451';
    ctx.fillRect(left, top + i * FIELD_H / 10, FIELD_W, FIELD_H / 10);
  }
  ctx.strokeStyle = '#d5edcdba'; ctx.lineWidth = 2.2;
  ctx.strokeRect(left, top, FIELD_W, FIELD_H);
  line(ctx, left, FIELD.cy, right, FIELD.cy);
  circle(ctx, FIELD.cx, FIELD.cy, CENTER_R);
  ctx.fillStyle = '#d5edcd'; circle(ctx, FIELD.cx, FIELD.cy, 4, true);
  for (const [end, dir] of [[top, 1], [bottom, -1]]) {
    ctx.strokeRect(FIELD.cx - PEN_W / 2, end, PEN_W, PEN_D * dir);
    ctx.strokeRect(FIELD.cx - SIX_W / 2, end, SIX_W, SIX_D * dir);
    circle(ctx, FIELD.cx, end + PEN_SPOT * dir, 3.4, true);
    const angle = Math.asin((PEN_D - PEN_SPOT) / ARC_R);
    ctx.beginPath();
    if (dir === 1) ctx.arc(FIELD.cx, end + PEN_SPOT, ARC_R, angle, Math.PI - angle);
    else ctx.arc(FIELD.cx, end - PEN_SPOT, ARC_R, Math.PI + angle, Math.PI * 2 - angle);
    ctx.stroke();
  }
  for (const [x,y,a] of [[left,top,0],[right,top,Math.PI/2],[right,bottom,Math.PI],[left,bottom,Math.PI*1.5]]) {
    ctx.beginPath(); ctx.arc(x,y,CORNER_R,a,a+Math.PI/2); ctx.stroke();
  }
  drawGoal(ctx, top, -1); drawGoal(ctx, bottom, 1);
}

export function applyWorldTransform(ctx, view) {
  ctx.translate(view.offsetX, view.offsetY);
  ctx.scale(view.scale, view.scale);
  if (view.portrait) ctx.translate(MARGIN - left, MARGIN - top);
  else {
    ctx.translate(bottom + MARGIN, MARGIN - left);
    ctx.rotate(Math.PI / 2);
  }
}

export function worldToScreen(view, x, y) {
  return view.portrait
    ? { x: view.offsetX + (x - left + MARGIN) * view.scale, y: view.offsetY + (y - top + MARGIN) * view.scale }
    : { x: view.offsetX + (bottom - y + MARGIN) * view.scale, y: view.offsetY + (x - left + MARGIN) * view.scale };
}

export function screenToCrossGoal(view, x, y) {
  return left - MARGIN + (view.portrait ? x - view.offsetX : y - view.offsetY) / view.scale;
}
