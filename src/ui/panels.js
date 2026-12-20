import { TICK_RATE, TEAM_PRESETS } from '../constants.js';

export const byId = id => document.getElementById(id);
export function formatTime(seconds) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`;
}

const restarts = { 'OFFSIDE': 'Вне игры', 'THROW-IN': 'Вбрасывание', 'CORNER': 'Угловой', 'GOAL KICK': 'Удар от ворот' };

export function phaseMessage(state) {
  if (state.phase === 'kickoff') return state.tick === 0 ? '' : 'Начальный удар';
  if (state.phase === 'goal') return `ГОЛ! · ${TEAM_PRESETS[state.lastGoalTeam].name}`;
  if (state.phase === 'restart') return `${restarts[state.message] ?? 'Стандарт'} · ${TEAM_PRESETS[state.restartTeam].short}`;
  if (state.phase === 'fulltime') return 'Матч завершён';
  return '';
}

export function updateScore(state) {
  const score = byId('score');
  if (score.dataset.score !== state.score.join(':')) {
    score.replaceChildren(document.createTextNode(state.score[0]), Object.assign(document.createElement('span'), { textContent: ':' }), document.createTextNode(state.score[1]));
    score.dataset.score = state.score.join(':');
    score.setAttribute('aria-label', `Счёт ${state.score[0]} : ${state.score[1]}`);
  }
  byId('clock').textContent = formatTime(Math.ceil((state.config.durationTicks - state.tick) / TICK_RATE));
  byId('time-progress').style.width = `${Math.min(100, state.tick / state.config.durationTicks * 100)}%`;
}

function statisticRows(state) {
  const [a,b] = state.stats;
  const possession = a.possessionTicks + b.possessionTicks;
  const home = possession ? Math.round(a.possessionTicks / possession * 100) : 50;
  return [
    ['Владение', home, 100-home, '%'],
    ['Удары', a.shots,b.shots,''],
    ['Точные передачи', a.completedPasses,b.completedPasses,''],
    ['Отборы и перехваты', a.tackles,b.tackles,''],
    ['Сейвы', a.saves,b.saves,''],
  ];
}

export function createStats(container) {
  const rows = [];
  for (let i = 0; i < 5; i++) {
    const row = document.createElement('div'); row.className = 'stat-row';
    const left = document.createElement('span'); left.className = 'stat-value';
    const label = document.createElement('span'); label.className = 'stat-label';
    const right = document.createElement('span'); right.className = 'stat-value';
    const bars = document.createElement('div'); bars.className = 'stat-bars';
    const barLeft = document.createElement('i'), barRight = document.createElement('i');
    bars.append(barLeft,barRight); row.append(left,label,right,bars); container.append(row);
    rows.push({ left,label,right,barLeft,barRight });
  }
  return state => statisticRows(state).forEach(([name,a,b,unit],i) => {
    const row = rows[i];
    row.label.textContent = name; row.left.textContent = `${a}${unit}`; row.right.textContent = `${b}${unit}`;
    const total = a+b; row.barLeft.style.width = `${total ? 100*a/total : 0}%`; row.barRight.style.width = `${total ? 100*b/total : 0}%`;
  });
}

export class EventFeed {
  constructor(list, count) { this.list = list; this.count = count; this.total = 0; }
  clear() { this.list.replaceChildren(); this.total = 0; this.count.textContent = ''; }
  add(state, event) {
    const team = TEAM_PRESETS[event.team];
    let title, details = team?.name ?? '';
    switch (event.type) {
      case 'kickoff': title = event.reason === 'start' ? 'Начало матча' : 'Игра возобновилась'; break;
      case 'goal': title = `Гол! ${state.score.join(' : ')}`; if (event.idx !== null) details += ` · № ${event.idx + 1}`; break;
      case 'save': title = event.parry ? 'Вратарь отбивает удар' : 'Вратарь ловит мяч'; break;
      case 'shot': title = 'Удар по воротам'; details += ` · № ${event.idx + 1}`; break;
      case 'restart': title = restarts[event.kind] ?? 'Стандарт'; break;
      case 'fulltime': title = 'Финальный свисток'; details = ''; break;
      default: return;
    }
    const item = document.createElement('li'); item.className = `event ${event.type}`;
    const time = document.createElement('time'); time.textContent = formatTime(state.tick / TICK_RATE);
    const body = document.createElement('div'); const strong = document.createElement('strong'); strong.textContent = title; body.append(strong);
    if (details) { const small = document.createElement('small'); small.textContent = details; body.append(small); }
    item.append(time,body); this.list.prepend(item); this.total++;
    if (this.list.children.length > 30) this.list.lastElementChild.remove();
    this.count.textContent = String(this.total);
  }
}
