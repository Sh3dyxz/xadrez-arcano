// Quanto vale GUARDAR cada poder. É o que impede o bot de usar um poder só por usar:
// ele precisa ganhar agora mais do que espera ganhar esperando.
//
// Os números vieram de 120 partidas de treino (testes/laboratorio.html). Em cada turno o bot
// anotou quanto ganharia com o melhor uso de cada poder; o preço é o ganho médio de quem
// espera pela melhor hora, medido em chance de vitória e convertido para centésimos de peão.

import { POWERS, MAX_POINTS, totalCost } from './powers.js';

// Preço nos turnos 7, 12, 17, 25, 35 e 45 em diante
const TURNS = [7, 12, 17, 25, 35, 45];
const PRICE = {
  congelar: [300, 283, 262, 238, 212, 159],
  escudo: [226, 201, 173, 166, 127, 54],
  camelo: [153, 130, 91, 62, 41, 21],
  marcha: [73, 61, 44, 37, 30, 10],
  trincheira: [70, 69, 62, 60, 52, 15],
  passo: [68, 60, 50, 47, 40, 18],
  metamorfose: [64, 54, 39, 29, 27, 19],
  troca: [62, 58, 41, 27, 20, 9],
  renascimento: [59, 62, 61, 69, 79, 79],
  salto: [57, 53, 40, 32, 16, 3],
  muralha: [53, 51, 49, 47, 44, 22],
  kamikaze: [33, 29, 25, 19, 16, 5],
  recuo: [30, 29, 26, 27, 25, 9],
  empurrao: [27, 27, 25, 25, 25, 20],
  promocao: [20, 20, 20, 20, 20, 12],
  roque: [5, 3, 2, 1, 0, 0],
};

/**
 * Comprime as vantagens enormes: passar de +1 para +2 peões muda a partida,
 * passar de +15 para +16 quase não muda nada.
 */
export const soft = (cp) => Math.sign(cp) * 600 * Math.log1p(Math.abs(cp) / 600);

/**
 * Preço de gastar o poder agora.
 *   turns: turnos que o dono já jogou
 *   cp:    nota da posição. Com a partida quase decidida, para qualquer lado, sobram menos
 *          turnos e guardar vale menos (perdendo feio, o bot arrisca logo).
 */
export function holdValue(id, turns, cp = 0) {
  const p = PRICE[id], k = TURNS.findIndex((t) => t > turns);
  let price = k === 0 ? p[0] : p[p.length - 1];
  if (k > 0) price = p[k - 1] + (p[k] - p[k - 1]) * (turns - TURNS[k - 1]) / (TURNS[k] - TURNS[k - 1]);
  return price * Math.max(0.35, 1 - Math.abs(soft(cp)) / 1000);
}

/** Os 3 poderes do bot: diferentes dos seus, dentro dos mesmos 8 pontos, sorteados entre os bons conjuntos. */
export function pickBotKit(taken, level, random = Math.random) {
  const ids = POWERS.map((p) => p.id).filter((id) => !taken.includes(id) && PRICE[id][0] >= 10);
  const kits = [];
  for (let a = 0; a < ids.length; a++) {
    for (let b = a + 1; b < ids.length; b++) {
      for (let c = b + 1; c < ids.length; c++) {
        const kit = [ids[a], ids[b], ids[c]];
        if (totalCost(kit) <= MAX_POINTS) kits.push({ kit, worth: kit.reduce((n, id) => n + PRICE[id][0], 0) });
      }
    }
  }
  // quanto mais forte o nível, mais ele prefere os conjuntos valiosos
  const taste = 110 + 70 * (6 - level.pips), top = Math.max(...kits.map((k) => k.worth));
  const weights = kits.map((k) => Math.exp((k.worth - top) / taste));
  let dart = random() * weights.reduce((x, y) => x + y, 0);
  return (kits.find((_, i) => (dart -= weights[i]) <= 0) ?? kits[0]).kit;
}
