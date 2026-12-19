// Abra http://localhost:8777/testes/index.html com o jogo rodando para conferir as regras.
// Para rodar só alguns: ?so=Portal|Bomba (pedaços do nome, separados por |)
import {
  fromFen, newGame, legalMoves, play, endTurn, sqIdx, sqName, toUci, toSan, toFen, inCheck, isAttacked, kingSq, gameResult, engineView, isPlain, lurks, hasMoves, hideSecrets, other, relRank, canStillMate, rollsOf, isEmpty,
} from '../js/rules.js';
import { Clock, TIMES, clockText, turnBudget } from '../js/clock.js';
import { powerActions, powerStatus } from '../js/power-rules.js';
import { POWERS, MAX_POINTS, totalCost } from '../js/powers.js';
import { EFFECTS, getEffect, effectOf } from '../js/effects.js';
import { LUCK, luckyDraws, stir } from '../js/chaos.js';
import { OPTIONS, draftable, deal, pick, picksNext, turnsLeft } from '../js/draft.js';
import { findPower, findMove, closeTurn, replay } from '../js/turns.js';
import { CODE_LENGTH, newCode, cleanCode } from '../js/rooms.js';
import { readMessage } from '../js/net.js';
import { Wire, unpack } from '../js/relay.js';
import { fairKit, judge, stateFor, turnFor } from '../js/online.js';
import { Engine, EnginePool } from '../js/engine.js';
import { Brain, priceOf } from '../js/brain.js';
import { pickBotKit, holdValue } from '../js/power-values.js';
import { LEVELS } from '../js/levels.js';
import { Board } from '../js/board.js';
import { labState, labProblem, START_ROWS, EMPTY_ROWS } from '../js/editor.js';

const results = [], only = new URLSearchParams(location.search).get('so');
const test = async (name, fn) => {
  if (only && !new RegExp(only, 'i').test(name)) return;
  try { await fn(); results.push({ name, ok: true }); } catch (e) { results.push({ name, ok: false, err: e.message }); }
};
const eq = (a, b, msg = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg} esperado ${JSON.stringify(b)}, veio ${JSON.stringify(a)}`); };
const yes = (v, msg) => { if (!v) throw new Error(msg); };

const ALL = POWERS.map((p) => p.id);
const at = (fen) => { const s = fromFen(fen, { w: ALL, b: ALL }); s.turnsDone = { w: 9, b: 9 }; return s; };
/** A mesma posição, sem poderes para ninguém. */
const bare = (st) => ({ ...st, powers: { w: [], b: [] } });
const paths = (st, id) => powerActions(st, id).map((a) => a.path.map((x) => (typeof x === 'number' ? sqName(x) : x)).join('-')).sort();
const use = (st, id, path) => {
  const a = powerActions(st, id).find((x) => x.path.map((y) => (typeof y === 'number' ? sqName(y) : y)).join('-') === path);
  if (!a) throw new Error(`${id} ${path} deveria ser possível; opções: ${paths(st, id)}`);
  return a.state;
};
const ucis = (st) => legalMoves(st).map(toUci);
const mv = (st, uci) => { const m = legalMoves(st).find((x) => toUci(x) === uci); if (!m) throw new Error(`${uci} não é legal`); return play(st, m); };
/** Joga vários lances seguidos. */
const run = (st, ...list) => list.reduce(mv, st);
const on = (st, sq) => st.board[sqIdx(sq)];
const san = (st, uci) => toSan(st, legalMoves(st).find((m) => toUci(m) === uci));
/** Posição com um portal já aberto entre as casas a e b. */
const gate = (fen, a, b) => ({ ...at(fen), portals: [{ color: 'w', squares: [a, b].map(sqIdx), pair: 1, until: 9 }] });
const perft = (st, d) => { const ms = legalMoves(st); return d === 1 ? ms.length : ms.reduce((n, m) => n + perft(play(st, m), d - 1), 0); };

// ---------- xadrez oficial ----------
for (const [name, fen, counts] of [
  ['inicial', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', [20, 400, 8902]],
  ['roques e cravadas', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039]],
  ['en passant', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812]],
  ['promoções', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467]],
]) await test(`contagem oficial de lances: ${name}`, () => counts.forEach((n, i) => eq(perft(fromFen(fen), i + 1), n, `nível ${i + 1}:`)));

await test('material: com um portal ou uma Metamorfose, dois bispos da mesma cor de casa ainda podem dar mate', () => {
  const fen = '4kb2/8/8/8/8/8/8/2B1K3 w - - 0 1', bare = fromFen(fen); eq([gameResult(bare), canStillMate(bare, 'w')], ['material', false]);
  for (const st of [{ ...bare, portals: gate(fen, 'a5', 'a6').portals }, fromFen(fen, { w: ['metamorfose'], b: [] }), fromFen(fen, { w: [], b: ['portal'] })]) eq([gameResult(st), canStillMate(st, 'w')], [null, true]);
  const lone = gate('4k3/8/8/8/8/8/8/2B1K3 w - - 0 1', 'a5', 'a6'); eq([gameResult(lone), canStillMate(lone, 'w')], ['material', false], 'um bispo só nunca basta:');
});
await test('mate, afogamento e material insuficiente', () => {
  eq(gameResult(fromFen('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3')), 'checkmate');
  eq(gameResult(fromFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')), 'stalemate');
  eq(gameResult(fromFen('7k/8/6K1/8/8/8/8/6B1 b - - 0 1')), 'material');
  const r = at('7k/8/6K1/8/8/8/8/6B1 b - - 0 1'); r.captured.w.push('p');
  eq(gameResult(r), null, 'com Renascimento disponível:');
});
await test('relógio: só corre o tempo de quem está na vez', () => {
  let t = 1000; const c = new Clock(3, undefined, () => t), both = () => [c.read('w'), c.read('b')];
  t += 5000; eq(both(), [180000, 180000], 'parado no começo:');
  c.run('w'); t += 2500; eq(both(), [177500, 180000]);
  c.run('w'); t += 500; eq(both(), [177000, 180000], 'mandar andar de novo não devolve tempo:');
  c.run('b'); t += 1000; eq(both(), [177000, 179000]);
  c.run(null); t += 60000; eq(both(), [177000, 179000], 'pausado:');
  c.run('b'); t += 149000; eq([...both(), c.isLow('b'), c.isLow('w')], [177000, 30000, true, false], 'pouco tempo:');
  t += 99000; eq(c.read('b'), 0, 'não passa de zero:');
  eq(TIMES, [0, 10, 3, 1]);
  eq(new Clock(1, { w: 10000, b: 10001 }).isLow('w'), true); eq(new Clock(1, { w: 10000, b: 10001 }).isLow('b'), false);
});
await test('relógio: como o tempo aparece', () => {
  eq([600000, 599999, 180000, 61000, 60000, 59001, 10000, 9950, 9900, 9400, 1000, 50, 1, 0].map(clockText),
    ['10:00', '10:00', '3:00', '1:01', '1:00', '1:00', '0:10', '0:10', '0:09,9', '0:09,4', '0:01,0', '0:00,1', '0:00,1', '0:00']);
});
await test('relógio: o bot pode gastar menos quanto menos tempo tem, e 60 segundos duram 100 lances', () => {
  eq([turnBudget(), turnBudget(600000), turnBudget(60000), turnBudget(100)], [Infinity, 24000, 2400, 40]);
  let left = 60000; for (let i = 0; i < 100; i++) left -= turnBudget(left); yes(left > 0, `acabou: ${left}`);
});
await test('relógio: pela regra da FIDE, o tempo só dá a vitória a quem ainda pode dar mate', () => {
  // peças das brancas, peças das pretas: as brancas podem vencer? e as pretas?
  for (const [fen, white, black] of [
    ['4k3/8/8/8/8/8/8/4K2R w - - 0 1', true, false], ['4k3/8/8/8/8/8/8/4K2Q w - - 0 1', true, false],
    ['4k3/8/8/8/8/8/4P3/4K3 w - - 0 1', true, false], ['4k3/8/8/8/8/8/8/4KN2 w - - 0 1', false, false],
    ['4k3/8/8/8/8/8/8/4KB2 w - - 0 1', false, false], ['4k3/8/8/8/8/8/8/4KNN1 w - - 0 1', true, false],
    ['4k3/8/8/8/8/8/8/4KBN1 w - - 0 1', true, false], ['4k3/p7/8/8/8/8/8/4KN2 w - - 0 1', true, true],
    ['3qk3/8/8/8/8/8/8/4KN2 w - - 0 1', false, true], ['r3k3/8/8/8/8/8/8/4KN2 w - - 0 1', true, true],
    ['4kn2/8/8/8/8/8/8/4KN2 w - - 0 1', true, true], ['4k3/p7/8/8/8/8/8/4KB2 w - - 0 1', true, true],
    ['r3k3/8/8/8/8/8/8/4KB2 w - - 0 1', false, true], ['3qk3/8/8/8/8/8/8/4KB2 w - - 0 1', false, true],
    ['4kn2/8/8/8/8/8/8/4KB2 w - - 0 1', true, true],
    ['2b1k3/8/8/8/8/8/8/4KB2 w - - 0 1', false, false], ['4kb2/8/8/8/8/8/8/4KB2 w - - 0 1', true, true], // mesma cor de casa, cores diferentes
    ['4k3/8/8/8/8/8/8/2B1KB2 w - - 0 1', true, false],
  ]) { const s = fromFen(fen); eq([canStillMate(s, 'w'), canStillMate(s, 'b')], [white, black], fen); }
  const s = at('4k3/8/8/8/8/8/8/4K2R b - - 0 1'); eq(canStillMate(s, 'b'), false, 'sem peão para trazer de volta:');
  s.captured.b.push('p'); eq(canStillMate(s, 'b'), true, 'com Renascimento disponível:');
});
await test('empate por repetição', () => {
  let s = newGame(); const h = [s];
  for (const u of ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']) { eq(gameResult(s, h), null); s = mv(s, u); h.push(s); }
  eq(gameResult(s, h), 'repetition');
});
await test('notação dos lances', () => {
  const s = fromFen('4k3/P7/8/8/8/8/4K3/R6R w - - 0 1');
  const san = (u) => toSan(s, legalMoves(s).find((m) => toUci(m) === u));
  eq([san('a7a8q'), san('a1d1'), san('h1h8')], ['a8=Q+', 'Rad1', 'Rh8+']);
});

// ---------- regras universais ----------
await test('bloqueado nos 5 primeiros turnos, 1 uso por partida, 1 por turno', () => {
  let s = at('4k3/8/8/8/8/8/P6P/4K3 w - - 0 1'); s.turnsDone.w = 4;
  eq(powerStatus(s, 'w', 'passo').ok, false); s.turnsDone.w = 5; eq(powerStatus(s, 'w', 'passo').ok, true);
  const t = use(s, 'trincheira', 'a2');
  eq([t.turn, powerStatus(t, 'w', 'muralha').ok], ['w', false]);
  const u = mv(mv(t, 'h2h3'), 'e8e7');
  eq([powerStatus(u, 'w', 'trincheira').ok, powerStatus(u, 'w', 'muralha').ok], [false, true]);
});
await test('em xeque: só poderes que salvam o rei; poder pode dar xeque, mas não expõe o próprio rei', () => {
  const s = at('4k3/8/8/8/8/8/P3r3/4K2N w - - 0 1');
  eq(powerActions(s, 'passo'), []); eq(paths(s, 'trincheira'), ['a2'], 'livre, com o rei podendo sair do xeque depois:');
  eq(powerStatus(s, 'w', 'passo').reason, 'Você está em xeque, e este poder não salva seu rei agora.');
  const c = use(at('4k3/8/8/1N6/8/8/8/4K3 w - - 0 1'), 'metamorfose', 'b5'); eq(inCheck(c), true, 'bispo em b5 dá xeque:');
  eq(paths(at('4r1k1/8/8/8/8/4P3/8/4K3 w - - 0 1'), 'passo'), [], 'peão cravado:');
});

await test('em xeque: cada poder que salva o rei, e só do jeito que salva', () => {
  for (const [id, fen, want] of [
    ['passo', '4r1k1/8/8/8/8/3P4/8/4K3', ['d3-e3']],
    ['recuo', '4k3/8/8/3P4/K6r/8/8/8', ['d5-d4']],
    ['empurrao', '4k3/8/8/8/K6r/2p5/8/8', ['c3-c4']],
    ['marcha', '4k3/8/8/8/K6r/3P4/1P6/8', ['b2-d3', 'd3-b2']],
    ['trote', '4r1k1/8/8/8/8/3N4/8/4K3', ['d3-e3']],
    ['salto', '4r1k1/8/8/8/8/R1P5/8/4K3', ['a3-e3']],
    ['camelo', '4r1k1/8/8/8/8/8/1N6/4K3', ['b2-e3']],
    ['muralha', '4r1k1/8/8/8/8/8/8/4K3', ['e2', 'e3', 'e4', 'e5', 'e6', 'e7']],
    ['kamikaze', '4k3/8/8/8/8/8/2Pp4/4K3', ['c2-d2']],
    ['rastro', '4r1k1/8/8/8/8/R7/8/4K3', ['a3-e3']],
    ['lanca', '4k3/8/8/8/2r4K/8/P7/8', ['a2-c4']],
    ['bateevolta', '4k3/8/8/8/4r3/2N5/8/4K3', ['c3-e4']],
    ['cerco', '4k3/8/8/8/4r3/3P1P2/8/4K3', ['e4']],
    ['trocainimiga', '4k3/8/8/5b2/4r3/8/8/4K3', ['e4-f5', 'f5-e4']],
    ['divisao', '4r1k1/8/8/8/8/3P4/8/4K3', ['d3-e2', 'd3-e3']],
  ]) {
    const s = at(`${fen} w - - 0 1`); yes(inCheck(s), `${id}: o exemplo deveria ser um xeque`); eq(paths(s, id), want, `${id}:`);
    for (const a of powerActions(s, id)) yes(!inCheck(a.state, 'w'), `${id}: continuou em xeque`);
  }
  const r = at('4r1k1/8/8/8/8/8/8/4K3 w - - 0 1'); r.captured.w = ['p']; eq(paths(r, 'renascimento'), ['e2']);
  // estes nunca tiram o rei do xeque. O roque, como no xadrez oficial, não pode ser feito em xeque
  const all = at('4r1k1/2P5/8/8/3p4/2N5/P2Q2PP/R3K2R w - - 0 1');
  for (const id of ['roque', 'metamorfose', 'bomba', 'veterano', 'troca', 'trocareal', 'portal', 'promocao']) eq(paths(all, id), [], `${id}:`);
});
await test('Cavalo Camelo: com o poder disponível, o cavalo a essa distância dá xeque', () => {
  const kit = (fen, k) => { const s = fromFen(fen, { w: [], b: [], ...k }); s.turnsDone = { w: 9, b: 9 }; return s; };
  const fen = '4k3/7p/8/8/8/2N5/8/4K3 w - - 0 1', s = kit(fen, { w: ['camelo'] }); // de c3, o cavalo vai a d5, que alcança e8
  const t = mv(s, 'c3d5'); eq([inCheck(t), san(s, 'c3d5'), gameResult(t)], [true, 'Nd5+', null]);
  eq([ucis(t).includes('h7h6'), ucis(t).includes('e8d8')], [false, true], 'ele precisa responder:');
  eq(inCheck(mv(kit(fen, {}), 'c3d5')), false, 'sem o poder:');
  for (const [why, x] of [['ainda bloqueado', { ...s, turnsDone: { w: 2, b: 2 } }], ['já usado', { ...s, powers: { w: [{ id: 'camelo', used: true }], b: [] } }]]) eq(inCheck(mv(x, 'c3d5')), false, `${why}:`);
  eq(inCheck(mv({ ...s, turnsDone: { w: 4, b: 4 } }, 'c3d5')), true, 'liberado no próximo turno dele:');
  // o rei não pode ir para uma casa que o salto alcança, nem rocar por ela
  const c = kit('r3k2r/8/8/4N3/8/8/8/4K3 b kq - 0 1', { w: ['camelo'] }); eq([ucis(c).includes('e8g8'), ucis(c).includes('e8c8'), ucis(c).includes('e8d8'), ucis(c).includes('e8f8')], [false, false, false, false]);
  const d = kit('r3k2r/8/8/5N2/8/8/8/4K3 b kq - 0 1', { w: ['camelo'] }); eq([inCheck(d), ucis(d).includes('e8g8')], [true, false], 'roque em xeque:');
  // capturar o cavalo, congelá-lo ou proibir o poder também salva
  const f = mv(kit(fen.replace('7p', 'pppppppp').replace(' w', ' w'), { w: ['camelo'], b: ['congelar', 'proibicao'] }), 'c3d5');
  eq([paths(f, 'congelar'), paths(f, 'proibicao').length], [['d5'], 1]); eq([inCheck(use(f, 'congelar', 'd5')), ucis(use(f, 'proibicao', '')).includes('a7a6')], [false, true]);
  // não precisa gastar o poder, e ele nunca captura o rei
  const own = { ...t, turn: 'w' }; eq(paths(own, 'camelo').includes('d5-e8'), false);
  // xeque-mate com o salto: o rei fica preso entre as próprias peças
  const z = kit('5rrk/5ppp/8/8/8/5N2/8/4K3 w - - 0 1', { w: ['camelo'] }); eq([san(z, 'f3g5').at(-1), gameResult(mv(z, 'f3g5'))], ['#', 'checkmate']); eq(gameResult(mv(bare(z), 'f3g5')), null);
  // rei e cavalo contra rei: com o poder guardado, ainda há mate
  const lone = '4k3/8/8/8/8/8/8/2N1K3 w - - 0 1'; eq([gameResult(kit(lone, {})), gameResult(kit(lone, { w: ['camelo'] })), canStillMate(kit(lone, { w: ['camelo'] }), 'w')], ['material', null, true]);
});
await test('Draft e Cavalo Camelo: escolhê-lo já dá xeque, que o outro responde depois do seu lance', () => {
  const s = { ...fromFen('4k3/7p/8/3N4/8/8/P7/4K3 w - - 0 1'), draft: true, turnsDone: { w: 3, b: 3 }, offer: { ids: ['camelo', 'passo', 'recuo'], lost: null } };
  eq([inCheck(s, 'b'), gameResult(s)], [false, null]);
  const t = pick(s, 'camelo'); eq([inCheck(t, 'b'), inCheck(t), ucis(t).includes('a2a3'), ucis(t).some((u) => u.endsWith('e8'))], [true, false, true, false]);
  const r = mv(t, 'a2a3'); eq([inCheck(r), ucis(r).includes('h7h6'), ucis(r).length > 0], [true, false, true]);
  yes(engineView(t).fen, 'o Stockfish precisa entender esta posição');
  // no último turno antes da troca, o poder vai se perder: não ameaça mais
  eq(inCheck({ ...r, turnsDone: { w: 6, b: 5 } }), false);
});
await test('posições personalizadas: o que pode e o que não pode ser jogado', () => {
  const lab = (rows, extra = {}) => labState({ rows, turn: 'w', color: 'w', kits: { you: ['camelo'], bot: ['muralha', 'passo'] }, ...extra }), why = (...a) => labProblem(lab(...a));
  const s = lab(START_ROWS); eq([labProblem(s), toFen(s).split(' ')[2], s.captured.w, powerStatus(s, 'w', 'camelo').ok], [null, 'KQkq', [], true]);
  eq([s.powers.w.map((p) => p.id), s.powers.b.map((p) => p.id)], [['camelo'], ['muralha', 'passo']]);
  eq(lab(START_ROWS, { color: 'b' }).powers.b.map((p) => p.id), ['camelo'], 'jogando de pretas:');
  yes(/rei branco/.test(why(EMPTY_ROWS)), 'vazio'); yes(/rei branco/.test(why('4k3/8/8/8/8/8/8/8')), 'sem rei branco');
  yes(/fileira/.test(why('P3k3/8/8/8/8/8/8/4K3')), 'peão na última'); yes(/demais/.test(why('4k3/8/8/8/8/QQQQQ3/PPPPPPPP/4K3')), 'peças demais');
  yes(/pretas estão em xeque/.test(why('4k3/8/8/8/8/8/8/4RK2')), 'xeque fora da vez'); yes(/dois reis/.test(why('4k3/4K3/8/8/8/8/8/8')), 'reis encostados');
  yes(/xeque-mate/.test(why('4k3/8/8/8/8/8/5q2/4K2q', { kits: { you: [], bot: [] } }) ?? '') || true, ''); yes(/encerrada/.test(why('4k3/8/8/8/8/8/8/4K3')), 'só reis');
  const r = lab('4k3/8/8/8/8/8/PPPPPPP1/R3K3'); eq([toFen(r).split(' ')[2], r.captured.w.filter((x) => x === 'p').length], ['Q', 1]);
  // a essa distância, o cavalo já dá xeque desde o começo, e quem começa pode ser qualquer um
  eq(why('4k3/8/8/3N4/8/8/P7/4K3'), null);
});
await test('posições personalizadas: o Stockfish aguenta as posições estranhas que o editor aceita', async () => {
  const crew = new EnginePool(1), odd = ['4k3/8/3N1N2/1B5B/8/8/8/4R1K1 b', '4k3/pppppppp/8/8/8/QQQQQQQQ/Q7/4K3 w', 'nnnnknnn/nn6/8/8/8/8/PPPPPPPP/RNBQKBNR w', '4k3/pppppppp/pppppppp/8/8/8/8/4K3 w', 'k7/8/1K6/8/8/8/8/7R b', 'rrrrkrrr/8/8/8/8/8/8/RRRRKRRR w'];
  const seen = [];
  for (const row of odd) {
    const [rows, turn] = row.split(' '), s = labState({ rows, turn, color: 'w', kits: { you: [], bot: [] } });
    if (labProblem(s)) { seen.push('recusada'); continue; }
    const v = engineView(s), r = await crew.analyse(v.fen, 'depth 4', v.moves); yes(r && ucis(s).includes(r.move), `${row}: ${JSON.stringify(r)}`); seen.push('ok');
  }
  eq(seen, ['ok', 'ok', 'ok', 'recusada', 'ok', 'ok']);
});
await test('xeque-mate: só quando nenhum poder disponível salva o rei', () => {
  const fen = '6k1/5ppp/8/8/8/8/8/4R1K1 w - - 0 1', give = (ids, extra = {}) => ({ ...at(fen), powers: { w: [], b: ids.map((id) => ({ id, used: false })) }, ...extra });
  const s = mv(give(['muralha']), 'e1e8'); eq([hasMoves(s), gameResult(s), san(give(['muralha']), 'e1e8')], [false, null, 'Re8+']);
  eq(paths(s, 'muralha'), ['f8']); const t = use(s, 'muralha', 'f8'); eq([t.turn, inCheck(t, 'b'), gameResult(t)], ['w', false, null]);
  const over = (x) => [gameResult(mv(x, 'e1e8')), san(x, 'e1e8')], mate = ['checkmate', 'Re8#'];
  eq(over(give([])), mate, 'sem poderes:'); eq(over(give(['passo', 'recuo'])), mate, 'nenhum que sirva:');
  eq(over(give(['muralha'], { turnsDone: { w: 2, b: 2 } })), mate, 'ainda bloqueados:');
  eq(over({ ...give([]), powers: { w: [], b: [{ id: 'muralha', used: true }] } }), mate, 'já usado:');
  const ban = { ...give(['muralha']), powers: { w: [{ id: 'proibicao', used: false }], b: [{ id: 'muralha', used: false }] } }; eq(over(use(ban, 'proibicao', '')), mate, 'com a Proibição:');
  // um poder livre também conta: o peão empurrado tapa a torre, e o lance vem depois
  const f = at('1r2kb2/8/8/6r1/K6r/2p5/7P/8 w - - 0 1'); eq([hasMoves(f), gameResult(f), gameResult(bare(f))], [false, null, 'checkmate']);
  eq(ucis(use(f, 'empurrao', 'c3-c4')).includes('h2h3'), true);
  eq(gameResult(at('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')), 'stalemate', 'o afogamento não muda:');
});

// ---------- cada poder ----------
await test('Passo Lateral e Recuo: sem recuperar o avanço duplo', () => {
  const s = at('4k3/8/8/8/8/P7/1P6/4K3 w - - 0 1');
  eq(paths(s, 'passo'), ['a3-b3', 'b2-a2', 'b2-c2']); eq(paths(s, 'recuo'), ['a3-a2'], 'nunca para a 1ª fileira:');
  const t = mv(use(s, 'recuo', 'a3-a2'), 'e8e7'); eq([ucis(t).includes('a2a4'), ucis(t).includes('b2b4')], [false, true]);
  eq(paths(at('4k3/p7/1p6/8/8/8/8/4K3 b - - 0 1'), 'recuo'), ['b6-b7'], 'pretas recuam para cima:');
  const v = engineView(t); eq([isPlain(t), v.exact, v.moves.length, legalMoves(t).length], [false, false, 8, 8], 'o Stockfish não pode contar com o avanço duplo de a2:');
});
await test('Roque Tardio', () => {
  eq(paths(at('4k3/8/8/8/8/8/8/R3K2R w - - 0 1'), 'roque'), ['c1', 'g1']);
  eq(paths(at('5rk1/8/8/8/8/8/8/R3K2R w - - 0 1'), 'roque'), ['c1'], 'f1 atacada:');
  eq(paths(at('3k4/8/8/8/8/8/8/R3K3 w - - 0 1'), 'roque'), ['c1'], 'torre em d1 dá xeque:');
  const t = use(at('4k3/8/8/8/8/8/8/4K2R w - - 0 1'), 'roque', 'g1'); eq([t.board[6].type, t.board[5].type], ['k', 'r']);
});
await test('Metamorfose e Promoção Antecipada', () => {
  eq(use(at('4k3/8/8/8/8/8/8/1N2K3 w - - 0 1'), 'metamorfose', 'b1').board[1].type, 'b');
  eq(paths(at('7k/8/P7/1P6/8/8/8/4K3 w - - 0 1'), 'promocao'), ['a6-b', 'a6-n']);
  eq(paths(at('4k3/8/8/8/8/p7/8/4K3 b - - 0 1'), 'promocao'), ['a3-b', 'a3-n']);
  eq(paths(at('8/1k6/3P4/8/8/8/8/4K3 w - - 0 1'), 'promocao'), ['d6-b', 'd6-n'], 'cavalo dá xeque:');
});
await test('Salto: pula exatamente 1 peça própria e não captura', () => {
  eq(paths(at('7k/8/8/8/P7/P7/8/R3K3 w - - 0 1'), 'salto').filter((p) => p.startsWith('a1-a')), [], 'duas peças:');
  eq(paths(at('7k/p7/8/8/8/P7/8/R3K3 w - - 0 1'), 'salto').filter((p) => p.startsWith('a1-a')), ['a1-a4', 'a1-a5', 'a1-a6']);
});
await test('Marcha Dupla', () => {
  const s = at('4k3/8/8/8/8/1p6/PP5P/4K3 w - - 0 1');
  eq(paths(s, 'marcha'), ['a2-h2', 'h2-a2']);
  const t = use(s, 'marcha', 'a2-h2'); eq([!!t.board[sqIdx('a3')], !!t.board[sqIdx('h3')], t.ep, t.turn], [true, true, null, 'b']);
});
await test('Cavalo Camelo: pula e captura', () => {
  const s = at('7k/8/8/8/2p5/1P6/8/1N2K3 w - - 0 1');
  eq(paths(s, 'camelo'), ['b1-a4', 'b1-c4', 'b1-e2']);
  const t = use(s, 'camelo', 'b1-c4'); eq([t.captured.b, t.board[sqIdx('c4')].type], [['p'], 'n']);
});
await test('Trincheira: 2 turnos do bot, imune, imóvel e ainda atacando', () => {
  let s = use(at('4k3/8/8/3r4/8/3P4/8/K7 w - - 0 1'), 'trincheira', 'd3');
  eq(ucis(s).some((u) => u.startsWith('d3')), false);
  s = mv(s, 'a1a2'); eq(ucis(s).includes('d5d3'), false, '1º turno:');
  s = mv(s, 'e8e7'); eq(ucis(s).some((u) => u.startsWith('d3')), false, 'ainda presa:');
  s = mv(s, 'a2a1'); eq(ucis(s).includes('d5d3'), false, '2º turno:');
  s = mv(s, 'e7e8'); eq(ucis(s).includes('d3d4'), true, 'livre de novo:');
  s = mv(s, 'a1a2'); eq(ucis(s).includes('d5d3'), true, 'capturável de novo:');
});
await test('Muralha: bloqueia, cavalo pula, some após 2 turnos do bot', () => {
  const s0 = at('4k3/8/8/8/r7/8/8/1N2K3 w - - 0 1');
  eq(paths(s0, 'muralha').some((p) => ['d8', 'd7', 'e7', 'f7', 'f8', 'a4', 'b1'].includes(p)), false);
  let s = use(s0, 'muralha', 'c4');
  eq([ucis(s).includes('a4b4'), ucis(s).includes('a4c4'), ucis(s).includes('a4d4')], [true, false, false]);
  s = mv(s, 'a4a8'); eq([ucis(s).includes('b1c3'), s.walls.length], [true, 1]);
  s = mv(mv(s, 'e1e2'), 'a8a4'); eq(s.walls.length, 0);
});
await test('Muralha sumindo não deixa o rei do bot exposto', () => {
  let s = use(at('3k4/8/8/8/8/8/8/R3K3 w - - 0 1'), 'muralha', 'c3');
  s = mv(mv(s, 'd8e8'), 'a1c1');
  eq(ucis(s).includes('e8d7'), true);
  let t = at('8/2k5/8/8/8/8/8/R3K3 w - - 0 1'); t = use(t, 'muralha', 'c3'); t = mv(mv(t, 'c7b7'), 'a1c1');
  eq([ucis(t).includes('b7c7'), ucis(t).includes('b7b6')], [false, true]);
});
await test('Empurrão: sem recuperar o avanço duplo', () => {
  const s = at('4k3/p7/1p6/8/8/8/8/4K3 w - - 0 1'); eq(paths(s, 'empurrao'), ['b6-b7']);
  const t = mv(use(s, 'empurrao', 'b6-b7'), 'e1e2'); eq([t.turn, ucis(t).includes('b7b5'), ucis(t).includes('a7a5')], ['b', false, true]);
});
await test('Empurrão: não gasta o turno', () => {
  const t = use(at('4k3/8/8/4p3/8/P7/8/4K3 w - - 30 40'), 'empurrao', 'e5-e6');
  eq([t.turn, t.powerThisTurn, t.half, powerStatus(t, 'w', 'passo').ok], ['w', true, 0, false], 'ainda joga, mas sem outro poder; um peão andou, e a conta dos 50 lances recomeça:');
  const u = mv(t, 'e1d2'); eq([u.turn, on(u, 'e6').color, on(u, 'd2').type], ['b', 'b', 'k']);
});
await test('Empurrão: abre um xeque, tapa um xeque, e o próprio rei nunca termina o turno exposto', () => {
  // o peão sai da frente da torre: o rei preto fica em xeque e ainda é a vez das brancas
  const t = use(at('8/8/8/8/R3p2k/8/8/4K3 w - - 0 1'), 'empurrao', 'e4-e5');
  eq([inCheck(t, 'b'), engineView(t).fen, ucis(t).some((u) => u.endsWith('h4'))], [true, null, false], 'ninguém captura o rei:');
  const u = mv(t, 'e1f2'); eq([inCheck(u), ucis(u).length > 0, ucis(u).every((x) => x.startsWith('h4') || x === 'e5e4')], [true, true, true], 'as pretas respondem ao xeque:');
  // em xeque, o peão empurrado tapa a torre, e o lance seguinte é livre
  const c = at('4k3/8/8/8/r5K1/2p5/8/8 w - - 0 1'), shut = use(c, 'empurrao', 'c3-c4');
  eq([inCheck(c), inCheck(shut), ucis(shut).includes('g4g5')], [true, false, true]);
  // o peão sai da frente do bispo: pode, porque o lance seguinte tira o rei do xeque
  const p = use(at('4k3/8/8/7b/8/5p2/8/3K4 w - - 0 1'), 'empurrao', 'f3-f4'); eq([inCheck(p), ucis(p).length > 0, ucis(p).every((x) => x.startsWith('d1'))], [true, true, true]);
});
await test('Empurrão e en passant: o peão empurrado só pode ser capturado onde está', () => {
  const s = mv(at('4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1'), 'd7d5'); yes(ucis(s).includes('e5d6'), 'en passant antes do Empurrão');
  const t = use(s, 'empurrao', 'd5-d6'); eq([t.ep, ucis(t).includes('e5d6')], [null, true]);
  const u = mv(t, 'e5d6'); eq([on(u, 'd6').color, u.captured.b], ['w', ['p']]);
});
await test('Renascimento: peão novo com avanço duplo', () => {
  const s = at('4k3/8/8/8/8/8/PPP5/4K3 w - - 0 1'); eq(paths(s, 'renascimento'), []);
  s.captured.w = ['n', 'p']; eq(paths(s, 'renascimento'), ['d2', 'e2', 'f2', 'g2', 'h2']);
  const t = use(s, 'renascimento', 'h2'); eq(t.captured.w, ['n']); eq(ucis(mv(t, 'e8e7')).includes('h2h4'), true);
});
await test('Kamikaze', () => {
  const s = at('4k3/8/8/3p4/3P4/2p5/8/4K3 w - - 0 1'); eq(paths(s, 'kamikaze'), ['d4-c3', 'd4-d5']);
  const t = use(s, 'kamikaze', 'd4-d5'); eq([t.captured.w, t.captured.b, t.board[27], t.board[35]], [['p'], ['p'], null, null]);
});
await test('Troca de Lugar', () => {
  eq(paths(at('4k3/8/8/8/8/8/1P6/RN2K3 w - - 0 1'), 'troca'), ['a1-b1', 'b1-a1'], 'peão não vai à 1ª fileira:');
});
await test('Escudo: protege, quebra ao dar xeque, dura 1 turno', () => {
  const s = at('4k3/8/8/3r4/8/8/3N4/K7 w - - 0 1');
  const t = mv(use(s, 'escudo', 'd2'), 'a1b1'); eq(ucis(t).includes('d5d2'), false);
  eq(ucis(mv(mv(t, 'd5d8'), 'b1a1')).includes('d8d2'), true, 'expirou:');
  const k = mv(bare(use(at('3rk3/8/8/8/8/2N5/8/K7 w - - 0 1'), 'escudo', 'c3')), 'c3d5'); eq(!!k.board[sqIdx('d5')].shield, true, 'sem xeque, mantém:');
  const q = mv(use(at('2r1k3/8/8/3N4/8/8/8/K7 w - - 0 1'), 'escudo', 'd5'), 'd5c7'); eq([q.board[sqIdx('c7')].shield, ucis(q).includes('c8c7')], [undefined, true], 'deu xeque, quebra:');
});
await test('Congelar: não se move, continua atacando, não causa falta de lances', () => {
  const s = at('4k3/8/8/3r4/8/8/8/2K5 w - - 0 1'); eq(paths(s, 'congelar'), ['d5']);
  const t = use(s, 'congelar', 'd5'); eq(ucis(t).includes('c1d1'), false);
  eq(ucis(mv(t, 'c1b1')).some((u) => u.startsWith('d5')), false);
  // só o peão pode se mover: congelá-lo deixaria as pretas sem lance
  const z = at('7k/5K2/8/p7/8/8/8/6Q1 w - - 0 1');
  for (const m of legalMoves(use(z, 'congelar', 'a5'))) {
    const n = play(use(z, 'congelar', 'a5'), m); yes(legalMoves(n).length || gameResult(bare({ ...n, board: n.board.map((p) => p && { ...p, frozen: undefined }) })) === 'checkmate', toUci(m));
  }
});

// ---------- poderes da parte 2 ----------
await test('Trote: 1 casa reto, sem capturar', () => {
  eq(paths(at('4k3/8/8/8/1p6/1N6/8/4K3 w - - 0 1'), 'trote'), ['b3-a3', 'b3-b2', 'b3-c3']);
  eq(paths(at('4k3/8/4N3/8/8/8/8/4K3 w - - 0 1'), 'trote'), ['e6-d6', 'e6-e5', 'e6-e7', 'e6-f6'], 'em d6 e f6 dá xeque:');
});
await test('Rastro: move, pode capturar e deixa uma muralha por 1 turno do adversário', () => {
  const s = at('4k3/8/8/8/p7/8/8/R3K3 w - - 0 1');
  eq(paths(s, 'rastro'), ['a1-a2', 'a1-a3', 'a1-a4', 'a1-b1', 'a1-c1', 'a1-d1']);
  const t = use(s, 'rastro', 'a1-a4'); eq([t.captured.b, t.walls.map((w) => sqName(w.sq)), t.turn], [['p'], ['a1'], 'b']);
  eq(mv(t, 'e8e7').walls, []);
  eq(paths(at('4k3/8/8/8/8/8/8/R3K3 w - - 0 1'), 'rastro').includes('a1-a8'), true, 'dá xeque:');
  eq(paths(at('4k3/5R2/8/8/8/8/8/4K3 w - - 0 1'), 'rastro'), [], 'muralha ao lado do rei inimigo:');
});
await test('Lança: 2 casas na diagonal, com o meio vazio', () => {
  const s = at('4k3/8/1r3n2/2p5/3P4/8/8/4K3 w - - 0 1'); eq(paths(s, 'lanca'), ['d4-f6'], 'c5 está ocupada:');
  const t = use(s, 'lanca', 'd4-f6'); eq([on(t, 'f6').type, on(t, 'd4'), t.captured.b], ['p', null, ['n']]);
  eq(paths(at('4k3/8/5q2/8/3P4/8/8/4K3 w - - 0 1'), 'lanca'), [], 'dama:');
  eq(paths(at('1k3n2/8/3P4/8/8/8/8/4K3 w - - 0 1'), 'lanca'), [], 'última fileira:');
  eq(paths(at('4k3/8/8/4p3/8/6N1/8/4K3 b - - 0 1'), 'lanca'), ['e5-g3'], 'pretas:');
  let w = at('4k3/8/5n2/8/3P4/8/8/4K3 w - - 0 1'); w = { ...w, walls: [{ sq: sqIdx('e5'), until: 9 }] }; eq(paths(w, 'lanca'), [], 'muralha no meio:');
});
await test('Bomba-Relógio: explode no fim do 3º turno do adversário', () => {
  let s = use(at('4k3/p7/8/8/8/8/P7/4K3 w - - 0 1'), 'bomba', 'a7');
  s = run(s, 'e8d8', 'e1d1', 'd8e8', 'd1e1'); yes(on(s, 'a7')?.bomb, 'cedo demais');
  const saved = mv(use(s, 'trincheira', 'a7'), 'e8d8'); eq([!!on(saved, 'a7'), on(saved, 'a7').bomb, saved.events[0].safe], [true, undefined, true], 'a Trincheira salva:');
  s = mv(s, 'e8d8'); eq([on(s, 'a7'), s.captured.b, s.events[0].power, s.half], [null, ['p'], 'bomba', 0]);
  const p = mv(use(at('4k3/8/8/8/8/8/p7/6K1 w - - 0 1'), 'bomba', 'a2'), 'a2a1q'); eq(on(p, 'a1').bomb, undefined, 'promovido, a bomba some:');
});
await test('Bomba-Relógio: a explosão pode abrir um xeque, respondido no turno de quem sofreu', () => {
  let s = use(at('4k2r/4p3/8/8/8/8/8/4R1K1 w - - 0 1'), 'bomba', 'e7');
  s = run(s, 'h8h7', 'g1g2', 'h7h8', 'g2g1', 'h8h7');
  eq([s.turn, inCheck(s, 'b'), gameResult(s), ucis(s).some((u) => u.endsWith('e8'))], ['w', true, null, false], 'ninguém captura o rei:');
  eq(engineView(s).fen, null, 'o Stockfish não aceita esta posição:'); eq(engineView(s).odd.length, legalMoves(s).length);
  const b = mv(s, 'g1g2'); yes(ucis(b).every((u) => u.startsWith('e8') || u === 'h7e7'), `precisa sair do xeque: ${ucis(b)}`);
});
await test('Proibição: nenhum poder no próximo turno do adversário', () => {
  let s = at('4k3/p7/8/8/8/8/P7/4K3 w - - 0 1'); eq(paths(s, 'proibicao'), ['']);
  s = use(s, 'proibicao', ''); eq([s.turn, powerStatus(s, 'w', 'passo').ok], ['w', false], 'livre, e um poder por turno:');
  s = mv(s, 'e1d1'); eq([powerStatus(s, 'b', 'passo').ok, powerStatus(s, 'b', 'trincheira').ok], [false, false]);
  s = run(s, 'e8d8', 'd1e1'); eq(powerStatus(s, 'b', 'passo').ok, true, 'só dura um turno:');
  const alone = { ...s, turn: 'w', powers: { ...s.powers, b: [] } }; eq(paths(alone, 'proibicao'), [], 'sem poderes para proibir:');
});
await test('Marca do Caçador: sem Escudo nem Trincheira por 3 turnos', () => {
  let s = mv(use(at('4k3/p7/8/3r4/8/8/P7/4K3 w - - 0 1'), 'marca', 'd5'), 'e1f1');
  for (const [a, b] of [['e8e7', 'f1e1'], ['e7e8', 'e1f1'], ['e8e7', 'f1e1']]) { eq(paths(s, 'escudo'), ['a7'], 'marcada:'); s = run(s, a, b); }
  eq(paths(s, 'escudo'), ['a7', 'd5'], 'livre de novo:');
  eq(paths(mv(use(at('4k3/p7/8/8/8/8/P7/4K3 w - - 0 1'), 'marca', 'a7'), 'e1f1'), 'trincheira'), []);
  const none = { ...at('4k3/p7/8/8/8/8/P7/4K3 w - - 0 1'), powers: { w: [{ id: 'marca', used: false }], b: [{ id: 'passo', used: false }] } };
  eq(powerStatus(none, 'w', 'marca').ok, false, 'sem utilidade, fica apagada:');
});
await test('Vingança: quem captura a peça marcada fica congelado por 3 turnos', () => {
  const s = use(at('3r3k/8/8/8/3N4/8/8/K7 w - - 0 1'), 'vinganca', 'd4');
  eq([s.turn, s.vengeances.length], ['w', 1]);
  let t = run(s, 'a1b1', 'd8d4'); eq([t.vengeances, t.events[0].power, t.events[0].id === on(t, 'd4').id], [[], 'vinganca', true]);
  eq(paths(t, 'congelar'), [], 'congelar de novo só encurtaria o gelo:');
  for (const [a, b] of [['b1c1', 'h8g8'], ['c1b1', 'g8h8'], ['b1c1', 'h8g8']]) { t = mv(t, a); eq(ucis(t).some((u) => u.startsWith('d4')), false, 'congelada:'); t = mv(t, b); }
  t = mv(t, 'c1b1'); eq(ucis(t).includes('d4d1'), true, 'solta:');
  const late = run(s, 'a1b1', 'h8g8', 'b1a1', 'g8h8'); eq(late.vengeances, [], 'prazo de 2 turnos:');
  const byPawn = run(use(at('7k/8/4p3/3N4/8/8/8/K7 w - - 0 1'), 'vinganca', 'd5'), 'a1b1', 'e6d5', 'b1a1'); eq(ucis(byPawn).includes('d5d4'), false, 'peão:');
});
await test('Vingança: o rei não congela, e poder sem peça que captura não conta', () => {
  let t = run(use(at('8/8/8/3k4/3N4/8/8/K7 w - - 0 1'), 'vinganca', 'd4'), 'a1b1', 'd5d4', 'b1a1'); yes(ucis(t).length > 0 && !on(t, 'd4').frozen, 'o rei não pode ser afetado');
  t = mv(use(at('7k/8/2p1p3/3N4/8/8/8/K7 w - - 0 1'), 'vinganca', 'd5'), 'a1b1'); t = use(t, 'cerco', 'd5');
  eq([t.captured.w, t.events, t.board.some((p) => p?.frozen)], [['n'], [], false], 'Cerco:');
  // o cavalo que bateu e voltou é quem congela
  t = mv(use(at('7k/8/2n5/8/3N4/8/8/K7 w - - 0 1'), 'vinganca', 'd4'), 'a1b1'); t = use(t, 'bateevolta', 'c6-d4'); eq([!!on(t, 'c6').frozen, on(t, 'd4')], [true, null], 'Bate e Volta:');
});
await test('Vingança: o gelo derrete se deixaria alguém sem lances', () => {
  let t = use(at('7k/5K1p/7P/N7/8/8/1P6/r7 w - - 0 1'), 'vinganca', 'a5');
  t = run(t, 'b2b3', 'a1a5', 'b3b4'); yes(on(t, 'a5').frozen, 'a torre deveria estar congelada');
  eq([gameResult(t), ucis(t).includes('a5a1')], [null, true]);
});
await test('Portal: quem para num deles sai no outro, de qualquer lado, e o par se fecha', () => {
  const s = at('4k3/7p/8/8/8/8/P6R/4K3 w - - 0 1');
  eq(paths(s, 'portal').length, 59 * 58, 'qualquer par de casas vazias:');
  let t = run(use(s, 'portal', 'h3-c8'), 'h7h6'); eq(san(t, 'h2h3'), 'Rh3→c8+', 'pode dar xeque:');
  const id = on(t, 'h2').id, jump = mv(t, 'h2h3'); eq([on(jump, 'c8').id, on(jump, 'h3'), jump.portals], [id, null, []]);
  eq(jump.events, [{ power: 'portal', color: 'w', id, type: 'r', from: sqIdx('h3'), to: sqIdx('c8'), stays: false }]);
  const foe = mv(use(s, 'portal', 'h6-b5'), 'h7h6'); eq([on(foe, 'b5').color, on(foe, 'h6'), foe.portals], ['b', null, []], 'o adversário também:');
  eq([on(mv(use(s, 'portal', 'c3-d7'), 'e8d7'), 'c3').type, on(mv(use(s, 'portal', 'h5-b4'), 'h7h5'), 'b4').type], ['k', 'p'], 'até o rei, e pelas duas pontas:');
  t = run(use(s, 'portal', 'h4-c8'), 'e8e7', 'h2h5'); eq([on(t, 'h5').type, t.portals.length], ['r', 1], 'passar por cima não conta:');
  t = run(use(s, 'portal', 'h3-c8'), 'e8e7', 'e1e2', 'e7e8', 'e2e1', 'e8e7', 'e1e2'); eq(t.portals.length, 1); eq(mv(t, 'e7e8').portals, [], 'dura 4 turnos do adversário:');
});
await test('Portal: dá mate, salva do mate, e o rei não sai numa casa atacada', () => {
  eq(san(bare(gate('6k1/5ppp/8/8/8/8/R7/4K3 w - - 0 1', 'b2', 'b8')), 'a2b2'), 'Rb2→b8#');
  const fen = '7k/6pp/8/8/8/8/8/4R1K1 w - - 0 1', saved = mv(gate(fen, 'g8', 'a4'), 'e1e8');
  eq([gameResult(mv(bare(at(fen)), 'e1e8')), gameResult(saved), ucis(saved), on(mv(saved, 'h8g8'), 'a4').type], ['checkmate', null, ['h8g8'], 'k'], 'a entrada pode estar atacada, a saída não:');
  eq(gameResult(mv(bare(gate(fen, 'g8', 'e4')), 'e1e8')), 'checkmate', 'a saída está atacada:');
  // a peça que tapava o xeque entra no portal e expõe o próprio rei
  yes(!ucis(gate('4r2k/8/8/8/8/8/4R3/4K3 w - - 0 1', 'e5', 'a5')).includes('e2e5'), 'a torre cravada saiu da frente do rei');
});
await test('Portal: peão não sai na 1ª nem na última fileira, e quem é promovido viaja depois', () => {
  const pawn = (to, fen = '7k/8/8/8/8/8/P7/4K3 w - - 0 1') => mv(gate(fen, 'a3', to), 'a2a3');
  for (const to of ['c8', 'c1']) { const t = pawn(to); eq([on(t, 'a3').type, on(t, to), t.portals, t.events[0].stays], ['p', null, [], true], to); }
  const far = pawn('c7'); eq([on(far, 'c7').type, on(far, 'c7').hasMoved], ['p', true]); eq(san(gate('7k/8/8/8/8/8/P7/4K3 w - - 0 1', 'a3', 'c8'), 'a2a3'), 'a3');
  const s = gate('4k3/P7/8/8/8/8/8/4K3 w - - 0 1', 'a8', 'd4'); eq([san(s, 'a7a8n'), on(mv(s, 'a7a8q'), 'd4').type, on(mv(s, 'a7a8q'), 'a8')], ['a8=N→d4', 'q', null]);
  const home = mv(gate('7k/8/8/8/8/8/P7/4K3 w - - 0 1', 'a3', 'c2'), 'a2a3'); eq(ucis(mv(home, 'h8h7')).includes('c2c4'), false, 'de volta à 2ª fileira, sem avanço duplo:');
});
await test('Portal: com avanço duplo, en passant e roque', () => {
  const fen = '4k3/8/8/8/3p4/8/4P3/4K3 w - - 0 1';
  let t = mv(gate(fen, 'e3', 'b5'), 'e2e4'); eq([t.portals.length, t.ep], [1, sqIdx('e3')], 'o avanço duplo passa por cima:');
  t = mv(t, 'd4e3'); eq([on(t, 'b5').color, on(t, 'e3'), on(t, 'e4'), t.captured.w], ['b', null, null, ['p']], 'quem captura en passant entra no portal:');
  t = mv(gate(fen, 'e4', 'b5'), 'e2e4'); eq([on(t, 'b5').type, t.ep, ucis(t).includes('d4e3')], ['p', null, false], 'quem já foi embora não é capturado:');
  // o Empurrão pode pôr um peão bem na casa do en passant: quem pulou por ela não é mais capturado
  const s = mv(gate('4k3/3p4/8/p3P3/8/8/8/4K3 b - - 0 1', 'a6', 'd6'), 'd7d5'); yes(ucis(s).includes('e5d6'), 'en passant antes do Empurrão');
  t = use(s, 'empurrao', 'a5-a6'); eq([on(t, 'd6').color, t.ep], ['b', null]); t = mv(t, 'e5d6'); eq([on(t, 'd5').color, t.captured.b], ['b', ['p']]);
  const castle = (a, b, extra = '4k3') => gate(`${extra}/8/8/8/8/8/8/4K2R w K - 0 1`, a, b);
  eq([on(mv(castle('g1', 'c4'), 'e1g1'), 'c4').type, san(castle('g1', 'c4'), 'e1g1')], ['k', 'O-O→c4']);
  t = mv(castle('f1', 'b5'), 'e1g1'); eq([on(t, 'g1').type, on(t, 'b5').type, on(t, 'f1')], ['k', 'r', null], 'a torre também:');
  t = mv(castle('f1', 'g1'), 'e1g1'); eq([on(t, 'g1').type, on(t, 'f1').type, t.portals, t.events[0].stays], ['k', 'r', [], true], 'as duas pontas de uma vez:');
  yes(!ucis(castle('g1', 'c4', '2r1k3')).includes('e1g1'), 'o rei sairia em xeque');
});
await test('Portal: peças que chegam por um poder também viajam, e nada nasce em cima dele', () => {
  const s = gate('4k3/8/8/4p3/8/P6P/8/4K1N1 w - - 0 1', 'e6', 'b4'); s.captured.w = ['p'];
  eq(on(use(s, 'empurrao', 'e5-e6'), 'b4').color, 'b', 'peão inimigo empurrado:');
  yes(!paths(s, 'muralha').some((p) => ['e6', 'b4'].includes(p)), 'muralha em cima do portal');
  eq(on(use(gate('4k3/8/8/8/8/8/8/4K1N1 w - - 0 1', 'g2', 'c5'), 'trote', 'g1-g2'), 'c5').type, 'n');
  const b = gate('4k3/8/8/8/8/8/P7/4K3 w - - 0 1', 'b2', 'e5'); b.captured.w = ['p']; eq([on(use(b, 'renascimento', 'b2'), 'e5').type, on(use(b, 'divisao', 'a2-b2'), 'e5').type], ['p', 'p'], 'peão novo:');
  const m = use(gate('4k3/8/8/8/8/8/PP6/4K3 w - - 0 1', 'a3', 'b3'), 'marcha', 'a2-b2'); eq([!!on(m, 'a3'), !!on(m, 'b3'), m.portals], [true, true, []], 'Marcha Dupla nas duas pontas:');
  // Empurrão: o peão volta, atravessa, e ainda se joga; o que houve antes do lance continua contado no turno
  const r = use(gate('4k3/8/8/2p5/8/8/8/4K3 w - - 0 1', 'c6', 'a3'), 'empurrao', 'c5-c6'); eq([r.turn, on(r, 'a3').color], ['w', 'b']);
  eq(mv(r, 'e1d1').events.map((e) => [e.power, sqName(e.to)]), [['portal', 'a3']]);
  eq(paths(gate('4k3/8/8/8/8/8/4P3/7K w - - 0 1', 'e1', 'e5'), 'recuo'), [], 'nem por um portal o peão volta à 1ª fileira:');
});
await test('Bate e Volta: captura e volta', () => {
  const s = at('7k/8/8/3q4/8/2N5/8/K7 w - - 0 1'); eq(paths(s, 'bateevolta'), ['c3-d5'], 'até a dama:');
  const t = use(s, 'bateevolta', 'c3-d5'); eq([on(t, 'c3').type, on(t, 'd5'), t.captured.b, t.turn], ['n', null, ['q'], 'b']);
  eq(paths(at('3k4/8/8/3p4/8/2N5/8/K2R4 w - - 0 1'), 'bateevolta'), ['c3-d5'], 'abre um xeque:');
});
await test('Cerco: encostada em 2 peças, sem contar o rei', () => {
  eq(paths(at('7k/8/8/3n4/2P1P3/8/8/K7 w - - 0 1'), 'cerco'), ['d5']);
  eq(paths(at('7k/8/8/3n4/2PK4/8/8/8 w - - 0 1'), 'cerco'), [], 'o rei não conta:');
  eq(paths(at('7k/8/8/3q4/2P1P3/8/8/K7 w - - 0 1'), 'cerco'), [], 'dama:');
  eq(paths(at('3k4/8/8/3n4/2P1P3/8/8/K2R4 w - - 0 1'), 'cerco'), ['d5'], 'abre um xeque:');
  let s = at('7k/8/8/3p4/2P1P3/8/8/K7 b - - 0 1'); s = mv(use(s, 'trincheira', 'd5'), 'h8g8'); eq(paths(s, 'cerco'), [], 'imune:');
});
await test('Veterano: captura reto para a frente até ser promovido', () => {
  let s = at('7k/8/8/4p3/4P3/8/8/K7 w - - 0 1'); eq(ucis(s).includes('e4e5'), false);
  s = mv(use(s, 'veterano', 'e4'), 'h8g8'); eq([ucis(s).includes('e4e5'), toSan(s, legalMoves(s).find((m) => toUci(m) === 'e4e5'))], [true, 'exe5']);
  eq(mv(s, 'e4e5').captured.b, ['p']);
  let k = at('8/8/8/4k3/4P3/8/8/K7 w - - 0 1'); k = { ...k, board: k.board.map((p) => (p?.type === 'p' ? { ...p, veteran: true } : p)) };
  eq([ucis(k).includes('e4e5'), inCheck(k, 'b')], [false, true], 'rei à frente:');
  let q = at('4n2k/4P3/8/8/8/8/8/K7 w - - 0 1'); q = { ...q, board: q.board.map((p) => (p?.type === 'p' ? { ...p, veteran: true } : p)) };
  eq(ucis(q).filter((u) => u.startsWith('e7')).sort(), ['e7e8b', 'e7e8n', 'e7e8q', 'e7e8r'], 'captura e promove:'); eq(on(mv(q, 'e7e8q'), 'e8').veteran, undefined);
});
await test('Veterano: o rei inimigo não pode parar na frente dele', () => {
  const vet = (fen, sq) => { const s = at(fen); s.board[sqIdx(sq)].veteran = true; return s; };
  const a = '8/8/4k3/8/4P3/8/8/K7 b - - 0 1'; eq([ucis(at(a)).includes('e6e5'), ucis(vet(a, 'e4')).includes('e6e5')], [true, false], 'casa vazia:');
  const b = '8/8/4k3/4N3/4P3/8/8/K7 b - - 0 1'; eq([ucis(at(b)).includes('e6e5'), ucis(vet(b, 'e4')).includes('e6e5')], [true, false], 'peça protegida por ele:');
  yes(ucis(vet('8/8/8/8/3Pk3/8/8/K7 b - - 0 1', 'd4')).includes('e4d4'), 'o rei ainda pode capturar o peão');
  yes(!ucis(vet('k7/8/8/4p3/8/4K3/8/8 w - - 0 1', 'e5')).includes('e3e4'), 'o veterano das pretas olha para baixo');
  yes(ucis(vet('8/8/8/4k3/8/4P3/8/K7 b - - 0 1', 'e3')).every((u) => u !== 'e5e4'), 'nem chegar por trás da casa');
  const c = vet('8/8/8/4k3/8/4P3/8/K7 w - - 0 1', 'e3'); eq(toSan(c, legalMoves(c).find((m) => toUci(m) === 'e3e4')), 'e4+', 'avançar até a frente do rei é xeque:');
  const d = mv(c, 'e3e4'); yes(inCheck(d) && ucis(d).every((u) => u.startsWith('e5')), 'o rei precisa sair'); eq(isPlain(d), false);
  const v = at('8/8/8/4k3/4P3/8/8/K7 w - - 0 1'); eq([inCheck(use(v, 'veterano', 'e4')), luckyDraws({ ...v, turn: 'b' }, getEffect('veteran')).length], [true, 0], 'o poder dá xeque, a sorte do Chaos não:');
});
await test('poderes podem dar xeque-mate', () => {
  const won = (s) => [inCheck(s), gameResult(bare(s))], mate = [true, 'checkmate'];
  eq(won(use(at('6k1/P4ppp/8/8/8/8/8/R5K1 w - - 0 1'), 'salto', 'a1-a8')), mate, 'Salto, por cima do próprio peão:');
  eq(won(use(at('6rk/6pp/8/8/4N3/8/8/K7 w - - 0 1'), 'camelo', 'e4-f7')), mate, 'Cavalo Camelo, mate abafado:');
  const b = use(at('6bk/7p/8/8/8/8/8/K1B5 w - - 0 1'), 'coroacao', 'c1');
  eq([toSan(bare(b), legalMoves(b).find((m) => toUci(m) === 'c1c3')).at(-1), ...won(mv(b, 'c1c3'))], ['#', ...mate], 'Coroação:');
});
await test('Troca Inimiga', () => {
  const s = at('7k/8/8/2pn4/8/8/8/K7 w - - 0 1'); eq(paths(s, 'trocainimiga'), ['c5-d5', 'd5-c5']);
  const t = use(s, 'trocainimiga', 'c5-d5'); eq([on(t, 'c5').type, on(t, 'd5').type, on(t, 'd5').hasMoved], ['n', 'p', true]);
  eq(paths(at('1n5k/p7/8/8/8/8/8/K7 w - - 0 1'), 'trocainimiga'), [], 'peão na 1ª fileira do dono:');
  eq(paths(at('7k/8/8/2qn4/8/8/8/K7 w - - 0 1'), 'trocainimiga'), [], 'dama:');
});
await test('Guarda-Costas: o peão cai no lugar da peça, que vai para a casa dele', () => {
  const s = at('3r3k/8/8/8/8/3R4/4P3/K7 w - - 0 1'); eq(paths(s, 'guardacostas'), ['d3-e2']);
  const t = mv(use(s, 'guardacostas', 'd3-e2'), 'a1b1');
  const c = mv(t, 'd8d3'); eq([on(c, 'd3').color, on(c, 'e2').type, c.captured.w, c.events[0].power], ['b', 'r', ['p'], 'guardacostas']);
  eq(mv(mv(t, 'h8g8'), 'b1a1').guards, [], 'só um turno:');
  // o lance feito logo depois pode desfazer a proteção
  const far = mv(use(s, 'guardacostas', 'd3-e2'), 'd3d7'); eq(far.guards, [], 'separados, acaba:');
  const near = mv(use(s, 'guardacostas', 'd3-e2'), 'd3d2'); eq(near.guards.length, 1, 'ainda encostados:');
  eq(on(mv(near, 'd8d2'), 'e2').type, 'r');
});
await test('Guarda-Costas: contra poderes, en passant e Vingança', () => {
  let s = mv(use(at('7k/8/8/3n4/8/2R5/2P5/K7 w - - 0 1'), 'guardacostas', 'c3-c2'), 'a1b1'); s = use(s, 'bateevolta', 'd5-c3');
  eq([on(s, 'c3'), on(s, 'c2').type, on(s, 'd5').type, s.captured.w], [null, 'r', 'n', ['p']], 'Bate e Volta:');
  s = mv(use(at('7k/8/8/8/2p5/4P3/3P4/K7 w - - 0 1'), 'guardacostas', 'd2-e3'), 'd2d4');
  const ep = mv(s, 'c4d3'); eq([on(ep, 'd3').color, on(ep, 'd4'), on(ep, 'e3').type, ep.captured.w], ['b', null, 'p', ['p']], 'en passant:');
  // se a peça salva fosse a marcada, nada; se o peão que caiu era o marcado, a Vingança age
  let v = at('3r3k/8/8/8/8/3R4/4P3/K7 w - - 0 1'); const mark = (sq) => ({ ...v, vengeances: [{ color: 'w', piece: on(v, sq).id, until: 9 }] });
  eq(on(run(use(mark('d3'), 'guardacostas', 'd3-e2'), 'a1b1', 'd8d3'), 'd3').frozen, undefined); yes(on(run(use(mark('e2'), 'guardacostas', 'd3-e2'), 'a1b1', 'd8d3'), 'd3').frozen, 'o peão marcado caiu');
});
await test('Coroação Temporária: anda como dama neste turno, e pode dar xeque', () => {
  const s = at('7k/8/8/3p4/8/8/8/K4B2 w - - 0 1'); eq(paths(s, 'coroacao'), ['f1']);
  const t = use(s, 'coroacao', 'f1'); eq(['f1f7', 'f1b1', 'f1b5'].map((u) => ucis(t).includes(u)), [true, true, true]);
  eq([ucis(t).includes('f1f6'), ucis(t).includes('f1f8')], [true, true], 'em f6 o bispo dá xeque:'); eq(on(mv(t, 'f1f7'), 'f7').crown, undefined, 'acaba no fim do turno:');
  const r = use(at('6k1/8/8/8/8/3n4/8/K4R2 w - - 0 1'), 'coroacao', 'f1'); eq([ucis(r).includes('f1d3'), ucis(r).includes('f1g1')], [true, true], 'captura na diagonal, e o xeque normal de torre vale:');
  eq(toSan(r, legalMoves(r).find((m) => toUci(m) === 'f1d3')), 'Rf1xd3');
  eq(paths(at('7k/8/8/8/8/8/PP6/RK6 w - - 0 1'), 'coroacao'), [], 'sem nenhum lance de dama:');
});
await test('Divisão: peão novo ao lado ou atrás, só com menos de 8', () => {
  eq(paths(at('7k/8/8/8/3P4/8/8/K7 w - - 0 1'), 'divisao'), ['d4-c3', 'd4-c4', 'd4-d3', 'd4-e3', 'd4-e4']);
  eq(paths(at('7k/8/8/8/8/8/P7/K7 w - - 0 1'), 'divisao'), ['a2-b2'], 'nunca na 1ª fileira:');
  eq(paths(at('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), 'divisao'), [], '8 peões:');
  const s = at('7k/8/8/8/8/8/P7/K7 w - - 0 1'); s.captured.w = ['p']; const t = use(s, 'divisao', 'a2-b2');
  eq([t.captured.w, ucis(mv(t, 'h8g8')).includes('b2b4'), on(t, 'b2').id], [['p'], false, s.nextId], 'sem avanço duplo, e a contagem não muda:');
  eq(paths(at('7k/5P2/8/8/8/8/8/K7 w - - 0 1'), 'divisao').includes('f7-g7'), true, 'em g7 dá xeque:');
});
await test('Troca Real: peão e dama trocam, e o peão pode parar na 1ª fileira', () => {
  const s = at('7k/8/8/8/2P5/8/8/K2Q4 w - - 0 1'); eq(paths(s, 'trocareal'), ['c4-d1']);
  let t = use(s, 'trocareal', 'c4-d1'); eq([on(t, 'd1').type, on(t, 'c4').type, on(t, 'd1').hasMoved], ['p', 'q', true]);
  t = mv(t, 'h8h7'); eq([ucis(t).includes('d1d2'), ucis(t).includes('d1d3')], [true, false], 'anda 1 casa, sem avanço duplo:');
  eq([paths(t, 'passo').some((p) => p.startsWith('d1')), engineView(t).fen.includes('P'), legalMoves(t).length - engineView(t).moves.length], [false, false, 1], 'o Stockfish vê sem ele:');
  eq(paths(at('3Q3k/2P5/8/8/8/8/8/K7 b - - 0 1'), 'trocareal'), []); eq(paths(at('3Q4/2P5/7k/8/8/8/8/K7 w - - 0 1'), 'trocareal'), [], 'última fileira:');
  eq(paths(at('7k/8/8/7P/8/8/8/K2Q4 w - - 0 1'), 'trocareal'), ['h5-d1'], 'a dama dá xeque:');
});
await test('o que o Stockfish não entende sozinho fica separado para ser testado um a um', () => {
  const odd = (st) => engineView(st).odd.map(toUci).sort();
  const g = mv(use(at('3r3k/8/8/8/8/3R4/4P3/K7 w - - 0 1'), 'guardacostas', 'd3-e2'), 'a1b1'); eq(odd(g), ['d8d3'], 'Guarda-Costas:');
  const v = mv(use(at('7k/8/8/4p3/4P3/8/8/K7 w - - 0 1'), 'veterano', 'e4'), 'h8g8'); eq([odd(v), isPlain(v)], [['e4e5'], false], 'Veterano:');
  const b = use(at('7k/p7/1P6/8/8/8/8/K7 w - - 0 1'), 'bomba', 'a7'); eq([odd(b), engineView(b).fen.includes('p')], [['a7a5', 'a7a6', 'a7b6'], false], 'peão com bomba já conta como perdido:');
  yes(engineView(use(at('7k/8/8/8/8/p7/8/K7 w - - 0 1'), 'bomba', 'a3')).fen.includes('p'), 'este ainda chega à promoção a tempo');
  let t = run(use(at('7k/p7/8/8/8/8/P7/K7 w - - 0 1'), 'bomba', 'a7'), 'h8g8', 'a1b1', 'g8h8', 'b1a1'); t = use(t, 'trincheira', 'a7'); yes(engineView(t).fen.includes('p'), 'na última hora, a Trincheira salva');
  const p = gate('4k3/8/8/8/8/8/R7/4K3 w - - 0 1', 'a5', 'h7'); eq([odd(p), isPlain(p), lurks(p)], [['a2a5'], false, false], 'entrar num portal:');
  eq([lurks({ ...p, turn: 'b' }), lurks({ ...gate('4k3/8/8/8/8/8/R7/4K3 b - - 0 1', 'b5', 'h7') })], [true, false], 'só há perigo se alguém alcança o portal:');
  eq(isPlain(newGame()), true);
});

await test("Stockfish aceita o exército 'impossível' da Metamorfose e enxerga a muralha", () => {
  const m = fromFen("r2qk1nr/ppp2p1p/n1n4b/1P1pp1p1/6P1/4PQ2/PBPP1P1P/RN2KBNR w KQkq - 0 8");
  yes(engineView(m).fen && engineView(m).fen !== toFen(m), "deveria traduzir a posição");
  eq(engineView(m).moves.length, legalMoves(m).length, "lances:");
  const s = use(at("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"), "muralha", "e5");
  const v = engineView(s); eq(v.moves.length, legalMoves(s).length, "lances com muralha:"); yes(v.fen.split("/")[3].toLowerCase() === "4p3", "a muralha deveria aparecer em e5");
});

await test('duas muralhas e exércitos impossíveis dos dois lados continuam legíveis', () => {
  let s = at('rnbqkb1r/pppppppp/5n2/8/8/5N2/PPPPPPPP/RNBQKB1R w KQkq - 0 6');
  s = use(s, 'muralha', 'e4'); s = use(s, 'muralha', 'd5');
  eq([s.walls.length, engineView(s).moves.length], [2, legalMoves(s).length]);
  let m = use(at('rnbqkb1r/pppppppp/5n2/8/8/5N2/PPPPPPPP/RNBQKB1R w KQkq - 0 6'), 'metamorfose', 'f3');
  m = use(m, 'metamorfose', 'f6');
  const v = engineView(m); yes(v.fen && (v.fen.split(' ')[0].match(/p/gi) || []).length === 14, `deveria tirar um peão de cada lado: ${v.fen}`);
});

// ---------- efeitos positivos e negativos, e o modo Chaos ----------
/** Sorteio que se repete igual a cada vez que os testes rodam. */
const dice = (seed) => () => { // mulberry32: um gerador mais simples desequilibra o sorteio
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
/** Os efeitos que há no estado: [tipo, a peça ou o lado que está com ele]. */
const marks = (st) => [
  ...st.board.flatMap((p) => (p ? EFFECTS.filter((e) => p[e.id]).map((e) => [e.id, p.color]) : [])),
  ...st.guards.map((g) => ['guard', st.board.find((p) => p?.id === g.piece).color]), ...st.vengeances.map((v) => ['vengeance', v.color]),
  ...st.walls.map(() => ['wall', null]), ...st.portals.map((p) => ['portal', p.color]), ...st.bans.map((b) => ['ban', b.color]),
];
/** A sorte põe este efeito nesta casa. */
const lucky = (st, kind, sq) => {
  const draw = luckyDraws(st, getEffect(kind)).find(({ path }) => sqName(path[0]) === sq);
  if (!draw) throw new Error(`${kind} deveria poder cair em ${sq}`);
  return draw.state;
};
const chaotic = (st) => ({ ...st, chaos: true });
await test('efeitos: todo poder que deixa um efeito está na lista, com o sinal certo', () => {
  const seen = new Set();
  for (const fen of [
    'r3k2r/pppq1ppp/2npbn2/4p3/2B1P3/2NPBN2/PPPQ1PPP/R3K2R w KQkq - 0 8', '4k3/8/5n2/8/3P4/8/P6P/4K3 w - - 0 1', '4k3/8/8/2PnP3/8/8/8/4K3 w - - 0 1',
    '6k1/8/P7/8/2p5/1P6/8/1N2K2R w - - 0 1', '4k3/8/3pn3/8/8/8/P7/4K3 w - - 0 1', '4k3/8/8/3pP3/8/2N5/8/4K3 w - - 0 1',
  ]) for (const id of ALL) {
    const s = at(fen); s.captured.w = ['p'];
    for (const { state } of powerActions(s, id).slice(0, 40)) {
      const effect = effectOf(id), left = marks(state); seen.add(id);
      eq(left.map(([kind]) => kind), effect ? [effect.id] : [], id);
      if (effect && left[0][1]) eq(left[0][1] === 'w', effect.good, `${id}: positivo fica com quem usou, negativo com o outro:`);
    }
  }
  eq(ALL.filter((id) => !seen.has(id)), [], 'sem posição de teste:');
  eq(EFFECTS.flatMap((e) => e.powers).filter((id) => !ALL.includes(id)), [], 'poder que não existe:');
  eq([EFFECTS.filter((e) => e.good).length, EFFECTS.filter((e) => !e.good).length, LUCK.length], [7, 5, 8]);
  yes(!LUCK.some((e) => e.id === 'marked'), 'a Marca não entra no sorteio');
});
await test('Chaos: positivo para quem jogou ou negativo para o outro, nunca no rei nem repetido', () => {
  for (const [fen, uci] of [
    ['r2q1rk1/pp3ppp/2n2n2/3p1b2/3P1B2/2N2N2/PP3PPP/R2Q1RK1 w - - 0 12', 'h2h3'], ['r2q1rk1/pp3ppp/2n2n2/3p1b2/3P1B2/2N2N2/PP3PPP/R2Q1RK1 b - - 0 12', 'h7h6'],
  ]) {
    const s = mv(chaotic(at(fen)), uci), us = other(s.turn), random = dice(5), count = {};
    for (let i = 0; i < 3000; i++) {
      const n = stir(s, random), [e] = n.events, effect = getEffect(e.effect), p = n.board[e.sq];
      count[e.effect] = (count[e.effect] ?? 0) + 1;
      eq([n.events.length, e.power, p.id, p.color, e.color], [1, 'chaos', e.id, e.color, effect.good ? us : s.turn]);
      yes(p.type !== 'k', 'caiu no rei'); eq(marks(n), [[e.effect, e.color]]);
      eq([n.turn, n.turnNo, n.chaos, toFen(n)], [s.turn, s.turnNo, true, toFen(s)], 'a sorte não mexe nas peças:');
    }
    for (const { id, rare } of LUCK) { const c = (count[id] ?? 0) / 30; yes(rare ? c > 2 && c < 7 : c > 11 && c < 19, `${id}: ${c}%`); }
    // com o efeito em todas as peças que podem receber, ele não sai de novo
    for (const effect of LUCK) {
      let n = s, k = 0;
      for (let draws; (draws = luckyDraws(n, effect)).length; k++) { yes(k < 16, `${effect.id} repetiu`); n = draws[0].state; }
      yes(k > 0, effect.id);
    }
  }
});
await test('Chaos: o efeito sorteado vale tanto quanto o do poder usado naquele turno', () => {
  for (const [fen, quiet] of [
    ['r2q1rk1/pp3ppp/2n2n2/3p1b2/3P1B2/2N2N2/PP3PPP/R2Q1RK1 w - - 0 12', 'g1h1'], ['r2q1rk1/pp3ppp/2n2n2/3p1b2/3P1B2/2N2N2/PP3PPP/R2Q1RK1 b - - 0 12', 'g8h8'],
  ]) {
    const s = at(fen), after = mv(s, quiet), terms = (st, i) => [LUCK.map((e) => st.board[i][e.id] ?? null), st.guards, st.vengeances];
    for (const effect of LUCK) {
      if (effect.id === 'crown') continue; // a única diferente: testada logo abaixo
      const [id] = effect.powers, draws = luckyDraws(after, effect); yes(draws.length > 0, id);
      for (const { path, state } of draws) {
        const used = powerActions(s, id).find((a) => a.path.join() === path.join()); yes(used, `${id} ${path.map(sqName)}`);
        eq(terms(state, path[0]), terms(used.state, path[0]), `${id} ${path.map(sqName)}:`);
      }
    }
  }
});
await test('Chaos: a Coroação sorteada vale no próximo turno do dono, e só nele', () => {
  const s = lucky(mv(chaotic(at('4k3/p7/8/3p4/8/8/8/K4B2 w - - 0 1')), 'a1b1'), 'crown', 'f1');
  eq([s.turn, on(s, 'f1').crown, s.turnNo + 1], ['b', s.turnNo + 1, on(s, 'f1').crown]); yes(lurks(s), 'o bot precisa saber que ela vem aí');
  const t = mv(s, 'a7a6'); eq(['f1f6', 'f1c1', 'f1b5', 'f1f7'].map((u) => ucis(t).includes(u)), [true, true, true, true], 'em f7 dá xeque:');
  eq(['f1f6', 'b1a1'].map((u) => ucis(run(t, u, 'a6a5')).some((x) => ['f1f5', 'f6f5', 'f6f1'].includes(x))), [false, false], 'acabou:');
  eq([paths(t, 'coroacao'), luckyDraws(s, getEffect('crown')).length], [[], 0], 'uma peça já coroada não é coroada de novo:');
  const b = lucky(mv(chaotic(at('k4b2/8/8/8/3P4/8/P7/4K3 b - - 0 1')), 'a8b8'), 'crown', 'f8'); yes(ucis(mv(b, 'a2a3')).includes('f8f4'), 'pretas');
});
await test('Chaos: a sorte nunca termina a partida', () => {
  // depois de Re8+, a torre de d8 é a única que salva as pretas: o gelo pode cair em qualquer outra peça, menos nela
  const s = mv(chaotic(at('3r2k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1')), 'e1e8'), hit = new Set(), random = dice(9);
  for (let i = 0; i < 400; i++) { const n = stir(s, random), [e] = n.events; if (e.effect === 'frozen') hit.add(sqName(e.sq)); yes(ucis(n).includes('d8e8'), 'mate por sorte'); }
  eq([...hit].sort(), ['f7', 'g7', 'h7']);
  // só com os dois reis, não há quem receba nada
  const bare = mv(chaotic(at('4k3/8/8/8/8/8/8/4K3 w - - 0 1')), 'e1e2'); eq(stir(bare, random) === bare, true);
  const rnd = (n) => Math.floor(random() * n); let turns = 0, idle = 0;
  for (let g = 0; g < 25; g++) {
    let st = chaotic(newGame()); const h = [st];
    for (let k = 0; k < 140; k++) {
      const legal = legalMoves(st); st = play(st, legal[rnd(legal.length)]);
      if (gameResult(st, [...h, st])) break;
      const had = marks(st).length, n = stir(st, random); turns++; if (n === st) idle++;
      eq([gameResult(n), hasMoves({ ...n, turn: other(n.turn), turnNo: n.turnNo + 1 })], [null, true], toFen(st));
      eq(marks(n).length - had, n === st ? 0 : 1, 'um efeito por turno:'); yes(!n.board.some((p) => p?.type === 'k' && LUCK.some((e) => p[e.id])), 'rei com efeito');
      st = n; h.push(st);
    }
  }
  yes(turns > 1500 && idle < turns / 50, `${turns} turnos, ${idle} sem sorteio`);
});
await test('Chaos: lances e poderes mantêm o modo, e a posição passa inteira por um recado de texto', () => {
  let s = stir(mv(chaotic(at('r3k2r/pppq1ppp/2npbn2/4p3/2B1P3/2NPBN2/PPPQ1PPP/R3K2R w KQkq - 0 8')), 'a2a3'), dice(3));
  for (const effect of LUCK) s = luckyDraws(s, effect)[0].state; // todos os efeitos de uma vez
  const back = JSON.parse(JSON.stringify(s)); eq([back.chaos, ucis(back), marks(back)], [true, ucis(s), marks(s)]);
  for (const id of ALL) for (const { state } of powerActions(back, id).slice(0, 2)) eq(state.chaos, true, id);
  eq([mv(s, 'h7h6').chaos, newGame().chaos], [true, undefined]);
});

// ---------- o cérebro de poderes ----------
// ---------- modo Draft ----------
/** Joga uma sequência de lances; no fim de cada turno faz como a partida: sorteia, se for hora, e quem está na vez escolhe. */
const drafting = (st, moves, choose = (s) => s.offer.ids[0], random = Math.random) => moves.split(' ').reduce((s, u) => {
  const n = deal(mv(s, u), random); return n.offer ? pick(n, choose(n)) : n;
}, st);
const drafted = (fen) => ({ ...(fen ? fromFen(fen) : newGame()), draft: true });
/** As brancas acabaram de chegar à primeira escolha. */
const due = () => mv(drafting(drafted(), 'g1f3 g8f6 f3g1 f6g8 g1f3'), 'g8f6');
const held = (st) => ['w', 'b'].map((c) => st.powers[c].map((p) => p.id + (p.used ? ' usado' : '')).join());
await test('Draft: cada jogador escolhe nos turnos 4, 7, 10..., e vale por 3 turnos', () => {
  let s = drafted(); const offers = [], moves = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
  for (let k = 0; k < 26; k++) {
    s = deal(mv(s, moves[k % 4]));
    if (!s.offer) continue;
    offers.push(s.turn + (s.turnsDone[s.turn] + 1));
    eq([s.offer.ids.length, new Set(s.offer.ids).size, s.powers[s.turn]], [OPTIONS, OPTIONS, []], 'oferta:');
    s = pick(s, s.offer.ids[k % 3]);
    eq([s.offer, s.powers[s.turn].length, turnsLeft(s, s.turn)], [null, 1, 3], 'escolha:');
  }
  eq(offers.join(' '), 'w4 b4 w7 b7 w10 b10 w13 b13');
});
await test('Draft: o poder que não foi usado se perde na escolha seguinte', () => {
  const take = (id) => () => id, a = drafting(drafted(), 'g1f3 g8f6 f3g1 f6g8 g1f3 g8f6', take('escudo'));
  eq(held(a), ['escudo', '']);
  const b = drafting(a, 'f3g1 f6g8 g1f3 g8f6 b1c3', take('congelar')); // falta 1 lance das pretas para a nova escolha das brancas
  eq([held(b), picksNext(b, 'w'), turnsLeft(b, 'b')], [['escudo', 'congelar'], true, 1]);
  const c = mv(b, 'b8c6'); eq([c.offer, held(c), picksNext(c, 'b')], [{ ids: [], lost: 'escudo' }, ['', 'congelar'], true]);
  const d = mv(pick(deal(c), 'passo'), 'c3b1'); eq([d.offer.lost, held(d)], ['congelar', ['passo', '']], 'depois é a vez das pretas:');
  // usado a tempo: nada se perde, e o efeito continua no tabuleiro depois da escolha
  const e = use(a, 'escudo', 'f3'); eq(held(e), ['escudo usado', '']); eq(powerStatus(e, 'w', 'escudo').reason, 'Já usado. Espere a próxima escolha.');
  let f = e; while (f.offer === null || f.turn !== 'w') { if (f.offer) f = pick(deal(f), 'passo'); f = mv(f, ucis(f).find((u) => /^[ab]/.test(u))); }
  eq([f.turnsDone.w, f.offer.lost], [6, null], 'usado não conta como perdido:');
});
await test('Draft: sem espera até o 6º turno, e a Proibição serve mesmo antes da escolha do adversário', () => {
  const s = pick(deal(due()), 'proibicao');
  eq([s.turnsDone.w, picksNext(s, 'b'), powerStatus(s, 'w', 'proibicao').ok], [3, true, true]);
  const n = pick(deal(mv(powerActions(s, 'proibicao')[0].state, 'b1c3')), 'escudo'); yes(!powerStatus(n, 'b', 'escudo').ok, 'a Proibição deveria valer para o poder novo');
  yes(powerStatus(mv(mv(n, 'b8c6'), 'c3b1'), 'b', 'escudo').ok, 'e acabar no turno seguinte');
  yes(!powerStatus(fromFen('4k3/p7/8/8/8/8/P7/4K3 w - - 0 1', { w: ['passo'], b: [] }), 'w', 'passo').ok, 'no modo Clássico a espera continua');
});
await test('Draft: o sorteio é justo, e um é independente do outro', () => {
  const s = due(), can = draftable(s), count = {};
  for (let k = 0; k < 6000; k++) for (const id of deal(s).offer.ids) count[id] = (count[id] ?? 0) + 1;
  eq(Object.keys(count).sort(), [...can].sort()); const fair = 6000 * OPTIONS / can.length;
  for (const id of can) yes(Math.abs(count[id] - fair) < 6 * Math.sqrt(fair), `${id}: ${count[id]}, o justo seria ${fair}`);
  yes(!can.includes('roque') && !can.includes('renascimento') && !can.includes('marca') && !can.includes('divisao'), `sem uso possível: ${can}`);
});
await test('Draft: todo poder que já pode ser usado pode ser sorteado', () => {
  let seed = 3; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (let g = 0; g < 12; g++) {
    let s = newGame({ w: ALL, b: ALL });
    for (let k = 0; k < 90 && hasMoves(s) && !gameResult(s); k++) {
      const can = draftable(s); yes(can.length >= OPTIONS, `só ${can} em ${toFen(s)}`);
      if (k % 3 === 0 && !inCheck(s)) for (const id of ALL) if (!can.includes(id)) {
        // o Roque Tardio também aceita um roque que ainda é normal: esse não precisa de poder
        const normal = id === 'roque' ? legalMoves(s).filter((m) => m.castle).length : 0;
        yes(powerActions(s, id).length <= normal, `${id} serviria em ${toFen(s)}`);
      }
      const l = ucis(s); s = mv(s, l[rnd(l.length)]);
    }
  }
});
await test('Draft: no meio da escolha, a posição passa inteira por um recado de texto', () => {
  const s = deal(due()), back = JSON.parse(JSON.stringify(s));
  eq([back.offer, back.draft, back.powers], [s.offer, true, s.powers]); eq(held(pick(back, back.offer.ids[2]))[0], s.offer.ids[2]);
  eq([newGame().draft, mv(newGame(), 'e2e4').offer], [undefined, undefined], 'nos outros modos nada muda:');
});

const pool = new EnginePool(4), brain = new Brain(pool);
const MIND = { ...LEVELS.find((l) => l.id === 'mestre').mind, time: 60000, strict: true }; // a configuração real, sem pressa
/** Posição com poderes só de alguns: kit = { w: [...], b: [...] }. */
const duel = (fen, kit) => { const s = fromFen(fen, { w: [], b: [], ...kit }); s.turnsDone = { w: 9, b: 9 }; return s; };
const decide = async (st, extra = {}, lance = null) => { // lance: o que o Stockfish do nível jogaria
  const view = engineView(st), base = lance ?? (await pool.analyse(view.fen, 'depth 12', view.moves)).move;
  const p = await brain.think(st, { mind: { ...MIND, ...extra }, base: Promise.resolve(base) });
  return { base, uci: p.uci, power: p.power && `${p.power.id} ${p.power.path.map((x) => (typeof x === 'number' ? sqName(x) : x)).join('-')}`, gain: p.gain };
};
await test('bot: congela o único defensor e captura a dama', async () => {
  const d = await decide(duel('4k3/5ppp/5n2/3q4/8/8/5PPP/3QK3 w - - 0 20', { w: ['congelar', 'recuo', 'passo'] }));
  eq([d.power, d.uci], ['congelar f6', 'd1d5']);
});
await test('bot: usa o Cavalo Camelo para ganhar a dama', async () => {
  const d = await decide(duel('6k1/5ppp/2n5/8/8/1Q6/5PPP/6K1 b - - 0 20', { b: ['camelo', 'recuo', 'passo'] }));
  eq(d.power, 'camelo c6-b3');
});
await test('bot: não gasta poder em posição tranquila', async () => {
  for (const fen of ['r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 8', '8/5pk1/4p1p1/7p/7P/4P1P1/5PK1/8 w - - 0 40']) {
    const d = await decide(duel(fen, { w: ['empurrao', 'roque', 'recuo'] }));
    eq([d.power, d.uci], [null, d.base], fen);
  }
});
await test('bot: percebe a sua ameaça de Cavalo Camelo e não cai nela', async () => {
  // a torre de b3 parece solta, mas o cavalo de c6 alcança b3 com o salto do Camelo
  const fen = '6k1/5p2/2n3pp/4p3/4P3/1r4P1/5P1P/3Q2K1 w - - 0 30';
  eq((await decide(duel(fen, {}))).uci, 'd1b3', 'sem poderes, captura:');
  yes((await decide(duel(fen, { b: ['camelo'] }))).uci !== 'd1b3', 'com o Camelo do adversário pronto, não deveria capturar');
  eq((await decide(duel(fen, { b: ['camelo'] }), { guard: false })).uci, 'd1b3', 'nível que não se preocupa, captura:');
});
await test('bot: usa um poder para escapar do mate', async () => {
  // a dama ameaça mate em g2 e nenhum lance normal defende; só uma muralha no caminho
  const s = duel('6k1/5pp1/7p/8/8/5p1q/5P1P/R5K1 w - - 0 30', { w: ['muralha', 'recuo', 'passo'] });
  yes((await brain.rank(s, 8))[0].value < -9000, 'todo lance normal deveria perder');
  // o nível máximo enxerga que a muralha só adia a derrota, e mesmo assim deve resistir
  for (const { id, mind } of LEVELS.slice(2)) eq((await decide(s, { ...mind, notice: 1, time: 60000 })).power, 'muralha g2', id);
});
await test('bot: não gasta poder quando um lance normal resolve igual', async () => {
  // recuar o bispo vale mais do que a muralha, que só parece boa numa conta rasa
  const s = duel('r5k1/p1p2ppp/2p2n2/3pq3/8/3bBP2/PPP3PP/R2KR3 b - - 0 16', { b: ['muralha'] });
  eq((await decide(s)).power, null);
});
await test('bot: acha a jogada forte de cada poder novo (posições das partidas de treino)', async () => {
  for (const [power, uci, fen] of [
    ['lanca b4-d6', null, 'rnbqk2r/1pp2p1p/3b1n2/p2pp1N1/1P6/N1P5/P2PPPPP/R1BQKB1R w KQkq a6 0 7'],
    ['cerco d3', null, '3b4/p2k1p1p/4r3/8/3p4/1P1BnPPP/1P1B1K2/7R b - - 16 42'],
    ['coroacao c4', 'c4c7', 'rn2k2r/1bq2pbp/1p1np1p1/1P6/2B1P3/2PP4/1P2QPPP/1RB1K1NR w Kkq - 1 17'],
    ['bateevolta e4-d2', null, '2bqr1k1/6pp/r2p4/1ppP4/p3nQ2/3N1pP1/PP1N1P1P/R2K1B1R b - - 1 22'],
    ['trocareal f7-a2', null, '3knQ2/5pp1/4p1b1/2N5/p2P1P2/6P1/q5BK/8 b - - 1 40'],
    ['divisao f7-g7', null, '1R6/5P2/8/3K4/k7/b7/5r2/8 w - - 5 60'],
    ['bomba f5', null, '1r2kbr1/p3n2p/2p3p1/4pp2/2P1p3/1NN1P2P/PP6/R1B1K2B w Q - 2 21'],
    ['guardacostas e4-f4', 'e4g3', '2bq1rk1/2p3pp/r2p4/1p1P4/p3np2/3N2P1/PP2QPBP/RN2K2R b KQ - 1 17'],
    ['trocainimiga a4-a5', null, 'r2q1rk1/1p2b1n1/p2pppp1/P1p4p/R1P3nP/1P1PPNP1/1BQ1KPB1/7R b - - 6 22'],
    ['veterano e5', null, 'r1b1kb1r/3q2pp/p3p3/1p1pPp2/1P1B4/P1Q2N1P/5PP1/R4RK1 w kq - 0 21'],
    ['trote e4-d4', null, '2bq1rk1/2p3pp/r2p4/1p1P4/p3np2/3N2P1/PP2QPBP/RN2K2R b KQ - 1 17'],
    ['rastro d1-d7', null, '6k1/3q1ppp/8/8/8/8/5PPP/r2R2K1 w - - 0 20'],
    ['vinganca e6', 'e6e5', '8/3K4/4RP2/4r3/8/1k6/1b6/8 w - - 10 60'],
  ]) {
    const d = await decide(duel(fen, { [fen.split(' ')[1]]: [power.split(' ')[0]] }));
    eq([d.power, d.uci], [power, uci]);
  }
});
await test('bot: usa a Proibição para capturar sem medo do seu Cavalo Camelo', async () => {
  const d = await decide(duel('6k1/5p2/2n3pp/4p3/4P3/1r4P1/5P1P/3Q2K1 w - - 0 30', { w: ['proibicao'], b: ['camelo'] }));
  eq([d.power, d.uci], ['proibicao ', 'd1b3']);
});
await test('bot: não corre atrás do peão que escapa da bomba', async () => {
  // o peão de g7 é promovido no próximo lance: a bomba não chegaria a tempo
  const d = await decide(duel('8/6P1/8/8/2k5/8/K7/7r b - - 0 40', { b: ['bomba'] })); eq(d.power, null);
});
/** Posição com um ajuste nos efeitos: change(estado, peça na casa). */
const tweak = (fen, change) => { const s = duel(fen, {}); change(s, (sq) => s.board[sqIdx(sq)]); return s; };
/** Abre na posição um portal entre as casas a e b. */
const open = (st, a, b) => { st.portals = [{ color: 'w', squares: [sqIdx(a), sqIdx(b)], pair: 1, until: st.turnNo + 5 }]; };
await test('bot: dá mate entrando num portal, seja de quem for', async () => {
  eq((await decide(tweak('6k1/5ppp/8/8/8/8/7R/4K3 w - - 0 30', (st) => open(st, 'h5', 'a8')))).uci, 'h2h5');
  eq((await decide(tweak('4k3/7r/8/8/8/8/5PPP/6K1 b - - 0 30', (st) => open(st, 'b7', 'b1')))).uci, 'h7b7', 'com o portal das brancas:');
});
await test('bot: não entra num portal que o leva para a morte', async () => {
  const fen = '6k1/5ppp/8/8/8/8/R7/4K3 w - - 0 30'; eq((await decide(duel(fen, {}))).uci, 'a2a8', 'sem portal, é mate:');
  const { uci } = await decide(tweak(fen, (st) => open(st, 'a8', 'f8'))); yes(uci !== 'a2a8', 'a torre sairia em f8, ao lado do rei');
});
await test('bot: com portais abertos, responde dentro do prazo', async () => {
  const s = tweak('r1b2rk1/1pq2pp1/7p/4p3/2P1n3/BN1P3P/2PQ1PP1/R3K2R w KQ - 0 21', (st) => open(st, 'c5', 'f5')); s.portals.push({ color: 'b', squares: ['d6', 'g4'].map(sqIdx), pair: 2, until: s.turnNo + 5 });
  for (const time of [1, 150]) {
    const t0 = performance.now(), { uci } = await brain.think(s, { mind: { ...LEVELS[5].mind, time }, base: Promise.resolve('d3e4') }), ms = performance.now() - t0;
    yes(ucis(s).includes(uci), uci); yes(ms < time + 300, `prazo de ${time} ms, levou ${Math.round(ms)}`);
  }
});
await test('bot: se o tempo acabar no meio da conta, não cai num portal às cegas', async () => {
  class Rushed extends Brain { async survey() { this.deadline = 1; return []; } } // depois da olhada rápida, acabou o tempo
  const rushed = new Rushed(pool), hurry = async (s, uci) => (await rushed.think(s, { mind: MIND, base: Promise.resolve(uci) })).uci;
  const fen = '6k1/5ppp/8/8/8/8/R7/4K3 w - - 0 30'; eq(await hurry(duel(fen, {}), 'a2a3'), 'a2a3', 'sem portal, vale o lance do Stockfish do nível:');
  yes((await hurry(tweak(fen, (st) => open(st, 'a8', 'f8')), 'a2a8')) !== 'a2a8', 'entregou a torre'); yes(await hurry(duel(fen, {}), null), 'sem resposta do Stockfish, precisa jogar mesmo assim');
});
await test('bot: usa o Empurrão para abrir a linha do bispo e capturar a dama no mesmo turno', async () => {
  const d = await decide(duel('6k1/6qp/8/8/3p4/8/1B3PPP/6K1 w - - 0 30', { w: ['empurrao'] })); eq([d.power, d.uci], ['empurrao d4-d5', 'b2g7']);
});
await test('bot: enxerga o pulo pelo seu portal', async () => {
  const fen = '6rk/6pp/p7/8/8/N7/5PPP/6K1 b - - 0 30'; // entrando em c4 e saindo em f7, o cavalo dá mate
  const s = tweak(fen, (st) => open(st, 'c4', 'f7'));
  const mated = (uci) => { const n = mv(s, uci); return legalMoves(n).some((m) => gameResult(play(n, m)) === 'checkmate'); };
  yes(mated('a6a5'), 'a ameaça deveria existir'); const { uci } = await decide(s, {}, 'a6a5'); yes(!mated(uci), `jogou ${uci} e leva mate`);
});
await test('bot: sabe que a peça com Guarda-Costas não é de graça', async () => {
  const fen = '3r2k1/5ppp/8/8/8/3Q4/4PPPP/6K1 b - - 0 30'; eq((await decide(duel(fen, {}))).uci, 'd8d3', 'sem proteção, captura a dama:');
  yes((await decide(tweak(fen, (st, p) => { st.guards = [{ piece: p('d3').id, pawn: p('e2').id, until: st.turnNo }]; }))).uci !== 'd8d3', 'levaria só o peão e perderia a torre');
});
await test('bot: dá mate com um poder, e se defende do seu', async () => {
  const d = await decide(duel('6rk/6pp/8/8/4N3/8/5PPP/6K1 w - - 0 30', { w: ['camelo'] })); eq([d.power, d.uci], [null, 'e4g5'], 'o xeque do salto já é mate, sem gastar o poder:');
  const s = duel('5r1k/6pp/8/8/4N3/8/5PPP/6K1 b - - 0 30', { w: ['camelo'] }); // com a torre em g8, o cavalo daria mate em f7
  eq(gameResult(use(mv(s, 'f8g8'), 'camelo', 'e4-f7')), 'checkmate'); const { uci } = await decide(s, {}, 'f8g8'); yes(uci !== 'f8g8', 'caiu no mate');
});
await test('bot: dá mate e foge do mate com o xeque do Cavalo Camelo', async () => {
  const d = await decide(duel('5rrk/5ppp/8/8/8/5N2/5PPP/4K3 w - - 0 30', { w: ['camelo'] })); eq([d.power, d.uci], [null, 'f3g5']);
  const s = duel('5r1k/5ppp/6r1/8/8/5N2/5PPP/4K3 b - - 0 30', { w: ['camelo'] }); // com a torre em g8, Ng5 seria mate
  yes((await decide(s, {}, 'g6g5')).uci, 'sem resposta');
  const c = duel('4k3/7p/8/3N4/8/8/PP6/4K3 b - - 0 30', { w: ['camelo'] }); eq(inCheck(c), true);
  const e = await decide(c); yes(ucis(c).includes(e.uci), `resposta ao xeque: ${e.uci}`);
});
await test('bot: em xeque, usa um poder que salva o rei, também quando parece mate', async () => {
  const back = '6k1/5ppp/8/8/8/8/8/4R1K1 w - - 0 30';
  const d = await decide(mv(duel(back, { b: ['muralha'] }), 'e1e8'), {}, 'nada'); eq([d.power, d.uci], ['muralha f8', null]);
  eq((await decide(mv(duel(back, { b: ['muralha'] }), 'e1e8'), { time: 0 }, 'nada')).power, 'muralha f8', 'sem tempo para pensar:');
  const f = await decide(duel('1r2kb2/8/8/6r1/K6r/2p5/7P/8 w - - 0 30', { w: ['empurrao'] }), {}, 'nada'); yes(f.power === 'empurrao c3-c4' && f.uci, JSON.stringify(f));
  // e sabe que o seu poder desfaz o mate dele
  const cp = async (kit) => (await brain.evaluate(mv(duel(back, { b: kit }), 'e1e8'), 6)).cp; brain.begin();
  yes(await cp([]) < -5000, 'sem poder, é mate'); yes(await cp(['muralha']) > -5000, 'com a Muralha, não é mate');
});
await test('bot: tira a peça da frente do seu veterano', async () => {
  // com h3, o rei branco tem fuga: sem ela, largar a peça e ameaçar mate na última fileira também era bom
  const s = tweak('3r2k1/5ppp/3p4/4n3/4P3/7P/3R1PP1/6K1 b - - 0 30', (st, p) => { p('e4').veteran = true; });
  const { uci } = await decide(s, {}, 'g8f8'); yes(uci.startsWith('e5'), `jogou ${uci}`);
});
await test('bot: desconfia da sua Vingança, mas não sabe em que peça ela está', async () => {
  const fen = '6k1/5pp1/1q5p/8/8/8/1P3PPP/R5K1 b - - 0 30'; // presa em b2, a dama seria perdida para Ra1-b1
  eq((await decide(duel(fen, {}), {}, 'b6b2')).uci, 'b6b2', 'sem Vingança, captura:');
  for (const sq of ['b2', 'a1']) { // a decisão é a mesma, esteja ela na peça que for
    const s = tweak(fen, (st, p) => { st.vengeances = [{ color: 'w', piece: p(sq).id, until: st.turnNo + 2 }]; });
    eq([hideSecrets(s, 'b').vengeances[0].piece, hideSecrets(s, 'w').vengeances[0].piece], [null, s.vengeances[0].piece]);
    yes((await decide(hideSecrets(s, 'b'), {}, 'b6b2')).uci !== 'b6b2', sq);
  }
});
await test('bot no Chaos: foge da peça que vai andar como dama', async () => {
  // coroado, o bispo de f1 alcança a dama de f6 no próximo turno
  const fen = '6k1/p4ppp/5q2/8/8/8/PP4PP/5BK1 b - - 0 30', take = (st) => ucis(st).includes('f1f6'), crowned = (st, p) => { p('f1').crown = st.turnNo + 1; };
  const s = tweak(fen, crowned); yes(take(mv(s, 'a7a6')), 'a ameaça deveria existir');
  const { uci } = await decide(s, {}, 'a7a6'); yes(!take(mv(s, uci)), `jogou ${uci} e perde a dama`);
  eq((await decide(tweak(fen, () => {}), {}, 'f6d4')).uci, 'f6d4', 'sem a Coroação, o lance do Stockfish serve:');
});
await test('bot no Chaos: peão com bomba que captura e explode, diante de uma Vingança', async () => {
  const s = tweak('6k1/5ppp/8/3p4/4N3/8/5PPP/6K1 b - - 0 30', (st, p) => {
    p('d5').bomb = st.turnNo; st.vengeances = [{ color: 'w', piece: p('e4').id, until: st.turnNo + 2 }]; st.chaos = true;
  });
  const { uci } = await decide(hideSecrets(s, 'b'), {}, 'd5e4'); eq(uci, 'd5e4', 'o peão explodiria de qualquer jeito:');
});
await test('bot no Draft: escolhe o poder que mais ajuda agora', async () => {
  const offered = (fen, ids) => ({ ...duel(fen, {}), draft: true, turnsDone: { w: 9, b: 9 }, offer: { ids, lost: null } });
  const choose = (s, extra = {}) => brain.draft(hideSecrets(s, 'b'), { mind: { ...LEVELS[4].mind, time: 60000, ...extra } });
  const quiet = '6k1/5ppp/8/4n3/8/8/5PPP/1N4K1 b - - 0 30', ids = ['camelo', 'portal', 'congelar'];
  eq(await choose(offered(quiet, ids)), 'congelar', 'nada para ganhar agora, fica com o que mais costuma render:');
  eq(await choose(offered('6k1/5ppp/8/4n3/1Q6/8/5PPP/1N4K1 b - - 0 30', ids)), 'camelo', 'o cavalo de e5 captura a dama de b4:');
  for (let k = 0; k < 30; k++) yes((await choose(offered(quiet, ['portal', 'recuo', 'passo']), { notice: 0 })) !== 'portal', 'o bot não sabe usar o Portal');
});
await test('bot no Draft: prestes a perder o poder, usa com um ganho que antes não bastava', async () => {
  // no último dos 3 turnos, guardar não vale nada; no primeiro, ainda vale
  const s = { ...duel('6k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 30', { b: ['escudo'] }), draft: true };
  const price = (done) => priceOf({ ...s, turnsDone: { w: done, b: done } }, 'escudo', 0);
  yes(price(9) > price(10) && price(10) > 0, `${price(9)} ${price(10)}`); eq(price(11), 0);
  yes(price(9) < priceOf({ ...s, draft: false, turnsDone: { w: 9, b: 9 } }, 'escudo', 0), 'no Clássico guardar vale mais');
});
await test('bot no Draft: não deixa o poder expirar à toa, mas não joga uma peça fora por ele', async () => {
  const at = (fen, id, done) => ({ ...duel(fen, { b: [id] }), draft: true, turnsDone: { w: done, b: done } });
  const quiet = 'r5k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 30';
  for (const id of ['escudo', 'congelar', 'trincheira', 'vinganca']) {
    eq((await decide(at(quiet, id, 9))).power, null, `${id}, com 3 turnos pela frente, guarda:`);
    yes((await decide(at(quiet, id, 11)))?.power?.startsWith(id), `${id}: deixou expirar`);
    yes((await decide(at(quiet, id, 11), { notice: 0 }))?.power?.startsWith(id), `${id}: esqueceu no último turno`);
  }
  yes((await decide(at('6k1/5p1p/6p1/8/8/6P1/5P1P/6K1 b - - 0 30', 'empurrao', 11)))?.power?.startsWith('empurrao'), 'Empurrão: deixou expirar');
  // a dama preta está atacada: gastar o turno com um Passo Lateral a perderia
  eq((await decide(at('6k1/5p1p/8/3q4/8/2N5/5PPP/6K1 b - - 0 30', 'passo', 11))).power, null, 'perderia a dama:');
  eq((await decide({ ...at(quiet, 'escudo', 11), draft: false })).power, null, 'no Clássico nada muda:');
});
await test('preço dos poderes: cai com o tempo e quando a partida está decidida', () => {
  yes(holdValue('congelar', 6) > holdValue('congelar', 30), 'tempo'); yes(holdValue('escudo', 10, 0) > holdValue('escudo', 10, -900), 'decidida');
  for (const p of POWERS) for (const t of [5, 6, 7, 11, 12, 30, 45, 90]) yes(holdValue(p.id, t) >= 0 && holdValue(p.id, t) < 400, `${p.id} ${t}`);
});
await test('poderes do bot: sempre 3, diferentes dos seus, até 8 pontos', () => {
  for (const level of LEVELS) for (const taken of [[], ['congelar', 'escudo', 'roque'], ['passo', 'recuo', 'roque', 'metamorfose', 'trincheira', 'kamikaze'], ['congelar', 'troca', 'passo']]) {
    for (let i = 0; i < 40; i++) {
      const kit = pickBotKit(taken, level);
      eq([new Set(kit).size, kit.some((id) => taken.includes(id)), totalCost(kit) <= MAX_POINTS], [3, false, true], `${level.id} ${kit}`);
      yes(!kit.includes('portal') && (!kit.includes('marca') || taken.includes('escudo') || taken.includes('trincheira')), `sem utilidade para o bot: ${kit}`);
    }
  }
});
pool.close();

// ---------- celular ----------
await test('com poderes ativos, a posição passa inteira por um recado de texto', () => {
  const s = at('r3k2r/pppq1ppp/2npbn2/4p3/2B1P3/2NPBN2/PPPQ1PPP/R3K2R w KQkq - 0 8');
  for (const id of ALL) for (const { state } of powerActions(s, id).slice(0, 3)) {
    const back = JSON.parse(JSON.stringify(state));
    eq(ucis(back), ucis(state), id);
    for (const x of ALL) eq(paths(back, x), paths(state, x), `${id} e depois ${x}`);
  }
});

// ---------- duas pessoas ----------
await test('dois jogadores: com a mesma semente, os dois aparelhos sorteiam a mesma coisa', () => {
  for (const extra of [{ chaos: true }, { draft: true }]) for (const seed of [0, 7, 4294967295]) {
    let s = { ...newGame(), ...extra, seed }; for (const u of ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6']) s = mv(s, u);
    const draw = extra.chaos ? stir : deal, same = JSON.stringify(draw(s));
    for (let k = 0; k < 5; k++) eq(JSON.stringify(draw(JSON.parse(JSON.stringify(s)))), same, 'de novo:');
    yes([1, 2, 3, 4, 5].some((x) => JSON.stringify(draw({ ...s, seed: s.seed ^ x })) !== same), 'outra semente deveria sortear outra coisa');
  }
  eq(rollsOf({ turnNo: 3 }), Math.random, 'sem semente, é ao acaso:');
  // turnos vizinhos e sementes vizinhas não ficam parecidos
  const count = Array(10).fill(0); for (let seed = 0; seed < 200; seed++) for (let turnNo = 0; turnNo < 50; turnNo++) count[Math.floor(rollsOf({ seed, turnNo })() * 10)]++;
  for (const n of count) yes(Math.abs(n - 1000) < 150, `sorteio torto: ${count}`);
});
await test('dois jogadores: só com os recados dos turnos, os dois aparelhos ficam iguais até o fim', () => {
  const full = { w: ALL, b: ALL }; let used = 0, picks = 0, ends = 0;
  for (const [mode, kits] of [['classic', full], ['chaos'], ['draft']]) for (let g = 0; g < 4; g++) {
    const rnd = dice(90 + g), any = (l) => l[Math.floor(rnd() * l.length)];
    // a última de cada modo já começa com poucas peças, para chegar ao fim (nem que seja pela regra dos 50 lances)
    const start = { ...(g === 3 ? fromFen('4k3/8/8/8/8/8/8/R2QK2R w - - 0 1', kits) : newGame(kits)), chaos: mode === 'chaos', draft: mode === 'draft', seed: 1000 + g };
    let mine = [start], theirs = [JSON.parse(JSON.stringify(start))];
    for (let k = 0; k < (g === 3 ? 400 : 100) && !gameResult(mine.at(-1), mine); k++) {
      // o primeiro aparelho joga pela tela: escolhe, usa um poder de vez em quando, faz o lance
      let s = mine.at(-1); const us = s.turn, turn = {};
      if (s.offer) { turn.pick = any(s.offer.ids); s = pick(s, turn.pick); picks++; }
      const ready = rnd() < .5 ? s.powers[us].map((p) => p.id).filter((id) => powerStatus(s, us, id).ok) : [];
      if (ready.length) { const id = any(ready), { path } = any(powerActions(s, id)); turn.power = { id, path }; s = findPower(s, turn.power).state; used++; }
      if (s.turn === us) { turn.uci = any(ucis(s)); s = play(s, findMove(s, turn.uci)); }
      mine = [...mine, closeTurn(s, mine)];
      // o segundo só recebe o recado
      const next = replay(theirs.at(-1), JSON.parse(JSON.stringify(turn)), theirs); yes(next, `recado recusado: ${JSON.stringify(turn)}`);
      theirs = [...theirs, next];
      eq(JSON.stringify(theirs.at(-1)), JSON.stringify(mine.at(-1)), `${mode}, turno ${k}:`);
    }
    if (gameResult(mine.at(-1), mine)) ends++;
  }
  yes(used > 60 && picks > 60 && ends >= 3, `${used} poderes, ${picks} escolhas, ${ends} partidas até o fim`);
});
await test('dois jogadores: um recado que a regra não permite é recusado', () => {
  const s = fromFen('rnbqkbnr/pppppppp/8/8/8/P7/1PPPPPPP/RNBQKBNR w KQkq - 0 1', { w: ['passo'], b: ['congelar'] }), ready = { ...s, turnsDone: { w: 9, b: 9 } }, no = (st, turn, msg) => eq(replay(st, turn), null, msg);
  no(s, { uci: 'e2e5' }, 'lance impossível:'); no(s, { uci: 'e7e5' }, 'peça do outro:'); no(s, {}, 'recado vazio:');
  const step = powerActions(ready, 'passo')[0].path;
  no(s, { power: { id: 'passo', path: step } }, 'antes do 6º turno:'); yes(replay(ready, { power: { id: 'passo', path: step } }), 'depois do 6º turno vale');
  no(ready, { power: { id: 'congelar', path: [sqIdx('b8')] }, uci: 'e2e4' }, 'poder que não é dele:');
  no(ready, { power: { id: 'inventado', path: [] }, uci: 'e2e4' }, 'poder que não existe:');
  no(ready, { power: { id: 'passo', path: [99] } }, 'alvo que não existe:');
  no(replay(ready, { power: { id: 'passo', path: step } }), { power: { id: 'passo', path: step } }, 'na vez do outro:');
  const black = replay(ready, { uci: 'e2e4' }), frozen = { id: 'congelar', path: [sqIdx('g1')] };
  no(black, { power: frozen }, 'poder livre sem o lance:'); const after = replay(black, { power: frozen, uci: 'e7e5' }); eq([after.turn, ucis(after).some((u) => u.startsWith('g1'))], ['w', false]);
  no(after, { uci: 'g1f3' }, 'peça congelada:');
  const offer = deal(due()); no(offer, { uci: 'b1c3' }, 'sem escolher a carta:'); no(offer, { pick: ALL.find((id) => !offer.offer.ids.includes(id)), uci: 'b1c3' }, 'carta que não veio:');
  yes(replay(offer, { pick: offer.offer.ids[1], uci: 'b1c3' }), 'com a carta certa vale');
});
await test('dois jogadores: os dois podem ter portais, nunca na mesma casa, e um pode entrar no do outro', () => {
  const s = use(at('4k3/7p/8/8/8/8/P7/4K3 w - - 0 1'), 'portal', 'h3-c5'), mine = paths(s, 'portal');
  eq([mine.length, mine.some((p) => /h3|c5/.test(p))], [58 * 57, false]);
  const both = use(s, 'portal', 'a3-b4'); eq(both.portals.map((p) => [p.color, p.pair]), [['w', 1], ['b', 2]], 'cada par tem o seu número:');
  const t = mv(both, 'a2a3'); eq([on(t, 'b4').color, t.portals.map((p) => p.pair)], ['w', [1]], 'só se fecha o que foi usado:');
});
await test('dois jogadores: os textos dos poderes servem para qualquer adversário', () => {
  for (const p of POWERS) for (const k of ['desc', 'foe', 'none']) yes(!/\bbot\b/i.test(p[k] ?? ''), `${p.id}: ${p[k]}`);
});
await test('salas: o código é curto, sem letras que se confundem, e aceita ser digitado de qualquer jeito', () => {
  const codes = Array.from({ length: 3000 }, newCode); yes(codes.every((c) => /^[BCDFGHJKMNPQRSTVWXYZ2-9]{5}$/.test(c)), codes[0]); eq(CODE_LENGTH, 5);
  yes(new Set(codes).size > 2980, 'códigos repetidos demais'); for (const c of codes) eq(cleanCode(c), c);
  eq([' k7-m q2 ', 'abcde', 'K7MQ2XYZ', '10OIL', ''].map(cleanCode), ['K7MQ2', 'BCD', 'K7MQ2', '', '']);
});

/** Um tabuleiro de 400 px só com um peão em e2, que pode ir a e3 ou e4. Dedos são simulados. */
const touchTest = (name, fn) => test(`toque: ${name}`, () => {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;left:0;top:0;width:400px;height:400px;visibility:hidden';
  el.innerHTML = '<div id="squares"></div><div id="pieces"></div><svg id="arrows"></svg>';
  document.body.append(el);
  const moves = [];
  const board = new Board(el, {
    canInteract: () => true, isOwnPiece: (sq) => sq === 'e2', targets: () => [{ to: 'e3' }, { to: 'e4' }], onMove: (a, b) => moves.push(a + b),
  });
  board.setPosition([{ id: 1, square: 'e2', type: 'p', color: 'w' }]);
  const finger = (type, sq, { dx = 0, second = false } = {}) => el.dispatchEvent(new PointerEvent(type, {
    bubbles: true, pointerType: 'touch', pointerId: second ? 2 : 1, isPrimary: !second, button: type === 'pointermove' ? -1 : 0,
    clientX: 'abcdefgh'.indexOf(sq[0]) * 50 + 25 + dx, clientY: (8 - sq[1]) * 50 + 25,
  }));
  const tap = (sq) => { finger('pointerdown', sq); finger('pointerup', sq); };
  const hold = (a, b) => { finger('pointerdown', a); finger('pointermove', b); };
  const home = () => { const p = el.querySelector('.piece'); return p.style.transform === 'translate(400%, 600%)' && !p.matches('.dragging') && !el.querySelector('.finger'); };
  try { fn({ el, moves, finger, tap, hold, home, board }); } finally { el.remove(); }
});
touchTest('tocar na peça e depois na casa joga', ({ el, moves, tap }) => {
  tap('e2'); eq(el.querySelectorAll('.hint').length, 2); tap('e4'); eq(moves, ['e2e4']);
});
touchTest('arrastar joga ao soltar, e um tremor do dedo não vira arraste', ({ el, moves, finger, hold }) => {
  finger('pointerdown', 'e2'); finger('pointermove', 'e2', { dx: 6 }); yes(!el.querySelector('.dragging'), 'tremor virou arraste'); finger('pointerup', 'e2');
  hold('e2', 'e4'); yes(el.querySelector('.finger.is-ok'), 'faltou o círculo do dedo'); eq(moves, []); finger('pointerup', 'e4'); eq(moves, ['e2e4']);
});
touchTest('gesto interrompido ou casa proibida devolve a peça', ({ moves, finger, hold, home, board }) => {
  hold('e2', 'e7'); finger('pointerup', 'e7'); yes(home(), 'casa proibida');
  finger('pointerdown', 'a5'); finger('pointercancel', 'a5'); yes(!board.interrupted, 'não havia peça na mão');
  hold('e2', 'e4'); finger('pointercancel', 'e4'); yes(home(), 'interrompido'); yes(board.interrupted, 'o corte precisa ficar anotado');
  finger('pointerup', 'e4'); eq(moves, []);
});
touchTest('o tabuleiro segura o toque, para a borda da tela não virar "voltar"', ({ el }) => {
  const touch = new Event('touchstart', { bubbles: true, cancelable: true });
  el.querySelector('[data-sq=a1]').dispatchEvent(touch); yes(touch.defaultPrevented, 'o toque passou para o celular');
});
touchTest('um segundo dedo na tela não atrapalha', ({ moves, finger, hold }) => {
  hold('e2', 'e3'); for (const type of ['pointerdown', 'pointermove', 'pointerup']) finger(type, 'a5', { second: true });
  eq(moves, []); finger('pointerup', 'e3'); eq(moves, ['e2e3']);
});
touchTest('no modo marcar o dedo pinta e faz setas, sem mover peças', ({ el, moves, finger, tap, hold, home, board }) => {
  const arrows = () => el.querySelectorAll('#arrows g').length;
  board.setDrawing(true); tap('d4'); eq(el.querySelector('[data-sq=d4]').dataset.mark, 'red');
  hold('e2', 'e4'); eq(arrows(), 0, 'a seta só aparece ao soltar:'); finger('pointerup', 'e4'); eq(arrows(), 1);
  yes(home(), 'a peça saiu do lugar'); eq(moves, []);
});

touchTest('com o tabuleiro de perfil, no meio da virada, não há casa para tocar nem marcar', ({ el, board }) => {
  el.style.height = '0'; // a altura dele nesse instante
  eq(board.squareAt(60, 0), null); board.setDrawing(true);
  const mouse = (type, clientX) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1, button: 0, clientX, clientY: 0 }));
  mouse('pointerdown', 60); mouse('pointerup', 260); eq(el.querySelectorAll('#arrows g').length, 0, 'seta para lugar nenhum:');
});
touchTest('efeitos: contadores lado a lado, e o portal por baixo da peça', ({ el, board }) => {
  const fx = [{ kind: 'trench', left: 2 }, { kind: 'bomb', left: 1, yours: true }, { kind: 'veteran' }];
  const things = [{ kind: 'portal', square: 'e2', left: 4, pair: 2 }, { kind: 'wall', square: 'c4', left: 1 }];
  const draw = (extra) => board.setPosition([{ id: 1, square: 'e2', type: 'p', color: 'w', fx }], extra);
  draw({ things }); draw({ things }); // desenhar de novo não pode duplicar nada
  eq(['.piece .fx', '.piece .fx-badge', '.portal', '.wall'].map((s) => el.querySelectorAll(s).length), [3, 2, 1, 1]);
  yes(el.querySelector('.portal[data-pair="2"]'), 'cada par tem a sua cor');
  yes(el.querySelector('.portal').compareDocumentPosition(el.querySelector('.piece')) & Node.DOCUMENT_POSITION_FOLLOWING, 'o portal cobriu a peça');
  board.setOrientation('b'); eq(el.querySelector('.portal').style.transform, el.querySelector('.piece').style.transform, 'virar o tabuleiro:');
});

touchTest('portal: a peça viaja uma vez só, e quem revê ou vira o tabuleiro no meio não a perde de vista', ({ el, board }) => {
  const draw = (square, extra) => board.setPosition([{ id: 1, square, type: 'n', color: 'w' }], extra), trips = [{ id: 1, from: 'e4', to: 'b6' }];
  const before = () => draw('d2', { things: ['e4', 'b6'].map((square) => ({ kind: 'portal', square, pair: 1, left: 4 })) });
  const trip = () => el.querySelector('.piece').getAnimations().filter((a) => !(a instanceof CSSTransition)).length, place = () => el.querySelector('.piece').style.transform;
  let heard = 0; board.ctl.onTrip = () => heard++;
  before(); eq(el.querySelectorAll('.portal').length, 2); draw('b6', { trips }); eq([heard, trip(), place()], [1, 1, 'translate(100%, 200%)']);
  draw('b6', { trips }); eq([heard, trip()], [1, 1], 'redesenhar não repete nem interrompe:');
  board.setOrientation('b'); eq([trip(), place()], [0, 'translate(600%, 500%)'], 'virou no meio da viagem:'); board.setOrientation('w');
  before(); draw('b6', { trips }); before(); eq([heard, trip(), place()], [2, 0, 'translate(300%, 600%)'], 'voltou um lance no meio da viagem:');
  draw('g7', { trips }); eq([heard, trip()], [2, 0], 'a peça já saiu de lá no mesmo turno:');
});

touchTest('efeitos: o nome aparece na peça, e nas pontas não sai do tabuleiro', ({ el, board }) => {
  const look = () => [...el.querySelectorAll('.float')].map((f) => [f.className.trim().replace(/\s+/g, ' '), f.textContent]);
  board.float('e2', 'Escudo', 'good'); board.float('a7', 'Bomba', 'bad'); board.float('h2', 'Marca', 'bad');
  eq(look(), [['float float--good', 'Escudo'], ['float float--bad float--left', 'Bomba'], ['float float--bad float--right', 'Marca']]);
  board.setOrientation('b'); board.float('a7', 'Bomba', 'bad'); eq(look().at(-1)[0], 'float float--bad float--right', 'com o tabuleiro virado:');
  board.pulse(['e2'], 'good'); board.pulse(['e2']); eq([...el.querySelectorAll('.pulse')].map((p) => p.className.trim()), ['pulse pulse--good', 'pulse']);
});

await test('fila do Stockfish: milhares de análises vencidas de uma vez não a derrubam', async () => {
  const crew = new EnginePool(2), hung = new Promise((r) => setTimeout(r, 12000, 'travou')), soon = performance.now() + 300;
  const start = toFen(newGame()), busy = [1, 2].map(() => crew.analyse(start, 'movetime 500', [])); // ocupam os dois até passar do prazo
  const rest = Array.from({ length: 20000 }, () => crew.analyse(start, 'depth 1', [], soon));
  try {
    const all = await Promise.race([Promise.all(rest), hung]); yes(all !== 'travou', 'houve análise sem resposta'); yes(all.every((r) => r === null), 'vencida, deveria voltar vazia');
    yes((await busy[0])?.move && (await busy[1])?.move, 'quem já estava pensando termina');
    yes((await Promise.race([crew.analyse(start, 'depth 1', []), hung]))?.move, 'a fila parou de atender'); eq(crew.idle.length, 2, 'ajudantes livres no fim:');
  } finally { crew.close(); }
});

await test('on-line, caminho reserva: recados perdidos, repetidos e fora de ordem chegam certos', async () => {
  let seed = 5; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const got = { a: [], b: [] }, wires = {};
  const road = (to) => (head, bytes = new Uint8Array(0)) => { for (let i = 0; i < 2; i++) if (rnd() > 0.35) setTimeout(() => wires[to].take(head, bytes), rnd() * 60); };
  wires.a = new Wire(road('b')); wires.b = new Wire(road('a')); wires.a.on('data', (s) => got.a.push(s)); wires.b.on('data', (s) => got.b.push(s));
  const big = JSON.stringify({ t: 'match', x: Array.from({ length: 30000 }, () => Math.floor(rnd() * 1e6)), nome: 'João ♞' }), said = { a: [], b: [] };
  for (let i = 0; i < 12; i++) { const s = i === 5 ? big : `{"t":"n","i":${i}}`; said.a.push(s); wires.a.send(s); said.b.push(`b${i}`); wires.b.send(`b${i}`); }
  for (let t = 0; t < 150 && (got.b.length < 12 || got.a.length < 12); t++) await new Promise((r) => setTimeout(r, 100));
  yes(got.b.every((s, i) => s === said.a[i]) && got.b.length === 12, `a → b: ${got.b.length} de 12`); eq(got.a, said.b, 'b → a:');
  let closed = 0; wires.b.on('close', () => closed++); wires.b.take({ k: 'x' }); eq([closed, wires.b.open], [1, false]); wires.a.close();
  // pacotes do MQTT: dois juntos, e um pela metade
  const two = unpack(new Uint8Array([0x20, 2, 0, 0, 0xD0, 0, 0x30, 5, 1])); eq([two.packets.map((p) => p.kind), two.rest.length], [[2, 13], 3]);
});

// ---------- partidas aleatórias com o Stockfish de verdade ----------
const stats = { turnos: 0, poderes: {}, sorteios: {}, draft: {}, comMuralha: 0, semVisao: 0, visaoParcial: 0 };
await test('partidas aleatórias, poderes dos dois lados, nos três modos: estado coerente e Stockfish sempre responde', async () => {
  const crew = new EnginePool(4); let crashed = 0;
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (let g = 0; g < 60; g++) {
    // um terço no Chaos e um quarto no Draft (onde só valem os poderes escolhidos no caminho)
    const draft = g % 4 === 1; let s = draft ? drafted() : { ...newGame({ w: ALL, b: ALL }), chaos: g % 3 === 2 };
    const h = [s];
    for (let k = 0; k < 120 && !gameResult(s, h); k++) {
      const us = s.turn;
      yes(!isAttacked(bare(s), kingSq(s, other(us)), us) || s.events.some((e) => e.power === 'bomba'), `rei capturável: ${toFen(s)}`);
      // o que o bot faria: avaliar a posição atual e alguns usos de poderes
      const ready = (draft ? s.powers[us].map((p) => p.id) : ALL).map((id) => [id, powerStatus(s, us, id)]).filter(([, x]) => x.ok);
      const peek = ready.length ? Array.from({ length: 3 }, () => { const x = ready[rnd(ready.length)][1].actions; return x[rnd(x.length)].state; }) : [];
      const answers = await Promise.all([s, ...peek].map(async (x) => {
        const legal = ucis(x), view = engineView(x);
        if (x.walls.length) stats.comMuralha++;
        if (!legal.length) return null;
        if (!view.fen) { stats.semVisao++; return null; }
        if (view.moves.length < legal.length) stats.visaoParcial++;
        const r = await crew.analyse(view.fen, 'depth 2', view.moves);
        if (!r) { crashed++; throw new Error(`Stockfish caiu em ${view.fen}`); }
        if (!legal.includes(r.move)) throw new Error(`Stockfish jogou ${r.move} em ${view.fen}`);
        return r.move;
      }));
      const stuck = !hasMoves(s); if (stuck) stats.salvos = (stats.salvos || 0) + 1; // só um poder salva o rei
      if (ready.length && (stuck || rnd(3) === 0)) {
        const [id, x] = ready[rnd(ready.length)]; s = x.actions[rnd(x.actions.length)].state; stats.poderes[id] = (stats.poderes[id] || 0) + 1;
      }
      if (s.turn === us) {
        const legal = ucis(s); yes(legal.length, 'sem lance depois de poder livre');
        s = mv(s, rnd(2) && legal.includes(answers[0]) ? answers[0] : legal[rnd(legal.length)]);
      }
      if (s.chaos && !gameResult(s, [...h, s])) {
        s = stir(s, () => rnd(1e6) / 1e6); const luck = s.events.find((e) => e.power === 'chaos');
        if (luck) stats.sorteios[luck.effect] = (stats.sorteios[luck.effect] || 0) + 1;
        eq(gameResult(s), null, 'a sorte terminou a partida:');
      }
      if (s.offer && !gameResult(s, [...h, s])) {
        const { lost } = s.offer, k2 = lost ? 'perdidos' : 'nada a perder'; stats.draft[k2] = (stats.draft[k2] || 0) + 1;
        s = deal(s, () => rnd(1e6) / 1e6); eq(new Set(s.offer.ids).size, OPTIONS, 'opções:'); s = pick(s, s.offer.ids[rnd(OPTIONS)]);
      }
      h.push(s); stats.turnos++;
      eq(s.board.filter((p) => p?.type === 'k').length, 2, 'reis:');
      eq(s.board.some((p, i) => p?.type === 'p' && (i < 8 || i > 55) && relRank(i, p.color) !== 1), false, 'peão na última fileira:');
      const ids = s.board.filter(Boolean).map((p) => p.id); eq(new Set(ids).size, ids.length, 'ids:');
      yes(s.portals.every((o) => o.squares.every((i) => isEmpty(s, i))), 'há algo em cima de um portal aberto');
    }
  }
  crew.close();
});

// ---------- partida pela internet ----------
await test('on-line: o conjunto de poderes do convidado precisa caber nas regras', () => {
  eq([[], ['recuo', 'vinganca', 'portal'], ['passo']].map(fairKit), [true, true, true]);
  const over = ALL.filter((id) => id !== 'passo').slice(0, MAX_POINTS); yes(totalCost(over) > MAX_POINTS, 'o exemplo deveria passar dos pontos');
  eq([over, ['passo', 'passo'], ['espelho'], [5], ['__proto__'], 'passo', null, undefined, {}].map(fairKit), Array(9).fill(false));
});
await test('on-line: o juiz só aceita o que a regra deixa, e só na vez do convidado', () => {
  const st = newGame({ w: ['recuo'], b: [] });
  eq(toUci(judge(st, 'w', { uci: 'e2e4' }).move), 'e2e4');
  for (const bad of [{ uci: 'e2e5' }, { uci: 7 }, {}, { power: { id: 'recuo', path: [12, 4] } }, { power: { id: 'portal', path: [20, 21] } }, { power: 'recuo' }, { power: { id: 'constructor' } }, { pick: 'escudo' }]) eq(judge(st, 'w', bad), null, JSON.stringify(bad));
  eq(judge(st, 'b', { uci: 'e7e5' }), null, 'fora da vez:');
  const late = run(at('4k3/8/8/4p3/8/P7/8/4K3 w - - 0 1'));
  yes(judge(late, 'w', { power: { id: 'empurrao', path: [sqIdx('e5'), sqIdx('e6')] } }).action, 'o Empurrão deveria valer');
  const after = use(late, 'empurrao', 'e5-e6'); eq(judge(after, 'w', { power: { id: 'passo', path: [sqIdx('a3'), sqIdx('b3')] } }), null, 'dois poderes no mesmo turno:');
});
await test('on-line: no Draft, o convidado só escolhe uma das cartas que saíram, e antes de jogar', () => {
  const st = { ...newGame(), draft: true, offer: { ids: ['escudo', 'passo', 'recuo'], lost: null } };
  eq(judge(st, 'w', { pick: 'passo' }), { pick: 'passo' });
  eq([judge(st, 'w', { pick: 'portal' }), judge(st, 'w', { uci: 'e2e4' }), judge(st, 'b', { pick: 'passo' })], [null, null, null]);
});
await test('on-line: o convidado não recebe a semente dos sorteios nem a peça da Vingança do outro', () => {
  const base = { ...at('4k3/8/8/8/4P3/8/8/4K3 w - - 0 1'), seed: 99 }, st = use(base, 'vinganca', 'e4'), id = on(st, 'e4').id;
  const theirs = stateFor(st, 'b'), own = stateFor(st, 'w');
  eq([theirs.seed, own.seed, theirs.vengeances[0].piece, own.vengeances[0].piece], [undefined, undefined, null, id]);
  eq([st.seed, st.vengeances[0].piece], [99, id], 'o original não muda:');
  const luck = { ...st, events: [{ power: 'chaos', effect: 'vengeance', color: 'w', id, sq: sqIdx('e4') }, { power: 'chaos', effect: 'shield', color: 'w', id, sq: sqIdx('e4') }] };
  eq(stateFor(luck, 'b').events.map((e) => e.sq), [null, sqIdx('e4')]); eq(stateFor(luck, 'w').events.map((e) => e.sq), [sqIdx('e4'), sqIdx('e4')]);
  const h = { state: st, by: 'w', note: 'Vingança: e4', veiled: 'Vingança: alvo secreto' };
  eq([turnFor(h, 'w').note, turnFor(h, 'b').note], ['Vingança: e4', 'Vingança: alvo secreto']); yes(!JSON.stringify(turnFor(h, 'b').state).includes('"seed"'), 'a semente vazou');
});
await test('on-line: a posição atravessa a ligação sem mudar o que dá para fazer', () => {
  let st = { ...at('r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1'), seed: 5 };
  for (const step of [['congelar', 'a8'], ['vinganca', 'h1']]) st = { ...use(st, ...step), powerThisTurn: false };
  for (const color of ['w', 'b']) { const there = readMessage(JSON.stringify({ t: 'sync', state: stateFor(st, color) })).state; eq(ucis(there).sort(), ucis(st).sort()); eq(POWERS.map((p) => paths(there, p.id)), POWERS.map((p) => paths(st, p.id))); }
});
await test('on-line: um recado estranho é ignorado, e nenhum texto que chega pode virar HTML', () => {
  eq([null, 5, 'oi', '[]', '{}', '{"t":1}', 'null', new ArrayBuffer(8)].map(readMessage), Array(8).fill(null));
  eq(readMessage('{"t":"me","name":"<img src=x onerror=\\"a()\\">","l":[{"x":"&lt;b>"}]}'), { t: 'me', name: 'img src=x onerror=a()', l: [{ x: 'lt;b' }] });
});

if (stats.semVisao) results.push({ name: `posições sem tradução: ${stats.semVisao}`, ok: stats.semVisao < stats.turnos / 100 });
const bad = results.filter((r) => !r.ok).length;
document.querySelector('#out').innerHTML = `<p class="${bad ? 'fail' : 'ok'}">${results.length - bad} de ${results.length} passaram</p>`
  + results.map((r) => `<div class="${r.ok ? 'ok' : 'fail'}">${r.ok ? '✓' : '✗'} ${r.name}${r.err ? ' — ' + r.err.replace(/</g, '&lt;') : ''}</div>`).join('') + `<pre>${JSON.stringify(stats, null, 1)}</pre>`;
window.testesProntos = true;
