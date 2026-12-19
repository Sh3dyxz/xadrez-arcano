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
  legalMoves, hasMoves, play, endTurn, inCheck, gameResult, positionKey, toUci, toFen, sqIdx, step, forward, other,
  engineView, isPlain, lurks, isAttacked, camelChecks, unarmed, travels, landing, ICE_TURNS,
} from './rules.js';
import { powerActions, readyPowers } from './power-rules.js';
import { getPower } from './powers.js';
import { holdValue, soft, draftValue } from './power-values.js';
import { turnsLeft, botOptions } from './draft.js';
import { MATE } from './engine.js';


/** Quanto vale, para quem está na vez, guardar este poder para depois. cp: nota da posição. */
export function priceOf(st, id, cp) {
  const turns = st.turnsDone[st.turn];
  return st.draft ? draftValue(id, turns, turnsLeft(st, st.turn) - 1, cp) : holdValue(id, turns, cp);
}

/** Algum efeito ainda vai valer depois do lance atual? */
const lasts = (st) => st.walls.some((w) => w.until > st.turnNo) || st.board.some((p) => p?.trench > st.turnNo) || lurks(st);
/** Poderes sem efeito imediato: não adianta o bot tentar se desviar deles um lance antes. */
const SLOW = ['vinganca', 'veterano', 'bomba', 'divisao', 'portal', 'proibicao', 'marca'];
/** Servem só para impedir o adversário de usar um poder. */
const COUNTERS = ['proibicao', 'marca'];
/** Estes dois são lentos, mas às vezes dão xeque na hora. */
const checks = (st, id) => ['veterano', 'divisao'].includes(id) && powerActions(st, id).some((a) => inCheck(a.state));

/**
 * Modo Draft: quanto o ganho do poder precisa passar do melhor lance normal, pelos turnos que faltam para ele
 * se perder (o atual conta). Negativo: o bot aceita perder até isso, em centésimos de peão, para não desperdiçá-lo.
 */
const RUSH = { 1: -60, 2: 10, 3: 35 };
const WORTH = { q: 9, r: 5, b: 3, n: 3, p: 1, k: 0 };

const best = (list) => list.reduce((a, b) => (b > a ? b : a), -Infinity);
/** A nota de uma posição vista por quem jogou o lance até ela (um mate fica um lance mais longe). */
const flip = (cp) => (cp < -MATE / 2 ? -cp - 1 : -cp);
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
  async #ask(fen, depth, only = [], bias = 0) {
    const key = `${fen} ${depth} ${only}`;
    if (!this.notes.has(key)) this.notes.set(key, this.pool.analyse(fen, `depth ${depth}`, only, this.deadline));
    const r = await this.notes.get(key);
    const sure = r && Math.abs(r.cp) > MATE / 2; // mate é mate, sem desconto
    return r && { cp: r.cp + (sure ? 0 : bias), pv: r.pv };
  }

  /**
   * Nota de uma posição para quem está na vez: { cp, pv }, ou null se o tempo acabou. Os lances que
   * o Stockfish não conhece (portal, peão veterano...) são jogados e avaliados um a um.
   *   legal: se vier, só esses lances contam
   *   nest:  quantas vezes um lance desses pode levar a outro
   */
  async evaluate(st, depth, { solid = false, legal = null, nest = 2 } = {}) {
    if (this.late) return null;
    const leaps = nest ? camelChecks(st).map(toUci) : [];
    if (!legal && !leaps.length && isPlain(st) && (!inCheck(st) || hasMoves(st))) return this.#ask(toFen(st), depth);
    legal ??= legalMoves(st);
    if (!legal.length) {
      if (!inCheck(st) && !inCheck(endTurn(st), st.turn)) return { cp: 0, pv: [] };
      // parece mate, mas um poder ainda pode salvar o rei: vale a melhor dessas saídas
      const outs = await Promise.all(escapes(st).map(async ({ state }) => {
        const r = await this.evaluate(state, Math.max(1, depth - 1), { nest: 1 });
        return r && (state.turn === st.turn ? r.cp : flip(r.cp));
      }));
      const known = outs.filter((cp) => cp !== null);
      return outs.length && !known.length ? null : { cp: Math.max(-MATE, best(known)), pv: [] };
    }
    const view = engineView(st, { legal, solid });
    const odd = nest ? view.odd.filter((m) => !view.fen || m.capSq != null || travels(st, m)) : [];
    odd.push(...legal.filter((m) => leaps.includes(toUci(m)) && !odd.includes(m)));
    const notes = await Promise.all([
      view.fen && this.#ask(view.fen, depth, view.exact ? [] : view.moves, view.bias),
      ...odd.map(async (m) => {
        const r = await this.evaluate(play(st, m), Math.max(1, depth - 1), { nest: nest - 1 });
        return r && { cp: flip(r.cp), pv: [toUci(m), ...r.pv] };
      }),
    ]);
    return notes.reduce((a, b) => (b && (!a || b.cp > a.cp) ? b : a), null);
  }

  /**
   * Nota de uma posição em que um efeito ainda vai durar (muralha, trincheira, gelo, um portal ao
   * alcance de alguém...). O Stockfish só respeita o efeito no lance imediato; por isso abrimos os
   * próximos lances um a um, com o efeito valendo, e só então pedimos a nota. Um portal se fecha assim
   * que alguém passa por ele: para ele, basta abrir um lance.
   */
  async unfold(st, depth, widths = lasts({ ...st, portals: [] }) ? [4, 3] : [4]) {
    if (!widths.length || !lasts(st)) return this.evaluate(st, depth);
    const top = (await this.rank(st, Math.max(2, 4 - this.trim))).slice(0, widths[0]);
    if (!top.length) return this.evaluate(st, depth);
    const notes = await Promise.all(top.map((o) => this.unfold(o.state, depth, widths.slice(1))));
    const values = notes.filter(Boolean).map((r) => flip(r.cp));
    return values.length ? { cp: best(values), pv: [] } : null;
  }

  // ---------- listar o que dá para fazer ----------
  /** Lances normais de quem está na vez, do melhor para o pior: [{ uci, move, state, value, pv }]. */
  async rank(st, depth) {
    const list = await Promise.all((this.late ? [] : legalMoves(st)).map(async (move) => {
      const state = play(st, move), r = await this.evaluate(state, depth, { nest: 1 });
      return r && { uci: toUci(move), move, state, value: -r.cp, pv: r.pv };
    }));
    return list.filter(Boolean).sort((a, b) => b.value - a.value);
  }

  /** Usos de poderes que vale a pena examinar, com uma nota rápida: [{ id, path, uci, state, value }]. */
  async survey(st, depth, normal, ids = readyPowers(st), hasty = false) {
    const found = (await Promise.all(ids.map((id) => (id === 'empurrao' ? this.#pushUses(st, depth)
      : [...this.#uses(st, id, normal, hasty), ...(hasty ? hastyUses(st, id, normal) : [])])))).flat();
    await Promise.all(found.map(async (o) => { o.value = await this.#glance(o, depth); }));
    return found.filter((o) => o.value > -Infinity).sort((a, b) => b.value - a.value);
  }
  #uses(st, id, normal, hasty) {
    if (COUNTERS.includes(id)) return []; // dependem das ameaças do adversário: ver #choose
    if (id === 'portal') return [];       // o efeito demora demais para o bot saber quanto vale
    if (id === 'vinganca') return this.#vengeanceUses(st, normal);
    if (id === 'coroacao') return crownUses(st);
    if (getPower(id).free) return freeUses(st, id, normal);
    const uses = spendingUses(st, id);
    // o veterano só ameaça algo na hora se já houver uma peça inimiga (ou o rei) na frente dele
    return id !== 'veterano' || hasty ? uses : uses.filter(({ path: [i] }) => {
      const ahead = st.board[step(i, 0, forward(st.turn))];
      return ahead && ahead.color !== st.turn;
    });
  }
  /** Empurrão: um peão inimigo volta e o bot ainda joga. Para cada peão que pode ser empurrado, o Stockfish diz o melhor lance depois disso. */
  async #pushUses(st, depth) {
    const found = await Promise.all(powerActions(st, 'empurrao').map(async ({ path, state }) => {
      const r = await this.evaluate(state, depth + 1), move = r && legalMoves(state).find((m) => toUci(m) === r.pv[0]);
      return move && { id: 'empurrao', path, uci: toUci(move), move, between: state, state: play(state, move) };
    }));
    return found.filter(Boolean);
  }
  async #glance(o, depth) {
    if (o.judge || o.id === 'veterano') return (await this.verify(o, depth))?.value ?? -Infinity;
    // a muralha também serve para cortar linhas mais adiante: olhamos das duas formas
    const rs = await Promise.all([this.evaluate(o.state, depth), o.id === 'muralha' ? this.evaluate(o.state, depth, { solid: true }) : null]);
    return best(rs.filter(Boolean).map((r) => -r.cp));
  }

  /**
   * Vingança: só interessa se a melhor resposta do adversário for capturar uma peça. Como ele não sabe
   * qual está marcada, a nota fica no meio do caminho entre ele cair na armadilha e escapar dela.
   */
  #vengeanceUses(st, normal) {
    const actions = powerActions(st, 'vinganca');
    return normal.slice(0, 3).flatMap((o) => {
      const reply = legalMoves(o.state).find((m) => toUci(m) === o.pv[0]);
      if (reply?.capSq == null || o.state.board[reply.from].type === 'k') return [];
      const target = reply.capSq === landing(st, o.move) ? o.move.from : reply.capSq;
      const a = actions.find((x) => x.path[0] === target);
      if (!a) return [];
      const state = play(a.state, o.move), caught = play(state, reply);
      const others = legalMoves(state).filter((m) => m.capSq !== reply.capSq);
      const judge = async (depth) => {
        const [hit, dodge] = await Promise.all([
          this.unfold(caught, Math.max(3, depth - 3)), others.length ? this.evaluate(state, depth, { legal: others }) : null,
        ]);
        return hit && { cp: -(hit.cp + Math.min(hit.cp, dodge ? -dodge.cp : Infinity)) / 2, pv: o.pv };
      };
      return [{ id: 'vinganca', path: a.path, uci: o.uci, move: o.move, state, judge }];
    });
  }

  /** Confere a nota de uma opção com mais calma. */
  async verify(o, depth) {
    const r = await (o.judge?.(depth) ?? (lasts(o.state) ? this.unfold(o.state, Math.max(3, depth - 3)) : this.evaluate(o.state, depth)));
    return r && { ...o, value: -r.cp, pv: r.pv };
  }

  // ---------- os perigos ----------
  /**
   * O poder mais perigoso que o adversário (que está na vez em st) pode usar agora e quanto ele
   * ganharia a mais do que com o melhor lance normal: { cost, use }. cost 0 = nada assusta.
   */
  async threat(st, depth) {
    const none = { cost: 0, use: null }, ids = readyPowers(st).filter((id) => !SLOW.includes(id) || checks(st, id));
    if (!ids.length) return none;
    const normal = await this.rank(st, depth);
    if (!normal.length) return none;
    const net = (o) => soft(o.value) - priceOf(st, o.id, normal[0].value);
    const scary = (await this.survey(st, depth, normal, ids)).sort((a, b) => net(b) - net(a)).slice(0, 3);
    if (!scary.length || net(scary[0]) <= soft(normal[0].value)) return none;
    const sure = async (list) => (await Promise.all(list.map((o) => this.verify(o, depth + 3)))).filter(Boolean);
    const [plain, powers] = await Promise.all([sure(normal.slice(0, 2)), sure(scary)]);
    if (!plain.length || !powers.length) return none;
    const use = powers.reduce((a, b) => (net(b) > net(a) ? b : a));
    return { cost: Math.max(0, net(use) - best(plain.map((o) => soft(o.value)))), use };
  }

  /**
   * O adversário tem uma Vingança ativa, e o bot não sabe em qual peça. Quanto ele arrisca, em média,
   * se esta opção captura alguma coisa: a peça dele ficaria congelada por alguns turnos.
   */
  async ambush(st, o, depth) {
    const i = taker(st, o), piece = o.state.board[i]; // sem peça ali, era um peão com bomba que explodiu ao capturar
    if (!piece || piece.type === 'k' || !st.vengeances.some((v) => v.color !== st.turn)) return 0;
    const options = new Set(legalMoves(st).map((m) => m.capSq).filter((x) => x != null)); // peças que ele pode capturar agora
    const board = o.state.board.slice();
    board[i] = { ...piece, frozen: st.turnNo + 2 * ICE_TURNS };
    const r = await this.unfold({ ...o.state, board }, depth);
    return r ? Math.max(0, soft(o.value) - soft(-r.cp)) / (options.size + 1) : 0;
  }

  /** Anota na opção o que ela arrisca (risk) e o poder que mais assusta (scare). */
  async #weigh(st, o, depth) {
    const [{ cost, use }, ambush] = await Promise.all([this.threat(o.state, depth), this.ambush(st, o, depth)]);
    o.risk = cost + ambush;
    o.scare = use;
  }

  /** Quanto o gelo, a Coroação, os portais, os veteranos e os xeques do Cavalo Camelo mudam a nota deste lance em relação ao que o Stockfish sozinho acharia. */
  async #surprise(o, depth) {
    if (isPlain(o.state) && !lurks(o.state) && !camelChecks(o.state).length) return 0;
    const board = o.state.board.map((p) => p && { ...p, frozen: undefined, crown: undefined, veteran: undefined });
    const r = await this.evaluate({ ...unarmed(o.state), board, portals: [] }, depth, { nest: 0 });
    return r ? o.value + r.cp : 0;
  }

  // ---------- decidir ----------
  /**
   * Decide o turno. Retorna { power: { id, path } | null, uci, gain, before, after }, em que
   * before e after são as notas do melhor lance normal e do poder escolhido.
   *   mind: até onde o bot enxerga neste nível (ver levels.js)
   *   past: posições da partida até aqui, para não empatar por repetição sem querer
   *   base: promessa com o lance normal escolhido pelo Stockfish do nível (null se ele não souber)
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

  /**
   * Modo Draft: com qual dos poderes oferecidos ficar? Cada um vale o que renderia usado agora ou o que se
   * espera ganhar com ele nos 2 turnos seguintes, o que for maior. Um bot distraído escolhe sem olhar.
   */
  async draft(st, { mind }) {
    const ids = botOptions(st.offer.ids), us = st.turn;
    if (Math.random() >= mind.notice) return ids[Math.floor(Math.random() * ids.length)];
    this.begin(mind.time);
    const shallow = Math.max(2, mind.shallow - this.trim), deep = Math.max(3, mind.deep - this.trim);
    const top = (list) => best(list.filter(Boolean).map((o) => soft(o.value)));
    const look = (list) => Promise.all(list.map((o) => this.verify(o, deep)));
    const normal = await this.rank(st, shallow), plain = top(await look(normal.slice(0, 2)));
    const worth = await Promise.all(ids.map(async (id) => {
      if (COUNTERS.includes(id) && !mind.guard) return 0; // ele nem pensa nos seus poderes
      const hold = priceOf(st, id, normal[0]?.value);
      const uses = this.late ? [] : await this.survey({ ...st, powers: { ...st.powers, [us]: [{ id, used: false }] } }, shallow, normal, [id]);
      // só de ter o Cavalo Camelo, um cavalo já pode dar xeque sem gastar o poder
      if (id === 'camelo' && !this.late) uses.push(...(await this.rank({ ...st, powers: { ...st.powers, [us]: [{ id, used: false }] } }, shallow)).slice(0, 2));
      const now = top(await look(uses.sort((a, b) => b.value - a.value).slice(0, 3))) - plain;
      return Math.max(hold, Number.isFinite(now) ? now : 0);
    }));
    return ids[worth.indexOf(Math.max(...worth))];
  }

  /** Nenhum lance normal salva o rei: o bot precisa de um poder. Fica com a saída que deixa a melhor posição. */
  async #escape(st, shallow, deep) {
    const outs = (await Promise.all(escapes(st).map(async ({ id, path, state }) => {
      if (state.turn !== st.turn) { const r = await this.evaluate(state, shallow); return { id, path, uci: null, state, value: r ? -r.cp : -MATE }; }
      const r = await this.evaluate(state, shallow), legal = legalMoves(state); // poder livre: ainda falta o lance
      const move = legal.find((m) => toUci(m) === r?.pv[0]) ?? legal[0];
      return { id, path, uci: toUci(move), move, between: state, state: play(state, move), value: r ? r.cp : -MATE };
    }))).sort((a, b) => b.value - a.value);
    if (!outs.length) return null;
    const sure = (await Promise.all(outs.slice(0, 4).map((o) => this.verify(o, deep)))).filter(Boolean);
    const score = (o) => soft(o.value) - priceOf(st, o.id, 0);
    const { id, path, uci, value } = (sure.length ? sure : outs.slice(0, 1)).reduce((a, b) => (score(b) > score(a) ? b : a));
    return { power: { id, path }, uci, gain: 0, before: -MATE, after: value };
  }

  async #choose(st, mind, past, base) {
    const shallow = Math.max(2, mind.shallow - this.trim), deep = Math.max(3, mind.deep - this.trim);
    if (!hasMoves(st)) return this.#escape(st, shallow, deep);
    // no Draft, o poder se perde logo: quanto mais perto disso, mais vontade de usar. No último turno ele nunca esquece
    const left = st.draft ? turnsLeft(st, st.turn) : 0, margin = left ? (mind.rush ?? RUSH)[left] : mind.margin, hasty = margin < 0;
    const alert = hasty || Math.random() < mind.notice, ids = alert ? readyPowers(st) : [];

    // 1. olhada rápida em tudo
    const normal = await this.rank(st, shallow);
    if (this.late || !normal.length) return null;
    // se o tempo acabar daqui para a frente, vale o lance do Stockfish do nível, a menos que um efeito que ele não vê o estrague
    const rushed = async () => {
      const uci = await base, o = normal.find((x) => x.uci === uci), spoiled = !o || (!isPlain(st) && normal[0].value - o.value > 150);
      return { power: null, uci: spoiled ? normal[0].uci : uci, gain: 0 };
    };
    let lost = hopeless(normal); // se todo lance normal leva mate, não há por que guardar poder nenhum
    const price = (o) => (o.id && !lost ? priceOf(st, o.id, normal[0].value) * (mind.price ?? 1) : 0);
    const worth = (o) => soft(o.value) - (o.risk ?? 0), score = (o) => worth(o) - price(o);
    const byScore = (a, b) => score(b) - score(a);
    const quick = (await this.survey(st, shallow, normal, ids, hasty)).sort(byScore);
    if (this.late) return rushed();

    // 2. confere de perto os melhores lances normais e os poderes que parecem compensar
    const uci = await base;
    const bar = score(normal[0]) - 60 + Math.min(0, margin), count = {};
    const promising = quick.filter((o) => score(o) > bar && (count[o.id] = (count[o.id] ?? 0) + 1) <= 3).slice(0, 8);
    const verified = async (list) => (await Promise.all(list.map((o) => this.verify(o, deep)))).filter(Boolean);
    const [plain, spent] = await Promise.all([verified(normal.filter((o, i) => i < 4 || o.uci === uci)), verified(promising)]);
    // pensando mais fundo, a melhor resposta do adversário pode ser outra: refaz os poderes que dependem dela
    const free = await this.survey(st, deep, plain, ids.filter((id) => getPower(id).free && !['coroacao', 'empurrao'].includes(id)), hasty);
    if (this.late || !plain.length) return rushed();
    for (const o of plain) {
      const end = past.length > 8 && gameResult(o.state, [...past, o.state]);
      if (end && end !== 'checkmate') { o.value = 0; o.draw = true; }
    }

    // 3. como o adversário responderia com os poderes dele?
    plain.sort(byScore);
    lost = hopeless(plain);
    const slack = (mind.guard ? 80 : 0) - Math.min(0, margin); // com o seu contra-ataque na conta, a ordem ainda pode mudar
    const uses = [...spent, ...free].sort(byScore).filter((o) => score(o) > score(plain[0]) - slack).slice(0, 5);
    const moves = plain.filter((o, i) => i < 3 || o.uci === uci);
    if (mind.guard && !this.late) {
      const weigh = (list) => Promise.all(list.map((o) => this.#weigh(st, o, Math.max(2, shallow - 1))));
      await weigh([...moves, ...uses]);
      const counters = this.#counterUses(st, ids, moves);
      await weigh(counters);
      uses.push(...counters);
    }

    // 4. tira-teima: entre tantas opções, alguma sempre parece boa só por erro de conta.
    //    Antes de gastar um poder, compara de novo, mais fundo, com os melhores lances normais
    let rivals = moves.sort(byScore), shots = uses.sort(byScore);
    const worthIt = () => shots.length > 0 && (hopeless(rivals)
      ? shots[0].value > rivals[0].value // perdido: vale qualquer coisa que adie o mate
      : score(shots[0]) > score(rivals[0]) + margin);
    if (mind.recheck && worthIt()) {
      const again = async (list) => (await Promise.all(list.map((o) => (o.draw ? o : this.verify(o, deep + mind.recheck)))))
        .filter(Boolean).sort(byScore);
      [rivals, shots] = await Promise.all([again(rivals.filter((o, i) => i < 2 || o.uci === uci)), again(shots.slice(0, 2))]);
      if (!rivals.length) return rushed();
    }

    // 5. decide: o poder precisa ganhar mais do que custa; na dúvida, guarda (no Draft, prestes a perdê-lo, usa)
    const top = rivals[0];
    if (worthIt()) {
      const { id, path, uci: move, value } = shots[0];
      return { power: { id, path }, uci: move, gain: Math.round(worth(shots[0]) - worth(top)), before: top.value, after: value };
    }
    return { power: null, uci: await this.#pickMove(st, rivals, uci, score, deep, alert), gain: 0 };
  }

  /**
   * Sem poder para usar, vale o lance do Stockfish do nível. Só muda se ele cair num poder seu, se
   * empatar sem querer ou se o melhor lance depender de um efeito que o Stockfish não enxerga.
   */
  async #pickMove(st, rivals, uci, score, depth, alert) {
    const top = rivals[0], chosen = rivals.find((o) => o.uci === uci);
    if (!chosen) return uci ?? top.uci;
    if (score(top) - score(chosen) <= 50) return uci;
    if (chosen.risk > 50 || chosen.draw) return top.uci;
    if (!alert) return uci;
    if (!isPlain(st) && engineView(st).odd.some((m) => toUci(m) === top.uci)) return top.uci;

    const [gain, loss] = await Promise.all([top, chosen].map((o) => this.#surprise(o, depth)));
    return gain - loss > 50 ? top.uci : uci;
  }

  /** Proibição e Marca do Caçador: os melhores lances normais, sem a ameaça que pesa sobre eles. */
  #counterUses(st, ids, moves) {
    return ids.filter((id) => COUNTERS.includes(id)).flatMap((id) => moves.filter((o) => o.scare).flatMap((o) => {
      if (id === 'marca' && !['escudo', 'trincheira'].includes(o.scare.id)) return [];
      const a = powerActions(st, id).find((x) => id === 'proibicao' || x.path[0] === o.scare.path[0]);
      return a ? [{ ...o, id, path: a.path, state: play(a.state, o.move) }] : [];
    }));
  }
}

/** Poder que gasta o turno: todas as formas de usar, sem repetir as que dão no mesmo. */
function spendingUses(st, id) {
  const seen = new Set();
  return powerActions(st, id).flatMap((a) => {
    const key = positionKey(a.state);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ id, path: a.path, uci: null, state: a.state }];
  });
}

/** Todos os poderes que ainda salvam o rei de quem levaria mate, sem repetir os que dão no mesmo: [{ id, path, state }]. */
const escapes = (st) => readyPowers(st).flatMap((id) => spendingUses(st, id));

/** Coroação Temporária: todos os lances que a torre ou o bispo só faria como dama. */
function crownUses(st) {
  return powerActions(st, 'coroacao').flatMap((a) => legalMoves(a.state, { from: a.path[0] }).filter((m) => m.crown)
    .map((move) => ({ id: 'coroacao', path: a.path, uci: toUci(move), move, state: play(a.state, move) })));
}

/**
 * Poder livre + lance. Proteger uma peça ou congelar outra só muda algo se impedir a
 * melhor resposta do adversário; então partimos dela em vez de testar tudo com tudo.
 */
function freeUses(st, id, normal) {
  const out = [];
  for (const a of powerActions(st, id)) {
    const useful = normal.filter((o) => stops(st, id, a.path[0], o));
    if (!useful.length) continue;
    const allowed = new Set(legalMoves(a.state).map(toUci));
    for (const { uci, move } of useful) {
      if (!allowed.has(uci)) continue;
      const state = play(a.state, move);
      if (id !== 'guardacostas' || state.guards.length) out.push({ id, path: a.path, uci, move, state });
    }
  }
  return out;
}
/**
 * O poder livre vai se perder neste turno: junto com um dos melhores lances, cai bem em qualquer peça.
 * As mais valiosas vêm primeiro, e antes delas as que estão sob ataque.
 */
function hastyUses(st, id, normal) {
  if (!getPower(id).free || id === 'coroacao' || id === 'portal') return [];
  const them = other(st.turn), value = ({ path: [i] }) => {
    const p = st.board[i];
    return !p ? 0 : WORTH[p.type] + (p.color === st.turn && isAttacked(st, i, them) ? 10 : 0);
  };
  const actions = powerActions(st, id).sort((a, b) => value(b) - value(a)).slice(0, 5);
  return normal.slice(0, 2).flatMap(({ uci, move }) => actions.flatMap((a) => {
    if (!legalMoves(a.state).some((m) => toUci(m) === uci)) return [];
    const state = play(a.state, move);
    return id === 'guardacostas' && !state.guards.length ? [] : [{ id, path: a.path, uci, move, state }];
  }));
}
function stops(st, id, target, { move, pv }) {
  const from = (uci) => sqIdx(uci.slice(0, 2)), to = (uci) => sqIdx(uci.slice(2, 4));
  if (!pv[0]) return false;
  if (id === 'congelar') return from(pv[0]) === target;
  const sq = target === move.from ? landing(st, move) : target; // onde a peça protegida vai estar
  return to(pv[0]) === sq || (id === 'trincheira' && !!pv[2] && from(pv[1]) !== sq && to(pv[2]) === sq);
}

/** Casa em que fica a peça que capturou alguma coisa nesta opção; -1 se ninguém capturou. */
function taker(st, o) {
  const lost = (s) => s.captured[other(st.turn)].length;
  if (lost(o.state) === lost(st)) return -1;
  if (o.move) {
    const { id } = (o.between ?? st).board[o.move.from];
    return o.state.board.findIndex((p) => p?.id === id);
  }
  return { camelo: o.path[1], rastro: o.path[1], lanca: o.path[1], bateevolta: o.path[0] }[o.id] ?? -1;
}
