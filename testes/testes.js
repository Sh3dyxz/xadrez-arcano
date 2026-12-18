// Abra http://localhost:8777/testes/index.html com o jogo rodando para conferir as regras.
import {
  fromFen, newGame, legalMoves, play, endTurn, sqIdx, sqName, toUci, toSan, toFen, inCheck, isAttacked, kingSq, gameResult, engineView, other,
} from '../js/rules.js';
import { powerActions, powerStatus } from '../js/power-rules.js';
import { POWERS, MAX_POINTS, totalCost } from '../js/powers.js';
import { Engine, EnginePool } from '../js/engine.js';
import { Brain } from '../js/brain.js';
import { pickBotKit, holdValue } from '../js/power-values.js';
import { LEVELS } from '../js/levels.js';

const results = [];
const test = async (name, fn) => {
  try { await fn(); results.push({ name, ok: true }); } catch (e) { results.push({ name, ok: false, err: e.message }); }
};
const eq = (a, b, msg = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg} esperado ${JSON.stringify(b)}, veio ${JSON.stringify(a)}`); };
const yes = (v, msg) => { if (!v) throw new Error(msg); };

const ALL = POWERS.map((p) => p.id);
const at = (fen) => { const s = fromFen(fen, { w: ALL, b: ALL }); s.turnsDone = { w: 9, b: 9 }; return s; };
const paths = (st, id) => powerActions(st, id).map((a) => a.path.map((x) => (typeof x === 'number' ? sqName(x) : x)).join('-')).sort();
const use = (st, id, path) => {
  const a = powerActions(st, id).find((x) => x.path.map((y) => (typeof y === 'number' ? sqName(y) : y)).join('-') === path);
  if (!a) throw new Error(`${id} ${path} deveria ser possível; opções: ${paths(st, id)}`);
  return a.state;
};
const ucis = (st) => legalMoves(st).map(toUci);
const mv = (st, uci) => { const m = legalMoves(st).find((x) => toUci(x) === uci); if (!m) throw new Error(`${uci} não é legal`); return play(st, m); };
const perft = (st, d) => { const ms = legalMoves(st); return d === 1 ? ms.length : ms.reduce((n, m) => n + perft(play(st, m), d - 1), 0); };

// ---------- xadrez oficial ----------
for (const [name, fen, counts] of [
  ['inicial', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', [20, 400, 8902]],
  ['roques e cravadas', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039]],
  ['en passant', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812]],
  ['promoções', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467]],
]) await test(`contagem oficial de lances: ${name}`, () => counts.forEach((n, i) => eq(perft(fromFen(fen), i + 1), n, `nível ${i + 1}:`)));

await test('mate, afogamento e material insuficiente', () => {
  eq(gameResult(fromFen('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3')), 'checkmate');
  eq(gameResult(fromFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')), 'stalemate');
  eq(gameResult(fromFen('7k/8/6K1/8/8/8/8/6B1 b - - 0 1')), 'material');
  const r = at('7k/8/6K1/8/8/8/8/6B1 b - - 0 1'); r.captured.w.push('p');
  eq(gameResult(r), null, 'com Renascimento disponível:');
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
await test('em xeque: só poderes livres; poder não dá xeque nem expõe o próprio rei', () => {
  const s = at('4k3/8/8/8/8/8/P3r3/4K2N w - - 0 1');
  eq(powerActions(s, 'passo'), []); eq(paths(s, 'trincheira'), ['a2']);
  eq(paths(at('4k3/8/8/1N6/8/8/8/4K3 w - - 0 1'), 'metamorfose'), [], 'bispo em b5 daria xeque:');
  eq(paths(at('4r1k1/8/8/8/8/4P3/8/4K3 w - - 0 1'), 'passo'), [], 'peão cravado:');
});

// ---------- cada poder ----------
await test('Passo Lateral e Recuo: sem recuperar o avanço duplo', () => {
  const s = at('4k3/8/8/8/8/P7/1P6/4K3 w - - 0 1');
  eq(paths(s, 'passo'), ['a3-b3', 'b2-a2', 'b2-c2']); eq(paths(s, 'recuo'), ['a3-a2']);
  const t = mv(use(s, 'recuo', 'a3-a2'), 'e8e7');
  eq([ucis(t).includes('a2a4'), ucis(t).includes('b2b4')], [false, true]);
  eq(paths(at('4k3/p7/1p6/8/8/8/8/4K3 b - - 0 1'), 'recuo'), ['b6-b7'], 'pretas recuam para cima:');
});
await test('Roque Tardio', () => {
  eq(paths(at('4k3/8/8/8/8/8/8/R3K2R w - - 0 1'), 'roque'), ['c1', 'g1']);
  eq(paths(at('5rk1/8/8/8/8/8/8/R3K2R w - - 0 1'), 'roque'), ['c1'], 'f1 atacada:');
  eq(paths(at('3k4/8/8/8/8/8/8/R3K3 w - - 0 1'), 'roque'), [], 'torre em d1 daria xeque:');
  const t = use(at('4k3/8/8/8/8/8/8/4K2R w - - 0 1'), 'roque', 'g1'); eq([t.board[6].type, t.board[5].type], ['k', 'r']);
});
await test('Metamorfose e Promoção Antecipada', () => {
  eq(use(at('4k3/8/8/8/8/8/8/1N2K3 w - - 0 1'), 'metamorfose', 'b1').board[1].type, 'b');
  eq(paths(at('7k/8/P7/1P6/8/8/8/4K3 w - - 0 1'), 'promocao'), ['a6-b', 'a6-n']);
  eq(paths(at('4k3/8/8/8/8/p7/8/4K3 b - - 0 1'), 'promocao'), ['a3-b', 'a3-n']);
  eq(paths(at('8/1k6/3P4/8/8/8/8/4K3 w - - 0 1'), 'promocao'), ['d6-b'], 'cavalo daria xeque:');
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
await test('Empurrão', () => {
  const s = at('4k3/p7/1p6/8/8/8/8/4K3 w - - 0 1'); eq(paths(s, 'empurrao'), ['b6-b7']);
  eq(ucis(use(s, 'empurrao', 'b6-b7')).includes('b7b5'), false);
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
  const k = mv(use(at('3rk3/8/8/8/8/2N5/8/K7 w - - 0 1'), 'escudo', 'c3'), 'c3d5'); eq(!!k.board[sqIdx('d5')].shield, true, 'sem xeque, mantém:');
  const q = mv(use(at('2r1k3/8/8/3N4/8/8/8/K7 w - - 0 1'), 'escudo', 'd5'), 'd5c7'); eq([q.board[sqIdx('c7')].shield, ucis(q).includes('c8c7')], [undefined, true], 'deu xeque, quebra:');
});
await test('Congelar: não se move, continua atacando, não causa falta de lances', () => {
  const s = at('4k3/8/8/3r4/8/8/8/2K5 w - - 0 1'); eq(paths(s, 'congelar'), ['d5']);
  const t = use(s, 'congelar', 'd5'); eq(ucis(t).includes('c1d1'), false);
  eq(ucis(mv(t, 'c1b1')).some((u) => u.startsWith('d5')), false);
  // só o peão pode se mover: congelá-lo deixaria as pretas sem lance
  const z = at('7k/5K2/8/p7/8/8/8/6Q1 w - - 0 1');
  for (const m of legalMoves(use(z, 'congelar', 'a5'))) {
    const n = play(use(z, 'congelar', 'a5'), m); yes(legalMoves(n).length || gameResult({ ...n, board: n.board.map((p) => p && { ...p, frozen: undefined }) }) === 'checkmate', toUci(m));
  }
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

// ---------- o cérebro de poderes ----------
const pool = new EnginePool(4), brain = new Brain(pool);
const MIND = { ...LEVELS.find((l) => l.id === 'mestre').mind, time: 60000, strict: true }; // a configuração real, sem pressa
/** Posição com poderes só de alguns: kit = { w: [...], b: [...] }. */
const duel = (fen, kit) => { const s = fromFen(fen, { w: [], b: [], ...kit }); s.turnsDone = { w: 9, b: 9 }; return s; };
const decide = async (st, extra = {}) => {
  const base = (await pool.analyse(toFen(st), 'depth 12', [])).move;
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
await test('preço dos poderes: cai com o tempo e quando a partida está decidida', () => {
  yes(holdValue('congelar', 6) > holdValue('congelar', 30), 'tempo'); yes(holdValue('escudo', 10, 0) > holdValue('escudo', 10, -900), 'decidida');
  for (const p of POWERS) for (const t of [5, 6, 7, 11, 12, 30, 45, 90]) yes(holdValue(p.id, t) >= 0 && holdValue(p.id, t) < 400, `${p.id} ${t}`);
});
await test('poderes do bot: sempre 3, diferentes dos seus, até 8 pontos', () => {
  for (const level of LEVELS) for (const taken of [[], ['congelar', 'escudo', 'roque'], ['passo', 'recuo', 'roque', 'metamorfose', 'trincheira', 'kamikaze'], ['congelar', 'troca', 'passo']]) {
    for (let i = 0; i < 40; i++) {
      const kit = pickBotKit(taken, level);
      eq([new Set(kit).size, kit.some((id) => taken.includes(id)), totalCost(kit) <= MAX_POINTS], [3, false, true], `${level.id} ${kit}`);
    }
  }
});
pool.close();

// ---------- partidas aleatórias com o Stockfish de verdade ----------
const stats = { turnos: 0, poderes: {}, comMuralha: 0, semVisao: 0, visaoParcial: 0 };
await test('partidas aleatórias, poderes dos dois lados: estado coerente e Stockfish sempre responde', async () => {
  const crew = new EnginePool(4); let crashed = 0;
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (let g = 0; g < 40; g++) {
    let s = newGame({ w: ALL, b: ALL });
    const h = [s];
    for (let k = 0; k < 120 && !gameResult(s, h); k++) {
      const us = s.turn;
      yes(!isAttacked(s, kingSq(s, other(us)), us), `rei capturável: ${toFen(s)}`);
      // o que o bot faria: avaliar a posição atual e alguns usos de poderes
      const ready = ALL.map((id) => [id, powerStatus(s, us, id)]).filter(([, x]) => x.ok);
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
      if (ready.length && rnd(3) === 0) {
        const [id, x] = ready[rnd(ready.length)]; s = x.actions[rnd(x.actions.length)].state; stats.poderes[id] = (stats.poderes[id] || 0) + 1;
      }
      if (s.turn === us) {
        const legal = ucis(s); yes(legal.length, 'sem lance depois de poder livre');
        s = mv(s, rnd(2) && legal.includes(answers[0]) ? answers[0] : legal[rnd(legal.length)]);
      }
      h.push(s); stats.turnos++;
      eq(s.board.filter((p) => p?.type === 'k').length, 2, 'reis:');
      eq(s.board.some((p, i) => p?.type === 'p' && (i < 8 || i > 55)), false, 'peão na ponta:');
      const ids = s.board.filter(Boolean).map((p) => p.id); eq(new Set(ids).size, ids.length, 'ids:');
    }
  }
  crew.close();
});

if (stats.semVisao) results.push({ name: `posições sem tradução: ${stats.semVisao}`, ok: stats.semVisao < stats.turnos / 100 });
const bad = results.filter((r) => !r.ok).length;
document.querySelector('#out').innerHTML = `<p class="${bad ? 'fail' : 'ok'}">${results.length - bad} de ${results.length} passaram</p>`
  + results.map((r) => `<div class="${r.ok ? 'ok' : 'fail'}">${r.ok ? '✓' : '✗'} ${r.name}${r.err ? ' — ' + r.err.replace(/</g, '&lt;') : ''}</div>`).join('') + `<pre>${JSON.stringify(stats, null, 1)}</pre>`;
window.testesProntos = true;
