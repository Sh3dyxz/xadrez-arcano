// Ponte entre o jogo e o Stockfish.
// O Stockfish roda num Web Worker (um "processo à parte" do navegador),
// então o tabuleiro continua fluido enquanto o bot pensa.
// A conversa é feita pelo protocolo UCI: mandamos textos como
// "position fen ..." e "go movetime 1000", e ele responde "bestmove e2e4".

const ENGINE_URL = new URL('../engine/stockfish-19-lite-single.js', import.meta.url);

/** Nota de um xeque-mate, em centésimos de peão (mate em 3 lances = MATE - 3). */
export const MATE = 10000;

export class Engine {
  constructor({ hash = 32 } = {}) {
    this.listeners = new Set();
    this.failed = false;
    try {
      this.worker = new Worker(ENGINE_URL);
      this.worker.onmessage = (e) => {
        const line = typeof e.data === 'string' ? e.data : '';
        for (const fn of [...this.listeners]) fn(line);
      };
      this.worker.onerror = () => { this.failed = true; this.onFail?.(new Error('worker')); };
    } catch {
      this.failed = true;
    }
    this.ready = this.failed ? Promise.reject(new Error('worker')) : this.#init(hash);
    this.ready.catch(() => { this.failed = true; });
  }

  send(cmd) { this.worker?.postMessage(cmd); }

  waitFor(test, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      const fail = (err) => { clearTimeout(timer); this.listeners.delete(fn); reject(err); };
      const timer = setTimeout(() => fail(new Error('timeout')), timeoutMs);
      this.onFail = fail;
      const fn = (line) => {
        if (test(line)) { clearTimeout(timer); this.listeners.delete(fn); resolve(line); }
      };
      this.listeners.add(fn);
    });
  }

  async #init(hash) {
    const ok = this.waitFor((l) => l === 'uciok', 20000);
    this.send('uci');
    await ok;
    this.send('setoption name Threads value 1');
    this.send(`setoption name Hash value ${hash}`);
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

  /**
   * Analisa a posição. Retorna { move, cp, pv }:
   *   move: melhor lance, como "e7e8q" (null se não houver nenhum)
   *   cp:   vantagem de quem está na vez, em centésimos de peão
   *   pv:   a sequência de lances que ele imagina
   * only: se não for vazia, só esses lances podem ser jogados agora (regras dos poderes).
   */
  async analyse(fen, go, only = []) {
    await this.ready;
    if (this.failed) throw new Error('worker');
    let cp = 0, pv = [];
    const done = this.waitFor((line) => {
      if (line.startsWith('bestmove')) return true;
      const m = !line.includes('bound') && / score (cp|mate) (-?\d+)(?:.* pv (.+))?/.exec(line);
      if (m) {
        const n = +m[2];
        cp = m[1] === 'cp' ? n : n > 0 ? MATE - n : -MATE - n;
        pv = m[3]?.trim().split(' ') ?? [];
      }
      return false;
    }, 60000);
    this.send(`position fen ${fen}`);
    this.send(`go ${go}${only.length ? ` searchmoves ${only.join(' ')}` : ''}`);
    const move = (await done).split(/\s+/)[1];
    return { move: move && move !== '(none)' ? move : null, cp, pv };
  }

  /** Só o melhor lance. */
  async bestMove(fen, go, only) { return (await this.analyse(fen, go, only)).move; }

  stop() { this.send('stop'); }
  close() { this.worker?.terminate(); }
}

/**
 * Vários Stockfish ao mesmo tempo: cada um pega a próxima posição da fila e devolve a nota.
 * É o que permite ao bot comparar centenas de usos de poderes em um turno.
 */
export class EnginePool {
  constructor(size) {
    this.idle = Array.from({ length: size }, () => ({ engine: new Engine({ hash: 8 }), epoch: 0 }));
    this.all = [...this.idle];
    this.queue = [];
    this.epoch = 0;
  }
  get size() { return this.all.length; }

  /** Como Engine.analyse, mas devolve null se o prazo acabar antes ou se o motor cair. */
  analyse(fen, go, only, deadline = Infinity) {
    return new Promise((resolve) => {
      this.queue.push({ fen, go, only, deadline, resolve });
      this.#dispatch();
    });
  }

  /** Esquece o que foi calculado até aqui (evita misturar posições com regras diferentes). */
  forget() { this.epoch++; }

  /** Desiste do que ainda está na fila (as respostas chegam como null). */
  drop() { for (const job of this.queue.splice(0)) job.resolve(null); }

  close() { this.drop(); for (const s of this.all) s.engine.close(); this.idle = []; }

  #dispatch() {
    while (this.idle.length && this.queue.length) {
      const job = this.queue.shift();
      if (performance.now() >= job.deadline) job.resolve(null); // já venceu. São resolvidas aqui, uma a uma: podem ser milhares
      else this.#work(this.idle.pop(), job);
    }
  }

  async #work(slot, job) {
    let result = null;
    try {
      if (slot.epoch !== this.epoch) { slot.engine.send('setoption name Clear Hash'); slot.epoch = this.epoch; }
      result = await slot.engine.analyse(job.fen, job.go, job.only);
    } catch {
      slot.engine.close(); // caiu: troca por um novo
      slot.engine = new Engine({ hash: 8 });
    }
    this.idle.push(slot);
    job.resolve(result);
    this.#dispatch();
  }
}
