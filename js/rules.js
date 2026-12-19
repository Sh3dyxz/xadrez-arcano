// O "juiz" do jogo: regras oficiais do xadrez + o estado extra dos poderes
// (escudos, muralhas, bombas, portais...). Os poderes em si ficam em power-rules.js.
//
// O estado nunca é modificado: cada lance devolve um estado NOVO. Assim, guardar
// o histórico da partida é só guardar a lista de estados.
//
// Casas são números de 0 (a1) a 63 (h8). Peça: { id, type, color, hasMoved } e, às vezes:
//   shield, trench, frozen, marked, crown: último turno em que o efeito ainda vale
//   bomb: turno no fim do qual o peão explode
//   veteran: true se o peão também captura (e ataca) reto para a frente

import { canEscape, lockedTurns } from './power-rules.js';
import { picksNext } from './draft.js';

/** Modo Draft (ver draft.js): a cada quantos turnos cada jogador escolhe um poder novo. */
export const DRAFT_TURNS = 3;
/** Vingança: por quantos turnos do dono fica congelada a peça que capturou. */
export const ICE_TURNS = 3;

export const sqName = (i) => 'abcdefgh'[i & 7] + ((i >> 3) + 1);
export const sqIdx = (s) => 'abcdefgh'.indexOf(s[0]) + (+s[1] - 1) * 8;
export const other = (c) => (c === 'w' ? 'b' : 'w');
export const forward = (c) => (c === 'w' ? 1 : -1);
/** Fileira relativa ao dono: 1 = fileira inicial das peças dele, 8 = promoção. */
export const relRank = (i, c) => (c === 'w' ? (i >> 3) + 1 : 8 - (i >> 3));
/** A casa fica na 1ª ou na última fileira? */
export const onEdge = (i) => i < 8 || i > 55;
/** Anda df colunas e dr fileiras; -1 se sair do tabuleiro. */
export const step = (i, df, dr) => {
  const f = (i & 7) + df, r = (i >> 3) + dr;
  return f < 0 || f > 7 || r < 0 || r > 7 ? -1 : r * 8 + f;
};

export const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ALL8 = [...ORTHO, ...DIAG];
const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
/** O salto do Cavalo Camelo: 3 casas numa direção e 1 para o lado. */
export const CAMEL = [[3, 1], [3, -1], [-3, 1], [-3, -1], [1, 3], [1, -3], [-1, 3], [-1, -3]];
export const SLIDES = { b: DIAG, r: ORTHO, q: ALL8 };

export const neighbors = (i) => ALL8.map(([f, r]) => step(i, f, r)).filter((t) => t >= 0);

// ---------- criação ----------
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Efeitos que não ficam numa peça. "until" é o último turno em que cada um ainda vale. */
export const NO_EFFECTS = {
  walls: [],      // Muralha e Rastro: { sq, until }
  portals: [],    // Portal: { color, squares: [a, b], pair, until }. pair: número do par, para saber qual leva a qual
  guards: [],     // Guarda-Costas: { piece, pawn, until }, com os ids das duas peças
  vengeances: [], // Vingança: { color, piece, until }, com o id da peça marcada (null = segredo do outro)
  bans: [],       // Proibição: { color, until }, em que color é quem está proibido
  events: [],     // o que aconteceu sozinho no último turno (bomba, Guarda-Costas, Vingança, portal, sorteio do Chaos)
};
const LASTING = ['walls', 'portals', 'guards', 'vengeances', 'bans'];
/** O estado como esta cor o conhece: a Vingança é secreta, e o outro lado só sabe que ela está ativa. */
export const hideSecrets = (st, color) => (st.vengeances.length
  ? { ...st, vengeances: st.vengeances.map((v) => (v.color === color ? v : { ...v, piece: null })) } : st);

/** Efeitos que ficam numa peça e têm prazo. */
const TIMED = ['shield', 'trench', 'frozen', 'marked', 'crown'];

export function fromFen(fen, powers = { w: [], b: [] }) {
  const [rows, turn, castling = '-', ep = '-', half = '0', full = '1'] = fen.split(' ');
  const board = Array(64).fill(null);
  let nextId = 1;
  rows.split('/').forEach((row, k) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { f += +ch; continue; }
      const color = ch === ch.toUpperCase() ? 'w' : 'b';
      const type = ch.toLowerCase();
      const i = (7 - k) * 8 + f++;
      board[i] = { id: nextId++, type, color, hasMoved: !(type === 'p' && relRank(i, color) === 2) };
    }
  });
  const unmoved = (i) => { if (board[i]) board[i].hasMoved = false; };
  for (const c of castling) {
    if (c === '-') continue;
    const base = c === c.toUpperCase() ? 0 : 56;
    unmoved(base + 4);
    unmoved(base + (c.toLowerCase() === 'k' ? 7 : 0));
  }
  return {
    ...NO_EFFECTS,
    board, turn, nextId,
    ep: ep === '-' ? null : sqIdx(ep),
    half: +half, full: +full,
    turnNo: 1,                         // contador global de turnos
    turnsDone: { w: 0, b: 0 },         // turnos já concluídos por cada jogador
    captured: { w: [], b: [] },        // tipos das peças perdidas por cada cor
    powers: { w: powers.w.map((id) => ({ id, used: false })), b: powers.b.map((id) => ({ id, used: false })) },
    powerThisTurn: false,              // já usou um poder livre neste turno?
    lastPower: { w: null, b: null },   // último poder que cada cor usou
  };
}
export const newGame = (powers) => fromFen(START_FEN, powers);

/**
 * O gerador dos sorteios deste turno (Chaos e Draft). Sai da semente da partida (seed) e do número do turno: dois
 * aparelhos com a mesma partida sorteiam a mesma coisa, e pedir de novo não muda o resultado. Sem semente, é ao acaso.
 */
export function rollsOf({ seed, turnNo }) {
  if (seed == null) return Math.random;
  let a = (seed ^ Math.imul(turnNo, 0x9e3779b9)) | 0;
  return () => { // mulberry32
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- ataques ----------
export const isWall = (st, i) => st.walls.some((w) => w.sq === i);
export const isEmpty = (st, i) => !st.board[i] && !isWall(st, i);
export const isImmune = (p) => !!(p.shield || p.trench);
export const isStuck = (p) => !!(p.frozen || p.trench);

/** Casas que uma peça em i alcança andando nessas direções, até a primeira peça ou muralha. */
function rays(st, i, dirs) {
  const out = [];
  for (const [f, r] of dirs) {
    for (let t = step(i, f, r); t >= 0 && !isWall(st, t); t = step(t, f, r)) {
      out.push(t);
      if (st.board[t]) break;
    }
  }
  return out;
}

/** Casas atacadas pela peça em i (peça congelada ou entrincheirada continua atacando). */
export function attacksFrom(st, i) {
  const p = st.board[i];
  if (SLIDES[p.type]) return rays(st, i, SLIDES[p.type]);
  const steps = p.type === 'n' ? KNIGHT : p.type === 'k' ? ALL8 : [[-1, forward(p.color)], [1, forward(p.color)]];
  return steps.map(([f, r]) => step(i, f, r)).filter((t) => t >= 0 && !isWall(st, t));
}

/** A casa logo à frente do Peão Veterano em i, que ele também ataca; -1 se a peça não for um. */
const veteranHit = (st, i) => (st.board[i]?.veteran ? step(i, 0, forward(st.board[i].color)) : -1);

const holds = (st, c, id) => st.powers[c].some((p) => p.id === id && !p.used);
/** Esta cor poderá usar o Cavalo Camelo no turno dela (o atual ou o próximo)? */
const camelReady = (st, by) => holds(st, by, 'camelo') && !lockedTurns(st, by) && !picksNext(st, by) && !st.bans.some((b) => b.color === by);
/**
 * O cavalo da cor "by" que alcança esta casa com o salto do Camelo; -1 se não houver. Com o poder disponível, esse
 * salto também ataca: perto do rei, é xeque. Um cavalo congelado não salta, então não ameaça.
 */
export function camelFrom(st, sq, by) {
  if (!camelReady(st, by)) return -1;
  return CAMEL.map(([f, r]) => step(sq, f, r)).find((t) => { const p = st.board[t]; return p?.type === 'n' && p.color === by && !isStuck(p); }) ?? -1;
}
/** A mesma posição sem os poderes guardados: só o que as peças fazem sozinhas, que é o que o Stockfish conhece. */
export const unarmed = (st) => ({ ...st, powers: { w: [], b: [] } });

/** A casa está atacada pela cor "by"? Olha da casa para fora, até achar quem ataca. */
export function isAttacked(st, sq, by) {
  if (camelFrom(st, sq, by) >= 0) return true;
  const foe = (t) => (t >= 0 && st.board[t]?.color === by ? st.board[t].type : '');
  for (const [f, r] of KNIGHT) if (foe(step(sq, f, r)) === 'n') return true;
  for (const f of [-1, 1]) if (foe(step(sq, f, -forward(by))) === 'p') return true;
  const behind = step(sq, 0, -forward(by));
  if (foe(behind) === 'p' && st.board[behind].veteran) return true;
  for (const [f, r] of ALL8) {
    let t = step(sq, f, r);
    if (foe(t) === 'k') return true;
    while (t >= 0 && isEmpty(st, t)) t = step(t, f, r);
    if (foe(t) === 'q' || foe(t) === (f && r ? 'b' : 'r')) return true;
  }
  return false;
}
export const kingSq = (st, c) => st.board.findIndex((p) => p && p.type === 'k' && p.color === c);
export const inCheck = (st, c = st.turn) => isAttacked(st, kingSq(st, c), other(c));

// ---------- roque ----------
/** Retorna { from, to, rookFrom, rookTo } ou null. late = Roque Tardio (ignora hasMoved). */
export function castle(st, color, side, late = false) {
  const base = color === 'w' ? 0 : 56;
  const from = base + 4, rookFrom = base + (side === 'k' ? 7 : 0);
  const to = base + (side === 'k' ? 6 : 2), rookTo = base + (side === 'k' ? 5 : 3);
  const k = st.board[from], r = st.board[rookFrom];
  if (k?.type !== 'k' || k.color !== color || r?.type !== 'r' || r.color !== color) return null;
  if (!late && (k.hasMoved || r.hasMoved)) return null;
  if (isStuck(r)) return null;
  for (let i = Math.min(from, rookFrom) + 1; i < Math.max(from, rookFrom); i++) if (!isEmpty(st, i)) return null;
  if ([from, rookTo, to].some((i) => isAttacked(st, i, other(color)))) return null;
  return { from, to, rookFrom, rookTo };
}

// ---------- capturas ----------
const find = (st, id) => st.board.findIndex((p) => p?.id === id);

/** O peão do Guarda-Costas continua encostado na peça que protege? */
function together(st, { piece, pawn }) {
  const a = find(st, piece), b = find(st, pawn);
  return a >= 0 && b >= 0 && st.board[b].type === 'p' && neighbors(a).includes(b);
}
/** O Guarda-Costas que protege esta peça agora. Ele só age no turno do adversário. */
const guardOf = (st, p) => (p.color === st.turn ? undefined : st.guards.find((g) => g.piece === p.id && together(st, g)));

/**
 * Captura a peça da casa sq, num lance ou num poder.
 *   by: casa da peça que captura; null quando não há uma (Cerco, Kamikaze)
 */
export function capture(st, sq, by = null) {
  const board = st.board.slice(), events = [...st.events], prey = board[sq], guard = guardOf(st, prey);
  let { vengeances } = st, lost = prey;
  board[sq] = null;
  if (guard) { // o peão cai no lugar da peça, que vai para a casa dele
    const post = find(st, guard.pawn);
    lost = board[post];
    board[post] = { ...prey, hasMoved: true };
    events.push({ power: 'guardacostas', color: prey.color, id: prey.id });
  }
  // Vingança: quem capturou fica congelado nos próximos turnos dele (o rei nunca é afetado)
  if (by != null && board[by].type !== 'k' && vengeances.some((v) => v.piece === lost.id)) {
    board[by] = { ...board[by], frozen: st.turnNo + 2 * ICE_TURNS };
    vengeances = vengeances.filter((v) => v.piece !== lost.id);
    events.push({ power: 'vinganca', color: lost.color, id: board[by].id });
  }
  return { ...st, board, vengeances, events, captured: fallen(st, lost) };
}
const fallen = (st, { color, type }) => ({ ...st.captured, [color]: [...st.captured[color], type] });

/** Um peão vira outra peça: o que só valia para peões acaba. */
export function promoted(p, type) {
  const { trench, bomb, veteran, ...rest } = p;
  return { ...rest, type, hasMoved: true };
}

// ---------- portais ----------
/**
 * Quem parar num portal, de qualquer lado, sai na hora pelo outro, e o par se fecha. Vale para lances e para poderes.
 * Ele só se fecha, sem levar ninguém (stays), se um peão fosse sair na 1ª ou na última fileira, ou se as duas pontas
 * forem ocupadas de uma vez (no roque ou na Marcha Dupla). Assim, nunca há uma peça em cima de um portal aberto.
 */
export function warp(st) {
  const used = st.portals.filter(({ squares }) => squares.some((i) => st.board[i]));
  if (!used.length) return st;
  const board = st.board.slice(), events = [...st.events];
  for (const { squares: [a, b] } of used) {
    const [from, to] = board[a] ? [a, b] : [b, a], { id, type, color } = board[from];
    const stays = !!board[to] || (type === 'p' && onEdge(to));
    if (!stays) { board[to] = { ...board[from], hasMoved: true }; board[from] = null; }
    events.push({ power: 'portal', color, id, type, from, to, stays });
  }
  // um peão mandado para trás pelo Empurrão pode sair bem na casa do en passant: aí ele não vale mais
  return { ...st, board, events, portals: st.portals.filter((o) => !used.includes(o)), ep: st.ep != null && board[st.ep] ? null : st.ep };
}
/** Este lance faz alguma peça atravessar um portal? */
export const travels = (st, m) => st.portals.length > 0 && advance(st, m).events.some((e) => e.power === 'portal' && !e.stays);
/** Casa em que a peça fica depois do lance: a outra ponta, se ela parar num portal. */
export const landing = (st, m) => (st.portals.length ? advance(st, m).events.find((e) => e.power === 'portal' && e.from === m.to && !e.stays)?.to : null) ?? m.to;

// ---------- lances ----------
function pseudoMoves(st, onlyFrom) {
  const us = st.turn, out = [];
  const prey = (t) => { const v = st.board[t]; return !!v && v.color !== us && v.type !== 'k' && !isImmune(v); };
  for (let i = 0; i < 64; i++) {
    const p = st.board[i];
    if (!p || p.color !== us || isStuck(p) || (onlyFrom != null && i !== onlyFrom)) continue;
    if (p.type === 'p') {
      const add = (m) => {
        if (relRank(m.to, us) === 8) for (const promotion of ['q', 'r', 'b', 'n']) out.push({ ...m, promotion });
        else out.push(m);
      };
      const one = step(i, 0, forward(us));
      if (isEmpty(st, one)) {
        add({ from: i, to: one });
        const two = step(one, 0, forward(us));
        if (!p.hasMoved && relRank(i, us) === 2 && isEmpty(st, two)) out.push({ from: i, to: two, double: one });
      } else if (p.veteran && prey(one)) add({ from: i, to: one, capSq: one });
      for (const t of attacksFrom(st, i)) {
        const capSq = t === st.ep ? step(t, 0, -forward(us)) : t;
        if (prey(capSq)) add({ from: i, to: t, capSq });
      }
    } else {
      const reach = (squares, extra) => {
        for (const t of squares) {
          if (!st.board[t]) out.push({ from: i, to: t, ...extra });
          else if (prey(t)) out.push({ from: i, to: t, capSq: t, ...extra });
        }
      };
      reach(attacksFrom(st, i));
      // Coroação Temporária: a torre ganha as diagonais, e o bispo as linhas retas
      if (p.crown) reach(rays(st, i, p.type === 'r' ? DIAG : ORTHO), { crown: true });
    }
    if (p.type === 'k' && !p.hasMoved) {
      for (const side of ['k', 'q']) {
        const c = castle(st, us, side);
        if (c) out.push({ from: c.from, to: c.to, castle: side });
      }
    }
  }
  return out;
}

/** Move as peças, sem passar a vez. */
function advance(st, m) {
  const us = st.turn, fresh = { ...st, events: [] };
  const after = m.capSq != null ? capture(fresh, m.capSq, m.from) : { ...fresh, board: st.board.slice() };
  const { board } = after, p = board[m.from];
  board[m.from] = null;
  board[m.to] = m.promotion ? promoted(p, m.promotion) : { ...p, hasMoved: true };
  if (m.castle) {
    const base = us === 'w' ? 0 : 56;
    const [a, b] = m.castle === 'k' ? [base + 7, base + 5] : [base, base + 3];
    board[b] = { ...board[a], hasMoved: true };
    board[a] = null;
  }
  const next = warp({ ...after, half: p.type === 'p' || m.capSq != null ? 0 : st.half + 1 });
  return { ...next, ep: m.double != null && next.board[m.to]?.id === p.id ? m.double : null }; // se um portal levou o peão, não há en passant
}

/** Fim do turno: quebra escudos, expira efeitos e passa a vez. */
export function endTurn(st) {
  let board = st.board;
  for (let i = 0; i < 64; i++) {
    const p = st.board[i];
    if (!p || !TIMED.some((k) => p[k])) continue;
    const q = { ...p };
    // quem tem escudo e ataca o rei inimigo perde o escudo na hora
    if (q.shield && [...attacksFrom(st, i), veteranHit(st, i)].includes(kingSq(st, other(p.color)))) delete q.shield;
    for (const k of TIMED) if (q[k] <= st.turnNo) delete q[k];
    if (board === st.board) board = board.slice();
    board[i] = q;
  }
  const next = {
    ...st, board,
    turn: other(st.turn),
    turnNo: st.turnNo + 1,
    full: st.full + (st.turn === 'b' ? 1 : 0),
    turnsDone: { ...st.turnsDone, [st.turn]: st.turnsDone[st.turn] + 1 },
    powerThisTurn: false,
  };
  for (const k of LASTING) if (st[k].length) next[k] = st[k].filter((x) => x.until > st.turnNo);
  if (st.draft) { // na hora da escolha, o poder que não foi usado se perde
    const us = next.turn, done = next.turnsDone[us], time = done > 0 && done % DRAFT_TURNS === 0;
    next.offer = time ? { ids: [], lost: next.powers[us].find((p) => !p.used)?.id ?? null } : null;
    if (time) next.powers = { ...next.powers, [us]: [] };
  }
  if (next.guards.length) next.guards = next.guards.filter((g) => together(next, g));
  for (const by of ['w', 'b']) { // o mesmo vale para o cavalo com escudo que dá xeque com o salto do Camelo
    const i = camelFrom(next, kingSq(next, other(by)), by);
    if (i >= 0 && next.board[i].shield) next.board = next.board.map((p, k) => (k === i ? { ...p, shield: undefined } : p));
  }
  return next;
}

/** Explode as bombas cujo prazo acabou no turno que terminou. Escudo e Trincheira salvam o peão. */
export function explode(st) {
  let next = st;
  for (let i = 0; i < 64; i++) {
    const p = st.board[i];
    if (!p?.bomb || p.bomb >= st.turnNo) continue;
    const safe = isImmune(p), board = next.board.slice(), { bomb, ...rest } = p;
    board[i] = safe ? rest : null;
    next = { ...next, board, events: [...next.events, { power: 'bomba', color: p.color, sq: i, safe }] };
    if (!safe) next = { ...next, captured: fallen(next, p), half: 0 };
  }
  return next;
}

/** Devolve o estado depois do lance, já com a vez passada. Não confere a legalidade. */
export function play(st, m) {
  const next = advance(st, m);
  // o que um poder livre causou neste turno, antes do lance, também conta como acontecido nele
  return explode(endTurn(st.powerThisTurn ? { ...next, events: [...st.events, ...next.events] } : next));
}

const thaw = (st) => ({ ...st, board: st.board.map((p) => (p?.frozen ? { ...p, frozen: undefined } : p)) });

/**
 * A segurança do rei é conferida DEPOIS de expirar os efeitos: se a muralha some no fim deste
 * turno, o rei não pode ficar exposto por ela. Já a explosão de uma bomba pode abrir um xeque.
 */
function strictMoves(st, { from = null, first = false } = {}) {
  const us = st.turn, out = [];
  const froze = st.powerThisTurn && st.lastPower[us] === 'congelar';
  for (const m of pseudoMoves(st, from)) {
    const next = endTurn(advance(st, m));
    if (inCheck(next, us)) continue;
    if (froze && freezes(explode(next))) continue;
    out.push(m);
    if (first) break;
  }
  return out;
}
/** Quem está na vez ficou sem lances só por causa de uma peça congelada? */
export const freezes = (st) => st.board.some((p) => p?.frozen && p.color === st.turn)
  && !strictMoves(st, { first: true }).length && strictMoves(thaw(st), { first: true }).length > 0;

/**
 * Lances legais de quem está na vez. O gelo nunca é o motivo de alguém ficar sem lances: o
 * Congelar não pode ser usado assim, e o gelo da Vingança, que vem sozinho, derrete.
 */
export function legalMoves(st, options) {
  const list = strictMoves(st, options);
  return list.length || !freezes(st) ? list : strictMoves(thaw(st), options);
}
export const hasMoves = (st) => legalMoves(st, { first: true }).length > 0;

// ---------- fim de jogo ----------
/** Identifica a posição para a regra de repetição (inclui os efeitos dos poderes). */
export function positionKey(st) {
  const b = st.board.map((p, i) => {
    if (!p) return '.';
    const home = (p.type === 'p' && relRank(i, p.color) === 2) || p.type === 'k' || p.type === 'r';
    return (p.color === 'w' ? p.type.toUpperCase() : p.type) + (home && !p.hasMoved ? "'" : '')
      + (p.veteran ? 'v' : '') + [...TIMED, 'bomb'].map((k) => (p[k] ? k + p[k] : '')).join('');
  }).join('');
  const epUsable = st.ep != null && legalMoves(st).some((m) => m.to === st.ep && m.capSq !== m.to && m.capSq != null);
  return `${b}${st.turn}${epUsable ? st.ep : ''}|${LASTING.map((k) => (st[k].length ? JSON.stringify(st[k]) : ''))}`;
}

/** Com um Renascimento ainda disponível, um peão pode voltar: a partida não está morta. */
const revives = (st, c) => st.captured[c].includes('p') && holds(st, c, 'renascimento');
/** Um portal pode mudar um bispo de cor de casa, e a Metamorfose o transforma em cavalo. */
const reshapes = (st) => st.portals.length > 0 || ['w', 'b'].some((c) => holds(st, c, 'portal') || holds(st, c, 'metamorfose'));

/** Com o Cavalo Camelo guardado, um cavalo sozinho ainda dá mate: no canto, ele ataca o rei e a casa ao lado ao mesmo tempo. */
const leaps = (st, c) => holds(st, c, 'camelo') && st.board.some((p) => p?.type === 'n' && p.color === c);

/**
 * O tempo do adversário acabou: esta cor vence? Regra da FIDE (6.9): não, se ela não tem como dar xeque-mate
 * por nenhuma sequência de lances legais, nem com a ajuda dele. Aí é empate.
 */
export function canStillMate(st, color) {
  if (revives(st, color) || leaps(st, color)) return true;
  const own = [], foe = [], shades = new Set();
  st.board.forEach((p, i) => {
    if (!p || p.type === 'k') return;
    (p.color === color ? own : foe).push(p.type);
    if (p.type === 'b') shades.add(((i & 7) + (i >> 3)) % 2);
  });
  if (!own.length) return false;
  if (own.some((t) => 'prq'.includes(t)) || (own.includes('n') && own.length > 1)) return true;
  // só um cavalo: precisa que outra peça do adversário tire casas do próprio rei, e a dama não consegue
  if (own[0] === 'n') return foe.some((t) => t !== 'q');
  // só bispos: precisa de alguém que ocupe as casas da outra cor
  return shades.size > 1 || foe.some((t) => t === 'p' || t === 'n') || (own.length + foe.filter((t) => t === 'b').length > 1 && reshapes(st));
}

function insufficientMaterial(st) {
  if (['w', 'b'].some((c) => revives(st, c) || leaps(st, c))) return false;
  const rest = [];
  st.board.forEach((p, i) => { if (p && p.type !== 'k') rest.push({ t: p.type, shade: ((i & 7) + (i >> 3)) % 2 }); });
  if (rest.length <= 1) return rest.every((x) => x.t === 'b' || x.t === 'n');
  return rest.every((x) => x.t === 'b' && x.shade === rest[0].shade) && !reshapes(st);
}

/** history: estados do fim de cada turno (o atual por último). Retorna null ou o motivo do fim. */
export function gameResult(st, history = []) {
  if (!hasMoves(st)) {
    // a muralha que some neste turno também conta: o rei ficaria exposto sem saída
    if (!inCheck(st) && !inCheck(endTurn(st), st.turn)) return 'stalemate';
    if (!canEscape(st)) return 'checkmate'; // um poder que salva o rei também é uma saída
  }
  if (insufficientMaterial(st)) return 'material';
  if (st.half >= 100) return 'fifty';
  if (st.half >= 8) {
    const key = positionKey(st);
    if (history.slice(-st.half - 1).filter((h) => positionKey(h) === key).length >= 3) return 'repetition';
  }
  return null;
}

// ---------- texto ----------
export const toUci = (m) => sqName(m.from) + sqName(m.to) + (m.promotion || '');

/** Notação do lance (ex.: Nf3, exd5, O-O, e8=Q+, Rh3→c8). */
export function toSan(st, m) {
  const p = st.board[m.from], letter = p.type === 'p' ? '' : p.type.toUpperCase();
  const takes = m.capSq != null ? 'x' : '';
  let s;
  if (m.castle) s = m.castle === 'k' ? 'O-O' : 'O-O-O';
  else if (m.crown) s = letter + sqName(m.from) + takes + sqName(m.to);
  else if (p.type === 'p') {
    s = (takes && sqName(m.from)[0] + takes) + sqName(m.to) + (m.promotion ? '=' + m.promotion.toUpperCase() : '');
  } else {
    const twins = legalMoves(st).filter((o) => o.to === m.to && o.from !== m.from && st.board[o.from].type === p.type);
    let dis = '';
    if (twins.length) {
      const sameFile = twins.some((o) => (o.from & 7) === (m.from & 7));
      const sameRank = twins.some((o) => o.from >> 3 === m.from >> 3);
      dis = !sameFile ? sqName(m.from)[0] : !sameRank ? sqName(m.from)[1] : sqName(m.from);
    }
    s = letter + dis + takes + sqName(m.to);
  }
  const at = landing(st, m);
  if (at !== m.to) s += `→${sqName(at)}`; // entrou no portal e saiu do outro lado
  const next = play(st, m);
  if (inCheck(next)) s += hasMoves(next) || canEscape(next) ? '+' : '#';
  return s;
}

export function toFen(st) {
  const rows = [];
  for (let r = 7; r >= 0; r--) {
    let row = '', gap = 0;
    for (let f = 0; f < 8; f++) {
      const p = st.board[r * 8 + f];
      if (!p) { gap++; continue; }
      if (gap) { row += gap; gap = 0; }
      row += p.color === 'w' ? p.type.toUpperCase() : p.type;
    }
    rows.push(row + (gap || ''));
  }
  let rights = '';
  for (const [c, base, k, q] of [['w', 0, 'K', 'Q'], ['b', 56, 'k', 'q']]) {
    const fresh = (i, t) => { const p = st.board[i]; return p?.type === t && p.color === c && !p.hasMoved; };
    if (fresh(base + 4, 'k')) rights += (fresh(base + 7, 'r') ? k : '') + (fresh(base, 'r') ? q : '');
  }
  return `${rows.join('/')} ${st.turn} ${rights || '-'} ${st.ep != null ? sqName(st.ep) : '-'} ${st.half} ${st.full}`;
}

// ---------- o que o Stockfish enxerga ----------
const WORTH = { p: 100, n: 300, b: 300 };
/** Peão na 1ª ou na última fileira (só a Troca Real faz isso): o Stockfish não aceita. */
const misplaced = (p, i) => p?.type === 'p' && onEdge(i);
/** A bomba neste peão já é certa? Ele não chega à promoção a tempo, nem estará protegido na hora. */
const doomed = (st, p, i) => !!p?.bomb && Math.max(p.shield ?? 0, p.trench ?? 0) <= p.bomb
  && 8 - relRank(i, p.color) > ((p.bomb - st.turnNo) >> 1) + 1;

/** Peão que voltou para a 2ª fileira: o Stockfish acha que ele ainda tem o avanço duplo. */
const halted = (st, p, i) => p.type === 'p' && p.hasMoved && p.color === st.turn && relRank(i, p.color) === 2
  && isEmpty(st, step(i, 0, forward(p.color))) && isEmpty(st, step(i, 0, 2 * forward(p.color)));

/** O Stockfish entende sozinho os lances possíveis agora? Se não, ele precisa da engineView. */
export function isPlain(st) {
  const us = st.turn;
  if (st.walls.length || st.guards.length || st.portals.length) return false;
  const odd = (p, i) => p.shield || p.trench || p.frozen || p.crown || doomed(st, p, i) || misplaced(p, i) || halted(st, p, i)
    || (p.veteran && p.color === us && st.board[step(i, 0, forward(us))]);
  // um veterano inimigo tira do nosso rei uma casa que o Stockfish acha livre
  const king = kingSq(st, us), barred = (p, i) => p.veteran && p.color !== us && [king, ...neighbors(king)].includes(veteranHit(st, i));
  // o salto do Camelo também tira casas dele, até as do roque
  const near = [king, ...neighbors(king), ...(st.board[king]?.hasMoved ? [] : [step(king, -2, 0), step(king, 2, 0)])];
  if (holds(st, other(us), 'camelo') && near.some((i) => i >= 0 && camelFrom(st, i, other(us)) >= 0)) return false;
  return !st.board.some((p, i) => p && (odd(p, i) || barred(p, i))) && !inCheck(unarmed(st), other(us))
    && armyExcess(st.board, 'w') <= 0 && armyExcess(st.board, 'b') <= 0;
}

/** Os lances legais de quem está na vez que levam um cavalo a dar xeque com o salto do Camelo. O Stockfish não vê nada neles. */
export function camelChecks(st) {
  const us = st.turn;
  if (!holds(st, us, 'camelo')) return [];
  const king = kingSq(st, other(us)), close = CAMEL.map(([f, r]) => step(king, f, r));
  return st.board.flatMap((p, i) => (p?.type === 'n' && p.color === us ? legalMoves(st, { from: i }) : []))
    .filter((m) => close.includes(m.to) && camelFrom(play(st, m), king, us) === m.to);
}

/**
 * No próximo turno de quem NÃO está na vez, algum efeito vai mudar o que dá para fazer? Uma peça presa
 * no gelo ou que vai andar como dama, um portal ao alcance de alguém, um veterano com alguém na frente:
 * o Stockfish não vê nada disso.
 */
export function lurks(st) {
  const them = other(st.turn), theirs = { ...st, turn: them, ep: null };
  const faces = (i) => { const v = st.board[step(i, 0, forward(them))]; return v?.color === st.turn && v.type !== 'k'; };
  return st.board.some((p, i) => p?.color === them && (p.frozen > st.turnNo || p.crown > st.turnNo || (p.veteran && faces(i))))
    || (st.portals.some((o) => o.until > st.turnNo) && pseudoMoves(theirs).some((m) => travels(theirs, m)));
}

/**
 * O Stockfish só conhece xadrez normal e desliga se receber uma posição impossível.
 * Por isso mandamos a ele:
 *  - moves: a lista dos lances permitidos agora que ele também conhece, já sem peças congeladas,
 *    capturas de peças protegidas etc. (exact = true se ele já chegaria nessa lista sozinho);
 *  - fen: uma posição "traduzida". A muralha some, ou vira uma peça qualquer que bloqueia o caminho
 *    e que ninguém tem permissão de capturar (solid = preferir essa forma). O peão que vai
 *    explodir já conta como perdido, e o peão na 1ª fileira sai do tabuleiro ou vira outra peça.
 *    Testamos algumas traduções e ficamos com a que preserva mais lances;
 *  - bias: quanto somar à nota dele para descontar as peças inventadas ou retiradas;
 *  - odd: os lances legais que ele não conhece, ou cujo resultado erraria (entrar num portal,
 *    capturar uma peça com Guarda-Costas...). Esses precisam ser avaliados um por um.
 * fen = null quando nenhuma tradução serve.
 */
export function engineView(st, { legal = legalMoves(st), solid = st.walls.some((w) => w.until > st.turnNo) } = {}) {
  const us = st.turn, them = other(us);
  const altered = (i) => { const p = st.board[i]; return p && (doomed(st, p, i) || misplaced(p, i) || guardOf(st, p)); };
  const wanted = legal.filter((m) => !altered(m.from) && !(m.capSq != null && altered(m.capSq)) && !travels(st, m)).map(toUci);

  /** Troca por outra peça (ou tira, com type = null) tudo que passar no teste. */
  const recast = ({ board, bias }, test, type) => {
    let count = 0;
    const next = board.map((p, i) => {
      if (!p || !test(p, i)) return p;
      count += p.color === us ? 1 : -1;
      return type && { ...p, type };
    });
    return { board: next, bias, count };
  };
  let views = [{ board: st.board, bias: 0 }];
  const lost = (p, i) => doomed(st, p, i);
  if (st.board.some(lost)) {
    const gone = recast(views[0], lost, null);
    views = [gone, { board: st.board, bias: -gone.count * WORTH.p }];
  }
  if (st.board.some(misplaced)) {
    views = views.flatMap((v) => [null, 'n', 'b'].map((type) => {
      const { board, count } = recast(v, misplaced, type);
      return { board, bias: v.bias + count * (WORTH.p - (type ? WORTH[type] : 0)) };
    }));
  }
  if (st.walls.length) {
    views = views.flatMap((v) => {
      const blocked = [us, them].flatMap((color) => ['p', 'n', 'b'].map((type) => {
        const board = v.board.slice();
        for (const w of st.walls) board[w.sq] = { id: -1, type, color, hasMoved: true };
        return { board, bias: v.bias + (color === us ? -1 : 1) * WORTH[type] * st.walls.length };
      })).filter(({ board }) => !board.some(misplaced));
      return solid ? [...blocked, v] : [v, ...blocked];
    });
  }

  let best = { fen: null, moves: [], bias: 0, exact: false };
  for (const { board, bias } of views.flatMap((v) => withinPieceLimit(v, us))) {
    const c = {
      ...unarmed(st), ...NO_EFFECTS,
      board: board.map((p) => p && { id: p.id, type: p.type, color: p.color, hasMoved: p.hasMoved }),
    };
    if (inCheck(c, them)) continue;
    const known = new Set(legalMoves(c).map(toUci));
    const moves = wanted.filter((m) => known.has(m)), exact = moves.length === known.size && !c.board.some((p, i) => p && halted(c, p, i));
    if (moves.length > best.moves.length) best = { fen: toFen(c), moves, bias, exact };
    if (best.moves.length === wanted.length) break;
  }
  const seen = new Set(best.moves);
  return { ...best, odd: legal.filter((m) => !seen.has(toUci(m))) };
}

/** Quantas peças um lado tem além do que o Stockfish aceita (ex.: 8 peões e 3 bispos). */
export function armyExcess(board, color) {
  const n = { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 };
  for (const p of board) if (p?.color === color) n[p.type]++;
  return n.p + Math.max(0, n.n - 2) + Math.max(0, n.b - 2) + Math.max(0, n.r - 2) + Math.max(0, n.q - 1) - 8;
}

/**
 * Se um exército passar do limite (acontece com a Metamorfose e a Divisão), devolve versões sem os
 * peões que sobram, começando pelos menos importantes (mais atrás e mais perto da borda).
 */
function withinPieceLimit(view, us) {
  let options = [view];
  for (const color of ['w', 'b']) {
    const over = armyExcess(view.board, color);
    if (over <= 0) continue;
    const pawns = view.board.flatMap((p, i) => (p?.color === color && p.type === 'p' && p.id !== -1 ? [i] : []))
      .sort((a, b) => relRank(a, color) - relRank(b, color) || Math.abs((b & 7) - 3.5) - Math.abs((a & 7) - 3.5));
    options = options.flatMap((o) => pawns.slice(0, Math.max(0, pawns.length - over + 1)).map((_, k) => {
      const gone = pawns.slice(k, k + over);
      return {
        board: o.board.map((p, i) => (gone.includes(i) ? null : p)),
        bias: o.bias + (color === us ? 1 : -1) * WORTH.p * over,
      };
    }));
  }
  return options;
}
