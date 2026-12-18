import { Bot } from './bot.js';
import { MATE } from './engine.js';
import { Board, pieceUrl } from './board.js';
import { LEVELS, getLevel } from './levels.js';
import { POWERS, MAX_POINTS, getPower, totalCost } from './powers.js';
import { powerActions, powerStatus, LOCKED_TURNS } from './power-rules.js';
import { pickBotKit } from './power-values.js';
import {
  newGame, legalMoves, play, toSan, toUci, inCheck, kingSq, gameResult, isStuck, sqName, sqIdx, other,
} from './rules.js';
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
  loadout: [], // ids dos poderes equipados
  botPowers: true, // o bot joga com 3 poderes?
  sound: true,
  hints: true,
  coords: true,
  theme: 'marfim',
};
const save = Object.assign({}, defaults, JSON.parse(localStorage.getItem(SAVE_KEY) || '{}'));
save.loadout = [...new Set(save.loadout)].filter(getPower);
while (totalCost(save.loadout) > MAX_POINTS) save.loadout.pop();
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
// Poderes: ícones, menu e escolha de partida
// ======================================================
const powerIcon = (p, extra = '') => `<div class="p-icon tier-${p.cost} ${extra}" title="${p.name}">${p.icon}</div>`;
const equippedPowers = () => save.loadout.map(getPower);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const pointsMeter = () => {
  const used = totalCost(save.loadout);
  return Array.from({ length: MAX_POINTS }, (_, i) => `<i class="${i < used ? 'on' : ''}"></i>`).join('');
};

// ---------------- Menu ----------------
function renderMenuLoadout() {
  const eq = equippedPowers();
  $('#menu-loadout').innerHTML = eq.map((p) => powerIcon(p)).join('');
  $('#menu-loadout-hint').textContent = eq.length ? plural(eq.length, 'poder equipado', 'poderes equipados') : 'Equipe seus poderes';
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
  $$('#bot-powers-picker button').forEach((b) => b.classList.toggle('is-selected', (b.dataset.bot === 'on') === save.botPowers));
  $('#setup-loadout').innerHTML = equippedPowers().map((p) => powerIcon(p)).join('') || '<span class="mini-loadout__empty">Nenhum</span>';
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

$('#bot-powers-picker').addEventListener('click', (e) => {
  const b = e.target.closest('[data-bot]');
  if (!b) return;
  sfx.click();
  save.botPowers = b.dataset.bot === 'on'; persist(); renderSetup();
});

// ---------------- Inventário ----------------
let focusedPower = null;
const turnTag = (p) => (p.free ? '<span class="turn-tag turn-tag--free">Livre</span>' : '<span class="turn-tag">Gasta turno</span>');
const costTag = (p) => `<span class="cost">${plural(p.cost, 'ponto', 'pontos')}</span>`;

function renderInventory() {
  const left = MAX_POINTS - totalCost(save.loadout);
  $('#points-left').textContent = left;
  $('#points-meter').innerHTML = pointsMeter();
  $('#loadout').innerHTML = equippedPowers().map((p) => `
    <button class="chip tier-${p.cost}" data-unequip="${p.id}" title="Remover ${p.name}">
      ${powerIcon(p)}<span>${p.name}</span><b>✕</b>
    </button>`).join('') || '<p class="loadout__empty">Nenhum poder equipado ainda.</p>';

  $('#power-grid').innerHTML = POWERS.map((p) => {
    const equipped = save.loadout.includes(p.id);
    const cls = [equipped && 'is-equipped', !equipped && p.cost > left && 'is-pricey', focusedPower === p.id && 'is-focused'].filter(Boolean).join(' ');
    return `<button class="power-card tier-${p.cost} ${cls}" data-power="${p.id}">
      <span class="power-card__cost">${p.cost}</span>
      ${powerIcon(p)}
      <span class="power-card__name">${p.name}</span>
      ${turnTag(p)}
    </button>`;
  }).join('');

  const p = getPower(focusedPower);
  const det = $('#power-detail');
  if (!p) {
    det.innerHTML = '<p class="power-detail__empty">Selecione um poder<br>para ver seus segredos.</p>';
    return;
  }
  const equipped = save.loadout.includes(p.id);
  det.innerHTML = `
    ${powerIcon(p, 'p-icon--lg')}
    <h3>${p.name}</h3>
    <div class="power-detail__tags">${costTag(p)}${turnTag(p)}</div>
    <p>${p.desc}</p>
    <p class="power-detail__note">${p.free
      ? 'Use antes do seu lance: você ainda joga normalmente no mesmo turno.'
      : 'Usar este poder substitui o seu lance.'}</p>
    <button class="cta" data-toggle-equip="${p.id}" ${!equipped && p.cost > left ? 'disabled' : ''}>
      ${equipped ? 'Desequipar' : p.cost > left ? 'Faltam pontos' : 'Equipar'}</button>`;
}
function toggleEquip(id) {
  if (save.loadout.includes(id)) {
    save.loadout = save.loadout.filter((x) => x !== id);
    sfx.click();
  } else if (totalCost(save.loadout) + getPower(id).cost > MAX_POINTS) {
    toast(`${getPower(id).name} custa ${plural(getPower(id).cost, 'ponto', 'pontos')} e só ${plural(MAX_POINTS - totalCost(save.loadout), 'resta', 'restam')}.`);
    return;
  } else {
    save.loadout.push(id);
    sfx.power();
  }
  persist();
  renderInventory();
}
$('#screen-inventory').addEventListener('click', (e) => {
  const card = e.target.closest('[data-power]');
  const un = e.target.closest('[data-unequip]');
  const tog = e.target.closest('[data-toggle-equip]');
  if (card) {
    // o segundo clique no mesmo poder equipa ou remove
    if (focusedPower === card.dataset.power) toggleEquip(focusedPower);
    else { sfx.click(); focusedPower = card.dataset.power; renderInventory(); }
  }
  if (un) toggleEquip(un.dataset.unequip);
  if (tog) toggleEquip(tog.dataset.toggleEquip);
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
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), ms);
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
const bot = new Bot();
const game = {
  token: 0,            // muda a cada partida nova; respostas antigas do bot são ignoradas
  level: getLevel(save.level),
  player: 'w',
  over: true,
  thinking: false,
  state: newGame(),    // posição atual (ver rules.js)
  // uma "foto" por turno: { state, mark, label, power, note, capture }. A primeira é a posição inicial.
  history: [],
  mark: null,          // casas destacadas do último lance
  freePower: null,     // poder livre usado neste turno, à espera do lance normal: { id, note }
  botPower: null,      // poder que o bot acabou de usar: { id, where }
  targeting: null,     // escolhendo alvo: { id, actions, picks }
  viewPly: null,       // null = posição atual; número = revendo o tabuleiro depois daquele lance
};
const myTurn = () => !game.over && !game.thinking && game.state.turn === game.player;

const board = new Board($('#board'), {
  canInteract: () => myTurn() && game.viewPly === null,
  onBlocked: () => { if (game.viewPly !== null && !game.over) viewTo(Infinity); }, // clicou revendo: volta ao presente
  isOwnPiece: (sq) => game.state.board[sqIdx(sq)]?.color === game.player,
  targets: (sq) => legalMoves(game.state, { from: sqIdx(sq) }).map((m) => ({ to: sqName(m.to), capture: m.capSq != null })),
  onMove: (from, to) => playerMove(sqIdx(from), sqIdx(to)),
  onSelect: (sq) => explainStuck(game.state.board[sqIdx(sq)]),
  onTarget: (sq) => pickTarget(sqIdx(sq)),
});
applyOptions();

/** Avisa por que a peça clicada não se move. */
function explainStuck(p) {
  if (!p || !isStuck(p)) return;
  toast(p.frozen ? 'Peça congelada: ela não se move neste turno.' : 'Peão na trincheira: protegido, mas preso no lugar.');
}

// ---------------- Desenho ----------------
/** Quantos turnos do adversário de quem usou o poder o efeito ainda dura, e de quem são esses turnos. */
const lasting = (until, st) => ({
  left: Math.ceil((until - st.turnNo + 1) / 2),
  yours: ((until - st.turnNo) % 2 === 0 ? st.turn : other(st.turn)) === game.player,
});

function drawState(st, mark) {
  const position = st.board.flatMap((p, i) => (p ? [{
    id: p.id, square: sqName(i), type: p.type, color: p.color,
    fx: ['shield', 'trench', 'frozen'].filter((k) => p[k]).map((k) => ({ kind: k, ...lasting(p[k], st) })),
  }] : []));
  board.setPosition(position, {
    lastMove: mark && { from: sqName(mark.from), to: sqName(mark.to) },
    check: inCheck(st) ? sqName(kingSq(st, st.turn)) : null,
    walls: st.walls.map((w) => ({ square: sqName(w.sq), ...lasting(w.until, st) })),
  });
  renderCaptured(st);
}

function refresh() {
  game.viewPly = null;
  endTargeting();
  drawState(game.state, game.mark);
  renderMoves();
  renderStatus();
  renderPowerBar();
  renderBotPowers();
}

// ---------------- Revendo lances passados ----------------
// Não desfaz nada: só mostra como o tabuleiro estava depois do lance "ply".
function viewTo(ply) {
  const len = game.history.length - 1;
  if (len < 1) return;
  const current = game.viewPly ?? len;
  ply = Math.max(0, Math.min(len, ply));
  if (ply === current) return;
  if (ply === len) refresh();
  else {
    endTargeting();
    game.viewPly = ply;
    drawState(game.history[ply].state, game.history[ply].mark);
    renderMoves();
    renderStatus();
    renderPowerBar();
  }
  game.history[Math.max(ply, current)].capture ? sfx.capture() : sfx.move();
}

function navigate(where) {
  const len = game.history.length - 1;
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
  if (e.key === 'Escape' && game.targeting) { cancelPower(); return; }
  const key = { ArrowLeft: 'prev', ArrowRight: 'next', ArrowUp: 'start', Home: 'start', ArrowDown: 'end', End: 'end' }[e.key];
  if (!key) return;
  e.preventDefault();
  navigate(key);
});

// ---------------- Começo da partida ----------------
async function startGame() {
  const level = getLevel(save.level);
  const token = ++game.token;
  const player = save.color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : save.color;
  const botKit = save.botPowers ? pickBotKit(save.loadout, level) : [];
  const state = newGame({ [player]: save.loadout, [other(player)]: botKit });
  Object.assign(game, {
    level, player, state, over: false, thinking: false, mark: null, freePower: null, botPower: null, targeting: null,
    history: [{ state, mark: null }], viewPly: null,
  });

  $('#bot-name').textContent = level.max ? 'Stockfish 19' : `Bot ${level.name}`;
  $('#bot-sub').textContent = `${level.name} · ${level.elo}`;
  $('#bot-avatar').innerHTML = `<img src="${pieceUrl('b', level.piece)}" alt="">`;
  $('#you-sub').textContent = player === 'w' ? 'Brancas' : 'Pretas';
  $('#thinking').classList.remove('on');
  $('#modal-result').hidden = true;

  board.setPosition([]); // limpa para as peças "nascerem"
  board.setOrientation(player);
  show('game');
  refresh();
  sfx.start();
  if (botKit.length) toast(`O bot trouxe ${botKit.map((id) => getPower(id).name).join(', ').replace(/, ([^,]*)$/, ' e $1')}.`, 4500);

  try {
    await bot.prepare(level, botKit.length > 0);
  } catch {
    if (token === game.token) engineFailed();
    return;
  }
  if (token === game.token && state.turn !== player) botTurn();
}

function engineFailed() {
  game.over = true;
  game.thinking = false;
  $('#thinking').classList.remove('on');
  refresh();
  $('#status').textContent = 'Stockfish não carregou';
  toast('Não foi possível iniciar o Stockfish. Abra o jogo pelo arquivo Jogar.bat.');
}

// ---------------- Lances ----------------
/** Registra o fim de um turno (lance normal ou poder que gasta turno). */
function commitTurn(state, { mark, label, power = null, note = '', capture = false }) {
  game.state = state;
  game.mark = mark;
  game.freePower = null;
  if (state.turn !== game.player) game.botPower = null; // você já respondeu ao poder do bot
  game.history.push({ state, mark, label, power, note, capture });
  refresh();
  if (inCheck(state)) sfx.check();
  else if (capture) sfx.capture();
  else if (power && !getPower(power).free) sfx.power();
  else sfx.move();
  checkGameOver();
}

function commitMove(m) {
  const st = game.state;
  commitTurn(play(st, m), {
    mark: { from: m.from, to: m.to },
    label: toSan(st, m),
    power: game.freePower?.id,
    note: game.freePower?.note,
    capture: m.capSq != null,
  });
}

async function playerMove(from, to) {
  const options = legalMoves(game.state, { from }).filter((m) => m.to === to);
  let move = options[0];
  if (options.length > 1) {
    const token = game.token;
    const type = await choosePiece(options.map((m) => m.promotion));
    if (token !== game.token) return;
    move = options.find((m) => m.promotion === type);
  }
  if (!move) { refresh(); return; }
  commitMove(move);
  if (!game.over) botTurn();
}

const pause = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
function setThinking(on) {
  game.thinking = on;
  $('#thinking').classList.toggle('on', on);
}

async function botTurn() {
  const { token, state } = game;
  const stale = () => token !== game.token || game.over;
  setThinking(true);
  renderStatus();
  renderPowerBar();

  const t0 = performance.now();
  const plan = await bot.choose(state, game.history.map((h) => h.state));
  await pause(450 - (performance.now() - t0)); // para o lance do bot não parecer instantâneo
  if (stale()) return;

  if (plan.power) {
    const { id, path } = plan.power;
    const action = powerActions(state, id).find((a) => String(a.path) === String(path));
    game.botPower = { id, where: pathText(path) };
    announcePower(id, path);
    if (!getPower(id).free) setThinking(false);
    if (applyPower(id, action, benefit(plan))) return;
    await pause(1500); // tempo de ver o poder antes do lance
    if (stale()) return;
  }
  setThinking(false);
  commitMove(legalMoves(game.state).find((m) => toUci(m) === plan.uci));
}

/** O que o bot esperava conseguir com o poder; aparece ao passar o mouse na lista de lances. */
function benefit({ gain, before, after }) {
  const lost = before < -MATE / 2;
  if (after > MATE / 2) return ' · leva ao mate';
  if (lost) return after < -MATE / 2 ? ' · adia o mate' : ' · evita o mate';
  const pawns = (gain / 100).toFixed(1);
  return gain < 10 ? '' : ` · ganho estimado: ${pawns.replace('.', ',')} ${pawns >= 2 ? 'peões' : 'peão'}`;
}

/** Faixa sobre o tabuleiro: "O bot usou ...". */
let callTimer;
function announcePower(id, path) {
  const p = getPower(id), el = $('#power-call');
  el.className = `power-call tier-${p.cost} on`;
  el.innerHTML = `<div class="p-icon">${p.icon}</div><span>O bot usou<strong>${p.name}</strong></span>`;
  clearTimeout(callTimer);
  callTimer = setTimeout(() => el.classList.remove('on'), 2200);
  board.pulse(path.filter((x) => typeof x === 'number').map(sqName));
}

// ---------------- Usar poderes ----------------
function activatePower(id) {
  if (game.targeting?.id === id) { cancelPower(); return; }
  if (game.over) return;
  const status = game.thinking ? { ok: false, reason: 'Espere a sua vez.' } : powerStatus(game.state, game.player, id);
  if (!status.ok) { toast(`${getPower(id).name}: ${status.reason}`); return; }
  if (game.viewPly !== null) viewTo(Infinity);
  sfx.click();
  game.targeting = { id, actions: status.actions, picks: [] };
  advanceTargeting();
}

/** Escolhas possíveis para o próximo passo, dado o que já foi escolhido. */
const nextPicks = ({ actions, picks }) =>
  new Set(actions.filter((a) => picks.every((x, i) => a.path[i] === x)).map((a) => a.path[picks.length]));

async function advanceTargeting() {
  const t = game.targeting;
  const done = t.actions.find((a) => a.path.length === t.picks.length && a.path.every((x, i) => x === t.picks[i]));
  if (done) { executePower(t.id, done); return; }

  const options = nextPicks(t);
  const onBoard = [...options].filter((x) => typeof x === 'number');
  board.setTargeting({ valid: new Set(onBoard.map(sqName)), chosen: new Set(t.picks.map(sqName)) });
  renderPowerBar();
  if (onBoard.length) return;

  // passo que não é uma casa: escolher a peça da promoção
  const type = await choosePiece([...options]);
  if (game.targeting !== t) return;
  if (type) t.picks.push(type); else t.picks = [];
  advanceTargeting();
}

function pickTarget(i) {
  const t = game.targeting;
  if (nextPicks(t).has(i)) t.picks.push(i);
  else if (t.picks.includes(i)) t.picks = [];                                    // clicou de novo: volta um passo
  else if (nextPicks({ actions: t.actions, picks: [] }).has(i)) t.picks = [i];  // trocou a primeira escolha
  else return;
  sfx.click();
  advanceTargeting();
}

const pathText = (path) => path.map((x) => (typeof x === 'number' ? sqName(x) : { n: 'cavalo', b: 'bispo' }[x])).join(' → ');

/** Aplica um poder, seu ou do bot. Retorna true se ele gastou o turno. */
function applyPower(id, action, extra = '') {
  const p = getPower(id), note = `${p.name}: ${pathText(action.path)}${extra}`;
  if (p.free) {
    // não gasta turno: aplica o efeito e espera o lance normal
    game.state = action.state;
    game.freePower = { id, note };
    refresh();
    sfx.power();
    return false;
  }
  const lost = (st) => st.captured.w.length + st.captured.b.length;
  commitTurn(action.state, { mark: action.mark, label: p.name, power: id, note, capture: lost(action.state) > lost(game.state) });
  return true;
}
function executePower(id, action) {
  if (applyPower(id, action) && !game.over) botTurn();
}

function endTargeting() {
  game.targeting = null;
  board.setTargeting(null);
}
function cancelPower() {
  endTargeting();
  renderPowerBar();
}

// ---------------- Fim de jogo ----------------
const DRAW_TEXT = {
  stalemate: 'Afogamento: o jogador da vez não tem lances legais e não está em xeque.',
  repetition: 'A mesma posição se repetiu três vezes.',
  material: 'Não há material suficiente para dar xeque-mate.',
  fifty: 'Regra dos 50 lances sem captura ou movimento de peão.',
};
function checkGameOver() {
  const result = gameResult(game.state, game.history.map((h) => h.state));
  if (!result) return;
  game.over = true;
  renderStatus();
  renderPowerBar();
  let args;
  if (result !== 'checkmate') args = ['draw', 'Empate', DRAW_TEXT[result]];
  else if (game.state.turn !== game.player) args = ['win', 'Vitória', `Xeque-mate! Você venceu o nível ${game.level.name}.`];
  else args = ['lose', 'Derrota', 'Xeque-mate. O bot encontrou o caminho até seu rei.'];
  const token = game.token;
  setTimeout(() => { if (token === game.token) showResult(...args); }, 700);
}

function showResult(kind, title, text) {
  const crestPiece = kind === 'win' ? pieceUrl(game.player, 'k') : kind === 'lose' ? pieceUrl(other(game.player), 'k') : pieceUrl('w', 'p');
  $('#result-crest').innerHTML = `<img src="${crestPiece}" alt="">`;
  $('#result-eyebrow').textContent = `${game.level.name} · ${plural(Math.ceil((game.history.length - 1) / 2), 'lance', 'lances')}`;
  const t = $('#result-title');
  t.textContent = title;
  t.className = 'result-title ' + (kind === 'win' ? 'win' : '');
  $('#result-text').textContent = text;
  $('#modal-result').hidden = false;
  kind === 'win' ? sfx.win() : kind === 'lose' ? sfx.lose() : sfx.click();
}

// ---------------- Painéis ----------------
function renderStatus() {
  const s = $('#status');
  const check = myTurn() && inCheck(game.state);
  s.classList.toggle('warn', check);
  s.textContent = game.over ? 'Partida encerrada'
    : game.thinking ? 'O bot está pensando…'
      : !myTurn() ? 'Vez do bot'
        : check ? 'Você está em xeque!'
          : game.freePower ? 'Agora faça seu lance' : 'Sua vez';
}

function renderMoves() {
  const len = game.history.length - 1;
  const ol = $('#moves');
  const reviewing = game.viewPly !== null;
  const current = game.viewPly ?? len; // lance destacado
  const cell = (ply) => {
    const h = game.history[ply];
    if (!h) return '<span class="m"></span>';
    const p = h.power && getPower(h.power);
    return `<span class="m${ply === current ? ' current' : ''}${p ? ' m--power' : ''}" data-ply="${ply}" title="${h.note || ''}">${p ? p.icon : ''}<span>${h.label}</span></span>`;
  };
  let html = '';
  for (let ply = 1; ply <= len; ply += 2) html += `<li><span class="n">${(ply + 1) / 2}.</span>${cell(ply)}${cell(ply + 1)}</li>`;
  ol.innerHTML = html;
  if (reviewing) ol.querySelector('.current')?.scrollIntoView({ block: 'nearest' });
  else ol.scrollTop = ol.scrollHeight;

  // aviso "revendo" + botões de navegação
  $('#review-tag').hidden = !reviewing;
  $('#review-ply').textContent = current ? `lance ${Math.ceil(current / 2)}${current % 2 ? '' : '…'}` : 'início';
  board.el.classList.toggle('reviewing', reviewing);
  $$('#nav-bar button').forEach((b) => {
    const back = b.dataset.nav === 'start' || b.dataset.nav === 'prev';
    b.disabled = back ? current === 0 : current === len;
  });
}

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
function renderCaptured(st) {
  const me = game.player, bot = other(me);
  const material = (c) => st.board.reduce((s, p) => s + (p?.color === c ? VALUE[p.type] : 0), 0);
  const html = (c) => [...st.captured[c]].sort((a, b) => VALUE[b] - VALUE[a])
    .map((t) => `<img src="${pieceUrl(c, t)}" alt="">`).join('');
  const diff = material(me) - material(bot);
  // em baixo: peças que o bot perdeu; em cima: peças que você perdeu
  $('#captured-bottom').innerHTML = html(bot) + (diff > 0 ? `<span class="adv">+${diff}</span>` : '');
  $('#captured-top').innerHTML = html(me) + (diff < 0 ? `<span class="adv">+${-diff}</span>` : '');
}

function renderPowerBar() {
  const mine = game.state.powers[game.player];
  const t = game.targeting;
  $('#power-bar').innerHTML = mine.map(({ id, used }) => {
    const p = getPower(id);
    const usable = myTurn() && powerStatus(game.state, game.player, id).ok;
    const cls = [used && 'is-used', t?.id === id && 'is-active', p.free && 'is-free'].filter(Boolean).join(' ');
    return `<button class="power-btn ${cls}" data-use-power="${id}" aria-disabled="${!usable}">
      ${p.free ? '<span class="power-btn__free">Livre</span>' : ''}
      ${powerIcon(p)}<span class="power-btn__name">${used ? 'Usado' : p.name}</span>
    </button>`;
  }).join('');
  renderPowerHint();
}

/** Poderes do bot, sempre à vista na barra dele. */
function renderBotPowers() {
  const foe = other(game.player), locked = LOCKED_TURNS - game.state.turnsDone[foe];
  $('#bot-powers').innerHTML = game.state.powers[foe].map(({ id, used }) => {
    const p = getPower(id);
    const when = used ? 'Já usado' : locked > 0 ? `Liberado no ${LOCKED_TURNS + 1}º turno dele` : 'Pode ser usado a qualquer momento';
    return `<button class="foe-power ${used ? 'is-used' : locked > 0 ? 'is-locked' : ''}" aria-label="${p.name}: ${p.foe} ${when}.">
      <span class="p-icon tier-${p.cost}">${p.icon}</span>
      <span class="foe-power__tip tier-${p.cost}"><strong>${p.name}</strong><em>${when}</em>${p.foe}</span>
    </button>`;
  }).join('');
}

/** Linha de ajuda embaixo dos poderes; hoverId = poder com o mouse em cima. */
function renderPowerHint(hoverId = null) {
  const box = $('#power-hint'), t = game.targeting;
  const locked = LOCKED_TURNS - game.state.turnsDone[game.player];
  $('#power-cancel').hidden = !t;
  box.classList.toggle('is-active', !!t);
  if (t) box.textContent = getPower(t.id).steps[t.picks.length] + '.';
  else if (hoverId) box.textContent = getPower(hoverId).desc;
  else if (game.botPower && !game.over) box.textContent = `O bot usou ${getPower(game.botPower.id).name} (${game.botPower.where}). ${getPower(game.botPower.id).foe}`;
  else if (!game.state.powers[game.player].length) box.textContent = 'Nenhum poder equipado nesta partida.';
  else if (locked > 0) box.textContent = `Liberados no seu ${LOCKED_TURNS + 1}º turno (${locked === 1 ? 'falta' : 'faltam'} ${locked}).`;
  else if (game.freePower && myTurn()) box.textContent = 'Poder ativado. Agora faça seu lance normal.';
  else box.textContent = 'Um poder por turno, cada um uma vez por partida.';
}
$('#power-bar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-use-power]');
  if (b) activatePower(b.dataset.usePower);
});
$('#power-bar').addEventListener('mouseover', (e) => renderPowerHint(e.target.closest('[data-use-power]')?.dataset.usePower));
$('#power-bar').addEventListener('mouseleave', () => renderPowerHint());
$('#power-cancel').addEventListener('click', () => { sfx.click(); cancelPower(); });

// ---------------- Escolha de peça (promoção) ----------------
function choosePiece(types) {
  return new Promise((resolve) => {
    const m = $('#modal-promo');
    $('#promo-choices').innerHTML = types.map((t) => `<button data-promo="${t}"><img src="${pieceUrl(game.player, t)}" alt="${t}"></button>`).join('');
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
  if (!game.over && game.history.length > 1) {
    if (!(await confirmBox('Sair para o menu?', 'A partida atual será perdida.'))) return;
  }
  endByAbandon();
  show('menu');
});
function endByAbandon() {
  game.over = true;
  game.token++;
  if (game.thinking) bot.stop();
  setThinking(false);
  refresh();
}
$('#btn-rematch').addEventListener('click', () => startGame());
$('#btn-review').addEventListener('click', () => { $('#modal-result').hidden = true; });
$('#btn-result-menu').addEventListener('click', () => { $('#modal-result').hidden = true; show('menu'); });

// Começa a carregar o Stockfish em segundo plano já no menu
setTimeout(() => bot.warmUp(), 300);
show('menu');
