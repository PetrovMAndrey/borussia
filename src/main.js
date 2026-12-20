import { API, FriendClient, createRoom, roomFromURL, invitation } from './ui/friend.js?v=connection3';
import { FRAME_TIME, TICK_RATE } from './constants.js';
import { createMatch, setKeeperMode } from './game/state.js';
import { step } from './game/sim.js';
import { capturePositions, Renderer } from './render/renderer.js';
import { KeeperInput } from './ui/input.js?v=rail';
import { FullscreenController } from './ui/fullscreen.js?v=rail';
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
let network = null, localTeam = 0, round = 0, eventId = 0, receivedAt = 0, lastSend = 0, connected = false;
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
  const message = screen === 'live' || screen === 'result' ? phaseMessage(state) : '';
  byId('pitch-message').textContent = message;
  byId('pitch-message').hidden = !message || paused;
  if (screen === 'live') {
    updateStats(state);
    byId('control-help').textContent = renderer.portraitQuery.matches
      ? '← →'
      : '↑ ↓';
  }
}

function changeScreen(next) {
  screen = next;
  document.body.classList.toggle('in-match', next === 'live' || next === 'result');
  document.body.classList.toggle('live-screen', next === 'live');
  document.body.classList.toggle('result-screen', next === 'result');
  if (next !== 'live') { setStatsOpen(false); fullscreen.exit(); }
  setup.hidden = next !== 'setup';
  byId('waiting').hidden = next !== 'waiting';
  byId('live-panel').hidden = next !== 'live';
  byId('result').hidden = next !== 'result';
  byId('pitch-actions').hidden = next !== 'live';
  byId('pause').hidden = next !== 'live' || !!network;
  byId('header-mode').textContent = network ? 'Совместный матч · 11 × 11' : 'Локальный матч · 11 × 11';
  byId('exit').textContent = network ? 'Выйти' : 'Новый матч';
  byId('live-dot').classList.toggle('active', next === 'live');
  byId('match-status').textContent = next === 'waiting' ? 'ОЖИДАНИЕ ДРУГА' : next === 'setup' ? 'ПОДГОТОВКА К МАТЧУ' : next === 'live' ? 'МАТЧ В ПРЯМОМ ЭФИРЕ' : 'МАТЧ ЗАВЕРШЁН';
  byId('pitch-title').textContent = next === 'waiting' ? 'Ожидание подключения' : next === 'setup' ? 'Стартовая расстановка' : next === 'live' ? 'Матч идёт' : '';
  const manual = state.config.keeperModes[localTeam] === 'manual';
  byId('pitch-mode').textContent = manual ? 'Ручной вратарь' : 'Автоматический вратарь';
  byId('keeper-control').hidden = next !== 'live';
  updateKeeperMode();
  updateUI();
  renderer.draw(state, previous, 1, next === 'live' || next === 'result');
}

function updateKeeperMode() {
  const manual = state.config.keeperModes[localTeam] === 'manual';
  for (const button of document.querySelectorAll('[data-keeper-mode]')) {
    button.disabled = !!network && !connected;
    button.setAttribute('aria-pressed', String(button.dataset.keeperMode === state.config.keeperModes[localTeam]));
  }
  byId('keeper-control').classList.toggle('automatic', !manual);
  input.enable(manual && screen === 'live' && !paused && (!network || connected));
  byId('keeper-name').textContent = network ? (localTeam===0?'Боруссия':'Майнц 05') : 'Ваш вратарь';
  byId('connection-status').hidden = !network;
  byId('connection-status').textContent = connected ? (network?.transport==='https'?(location.port==='8791'?'LAN':'HTTPS'):'Онлайн') : 'Нет связи';
  byId('pitch-mode').textContent = network ? `${localTeam === 0 ? 'Вы: Боруссия' : 'Вы: Майнц 05'} · ${connected ? (manual ? 'Ручное' : 'Авто') : 'Нет связи'}` : manual ? 'Ручной вратарь' : 'Автоматический вратарь';
  input.showPosition(state.teams[localTeam].players[0]);
}

for (const button of document.querySelectorAll('[data-keeper-mode]')) {
  button.addEventListener('click', () => {
    if (screen !== 'live') return;
    if (network) { network.send({type:'mode',mode:button.dataset.keeperMode}); return; }
    if (setKeeperMode(state, localTeam, button.dataset.keeperMode)) updateKeeperMode();
  });
}

function preview() {
  if(network){network.close();network=null;const url=new URL(location.href);url.searchParams.delete('room');url.hash='';history.replaceState(null,'',url);}
  byId('retry-live').hidden=true;byId('retry-room').hidden=true;byId('retry-result').hidden=true;byId('network-alert').hidden=true;
  localTeam=0; renderer.localTeam=0; connected=false; byId('rematch').disabled=false; byId('rematch').textContent='Сыграть ещё';
  paused = false;
  accumulator = 0;
  lastFrame = null;
  state = createMatch(settings());
  previous = capturePositions(state);
  byId('paused-overlay').hidden = true;
  changeScreen('setup');
}

async function startMatch() {
  if(new FormData(setup).get('game')==='friend'){
    if (!API) { byId('setup-error').textContent='Сетевой сервер пока недоступен. Одиночный режим работает.'; byId('setup-error').hidden=false; return; }
    const button=setup.querySelector('[type=submit]');button.disabled=true;byId('setup-error').hidden=true;
    try{const data=await createRoom(settings().duration,settings().keeperMode);joinRoom(data);}catch(error){byId('setup-error').textContent=error.message||'Не удалось создать матч. Проверьте подключение к интернету.';byId('setup-error').hidden=false;}finally{button.disabled=false;}return;
  }
  state = createMatch({ ...settings(), seed: crypto.getRandomValues(new Uint32Array(1))[0] });
  previous = capturePositions(state);
  accumulator = 0; lastFrame = null; lastUI = 0; paused = false;
  input.clear(); input.setRangeValue(0);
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
  byId('result-caption').textContent = `${state.config.durationTicks / TICK_RATE / 60} мин · ${state.config.keeperModes[localTeam] === 'manual' ? 'Ручной вратарь' : 'Автоматический вратарь'}`;
  byId('result-score').textContent = `${home} : ${away}`;
  updateResultStats(state);
  changeScreen('result');
  window.scrollTo(0, 0);
}

function setPaused(value) {
  if (screen !== 'live' || network) return;
  paused = value; lastFrame = null; accumulator = 0; previous = capturePositions(state);
  byId('paused-overlay').hidden = !paused;
  byId('pause').textContent = paused ? '▶ Продолжить' : 'Ⅱ Пауза';
  byId('pitch-title').textContent = paused ? 'Пауза' : 'Матч идёт';
  byId('live-eyebrow').textContent = paused ? 'МАТЧ ПРИОСТАНОВЛЕН' : 'МАТЧ ИДЁТ';
  byId('live-dot').classList.toggle('active', !paused);
  updateKeeperMode();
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
byId('rematch').addEventListener('click', () => {if(network){network.send({type:'rematch'});}else startMatch();});
byId('result-settings').addEventListener('click', preview);
let hiddenTimer;
document.addEventListener('visibilitychange', () => {
  clearTimeout(hiddenTimer);
  if(network){input.clear();return;}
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
  if(network && screen==='live'){
    if(now-lastSend>=50){network.send({type:'input',...input.sample()});lastSend=now;}
    renderer.draw(state,previous,Math.min(1,(now-receivedAt)/network.interpolationMs),true);input.showPosition(state.teams[localTeam].players[0]);
  } else if (screen === 'live' && !paused) {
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
      input.showPosition(state.teams[localTeam].players[0]);
      if (now - lastUI >= 100) { updateUI(); lastUI = now; }
    }
  }
  requestAnimationFrame(frame);
}

function joinRoom(data){
  round=0;eventId=0;connected=false;feed.clear();changeScreen('waiting');
  byId('invite-box').hidden=!data.host;
  if(data.host)byId('invite-link').value=invitation(data);
  network=new FriendClient(data,msg=>{
    if(msg.type==='joined'){localTeam=msg.team;renderer.localTeam=localTeam;connected=true;return;}
    if(msg.type!=='snapshot')return;
    if(msg.round!==round){round=msg.round;eventId=0;feed.clear();input.clear();byId('rematch').disabled=false;}
    previous=capturePositions(state);state=msg.state;receivedAt=performance.now();
    for(const event of msg.events)if(event.id>eventId){feed.add({...state,tick:event.tick,score:event.score},event);eventId=event.id;}
    if(eventId>0){feed.total=eventId;feed.count.textContent=String(eventId);}
    const next=msg.status==='playing'?'live':msg.status==='finished'?'result':'waiting';
    if(next==='result'&&screen!=='result')finish();else if(next!==screen){changeScreen(next);window.scrollTo(0,0);}
    if(next==='waiting')byId('room-status').textContent=msg.status==='expired'?'Комната закрыта':'Ожидаем второго участника…';
    if(next==='result'){byId('rematch').textContent=msg.ready[localTeam]?'Ожидаем друга…':'Сыграть ещё';byId('rematch').disabled=msg.ready[localTeam];}
    if(next==='live'){byId('connection-status').dataset.peer = msg.connected[1-localTeam] ? 'online' : 'auto';byId('live-eyebrow').textContent=msg.connected[1-localTeam]?'МАТЧ ИДЁТ':'ДРУГ ОТКЛЮЧИЛСЯ · АВТО';updateKeeperMode();updateUI();}
  },(status,details)=>{connected=details.connected;byId('room-status').textContent=status;byId('retry-room').hidden=!details.retry;byId('retry-live').hidden=!details.retry;byId('retry-result').hidden=!details.retry;byId('connection-status').title=status;byId('network-alert').textContent=status;byId('network-alert').hidden=connected||screen!=='live';byId('result-network-status').textContent=connected?'':status;if(network)updateKeeperMode();});
  byId('header-mode').textContent='Совместный матч · 11 × 11';
}
for(const id of ['retry-room','retry-live','retry-result'])byId(id).addEventListener('click',()=>network?.reconnect());
byId('cancel-room').addEventListener('click',preview);
byId('copy-invite').addEventListener('click',async()=>{const field=byId('invite-link');try{await navigator.clipboard.writeText(field.value);byId('copy-invite').textContent='Ссылка скопирована';}catch{field.select();}});
preview();
const restored=API ? roomFromURL() : null; if(restored)joinRoom(restored);else if(new URL(location.href).searchParams.has('room')){byId('setup-error').textContent='Некорректная ссылка-приглашение. Попросите друга отправить полную ссылку ещё раз.';byId('setup-error').hidden=false;}
if(!API){const option=setup.querySelector('input[value="friend"]');option.disabled=true;option.closest('label').title='Сетевой сервер ещё не опубликован';option.closest('label').classList.add('unavailable');}
requestAnimationFrame(frame);
