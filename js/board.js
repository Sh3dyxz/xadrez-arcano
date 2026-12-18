// Desenho do tabuleiro e interação (clique ou arrastar).
// Não conhece as regras: pergunta ao "controller" (main.js) o que é permitido.

const FILES = 'abcdefgh';
// Cores das marcações: botão direito = vermelho; com Shift = verde, Ctrl = azul, Alt = amarelo
const ARROW_COLORS = { red: '#e0453a', green: '#4aa044', blue: '#3c82e6', yellow: '#e8b830' };
const annotColor = (e) => (e.shiftKey ? 'green' : e.ctrlKey || e.metaKey ? 'blue' : e.altKey ? 'yellow' : 'red');
const toggle = (map, key, color) => {
  if (map.get(key) === color) map.delete(key); else map.set(key, color);
};

export const pieceUrl = (color, type) => `assets/pieces/${color}${type.toUpperCase()}.svg`;

// ---------- efeitos dos poderes no tabuleiro ----------
const FX_LABEL = { shield: 'Escudo', trench: 'Trincheira', frozen: 'Congelada', wall: 'Muralha' };
// left: quantos turnos ainda dura; yours: se esses turnos são seus ou do bot
const badge = ({ kind, left, yours }) => {
  const turns = left === 1 ? `1 turno ${yours ? 'seu' : 'do bot'}` : `${left} turnos ${yours ? 'seus' : 'do bot'}`;
  return `<b class="fx-badge fx-badge--${kind}" title="${FX_LABEL[kind]}: ${turns}">${left}</b>`;
};
const WALL_SVG = '<svg viewBox="0 0 40 40"><rect x="2" y="2" width="36" height="36" rx="3" fill="#4a4650"/>'
  + [[3, 3, 16], [21, 3, 16], [3, 12, 8], [13, 12, 14], [29, 12, 8], [3, 21, 16], [21, 21, 16], [3, 30, 8], [13, 30, 14], [29, 30, 8]]
    .map(([x, y, w], i) => `<rect x="${x}" y="${y}" width="${w}" height="7" rx="1" fill="${['#8d8794', '#7b7583', '#99939f'][i % 3]}"/>`).join('') + '</svg>';
const vanish = (el) => { el.classList.add('fading'); setTimeout(() => el.remove(), 220); };

export class Board {
  /**
   * @param {HTMLElement} el  elemento .board
   * @param {object} ctl
   *   ctl.canInteract(): boolean
   *   ctl.isOwnPiece(square): boolean
   *   ctl.targets(square): Array<{to, capture}>
   *   ctl.onMove(from, to): void
   *   ctl.onSelect(square): void   clicou numa peça sua
   *   ctl.onTarget(square): void   clique durante a escolha de alvo de um poder
   *   ctl.onBlocked(square): void  clique quando não é permitido jogar
   */
  constructor(el, ctl) {
    this.el = el;
    this.ctl = ctl;
    this.squaresEl = el.querySelector('#squares');
    this.piecesEl = el.querySelector('#pieces');
    this.orientation = 'w';
    this.showHints = true;
    this.pieceEls = new Map(); // square -> element
    this.wallEls = new Map();  // square -> element
    this.targeting = null;
    this.state = { position: [], lastMove: null, check: null };
    this.selected = null;
    this.targets = [];
    this.drag = null;
    this.arrowsEl = el.querySelector('#arrows');
    this.marks = new Map();   // casa -> cor
    this.arrows = new Map();  // "e2e4" -> cor
    this.annot = null;        // marcação sendo desenhada com o botão direito
    this.#buildSquares();
    this.#bindInput();
  }

  // ---------- coordenadas ----------
  #colRow(sq) {
    const f = FILES.indexOf(sq[0]), r = +sq[1];
    return this.orientation === 'w' ? [f, 8 - r] : [7 - f, r - 1];
  }
  #squareFromColRow(c, r) {
    if (c < 0 || c > 7 || r < 0 || r > 7) return null;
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
    for (const [sq, el] of [...this.pieceEls, ...this.wallEls]) {
      el.style.transition = 'none';
      this.#place(el, sq);
      el.offsetWidth; // força o reflow para não animar a virada
      el.style.transition = '';
    }
    this.#paintMarks();
    this.#drawArrows();
  }

  // ---------- peças ----------
  /**
   * position: [{ id, square, type, color, fx: [{ kind, left, yours }] }]
   * walls:    [{ square, left, yours }]
   * Cada peça tem um id fixo: o elemento dela desliza até a casa nova, peças que
   * sumiram somem com fade e peças novas aparecem.
   */
  setPosition(position, { lastMove = null, check = null, walls = [] } = {}) {
    this.state = { lastMove, check };
    const old = new Map([...this.pieceEls.values()].map((el) => [el.dataset.id, el]));
    const next = new Map();

    for (const p of position) {
      let el = old.get(String(p.id));
      old.delete(String(p.id));
      if (!el) {
        el = this.#spawn('piece', p.square);
        el.dataset.id = p.id;
      }
      const look = p.color + p.type;
      if (el.dataset.piece !== look) { // nova, ou mudou de tipo (promoção, metamorfose)
        el.dataset.piece = look;
        el.style.backgroundImage = `url(${pieceUrl(p.color, p.type)})`;
      }
      el.classList.remove('dragging');
      el.innerHTML = (p.fx ?? []).map((f) => `<span class="fx fx--${f.kind}"></span>${badge(f)}`).join('');
      this.#place(el, p.square);
      next.set(p.square, el);
    }
    for (const el of old.values()) vanish(el);
    this.pieceEls = next;

    const oldWalls = this.wallEls;
    this.wallEls = new Map();
    for (const w of walls) {
      const el = oldWalls.get(w.square) ?? this.#spawn('wall', w.square);
      oldWalls.delete(w.square);
      el.innerHTML = `${WALL_SVG}${badge({ kind: 'wall', ...w })}`;
      this.wallEls.set(w.square, el);
    }
    for (const el of oldWalls.values()) vanish(el);

    this.clearAnnotations();
    this.clearSelection();
  }

  /** Cria um elemento na casa e faz ele aparecer suavemente. */
  #spawn(cls, sq) {
    const el = document.createElement('div');
    el.className = cls + ' spawning';
    this.#place(el, sq);
    this.piecesEl.appendChild(el);
    setTimeout(() => el.classList.remove('spawning'), 260);
    return el;
  }

  /** Faz as casas piscarem, para você ver onde o bot usou o poder. */
  pulse(squares) {
    for (const sq of squares) {
      const el = document.createElement('div');
      el.className = 'pulse';
      this.#place(el, sq);
      this.piecesEl.appendChild(el);
      setTimeout(() => el.remove(), 1900);
    }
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
      d.classList.toggle('last', !!lastMove && (lastMove.from === sq || lastMove.to === sq));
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
    window.addEventListener('pointermove', (e) => this.#move(e));
    window.addEventListener('pointerup', (e) => this.#up(e));
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  #down(e) {
    const sq = this.squareAt(e.clientX, e.clientY);
    if (!sq) return;
    // botão direito: começa uma marcação (casa colorida ou seta)
    if (e.button === 2) {
      if (this.drag) return;
      this.annot = { from: sq, color: annotColor(e) };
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
      this.ctl.onSelect?.(sq);
      const el = this.pieceEls.get(sq);
      if (el) {
        this.drag = { from: sq, el, x0: e.clientX, y0: e.clientY, moving: false, wasSelected };
      }
      e.preventDefault();
    } else {
      this.clearSelection();
    }
  }

  #move(e) {
    if (this.annot) return; // a seta só aparece quando o botão direito é solto
    const d = this.drag;
    if (!d) return;
    if (!d.moving && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 4) return;
    d.moving = true;
    const b = this.el.getBoundingClientRect();
    const size = b.width / 8;
    d.el.classList.add('dragging');
    d.el.style.transform = `translate(${e.clientX - b.left - size / 2}px, ${e.clientY - b.top - size / 2}px) scale(1.08)`;
    const over = this.squareAt(e.clientX, e.clientY);
    for (const [sq, el] of this.sqEls) el.classList.toggle('drop-over', sq === over && this.targets.some((t) => t.to === sq));
  }

  #up(e) {
    if (this.annot && e.button === 2) {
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
    this.drag = null;
    if (!d.moving) {
      // clique simples: clicar de novo na mesma peça desmarca
      if (d.wasSelected) this.clearSelection();
      return;
    }
    const to = this.squareAt(e.clientX, e.clientY);
    d.el.classList.remove('dragging');
    if (to && to !== d.from && this.targets.some((t) => t.to === to)) {
      this.clearSelection();
      this.ctl.onMove(d.from, to);
    } else {
      this.#place(d.el, d.from); // volta para a casa
      this.#paintMarks();
    }
  }
}
