// O "juiz" do jogo: regras oficiais do xadrez + o estado extra dos poderes
// (escudo, trincheira, congelamento, muralha). Os poderes em si ficam em power-rules.js.
//
// O estado nunca é modificado: cada lance devolve um estado NOVO. Assim, guardar
// o histórico da partida é só guardar a lista de estados.
//
// Casas são números de 0 (a1) a 63 (h8). Peça: { id, type, color, hasMoved,
// shield?, trench?, frozen? }, em que os três últimos guardam o último turno em que
// o efeito ainda vale.

export const sqName = (i) => 'abcdefgh'[i & 7] + ((i >> 3) + 1);
export const sqIdx = (s) => 'abcdefgh'.indexOf(s[0]) + (+s[1] - 1) * 8;
export const other = (c) => (c === 'w' ? 'b' : 'w');
export const forward = (c) => (c === 'w' ? 1 : -1);
/** Fileira relativa ao dono: 1 = fileira inicial das peças dele, 8 = promoção. */
export const relRank = (i, c) => (c === 'w' ? (i >> 3) + 1 : 8 - (i >> 3));
/** Anda df colunas e dr fileiras; -1 se sair do tabuleiro. */
export const step = (i, df, dr) => {
  const f = (i & 7) + df, r = (i >> 3) + dr;
  return f < 0 || f > 7 || r < 0 || r > 7 ? -1 : r * 8 + f;
};

const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ALL8 = [...ORTHO, ...DIAG];
const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
export const SLIDES = { b: DIAG, r: ORTHO, q: ALL8 };

export const neighbors = (i) => ALL8.map(([f, r]) => step(i, f, r)).filter((t) => t >= 0);

// ---------- criação ----------
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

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
    board, turn, nextId,
    ep: ep === '-' ? null : sqIdx(ep),
    half: +half, full: +full,
    walls: [],                         // [{ sq, until }]
    turnNo: 1,                         // contador global de turnos
    turnsDone: { w: 0, b: 0 },         // turnos já concluídos por cada jogador
    captured: { w: [], b: [] },        // tipos das peças perdidas por cada cor
    powers: { w: powers.w.map((id) => ({ id, used: false })), b: powers.b.map((id) => ({ id, used: false })) },
    powerThisTurn: false,              // já usou um poder livre neste turno?
    lastPower: { w: null, b: null },   // guardado para o Espelho (futuro)
  };
}
export const newGame = (powers) => fromFen(START_FEN, powers);

// ---------- ataques ----------
export const isWall = (st, i) => st.walls.some((w) => w.sq === i);
export const isEmpty = (st, i) => !st.board[i] && !isWall(st, i);
export const isImmune = (p) => !!(p.shield || p.trench);
export const isStuck = (p) => !!(p.frozen || p.trench);

/** Casas atacadas pela peça em i (peça congelada ou entrincheirada continua atacando). */
export function attacksFrom(st, i) {
  const p = st.board[i], out = [];
  const add = (df, dr) => { const t = step(i, df, dr); if (t >= 0 && !isWall(st, t)) out.push(t); };
  if (p.type === 'p') { add(-1, forward(p.color)); add(1, forward(p.color)); }
  else if (p.type === 'n') for (const [f, r] of KNIGHT) add(f, r);
  else if (p.type === 'k') for (const [f, r] of ALL8) add(f, r);
  else {
    for (const [f, r] of SLIDES[p.type]) {
      for (let t = step(i, f, r); t >= 0 && !isWall(st, t); t = step(t, f, r)) {
        out.push(t);
        if (st.board[t]) break;
      }
    }
  }
  return out;
}
export function isAttacked(st, sq, by) {
  for (let i = 0; i < 64; i++) if (st.board[i]?.color === by && attacksFrom(st, i).includes(sq)) return true;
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

// ---------- lances ----------
function pseudoMoves(st, onlyFrom) {
  const us = st.turn, out = [];
  for (let i = 0; i < 64; i++) {
    const p = st.board[i];
    if (!p || p.color !== us || isStuck(p) || (onlyFrom != null && i !== onlyFrom)) continue;
    if (p.type === 'p') {
      const add = (m) => {
        if (relRank(m.to, us) === 8) for (const promotion of ['q', 'r', 'b', 'n']) out.push({ ...m, promotion });
        else out.push(m);
      };
      const one = step(i, 0, forward(us));
      if (one >= 0 && isEmpty(st, one)) {
        add({ from: i, to: one });
        const two = step(one, 0, forward(us));
        if (!p.hasMoved && relRank(i, us) === 2 && isEmpty(st, two)) out.push({ from: i, to: two, double: one });
      }
      for (const t of attacksFrom(st, i)) {
        const capSq = t === st.ep ? step(t, 0, -forward(us)) : t;
        const v = st.board[capSq];
        if (v && v.color !== us && !isImmune(v)) add({ from: i, to: t, capSq });
      }
      continue;
    }
    for (const t of attacksFrom(st, i)) {
      const v = st.board[t];
      if (!v) out.push({ from: i, to: t });
      else if (v.color !== us && !isImmune(v)) out.push({ from: i, to: t, capSq: t });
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

/** Devolve o estado depois do lance, já com a vez passada. Não confere a legalidade. */
export function play(st, m) {
  const us = st.turn, board = st.board.slice();
  const p = board[m.from];
  let captured = st.captured;
  if (m.capSq != null) {
    const v = board[m.capSq];
    captured = { ...captured, [v.color]: [...captured[v.color], v.type] };
    board[m.capSq] = null;
  }
  board[m.from] = null;
  board[m.to] = { ...p, type: m.promotion || p.type, hasMoved: true };
  if (m.castle) {
    const base = us === 'w' ? 0 : 56;
    const [a, b] = m.castle === 'k' ? [base + 7, base + 5] : [base, base + 3];
    board[b] = { ...board[a], hasMoved: true };
    board[a] = null;
  }
  return endTurn({
    ...st, board, captured,
    ep: m.double ?? null,
    half: p.type === 'p' || m.capSq != null ? 0 : st.half + 1,
  });
}

/** Fim do turno: quebra escudos, expira efeitos e passa a vez. */
export function endTurn(st) {
  let board = st.board;
  const set = (i, p) => { if (board === st.board) board = board.slice(); board[i] = p; };
  for (let i = 0; i < 64; i++) {
    const p = st.board[i];
    if (!p || !(p.shield || p.trench || p.frozen)) continue;
    const q = { ...p };
    // quem tem escudo e ataca o rei inimigo perde o escudo na hora
    if (q.shield && attacksFrom(st, i).includes(kingSq(st, other(p.color)))) delete q.shield;
    for (const k of ['shield', 'trench', 'frozen']) if (q[k] <= st.turnNo) delete q[k];
    set(i, q);
  }
  return {
    ...st, board,
    walls: st.walls.length ? st.walls.filter((w) => w.until > st.turnNo) : st.walls,
    turn: other(st.turn),
    turnNo: st.turnNo + 1,
    full: st.full + (st.turn === 'b' ? 1 : 0),
    turnsDone: { ...st.turnsDone, [st.turn]: st.turnsDone[st.turn] + 1 },
    powerThisTurn: false,
  };
}

/**
 * Lances legais de quem está na vez. A segurança do rei é conferida DEPOIS de expirar
 * os efeitos: se a muralha some no fim deste turno, o rei não pode ficar exposto por ela.
 */
export function legalMoves(st, { from = null, first = false } = {}) {
  const us = st.turn, them = other(us), out = [];
  const froze = st.board.some((p) => p?.frozen && p.color === them);
  for (const m of pseudoMoves(st, from)) {
    const next = play(st, m);
    if (inCheck(next, us)) continue;
    // O Congelar não pode ser o motivo de o adversário ficar sem lances
    if (froze && !hasMoves(next) && hasMoves(unfreeze(next))) continue;
    out.push(m);
    if (first) break;
  }
  return out;
}
export const hasMoves = (st) => legalMoves(st, { first: true }).length > 0;
const unfreeze = (st) => ({ ...st, board: st.board.map((p) => (p?.frozen ? { ...p, frozen: undefined } : p)) });

// ---------- fim de jogo ----------
/** Identifica a posição para a regra de repetição (inclui efeitos e muralhas). */
export function positionKey(st) {
  const b = st.board.map((p) => {
    if (!p) return '.';
    const home = (p.type === 'p' && relRank(sqOf(st, p), p.color) === 2) || p.type === 'k' || p.type === 'r';
    return (p.color === 'w' ? p.type.toUpperCase() : p.type) + (home && !p.hasMoved ? "'" : '') + (p.shield || '') + (p.trench || '') + (p.frozen || '');
  }).join('');
  const epUsable = st.ep != null && legalMoves(st).some((m) => m.to === st.ep && m.capSq !== m.to && m.capSq != null);
  return `${b}${st.turn}${epUsable ? st.ep : ''}|${st.walls.map((w) => w.sq + ':' + w.until)}`;
}
const sqOf = (st, p) => st.board.indexOf(p);

function insufficientMaterial(st) {
  // Com um Renascimento ainda disponível, um peão pode voltar: a partida não está morta
  for (const c of ['w', 'b']) {
    if (st.captured[c].includes('p') && st.powers[c].some((p) => p.id === 'renascimento' && !p.used)) return false;
  }
  const rest = [];
  st.board.forEach((p, i) => { if (p && p.type !== 'k') rest.push({ t: p.type, shade: ((i & 7) + (i >> 3)) % 2 }); });
  if (rest.length <= 1) return rest.every((x) => x.t === 'b' || x.t === 'n');
  return rest.every((x) => x.t === 'b' && x.shade === rest[0].shade);
}

/** history: estados do fim de cada turno (o atual por último). Retorna null ou o motivo do fim. */
export function gameResult(st, history = []) {
  if (!hasMoves(st)) {
    // a muralha que some neste turno também conta: o rei ficaria exposto sem saída
    return inCheck(st) || inCheck(endTurn(st), st.turn) ? 'checkmate' : 'stalemate';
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

/** Notação do lance (ex.: Nf3, exd5, O-O, e8=Q+). */
export function toSan(st, m) {
  const p = st.board[m.from];
  let s;
  if (m.castle) s = m.castle === 'k' ? 'O-O' : 'O-O-O';
  else if (p.type === 'p') {
    s = (m.capSq != null ? sqName(m.from)[0] + 'x' : '') + sqName(m.to) + (m.promotion ? '=' + m.promotion.toUpperCase() : '');
  } else {
    const twins = legalMoves(st).filter((o) => o.to === m.to && o.from !== m.from && st.board[o.from].type === p.type);
    let dis = '';
    if (twins.length) {
      const sameFile = twins.some((o) => (o.from & 7) === (m.from & 7));
      const sameRank = twins.some((o) => o.from >> 3 === m.from >> 3);
      dis = !sameFile ? sqName(m.from)[0] : !sameRank ? sqName(m.from)[1] : sqName(m.from);
    }
    s = p.type.toUpperCase() + dis + (m.capSq != null ? 'x' : '') + sqName(m.to);
  }
  const next = play(st, m);
  if (inCheck(next)) s += hasMoves(next) ? '+' : '#';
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

/**
 * O Stockfish só conhece xadrez normal e desliga se receber uma posição impossível.
 * Por isso mandamos a ele:
 *  - moves: a lista exata de lances permitidos agora, já sem peças congeladas,
 *    capturas de peças protegidas etc. (exact = true se ele já chegaria nessa lista sozinho);
 *  - fen: uma posição "traduzida". Ou a muralha some, ou vira uma peça qualquer, que bloqueia
 *    o caminho e que ninguém tem permissão de capturar (solid = preferir essa forma).
 *    Testamos algumas traduções e ficamos com a que preserva mais lances;
 *  - bias: quanto somar à nota dele para descontar as peças inventadas ou retiradas.
 * fen = null quando nenhuma tradução serve.
 */
export function engineView(st, { legal = legalMoves(st), solid = st.walls.some((w) => w.until > st.turnNo) } = {}) {
  const us = st.turn, them = other(us), wanted = legal.map(toUci);

  let boards = [{ board: st.board, bias: 0 }];
  if (st.walls.length) {
    const blocked = [us, them].flatMap((color) => ['p', 'n', 'b'].map((type) => {
      const board = st.board.slice();
      for (const w of st.walls) board[w.sq] = { id: -1, type, color, hasMoved: true };
      return { board, bias: (color === us ? -1 : 1) * WORTH[type] * st.walls.length };
    })).filter(({ board }) => !board.some((p, i) => p?.type === 'p' && (i < 8 || i > 55)));
    boards = solid ? [...blocked, ...boards] : [...boards, ...blocked];
  }

  let best = { fen: null, moves: [], bias: 0, exact: false };
  for (const { board, bias } of boards.flatMap((b) => withinPieceLimit(b, us))) {
    const c = {
      ...st, walls: [],
      board: board.map((p) => (p ? { ...p, shield: undefined, trench: undefined, frozen: undefined } : p)),
    };
    if (inCheck(c, them)) continue;
    const known = new Set(legalMoves(c).map(toUci));
    const moves = wanted.filter((m) => known.has(m));
    if (moves.length > best.moves.length) best = { fen: toFen(c), moves, bias, exact: moves.length === known.size };
    if (best.moves.length === wanted.length) break;
  }
  return best;
}

/** Quantas peças um lado tem além do que o Stockfish aceita (ex.: 8 peões e 3 bispos). */
export function armyExcess(board, color) {
  const n = { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 };
  for (const p of board) if (p?.color === color) n[p.type]++;
  return n.p + Math.max(0, n.n - 2) + Math.max(0, n.b - 2) + Math.max(0, n.r - 2) + Math.max(0, n.q - 1) - 8;
}

/**
 * Se um exército passar do limite (acontece com a Metamorfose), devolve versões sem os peões
 * que sobram, começando pelos menos importantes (mais atrás e mais perto da borda).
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
