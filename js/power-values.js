// Quanto vale GUARDAR cada poder. É o que impede o bot de usar um poder só por usar:
// ele precisa ganhar agora mais do que espera ganhar esperando.
//
// Os números vieram de partidas de treino (testes/laboratorio.html): 120 com os primeiros
// poderes, 120 com os novos e 120 só com a Bomba-Relógio. Em cada turno o bot anotou quanto
// ganharia com o melhor uso de cada poder; o preço é o ganho médio de quem espera pela melhor
// hora, medido em chance de vitória e convertido para centésimos de peão.

import { POWERS, MAX_POINTS, totalCost } from './powers.js';

// Preço nos turnos 7, 12, 17, 25, 35 e 45 em diante
const TURNS = [7, 12, 17, 25, 35, 45];
const PRICE = {
  congelar: [300, 283, 262, 238, 212, 159],
  lanca: [234, 174, 126, 86, 63, 12],
  escudo: [226, 201, 173, 166, 127, 54],
  coroacao: [184, 174, 159, 165, 131, 80],
  cerco: [168, 133, 105, 92, 71, 16],
  camelo: [153, 130, 91, 62, 41, 21],
  vinganca: [149, 143, 129, 106, 83, 24],
  bateevolta: [140, 106, 79, 51, 25, 9],
  bomba: [126, 98, 78, 66, 62, 69],
  guardacostas: [101, 87, 83, 63, 34, 4],
  divisao: [99, 102, 93, 90, 82, 44],
  trocainimiga: [92, 82, 57, 38, 20, 4],
  trocareal: [77, 71, 63, 43, 16, 2],
  marcha: [73, 61, 44, 37, 30, 10],
  trincheira: [70, 69, 62, 60, 52, 15],
  passo: [68, 60, 50, 47, 40, 18],
  metamorfose: [64, 54, 39, 29, 27, 19],
  troca: [62, 58, 41, 27, 20, 9],
  renascimento: [59, 62, 61, 69, 79, 79],
  salto: [57, 53, 40, 32, 16, 3],
  muralha: [53, 51, 49, 47, 44, 22],
  rastro: [42, 42, 39, 38, 46, 23],
  trote: [40, 34, 27, 21, 21, 28],
  kamikaze: [33, 29, 25, 19, 16, 5],
  recuo: [30, 29, 26, 27, 25, 9],
  empurrao: [27, 27, 25, 25, 25, 20],
  veterano: [25, 22, 19, 16, 15, 5],
  promocao: [20, 20, 20, 20, 20, 12],
  roque: [5, 3, 2, 1, 0, 0],
  // estes o treino não mede: os dois primeiros dependem dos poderes do adversário, e o bot não usa o Portal
  proibicao: [40, 40, 35, 30, 25, 10],
  marca: [25, 25, 20, 20, 15, 5],
  portal: [0, 0, 0, 0, 0, 0],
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

/** Este poder serve para alguma coisa contra os que você levou? Os que só calam poderes dependem deles. */
const useful = (id, taken, level) => {
  if (id === 'proibicao') return level.mind.guard && taken.length > 0;
  if (id === 'marca') return level.mind.guard && taken.some((x) => x === 'escudo' || x === 'trincheira');
  return PRICE[id][0] >= 10;
};

/** Os 3 poderes do bot: diferentes dos seus, dentro dos mesmos 8 pontos, sorteados entre os bons conjuntos. */
export function pickBotKit(taken, level, random = Math.random) {
  const ids = POWERS.map((p) => p.id).filter((id) => !taken.includes(id) && useful(id, taken, level));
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
