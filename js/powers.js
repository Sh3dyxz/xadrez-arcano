// Catálogo de poderes: o que aparece no inventário e na partida.
// O que cada poder FAZ está em power-rules.js, com o mesmo id.
//
// free:  true = não gasta o turno (usa o poder e depois ainda faz um lance normal)
// desc:  texto para quem usa (seus poderes); foe: o mesmo poder visto por quem joga contra (poderes do bot)
// steps: instrução mostrada a cada escolha do jogador
//
// O Espelho ainda não existe no jogo (regras em "Xadrez com Poderes").

export const MAX_POINTS = 8;

const svg = (d) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

export const POWERS = [
  {
    id: 'passo', name: 'Passo Lateral', cost: 1, free: false,
    desc: 'Um peão seu anda 1 casa para a esquerda ou para a direita. A casa precisa estar vazia.',
    foe: 'Um peão dele anda 1 casa para o lado.',
    steps: ['Escolha um peão', 'Escolha para que lado ele vai'],
    icon: svg('<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/>'),
  },
  {
    id: 'recuo', name: 'Recuo', cost: 1, free: false,
    desc: 'Um peão seu anda 1 casa para trás. Ele não pode ir para a 1ª fileira nem recupera o avanço duplo.',
    foe: 'Um peão dele volta 1 casa.',
    steps: ['Escolha um peão', 'Confirme a casa de trás'],
    icon: svg('<path d="M12 4v15M6 13l6 6 6-6"/>'),
  },
  {
    id: 'roque', name: 'Roque Tardio', cost: 1, free: false,
    desc: 'Faz o roque mesmo que o rei ou a torre já tenham se movido. Os dois precisam estar nas casas originais, com o caminho livre e sem passar por xeque.',
    foe: 'Ele pode rocar mesmo que o rei ou a torre já tenham se movido.',
    steps: ['Escolha para onde o rei vai'],
    icon: svg('<path d="M6 20h12M7 20V10h10v10M6 10V5h3v2h2V5h2v2h2V5h3v5"/>'),
  },
  {
    id: 'metamorfose', name: 'Metamorfose', cost: 1, free: false,
    desc: 'Transforma um cavalo seu em bispo, ou um bispo em cavalo, na mesma casa.',
    foe: 'Um cavalo dele vira bispo, ou um bispo vira cavalo.',
    steps: ['Escolha um cavalo ou bispo'],
    icon: svg('<path d="M4 9a8 8 0 0 1 14-3l2 2M20 4v4h-4M20 15a8 8 0 0 1-14 3l-2-2M4 20v-4h4"/>'),
  },
  {
    id: 'salto', name: 'Salto', cost: 2, free: false,
    desc: 'Um bispo ou torre se move na sua direção normal pulando exatamente 1 peça sua. Não captura.',
    foe: 'Um bispo ou torre dele pula por cima de 1 peça dele mesmo. Não captura.',
    steps: ['Escolha um bispo ou torre', 'Escolha onde aterrissar'],
    icon: svg('<path d="M3 17C5 5 17 5 20 16M16 13l4 3 1-5"/><circle cx="11.5" cy="17" r="2"/>'),
  },
  {
    id: 'marcha', name: 'Marcha Dupla', cost: 2, free: false,
    desc: 'Dois peões seus andam 1 casa para frente cada um, no mesmo turno. Não captura nem promove.',
    foe: 'Dois peões dele andam 1 casa no mesmo turno.',
    steps: ['Escolha o primeiro peão', 'Escolha o segundo peão'],
    icon: svg('<path d="M7 20V5M3 9l4-4 4 4M17 20V5M13 9l4-4 4 4"/>'),
  },
  {
    id: 'camelo', name: 'Cavalo Camelo', cost: 2, free: false,
    desc: 'Um cavalo seu dá um salto em "L" esticado: 3 casas numa direção e 1 para o lado. Pode capturar.',
    foe: 'Um cavalo dele salta 3 casas numa direção e 1 para o lado, e pode capturar. Cuidado com as casas a essa distância.',
    steps: ['Escolha um cavalo', 'Escolha o destino do salto'],
    icon: svg('<path d="M6 20V5h12M14 1.5L18 5l-4 3.5"/><circle cx="6" cy="20" r="1.2"/>'),
  },
  {
    id: 'trincheira', name: 'Trincheira', cost: 2, free: true,
    desc: 'Um peão seu fica imune a captura por 2 turnos do bot, mas não pode se mover nesse tempo. Ele continua atacando as casas.',
    foe: 'Um peão dele fica imune a captura por 2 turnos seus, mas preso no lugar.',
    steps: ['Escolha um peão'],
    icon: svg('<path d="M3 19h18M4 15h4v4M16 19v-4h4M8 15l2-3h4l2 3"/><circle cx="12" cy="7" r="2.2"/>'),
  },
  {
    id: 'muralha', name: 'Muralha', cost: 2, free: false,
    desc: 'Ergue um obstáculo numa casa vazia por 2 turnos do bot. Ninguém passa, para nela ou ataca através dela. Não pode ficar ao lado do rei inimigo.',
    foe: 'Ele ergue um obstáculo numa casa vazia por 2 turnos seus. Ninguém passa nem ataca através dele.',
    steps: ['Escolha uma casa vazia'],
    icon: svg('<path d="M3 5h18v14H3zM3 9.7h18M3 14.3h18M9 5v4.7M15 5v4.7M6 9.7v4.6M12 9.7v4.6M18 9.7v4.6M9 14.3V19M15 14.3V19"/>'),
  },
  {
    id: 'empurrao', name: 'Empurrão', cost: 2, free: false,
    desc: 'Empurra um peão inimigo 1 casa para trás. A casa precisa estar vazia.',
    foe: 'Ele empurra um peão seu 1 casa para trás.',
    steps: ['Escolha um peão inimigo', 'Confirme para onde ele vai'],
    icon: svg('<path d="M4 4v16M8 12h9M13 8l4 4-4 4"/><path d="M21 9v6"/>'),
  },
  {
    id: 'renascimento', name: 'Renascimento', cost: 2, free: false,
    desc: 'Um peão seu que foi capturado volta numa casa vazia da sua 2ª fileira, como novo.',
    foe: 'Um peão que você capturou volta para a 2ª fileira dele.',
    steps: ['Escolha uma casa da 2ª fileira'],
    icon: svg('<path d="M12 21c-4 0-7-3-7-7 0-5 7-11 7-11s7 6 7 11c0 4-3 7-7 7z"/><path d="M12 21c-1.8 0-3-1.4-3-3.2 0-2.3 3-4.8 3-4.8s3 2.5 3 4.8c0 1.8-1.2 3.2-3 3.2z"/>'),
  },
  {
    id: 'kamikaze', name: 'Kamikaze', cost: 2, free: false,
    desc: 'Um peão seu explode e leva junto um peão inimigo vizinho.',
    foe: 'Um peão dele explode e leva junto um peão seu vizinho.',
    steps: ['Escolha o peão que vai explodir', 'Escolha o peão inimigo'],
    icon: svg('<path d="M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3.5 3.5M15.5 15.5L19 19M19 5l-3.5 3.5M8.5 15.5L5 19"/>'),
  },
  {
    id: 'troca', name: 'Troca de Lugar', cost: 3, free: false,
    desc: 'Duas peças suas vizinhas trocam de casa. O rei não participa, e peões não podem parar na 1ª nem na última fileira.',
    foe: 'Duas peças vizinhas dele trocam de casa.',
    steps: ['Escolha uma peça', 'Escolha a vizinha que troca com ela'],
    icon: svg('<path d="M4 8h15l-4-4M20 16H5l4 4"/>'),
  },
  {
    id: 'escudo', name: 'Escudo', cost: 3, free: true,
    desc: 'Uma peça sua (menos rei e dama) não pode ser capturada no próximo turno do bot. Se ela der xeque, o escudo quebra.',
    foe: 'Uma peça dele (menos rei e dama) não pode ser capturada no seu próximo turno.',
    steps: ['Escolha a peça a proteger'],
    icon: svg('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>'),
  },
  {
    id: 'promocao', name: 'Promoção Antecipada', cost: 3, free: false,
    desc: 'Um peão seu na 6ª fileira é promovido na hora, na mesma casa, a cavalo ou bispo.',
    foe: 'Um peão dele que chegou à 6ª fileira vira cavalo ou bispo na hora.',
    steps: ['Escolha um peão na 6ª fileira', 'Escolha a peça'],
    icon: svg('<path d="M5 18h14M5 18L3.5 7.5 8.5 11 12 5l3.5 6 5-3.5L19 18"/>'),
  },
  {
    id: 'congelar', name: 'Congelar', cost: 4, free: true,
    desc: 'Uma peça inimiga (menos rei e dama) não pode se mover no próximo turno do bot. Ela continua atacando. Não pode deixar o bot sem lances.',
    foe: 'Uma peça sua (menos rei e dama) não pode se mover no seu próximo turno.',
    steps: ['Escolha a peça inimiga'],
    icon: svg('<path d="M12 2v20M4.9 6.5l14.2 11M19.1 6.5L4.9 17.5"/><path d="M9 4l3 2 3-2M9 20l3-2 3 2"/>'),
  },
];

export const getPower = (id) => POWERS.find((p) => p.id === id);
export const totalCost = (ids) => ids.reduce((s, id) => s + getPower(id).cost, 0);
