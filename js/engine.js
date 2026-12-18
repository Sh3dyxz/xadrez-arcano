// Ponte entre o jogo e o Stockfish.
// O Stockfish roda num Web Worker (um "processo à parte" do navegador),
// então o tabuleiro continua fluido enquanto o bot pensa.
// A conversa é feita pelo protocolo UCI: mandamos textos como
// "position fen ..." e "go movetime 1000", e ele responde "bestmove e2e4".

const ENGINE_URL = 'engine/stockfish-19-lite-single.js';

export class Engine {
  constructor() {
    this.listeners = new Set();
    this.failed = false;
    try {
      this.worker = new Worker(ENGINE_URL);
      this.worker.onmessage = (e) => {
        const line = typeof e.data === 'string' ? e.data : '';
        for (const fn of [...this.listeners]) fn(line);
      };
      this.worker.onerror = () => { this.failed = true; };
    } catch {
      this.failed = true;
    }
    this.ready = this.failed ? Promise.reject(new Error('worker')) : this.#init();
    this.ready.catch(() => { this.failed = true; });
  }

  send(cmd) { this.worker?.postMessage(cmd); }

  waitFor(test, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.listeners.delete(fn); reject(new Error('timeout')); }, timeoutMs);
      const fn = (line) => {
        if (test(line)) { clearTimeout(timer); this.listeners.delete(fn); resolve(line); }
      };
      this.listeners.add(fn);
    });
  }

  async #init() {
    const ok = this.waitFor((l) => l === 'uciok', 20000);
    this.send('uci');
    await ok;
    this.send('setoption name Threads value 1');
    this.send('setoption name Hash value 32');
    await this.isReady();
  }

  async isReady() {
    const ok = this.waitFor((l) => l === 'readyok');
    this.send('isready');
    await ok;
  }

  /** Ajusta a força do motor para um nível (ver levels.js). */
  async configure(level) {
    await this.ready;
    const o = level.engine;
    this.send(`setoption name Skill Level value ${o.skill ?? 20}`);
    if (o.elo) {
      this.send('setoption name UCI_LimitStrength value true');
      this.send(`setoption name UCI_Elo value ${o.elo}`);
    } else {
      this.send('setoption name UCI_LimitStrength value false');
    }
    this.send('ucinewgame');
    await this.isReady();
  }

  /** Pede o melhor lance para a posição. Retorna algo como "e7e8q". */
  async bestMove(fen, go) {
    await this.ready;
    const done = this.waitFor((l) => l.startsWith('bestmove'), 60000);
    this.send(`position fen ${fen}`);
    this.send(`go ${go}`);
    const line = await done;
    const mv = line.split(/\s+/)[1];
    return mv && mv !== '(none)' ? mv : null;
  }

  stop() { this.send('stop'); }
}
