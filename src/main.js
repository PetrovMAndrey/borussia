import { FRAME_TIME, TICK_RATE } from './constants.js';
import { createMatch } from './game/state.js';
import { step } from './game/sim.js';
import { capturePositions, Renderer } from './render/renderer.js';
import { KeeperInput } from './ui/input.js';
import { FullscreenController } from './ui/fullscreen.js';
import { byId, createStats, EventFeed, phaseMessage, updateScore } from './ui/panels.js';

const setup = byId('setup');
const renderer = new Renderer(byId('pitch'));
const input = new KeeperInput(byId('pitch'), byId('keeper-position'), renderer);
const feed = new EventFeed(byId('events'), byId('event-count'));
const updateStats = createStats(byId('stats'));
const updateResultStats = createStats(byId('result-stats'));
let state = createMatch();
let previous = capturePositions(state);
let screen = 'setup';
let paused = false;
let accumulator = 0;
let lastFrame = null;
let lastUI = 0;
const fullscreen = new FullscreenController(byId('fullscreen-toggle'), byId('orientation-hint'), () => setStatsOpen(false));

function settings() {
  const data = new FormData(setup);
  return { duration: Number(data.get('duration')), keeperMode: data.get('mode') };
}

function updateUI() {
  updateScore(state);
  const message = screen === 'setup' ? '' : phaseMessage(state);
  byId('pitch-message').textContent = message;
  byId('pitch-message').hidden = !message || paused;
  if (screen === 'live') {
    updateStats(state);
    input.showPosition(state.teams[0].players[0]);
    byId('control-help').textContent = renderer.portraitQuery.matches
      ? 'Ведите пальцем вдоль нижних ворот или используйте ← →'
      : 'Ведите пальцем или мышью вдоль левых ворот, либо используйте ↑ ↓';
  }
}

function changeScreen(next) {
  screen = next;
  document.body.classList.toggle('in-match', next !== 'setup');
  document.body.classList.toggle('live-screen', next === 'live');
  document.body.classList.toggle('result-screen', next === 'result');
  if (next !== 'live') { setStatsOpen(false); fullscreen.exit(); }
  setup.hidden = next !== 'setup';
  byId('live-panel').hidden = next !== 'live';
  byId('result').hidden = next !== 'result';
  byId('pitch-actions').hidden = next !== 'live';
  byId('pause').hidden = next !== 'live';
  byId('live-dot').classList.toggle('active', next === 'live');
  byId('match-status').textContent = next === 'setup' ? 'ПОДГОТОВКА К МАТЧУ' : next === 'live' ? 'МАТЧ В ПРЯМОМ ЭФИРЕ' : 'МАТЧ ЗАВЕРШЁН';
  byId('pitch-title').textContent = next === 'setup' ? 'Стартовая расстановка' : next === 'live' ? 'Матч идёт' : 'Финальный счёт';
  const manual = state.config.keeperMode === 'manual';
  byId('pitch-mode').textContent = manual ? 'Ручной вратарь' : 'Автоматический вратарь';
  byId('keeper-control').hidden = !(manual && next === 'live');
  input.enable(manual && next === 'live' && !paused);
  updateUI();
  renderer.draw(state, previous, 1, next !== 'setup');
}

function preview() {
  paused = false;
  accumulator = 0;
  lastFrame = null;
  state = createMatch(settings());
  previous = capturePositions(state);
  byId('paused-overlay').hidden = true;
  changeScreen('setup');
}

function startMatch() {
  state = createMatch({ ...settings(), seed: crypto.getRandomValues(new Uint32Array(1))[0] });
  previous = capturePositions(state);
  accumulator = 0; lastFrame = null; lastUI = 0; paused = false;
  input.clear(); byId('keeper-position').value = '0';
  feed.clear();
  byId('paused-overlay').hidden = true;
  byId('pause').textContent = 'Ⅱ Пауза';
  byId('live-eyebrow').textContent = 'МАТЧ ИДЁТ';
  changeScreen('live');
  window.scrollTo(0, 0);
}

function finish() {
  paused = false; accumulator = 0;
  const [home,away] = state.score;
  byId('result-title').textContent = home === away ? 'Ничья' : home > away ? 'Победа «Боруссии»!' : 'Победа «Майнца»';
  byId('result-caption').textContent = `${state.config.durationTicks / TICK_RATE / 60} мин · ${state.config.keeperMode === 'manual' ? 'Ручной вратарь' : 'Автоматический вратарь'}`;
  byId('result-score').textContent = `${home} : ${away}`;
  updateResultStats(state);
  changeScreen('result');
  window.scrollTo(0, 0);
}

function setPaused(value) {
  if (screen !== 'live') return;
  paused = value; lastFrame = null; accumulator = 0; previous = capturePositions(state);
  byId('paused-overlay').hidden = !paused;
  byId('pause').textContent = paused ? '▶ Продолжить' : 'Ⅱ Пауза';
  byId('pitch-title').textContent = paused ? 'Пауза' : 'Матч идёт';
  byId('live-eyebrow').textContent = paused ? 'МАТЧ ПРИОСТАНОВЛЕН' : 'МАТЧ ИДЁТ';
  byId('live-dot').classList.toggle('active', !paused);
  input.enable(!paused && state.config.keeperMode === 'manual');
  updateUI();
}

function setStatsOpen(open) {
  document.body.classList.toggle('stats-open', open);
  byId('stats-toggle').setAttribute('aria-expanded', String(open));
}

byId('stats-toggle').addEventListener('click', () => setStatsOpen(!document.body.classList.contains('stats-open')));
byId('stats-close').addEventListener('click', () => setStatsOpen(false));
window.addEventListener('keydown', event => { if (event.key === 'Escape') setStatsOpen(false); });

setup.addEventListener('change', preview);
setup.addEventListener('submit', event => { event.preventDefault(); startMatch(); });
byId('pause').addEventListener('click', () => setPaused(!paused));
byId('resume-overlay').addEventListener('click', () => setPaused(false));
byId('exit').addEventListener('click', preview);
byId('rematch').addEventListener('click', startMatch);
byId('result-settings').addEventListener('click', preview);
let hiddenTimer;
document.addEventListener('visibilitychange', () => {
  clearTimeout(hiddenTimer);
  if (!document.hidden || screen !== 'live' || paused) return;
  // Some mobile browsers briefly report a hidden document while changing
  // fullscreen and orientation. Preserve the match through that transition.
  if (fullscreen.transitioning) {
    hiddenTimer = setTimeout(() => {
      if (document.hidden && screen === 'live' && !paused) setPaused(true);
    }, 1800);
  } else setPaused(true);
});
new ResizeObserver(() => renderer.draw(state, previous, 1, screen !== 'setup')).observe(byId('pitch-wrap'));

function frame(now) {
  if (screen === 'live' && !paused) {
    if (lastFrame !== null) accumulator += (now - lastFrame) / 1000;
    lastFrame = now;
    let updates = 0;
    // Retain the remainder after a slow frame. A fixed timestep keeps gameplay independent of display FPS.
    while (accumulator >= FRAME_TIME && updates < 120 && state.phase !== 'fulltime') {
      previous = capturePositions(state);
      step(state, input.sample());
      for (const event of state.events) feed.add(state, event);
      accumulator -= FRAME_TIME;
      updates++;
    }
    if (state.phase === 'fulltime') finish();
    else {
      renderer.draw(state, previous, Math.min(1, accumulator / FRAME_TIME), true);
      if (now - lastUI >= 100) { updateUI(); lastUI = now; }
    }
  }
  requestAnimationFrame(frame);
}

preview();
requestAnimationFrame(frame);
