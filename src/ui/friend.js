// Local testing uses Wrangler. Set the public endpoint after deploying the Worker.
const PRODUCTION_API = 'https://borball-live.borball.workers.dev';
export const API = ['127.0.0.1', 'localhost'].includes(location.hostname)
  ? 'http://127.0.0.1:8790' : PRODUCTION_API;
const key = id => `borball-room-${id}`;

export function roomFromURL() {
  const url = new URL(location.href);
  const id = url.searchParams.get('room');
  if (!/^[a-f0-9]{32}$/.test(id ?? '')) return null;
  const invite = new URLSearchParams(url.hash.slice(1)).get('invite');
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(key(id))); } catch {}
  if (saved && !(saved.host && invite)) return { id, ...saved, invite: invite || saved.invite };
  if (!invite) return null;
  const token = crypto.randomUUID().replaceAll('-', '');
  const data = { id, token, invite };
  sessionStorage.setItem(key(id), JSON.stringify(data));
  return data;
}

export async function createRoom(duration, mode) {
  if (!API) throw new Error('Сетевой сервер ещё не опубликован.');
  const response = await fetch(`${API}/rooms`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ duration, mode }),
  });
  if (!response.ok) throw new Error('Не удалось создать матч');
  const { id, hostToken, inviteToken } = await response.json();
  const data = { id, token: hostToken, host: true, invite: inviteToken };
  sessionStorage.setItem(key(id), JSON.stringify(data));
  const url = new URL(location.href);
  url.searchParams.set('room', id);
  url.hash = '';
  history.replaceState(null, '', url);
  return data;
}

export function invitation(data) {
  const url = new URL(location.href);
  url.searchParams.set('room', data.id);
  url.hash = `invite=${data.invite}`;
  return url.href;
}

export class FriendClient {
  constructor(data, onMessage, onStatus) {
    this.data = data;
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.closed = false;
    this.attempt = 0;
    this.connect();
  }

  connect() {
    if (this.closed) return;
    this.onStatus('Подключение…');
    const url = new URL(`${API}/rooms/${this.data.id}/socket`);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('token', this.data.host || this.data.joined ? this.data.token : this.data.invite);
    url.searchParams.set('resume', this.data.token);
    const socket = new WebSocket(url);
    this.socket = socket;
    socket.onmessage = event => {
      if (socket !== this.socket || this.closed) return;
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg.type === 'joined') {
        this.data.joined = true;
        sessionStorage.setItem(key(this.data.id), JSON.stringify(this.data));
        this.attempt = 0;
        this.onStatus('Подключено');
      }
      this.onMessage(msg);
    };
    socket.onopen = () => {
      clearInterval(this.ping);
      this.ping = setInterval(() => this.send({ type: 'ping' }), 4000);
    };
    socket.onclose = event => {
      if (socket !== this.socket || this.closed) return;
      clearInterval(this.ping);
      if (event.code === 4001 || event.code === 4002) {
        this.onStatus(event.code === 4002 ? 'Комната закрыта' : 'Подключение заменено');
        return;
      }
      this.attempt++;
      this.onStatus(this.attempt > 4 ? 'Не удалось подключиться. Проверьте ссылку и сеть.' : 'Связь потеряна · переподключение');
      this.retry = setTimeout(() => this.connect(), Math.min(8000, 1000 * this.attempt));
    };
  }

  send(message) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  close() {
    this.closed = true;
    clearTimeout(this.retry);
    clearInterval(this.ping);
    this.socket?.close();
    sessionStorage.removeItem(key(this.data.id));
  }
}
