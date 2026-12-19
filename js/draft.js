// Modo Draft: ninguém traz poderes. A cada 3 turnos, cada jogador escolhe 1 de 3 poderes sorteados para ele
// e tem os próximos 3 turnos para usá-lo. O que não foi usado se perde na escolha seguinte.
//
// O modo fica anotado no estado da partida (draft: true). Quem tira o poder vencido e abre a escolha é o
// endTurn() de rules.js: offer = { ids: [], lost }. Os 3 poderes só são sorteados aqui, quando o turno termina
// de verdade: assim o bot, ao imaginar lances, também não sabe o que vai sair.

import { POWERS } from './powers.js';
import { DRAFT_TURNS, other, relRank, rollsOf } from './rules.js';

export const OPTIONS = 3;

/** Esta cor tem pelo menos n peças desses tipos? */
const has = (st, color, types, n = 1, test = () => true) =>
  st.board.filter((p, i) => p?.color === color && types.includes(p.type) && test(p, i)).length >= n;
const mine = (types, n) => (st, us) => has(st, us, types, n);
const theirs = (types, n) => (st, us) => has(st, other(us), types, n);
const both = (a, b) => (st, us) => a(st, us) && b(st, us);

/** O que cada poder precisa para ter alguma chance nos próximos 3 turnos. Sem isso, ele não entra no sorteio. */
const NEEDS = {
  passo: mine('p'), recuo: mine('p'), trincheira: mine('p'), veterano: mine('p'), marcha: mine('p', 2),
  trote: mine('n'), camelo: mine('n'), bateevolta: both(mine('n'), theirs('pnbrq')), metamorfose: mine('nb'),
  salto: mine('br'), rastro: mine('br'), coroacao: mine('br'), escudo: mine('pnbr'), vinganca: mine('pnbrq'), troca: mine('pnbrq', 2),
  guardacostas: both(mine('p'), mine('pnbrq', 2)), trocareal: both(mine('p'), mine('q')),
  lanca: both(mine('p'), theirs('pnbr')), kamikaze: both(mine('p'), theirs('p')), cerco: both(mine('pnbrq', 2), theirs('pnbr')),
  bomba: theirs('p'), empurrao: theirs('p'), congelar: theirs('pnbr'), trocainimiga: theirs('pnbr', 2),
  divisao: (st, us) => has(st, us, 'p') && !has(st, us, 'p', 8),
  renascimento: (st, us) => st.captured[us].includes('p'),
  promocao: (st, us) => has(st, us, 'p', 1, (p, i) => relRank(i, us) >= 4 && relRank(i, us) <= 6), // chega à 6ª a tempo
  marca: (st, us) => !picksNext(st, other(us)) && st.powers[other(us)].some((p) => !p.used && ['escudo', 'trincheira'].includes(p.id)),
  roque: (st, us) => { // só quando o roque normal já se perdeu, com as peças de volta em casa
    const base = us === 'w' ? 0 : 56, own = (i, type) => { const p = st.board[i]; return p?.color === us && p.type === type ? p : null; };
    const king = own(base + 4, 'k');
    return !!king && [base, base + 7].some((i) => { const rook = own(i, 'r'); return !!rook && (king.hasMoved || rook.hasMoved); });
  },
};
/** Os poderes que podem sair agora para quem está na vez. */
export const draftable = (st) => POWERS.map((p) => p.id).filter((id) => NEEDS[id]?.(st, st.turn) ?? true);

/** O Portal demora demais para o bot saber quanto vale: entre as opções, ele fica com outra. */
export const botOptions = (ids) => ids.filter((id) => id !== 'portal');

/** Se chegou a hora da escolha, sorteia os poderes. Todos têm a mesma chance. */
export function deal(st, random = rollsOf(st)) {
  if (!st.offer) return st;
  const ids = draftable(st).map((id) => [random(), id]).sort(([a], [b]) => a - b).slice(0, OPTIONS).map(([, id]) => id);
  return { ...st, offer: { ...st.offer, ids } };
}

/** Quem está na vez fica com este poder. */
export const pick = (st, id) => ({ ...st, offer: null, powers: { ...st.powers, [st.turn]: [{ id, used: false }] } });

/** O próximo turno desta cor, que espera a vez, já começa com uma escolha? O poder que ela ainda tiver vai se perder. */
export const picksNext = (st, color) => !!st.draft && st.turn !== color && st.turnsDone[color] > 0 && st.turnsDone[color] % DRAFT_TURNS === 0;

/** Quantos turnos desta cor faltam até a próxima escolha, contando o atual se for a vez dela. */
export const turnsLeft = (st, color) => DRAFT_TURNS - (st.turnsDone[color] % DRAFT_TURNS);
