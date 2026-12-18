import { Chess } from '../lib/chess.js';
import { Engine } from './engine.js';
import { Board, pieceUrl } from './board.js';
import { LEVELS, getLevel } from './levels.js';
import { POWERS, MAX_SLOTS, RARITY_LABEL, getPower } from './powers.js';
import { sfx, setSound } from './sound.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

// ======================================================
// Dados salvos no navegador (localStorage)
// ======================================================
const SAVE_KEY = 'xadrez-arcano:v1';
const defaults = {
  level: 'clube',
  color: 'w',
  loadout: [null, null, null],
  sound: true,
  hints: true,
  coords: true,
  theme: 'marfim',
};
const save = Object.assign({}, defaults, JSON.parse(localStorage.getItem(SAVE_KEY) || '{}'));
save.loadout = Array.from({ length: MAX_SLOTS }, (_, i) => (getPower(save.loadout?.[i]) ? save.loadout[i] : null));
const persist = () => localStorage.setItem(SAVE_KEY, JSON.stringify(save));

// ======================================================
// Navegação entre telas
// ======================================================
function show(name) {
  $$('.screen').forEach((s) => s.classList.toggle('is-active', s.dataset.screen === name));
  document.body.classList.toggle('in-game', name === 'game');
  if (name === 'menu') renderMenuLoadout();
  if (name === 'setup') renderSetup();
  if (name === 'inventory') renderInventory();
}
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-goto]');
  if (!btn) return;
  sfx.click();
  show(btn.dataset.goto);
});

// ======================================================
// Partículas douradas do fundo
// ======================================================
(function motes() {
  const cv = $('#motes'), cx = cv.getContext('2d');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let w, h, dots;
  const resize = () => {
    w = cv.width = innerWidth * devicePixelRatio;
    h = cv.height = innerHeight * devicePixelRatio;
    dots = Array.from({ length: 46 }, () => ({
      x: Math.random() * w, y: Math.random() * h,
      r: (Math.random() * 1.6 + 0.4) * devicePixelRatio,
      vy: -(Math.random() * 0.25 + 0.05) * devicePixelRatio,
      vx: (Math.random() - 0.5) * 0.1 * devicePixelRatio,
      a: Math.random() * Math.PI * 2,
    }));
  };
  resize();
  addEventListener('resize', resize);
  (function frame() {
    cx.clearRect(0, 0, w, h);
    for (const d of dots) {
      d.y += d.vy; d.x += d.vx; d.a += 0.01;
      if (d.y < -10) { d.y = h + 10; d.x = Math.random() * w; }
      const alpha = 0.25 + Math.sin(d.a) * 0.2;
      cx.beginPath();
      cx.fillStyle = `rgba(240, 213, 156, ${alpha})`;
      cx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      cx.fill();
    }
    requestAnimationFrame(frame);
  })();
})();

// ======================================================
// Ícones de poderes reutilizáveis
// ======================================================
function powerIcon(p, extra = '') {
  if (!p) return `<div class="p-icon p-icon--empty ${extra}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 8v8M8 12h8"/></svg></div>`;
  return `<div class="p-icon rarity-${p.rarity} ${extra}">${p.icon}</div>`;
}
const equippedPowers = () => save.loadout.map(getPower);

// ---------------- Menu ----------------
function renderMenuLoadout() {
  const eq = equippedPowers();
  $('#menu-loadout').innerHTML = eq.map((p) => powerIcon(p)).join('');
  const n = eq.filter(Boolean).length;
  $('#menu-loadout-hint').textContent = n ? `${n}/${MAX_SLOTS} poderes equipados` : 'Equipe seus poderes';
}

// ---------------- Escolha de partida ----------------
function renderSetup() {
  $('#levels').innerHTML = LEVELS.map((l) => `
    <button class="level ${l.max ? 'level--max' : ''} ${save.level === l.id ? 'is-selected' : ''}" data-level="${l.id}" role="radio" aria-checked="${save.level === l.id}">
      <div class="level__top">
        <img class="level__piece" src="${pieceUrl(l.max ? 'b' : 'w', l.piece)}" alt="">
        <span class="level__elo">${l.elo}</span>
      </div>
      <div class="level__name">${l.name}</div>
      <p class="level__desc">${l.desc}</p>
      <div class="level__pips">${Array.from({ length: 6 }, (_, i) => `<i class="${i < l.pips ? 'on' : ''}"></i>`).join('')}</div>
    </button>`).join('');
  $$('#color-picker button').forEach((b) => b.classList.toggle('is-selected', b.dataset.color === save.color));
  $('#setup-loadout').innerHTML = equippedPowers().map((p) => powerIcon(p)).join('');
}
$('#levels').addEventListener('click', (e) => {
  const b = e.target.closest('[data-level]');
  if (!b) return;
  sfx.click();
  save.level = b.dataset.level; persist(); renderSetup();
});
$('#color-picker').addEventListener('click', (e) => {
  const b = e.target.closest('[data-color]');
  if (!b) return;
  sfx.click();
  save.color = b.dataset.color; persist(); renderSetup();
});

// ---------------- Inventário ----------------
let focusedPower = null;
function renderInventory() {
  $('#slot-count').textContent = MAX_SLOTS;
  $('#loadout').innerHTML = save.loadout.map((id, i) => {
    const p = getPower(id);
    return `<div class="slot ${p ? 'is-filled' : ''}">
      <span class="slot__num">${['I', 'II', 'III', 'IV', 'V'][i]}</span>
      ${powerIcon(p)}
      <div>
        <div class="slot__name">${p ? p.name : 'Espaço vazio'}</div>
        <div class="slot__sub">${p ? RARITY_LABEL[p.rarity] : 'Escolha um poder abaixo'}</div>
      </div>
      ${p ? `<button class="slot__remove" data-unequip="${i}" aria-label="Remover">✕</button>` : ''}
    </div>`;
  }).join('');

  $('#power-grid').innerHTML = POWERS.map((p) => `
    <button class="power-card rarity-${p.rarity} ${save.loadout.includes(p.id) ? 'is-equipped' : ''} ${focusedPower === p.id ? 'is-focused' : ''}" data-power="${p.id}">
      ${powerIcon(p)}
      <span class="power-card__name">${p.name}</span>
      <span class="power-card__rarity">${RARITY_LABEL[p.rarity]}</span>
    </button>`).join('');

  const p = getPower(focusedPower);
  const det = $('#power-detail');
  if (!p) {
    det.innerHTML = `<p class="power-detail__empty">Selecione um poder<br>para ver seus segredos.</p>`;
    return;
  }
  const equipped = save.loadout.includes(p.id);
  det.innerHTML = `
    ${powerIcon(p, 'p-icon--lg')}
    <span class="power-card__rarity rarity-${p.rarity}">${RARITY_LABEL[p.rarity]}</span>
    <h3>${p.name}</h3>
    ${p.implemented ? '' : '<span class="tag tag--soon">Em desenvolvimento</span>'}
    <p>${p.desc}</p>
    <div class="power-detail__stats">
      <div class="stat"><small>Usos</small><strong>${p.charges}× por partida</strong></div>
    </div>
    <button class="cta" data-toggle-equip="${p.id}">${equipped ? 'Desequipar' : 'Equipar'}</button>`;
}
$('#screen-inventory').addEventListener('click', (e) => {
  const card = e.target.closest('[data-power]');
  const un = e.target.closest('[data-unequip]');
  const tog = e.target.closest('[data-toggle-equip]');
  if (card) { sfx.click(); focusedPower = card.dataset.power; renderInventory(); }
  if (un) { sfx.click(); save.loadout[+un.dataset.unequip] = null; persist(); renderInventory(); }
  if (tog) {
    const id = tog.dataset.toggleEquip;
    const idx = save.loadout.indexOf(id);
    if (idx >= 0) save.loadout[idx] = null;
    else {
      const free = save.loadout.indexOf(null);
      if (free < 0) { toast(`Todos os ${MAX_SLOTS} espaços estão ocupados. Remova um poder primeiro.`); return; }
      save.loadout[free] = id;
      sfx.power();
    }
    persist(); renderInventory();
  }
});
// clique duplo equipa/desequipa direto
$('#power-grid').addEventListener('dblclick', (e) => {
  const card = e.target.closest('[data-power]');
  if (card) $('[data-toggle-equip]')?.click();
});

// ---------------- Opções ----------------
const THEMES = [
  ['marfim', '#eadfc8', '#a88a64'], ['ardosia', '#dde1e6', '#6f8197'], ['jade', '#e4e7d2', '#7b9676'],
  ['obsidiana', '#c9c2b4', '#4b4a53'], ['rosa', '#f0e0dc', '#b07f7a'],
];
function applyOptions() {
  setSound(save.sound);
  document.documentElement.dataset.theme = save.theme;
  board.setHints(save.hints);
  board.setCoords(save.coords);
  $('#opt-sound').checked = save.sound;
  $('#opt-hints').checked = save.hints;
  $('#opt-coords').checked = save.coords;
  $('#theme-picker').innerHTML = THEMES.map(([id, a, b]) => `
    <button class="theme-swatch ${save.theme === id ? 'is-selected' : ''}" data-theme-id="${id}" title="${id}">
      <i style="background:${a}"></i><i style="background:${b}"></i><i style="background:${b}"></i><i style="background:${a}"></i>
    </button>`).join('');
}
$('#opt-sound').addEventListener('change', (e) => { save.sound = e.target.checked; persist(); applyOptions(); sfx.click(); });
$('#opt-hints').addEventListener('change', (e) => { save.hints = e.target.checked; persist(); applyOptions(); });
$('#opt-coords').addEventListener('change', (e) => { save.coords = e.target.checked; persist(); applyOptions(); });
$('#theme-picker').addEventListener('click', (e) => {
  const b = e.target.closest('[data-theme-id]');
  if (b) { save.theme = b.dataset.themeId; persist(); applyOptions(); sfx.click(); }
});

// ======================================================
// Toast / modais
// ======================================================
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 2600);
}
function confirmBox(title, text) {
  return new Promise((resolve) => {
    $('#confirm-title').textContent = title;
    $('#confirm-text').textContent = text;
    const m = $('#modal-confirm');
    m.hidden = false;
    const done = (v) => { m.hidden = true; $('#confirm-yes').onclick = $('#confirm-no').onclick = null; resolve(v); };
    $('#confirm-yes').onclick = () => done(true);
    $('#confirm-no').onclick = () => done(false);
  });
}

// ======================================================
// PARTIDA
// ======================================================
let engine = null;
const chess = new Chess();
const game = {
  token: 0,          // muda a cada partida nova; respostas antigas do bot são ignoradas
  level: getLevel(save.level),
  player: 'w',
  over: false,
  thinking: false,
  powers: [],        // [{id, charges}]
  viewPly: null,     // null = posição atual; número = revendo o tabuleiro depois daquele lance
};

const board = new Board($('#board'), {
  canInteract: () => !game.over && !game.thinking && game.viewPly === null && chess.turn() === game.player,
  onBlocked: () => { if (game.viewPly !== null && !game.over) viewTo(Infinity); }, // clicou revendo: volta ao presente
  isOwnPiece: (sq) => chess.get(sq)?.color === game.player,
  targets: (sq) => chess.moves({ square: sq, verbose: true }).map((m) => ({ to: m.to, capture: !!m.captured })),
  onMove: (from, to) => playerMove(from, to),
});
applyOptions();

function getEngine() {
  if (!engine) engine = new Engine();
  return engine;
}

function boardPosition(c = chess) {
  const out = [];
  for (const row of c.board()) for (const p of row) if (p) out.push(p);
  return out;
}
function kingInCheckSquare(c = chess) {
  if (!c.inCheck()) return null;
  const t = c.turn();
  for (const row of c.board()) for (const p of row) if (p && p.type === 'k' && p.color === t) return p.square;
  return null;
}

function refresh(lastMove = null) {
  game.viewPly = null;
  board.setPosition(boardPosition(), { lastMove, check: kingInCheckSquare() });
  renderMoves();
  renderCaptured();
  renderStatus();
}

// ---------------- Revendo lances passados ----------------
// Não desfaz nada: só mostra como o tabuleiro estava depois do lance "ply".
function viewTo(ply) {
  const h = chess.history({ verbose: true });
  if (!h.length) return;
  const current = game.viewPly ?? h.length;
  ply = Math.max(0, Math.min(h.length, ply));
  if (ply === current) return;
  if (ply === h.length) {
    refresh(lastMoveOf());
  } else {
    game.viewPly = ply;
    const snap = new Chess(ply === 0 ? h[0].before : h[ply - 1].after);
    const m = h[ply - 1];
    board.setPosition(boardPosition(snap), { lastMove: m ? { from: m.from, to: m.to } : null, check: kingInCheckSquare(snap) });
    renderMoves();
  }
  const m = h[Math.max(ply, current) - 1];
  m?.captured ? sfx.capture() : sfx.move();
}

function navigate(where) {
  const len = chess.history().length;
  const cur = game.viewPly ?? len;
  viewTo({ start: 0, prev: cur - 1, next: cur + 1, end: len }[where]);
}
$('#nav-bar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-nav]');
  if (b) navigate(b.dataset.nav);
});
$('#moves').addEventListener('click', (e) => {
  const m = e.target.closest('[data-ply]');
  if (m) viewTo(+m.dataset.ply);
});
document.addEventListener('keydown', (e) => {
  if (!document.body.classList.contains('in-game')) return;
  if ($$('.modal').some((m) => !m.hidden)) return;
  const key = { ArrowLeft: 'prev', ArrowRight: 'next', ArrowUp: 'start', Home: 'start', ArrowDown: 'end', End: 'end' }[e.key];
  if (!key) return;
  e.preventDefault();
  navigate(key);
});

async function startGame() {
  const level = getLevel(save.level);
  game.token++;
  game.level = level;
  game.player = save.color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : save.color;
  game.over = false;
  game.thinking = false;
  game.powers = save.loadout.map((id) => (id ? { id, charges: getPower(id).charges } : null));
  chess.reset();

  $('#bot-name').textContent = level.max ? 'Stockfish 19' : `Bot ${level.name}`;
  $('#bot-sub').textContent = `${level.name} · ${level.elo}`;
  $('#bot-avatar').innerHTML = `<img src="${pieceUrl('b', level.piece)}" alt="">`;
  $('#you-sub').textContent = game.player === 'w' ? 'Brancas' : 'Pretas';
  $('#modal-result').hidden = true;

  board.setOrientation(game.player);
  board.setPosition([]); // limpa para as peças "nascerem"
  show('game');
  setTimeout(() => refresh(), 120);
  renderPowerBar();
  sfx.start();

  const eng = getEngine();
  const token = game.token;
  try {
    await eng.configure(level);
  } catch {
    engineFailed();
    return;
  }
  if (token === game.token && chess.turn() !== game.player) botMove();
}

function engineFailed() {
  game.over = true;
  $('#status').textContent = 'Stockfish não carregou';
  toast('Não foi possível iniciar o Stockfish. Abra o jogo pelo arquivo Jogar.bat.');
}

function needsPromotion(from, to) {
  const p = chess.get(from);
  return p?.type === 'p' && (to[1] === '8' || to[1] === '1');
}

async function playerMove(from, to) {
  let promotion;
  if (needsPromotion(from, to)) {
    promotion = await choosePromotion();
    if (!promotion) { refresh(lastMoveOf()); return; }
  }
  let mv;
  try { mv = chess.move({ from, to, promotion }); } catch { refresh(lastMoveOf()); return; }
  afterMove(mv);
  if (!game.over) botMove();
}

function lastMoveOf() {
  const h = chess.history({ verbose: true });
  const m = h[h.length - 1];
  return m ? { from: m.from, to: m.to } : null;
}

function afterMove(mv) {
  refresh({ from: mv.from, to: mv.to });
  if (chess.inCheck()) sfx.check();
  else if (mv.captured) sfx.capture();
  else sfx.move();
  checkGameOver();
}

async function botMove() {
  const token = game.token;
  const level = game.level;
  game.thinking = true;
  $('#thinking').classList.add('on');
  renderStatus();

  const t0 = performance.now();
  let uci = null;
  try {
    const legal = chess.moves({ verbose: true });
    if (level.engine.blunder && Math.random() < level.engine.blunder) {
      const m = legal[Math.floor(Math.random() * legal.length)];
      uci = m.from + m.to + (m.promotion || '');
    } else {
      uci = await getEngine().bestMove(chess.fen(), level.engine.go);
    }
  } catch {
    if (token === game.token) engineFailed();
    return;
  }
  // pausa mínima, para o lance do bot não parecer instantâneo
  const wait = 450 - (performance.now() - t0);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  if (token !== game.token || game.over) return;

  game.thinking = false;
  $('#thinking').classList.remove('on');
  if (!uci) { checkGameOver(); return; }
  const mv = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  afterMove(mv);
}

// ---------------- Fim de jogo ----------------
function checkGameOver() {
  if (!chess.isGameOver()) return;
  game.over = true;
  game.thinking = false;
  $('#thinking').classList.remove('on');
  let kind, title, text;
  if (chess.isCheckmate()) {
    const youWon = chess.turn() !== game.player;
    kind = youWon ? 'win' : 'lose';
    title = youWon ? 'Vitória' : 'Derrota';
    text = youWon ? `Xeque-mate! Você venceu o nível ${game.level.name}.` : 'Xeque-mate. O bot encontrou o caminho até seu rei.';
  } else {
    kind = 'draw';
    title = 'Empate';
    if (chess.isStalemate()) text = 'Afogamento: o jogador da vez não tem lances legais e não está em xeque.';
    else if (chess.isThreefoldRepetition()) text = 'A mesma posição se repetiu três vezes.';
    else if (chess.isInsufficientMaterial()) text = 'Não há material suficiente para dar xeque-mate.';
    else text = 'Regra dos 50 lances sem captura ou movimento de peão.';
  }
  setTimeout(() => showResult(kind, title, text), 700);
}

function showResult(kind, title, text) {
  const crestPiece = kind === 'win' ? pieceUrl(game.player, 'k') : kind === 'lose' ? pieceUrl(game.player === 'w' ? 'b' : 'w', 'k') : pieceUrl('w', 'p');
  $('#result-crest').innerHTML = `<img src="${crestPiece}" alt="">`;
  const n = Math.ceil(chess.history().length / 2);
  $('#result-eyebrow').textContent = `${game.level.name} · ${n} ${n === 1 ? 'lance' : 'lances'}`;
  const t = $('#result-title');
  t.textContent = title;
  t.className = 'result-title ' + (kind === 'win' ? 'win' : '');
  $('#result-text').textContent = text;
  $('#modal-result').hidden = false;
  kind === 'win' ? sfx.win() : kind === 'lose' ? sfx.lose() : sfx.click();
  renderStatus();
}

// ---------------- Painéis ----------------
function renderStatus() {
  const s = $('#status');
  s.classList.remove('warn');
  if (game.over) { s.textContent = 'Partida encerrada'; return; }
  if (game.thinking) { s.textContent = 'O bot está pensando…'; return; }
  if (chess.turn() === game.player) {
    s.textContent = chess.inCheck() ? 'Você está em xeque!' : 'Sua vez';
    if (chess.inCheck()) s.classList.add('warn');
  } else s.textContent = 'Vez do bot';
}

function renderMoves() {
  const h = chess.history();
  const ol = $('#moves');
  const reviewing = game.viewPly !== null;
  const current = game.viewPly ?? h.length; // lance destacado
  const cell = (j) => {
    if (j >= h.length) return '<span class="m"></span>';
    return `<span class="m${j + 1 === current ? ' current' : ''}" data-ply="${j + 1}">${h[j]}</span>`;
  };
  let html = '';
  for (let i = 0; i < h.length; i += 2) html += `<li><span class="n">${i / 2 + 1}.</span>${cell(i)}${cell(i + 1)}</li>`;
  ol.innerHTML = html;
  if (reviewing) ol.querySelector('.current')?.scrollIntoView({ block: 'nearest' });
  else ol.scrollTop = ol.scrollHeight;

  // aviso "revendo" + botões de navegação
  $('#review-tag').hidden = !reviewing;
  $('#review-ply').textContent = current ? `lance ${Math.ceil(current / 2)}${current % 2 ? '' : '…'}` : 'início';
  board.el.classList.toggle('reviewing', reviewing);
  $$('#nav-bar button').forEach((b) => {
    const back = b.dataset.nav === 'start' || b.dataset.nav === 'prev';
    b.disabled = back ? current === 0 : current === h.length;
  });
}

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
function renderCaptured() {
  const start = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const p of boardPosition()) if (p.type !== 'k') count[p.color][p.type]++;
  const material = (c) => Object.entries(count[c]).reduce((s, [t, n]) => s + VALUE[t] * n, 0);
  const html = (capturedColor) => {
    let out = '';
    for (const t of ['q', 'r', 'b', 'n', 'p']) {
      const missing = Math.max(0, start[t] - count[capturedColor][t]);
      for (let i = 0; i < missing; i++) out += `<img src="${pieceUrl(capturedColor, t)}" alt="">`;
    }
    return out;
  };
  const me = game.player, bot = me === 'w' ? 'b' : 'w';
  const diff = material(me) - material(bot);
  // em baixo: peças do bot que você capturou; em cima: suas peças que o bot capturou
  $('#captured-bottom').innerHTML = html(bot) + (diff > 0 ? `<span class="adv">+${diff}</span>` : '');
  $('#captured-top').innerHTML = html(me) + (diff < 0 ? `<span class="adv">+${-diff}</span>` : '');
}

function renderPowerBar() {
  $('#power-bar').innerHTML = game.powers.map((slot, i) => {
    const p = slot && getPower(slot.id);
    if (!p) return `<button class="power-btn power-btn--empty" disabled>${powerIcon(null)}<span>Vazio</span></button>`;
    return `<button class="power-btn" data-use-power="${i}" ${slot.charges <= 0 ? 'disabled' : ''} title="${p.desc}">
      <span class="power-btn__charges">${slot.charges}×</span>
      ${powerIcon(p)}<span>${p.name}</span>
    </button>`;
  }).join('');
}
$('#power-bar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-use-power]');
  if (!b) return;
  const slot = game.powers[+b.dataset.usePower];
  const p = getPower(slot.id);
  sfx.power();
  // Ponto de entrada para os poderes de verdade (a implementar juntos).
  if (!p.implemented) { toast(`${p.name}: efeito ainda não implementado.`); return; }
});

// ---------------- Promoção ----------------
function choosePromotion() {
  return new Promise((resolve) => {
    const m = $('#modal-promo');
    const box = $('#promo-choices');
    box.innerHTML = ['q', 'r', 'b', 'n'].map((t) => `<button data-promo="${t}"><img src="${pieceUrl(game.player, t)}" alt="${t}"></button>`).join('');
    m.hidden = false;
    m.onclick = (e) => {
      const b = e.target.closest('[data-promo]');
      if (!b && e.target !== m) return;
      m.hidden = true;
      m.onclick = null;
      resolve(b ? b.dataset.promo : null); // clicar fora cancela
    };
  });
}

// ---------------- Botões da partida ----------------
$('#start-game').addEventListener('click', () => startGame());
$('#btn-flip').addEventListener('click', () => { sfx.click(); board.setOrientation(board.orientation === 'w' ? 'b' : 'w'); });
$('#btn-resign').addEventListener('click', async () => {
  if (game.over) return;
  if (!(await confirmBox('Desistir da partida?', 'O bot será declarado vencedor.'))) return;
  endByAbandon();
  showResult('lose', 'Derrota', 'Você desistiu da partida.');
});
$('#btn-menu').addEventListener('click', async () => {
  if (!game.over && chess.history().length > 0) {
    if (!(await confirmBox('Sair para o menu?', 'A partida atual será perdida.'))) return;
  }
  endByAbandon();
  show('menu');
});
function endByAbandon() {
  game.over = true;
  game.token++;
  if (game.thinking) engine?.stop();
  game.thinking = false;
  $('#thinking').classList.remove('on');
}
$('#btn-rematch').addEventListener('click', () => startGame());
$('#btn-review').addEventListener('click', () => { $('#modal-result').hidden = true; });
$('#btn-result-menu').addEventListener('click', () => { $('#modal-result').hidden = true; show('menu'); });

// Começa a carregar o Stockfish em segundo plano já no menu
setTimeout(getEngine, 300);
show('menu');
