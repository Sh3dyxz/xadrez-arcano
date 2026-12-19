// Distribui partidas entre vários trabalhadores e junta os resultados.
// Uso, no console da página:
//   await lab.run('train', 1, 120); lab.prices()                  refaz a tabela de js/power-values.js
//   await lab.run('train', 1, 120, { ids: ['cerco'] })            só alguns poderes
//   await lab.run('match', 1, 60, { a, b, sameKit }); lab.summary()   dois bots se enfrentam

export const lab = { results: [], errors: [], done: 0, total: 0, running: false };
const status = document.querySelector('#status');

lab.run = async (job, first, count, extra = {}, { workers = 5, engines = 2 } = {}) => {
  Object.assign(lab, { results: [], errors: [], done: 0, total: count, running: true, job, started: performance.now() });
  let next = first;
  const crew = Array.from({ length: workers }, () => new Worker(new URL('./lab-worker.js', import.meta.url), { type: 'module' }));
  lab.crew = crew;
  await Promise.all(crew.map(async (w) => {
    while (next < first + count) {
      const seed = next++;
      const reply = await new Promise((resolve) => {
        w.onmessage = (e) => resolve(e.data);
        w.onerror = (e) => resolve({ error: `trabalhador: ${e.message} (${e.filename}:${e.lineno})` });
        w.postMessage({ job, seed, engines, ...extra });
      });
      if (reply.ok) lab.results.push(reply.ok); else lab.errors.push(reply.error);
      lab.done++;
      status.textContent = `${job}: ${lab.done} de ${count} (${Math.round((performance.now() - lab.started) / 1000)} s)`;
    }
    w.terminate(); // encerra também os Stockfish que ele abriu
  }));
  lab.running = false;
  lab.seconds = Math.round((performance.now() - lab.started) / 1000);
  return lab.results;
};
/** Placar da arena do ponto de vista do lado "a", com a margem de erro (95%). */
lab.summary = (games = lab.results) => {
  const n = games.length, mean = games.reduce((s, g) => s + g.score, 0) / n;
  const err = 1.96 * Math.sqrt(games.reduce((s, g) => s + (g.score - mean) ** 2, 0) / Math.max(1, n - 1) / n);
  const count = (v) => games.filter((g) => g.score === v).length;
  const uses = games.flatMap((g) => g.log.filter((l) => l.who === 'a'));
  const median = (l) => [...l].sort((x, y) => x - y)[l.length >> 1] ?? 0;
  return {
    partidas: n, vitorias: count(1), empates: count(0.5), derrotas: count(0),
    pontos: `${(mean * 100).toFixed(1)}% ± ${(err * 100).toFixed(1)}`,
    poderesPorPartida: +(uses.length / n).toFixed(2), turnoTipico: median(uses.map((l) => l.t)), ganhoTipico: median(uses.map((l) => l.gain)),
  };
};
/**
 * Quanto vale guardar cada poder, a partir das partidas de treino. Vai do último turno para
 * o primeiro comparando o ganho de usar agora com o que se ganharia, em média, esperando.
 * A conta é em chance de vitória: ganhar a dama já estando com a partida na mão não vale nada.
 */
lab.prices = (games = lab.results) => {
  const chance = (cp) => 1 / (1 + 10 ** (-cp / 400)) - 0.5, toCp = (u) => 400 * Math.log10((0.5 + u) / (0.5 - u));
  const last = Math.max(...games.flatMap((g) => g.rows.map((r) => r.t))), table = {};
  for (const id of new Set(games.flatMap((g) => g.rows.flatMap((r) => Object.keys(r.gain))))) {
    const now = games.map((g) => new Map(g.rows.map((r) => [r.t, r.gain[id] ? chance(r.gain[id][0]) : -1])));
    const later = games.map(() => 0), wait = { [last + 1]: 0 };
    for (let t = last; t >= 6; t--) {
      const alive = now.flatMap((g, i) => (g.has(t) ? [i] : []));
      // poucas partidas vão longe: a média é puxada para a do turno seguinte, como se fossem 6 partidas a mais
      wait[t] = (alive.reduce((n, i) => n + later[i], 0) + wait[t + 1] * 6) / (alive.length + 6);
      for (const i of alive) { const g = now[i].get(t); if (g > 0 && g >= wait[t]) later[i] = g; }
    }
    // mesmos pontos de js/power-values.js: turnos 7, 12, 17, 25, 35 e 45 em diante
    table[id] = [[6, 9], [10, 14], [15, 19], [20, 29], [30, 39], [40, last]].map(([from, to]) => {
      const part = Object.keys(wait).filter((t) => t >= from && t <= to).map((t) => wait[t]);
      return part.length ? Math.round(toCp(part.reduce((a, b) => a + b, 0) / part.length)) : 0;
    });
  }
  return table;
};
lab.stop = () => { lab.crew?.forEach((w) => w.terminate()); lab.running = false; };
window.lab = lab;
