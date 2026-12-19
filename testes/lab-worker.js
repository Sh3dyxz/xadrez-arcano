// Trabalhador do laboratório: joga partidas sem tela, para treinar e medir o bot.
import { Brain } from '../js/brain.js';
import { soft } from '../js/power-values.js';
import { Engine, EnginePool } from '../js/engine.js';
import { newGame, play, gameResult, sqName, other, legalMoves, engineView, hideSecrets, toUci, toFen } from '../js/rules.js';
import { powerActions, LOCKED_TURNS } from '../js/power-rules.js';
import { stir } from '../js/chaos.js';
import { deal, pick } from '../js/draft.js';
import { POWERS, MAX_POINTS, totalCost } from '../js/powers.js';

const ALL = POWERS.map((p) => p.id).filter((id) => id !== 'portal'); // o bot não usa o Portal
let brain;

/** Sorteio repetível: a mesma semente dá sempre a mesma partida. */
function dice(seed) {
  let s = seed * 2654435761 % 4294967296;
  const next = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, pick: (l) => l[Math.floor(next() * l.length)], gauss: () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next()) };
}

/** Escolhe um lance com "erro humano": a nota de cada lance recebe um ruído. */
const humanMove = (normal, noise, d) => normal
  .map((o) => [o, soft(o.value) + d.gauss() * noise]).reduce((a, b) => (b[1] > a[1] ? b : a))[0].move;

/**
 * Partida de treino, sem usar poderes de verdade. A cada turno de um dos lados, anota
 * quanto ele ganharia com o melhor uso de cada poder (ids), comparado ao melhor lance normal.
 */
async function train({ seed, ids = ALL, shallow = 5, deep = 9 }) {
  const d = dice(seed), me = d.pick(['w', 'b']);
  const noise = { [me]: d.pick([5, 20, 50]), [other(me)]: d.pick([20, 50, 90, 140]) };
  let st = newGame();
  const past = [st], rows = [];
  let decided = 0;
  while (past.length < 260 && decided < 6 && !gameResult(st, past)) {
    brain.begin();
    const us = st.turn;
    const normal = await brain.rank(st, shallow);
    decided = Math.abs(soft(normal[0].value)) > 800 ? decided + 1 : 0;
    if (us === me && st.turnsDone[us] >= LOCKED_TURNS) {
      const armed = { ...st, powers: { ...st.powers, [us]: ids.map((id) => ({ id, used: false })) } };
      const uses = await brain.survey(armed, shallow, normal);
      const top = async (list, n) => (await Promise.all(list.slice(0, n).map((o) => brain.verify(o, deep))))
        .filter(Boolean).reduce((a, b) => (!a || b.value > a.value ? b : a), null);
      const [plain, ...byPower] = await Promise.all([top(normal, 3),
        ...ids.map((id) => top(uses.filter((o) => o.id === id), id === 'muralha' || id === 'trincheira' ? 1 : 2))]);
      const gain = {};
      ids.forEach((id, i) => {
        const o = byPower[i];
        if (o) gain[id] = [Math.round(soft(o.value) - soft(plain.value)), o.path.map((x) => (typeof x === 'number' ? sqName(x) : x)).join('>') + (o.uci ? '+' + o.uci : '')];
      });
      rows.push({ t: st.turnsDone[us] + 1, v: plain.value, fen: toFen(st), gain });
    }
    st = play(st, humanMove(normal, past.length < 9 ? 45 : noise[us], d));
    past.push(st);
  }
  return { seed, me, noise, plies: past.length - 1, result: gameResult(st, past), rows };
}

/**
 * Arena: dois bots se enfrentam com configurações diferentes, para medir qual joga melhor.
 * Cada lado: { engine: {skill|elo}, go, kit: [ids], pool: [ids], mind }  (sem mind = não usa poderes;
 * sem kit = sorteia kits[lado] poderes entre os de pool, ou entre todos)
 * Sementes 2k e 2k+1 repetem a mesma abertura e os mesmos poderes com as cores trocadas.
 * chaos: joga no modo Chaos; luck conta quantas vezes cada efeito saiu ou agiu.
 * draft: joga no modo Draft. Um lado com mind.luck pega qualquer poder, em vez de escolher; sem mind, fica sem nenhum.
 */
async function match({ seed, a, b, kits = {}, sameKit = false, chaos = false, draft = false }) {
  const d = dice(seed >> 1), aWhite = seed % 2 === 0;
  const side = { w: aWhite ? 'a' : 'b', b: aWhite ? 'b' : 'a' };
  const cfg = { a, b }, kit = {};
  for (const k of ['a', 'b']) kit[k] = draft ? [] : cfg[k].kit ?? (cfg[k].mind ? pickKit(d, kits[k] ?? 3, cfg[k].pool) : []);
  if (sameKit) kit.b = kit.a;
  for (const k of ['a', 'b']) {
    players[k] ??= new Engine({ hash: 16 });
    await players[k].configure({ engine: cfg[k].engine ?? {} });
  }
  let st = { ...newGame({ w: kit[side.w], b: kit[side.b] }), draft };
  const past = [st], log = [], luck = {}, picks = [];
  const finish = (next) => { // fim de um turno
    const on = (chaos || draft) && !gameResult(next, [...past, next]);
    st = !on ? next : chaos ? stir(next, d.next) : deal(next, d.next);
    past.push(st);
    for (const e of st.events) { const k = e.effect ?? `${e.power} agiu`; luck[k] = (luck[k] ?? 0) + 1; }
  };
  let winning = 0, ms = 0, turns = 0;
  for (let i = 0; i < 8; i++) { // abertura variada e equilibrada
    brain.begin();
    finish(play(st, humanMove((await brain.rank(st, 6)).filter((o, _, l) => o.value > l[0].value - 60), 40, d)));
  }
  while (past.length < 300 && Math.abs(winning) < 8 && !gameResult(st, past)) {
    const us = st.turn, me = cfg[side[us]];
    if (st.offer?.ids.length) {
      if (st.offer.lost) luck[`${st.offer.lost} perdido`] = (luck[`${st.offer.lost} perdido`] ?? 0) + 1;
      const id = me.mind && (me.mind.luck ? d.pick(st.offer.ids) : await brain.draft(hideSecrets(st, us), { mind: me.mind }));
      if (id) { picks.push({ who: side[us], id, ids: st.offer.ids, lost: st.offer.lost }); st = pick(st, id); }
    }
    const legal = legalMoves(st), view = engineView(st, { legal }), seen = hideSecrets(st, us);
    const r = view.fen ? await players[side[us]].analyse(view.fen, me.go, view.moves) : { move: legal[0] && toUci(legal[0]), cp: 0 };
    const good = r.cp > 1500 ? side[us] : r.cp < -1500 ? side[other(us)] : null; // partida decidida?
    winning = good === 'a' ? Math.max(1, winning + 1) : good === 'b' ? Math.min(-1, winning - 1) : 0;
    let plan = { power: null, uci: r.move };
    if (me.mind) {
      const t0 = performance.now();
      plan = await brain.think(seen, { mind: me.mind, past: past.map((h) => hideSecrets(h, us)), base: Promise.resolve(view.fen && r.move) });
      ms += performance.now() - t0; turns++;
    }
    if (plan.power) {
      const { id, path } = plan.power, action = powerActions(st, id).find((x) => String(x.path) === String(path));
      log.push({ who: side[us], t: st.turnsDone[us] + 1, id, path: path.map((x) => (typeof x === 'number' ? sqName(x) : x)).join('>'), uci: plan.uci, gain: plan.gain, before: r.cp });
      st = action.state;
    }
    finish(st.turn === us ? play(st, legalMoves(st).find((m) => toUci(m) === plan.uci)) : st);
  }
  const end = gameResult(st, past);
  const loser = end === 'checkmate' ? side[st.turn] : winning > 0 ? 'b' : winning < 0 ? 'a' : null;
  return { seed, kit, score: loser === 'b' ? 1 : loser === 'a' ? 0 : 0.5, end: end ?? (loser ? 'decidida' : 'longa'), plies: past.length - 1, log, luck, picks, pawns: st.board.filter((p) => p?.type === 'p').length, ms: Math.round(ms / Math.max(1, turns)) };
}
const players = {};
function pickKit(d, n, pool = ALL) {
  for (;;) {
    const ids = [...pool].sort(() => d.next() - 0.5).slice(0, n);
    if (totalCost(ids) <= MAX_POINTS) return ids;
  }
}

const JOBS = { train, match };
onmessage = async ({ data }) => {
  brain ??= new Brain(new EnginePool(data.engines ?? 2));
  try { postMessage({ ok: await JOBS[data.job](data) }); } catch (e) { postMessage({ error: `${data.job} ${data.seed}: ${e.stack || e}` }); }
};
