// Modo Chaos: depois de cada turno, a sorte ajuda quem acabou de jogar. Uma peça dele ganha um efeito
// positivo, ou uma peça do adversário ganha um negativo. Vale igual para os dois lados.
//
// O modo fica anotado no estado da partida (chaos: true). O sorteio acontece fora de play(), só quando
// o turno termina de verdade: assim o bot, ao imaginar lances, também não sabe o que vai sair.

import { EFFECTS } from './effects.js';
import { luckyUses } from './power-rules.js';
import { hasMoves, freezes, other, rollsOf } from './rules.js';

/** Os efeitos que podem sair: os marcados com drawn em effects.js. */
export const LUCK = EFFECTS.filter((e) => e.drawn);

/**
 * Chance de cada efeito em relação aos outros. Bomba e Veterano já custam um turno como poder; de graça e
 * na mesma chance, as bombas comiam quase todos os peões, e uma em cada três partidas empatava sem peças.
 */
const weight = (effect) => (effect.rare ? 1 : 3);
/** Embaralha; quem tem mais peso tende a vir antes. */
const shuffle = (list, random, weigh = () => 1) => list.map((x) => [random() ** (1 / weigh(x)), x]).sort(([a], [b]) => b - a).map(([, x]) => x);

/** A peça da casa i já está com este efeito? */
function has(st, kind, i) {
  const p = st.board[i];
  if (kind === 'guard') return st.guards.some((g) => g.piece === p.id);
  if (kind === 'vengeance') return st.vengeances.some((v) => v.piece === p.id);
  return !!p[kind];
}

/** A sorte muda a partida, mas não a termina: depois dela, os dois lados ainda têm lances para fazer. */
const fair = (st) => [st, { ...st, turn: other(st.turn), turnNo: st.turnNo + 1 }].every((s) => hasMoves(s) && !freezes(s));

/** Onde este efeito pode cair agora: [{ path, state }]. */
export const luckyDraws = (st, effect) => luckyUses(st, effect.powers[0]).filter(({ path }) => !has(st, effect.id, path[0]));

/**
 * Sorteia um efeito para o turno que acabou de terminar e devolve o estado com ele, anotado em events.
 * Primeiro sai o efeito, entre os que têm onde cair; depois a peça, todas com a mesma chance.
 */
export function stir(st, random = rollsOf(st)) {
  for (const effect of shuffle(LUCK, random, weight)) {
    const lucky = shuffle(luckyDraws(st, effect), random).find(({ state }) => fair(state));
    if (!lucky) continue;
    const sq = lucky.path[0], { id, color } = st.board[sq];
    return { ...lucky.state, events: [...st.events, { power: 'chaos', effect: effect.id, color, id, sq }] };
  }
  return st; // não há nenhuma peça que possa receber alguma coisa
}
