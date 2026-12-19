// Regras dos poderes. Cada gerador lista TODAS as formas de usar o poder agora:
//   { path, next, mark }
//   path: sequência de escolhas do jogador (casas como número; peça de promoção como letra)
//   next: estado depois do efeito, antes de passar a vez
//   mark: casas destacadas no tabuleiro { from, to }
// powerActions() filtra essa lista pelas regras universais.
//
// Prazos: contando a partir do turno atual (st.turnNo), +1 é o próximo turno do adversário,
// +3 é o segundo, +5 o terceiro e +7 o quarto.

import {
  step, forward, relRank, onEdge, other, neighbors, isEmpty, isImmune, isStuck, attacksFrom, capture, promoted,
  castle, inCheck, kingSq, hasMoves, legalMoves, endTurn, explode, warp, SLIDES, ORTHO,
} from './rules.js';
import { getPower } from './powers.js';
import { picksNext } from './draft.js';

export const LOCKED_TURNS = 5; // poderes só a partir do 6º turno do jogador
/** Quantos turnos faltam para esta cor poder usar poderes. No Draft não há espera: cada poder só vale por 3 turnos. */
export const lockedTurns = (st, color) => (st.draft ? 0 : Math.max(0, LOCKED_TURNS - st.turnsDone[color]));

const put = (st, changes) => {
  const board = st.board.slice();
  for (const [i, p] of changes) board[i] = p;
  return { ...st, board };
};
const moved = (p) => ({ ...p, hasMoved: true });
/** Coloca um efeito na peça da casa i. */
const tag = (st, i, effect) => ({ path: [i], next: put(st, [[i, { ...st.board[i], ...effect }]]) });
/** Leva uma peça de uma casa a outra, capturando quem estiver lá. */
const go = (st, from, to) => {
  const after = st.board[to] ? capture(st, to, from) : st;
  return { path: [from, to], next: put(after, [[from, null], [to, moved(after.board[from])]]) };
};
/** Duas peças trocam de casa. */
const swap = (st, a, b) => ({ path: [a, b], next: put(st, [[a, moved(st.board[b])], [b, moved(st.board[a])]]) });
const newPawn = (st, i, hasMoved) => ({
  ...put(st, [[i, { id: st.nextId, type: 'p', color: st.turn, hasMoved }]]), nextId: st.nextId + 1,
});

const squares = (st, test) => st.board.flatMap((p, i) => (p && test(p, i) ? [i] : []));
const own = (st, types, test = () => true) => squares(st, (p) => p.color === st.turn && types.includes(p.type) && test(p));
const foes = (st, types) => squares(st, (p) => p.color !== st.turn && types.includes(p.type));
const free = (p) => !isStuck(p); // congelada ou na trincheira, a peça não sai do lugar
const empties = (st, list) => list.filter((t) => t >= 0 && isEmpty(st, t));
const everywhere = (st) => empties(st, st.board.map((_, i) => i));
/** Casas em que dá para colocar alguma coisa: vazias e sem portal, seja de quem for. */
const vacant = (st) => { const taken = st.portals.flatMap((o) => o.squares); return everywhere(st).filter((i) => !taken.includes(i)); };
/** Há na casa uma peça inimiga que pode ser capturada? spared: tipos que escapam. */
const prey = (st, i, spared = 'k') => {
  const v = st.board[i];
  return !!v && v.color !== st.turn && !spared.includes(v.type) && !isImmune(v);
};
const stillHas = (st, color, ids) => st.powers[color].some((p) => !p.used && (!ids || ids.includes(p.id)));

const GENERATORS = {
  passo(st) {
    return own(st, 'p', free).flatMap((i) => empties(st, [step(i, -1, 0), step(i, 1, 0)]).map((t) => go(st, i, t)));
  },

  recuo(st) {
    return own(st, 'p', free).flatMap((i) => empties(st, [step(i, 0, -forward(st.turn))]).map((t) => go(st, i, t)));
  },

  roque(st) {
    return ['k', 'q'].map((side) => castle(st, st.turn, side, true)).filter(Boolean).map((c) => ({
      path: [c.to],
      next: put(st, [[c.from, null], [c.rookFrom, null], [c.to, moved(st.board[c.from])], [c.rookTo, moved(st.board[c.rookFrom])]]),
      mark: { from: c.from, to: c.to },
    }));
  },

  metamorfose(st) {
    return own(st, 'nb').map((i) => tag(st, i, { type: st.board[i].type === 'n' ? 'b' : 'n' }));
  },

  trote(st) {
    return own(st, 'n', free).flatMap((i) => empties(st, ORTHO.map(([f, r]) => step(i, f, r))).map((t) => go(st, i, t)));
  },

  salto(st) {
    const out = [];
    for (const i of own(st, 'br', free)) {
      for (const [f, r] of SLIDES[st.board[i].type]) {
        let t = step(i, f, r);
        while (t >= 0 && isEmpty(st, t)) t = step(t, f, r);
        if (t < 0 || st.board[t]?.color !== st.turn) continue; // só pula peça própria
        for (t = step(t, f, r); t >= 0 && isEmpty(st, t); t = step(t, f, r)) out.push(go(st, i, t));
      }
    }
    return out;
  },

  marcha(st) {
    const steps = own(st, 'p', free).flatMap((i) => empties(st, [step(i, 0, forward(st.turn))]).map((t) => [i, t]));
    return steps.flatMap(([a, ta]) => steps.filter(([b]) => b !== a).map(([b, tb]) => ({
      path: [a, b],
      next: put(st, [[a, null], [b, null], [ta, moved(st.board[a])], [tb, moved(st.board[b])]]),
      mark: { from: ta, to: tb },
    })));
  },

  camelo(st) {
    const leaps = [[3, 1], [3, -1], [-3, 1], [-3, -1], [1, 3], [1, -3], [-1, 3], [-1, -3]];
    return own(st, 'n', free).flatMap((i) => leaps.map(([f, r]) => step(i, f, r))
      .filter((t) => t >= 0 && (isEmpty(st, t) || prey(st, t))).map((t) => go(st, i, t)));
  },

  trincheira(st) {
    return own(st, 'p', (p) => !p.marked).map((i) => tag(st, i, { trench: st.turnNo + 3 }));
  },

  muralha(st) {
    const near = neighbors(kingSq(st, other(st.turn)));
    return vacant(st).filter((i) => !near.includes(i))
      .map((i) => ({ path: [i], next: { ...st, walls: [...st.walls, { sq: i, until: st.turnNo + 3 }] } }));
  },

  empurrao(st) {
    // um peão andou: a contagem dos 50 lances recomeça. E quem foi empurrado não pode mais ser capturado en passant
    return foes(st, 'p').flatMap((i) => empties(st, [step(i, 0, forward(st.turn))])
      .map((t) => go({ ...st, half: 0, ep: t === st.ep ? null : st.ep }, i, t)));
  },

  renascimento(st) {
    const us = st.turn, lost = st.captured[us], k = lost.indexOf('p');
    if (k < 0) return [];
    const captured = { ...st.captured, [us]: lost.filter((_, j) => j !== k) };
    return everywhere(st).filter((i) => relRank(i, us) === 2)
      .map((i) => ({ path: [i], next: { ...newPawn(st, i, false), captured } }));
  },

  kamikaze(st) {
    return own(st, 'p').flatMap((i) => neighbors(i).filter((t) => prey(st, t, 'nbrqk'))
      .map((t) => ({ path: [i, t], next: capture(capture(st, i), t) })));
  },

  rastro(st) {
    // a muralha que fica para trás não pode nascer ao lado do rei inimigo
    const near = neighbors(kingSq(st, other(st.turn)));
    return own(st, 'rb', free).filter((i) => !near.includes(i))
      .flatMap((i) => attacksFrom(st, i).filter((t) => !st.board[t] || prey(st, t)).map((t) => {
        const a = go(st, i, t);
        return { ...a, next: { ...a.next, walls: [...a.next.walls, { sq: i, until: st.turnNo + 1 }] } };
      }));
  },

  lanca(st) {
    const up = forward(st.turn);
    return own(st, 'p', free).flatMap((i) => [-1, 1].flatMap((df) => {
      const mid = step(i, df, up), t = step(i, 2 * df, 2 * up);
      return t >= 0 && isEmpty(st, mid) && prey(st, t, 'kq') ? [go(st, i, t)] : [];
    }));
  },

  bomba(st) {
    return foes(st, 'p').filter((i) => !st.board[i].bomb).map((i) => tag(st, i, { bomb: st.turnNo + 5 }));
  },

  proibicao(st) {
    return [{ path: [], next: { ...st, bans: [...st.bans, { color: other(st.turn), until: st.turnNo + 1 }] } }];
  },

  marca(st) {
    return foes(st, 'pnbrq').map((i) => tag(st, i, { marked: st.turnNo + 5 }));
  },

  vinganca(st) {
    return own(st, 'pnbrq').map((i) => ({
      path: [i], next: { ...st, vengeances: [...st.vengeances, { color: st.turn, piece: st.board[i].id, until: st.turnNo + 3 }] },
    }));
  },

  troca(st) {
    const mine = own(st, 'pnbrq', free);
    return mine.flatMap((i) => neighbors(i).filter((t) => mine.includes(t)).map((t) => swap(st, i, t)));
  },

  escudo(st) {
    const enemyKing = kingSq(st, other(st.turn));
    return own(st, 'pnbr', (p) => !p.marked).filter((i) => !attacksFrom(st, i).includes(enemyKing))
      .map((i) => tag(st, i, { shield: st.turnNo + 1 }));
  },

  promocao(st) {
    return own(st, 'p').filter((i) => relRank(i, st.turn) === 6).flatMap((i) => ['n', 'b'].map((type) => ({
      path: [i, type], next: put(st, [[i, promoted(st.board[i], type)]]), mark: { from: i, to: i },
    })));
  },

  portal(st) {
    const open = vacant(st);
    let pair = 1; while (st.portals.some((o) => o.pair === pair)) pair++; // o primeiro número livre
    return open.flatMap((a) => open.filter((b) => b !== a).map((b) => ({
      path: [a, b], next: { ...st, portals: [...st.portals, { color: st.turn, squares: [a, b], pair, until: st.turnNo + 7 }] },
    })));
  },

  bateevolta(st) {
    return own(st, 'n', free).flatMap((i) => attacksFrom(st, i).filter((t) => prey(st, t))
      .map((t) => ({ path: [i, t], next: capture(st, t, i) })));
  },

  cerco(st) {
    const allies = own(st, 'pnbrq');
    return foes(st, 'pnbr').filter((i) => prey(st, i) && neighbors(i).filter((t) => allies.includes(t)).length >= 2)
      .map((i) => ({ path: [i], next: capture(st, i) }));
  },

  veterano(st) {
    return own(st, 'p', (p) => !p.veteran).map((i) => tag(st, i, { veteran: true }));
  },

  trocainimiga(st) {
    const theirs = foes(st, 'pnbr');
    return theirs.flatMap((i) => neighbors(i).filter((t) => theirs.includes(t)).map((t) => swap(st, i, t)));
  },

  guardacostas(st) {
    const pawns = own(st, 'p', (p) => !isImmune(p)); // imune a captura, o peão não poderia cair no lugar de ninguém
    return own(st, 'pnbrq', (p) => !isImmune(p)).flatMap((i) => neighbors(i)
      .filter((t) => pawns.includes(t) && !(st.board[i].type === 'p' && onEdge(t))) // um peão não pode ir parar na 1ª fileira
      .map((t) => ({
        path: [i, t],
        next: { ...st, guards: [...st.guards, { piece: st.board[i].id, pawn: st.board[t].id, until: st.turnNo + 1 }] },
      })));
  },

  congelar(st) {
    // o gelo da Vingança dura mais: congelar de novo a mesma peça só o encurtaria
    return foes(st, 'pnbr').filter((i) => !st.board[i].frozen).map((i) => tag(st, i, { frozen: st.turnNo + 1 }));
  },

  coroacao(st) {
    return own(st, 'rb', (p) => free(p) && !p.crown).map((i) => tag(st, i, { crown: st.turnNo }))
      .filter(({ path, next }) => legalMoves(next, { from: path[0] }).some((m) => m.crown)); // só se houver um lance de dama
  },

  divisao(st) {
    const pawns = own(st, 'p'), back = -forward(st.turn);
    if (pawns.length >= 8) return [];
    return pawns.flatMap((i) => empties(st, [[-1, 0], [1, 0], [-1, back], [0, back], [1, back]].map(([f, r]) => step(i, f, r)))
      .map((t) => ({ path: [i, t], next: newPawn(st, t, true) })));
  },

  trocareal(st) {
    return own(st, 'p', free).flatMap((i) => own(st, 'q', free).map((q) => swap(st, i, q)));
  },
};

/** Poderes que só atrapalham outros poderes: sem o que impedir, não fariam nada. */
const POINTLESS = {
  proibicao: (st) => !stillHas(st, other(st.turn)) && !picksNext(st, other(st.turn)),
  marca: (st) => !stillHas(st, other(st.turn), ['escudo', 'trincheira']),
};

/**
 * Modo Chaos: onde a sorte pode colocar o efeito deste poder a favor de quem ACABOU de jogar: [{ path, state }].
 * Os alvos e os prazos são os mesmos, como se ele tivesse usado o poder no turno que terminou. Só a
 * Coroação, que vale durante um turno do dono, fica para o próximo turno dele.
 */
export function luckyUses(st, id) {
  const turnNo = st.turnNo + (id === 'coroacao' ? 1 : -1);
  return GENERATORS[id]({ ...st, turn: other(st.turn), turnNo })
    .map(({ path, next }) => ({ path, state: { ...next, turn: st.turn, turnNo: st.turnNo } }))
    .filter(({ state }) => inCheck(state) === inCheck(st)); // um poder pode dar xeque; a sorte, não
}

/** Estado depois de usar o poder: marcado como gasto e, se gasta turno, com a vez passada. Quem parou num portal já saiu do outro lado. */
function finish(st, id, next) {
  const us = st.turn;
  const done = {
    ...warp(next),
    powers: { ...st.powers, [us]: st.powers[us].map((p) => (p.id === id ? { ...p, used: true } : p)) },
    lastPower: { ...st.lastPower, [us]: id },
    powerThisTurn: true,
  };
  return getPower(id).free ? done : endTurn({ ...done, ep: null, half: 0 });
}

/** Nenhum poder leva um peão à 1ª fileira do dono nem à última, nem para entrar num portal. Só a Troca Real pode usar a 1ª. */
const pawnsFit = (before, after, id) => after.board.every((p, i) => p?.type !== 'p' || !onEdge(i)
  || before.board[i]?.id === p.id || (id === 'trocareal' && relRank(i, p.color) === 1));

/** Todas as formas LEGAIS de usar o poder agora: [{ path, mark, state }]. */
export function powerActions(st, id) {
  const us = st.turn, isFree = getPower(id).free;
  if (POINTLESS[id]?.(st)) return [];
  const legal = ({ next, state }) => pawnsFit(st, next, id) && (isFree
    ? hasMoves(state)          // ainda precisa sobrar um lance normal
    : !inCheck(state, us)); // o próprio rei não termina em xeque: quem já está em xeque só usa o que o salva. Dar xeque e mate, pode
  const list = GENERATORS[id]({ ...st, events: [] }).map(({ path, next, mark }) => ({
    path, mark: mark ?? { from: path[0], to: path[1] ?? path[0] }, next, state: finish(st, id, next),
  }));
  // abrir portais não mexe em peça nenhuma: se um par pode, todos os outros (são mais de mil) também podem, e vice-versa
  const ok = id === 'portal' ? (list.length && legal(list[0]) ? list : []) : list.filter(legal);
  return isFree ? ok : ok.map((a) => ({ ...a, state: explode(a.state) }));
}

/** Poderes que a cor da vez pode usar agora (sem olhar se há alvo). */
export const readyPowers = (st) => (st.powerThisTurn || isBanned(st) || lockedTurns(st, st.turn) ? []
  : st.powers[st.turn].filter((p) => !p.used).map((p) => p.id));
/** Quem está na vez não tem lance normal que salve o rei: algum poder salva? Enquanto salvar, não é xeque-mate. */
export const canEscape = (st) => readyPowers(st).some((id) => powerActions(st, id).length > 0);

/** Diz se o poder pode ser usado agora e, se não, por quê. */
export function powerStatus(st, color, id) {
  const slot = st.powers[color].find((p) => p.id === id);
  if (slot.used) return { ok: false, reason: st.draft ? 'Já usado. Espere a próxima escolha.' : 'Já usado nesta partida.' };
  if (lockedTurns(st, color)) return { ok: false, reason: `Os poderes são liberados no seu ${LOCKED_TURNS + 1}º turno.` };
  if (st.turn !== color) return { ok: false, reason: 'Espere a sua vez.' };
  if (isBanned(st)) return { ok: false, reason: 'O adversário usou Proibição: nenhum poder neste turno.' };
  if (st.powerThisTurn) return { ok: false, reason: 'Só um poder por turno. Agora faça seu lance.' };
  const actions = powerActions(st, id);
  if (actions.length) return { ok: true, actions };
  return { ok: false, reason: inCheck(st) ? 'Você está em xeque, e este poder não salva seu rei agora.' : getPower(id).none ?? 'Nenhum alvo válido nesta posição.' };
}
/** Quem está na vez foi proibido de usar poderes neste turno? */
export const isBanned = (st) => st.bans.some((b) => b.color === st.turn);
