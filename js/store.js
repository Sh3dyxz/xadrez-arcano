// Guarda dados no navegador (localStorage). Se o navegador não deixar (aba anônima,
// espaço cheio), o jogo continua funcionando e os dados valem só até a página fechar.
const memory = new Map();

/** O que foi guardado com essa chave, ou null. */
export function load(key) {
  try { return JSON.parse(localStorage.getItem(key)) ?? memory.get(key) ?? null; } catch { return memory.get(key) ?? null; }
}

/** Guarda um valor; null apaga. */
export function store(key, value) {
  if (value === null) memory.delete(key); else memory.set(key, value);
  try {
    localStorage.removeItem(key); // se o novo não couber, o antigo não pode sobrar
    if (value !== null) localStorage.setItem(key, JSON.stringify(value));
  } catch { /* fica só na memória */ }
}
