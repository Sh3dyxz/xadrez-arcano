// Catálogo de poderes.
// IMPORTANTE: por enquanto são só EXEMPLOS para dar vida ao inventário.
// Nenhum efeito está implementado (implemented: false). Vamos definir
// os poderes de verdade depois — basta editar esta lista.
//
// Campos:
//  id, name, rarity ('comum' | 'raro' | 'epico' | 'lendario'),
//  charges (usos por partida), desc, icon (SVG em linha), implemented

export const MAX_SLOTS = 3;

const svg = (d) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

export const POWERS = [
  {
    id: 'teleporte', name: 'Teleporte', rarity: 'epico', charges: 1, implemented: false,
    desc: 'Exemplo: move uma peça sua para qualquer casa vazia do tabuleiro.',
    icon: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>'),
  },
  {
    id: 'escudo', name: 'Égide', rarity: 'raro', charges: 1, implemented: false,
    desc: 'Exemplo: uma peça sua não pode ser capturada durante o próximo lance do bot.',
    icon: svg('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>'),
  },
  {
    id: 'oraculo', name: 'Oráculo', rarity: 'comum', charges: 2, implemented: false,
    desc: 'Exemplo: revela o melhor lance da posição, sussurrado pelo próprio Stockfish.',
    icon: svg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  },
  {
    id: 'gelo', name: 'Congelar', rarity: 'raro', charges: 1, implemented: false,
    desc: 'Exemplo: congela uma peça inimiga, que fica sem poder se mover por um turno.',
    icon: svg('<path d="M12 2v20M4.9 6.5l14.2 11M19.1 6.5L4.9 17.5"/><path d="M9 4l3 2 3-2M9 20l3-2 3 2"/>'),
  },
  {
    id: 'renascer', name: 'Renascer', rarity: 'lendario', charges: 1, implemented: false,
    desc: 'Exemplo: traz de volta um peão capturado para sua casa inicial.',
    icon: svg('<path d="M12 21c-4 0-7-3-7-7 0-5 7-11 7-11s7 6 7 11c0 4-3 7-7 7z"/><path d="M12 21c-1.8 0-3-1.4-3-3.2 0-2.3 3-4.8 3-4.8s3 2.5 3 4.8c0 1.8-1.2 3.2-3 3.2z"/>'),
  },
  {
    id: 'duplo', name: 'Eco', rarity: 'epico', charges: 1, implemented: false,
    desc: 'Exemplo: jogue dois lances seguidos (sem dar xeque no segundo).',
    icon: svg('<path d="M4 7h11l-3-3M20 17H9l3 3"/><path d="M15 7l3 0M9 17l-3 0"/>'),
  },
];

export const RARITY_LABEL = { comum: 'Comum', raro: 'Raro', epico: 'Épico', lendario: 'Lendário' };
export const getPower = (id) => POWERS.find((p) => p.id === id);
