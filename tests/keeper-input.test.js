import test from 'node:test';
import assert from 'node:assert/strict';
import { rangeValueAtPoint } from '../src/ui/input.js';
import { screenToCrossGoal, worldToScreen, VIEW_W, VIEW_H } from '../src/render/pitch.js';
import { FIELD } from '../src/constants.js';

const min = -83, max = 83;
const verticalTrack = { left: 700, top: 200, width: 10, height: 150 };
const horizontalTrack = { left: 120, top: 700, width: 200, height: 8 };

test('landscape slider maps top to upper post, centre to centre, bottom to lower post', () => {
  assert.equal(rangeValueAtPoint(verticalTrack, true, 705, 200, min, max), min);
  assert.equal(rangeValueAtPoint(verticalTrack, true, 705, 275, min, max), 0);
  assert.equal(rangeValueAtPoint(verticalTrack, true, 705, 350, min, max), max);
  assert.equal(rangeValueAtPoint(verticalTrack, true, 720, 180, min, max), min);
  assert.equal(rangeValueAtPoint(verticalTrack, true, 690, 390, min, max), max);
  const view = { portrait: false, scale: 0.6, offsetX: 0, offsetY: 0, width: VIEW_H * 0.6, height: VIEW_W * 0.6 };
  const upper = worldToScreen(view, FIELD.cx + min, FIELD.bottom);
  const lower = worldToScreen(view, FIELD.cx + max, FIELD.bottom);
  assert.ok(upper.y < lower.y);
  assert.equal(Math.round(screenToCrossGoal(view, upper.x, upper.y)), FIELD.cx + min);
  assert.equal(Math.round(screenToCrossGoal(view, lower.x, lower.y)), FIELD.cx + max);
});

test('portrait slider maps left and right consistently with the bottom goal', () => {
  assert.equal(rangeValueAtPoint(horizontalTrack, false, 120, 704, min, max), min);
  assert.equal(rangeValueAtPoint(horizontalTrack, false, 220, 704, min, max), 0);
  assert.equal(rangeValueAtPoint(horizontalTrack, false, 320, 704, min, max), max);
  const view = { portrait: true, scale: .5, offsetX: 8, offsetY: 0, width: VIEW_W * .5, height: VIEW_H * .5 };
  const left = worldToScreen(view, FIELD.cx + min, FIELD.bottom);
  const right = worldToScreen(view, FIELD.cx + max, FIELD.bottom);
  assert.ok(left.x < right.x);
  assert.equal(Math.round(screenToCrossGoal(view, left.x, left.y)), FIELD.cx + min);
  assert.equal(Math.round(screenToCrossGoal(view, right.x, right.y)), FIELD.cx + max);
});

import { createMatch, setKeeperMode } from '../src/game/state.js';
import { step } from '../src/game/sim.js';

test('both keepers switch modes mid-match independently without resetting state', () => {
  const state = createMatch({duration: 60, keeperModes: ['auto','auto']});
  for(let i=0;i<70;i++) step(state);
  const tick = state.tick, score = [...state.score], stats = structuredClone(state.stats);
  const positions = state.teams.map(team => team.players[0].x);
  assert.ok(setKeeperMode(state, 0, 'manual'));
  assert.ok(setKeeperMode(state, 1, 'manual'));
  assert.equal(state.tick,tick);assert.deepEqual(state.score,score);assert.deepEqual(state.stats,stats);
  assert.deepEqual(state.teams.map(team=>team.players[0].x),positions);
  for(let i=0;i<35;i++) step(state,[{keeperTarget:FIELD.cx-65},{keeperTarget:FIELD.cx+65}]);
  assert.ok(state.teams[0].players[0].x<FIELD.cx-20);assert.ok(state.teams[1].players[0].x>FIELD.cx+20);
  assert.ok(setKeeperMode(state,1,'auto'));assert.deepEqual(state.config.keeperModes,['manual','auto']);
});
