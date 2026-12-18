// Regras dos poderes. Cada gerador lista TODAS as formas de usar o poder agora:
//   { path, next, mark }
//   path: sequência de escolhas do jogador (casas como número; peça de promoção como letra)
//   next: estado depois do efeito, antes de passar a vez
//   mark: casas destacadas no tabuleiro { from, to }
// powerActions() filtra essa lista pelas regras universais.

import {
  step, forward, relRank, other, neighbors, isEmpty, isImmune, isStuck, isAttacked, attacksFrom,
  castle, inCheck, kingSq, hasMoves, endTurn, SLIDES,
} from './rules.js';
import { getPower } from './powers.js';

export const LOCKED_TURNS = 5; // poderes só a partir do 6º turno do jogador

const put = (st, changes) => {
  const board = st.board.slice();
  for (const [i, p] of changes) board[i] = p;
  return { ...st, board };
};
const moved = (p) => ({ ...p, hasMoved: true });
const squares = (st, test) => st.board.flatMap((p, i) => (p && test(p, i) ? [i] : []));
const ownPawns = (st) => squares(st, (p) => p.type === 'p' && p.color === st.turn);
const slide = (st, from, to) => ({ path: [from, to], next: put(st, [[from, null], [to, moved(st.board[from])]]) });
const lose = (captured, color, type) => ({ ...captured, [color]: [...captured[color], type] });

const GENERATORS = {
  passo(st) {
    return ownPawns(st).filter((i) => !isStuck(st.board[i])).flatMap((i) =>
      [-1, 1].map((df) => step(i, df, 0)).filter((t) => t >= 0 && isEmpty(st, t)).map((t) => slide(st, i, t)));
  },

  recuo(st) {
    const us = st.turn;
    return ownPawns(st).filter((i) => !isStuck(st.board[i]))
      .map((i) => [i, step(i, 0, -forward(us))])
      .filter(([, t]) => t >= 0 && relRank(t, us) >= 2 && isEmpty(st, t))
      .map(([i, t]) => slide(st, i, t));
  },

  roque(st) {
    return ['k', 'q'].map((side) => castle(st, st.turn, side, true)).filter(Boolean).map((c) => ({
      path: [c.to],
      next: put(st, [[c.from, null], [c.rookFrom, null], [c.to, moved(st.board[c.from])], [c.rookTo, moved(st.board[c.rookFrom])]]),
      mark: { from: c.from, to: c.to },
    }));
  },

  metamorfose(st) {
    return squares(st, (p) => p.color === st.turn && (p.type === 'n' || p.type === 'b')).map((i) => ({
      path: [i], next: put(st, [[i, { ...st.board[i], type: st.board[i].type === 'n' ? 'b' : 'n' }]]),
    }));
  },

  salto(st) {
    const us = st.turn, out = [];
    for (const i of squares(st, (p) => p.color === us && (p.type === 'b' || p.type === 'r') && !isStuck(p))) {
      for (const [f, r] of SLIDES[st.board[i].type]) {
        let t = step(i, f, r);
        while (t >= 0 && isEmpty(st, t)) t = step(t, f, r);
        if (t < 0 || st.board[t]?.color !== us) continue; // só pula peça própria
        for (t = step(t, f, r); t >= 0 && isEmpty(st, t); t = step(t, f, r)) out.push(slide(st, i, t));
      }
    }
    return out;
  },

  marcha(st) {
    const us = st.turn;
    const steps = ownPawns(st).filter((i) => !isStuck(st.board[i]))
      .map((i) => [i, step(i, 0, forward(us))])
      .filter(([, t]) => relRank(t, us) < 8 && isEmpty(st, t));
    return steps.flatMap(([a, ta]) => steps.filter(([b]) => b !== a).map(([b, tb]) => ({
      path: [a, b],
      next: put(st, [[a, null], [b, null], [ta, moved(st.board[a])], [tb, moved(st.board[b])]]),
      mark: { from: ta, to: tb },
    })));
  },

  camelo(st) {
    const us = st.turn, out = [];
    for (const i of squares(st, (p) => p.type === 'n' && p.color === us && !isStuck(p))) {
      for (const [f, r] of [[3, 1], [3, -1], [-3, 1], [-3, -1], [1, 3], [1, -3], [-1, 3], [-1, -3]]) {
        const t = step(i, f, r);
        if (t < 0) continue;
        const v = st.board[t];
        if (isEmpty(st, t)) out.push(slide(st, i, t));
        else if (v && v.color !== us && v.type !== 'k' && !isImmune(v)) {
          const a = slide(st, i, t);
          a.next.captured = lose(st.captured, v.color, v.type);
          out.push(a);
        }
      }
    }
    return out;
  },

  trincheira(st) {
    return ownPawns(st).map((i) => ({ path: [i], next: put(st, [[i, { ...st.board[i], trench: st.turnNo + 3 }]]) }));
  },

  muralha(st) {
    const near = neighbors(kingSq(st, other(st.turn)));
    return st.board.flatMap((_, i) => (isEmpty(st, i) && !near.includes(i)
      ? [{ path: [i], next: { ...st, walls: [...st.walls, { sq: i, until: st.turnNo + 3 }] } }] : []));
  },

  empurrao(st) {
    const them = other(st.turn);
    return squares(st, (p) => p.type === 'p' && p.color === them)
      .map((i) => [i, step(i, 0, -forward(them))])
      .filter(([, t]) => t >= 0 && relRank(t, them) >= 2 && isEmpty(st, t))
      .map(([i, t]) => slide(st, i, t));
  },

  renascimento(st) {
    const us = st.turn, lost = st.captured[us], k = lost.indexOf('p');
    if (k < 0) return [];
    const captured = { ...st.captured, [us]: lost.filter((_, j) => j !== k) };
    return st.board.flatMap((_, i) => (relRank(i, us) === 2 && isEmpty(st, i)
      ? [{ path: [i], next: { ...put(st, [[i, { id: st.nextId, type: 'p', color: us, hasMoved: false }]]), nextId: st.nextId + 1, captured } }] : []));
  },

  kamikaze(st) {
    const us = st.turn, them = other(us);
    return ownPawns(st).flatMap((i) => neighbors(i)
      .filter((t) => { const v = st.board[t]; return v?.type === 'p' && v.color === them && !isImmune(v); })
      .map((t) => ({
        path: [i, t],
        next: { ...put(st, [[i, null], [t, null]]), captured: lose(lose(st.captured, us, 'p'), them, 'p') },
      })));
  },

  troca(st) {
    const us = st.turn;
    const ok = (i) => { const p = st.board[i]; return p?.color === us && p.type !== 'k' && !isStuck(p); };
    const fits = (p, to) => p.type !== 'p' || (relRank(to, us) > 1 && relRank(to, us) < 8);
    return squares(st, (_, i) => ok(i)).flatMap((i) => neighbors(i)
      .filter((t) => ok(t) && fits(st.board[i], t) && fits(st.board[t], i))
      .map((t) => ({ path: [i, t], next: put(st, [[i, moved(st.board[t])], [t, moved(st.board[i])]]) })));
  },

  escudo(st) {
    const us = st.turn, enemyKing = kingSq(st, other(us));
    return squares(st, (p, i) => p.color === us && p.type !== 'k' && p.type !== 'q' && !attacksFrom(st, i).includes(enemyKing))
      .map((i) => ({ path: [i], next: put(st, [[i, { ...st.board[i], shield: st.turnNo + 1 }]]) }));
  },

  promocao(st) {
    const us = st.turn;
    return ownPawns(st).filter((i) => relRank(i, us) === 6).flatMap((i) => ['n', 'b'].map((type) => {
      const { trench, ...p } = st.board[i]; // deixa de ser peão: a trincheira acaba
      return { path: [i, type], next: put(st, [[i, moved({ ...p, type })]]), mark: { from: i, to: i } };
    }));
  },

  congelar(st) {
    return squares(st, (p) => p.color !== st.turn && p.type !== 'k' && p.type !== 'q')
      .map((i) => ({ path: [i], next: put(st, [[i, { ...st.board[i], frozen: st.turnNo + 1 }]]) }));
  },
};

/** Estado depois de usar o poder: marcado como gasto e, se gasta turno, com a vez passada. */
function finish(st, id, action) {
  const us = st.turn, free = getPower(id).free;
  const next = {
    ...action.next,
    powers: { ...st.powers, [us]: st.powers[us].map((p) => (p.id === id ? { ...p, used: true } : p)) },
    lastPower: { ...st.lastPower, [us]: id },
    powerThisTurn: true,
  };
  return free ? next : endTurn({ ...next, ep: null, half: 0 });
}

/** Todas as formas LEGAIS de usar o poder agora: [{ path, mark, state }]. */
export function powerActions(st, id) {
  const us = st.turn, them = other(us), free = getPower(id).free;
  if (!free && inCheck(st)) return [];
  return GENERATORS[id](st).map((a) => ({
    path: a.path,
    mark: a.mark ?? { from: a.path[0], to: a.path[1] ?? a.path[0] },
    state: finish(st, id, a),
  })).filter(({ state }) => (free
    ? hasMoves(state)                                   // ainda precisa sobrar um lance normal
    : !inCheck(state, us) && !isAttacked(state, kingSq(state, them), us))); // não expõe o próprio rei nem dá xeque
}

/** Diz se o poder pode ser usado agora e, se não, por quê. */
export function powerStatus(st, color, id) {
  const slot = st.powers[color].find((p) => p.id === id);
  if (slot.used) return { ok: false, reason: 'Já usado nesta partida.' };
  const left = LOCKED_TURNS - st.turnsDone[color];
  if (left > 0) return { ok: false, reason: `Os poderes são liberados no seu ${LOCKED_TURNS + 1}º turno.` };
  if (st.turn !== color) return { ok: false, reason: 'Espere a sua vez.' };
  if (st.powerThisTurn) return { ok: false, reason: 'Só um poder por turno. Agora faça seu lance.' };
  if (!getPower(id).free && inCheck(st)) return { ok: false, reason: 'Em xeque, só poderes livres podem ser usados.' };
  const actions = powerActions(st, id);
  return actions.length ? { ok: true, actions } : { ok: false, reason: 'Nenhum alvo válido nesta posição.' };
}
