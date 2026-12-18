// Níveis do bot. "engine" define como o Stockfish é limitado:
//  - skill: "Skill Level" do Stockfish (0 a 20)
//  - elo:   limita a força para um rating aproximado (mínimo 1320 no Stockfish 19)
//  - go:    quanto ele pode pensar (profundidade ou tempo em ms)
//  - blunder: chance (0 a 1) de jogar um lance aleatório, para os níveis bem fáceis
//
// "mind" define como ele usa os poderes (ver brain.js):
//  - notice: chance de ele lembrar dos poderes em cada turno
//  - shallow / deep: lances à frente na olhada rápida e na conferência
//  - recheck: quantos lances a mais no tira-teima feito antes de gastar um poder
//  - guard: se ele se preocupa com os poderes que VOCÊ ainda tem
//  - margin: folga mínima do ganho sobre o preço do poder, em centésimos de peão. Os valores vieram
//    de partidas de teste: exigir de 40 a 80 rendeu mais do que 15
//  - time: prazo em ms
export const LEVELS = [
  {
    id: 'aprendiz', name: 'Aprendiz', elo: '≈ 600', piece: 'P', pips: 1,
    desc: 'Erra bastante e deixa peças penduradas. Ideal para aprender.',
    engine: { skill: 0, go: 'depth 1', blunder: 0.35 },
    mind: { notice: 0.65, shallow: 2, deep: 3, recheck: 2, guard: false, margin: 60, time: 1200 },
  },
  {
    id: 'casual', name: 'Casual', elo: '≈ 1000', piece: 'N', pips: 2,
    desc: 'Conhece o básico, mas ainda se distrai em momentos-chave.',
    engine: { skill: 2, go: 'depth 3', blunder: 0.1 },
    mind: { notice: 0.8, shallow: 3, deep: 5, recheck: 2, guard: false, margin: 35, time: 1500 },
  },
  {
    id: 'clube', name: 'Clube', elo: '≈ 1400', piece: 'B', pips: 3,
    desc: 'Um jogador de clube sólido. Pune erros simples.',
    engine: { elo: 1400, go: 'movetime 500' },
    mind: { notice: 0.8, shallow: 4, deep: 7, recheck: 3, guard: false, margin: 50, time: 2000 },
  },
  {
    id: 'experiente', name: 'Experiente', elo: '≈ 1800', piece: 'R', pips: 4,
    desc: 'Tático e paciente. Vai exigir planos de verdade.',
    engine: { elo: 1800, go: 'movetime 800' },
    mind: { notice: 0.95, shallow: 5, deep: 9, recheck: 3, guard: true, margin: 50, time: 2500 },
  },
  {
    id: 'mestre', name: 'Mestre', elo: '≈ 2400', piece: 'Q', pips: 5,
    desc: 'Nível de mestre internacional. Poucos erros, muita precisão.',
    engine: { elo: 2400, go: 'movetime 1200' },
    mind: { notice: 1, shallow: 6, deep: 11, recheck: 3, guard: true, margin: 50, time: 3500 },
  },
  {
    id: 'stockfish', name: 'Stockfish', elo: 'Máximo', piece: 'K', pips: 6, max: true,
    desc: 'Força total do Stockfish 19. Mais forte que qualquer humano.',
    engine: { skill: 20, go: 'movetime 2000' },
    mind: { notice: 1, shallow: 6, deep: 13, recheck: 3, guard: true, margin: 50, time: 5000 },
  },
];

export const getLevel = (id) => LEVELS.find((l) => l.id === id) ?? LEVELS[2];
