// O que um jogador pode pedir e o que ele pode saber, numa partida pela internet.
// Quem criou a sala é o juiz: a partida de verdade está no navegador dele. O convidado manda pedidos (escolher um poder
// do Draft, usar um poder, fazer um lance) e recebe de volta a posição nova. Tudo aqui é conta pura; quem manda os
// recados é o main.js, pela ligação do net.js.

import { MAX_POINTS, getPower, totalCost } from './powers.js';
import { hideSecrets } from './rules.js';
import { findPower, findMove } from './turns.js';

/** O conjunto de poderes que o convidado mandou cabe nas regras? */
export const fairKit = (ids) => Array.isArray(ids) && ids.length <= MAX_POINTS && new Set(ids).size === ids.length
  && ids.every((id) => typeof id === 'string' && getPower(id)) && totalCost(ids) <= MAX_POINTS;

/**
 * O que o pedido desta cor faz agora: { pick }, { action } (o poder) ou { move }. null se a regra não deixa.
 * ask: { pick: id }, { power: { id, path } } ou { uci }
 */
export function judge(st, color, ask) {
  if (st.turn !== color) return null;
  if (st.offer) return st.offer.ids.includes(ask.pick) ? { pick: ask.pick } : null;
  if (ask.power) {
    const action = findPower(st, ask.power);
    return action ? { action } : null;
  }
  const move = findMove(st, ask.uci);
  return move ? { move } : null;
}

/**
 * A posição como esta cor pode conhecê-la. Ficam de fora a peça da Vingança do outro lado e a semente,
 * que contaria de antemão todos os sorteios da partida.
 */
export function stateFor(st, color) {
  const { seed, ...seen } = hideSecrets(st, color);
  const secret = (e) => e.effect === 'vengeance' && e.color !== color;
  return seen.events.some(secret) ? { ...seen, events: seen.events.map((e) => (secret(e) ? { ...e, id: null, sq: null } : e)) } : seen;
}
/** Um turno do histórico, do mesmo jeito. */
export const turnFor = (h, color) => ({ ...h, state: stateFor(h.state, color), note: h.by === color ? h.note : h.veiled });
