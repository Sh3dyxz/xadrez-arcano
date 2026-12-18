// O "cérebro de poderes" do bot.
//
// O Stockfish joga xadrez como ninguém, mas não sabe que poderes existem. Este módulo
// imagina cada coisa que o bot poderia fazer agora (lances normais, poderes e combinações
// de poder livre + lance), monta o tabuleiro que resultaria e pergunta ao Stockfish
// quanto vale cada um. Também imagina os poderes que VOCÊ poderia usar em resposta.
//
// Um poder só é usado se o ganho passar do "preço" dele: quanto se espera ganhar
// guardando-o para um momento melhor. Esses preços foram medidos em partidas de treino
// (ver power-values.js).

import {
  legalMoves, play, endTurn, inCheck, gameResult, toUci, toFen, sqIdx, engineView, armyExcess,
} from './rules.js';
import { powerActions, LOCKED_TURNS } from './power-rules.js';
import { getPower } from './powers.js';
import { holdValue, soft } from './power-values.js';
import { MATE } from './engine.js';

/** Poderes que a cor da vez pode usar agora (sem olhar se há alvo). */
export const readyPowers = (st) => (st.powerThisTurn || st.turnsDone[st.turn] < LOCKED_TURNS ? []
  : st.powers[st.turn].filter((p) => !p.used).map((p) => p.id));

const hasEffects = (st) => st.walls.length > 0 || st.board.some((p) => p && (p.shield || p.trench || p.frozen));
/** Algum efeito ainda vai valer depois do lance atual? */
const lasts = (st) => st.walls.some((w) => w.until > st.turnNo) || st.board.some((p) => p?.trench > st.turnNo);
const best = (list) => list.reduce((a, b) => (b > a ? b : a), -Infinity);
/** Com o melhor lance da lista (o primeiro), leva mate à força? */
const hopeless = (moves) => moves[0].value < -MATE / 2;

export class Brain {
  constructor(pool) {
    this.pool = pool;
    this.trim = pool.size >= 5 ? 0 : pool.size >= 3 ? 1 : 2; // menos profundidade em máquinas mais fracas
    this.begin();
  }

  /** Começa a pensar num turno novo, com ms de prazo. */
  begin(ms = Infinity) {
    this.deadline = performance.now() + ms;
    this.notes = new Map(); // posições já avaliadas neste turno
    this.pool.forget();
  }
  get late() { return performance.now() > this.deadline; }
  /** O jogador saiu: larga o que estiver na fila. */
  cancel() { this.deadline = 0; this.pool.drop(); }

  // ---------- avaliar ----------
  /** Nota de uma posição para quem está na vez: { cp, pv }, ou null se o tempo acabou. */
  async evaluate(st, depth, solid = false) {
    let view = null;
    if (hasEffects(st) || armyExcess(st.board, 'w') > 0 || armyExcess(st.board, 'b') > 0) {
      const legal = legalMoves(st);
      if (!legal.length) return { cp: inCheck(st) || inCheck(endTurn(st), st.turn) ? -MATE : 0, pv: [] };
      view = engineView(st, { legal, solid });
      if (!view.fen) return null;
    }
    const fen = view?.fen ?? toFen(st), only = !view || view.exact ? [] : view.moves;
    const key = `${fen} ${depth} ${only}`;
    if (!this.notes.has(key)) this.notes.set(key, this.pool.analyse(fen, `depth ${depth}`, only, this.deadline));
    const r = await this.notes.get(key);
    const sure = r && Math.abs(r.cp) > MATE / 2; // mate é mate, sem desconto
    return r && { cp: r.cp + (sure ? 0 : view?.bias ?? 0), pv: r.pv };
  }

  /**
   * Nota de uma posição em que a muralha ou a trincheira ainda vai durar. O Stockfish só
   * respeita o efeito no lance imediato; por isso abrimos os próximos lances um a um,
   * com o efeito valendo, e só então pedimos a nota.
   */
  async unfold(st, depth, widths = [4, 3]) {
    if (!widths.length || !lasts(st)) return this.evaluate(st, depth);
    const top = (await this.rank(st, 4)).slice(0, widths[0]);
    if (!top.length) return this.evaluate(st, depth);
    const notes = await Promise.all(top.map((o) => this.unfold(o.state, depth, widths.slice(1))));
    // cada lance aberto aqui deixa um mate a nosso favor um lance mais longe
    const values = notes.filter(Boolean).map((r) => (r.cp < -MATE / 2 ? -r.cp - 1 : -r.cp));
    return values.length ? { cp: best(values), pv: [] } : null;
  }

  // ---------- listar o que dá para fazer ----------
  /** Lances normais de quem está na vez, do melhor para o pior: [{ uci, move, state, value, pv }]. */
  async rank(st, depth) {
    const list = await Promise.all(legalMoves(st).map(async (move) => {
      const state = play(st, move), r = await this.evaluate(state, depth);
      return r && { uci: toUci(move), move, state, value: -r.cp, pv: r.pv };
    }));
    return list.filter(Boolean).sort((a, b) => b.value - a.value);
  }

  /** Usos de poderes que vale a pena examinar, com uma nota rápida: [{ id, path, uci, state, value }]. */
  async survey(st, depth, normal, ids = readyPowers(st)) {
    const found = ids.flatMap((id) => (getPower(id).free ? freeUses(st, id, normal) : spendingUses(st, id)));
    await Promise.all(found.map(async (o) => {
      // a muralha também serve para cortar linhas mais adiante: olhamos das duas formas
      const rs = await Promise.all([this.evaluate(o.state, depth), o.id === 'muralha' ? this.evaluate(o.state, depth, true) : null]);
      o.value = best(rs.filter(Boolean).map((r) => -r.cp));
    }));
    return found.filter((o) => o.value > -Infinity).sort((a, b) => b.value - a.value);
  }

  /** Confere a nota de uma opção com mais calma. */
  async verify(o, depth) {
    const r = await (lasts(o.state) ? this.unfold(o.state, Math.max(3, depth - 3)) : this.evaluate(o.state, depth));
    return r && { ...o, value: -r.cp, pv: r.pv };
  }

  // ---------- decidir ----------
  /**
   * Quanto a mais o adversário (que está na vez em st) conseguiria usando um poder agora,
   * em vez do melhor lance normal dele. 0 = nenhum poder dele assusta.
   */
  async threat(st, depth) {
    const ids = readyPowers(st);
    if (!ids.length) return 0;
    const normal = await this.rank(st, depth);
    if (!normal.length) return 0;
    const net = (o) => soft(o.value) - holdValue(o.id, st.turnsDone[st.turn], normal[0].value);
    const scary = (await this.survey(st, depth, normal, ids)).sort((a, b) => net(b) - net(a)).slice(0, 3);
    if (!scary.length || net(scary[0]) <= soft(normal[0].value)) return 0;
    const sure = async (list) => (await Promise.all(list.map((o) => this.verify(o, depth + 3)))).filter(Boolean);
    const [plain, powers] = await Promise.all([sure(normal.slice(0, 2)), sure(scary)]);
    return plain.length && powers.length ? Math.max(0, best(powers.map(net)) - best(plain.map((o) => soft(o.value)))) : 0;
  }

  /**
   * Decide o turno. Retorna { power: { id, path } | null, uci, gain, before, after }, em que
   * before e after são as notas do melhor lance normal e do poder escolhido.
   *   mind: até onde o bot enxerga neste nível (ver levels.js)
   *   past: posições da partida até aqui, para não empatar por repetição sem querer
   *   base: promessa com o lance normal escolhido pelo Stockfish do nível
   */
  async think(st, { mind, past = [st], base = null }) {
    const t0 = performance.now();
    this.begin(mind.time);
    const plan = await this.#choose(st, mind, past, base).catch((e) => { if (mind.strict) throw e; return null; });
    // máquina lenta: da próxima vez olha um pouco menos fundo; rápida: volta ao normal
    if (this.late && this.deadline > 0) this.trim++;
    else if (this.trim > 0 && performance.now() - t0 < mind.time * 0.3) this.trim--;
    return plan ?? { power: null, uci: await base, gain: 0 };
  }

  async #choose(st, mind, past, base) {
    const shallow = Math.max(2, mind.shallow - this.trim), deep = Math.max(3, mind.deep - this.trim);
    const ids = Math.random() < mind.notice ? readyPowers(st) : [];

    // 1. olhada rápida em tudo
    const normal = await this.rank(st, shallow);
    if (this.late || !normal.length) return null;
    let lost = hopeless(normal); // se todo lance normal leva mate, não há por que guardar poder nenhum
    const price = (o) => (o.id && !lost ? holdValue(o.id, st.turnsDone[st.turn], normal[0].value) * (mind.price ?? 1) : 0);
    const score = (o) => soft(o.value) - price(o) - (o.risk ?? 0);
    const byScore = (a, b) => score(b) - score(a);
    const quick = (await this.survey(st, shallow, normal, ids)).sort(byScore);
    if (this.late) return null;

    // 2. confere de perto os melhores lances normais e os poderes que parecem compensar
    const uci = await base;
    const bar = score(normal[0]) - 60, count = {};
    const promising = quick.filter((o) => score(o) > bar && (count[o.id] = (count[o.id] ?? 0) + 1) <= 3).slice(0, 8);
    const verified = async (list) => (await Promise.all(list.map((o) => this.verify(o, deep)))).filter(Boolean);
    const [plain, spent] = await Promise.all([verified(normal.filter((o, i) => i < 4 || o.uci === uci)), verified(promising)]);
    // pensando mais fundo, a melhor resposta do adversário pode ser outra: refaz os poderes livres
    const free = await this.survey(st, deep, plain, ids.filter((id) => getPower(id).free));
    if (this.late || !plain.length) return null;
    for (const o of plain) {
      const end = past.length > 8 && gameResult(o.state, [...past, o.state]);
      if (end && end !== 'checkmate') { o.value = 0; o.draw = true; }
    }

    // 3. como o adversário responderia com os poderes dele?
    plain.sort(byScore);
    lost = hopeless(plain);
    const slack = mind.guard ? 80 : 0; // com o seu contra-ataque na conta, a ordem ainda pode mudar
    const uses = [...spent, ...free].sort(byScore).filter((o) => score(o) > score(plain[0]) - slack).slice(0, 5);
    const moves = plain.filter((o, i) => i < 3 || o.uci === uci);
    if (mind.guard && !this.late) {
      await Promise.all([...moves, ...uses].map(async (o) => { o.risk = await this.threat(o.state, Math.max(2, shallow - 1)); }));
    }

    // 4. tira-teima: entre tantas opções, alguma sempre parece boa só por erro de conta.
    //    Antes de gastar um poder, compara de novo, mais fundo, com os melhores lances normais
    let rivals = moves.sort(byScore), shots = uses.sort(byScore);
    const worthIt = () => shots.length > 0 && (hopeless(rivals)
      ? shots[0].value > rivals[0].value // perdido: vale qualquer coisa que adie o mate
      : score(shots[0]) > score(rivals[0]) + mind.margin);
    if (mind.recheck && worthIt()) {
      const again = async (list) => (await Promise.all(list.map((o) => (o.draw ? o : this.verify(o, deep + mind.recheck)))))
        .filter(Boolean).sort(byScore);
      [rivals, shots] = await Promise.all([again(rivals.filter((o, i) => i < 2 || o.uci === uci)), again(shots.slice(0, 2))]);
      if (!rivals.length) return null;
    }

    // 5. decide: o poder precisa ganhar mais do que custa; na dúvida, guarda
    const top = rivals[0];
    if (worthIt()) {
      const { id, path, uci: move, value } = shots[0];
      return { power: { id, path }, uci: move, gain: Math.round(soft(value) - soft(top.value)), before: top.value, after: value };
    }
    const chosen = rivals.find((o) => o.uci === uci);
    // o lance do Stockfish do nível vale, a não ser que caia num poder seu ou empate sem querer
    const trap = chosen && (chosen.risk > 50 || chosen.draw) && score(top) - score(chosen) > 50;
    return { power: null, uci: trap ? top.uci : uci ?? top.uci, gain: 0 };
  }
}

/** Poder que gasta o turno: todas as formas de usar, sem repetir as que dão no mesmo. */
function spendingUses(st, id) {
  const seen = new Set();
  return powerActions(st, id).flatMap((a) => {
    const key = toFen(a.state) + a.state.walls.map((w) => w.sq);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ id, path: a.path, uci: null, state: a.state }];
  });
}

/**
 * Poder livre + lance. Proteger uma peça ou congelar outra só muda algo se impedir a
 * melhor resposta do adversário; então partimos dela em vez de testar tudo com tudo.
 */
function freeUses(st, id, normal) {
  const out = [];
  for (const a of powerActions(st, id)) {
    const target = a.path[0];
    const useful = normal.filter((o) => stops(id, target, o));
    if (!useful.length) continue;
    const allowed = new Set(legalMoves(a.state).map(toUci));
    for (const o of useful) if (allowed.has(o.uci)) out.push({ id, path: a.path, uci: o.uci, state: play(a.state, o.move) });
  }
  return out;
}
function stops(id, target, { move, pv }) {
  const from = (uci) => sqIdx(uci.slice(0, 2)), to = (uci) => sqIdx(uci.slice(2, 4));
  if (!pv[0]) return false;
  if (id === 'congelar') return from(pv[0]) === target;
  const sq = target === move.from ? move.to : target; // onde a peça protegida vai estar
  return to(pv[0]) === sq || (id === 'trincheira' && !!pv[2] && from(pv[1]) !== sq && to(pv[2]) === sq);
}
