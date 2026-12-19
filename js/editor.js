// Posições personalizadas (Treino com bot): montar o tabuleiro peça por peça e jogar a partir dele.
//
// A posição montada fica guardada como { rows, turn, color, kits: { you, bot } }:
//   rows:  as peças, na notação FEN (só a primeira parte)
//   turn:  quem faz o primeiro lance
//   color: a cor de quem joga contra o bot
//   kits:  os poderes de cada lado, sem limite de pontos

import { fromFen, toFen, inCheck, gameResult, unarmed, armyExcess, onEdge, other, sqName, START_FEN } from './rules.js';
import { LOCKED_TURNS } from './power-rules.js';
import { pieceUrl } from './board.js';

export const START_ROWS = START_FEN.split(' ')[0];
export const EMPTY_ROWS = '8/8/8/8/8/8/8/8';
const PIECE_NAME = { k: 'rei', q: 'dama', r: 'torre', b: 'bispo', n: 'cavalo', p: 'peão' };
const COLOR_NAME = { w: 'brancas', b: 'pretas' };
const FULL_ARMY = { p: 8, n: 2, b: 2, r: 2, q: 1 };

const boardOf = (rows) => fromFen(`${rows} w - - 0 1`).board;
const rowsOf = (board) => toFen({ ...fromFen(`${EMPTY_ROWS} w - - 0 1`), board }).split(' ')[0];

/** A posição montada, pronta para jogar. Os poderes já começam liberados. */
export function labState({ rows, turn, color, kits }) {
  const board = boardOf(rows), is = (i, c, type) => board[i]?.color === c && board[i].type === type;
  let castling = ''; // rei e torre em casa podem rocar
  for (const [c, base] of [['w', 0], ['b', 56]]) {
    if (!is(base + 4, c, 'k')) continue;
    for (const [side, file] of [['k', 7], ['q', 0]]) if (is(base + file, c, 'r')) castling += c === 'w' ? side.toUpperCase() : side;
  }
  const st = fromFen(`${rows} ${turn} ${castling || '-'} - 0 1`, { [color]: kits.you, [other(color)]: kits.bot });
  // o que falta no tabuleiro conta como perdido: é o que o Renascimento traz de volta
  const missing = (c) => Object.entries(FULL_ARMY).flatMap(([type, n]) => Array(Math.max(0, n - board.filter((p) => p?.color === c && p.type === type).length)).fill(type));
  return { ...st, turnsDone: { w: LOCKED_TURNS, b: LOCKED_TURNS }, captured: { w: missing('w'), b: missing('b') } };
}

const ENDED = { checkmate: 'já é xeque-mate', stalemate: 'quem começa não tem nenhum lance', material: 'não há peças suficientes para dar xeque-mate' };
/** O que impede de jogar esta posição; null se ela vale. */
export function labProblem(st) {
  const count = (c) => st.board.filter((p) => p?.type === 'k' && p.color === c).length;
  if (count('w') !== 1 || count('b') !== 1) return 'Coloque um rei branco e um rei preto.';
  if (st.board.some((p, i) => p?.type === 'p' && onEdge(i))) return 'Um peão não pode ficar na primeira nem na última fileira.';
  const crowd = ['w', 'b'].find((c) => armyExcess(st.board, c) > 0);
  if (crowd) return `Há peças ${COLOR_NAME[crowd]} demais. O limite é o de uma partida real: cada peça além das iniciais ocupa a vaga de um peão.`;
  const bare = unarmed(st), idle = other(st.turn);
  if (inCheck(bare, idle)) {
    return inCheck(bare, st.turn) ? 'Os dois reis não podem estar em xeque ao mesmo tempo.' : `As ${COLOR_NAME[idle]} estão em xeque, então são elas que precisam começar.`;
  }
  const end = gameResult(st);
  return end && `Esta posição já começa encerrada: ${ENDED[end]}.`;
}

/**
 * O tabuleiro de montar.
 *   box: onde ele é desenhado; tray: a caixa com os botões [data-tool] ('move', 'erase' ou uma peça, como 'wq')
 *   read(): as peças atuais (rows); write(rows): guarda as novas
 */
export class Editor {
  constructor({ box, tray, read, write }) {
    Object.assign(this, { box, tray, read, write, tool: 'move', orientation: 'w' });
    box.innerHTML = Array.from({ length: 64 }, () => '<button type="button" class="sq"></button>').join('');
    box.addEventListener('contextmenu', (e) => e.preventDefault());
    box.addEventListener('pointerdown', (e) => this.#press(e));
    box.addEventListener('click', (e) => { if (e.detail === 0) this.#paint(+e.target.closest('.sq')?.dataset.i, this.tool); }); // pelo teclado
    tray.addEventListener('pointerdown', (e) => {
      const b = e.target.closest('[data-tool]');
      if (!b || e.button || b.dataset.tool.length !== 2) return;
      e.preventDefault();
      this.#drag(e, b.dataset.tool, null);
    });
    tray.addEventListener('click', (e) => { // escolher a peça e depois tocar nas casas; de novo, solta
      const b = e.target.closest('[data-tool]');
      if (b) this.use(this.tool === b.dataset.tool ? 'move' : b.dataset.tool);
    });
  }

  use(tool) {
    this.tool = tool;
    for (const b of this.tray.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', b.dataset.tool === tool);
    this.box.dataset.tool = tool.length === 2 ? 'place' : tool;
  }
  flip() { this.orientation = other(this.orientation); this.draw(); }

  draw() {
    const board = boardOf(this.read());
    [...this.box.children].forEach((el, k) => {
      const i = this.#index(k & 7, k >> 3), p = board[i];
      el.className = `sq ${((i & 7) + (i >> 3)) % 2 ? 'light' : 'dark'}`;
      el.dataset.i = i;
      el.setAttribute('aria-label', `${sqName(i)}, ${p ? `${PIECE_NAME[p.type]}, ${COLOR_NAME[p.color]}` : 'vazia'}`);
      el.innerHTML = p ? `<img src="${pieceUrl(p.color, p.type)}" alt="" draggable="false">` : '';
    });
  }

  #index(col, row) { return this.orientation === 'w' ? (7 - row) * 8 + col : row * 8 + (7 - col); }
  /** A casa embaixo do dedo ou do mouse; -1 fora do tabuleiro. */
  #at({ clientX, clientY }) {
    const b = this.box.getBoundingClientRect(), col = Math.floor((clientX - b.left) / b.width * 8), row = Math.floor((clientY - b.top) / b.height * 8);
    return col < 0 || col > 7 || row < 0 || row > 7 ? -1 : this.#index(col, row);
  }
  /** Muda uma casa. what: uma peça, ou 'erase'. Cada lado só tem um rei: o novo tira o antigo. */
  #paint(i, what, from = null) {
    if (!(i >= 0) || what === 'move') return;
    const board = boardOf(this.read()), [color, type] = what;
    if (from !== null) board[from] = null;
    if (type === 'k' && what !== 'erase') board.forEach((p, k) => { if (p?.type === 'k' && p.color === color) board[k] = null; });
    board[i] = what === 'erase' ? null : { color, type };
    this.write(rowsOf(board));
    this.draw();
  }

  /** Segue o dedo até ele sair da tela. */
  #follow(move, drop) {
    const stop = new AbortController(), on = (type, fn) => addEventListener(type, fn, { signal: stop.signal });
    on('pointermove', move);
    on('pointerup', (e) => { stop.abort(); drop(e); });
    on('pointercancel', () => { stop.abort(); drop(null); });
  }
  #press(e) {
    const i = this.#at(e), p = boardOf(this.read())[i], code = p && p.color + p.type;
    if (i < 0) return;
    e.preventDefault();
    let tool = e.button === 2 ? 'erase' : this.tool; // o botão direito sempre apaga
    if (tool === 'move') { if (p) this.#drag(e, code, i); return; }
    if (tool === code) tool = 'erase'; // a mesma peça de novo: tira
    let last = i;
    this.#paint(i, tool);
    if (tool[1] === 'k') return;
    this.#follow((m) => { const t = this.#at(m); if (t >= 0 && t !== last) this.#paint(last = t, tool); }, () => {}); // arrastar pinta várias casas
  }
  /** Leva uma peça da caixa, ou de outra casa (from). Soltar fora do tabuleiro tira a peça dele. */
  #drag(e, code, from) {
    const ghost = document.createElement('img'), size = this.box.clientWidth / 8, start = [e.clientX, e.clientY];
    const origin = from === null ? null : [...this.box.children].find((el) => +el.dataset.i === from);
    let moved = false;
    ghost.className = 'lab-ghost';
    ghost.src = pieceUrl(...code);
    ghost.style.width = `${size}px`;
    const place = ({ clientX, clientY }) => { ghost.style.transform = `translate(${clientX - size / 2}px, ${clientY - size / 2}px)`; };
    this.#follow((m) => {
      if (!moved && Math.hypot(m.clientX - start[0], m.clientY - start[1]) < 6) return;
      if (!moved) { moved = true; document.body.append(ghost); origin?.classList.add('is-lifted'); }
      place(m);
    }, (end) => {
      ghost.remove();
      origin?.classList.remove('is-lifted');
      if (!moved || !end) return;
      const to = this.#at(end);
      if (to >= 0) { if (to !== from) this.#paint(to, code, from); } else if (from !== null) this.#paint(from, 'erase');
    });
  }
}
