// Desenho do tabuleiro e interação (clique ou arrastar).
// Não conhece as regras: pergunta ao "controller" (main.js) o que é permitido.

import { getEffect } from './effects.js';

const FILES = 'abcdefgh';
// Cores das marcações: botão direito = vermelho; com Shift = verde, Ctrl = azul, Alt = amarelo
const ARROW_COLORS = { red: '#e0453a', green: '#4aa044', blue: '#3c82e6', yellow: '#e8b830' };
const annotColor = (e) => (e.shiftKey ? 'green' : e.ctrlKey || e.metaKey ? 'blue' : e.altKey ? 'yellow' : 'red');
const toggle = (map, key, color) => {
  if (map.get(key) === color) map.delete(key); else map.set(key, color);
};

export const pieceUrl = (color, type) => `assets/pieces/${color}${type.toUpperCase()}.svg`;

// ---------- efeitos dos poderes no tabuleiro ----------
/** Contadores no canto da casa. left: quantos turnos o efeito ainda dura; yours: se esses turnos são seus ou do adversário. */
const badges = (effects) => `<span class="fx-badges">${effects.filter((f) => f.left).map(({ kind, left, yours }) => {
  const turns = left === 1 ? `1 turno ${yours ? 'seu' : 'do adversário'}` : `${left} turnos ${yours ? 'seus' : 'do adversário'}`;
  return `<b class="fx-badge fx-badge--${kind}" title="${getEffect(kind).name}: ${turns}">${left}</b>`;
}).join('')}</span>`;
const art = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const FX_ART = {
  bomb: art('<circle cx="10" cy="14.5" r="7.4" fill="#29262f" stroke="#fff" stroke-width="1.4"/><path d="M15.4 9l2.2-2.2c.6-1.2 1.6-1.9 3-2" stroke="#29262f" stroke-width="2.4"/><path d="M6.6 13c.4-1.7 1.4-2.6 3-3" stroke="#fff" stroke-width="1.5" opacity=".75"/><circle cx="21" cy="4.5" r="2.4" fill="#ff8a3c"/>'),
  marked: art('<circle cx="12" cy="12" r="9.2" stroke="#d93a2f" stroke-width="1.2"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4" stroke="#d93a2f" stroke-width="1.8"/>'),
  veteran: art('<path d="M6 1.5h12l-3.5 8h-5z" fill="#b23a3a" stroke="#fff" stroke-width="1"/><circle cx="12" cy="15.5" r="7" fill="#e8b84a" stroke="#6b4a12" stroke-width="1.4"/><path d="M12 11l1.4 2.8 3.1.4-2.3 2.2.6 3-2.8-1.4-2.8 1.4.6-3-2.3-2.2 3.1-.4z" fill="#6b4a12"/>'),
  crown: art('<path d="M3.5 19L2 6.5 7.5 11 12 3l4.5 8L22 6.5 20.5 19z" fill="#f3c755" stroke="#6b4a12" stroke-width="1.5"/>'),
  guardian: art('<path d="M12 2l8 3v6.5c0 5.3-3.4 8.8-8 10.5-4.6-1.7-8-5.2-8-10.5V5z" fill="#3c9a63" stroke="#fff" stroke-width="1.5"/><path d="M8.5 12l2.5 2.5 4.5-5" stroke="#fff" stroke-width="2"/>'),
  vengeance: art('<path d="M12 1.5l3 5V14H9V6.5z" fill="#e9e4f5" stroke="#4b2160" stroke-width="1.5"/><path d="M5.5 14h13M12 14v6.5M9.5 21h5" stroke="#4b2160" stroke-width="3"/>'),
};
const WALL_SVG = '<svg viewBox="0 0 40 40"><rect x="2" y="2" width="36" height="36" rx="3" fill="#4a4650"/>'
  + [[3, 3, 16], [21, 3, 16], [3, 12, 8], [13, 12, 14], [29, 12, 8], [3, 21, 16], [21, 21, 16], [3, 30, 8], [13, 30, 14], [29, 30, 8]]
    .map(([x, y, w], i) => `<rect x="${x}" y="${y}" width="${w}" height="7" rx="1" fill="${['#8d8794', '#7b7583', '#99939f'][i % 3]}"/>`).join('') + '</svg>';
const vanish = (el) => { el.classList.add('fading'); setTimeout(() => el.remove(), 220); };
/** Quanto dura, em ms, a viagem de uma peça por um portal. */
const TRIP = 820;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Board {
  /**
   * @param {HTMLElement} el  elemento .board
   * @param {object} ctl
   *   ctl.canInteract(): boolean
   *   ctl.isOwnPiece(square): boolean
   *   ctl.targets(square): Array<{to, capture}>
   *   ctl.onMove(from, to): void
   *   ctl.onInspect(square): void  clicou numa peça sua ou quis ir a uma casa que não pode
   *   ctl.onTarget(square): void   clique durante a escolha de alvo de um poder
   *   ctl.onBlocked(square): void  clique quando não é permitido jogar
   *   ctl.onTrip(): void           uma peça começou a atravessar um portal
   */
  constructor(el, ctl) {
    this.el = el;
    this.ctl = ctl;
    this.squaresEl = el.querySelector('#squares');
    this.piecesEl = el.querySelector('#pieces');
    this.orientation = 'w';
    this.showHints = true;
    this.pieceEls = new Map(); // square -> element
    this.thingEls = new Map(); // muralhas e portais: "wall e4" -> element
    this.trips = new Map();    // peças atravessando um portal: element -> animação
    this.targeting = null;
    this.state = { lastMove: [], check: null };
    this.selected = null;
    this.targets = [];
    this.drag = null;
    this.arrowsEl = el.querySelector('#arrows');
    this.marks = new Map();   // casa -> cor
    this.arrows = new Map();  // "e2e4" -> cor
    this.annot = null;        // marcação sendo desenhada
    this.drawing = false;     // modo "marcar" ligado?
    this.cutAt = -Infinity;   // quando o celular tomou um arraste para si pela última vez
    this.fingerEl = document.createElement('div'); // círculo na casa embaixo do dedo
    this.fingerEl.className = 'finger';
    this.#buildSquares();
    this.#bindInput();
  }

  // ---------- coordenadas ----------
  #colRow(sq) {
    const f = FILES.indexOf(sq[0]), r = +sq[1];
    return this.orientation === 'w' ? [f, 8 - r] : [7 - f, r - 1];
  }
  #squareFromColRow(c, r) {
    if (!(c >= 0 && c <= 7 && r >= 0 && r <= 7)) return null; // fora, ou nem é número: de perfil, no meio da virada, ele tem altura zero
    return this.orientation === 'w' ? FILES[c] + (8 - r) : FILES[7 - c] + (r + 1);
  }
  squareAt(x, y) {
    const b = this.el.getBoundingClientRect();
    const c = Math.floor(((x - b.left) / b.width) * 8);
    const r = Math.floor(((y - b.top) / b.height) * 8);
    return this.#squareFromColRow(c, r);
  }
  #place(el, sq) {
    const [c, r] = this.#colRow(sq);
    el.style.transform = `translate(${c * 100}%, ${r * 100}%)`;
  }

  // ---------- casas ----------
  #buildSquares() {
    this.squaresEl.innerHTML = '';
    this.sqEls = new Map();
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const sq = this.#squareFromColRow(c, r);
        const d = document.createElement('div');
        const dark = (FILES.indexOf(sq[0]) + +sq[1]) % 2 === 0;
        d.className = 'sq ' + (dark ? 'dark' : 'light');
        d.dataset.sq = sq;
        if (c === 0) d.insertAdjacentHTML('beforeend', `<span class="coord coord--rank">${sq[1]}</span>`);
        if (r === 7) d.insertAdjacentHTML('beforeend', `<span class="coord coord--file">${sq[0]}</span>`);
        this.squaresEl.appendChild(d);
        this.sqEls.set(sq, d);
      }
    }
  }

  setOrientation(color) {
    this.orientation = color;
    this.#buildSquares();
    for (const [key, el] of [...this.pieceEls, ...this.thingEls]) {
      el.style.transition = 'none';
      this.#place(el, key.slice(-2));
      el.offsetWidth; // força o reflow para não animar a virada
      el.style.transition = '';
    }
    for (const trip of this.trips.values()) trip.cancel(); // as casas do caminho mudaram de lugar
    for (const el of this.piecesEl.querySelectorAll('[data-sq]')) this.#stick(el, el.dataset.sq);
    this.#paintMarks();
    this.#drawArrows();
  }

  /**
   * O tabuleiro gira como uma placa, na partida local. halfway: troca o lado (setOrientation) e o que mais mudar
   * enquanto ele está de perfil e ninguém vê.
   */
  async turn(halfway) {
    const spin = (from, to, easing) => calm() ? null : Promise.race([
      this.el.parentElement.animate([from, to].map((deg) => ({ transform: `perspective(1600px) rotateX(${deg}deg)` })), { duration: 190, easing }).finished.catch(() => {}),
      new Promise((r) => setTimeout(r, 260)), // com a página escondida a animação não anda
    ]);
    await spin(0, 90, 'ease-in');
    halfway();
    await spin(-90, 0, 'ease-out');
  }

  // ---------- peças ----------
  /**
   * position: [{ id, square, type, color, fx: [{ kind, left, yours }] }]
   * things:   [{ kind: 'wall' ou 'portal', square, left, yours, pair }]  pair: os dois portais do mesmo par têm a mesma cor
   * trips:    [{ id, from, to }]  peças que, para chegar a esta posição, entraram no portal de from e saíram no de to
   * lastMove: as casas do último lance
   * Cada peça tem um id fixo: o elemento dela desliza até a casa nova, peças que
   * sumiram somem com fade e peças novas aparecem.
   */
  setPosition(position, { lastMove = [], check = null, things = [], trips = [] } = {}) {
    this.state = { lastMove, check };
    this.#release(); // a posição mudou: o que estava na mão não vale mais
    const old = new Map([...this.pieceEls.values()].map((el) => [el.dataset.id, el]));
    const next = new Map();
    // só viaja quem ainda vê o portal aberto: redesenhar a mesma posição, ou voltar a ela, não repete a animação
    const going = calm() ? [] : trips.filter((t) => this.thingEls.has(`portal ${t.from}`) && position.some((p) => p.id === t.id && p.square === t.to));

    for (const p of position) {
      const trip = going.find((t) => t.id === p.id);
      let el = old.get(String(p.id));
      old.delete(String(p.id));
      if (!el) {
        el = this.#spawn('piece', trip?.from ?? p.square);
        el.dataset.id = p.id;
      }
      const look = p.color + p.type;
      if (el.dataset.piece !== look) { // nova, ou mudou de tipo (promoção, metamorfose)
        el.dataset.piece = look;
        el.style.backgroundImage = `url(${pieceUrl(p.color, p.type)})`;
      }
      const fx = p.fx ?? [];
      el.innerHTML = fx.length ? fx.map((f) => `<span class="fx fx--${f.kind}">${FX_ART[f.kind] ?? ''}</span>`).join('') + badges(fx) : '';
      const start = el.style.transform;
      this.#place(el, p.square);
      if (el.style.transform !== start) this.trips.get(el)?.cancel();
      if (trip) this.#travel(el, start, trip);
      next.set(p.square, el);
    }
    for (const el of old.values()) vanish(el);
    this.pieceEls = next;

    const oldThings = this.thingEls;
    this.thingEls = new Map();
    for (const thing of things) {
      const { kind, square } = thing, key = `${kind} ${square}`;
      const el = oldThings.get(key) ?? this.#spawn(kind, square);
      oldThings.delete(key);
      if (thing.pair) el.dataset.pair = thing.pair;
      el.innerHTML = (kind === 'wall' ? WALL_SVG : '<i></i>') + badges([thing]);
      this.thingEls.set(key, el);
    }
    for (const [key, el] of oldThings) {
      const square = key.slice(-2), trip = key.startsWith('portal') && going.find((t) => t.from === square || t.to === square);
      if (!trip) { vanish(el); continue; }
      el.dataset.sq = square;
      setTimeout(() => vanish(el), TRIP * (trip.from === square ? 0.45 : 0.85)); // cada ponta se fecha depois que a peça passa
    }

    this.clearAnnotations();
    this.clearSelection();
  }

  /** Cria um elemento na casa e faz ele aparecer suavemente. */
  #spawn(cls, sq) {
    const el = document.createElement('div');
    el.className = cls + ' spawning';
    this.#place(el, sq);
    if (cls === 'portal') this.piecesEl.prepend(el); else this.piecesEl.append(el); // as peças passam por cima do portal
    setTimeout(() => el.classList.remove('spawning'), 260);
    return el;
  }

  /** A peça desliza até o portal, some girando dentro dele e sai pelo outro. start: onde ela estava (ou a mão que a soltou). */
  #travel(el, start, { from, to }) {
    const at = (sq, turn = 0, size = 1) => {
      const [c, r] = this.#colRow(sq);
      return { transform: `translate(${c * 100}%, ${r * 100}%) rotate(${turn}deg) scale(${size})` };
    };
    const trip = el.animate([
      { transform: start, easing: 'ease-in-out' },
      { ...at(from), offset: 0.26, easing: 'ease-in' },
      { ...at(from, 220, 0), offset: 0.56, easing: 'step-end' },
      { ...at(to, -220, 0), offset: 0.57, easing: 'cubic-bezier(.2, .9, .3, 1.25)' },
      at(to),
    ], TRIP);
    this.trips.set(el, trip);
    trip.onfinish = trip.oncancel = () => { if (this.trips.get(el) === trip) this.trips.delete(el); };
    this.ctl.onTrip?.();
  }

  /** Faz as casas piscarem, para você ver onde algo aconteceu. look: 'boom' (explosão), 'good' (verde) ou 'bad' (vermelho). */
  pulse(squares, look = '') {
    for (const sq of squares) {
      const el = document.createElement('div');
      el.className = `pulse ${look && `pulse--${look}`}`;
      this.#stick(el, sq);
      this.piecesEl.appendChild(el);
      setTimeout(() => el.remove(), 1900);
    }
  }

  /** O rei desta casa tomba: a partida acabou para ele. Fica caído até o tabuleiro ser desenhado de novo. */
  topple(sq) {
    const el = this.pieceEls.get(sq);
    if (!el || el.style.transform.includes('rotate')) return;
    el.style.transition = 'transform .5s cubic-bezier(.6, 0, .9, .6)';
    el.style.transform += ' translate(6%, 14%) rotate(82deg)';
    setTimeout(() => { el.style.transition = ''; }, 520);
  }

  /** As peças caem nas casas delas, no começo da partida. */
  enter() {
    this.el.classList.add('is-entering');
    setTimeout(() => this.el.classList.remove('is-entering'), 700);
  }

  /** Um nome que sobe da casa e some, para você ver o que a peça recebeu. look: 'good' ou 'bad'. */
  float(sq, text, look) {
    const el = document.createElement('div');
    el.className = `float float--${look}`;
    el.innerHTML = `<b>${text}</b>`;
    this.#stick(el, sq);
    this.piecesEl.appendChild(el);
    setTimeout(() => el.remove(), 2400);
  }

  /** Prende à casa um aviso passageiro, para ele ir junto se o tabuleiro virar. Nas pontas, o nome não sai do tabuleiro. */
  #stick(el, sq) {
    const [c] = this.#colRow(sq), named = el.matches('.float');
    el.dataset.sq = sq;
    el.classList.toggle('float--left', named && c < 2);
    el.classList.toggle('float--right', named && c > 5);
    this.#place(el, sq);
  }

  /** Modo "escolher alvo de um poder". valid/chosen: Sets de casas; null sai do modo. */
  setTargeting(t) {
    this.targeting = t;
    this.el.classList.toggle('targeting', !!t);
    this.clearSelection();
  }

  // ---------- seleção e marcas ----------
  select(sq) {
    this.selected = sq;
    this.targets = this.ctl.targets(sq);
    this.#paintMarks();
  }
  clearSelection() {
    this.selected = null;
    this.targets = [];
    this.#paintMarks();
  }
  #paintMarks() {
    const { lastMove, check } = this.state;
    for (const [sq, d] of this.sqEls) {
      d.classList.toggle('last', lastMove.includes(sq));
      d.classList.toggle('selected', this.selected === sq);
      d.classList.toggle('check', check === sq);
      const t = this.showHints && this.targets.find((x) => x.to === sq);
      d.classList.toggle('hint', !!t);
      d.classList.toggle('capture', !!t && t.capture);
      d.classList.remove('drop-over');
      d.classList.toggle('pw-valid', !!this.targeting?.valid.has(sq));
      d.classList.toggle('pw-chosen', !!this.targeting?.chosen.has(sq));
      const mark = this.marks.get(sq);
      if (mark) d.dataset.mark = mark; else delete d.dataset.mark;
    }
  }

  // ---------- marcações ----------
  /** Modo "marcar", para quem não tem botão direito: o dedo desenha em vez de mover peças. */
  setDrawing(on) {
    this.drawing = on;
    this.el.classList.toggle('drawing', on);
    this.clearSelection();
  }

  clearAnnotations() {
    this.marks.clear();
    this.arrows.clear();
    this.annot = null;
    this.#paintMarks();
    this.#drawArrows();
  }

  #drawArrows() {
    if (!this.arrowsEl) return;
    let html = '';
    for (const [key, color] of this.arrows) html += this.#arrowSvg(key.slice(0, 2), key.slice(2, 4), color);
    this.arrowsEl.innerHTML = html;
  }

  #arrowSvg(from, to, color) {
    const [c1, r1] = this.#colRow(from), [c2, r2] = this.#colRow(to);
    const x1 = c1 + 0.5, y1 = r1 + 0.5, x2 = c2 + 0.5, y2 = r2 + 0.5;
    const dx = Math.abs(c2 - c1), dy = Math.abs(r2 - r1);
    const pts = [[x1, y1]];
    // lance de cavalo: seta em "L" (anda primeiro no eixo mais longo)
    if ((dx === 1 && dy === 2) || (dx === 2 && dy === 1)) pts.push(dx > dy ? [x2, y1] : [x1, y2]);
    const [px, py] = pts[pts.length - 1];
    const len = Math.hypot(x2 - px, y2 - py);
    const ux = (x2 - px) / len, uy = (y2 - py) / len;
    const head = 0.42, half = 0.21;
    const tipX = x2 - ux * 0.08, tipY = y2 - uy * 0.08;
    const bx = tipX - ux * head, by = tipY - uy * head;
    pts.push([bx, by]);
    const nx = -uy, ny = ux;
    const fill = ARROW_COLORS[color];
    return `<g>
      <polyline points="${pts.map((p) => p.join(',')).join(' ')}" fill="none" stroke="${fill}" stroke-width="0.17" stroke-linejoin="round"/>
      <polygon points="${tipX},${tipY} ${bx + nx * half},${by + ny * half} ${bx - nx * half},${by - ny * half}" fill="${fill}"/>
    </g>`;
  }
  setHints(v) { this.showHints = v; this.#paintMarks(); }
  setCoords(v) { this.el.classList.toggle('no-coords', !v); }

  // ---------- entrada (mouse / toque) ----------
  #bindInput() {
    this.el.addEventListener('pointerdown', (e) => this.#down(e));
    // no iPhone, impede que arrastar uma peça da ponta do tabuleiro vire o gesto de "voltar"
    this.el.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    window.addEventListener('pointermove', (e) => this.#move(e));
    window.addEventListener('pointerup', (e) => this.#up(e));
    window.addEventListener('pointercancel', (e) => { // o celular tomou o toque para si
      if (this.drag || this.annot) this.cutAt = performance.now();
      this.#cancel(e);
    });
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Um arraste acabou de ser cortado? Então o "voltar" que chega logo depois foi sem querer. */
  get interrupted() { return performance.now() - this.cutAt < 2500; }

  #down(e) {
    if (!e.isPrimary) return; // segundo dedo na tela
    this.#cancel(e);          // sobra de um toque que não terminou direito
    const sq = this.squareAt(e.clientX, e.clientY);
    if (!sq) return;
    // botão direito, ou qualquer toque no modo "marcar": começa uma marcação (casa colorida ou seta)
    if (e.button === 2 || (this.drawing && e.button === 0)) {
      this.annot = { from: sq, color: annotColor(e), button: e.button };
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;
    // clique normal apaga as marcações, como no Lichess
    if (this.marks.size || this.arrows.size) this.clearAnnotations();
    if (!this.ctl.canInteract()) { this.ctl.onBlocked?.(sq); return; }
    if (this.targeting) { this.ctl.onTarget(sq); return; }

    // clique numa casa de destino com peça já selecionada
    if (this.selected && this.targets.some((t) => t.to === sq)) {
      const from = this.selected;
      this.clearSelection();
      this.ctl.onMove(from, sq);
      return;
    }
    if (this.ctl.isOwnPiece(sq)) {
      const wasSelected = this.selected === sq;
      this.select(sq);
      this.ctl.onInspect?.(sq);
      const el = this.pieceEls.get(sq);
      if (el) {
        this.drag = { from: sq, el, x0: e.clientX, y0: e.clientY, moving: false, wasSelected, touch: e.pointerType === 'touch' };
      }
      e.preventDefault();
    } else {
      this.clearSelection();
      this.ctl.onInspect?.(sq);
    }
  }

  #move(e) {
    const d = this.drag; // marcando, não há peça na mão: a seta só aparece ao soltar
    if (!d || !e.isPrimary) return;
    // o dedo treme mais do que o mouse: exige um pouco mais de movimento para virar arraste
    if (!d.moving && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < (d.touch ? 8 : 4)) return;
    d.moving = true;
    const b = this.el.getBoundingClientRect();
    const size = b.width / 8;
    const over = this.squareAt(e.clientX, e.clientY), ok = this.targets.some((t) => t.to === over);
    // no toque a peça fica maior e acima do dedo, que senão a esconderia
    const lift = d.touch ? size * 0.9 : 0;
    d.el.classList.add('dragging');
    d.el.style.transform = `translate(${e.clientX - b.left - size / 2}px, ${e.clientY - b.top - size / 2 - lift}px) scale(${d.touch ? 1.6 : 1.08})`;
    for (const [sq, el] of this.sqEls) el.classList.toggle('drop-over', ok && sq === over);
    if (!d.touch) return;
    if (!over) { this.fingerEl.remove(); return; }
    this.#place(this.fingerEl, over);
    this.fingerEl.classList.toggle('is-ok', ok);
    if (!this.fingerEl.isConnected) this.piecesEl.prepend(this.fingerEl);
  }

  #up(e) {
    if (!e.isPrimary) return;
    if (this.annot?.button === e.button) {
      const a = this.annot;
      this.annot = null;
      const to = this.squareAt(e.clientX, e.clientY);
      if (!to) return; // soltou fora do tabuleiro: cancela
      if (to === a.from) toggle(this.marks, a.from, a.color);
      else toggle(this.arrows, a.from + to, a.color);
      this.#paintMarks();
      this.#drawArrows();
      return;
    }
    const d = this.drag;
    if (!d) return;
    if (!d.moving) {
      // clique simples: clicar de novo na mesma peça desmarca
      this.drag = null;
      if (d.wasSelected) this.clearSelection();
      return;
    }
    const to = this.squareAt(e.clientX, e.clientY);
    if (!to || to === d.from || !this.targets.some((t) => t.to === to)) {
      this.#cancel(e);
      if (to && to !== d.from) this.ctl.onInspect?.(to);
      return;
    }
    this.#release();
    this.clearSelection();
    this.ctl.onMove(d.from, to);
  }

  /** Larga a peça que está na mão. */
  #release() {
    this.drag?.el.classList.remove('dragging');
    this.drag = null;
    this.fingerEl.remove();
  }

  /** Desiste do gesto: a peça volta para a casa dela e a marcação não sai. */
  #cancel(e) {
    if (!e.isPrimary) return;
    this.annot = null;
    const d = this.drag;
    if (!d) return;
    this.#release();
    this.#place(d.el, d.from);
    this.#paintMarks();
  }
}
