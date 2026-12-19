// Um turno inteiro em forma de recado curto. É o que o bot responde. Um jogador on-line pede o mesmo, uma parte de cada vez (ver online.js):
//   { pick, power: { id, path }, uci }
//   pick:  o poder escolhido no Draft, se for hora de escolher
//   power: o poder usado, com os alvos em path
//   uci:   o lance ("e2e4"); falta quando o poder já gastou o turno
// Nada entra na partida sem passar pelo juiz: um recado que a regra não permite é recusado.

import { legalMoves, play, toUci, gameResult } from './rules.js';
import { powerStatus } from './power-rules.js';
import { stir } from './chaos.js';
import { deal, pick } from './draft.js';

/** O poder pedido, se quem está na vez tem esse poder e pode usá-lo assim agora. */
export function findPower(st, { id, path }) {
  const status = st.powers[st.turn].some((p) => p.id === id) && powerStatus(st, st.turn, id);
  return status ? status.actions?.find((a) => String(a.path) === String(path)) : undefined;
}
/** O lance pedido, se ele é legal. */
export const findMove = (st, uci) => legalMoves(st).find((m) => toUci(m) === uci);

/** No fim de cada turno, menos no que termina a partida: a sorte do Chaos, ou as cartas do Draft se chegou a hora. */
export function closeTurn(st, past) {
  if (!(st.chaos || st.offer) || gameResult(st, [...past, st])) return st;
  return st.chaos ? stir(st) : deal(st);
}

/** Faz o turno do recado e devolve a posição seguinte, ou null se algo nele não vale. past: as posições anteriores. */
export function replay(st, turn, past = []) {
  if (st.offer) {
    if (!st.offer.ids.includes(turn.pick)) return null;
    st = pick(st, turn.pick);
  }
  const us = st.turn;
  if (turn.power) {
    const action = findPower(st, turn.power);
    if (!action) return null;
    st = action.state;
  }
  if (st.turn === us) { // o poder era livre, ou não houve poder: falta o lance
    const move = findMove(st, turn.uci);
    if (!move) return null;
    st = play(st, move);
  }
  return closeTurn(st, past);
}
