// O caminho reserva do multiplayer, para quando a rede de um dos dois não deixa os navegadores se ligarem direto.
//
// Os recados passam por servidores públicos de MQTT (um correio de mensagens curtas), como numa página comum, e por
// isso funcionam em qualquer rede. Usamos vários ao mesmo tempo: basta um que os dois alcancem. Ninguém no caminho
// consegue ler: tudo vai cifrado com uma chave que sai do código da sala, e esse código nunca é enviado.
//
// Esses servidores podem perder ou repetir um recado. Então cada pedaço é numerado, o outro lado confirma até onde
// recebeu, e o que não foi confirmado vai de novo. Para o net.js, um Wire parece uma ligação do PeerJS.

const BROKERS = [
  { url: 'wss://broker.emqx.io:8084/mqtt' },
  { url: 'wss://broker.hivemq.com:8884/mqtt' },
  { url: 'wss://public.cloud.shiftr.io', user: 'public', pass: 'public' }, // porta 443: a que quase nenhuma rede fecha
];
const ALIVE = 60;         // segundos sem recado até o servidor desistir de nós
const CHUNK = 24000;      // bytes de cada pedaço
const AGAIN = 1500;       // de quanto em quanto tempo se manda de novo o que não foi confirmado
const KNOCK = 700;        // de quanto em quanto tempo quem entra bate na porta
const AHEAD = 400;        // quantos pedaços fora de ordem se guardam
const ROOMFUL = 8;        // quantas ligações a sala atende ao mesmo tempo

const utf8 = new TextEncoder(), text = new TextDecoder();
const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const randomId = () => hex(crypto.getRandomValues(new Uint8Array(8)));

// ---------- MQTT 3.1.1, só o que usamos ----------
const str = (s) => { const b = utf8.encode(s); return join([b.length >> 8, b.length & 255], b); };
function packet(kind, ...parts) {
  const body = join(...parts), size = [];
  let n = body.length;
  do { size.push((n % 128) | (n > 127 ? 128 : 0)); n = Math.floor(n / 128); } while (n);
  return join([kind], size, body);
}
/** Separa os pacotes inteiros do que já chegou: { packets: [{ kind, body }], rest }. Um quadro pode trazer vários, ou só um pedaço. */
export function unpack(data) {
  const packets = [];
  for (;;) {
    let size = 0, k = 1, byte;
    do { byte = data[k]; if (byte === undefined || k > 4) return { packets, rest: data }; size += (byte & 127) * 128 ** (k - 1); k++; } while (byte & 128);
    if (data.length < k + size) return { packets, rest: data };
    packets.push({ kind: data[0] >> 4, flags: data[0] & 15, body: data.subarray(k, k + size) });
    data = data.subarray(k + size);
  }
}

/** Uma ligação com um dos servidores. Se cair, volta sozinha até close(). */
class Broker {
  #ws = null; #closed = false; #timer = 0; #ping = 0; #wait = 1000; #heard = 0;
  ready = false;
  constructor(where, topic, { open, message }) {
    Object.assign(this, { where, topic, onOpen: open, onMessage: message });
    this.#connect();
  }
  #connect() {
    if (this.#closed) return;
    let rest = new Uint8Array(0), ws;
    try { ws = this.#ws = new WebSocket(this.where.url, 'mqtt'); } catch { return; }
    ws.binaryType = 'arraybuffer';
    const { user, pass } = this.where, slow = setTimeout(() => ws.close(), 10000);
    ws.onopen = () => ws.send(packet(0x10, str('MQTT'), [4, user ? 0xC2 : 2, 0, ALIVE], str(`xa${randomId()}`), ...(user ? [str(user), str(pass)] : [])));
    ws.onmessage = ({ data }) => {
      if (!(data instanceof ArrayBuffer)) return;
      this.#heard = Date.now();
      const got = unpack(join(rest, new Uint8Array(data)));
      rest = got.rest;
      for (const { kind, flags, body } of got.packets) {
        if (kind === 2) { if (body[1]) ws.close(); else ws.send(packet(0x82, [0, 1], str(this.topic), [0])); } // aceitou: pede os recados da sala
        else if (kind === 9) {
          if (body[2] > 2) { ws.close(); continue; }
          clearTimeout(slow);
          this.ready = true;
          this.#wait = 1000;
          this.#ping = setInterval(() => this.check(), ALIVE * 400);
          this.onOpen();
        } else if (kind === 3) this.onMessage(body.slice(2 + (body[0] << 8) + body[1] + (flags & 6 ? 2 : 0)));
      }
    };
    ws.onclose = () => {
      clearTimeout(slow);
      clearInterval(this.#ping);
      this.ready = false;
      this.#timer = setTimeout(() => this.#connect(), this.#wait);
      this.#wait = Math.min(15000, this.#wait * 2);
    };
  }
  publish(topic, payload) { if (this.ready && this.#ws.readyState === 1) this.#ws.send(packet(0x30, str(topic), payload)); }
  /** O servidor ainda responde? Um celular que dormiu pode ficar com uma ligação morta sem saber. */
  check() {
    const ws = this.#ws, asked = Date.now();
    if (!this.ready || ws.readyState !== 1) return;
    ws.send(packet(0xC0));
    setTimeout(() => { if (ws === this.#ws && this.#heard < asked) { ws.onclose?.(); ws.onclose = ws.onmessage = null; ws.close(); } }, 4000);
  }
  /** A pessoa voltou para a página: sem esperar a próxima tentativa. */
  wake() {
    if (this.ready) { this.check(); return; }
    if (this.#closed || this.#ws?.readyState === 0) return;
    clearTimeout(this.#timer);
    this.#wait = 1000;
    this.#connect();
  }
  close() { this.#closed = true; this.#ws?.close(); clearTimeout(this.#timer); clearInterval(this.#ping); this.#ws && (this.#ws.onclose = null); }
}

// ---------- cifra e compressão ----------
/** A chave e o endereço da sala saem do código dela. O endereço não revela o código. */
async function secretsOf(code) {
  const base = await crypto.subtle.importKey('raw', utf8.encode(code), 'PBKDF2', false, ['deriveBits', 'deriveKey']);
  const from = (salt) => ({ name: 'PBKDF2', hash: 'SHA-256', salt: utf8.encode(`xadrez-arcano/${salt}`), iterations: 150000 });
  const [key, place] = await Promise.all([
    crypto.subtle.deriveKey(from('chave'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
    crypto.subtle.deriveBits(from('sala'), base, 128),
  ]);
  return { key, place: `xadrez-arcano/${hex(new Uint8Array(place))}` };
}
async function through(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }
/** O primeiro byte diz se o resto está comprimido: navegadores antigos não sabem comprimir. */
const squeeze = async (s) => { const raw = utf8.encode(s); return globalThis.CompressionStream && raw.length > 400 ? join([1], await through(raw, new CompressionStream('gzip'))) : join([0], raw); };
const expand = async (b) => text.decode(b[0] ? await through(b.subarray(1), new DecompressionStream('gzip')) : b.subarray(1));

// ---------- a ligação ----------
/** Uma ligação pelo caminho reserva, com os mesmos eventos da do PeerJS: 'data', 'close' e 'error'. */
export class Wire {
  #emit; #out = []; #next = 1; #heard = 0; #early = new Map(); #parts = []; #sending = Promise.resolve(); #reading = Promise.resolve(); #timer; #events = {};
  open = true;
  /** emit(head, bytes): manda um pedaço para o outro lado. gone(): a ligação acabou. */
  constructor(emit, gone = () => {}) {
    this.#emit = emit;
    this.gone = gone;
    this.#timer = setInterval(() => { for (const p of this.#out.slice(0, 20)) if (Date.now() - p.at >= AGAIN) this.#post(p); }, AGAIN / 3);
  }
  /** Ainda não chegou nada por aqui? */
  get idle() { return !this.#heard; }
  on(name, fn) { (this.#events[name] ??= []).push(fn); }
  #fire(name, value) { for (const fn of this.#events[name] ?? []) fn(value); }
  #post(p) { p.at = Date.now(); this.#emit({ k: 'd', n: p.n, end: p.end }, p.bytes); }

  /** Manda um texto. A ordem é sempre a de quem chamou. */
  send(s) {
    if (!this.open) return;
    if (s === '{"t":"beat"}' && this.#out.length) return; // há coisa sendo reenviada: ela já é o sinal de vida
    this.#sending = this.#sending.then(async () => {
      const bytes = await squeeze(s);
      for (let at = 0; at < bytes.length; at += CHUNK) {
        const p = { n: this.#next++, end: at + CHUNK >= bytes.length, bytes: bytes.subarray(at, at + CHUNK) };
        this.#out.push(p);
        this.#post(p);
      }
    }).catch(() => {});
  }
  /** Chegou um pedaço do outro lado. */
  take(head, bytes) {
    if (!this.open) return;
    if (head.k === 'a') this.#out = this.#out.filter((p) => p.n > head.n);
    else if (head.k === 'x') this.#end();
    else if (head.k === 'd') {
      if (head.n > this.#heard && head.n <= this.#heard + AHEAD) this.#early.set(head.n, { end: head.end, bytes });
      for (let p; (p = this.#early.get(this.#heard + 1));) {
        this.#early.delete(++this.#heard);
        this.#parts.push(p.bytes);
        if (!p.end) continue;
        const whole = join(...this.#parts);
        this.#parts = [];
        this.#reading = this.#reading.then(async () => { const s = await expand(whole); if (this.open) this.#fire('data', s); }).catch((e) => this.#fire('error', e));
      }
      this.#emit({ k: 'a', n: this.#heard });
    }
  }
  close() {
    if (!this.open) return;
    this.#sending.then(() => this.#emit({ k: 'x' }));
    this.#end();
  }
  #end() {
    if (!this.open) return;
    this.open = false;
    clearInterval(this.#timer);
    this.gone();
    this.#fire('close');
  }
}

/** Uma ponta do caminho reserva: a de quem criou a sala ou a de quem entra. */
export class Relay {
  #key; #place; #brokers = []; #id; #wires = new Map(); #seen = new Set(); #onWire; #closed = false; #closing = false; #up; #opened;
  constructor({ key, place }, { hosting, onWire = null }) {
    this.#key = key;
    this.#place = place;
    this.#id = hosting ? 'sala' : randomId();
    this.#onWire = onWire;
    this.#opened = new Promise((resolve) => { this.#up = resolve; });
    this.#brokers = BROKERS.map((b) => new Broker(b, `${place}/${this.#id}`, { open: () => this.#up(true), message: (m) => this.#receive(m) }));
  }
  /** Para quem criou a sala. onWire(wire): alguém bateu na porta. */
  static async host(code, onWire) { return new Relay(await secretsOf(code), { hosting: true, onWire }); }
  static async guest(code) { return new Relay(await secretsOf(code), { hosting: false }); }

  /** Algum servidor respondeu neste prazo? */
  ready(ms) { return Promise.race([this.#opened, new Promise((r) => setTimeout(() => r(false), ms))]); }

  async #emit(to, head, bytes = new Uint8Array(0)) {
    if (this.#closed) return;
    const iv = crypto.getRandomValues(new Uint8Array(12)), info = utf8.encode(JSON.stringify({ ...head, from: this.#id, to }));
    const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.#key, join([info.length >> 8, info.length & 255], info, bytes));
    for (const b of this.#brokers) b.publish(`${this.#place}/${to}`, join(iv, new Uint8Array(sealed)));
  }
  async #receive(data) {
    let head, bytes;
    const mark = hex(data.subarray(0, 12)); // o mesmo recado chega por mais de um servidor
    if (this.#closed || data.length < 30 || this.#seen.has(mark)) return;
    this.#seen.add(mark);
    if (this.#seen.size > 2000) this.#seen.delete(this.#seen.values().next().value);
    try {
      const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12) }, this.#key, data.subarray(12)));
      const size = (plain[0] << 8) + plain[1];
      head = JSON.parse(text.decode(plain.subarray(2, 2 + size)));
      bytes = plain.slice(2 + size);
    } catch { return; } // não é para nós
    if (head.to !== this.#id || typeof head.from !== 'string') return;
    if (head.k === 'k' && this.#onWire) { // batendo na porta: abre e responde
      if (!this.#wires.has(head.from)) {
        if (this.#wires.size >= ROOMFUL) [...this.#wires.values()].find((w) => w.idle)?.close(); // bateu e foi embora
        if (this.#wires.size >= ROOMFUL) return;
        this.#onWire(this.#wire(head.from));
      }
      this.#emit(head.from, { k: 'o' });
    } else if (head.k === 'o') this.answered?.();
    else if (!this.#wires.has(head.from)) { if (head.k === 'd') this.#emit(head.from, { k: 'x' }); } // uma ligação que já acabou
    else this.#wires.get(head.from).take(head, bytes);
  }
  #wire(to) {
    const wire = new Wire((head, bytes) => this.#emit(to, head, bytes), () => { if (this.#wires.get(to) === wire) this.#wires.delete(to); });
    this.#wires.set(to, wire);
    return wire;
  }
  /** Bate na porta da sala: a ligação, ou null se ninguém abrir a tempo. */
  async knock(ms) {
    const until = Date.now() + ms;
    if (!(await this.ready(ms))) return null;
    const answer = new Promise((resolve) => { this.answered = () => resolve(true); });
    while (Date.now() < until && !this.#closing) {
      this.#emit('sala', { k: 'k' });
      if (await Promise.race([answer, new Promise((r) => setTimeout(() => r(false), KNOCK))])) return this.#wire('sala');
    }
    return null;
  }
  wake() { for (const b of this.#brokers) b.wake(); }
  close() {
    if (this.#closing) return;
    this.#closing = true;
    for (const w of [...this.#wires.values()]) w.close();
    setTimeout(() => { this.#closed = true; for (const b of this.#brokers) b.close(); }, 300); // tempo de o aviso sair
  }
}
