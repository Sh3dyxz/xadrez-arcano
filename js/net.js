// A ligação entre os navegadores dos dois jogadores, pelo PeerJS. Aqui só se entregam recados: o que cada um
// quer dizer, e se ele vale, é assunto de online.js e main.js.
//
// O servidor gratuito do PeerJS só apresenta um navegador ao outro; depois os recados vão direto. Quem cria a sala
// fica registrado nele com o código da sala. Quem entra se apresenta com uma chave (key): se a ligação cair,
// a mesma chave o traz de volta para o mesmo lugar.
//
// Muitas redes não deixam dois navegadores se ligarem direto. Por isso a sala também atende pelo caminho reserva
// (relay.js), e quem entra tenta os dois: fica com o direto, se ele abrir logo, ou com o reserva.

import { newCode } from './rooms.js';
import { Relay } from './relay.js';

/** Muda quando um recado muda de formato: dois navegadores com versões diferentes do jogo não se entenderiam. */
export const PROTOCOL = 4;

// O hash garante que o arquivo baixado é exatamente este, venha de onde vier.
const PEERJS = 'npm/peerjs@1.5.5/dist/peerjs.min.js', HASH = 'sha384-x0YgkOr/3UOZP2CRDxGW9e0Q+2Qjyr3uJrm4xU32Y7ZCNAo7Cc7bjhrZMi/dwczu';
const CDNS = [`https://cdn.jsdelivr.net/${PEERJS}`, `https://unpkg.com/${PEERJS.slice(4)}`];

const PREFIX = 'xadrez-arcano-'; // o servidor é de todo mundo: o prefixo separa as nossas salas das de outros sites
const BEAT = 2000;               // de quanto em quanto tempo cada lado dá sinal de vida
const SILENCE = 8000;            // sem nenhum sinal por este tempo, a ligação caiu
export const PATIENCE = 60000;   // quanto se espera o outro voltar
const HELLO = 20000;             // quanto se espera o servidor, ou o outro navegador, responder
const HEADSTART = 4000;          // quanto se espera a ligação direta antes de aceitar o caminho reserva
const KNOCKING = 12000;          // quanto se bate na porta pelo caminho reserva
const MISSING = 5000;            // o mesmo, quando o servidor do PeerJS já disse que a sala não existe
/** Servidores que contam a cada navegador qual é o endereço dele na internet. Os de repasse do PeerJS não existem mais. */
const ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] };

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Um erro que a tela sabe explicar: 'cdn', 'server', 'missing', 'blocked', 'full', 'old', 'over' ou 'browser'. */
export class NetError extends Error {
  constructor(kind) { super(kind); this.kind = kind; }
}
/** O que os erros do PeerJS querem dizer para nós. */
const KINDS = { 'peer-unavailable': 'missing', 'unavailable-id': 'taken', 'browser-incompatible': 'browser', webrtc: 'blocked' };
const explain = (e) => (e instanceof NetError ? e : new NetError(KINDS[e?.type] ?? 'server'));

let loading = null;
/** O PeerJS só é baixado quando alguém usa o multiplayer. */
function loadPeer() {
  loading ??= (async () => {
    for (const src of CDNS) {
      const ok = await new Promise((resolve) => {
        const tag = Object.assign(document.createElement('script'), { src, integrity: HASH, crossOrigin: 'anonymous' });
        tag.onload = () => resolve(true);
        tag.onerror = () => { tag.remove(); resolve(false); };
        document.head.append(tag);
      });
      if (ok && globalThis.Peer) return globalThis.Peer;
    }
    loading = null; // da próxima vez, tenta de novo
    throw new NetError('cdn');
  })();
  return loading;
}

/** Registra este navegador no servidor do PeerJS. Sem id, ele dá um qualquer. */
function register(Peer, id) {
  return new Promise((resolve, reject) => {
    const peer = id ? new Peer(id, { config: ICE }) : new Peer({ config: ICE });
    const fail = (e) => { clearTimeout(timer); peer.destroy(); reject(explain(e)); };
    const timer = setTimeout(fail, HELLO);
    peer.once('open', () => { clearTimeout(timer); peer.off('error', fail); resolve(peer); });
    peer.on('error', fail);
  });
}

/**
 * Lê o que chegou do outro navegador, ou devolve null se não for um recado. Nenhum texto que vem de fora pode
 * virar HTML nesta página: os sinais que fariam isso saem aqui, de uma vez, para todos os recados.
 */
export function readMessage(raw) {
  if (typeof raw !== 'string' || raw.length > 4e6) return null;
  try {
    const msg = JSON.parse(raw, (_, v) => (typeof v === 'string' ? v.replace(/[<>"&]/g, '') : v));
    return typeof msg?.t === 'string' ? msg : null;
  } catch { return null; }
}

/**
 * Uma sala vista de um dos lados. on:
 *   up(again)  o outro lado está aí; again: ele voltou depois de uma queda
 *   data(msg)  chegou um recado
 *   down()     a ligação caiu; até this.deadline ele ainda pode voltar
 *   end(why)   acabou: 'left' (ele saiu) ou 'lost' (não voltou a tempo). Quem criou a sala continua com ela aberta
 *   playing()  há uma partida em andamento? Então o lugar de quem caiu fica guardado
 */
export class Link {
  #peer; #relay = null; #conn = null; #key; #on; #timer; #seen = 0; #ticked = 0; #closed = false;

  constructor(peer, { code, hosting, on }) {
    Object.assign(this, { code, hosting, state: 'empty', deadline: 0 }); // state: 'empty', 'up' ou 'down'
    this.#peer = peer;
    this.#on = on;
    this.#key = hosting ? null : crypto.randomUUID?.() ?? newCode() + newCode() + newCode();
    peer?.on('disconnected', () => this.#rejoin(1500));
    peer?.on('error', () => {}); // quem precisa saber escuta na hora; os outros se resolvem sozinhos
    if (hosting) peer?.on('connection', (conn) => this.#greet(conn));
    this.#timer = setInterval(() => this.#beat(), BEAT);
    document.addEventListener('visibilitychange', this.#wake);
    addEventListener('pagehide', this.close);
  }

  /** Abre uma sala nova, com um código que ninguém está usando. Um dos dois caminhos basta. */
  static async create(on) {
    let peer = null, code = newCode(), error = null;
    for (let tries = 0; !peer && tries < 5; tries++) {
      try { peer = await register(await loadPeer(), PREFIX + code); } catch (e) {
        error = explain(e);
        if (error.kind !== 'taken') break;
        code = newCode();
      }
    }
    const link = new Link(peer, { code, hosting: true, on });
    const opening = Relay.host(code, (wire) => link.#greet(wire)).then((relay) => { if (link.#closed) relay.close(); else link.#relay = relay; return relay; });
    opening.catch(() => {});
    if (!peer && !(await opening.then((relay) => relay.ready(KNOCKING), () => false))) { link.close(); throw error; }
    return link;
  }
  /** Entra na sala deste código. */
  static async join(code, on) {
    const link = new Link(null, { code, hosting: false, on });
    try { await link.#dial(); } catch (e) { link.close(); throw e; }
    return link;
  }

  get up() { return this.state === 'up'; }
  send(msg) { if (this.#conn?.open) this.#conn.send(JSON.stringify(msg)); }

  /** Vai embora de vez, avisando o outro lado. */
  close = () => {
    if (this.#closed) return;
    this.send({ t: 'bye' });
    this.#closed = true;
    clearInterval(this.#timer);
    document.removeEventListener('visibilitychange', this.#wake);
    removeEventListener('pagehide', this.close);
    setTimeout(() => { this.#peer?.destroy(); this.#relay?.close(); }, 400); // tempo de o aviso sair
  };

  // ---------- quem criou a sala ----------
  #greet(conn) {
    conn.on('data', (raw) => {
      const msg = readMessage(raw);
      if (!msg || this.#closed) return;
      if (conn === this.#conn) this.#receive(msg);
      else if (msg.t === 'hello') this.#seat(conn, msg);
    });
    conn.on('close', () => { if (conn === this.#conn) this.#lost(); });
    conn.on('error', () => {});
  }
  /** Alguém bateu na porta: é quem já estava aqui, alguém novo, ou não há lugar? */
  #seat(conn, { v, key, again }) {
    const back = this.#key !== null && key === this.#key;
    const free = this.#key === null || (this.state === 'down' && !this.#on.playing());
    const no = v !== PROTOCOL ? 'old' : typeof key !== 'string' ? 'full' : back ? null : again ? 'over' : free ? null : 'full';
    if (no) {
      conn.send(JSON.stringify({ t: 'no', why: no }));
      setTimeout(() => conn.close(), 1000);
      return;
    }
    const old = this.#conn;
    this.#key = key;
    this.#conn = conn;
    old?.close();
    this.send({ t: 'welcome' });
    this.#arrive(back);
  }

  // ---------- quem entra ----------
  /** O caminho direto até o dono da sala, já aberto. */
  async #direct() {
    if (!this.#peer || this.#peer.destroyed) {
      const peer = await register(await loadPeer());
      if (this.#closed) { peer.destroy(); throw new NetError('server'); }
      this.#peer = peer;
      peer.on('disconnected', () => this.#rejoin(1500));
    }
    const peer = this.#peer;
    return new Promise((resolve, reject) => {
      const conn = peer.disconnected ? null : peer.connect(PREFIX + this.code, { reliable: true });
      const done = (error) => {
        clearTimeout(timer);
        peer.off('error', done);
        if (!error) { resolve(conn); return; }
        reject(explain(error)); // antes de fechar: o fechamento também chama done, e o que vale é o primeiro motivo
        conn?.close();
      };
      const timer = setTimeout(() => done(new NetError('blocked')), HELLO);
      peer.on('error', done);
      if (!conn) { done(new NetError('server')); return; } // sem servidor, o PeerJS nem tenta
      conn.on('open', () => done());
      conn.on('error', () => done(new NetError('blocked')));
      conn.on('close', () => done(new NetError('blocked')));
    });
  }
  /** O caminho reserva, já aberto. */
  async #detour() {
    this.#relay?.close();
    const relay = this.#relay = await Relay.guest(this.code);
    if (this.#closed) { relay.close(); throw new NetError('server'); }
    const wire = await relay.knock(KNOCKING);
    if (wire) return wire;
    relay.close();
    throw new NetError('missing');
  }
  /** Procura o dono da sala pelos dois caminhos ao mesmo tempo. */
  async #reach() {
    let won = null, why = 'server';
    const direct = this.#direct().catch((e) => { why = explain(e).kind; return null; });
    const detour = this.#detour().catch(() => null);
    // quem perder a corrida se fecha, mesmo que ainda esteja abrindo
    const finish = (conn) => {
      won = conn;
      direct.then((c) => { if (c !== won) c?.close(); else if (c) this.#relay?.close(); });
      detour.then((c) => { if (c !== won) c?.close(); });
      return conn;
    };
    const first = await Promise.race([direct, pause(HEADSTART).then(() => null)]);
    if (first) return finish(first);
    const hurry = direct.then(() => (why === 'missing' ? pause(MISSING) : new Promise(() => {}))).then(() => null); // código errado não precisa de toda a espera
    const any = new Promise((resolve) => {
      direct.then((c) => c && resolve(c));
      detour.then((c) => c && resolve(c));
      Promise.all([direct, detour]).then(() => resolve(null));
    });
    const conn = finish(await Promise.race([any, hurry]));
    if (conn) return conn;
    this.#relay?.close();
    throw new NetError(why); // o caminho direto sabe explicar melhor o que houve
  }
  /** Chama o dono da sala e espera ele abrir a porta. */
  async #dial(again = false) {
    const conn = await this.#reach();
    return new Promise((resolve, reject) => {
      const done = (error) => {
        clearTimeout(timer);
        if (!error) { resolve(); return; }
        reject(explain(error));
        conn.close();
      };
      const timer = setTimeout(() => done(new NetError('blocked')), HELLO);
      conn.on('error', () => done(new NetError('blocked')));
      conn.on('close', () => { if (conn === this.#conn) this.#lost(); else done(new NetError('blocked')); });
      conn.on('data', (raw) => {
        const msg = readMessage(raw);
        if (!msg || this.#closed) return;
        if (conn === this.#conn) this.#receive(msg);
        else if (msg.t === 'welcome') { this.#conn = conn; this.#arrive(again); done(); }
        else if (msg.t === 'no') done(new NetError(['old', 'full', 'over'].includes(msg.why) ? msg.why : 'full'));
      });
      conn.send(JSON.stringify({ t: 'hello', v: PROTOCOL, key: this.#key, again }));
    });
  }
  /** Tenta voltar para a sala até conseguir, ou até o prazo acabar (quem encerra é o #beat). */
  async #redial() {
    while (this.state === 'down' && !this.#closed) {
      try { await this.#dial(true); } catch (e) {
        if (['over', 'old', 'full'].includes(e.kind)) { this.#finish('lost'); return; }
        await pause(1200);
      }
    }
  }

  // ---------- os dois ----------
  #arrive(again) {
    this.state = 'up';
    this.#seen = this.#ticked = Date.now();
    if (again || this.hosting) this.#on.up(again);
  }
  #receive(msg) {
    this.#seen = Date.now();
    if (msg.t === 'bye') { this.#finish('left'); return; }
    if (this.state === 'down') this.#arrive(true); // só tinha ficado quieto, por exemplo com o celular em outro aplicativo
    if (msg.t !== 'beat') this.#on.data(msg);
  }
  #beat() {
    const now = Date.now(), gap = now - this.#ticked;
    this.#ticked = now;
    if (gap > 3 * BEAT) this.#seen = now; // quem ficou parada foi esta página: dá tempo de os recados chegarem
    if (this.state === 'up') {
      this.send({ t: 'beat' });
      if (now - this.#seen > SILENCE) this.#lost();
    } else if (this.state === 'down' && now > this.deadline) this.#finish('lost');
  }
  #lost() {
    if (this.#closed || this.state !== 'up') return;
    this.state = 'down';
    this.deadline = Date.now() + PATIENCE;
    if (!this.hosting) { const old = this.#conn; this.#conn = null; old?.close(); this.#redial(); }
    this.#on.down();
  }
  #finish(why) {
    if (this.#closed || this.state === 'empty') return;
    const old = this.#conn;
    this.#conn = null;
    this.state = 'empty';
    if (this.hosting) { this.#key = null; old?.close(); } else this.close();
    this.#on.end(why);
  }
  /** O servidor derruba quem fica parado, e o celular corta a rede de quem troca de aplicativo: volta com o mesmo código. */
  #rejoin(ms) {
    setTimeout(() => { if (!this.#closed && this.#peer?.disconnected && !this.#peer.destroyed) this.#peer.reconnect(); }, ms);
  }
  #wake = () => { if (!document.hidden) { this.#rejoin(0); this.#relay?.wake(); this.#beat(); } };
}
