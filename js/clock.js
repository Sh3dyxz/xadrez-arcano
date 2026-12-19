// O relógio da partida: cada lado tem o seu tempo, e só corre o de quem está na vez.
// Aqui ficam só as contas; quem desenha, e decide quando ele anda, é o main.js.

/** Os tempos da tela "Nova partida", em minutos para cada lado. 0 = sem tempo. */
export const TIMES = [0, 10, 3, 1];

export class Clock {
  #left; #running = null; #since = 0; #now;

  /** left: { w, b }, o tempo que resta para cada lado, em ms. */
  constructor(minutes, left = { w: minutes * 60000, b: minutes * 60000 }, now = () => performance.now()) {
    this.minutes = minutes;
    this.#left = { w: left.w, b: left.b };
    this.#now = now;
  }

  /** Quanto tempo resta agora, em ms. Nunca menos que zero. */
  read(color) { return Math.max(0, this.#left[color] - (this.#running === color ? this.#now() - this.#since : 0)); }

  /** Faz andar o tempo deste lado e parar o do outro; null para os dois. */
  run(color) {
    if (color === this.#running) return;
    if (this.#running) this.#left[this.#running] = this.read(this.#running);
    this.#running = color;
    this.#since = this.#now();
  }
  get running() { return this.#running; }

  /** Está acabando? Um sexto do tempo da partida, no máximo 30 segundos. */
  isLow(color) { return this.read(color) <= Math.min(30000, this.minutes * 10000); }

  /** Para guardar na partida salva. */
  save() { return { minutes: this.minutes, left: { w: this.read('w'), b: this.read('b') } }; }
}

/** 600000 → "10:00". Nos últimos 10 segundos mostra também os décimos: "0:09,4". */
export function clockText(ms) {
  if (ms > 0 && ms <= 9900) { const t = Math.ceil(ms / 100); return `0:0${Math.floor(t / 10)},${t % 10}`; }
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Quanto o bot pode gastar neste turno, em ms. Usa sempre uma fração do que resta: assim ele acelera
 * junto com o relógio, e o tempo dura a partida toda. Sem relógio, não há limite.
 */
export const turnBudget = (left = Infinity) => Math.max(40, left / 25);
