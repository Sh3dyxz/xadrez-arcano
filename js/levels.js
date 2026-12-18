// Níveis do bot. "engine" define como o Stockfish é limitado:
//  - skill: "Skill Level" do Stockfish (0 a 20)
//  - elo:   limita a força para um rating aproximado (mínimo 1320 no Stockfish 19)
//  - go:    quanto ele pode pensar (profundidade ou tempo em ms)
//  - blunder: chance (0 a 1) de jogar um lance aleatório, para os níveis bem fáceis
export const LEVELS = [
  {
    id: 'aprendiz', name: 'Aprendiz', elo: '≈ 600', piece: 'P', pips: 1,
    desc: 'Erra bastante e deixa peças penduradas. Ideal para aprender.',
    engine: { skill: 0, go: 'depth 1', blunder: 0.35 },
  },
  {
    id: 'casual', name: 'Casual', elo: '≈ 1000', piece: 'N', pips: 2,
    desc: 'Conhece o básico, mas ainda se distrai em momentos-chave.',
    engine: { skill: 2, go: 'depth 3', blunder: 0.1 },
  },
  {
    id: 'clube', name: 'Clube', elo: '≈ 1400', piece: 'B', pips: 3,
    desc: 'Um jogador de clube sólido. Pune erros simples.',
    engine: { elo: 1400, go: 'movetime 500' },
  },
  {
    id: 'experiente', name: 'Experiente', elo: '≈ 1800', piece: 'R', pips: 4,
    desc: 'Tático e paciente. Vai exigir planos de verdade.',
    engine: { elo: 1800, go: 'movetime 800' },
  },
  {
    id: 'mestre', name: 'Mestre', elo: '≈ 2400', piece: 'Q', pips: 5,
    desc: 'Nível de mestre internacional. Poucos erros, muita precisão.',
    engine: { elo: 2400, go: 'movetime 1200' },
  },
  {
    id: 'stockfish', name: 'Stockfish', elo: 'Máximo', piece: 'K', pips: 6, max: true,
    desc: 'Força total do Stockfish 19. Mais forte que qualquer humano.',
    engine: { skill: 20, go: 'movetime 2000' },
  },
];

export const getLevel = (id) => LEVELS.find((l) => l.id === id) ?? LEVELS[2];
