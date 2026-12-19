// O adversário. Junta duas coisas que trabalham ao mesmo tempo:
//  - o Stockfish do nível escolhido, que pensa no melhor lance normal;
//  - o cérebro de poderes (brain.js), que vê se vale mais a pena usar um poder agora.

import { Engine } from './engine.js';
import { legalMoves, toUci, engineView, hideSecrets, lurks, other } from './rules.js';
import { powerActions, readyPowers } from './power-rules.js';
import { botOptions } from './draft.js';
import { turnBudget } from './clock.js';

const BRAIN_URL = new URL('./brain-worker.js', import.meta.url);
/** Celular, tablet ou computador com pouca memória (4 GB ou menos). */
const LIGHT = matchMedia('(pointer: coarse)').matches || navigator.deviceMemory <= 4;
/**
 * Quantos Stockfish auxiliares o cérebro usa: metade do processador, no máximo 6, para sobrar
 * folga. Cada um ocupa uns 130 MB, então em aparelhos leves são no máximo 2.
 */
const HELPERS = Math.max(1, Math.min(LIGHT ? 2 : 6, Math.floor((navigator.hardwareConcurrency || 4) / 2)));

export class Bot {
  #engine = null;
  #ready = null;   // promessa: Stockfish configurado para a partida atual
  #brain = null;   // Web Worker do cérebro, ligado só quando é preciso
  #request = 0;
  #waiting = null; // { id, resolve } do pedido em andamento

  /** Começa a carregar o Stockfish antes da hora, ainda no menu. */
  warmUp() {
    if (!this.#engine || this.#engine.failed) this.#engine = new Engine({ hash: LIGHT ? 16 : 32 });
    return this.#engine;
  }

  /** special: o bot tem poderes ou o modo é o Chaos ou o Draft. Numa partida comum, o cérebro só acorda se for preciso. */
  async prepare(level, special) {
    this.level = level;
    this.special = special;
    if (special) this.#wakeBrain(); else this.#sleepBrain();
    this.#ready = this.warmUp().configure(level);
    await this.#ready;
  }

  /** Escolhe o turno: { power: { id, path } | null, uci, gain }. left: o tempo que resta no relógio dele, em ms. */
  async choose(state, past, left = Infinity) {
    const st = hideSecrets(state, state.turn), legal = legalMoves(st), view = engineView(st, { legal });
    const anyMove = () => toUci(legal[Math.floor(Math.random() * legal.length)]);
    if (!legal.length) { // só um poder salva o rei dele
      const plan = await this.#askBrain({ type: 'think', state: st, past: [st] }, turnBudget(left));
      if (plan?.power) return plan;
      const [id, a] = readyPowers(st).flatMap((x) => powerActions(st, x).map((y) => [x, y]))[0];
      return { power: { id, path: a.path }, uci: null, gain: 0 };
    }
    if (Math.random() < (this.level.engine.blunder ?? 0)) return { power: null, uci: anyMove(), gain: 0 };

    const budget = turnBudget(left);
    const go = this.level.engine.go.replace(/movetime (\d+)/, (_, ms) => `movetime ${Math.round(Math.min(ms, budget * 0.7))}`);
    const base = this.#normalMove(view, go);
    // a repetição só olha para trás até a última captura ou lance de peão
    const seen = () => past.slice(-st.half - 1).map((h) => hideSecrets(h, st.turn));
    const plan = this.#needsBrain(st, view) && await this.#askBrain({ type: 'think', state: st, past: seen() }, budget, base);
    return plan?.power || plan?.uci ? plan : { power: null, uci: (await base) ?? anyMove(), gain: 0 };
  }

  /** Modo Draft: com qual dos poderes sorteados ele fica. Gasta no máximo um terço do tempo do turno. */
  async draft(state, left = Infinity) {
    const ids = botOptions(state.offer.ids);
    const id = await this.#askBrain({ type: 'draft', state: hideSecrets(state, state.turn) }, Math.min(turnBudget(left), this.level.mind.time) / 3);
    return ids.includes(id) ? id : ids[Math.floor(Math.random() * ids.length)];
  }

  /** Para de pensar (o jogador desistiu ou saiu). */
  stop() {
    this.#engine?.stop();
    this.#brain?.postMessage({ type: 'cancel' });
  }

  /** Lance normal escolhido pelo Stockfish do nível; null se ele falhar ou não entender a posição. */
  async #normalMove(view, go, retry = true) {
    try {
      await this.#ready;
      const uci = view.fen && await this.warmUp().bestMove(view.fen, go, view.moves);
      return view.moves.includes(uci) ? uci : null;
    } catch {
      // o motor caiu, ou o celular ficou bloqueado no meio da conta: religa e tenta mais uma vez
      this.#engine.stop();
      this.#ready = this.warmUp().configure(this.level);
      this.#ready.catch(() => {});
      return retry ? this.#normalMove(view, go, false) : null;
    }
  }

  /** Há um efeito que o Stockfish não entende, um poder para o bot usar ou um seu com que ele deva se preocupar? */
  #needsBrain(st, view) {
    if (view.odd.length || lurks(st)) return true;
    const foe = other(st.turn), left = (color) => st.powers[color].some((p) => !p.used);
    const wary = this.level.mind.guard && (left(foe) || st.vengeances.some((v) => v.color === foe));
    return this.special && (left(st.turn) || wary);
  }

  #wakeBrain() {
    if (this.#brain) return;
    this.#brain = new Worker(BRAIN_URL, { type: 'module' });
    this.#brain.onmessage = ({ data }) => { if (data.id === this.#waiting?.id) this.#answer(data.plan); };
    this.#brain.onerror = () => this.#sleepBrain(); // deu erro: joga o lance normal e religa no próximo turno
    this.#brain.postMessage({ type: 'wake', helpers: HELPERS });
  }
  /** Desliga o cérebro e libera a memória dos Stockfish auxiliares. */
  #sleepBrain() { this.#brain?.terminate(); this.#brain = null; this.#answer(null); }
  #answer(plan) { this.#waiting?.resolve(plan); this.#waiting = null; }

  /** Faz um pedido ao cérebro: { type, state, ... }. budget: prazo em ms; base: promessa do lance normal. */
  #askBrain(message, budget, base = Promise.resolve(null)) {
    this.#wakeBrain();
    const id = ++this.#request, mind = { ...this.level.mind, time: Math.min(this.level.mind.time, budget) };
    return new Promise((resolve) => {
      this.#answer(null);
      this.#waiting = { id, resolve };
      this.#brain.postMessage({ ...message, id, mind });
      base.then((uci) => {
        this.#brain?.postMessage({ type: 'base', id, uci });
        // se o cérebro travar, o bot joga o lance normal em vez de deixar você esperando
        setTimeout(() => { if (this.#waiting?.id === id) this.#answer(null); }, mind.time + Math.min(4000, budget * 2));
      });
    });
  }
}
