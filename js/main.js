import { Bot } from './bot.js';
import { MATE } from './engine.js';
import { Board, pieceUrl } from './board.js';
import { LEVELS, getLevel } from './levels.js';
import { POWERS, MAX_POINTS, getPower, totalCost } from './powers.js';
import { powerActions, powerStatus, lockedTurns, LOCKED_TURNS } from './power-rules.js';
import { EFFECTS, getEffect, effectOf } from './effects.js';
import { stir } from './chaos.js';
import { deal, pick, turnsLeft, picksNext } from './draft.js';
import { Clock, TIMES, clockText, turnBudget } from './clock.js';
import { pickBotKit } from './power-values.js';
import {
  newGame, legalMoves, play, toSan, toUci, inCheck, kingSq, gameResult, canStillMate, sqName, sqIdx, other, NO_EFFECTS, DRAFT_TURNS,
} from './rules.js';
import { sfx, setSound } from './sound.js';
import { load, store } from './store.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const TOUCH = matchMedia('(hover: none)').matches; // celular ou tablet: não existe "passar o mouse"
const smallScreen = matchMedia('(max-width: 980px), (max-height: 560px)'); // mesma condição do style.css

// ======================================================
// Dados salvos no navegador (localStorage)
// ======================================================
const SAVE_KEY = 'xadrez-arcano:v1';
const defaults = {
  level: 'clube',
  color: 'w',
  loadout: [], // ids dos poderes equipados
  botPowers: true, // o bot joga com 3 poderes?
  mode: 'classic', // ou 'chaos' (ver chaos.js) ou 'draft' (ver draft.js)
  minutes: 0, // tempo de cada lado no relógio; 0 = sem tempo (ver clock.js)
  sound: true,
  hints: true,
  coords: true,
  theme: 'marfim',
};
const save = Object.assign({}, defaults, load(SAVE_KEY));
save.loadout = [...new Set(save.loadout)].filter(getPower);
while (totalCost(save.loadout) > MAX_POINTS) save.loadout.pop();
if (save.chaos) save.mode = 'chaos'; // versão antiga: só havia dois modos
delete save.chaos;
if (!TIMES.includes(save.minutes)) save.minutes = defaults.minutes;
const persist = () => store(SAVE_KEY, save);

// ======================================================
// Navegação entre telas
// ======================================================
/** Aonde o botão de voltar leva. O inventário também pode ser aberto no meio da escolha de partida. */
const parent = { setup: 'menu', match: 'setup', inventory: 'menu', options: 'menu', game: 'menu' };
const currentScreen = () => $('.screen.is-active').dataset.screen;
function show(name) {
  $('#toast').classList.remove('on'); // um aviso vale só para a tela em que apareceu
  if (name === 'inventory') parent.inventory = currentScreen() === 'match' ? 'match' : 'menu';
  $$('.screen').forEach((s) => s.classList.toggle('is-active', s.dataset.screen === name));
  document.body.classList.toggle('in-game', name === 'game');
  tint(name === 'game' ? modeOf(game.state) : 'classic');
  if (name === 'menu') renderMenu();
  if (name === 'setup') renderLevels();
  if (name === 'match') renderMatchSetup();
  if (name === 'inventory') focusPower(smallScreen.matches ? null : focusedPower);
  // fora do menu existe um passo a mais no histórico, para o botão "voltar" do celular
  if (name !== 'menu' && !history.state?.inside) setHistory('pushState', { inside: true });
  else if (name === 'menu' && history.state?.inside) { goingBack = true; history.back(); }
}
const MODES = {
  classic: { name: 'Clássico', tag: '', rule: 'Com os poderes que cada lado trouxer.' },
  chaos: { name: 'Chaos', tag: ' · Chaos', rule: 'Sem poderes. A cada turno, a sorte dá um efeito a uma peça.' },
  draft: { name: 'Draft', tag: ' · Draft', rule: `A cada ${DRAFT_TURNS} lances, cada lado escolhe 1 de 3 poderes sorteados e tem ${DRAFT_TURNS} lances para usá-lo.` },
};
const modeOf = (st) => (st.chaos ? 'chaos' : st.draft ? 'draft' : 'classic');
/** As cores de cada modo, na escolha de partida e durante o jogo. */
const tint = (mode) => { for (const m of ['chaos', 'draft']) document.body.classList.toggle(`is-${m}`, m === mode); };
/** O navegador pode recusar (por exemplo, com o jogo dentro de outra página); aí ele segue sem isso. */
function setHistory(how, state) {
  try { history[how](state, ''); } catch { /* o botão "voltar" só perde o atalho para o menu */ }
}
/** Botão "voltar" do celular: fecha o que estiver por cima ou volta uma tela, em vez de sair do jogo. */
let goingBack = false; // fomos nós que pedimos para voltar, ao abrir o menu
addEventListener('popstate', () => {
  const screen = currentScreen();
  if (screen === 'menu' || history.state?.inside) goingBack = false;
  else if (goingBack || board.interrupted || closeTop()) { goingBack = false; setHistory('pushState', { inside: true }); }
  else {
    if (screen === 'game') leaveMatch();
    $('#modal-result').hidden = true;
    show(parent[screen]);
  }
});
/** Fecha a pergunta, o painel ou a escolha de alvo que estiver aberta. Retorna se havia alguma. */
function closeTop() {
  if (!$('#modal-confirm').hidden) $('#confirm-no').click();
  else if (!$('#modal-effects').hidden) $('#modal-effects').hidden = true;
  else if (!$('#modal-promo').hidden) $('#modal-promo').click(); // tocar fora das peças cancela
  else if (game.targeting) cancelPower();
  else if (smallScreen.matches && focusedPower) focusPower(null);
  else return false;
  return true;
}
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-goto], [data-back]');
  if (!btn) return;
  sfx.click();
  show(btn.dataset.goto ?? parent[currentScreen()]);
});

// ======================================================
// Partículas douradas do fundo
// ======================================================
(function motes() {
  const cv = $('#motes'), cx = cv.getContext('2d');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const dpr = Math.min(devicePixelRatio, 2); // telas de celular chegam a 3, e aqui não faz diferença
  let w = 0, h = 0, dots = [];
  const resize = () => {
    h = cv.height = innerHeight * dpr;
    const width = Math.round(innerWidth * dpr);
    if (width === w) return; // só a altura mudou: a barra do navegador do celular apareceu ou sumiu
    w = cv.width = width;
    dots = Array.from({ length: 46 }, () => ({
      x: Math.random() * w, y: Math.random() * h,
      r: (Math.random() * 1.6 + 0.4) * dpr,
      vy: -(Math.random() * 0.25 + 0.05) * dpr,
      vx: (Math.random() - 0.5) * 0.1 * dpr,
      a: Math.random() * Math.PI * 2,
    }));
  };
  resize();
  addEventListener('resize', resize);
  (function frame() {
    requestAnimationFrame(frame);
    if (TOUCH && document.body.classList.contains('in-game')) return; // escondidas: poupa bateria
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
  })();
})();

// ======================================================
// Poderes: ícones, menu e escolha de partida
// ======================================================
const powerIcon = (p, extra = '') => `<div class="p-icon tier-${p.cost} ${extra}" title="${p.name}">${p.icon}</div>`;
/** Verde para efeito positivo, vermelho para negativo. */
const signClass = (effect) => (effect.good ? 'is-good' : 'is-bad');
const effectIcon = (effect) => `<div class="p-icon ${signClass(effect)}">${getPower(effect.powers[0]).icon}</div>`;
const equippedPowers = () => save.loadout.map(getPower);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const pointsMeter = () => {
  const used = totalCost(save.loadout);
  return Array.from({ length: MAX_POINTS }, (_, i) => `<i class="${i < used ? 'on' : ''}"></i>`).join('');
};

// ---------------- Menu ----------------
const botName = (level) => (level.max ? 'Stockfish 19' : `Bot ${level.name}`);

function renderMenu() {
  const match = savedMatch();
  $('#btn-resume').hidden = !match;
  $('#btn-play').classList.toggle('menu-btn--primary', !match);
  if (match) $('#resume-hint').textContent = `${botName(getLevel(match.level))}${MODES[modeOf(match.state)].tag} · lance ${Math.ceil(match.history.length / 2)}${match.clock ? ` · ${clockText(match.clock.left[match.player])}` : ''}`;
  const eq = equippedPowers();
  $('#menu-loadout').innerHTML = eq.map((p) => powerIcon(p)).join('');
  $('#menu-loadout-hint').textContent = eq.length ? plural(eq.length, 'poder equipado', 'poderes equipados') : 'Equipe seus poderes';
}

// ---------------- Nova partida, passo 1: o adversário ----------------
function renderLevels() {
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
}
$('#levels').addEventListener('click', (e) => {
  const b = e.target.closest('[data-level]');
  if (!b) return;
  sfx.click();
  save.level = b.dataset.level; persist(); show('match');
});

// ---------------- Nova partida, passo 2: modo, tempo e o resto ----------------
$('#time-picker').innerHTML = TIMES.map((n) => `
  <button class="choice choice--time" data-minutes="${n}" role="radio">
    <strong>${n || '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 12c-2-2.7-3.4-4-5.4-4a4 4 0 0 0 0 8c2 0 3.4-1.3 5.4-4s3.4-4 5.4-4a4 4 0 0 1 0 8c-2 0-3.4-1.3-5.4-4z"/></svg>'}</strong>
    <span>${n ? (n === 1 ? 'minuto' : 'minutos') : 'Sem tempo'}</span>
  </button>`).join('');
function renderMatchSetup() {
  const mark = (box, isOn) => $$(`${box} button`).forEach((b) => { b.classList.toggle('is-selected', isOn(b.dataset)); b.setAttribute('aria-checked', isOn(b.dataset)); });
  tint(save.mode);
  $('#match-rival').textContent = `Contra o ${botName(getLevel(save.level))}`;
  mark('#mode-picker', (d) => d.mode === save.mode);
  mark('#time-picker', (d) => +d.minutes === save.minutes);
  mark('#color-picker', (d) => d.color === save.color);
  mark('#bot-powers-picker', (d) => (d.bot === 'on') === save.botPowers);
  $('#mode-note').textContent = MODES[save.mode].rule;
  $('#time-note').textContent = save.minutes
    ? `${plural(save.minutes, 'minuto', 'minutos')} para cada lado. Quem ficar sem tempo perde.`
    : 'Sem relógio: pense o quanto quiser.';
  $('#setup-loadout').innerHTML = equippedPowers().map((p) => powerIcon(p)).join('') || '<span class="mini-loadout__empty">Nenhum</span>';
}
$('#time-picker').addEventListener('click', (e) => {
  const b = e.target.closest('[data-minutes]');
  if (!b) return;
  sfx.click();
  save.minutes = +b.dataset.minutes; persist(); renderMatchSetup();
});
$('#color-picker').addEventListener('click', (e) => {
  const b = e.target.closest('[data-color]');
  if (!b) return;
  sfx.click();
  save.color = b.dataset.color; persist(); renderMatchSetup();
});

$('#bot-powers-picker').addEventListener('click', (e) => {
  const b = e.target.closest('[data-bot]');
  if (!b) return;
  sfx.click();
  save.botPowers = b.dataset.bot === 'on'; persist(); renderMatchSetup();
});
$('#mode-picker').addEventListener('click', (e) => {
  const b = e.target.closest('[data-mode]');
  if (!b) return;
  save.mode = b.dataset.mode; persist(); renderMatchSetup();
  if (save.mode === 'classic') sfx.click(); else sfx.power();
});

// ---------------- Lista de efeitos ----------------
/** Todos os efeitos do jogo, separados em positivos e negativos. */
for (const good of [true, false]) {
  $(good ? '#effects-good' : '#effects-bad').innerHTML = EFFECTS.filter((e) => e.good === good).map((e) => `
    <li>${effectIcon(e)}<p><strong>${e.name}</strong>${!e.drawn ? '<em>só no Clássico</em>' : e.rare ? '<em>raro</em>' : ''}${e.text}</p></li>`).join('');
}
for (const id of ['#btn-effects', '#chaos-tag', '#luck']) $(id).addEventListener('click', () => { sfx.click(); $('#modal-effects').hidden = false; });
$('#modal-effects').addEventListener('click', (e) => {
  if (e.target.closest('[data-close-effects]') || e.target === e.currentTarget) e.currentTarget.hidden = true;
});

// ---------------- Inventário ----------------
let focusedPower = null;
const turnTag = (p) => (p.free ? '<span class="turn-tag turn-tag--free">Livre</span>' : '<span class="turn-tag">Gasta turno</span>');
const costTag = (p) => `<span class="cost">${plural(p.cost, 'ponto', 'pontos')}</span>`;
/** O efeito que o poder deixa é positivo ou negativo? Nada, se ele for só um lance especial. */
function signTag(p) {
  const effect = effectOf(p.id);
  return effect ? `<span class="sign-tag ${signClass(effect)}">Efeito ${effect.good ? 'positivo' : 'negativo'}</span>` : '';
}

/** Mostra o detalhe de um poder; null fecha. Em telas pequenas ele abre por cima da lista. */
function focusPower(id) {
  focusedPower = id;
  $('#power-detail').classList.toggle('is-open', !!id);
  renderInventory();
}

function renderInventory() {
  const left = MAX_POINTS - totalCost(save.loadout);
  $('#points-left').textContent = left;
  $('#points-meter').innerHTML = pointsMeter();
  $('#loadout').innerHTML = equippedPowers().map((p) => `
    <button class="chip tier-${p.cost}" data-unequip="${p.id}" title="Remover ${p.name}">
      ${powerIcon(p)}<span>${p.name}</span><b>✕</b>
    </button>`).join('') || '<p class="loadout__empty">Nenhum poder equipado ainda.</p>';

  $('#power-grid').innerHTML = POWERS.map((p, i) => {
    const heading = p.cost === POWERS[i - 1]?.cost ? '' : `<h3 class="power-grid__head eyebrow">${plural(p.cost, 'ponto', 'pontos')}</h3>`;
    const equipped = save.loadout.includes(p.id);
    const cls = [equipped && 'is-equipped', !equipped && p.cost > left && 'is-pricey', focusedPower === p.id && 'is-focused'].filter(Boolean).join(' ');
    return `${heading}<button class="power-card tier-${p.cost} ${cls}" data-power="${p.id}">
      <span class="power-card__cost">${p.cost}</span>
      ${powerIcon(p)}
      <span class="power-card__name">${p.name}</span>
      ${turnTag(p)}
    </button>`;
  }).join('');

  const p = getPower(focusedPower);
  const det = $('#power-detail');
  if (!p) {
    // em tela pequena o conteúdo fica até o painel terminar de descer
    if (!smallScreen.matches) det.innerHTML = '<p class="power-detail__empty">Selecione um poder<br>para ver seus segredos.</p>';
    return;
  }
  const equipped = save.loadout.includes(p.id);
  det.innerHTML = `
    <button class="sheet-close" data-close-detail aria-label="Fechar">✕</button>
    ${powerIcon(p, 'p-icon--lg')}
    <h3>${p.name}</h3>
    <div class="power-detail__tags">${costTag(p)}${turnTag(p)}${signTag(p)}</div>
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
// girar o tablet ou esticar a janela muda o jeito de mostrar o detalhe
smallScreen.addEventListener('change', () => { if ($('#screen-inventory').classList.contains('is-active')) renderInventory(); });
$('#screen-inventory').addEventListener('click', (e) => {
  const card = e.target.closest('[data-power]');
  const un = e.target.closest('[data-unequip]');
  const tog = e.target.closest('[data-toggle-equip]');
  if (e.target.closest('[data-close-detail]')) focusPower(null);
  if (card) {
    // o segundo clique no mesmo poder equipa ou remove
    if (focusedPower === card.dataset.power) toggleEquip(focusedPower);
    else { sfx.click(); focusPower(card.dataset.power); }
  }
  if (un) toggleEquip(un.dataset.unequip);
  if (tog) {
    toggleEquip(tog.dataset.toggleEquip);
    if (smallScreen.matches) focusPower(null);
  }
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
let toastTimer, explaining = false; // explaining: o aviso na tela é a explicação de uma peça
function toast(msg, ms = 2600) {
  const t = $('#toast');
  explaining = false;
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), ms);
}
/** A explicação de uma peça some quando você clica em outra ou faz o seu lance. */
const stopExplaining = () => { if (explaining) $('#toast').classList.remove('on'); };
function confirmBox(title, text, { danger = true } = {}) {
  return new Promise((resolve) => {
    $('#confirm-title').textContent = title;
    $('#confirm-text').textContent = text;
    $('#confirm-yes').classList.toggle('cta--danger', danger);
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
  clock: null,         // relógio da partida (ver clock.js); null = sem tempo
  targeting: null,     // escolhendo alvo: { id, actions, picks }
  viewPly: null,       // null = posição atual; número = revendo o tabuleiro depois daquele lance
};
const myTurn = () => !game.over && !game.thinking && game.state.turn === game.player;
/** Modo Draft: você precisa escolher um poder antes de jogar? */
const choosing = () => myTurn() && !!game.state.offer?.ids.length;

const board = new Board($('#board'), {
  canInteract: () => myTurn() && !choosing() && game.viewPly === null,
  onBlocked: () => { // clicou revendo: volta ao presente; clicou sem escolher o poder do Draft: chama a atenção para ele
    if (game.viewPly !== null && !game.over) viewTo(Infinity);
    else if (choosing()) nudgeDraft();
  },
  isOwnPiece: (sq) => game.state.board[sqIdx(sq)]?.color === game.player,
  targets: (sq) => legalMoves(game.state, { from: sqIdx(sq) }).map((m) => ({ to: sqName(m.to), capture: m.capSq != null })),
  onMove: (from, to) => playerMove(sqIdx(from), sqIdx(to)),
  onInspect: (sq) => explainEffects(sqIdx(sq)),
  onTarget: (sq) => pickTarget(sqIdx(sq)),
});
applyOptions();

/** O que cada efeito faz com a peça, do mais urgente ao menos. mine: a peça é sua; n: turnos que faltam (você só clica no seu turno). */
const EXPLAIN = {
  frozen: (mine) => `Peça congelada: ela não se move ${mine ? 'neste turno' : 'no próximo turno do bot'}.`,
  bomb: (mine, n) => (mine ? `Há uma bomba neste peão. Ele explode no fim ${n === 1 ? 'deste turno' : `do seu ${n}º turno, contando este`}.`
    : `Há uma bomba neste peão do bot. Ele explode no fim do ${n === 1 ? 'próximo' : `${n}º`} turno dele.`),
  shield: (mine) => (mine ? 'Escudo: o bot não pode capturar esta peça no próximo turno dele.' : 'Escudo: você não pode capturar esta peça neste turno.'),
  trench: (mine, n) => (mine ? 'Trincheira: este peão está protegido, mas preso no lugar.'
    : `Trincheira: você não pode capturar este peão ${n === 1 ? 'neste turno' : `por ${n} turnos, contando este`}. Ele está preso no lugar.`),
  guard: (mine) => (mine ? 'Guarda-Costas: se o bot capturar esta peça, quem cai é o peão encostado nela.' : 'Guarda-Costas: se você capturar esta peça agora, leva só o peão encostado nela.'),
  guardian: () => 'Este peão é o Guarda-Costas de uma peça encostada nele.',
  vengeance: () => 'Vingança: se o bot capturar esta peça, a dele fica congelada.',
  crown: (mine) => `Coroação: ${mine ? 'neste turno' : 'no próximo turno do bot'}, esta peça também anda como dama.`,
  veteran: () => 'Veterano: este peão também captura reto para a frente, e o rei inimigo não pode parar ali.',
  marked: (mine, n) => `Marca do Caçador: esta peça não pode receber Escudo nem Trincheira por ${mine ? plural(n, 'turno seu', 'turnos seus') : plural(n, 'turno do bot', 'turnos do bot')}.`,
};
/** Conta que efeitos há na peça clicada, sua ou do bot: por que ela não se move, quando explode... */
function explainEffects(i) {
  const st = game.state, p = st.board[i];
  stopExplaining();
  if (!p) return;
  const mine = p.color === game.player, loose = mine && p.frozen && legalMoves(st, { from: i }).length > 0; // o gelo derreteu
  const fx = effectsOn(p, i, st).filter((f) => !(loose && f.kind === 'frozen'));
  const text = Object.entries(EXPLAIN).map(([kind, say]) => { const f = fx.find((x) => x.kind === kind); return f && say(mine, f.left); }).filter(Boolean).join(' ');
  if (text) { toast(text, Math.min(7000, 1500 + text.length * 35)); explaining = true; }
}

// ---------------- Desenho ----------------
/** Quantos turnos do adversário de quem usou o poder o efeito ainda dura, e de quem são esses turnos. */
const lasting = (until, st) => ({
  left: Math.ceil((until - st.turnNo + 1) / 2),
  yours: ((until - st.turnNo) % 2 === 0 ? st.turn : other(st.turn)) === game.player,
});

/** Efeitos que aparecem em cima de uma peça. A Vingança do bot é secreta: só a sua é mostrada. */
function effectsOn(p, i, st) {
  const fx = ['shield', 'trench', 'frozen', 'marked', 'bomb'].filter((k) => p[k]).map((k) => ({ kind: k, ...lasting(p[k], st) }));
  for (const g of st.guards) {
    if (g.piece === p.id) fx.push({ kind: 'guard', ...lasting(g.until, st) });
    if (g.pawn === p.id) fx.push({ kind: 'guardian' });
  }
  for (const v of st.vengeances) if (v.piece === p.id && v.color === game.player) fx.push({ kind: 'vengeance', ...lasting(v.until, st) });
  for (const o of st.portals) if (o.squares.includes(i)) fx.push({ kind: 'portal', ...lasting(o.until, st) }); // a peça tapa o contador do portal
  return [...fx, ...['veteran', 'crown'].filter((k) => p[k]).map((kind) => ({ kind }))];
}

function drawState(st, mark) {
  const checked = ['w', 'b'].find((c) => inCheck(st, c)); // uma bomba pode deixar em xeque quem acabou de jogar
  board.setPosition(st.board.flatMap((p, i) => (p ? [{ id: p.id, square: sqName(i), type: p.type, color: p.color, fx: effectsOn(p, i, st) }] : [])), {
    lastMove: mark && { from: sqName(mark.from), to: sqName(mark.to) },
    check: checked && sqName(kingSq(st, checked)),
    things: [
      ...st.walls.map(({ sq, until }) => ({ kind: 'wall', square: sqName(sq), ...lasting(until, st) })),
      ...st.portals.flatMap(({ squares, until }) => squares.map((sq) => ({ kind: 'portal', square: sqName(sq), ...lasting(until, st) }))),
    ],
  });
  renderCaptured(st);
}

function refresh() {
  game.viewPly = null;
  endTargeting();
  drawState(game.state, game.mark);
  renderMoves();
  renderStatus();
  renderLuck();
  renderPowerBar();
  renderBotPowers();
  renderDraft();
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
    renderLuck();
    renderPowerBar();
    renderDraft();
  }
  game.history[Math.max(ply, current)].capture ? sfx.capture() : sfx.move();
}

/** "lance 12" = depois das brancas; "lance 12…" = depois das pretas. */
const plyName = (ply) => (ply ? `lance ${Math.ceil(ply / 2)}${ply % 2 ? '' : '…'}` : 'início');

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

// ---------------- Partida salva ----------------
// O celular costuma descarregar a página quando você troca de aplicativo. Por isso a partida
// é guardada a cada turno, e o menu oferece "Continuar".
const MATCH_KEY = 'xadrez-arcano:partida', MATCH_VERSION = 1;

function savedMatch() {
  const m = load(MATCH_KEY);
  return m?.v === MATCH_VERSION ? m : null;
}
function saveMatch() {
  const { level, player, state, mark, freePower, botPower, clock, history, over } = game;
  store(MATCH_KEY, over ? null : { v: MATCH_VERSION, level: level.id, player, state, mark, freePower, botPower, clock: clock?.save(), history });
}
/** Saindo no meio de um turno: a partida salva é a do último lance, mas o tempo gasto desde então conta. */
function saveClock() {
  const saved = !game.over && game.clock && savedMatch();
  if (saved) store(MATCH_KEY, { ...saved, clock: game.clock.save() });
}

// ---------------- Começo da partida ----------------
function startGame() {
  const level = getLevel(save.level);
  const player = save.color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : save.color;
  const classic = save.mode === 'classic'; // nos outros modos ninguém leva poderes
  const kit = classic ? save.loadout : [];
  const botKit = classic && save.botPowers ? pickBotKit(kit, level) : [];
  const state = { ...newGame({ [player]: kit, [other(player)]: botKit }), chaos: save.mode === 'chaos', draft: save.mode === 'draft' };
  store(MATCH_KEY, null);
  openMatch({
    level, player, state, mark: null, freePower: null, botPower: null, history: [{ state, mark: null }],
    clock: save.minutes ? new Clock(save.minutes) : null,
  });
  if (state.draft) toast(`A primeira escolha de poder vem depois do seu ${DRAFT_TURNS}º lance.`, 4500);
  if (botKit.length) toast(`O bot trouxe ${botKit.map((id) => getPower(id).name).join(', ').replace(/, ([^,]*)$/, ' e $1')}.`, 4500);
}

function resumeGame() {
  const saved = savedMatch();
  if (!saved) { renderMenu(); return; } // ela terminou em outra aba
  const { level, player, state, mark, freePower, botPower, clock, history } = saved;
  // uma partida de antes dos poderes novos não tem todos os campos, e uma do Chaos de antes pode ter poderes
  const full = (st) => ({ ...NO_EFFECTS, ...st, ...(st.chaos && { powers: { w: [], b: [] } }) });
  openMatch({
    level: getLevel(level), player, state: full(state), mark, freePower, botPower,
    clock: clock ? new Clock(clock.minutes, clock.left) : null,
    history: history.map((h) => ({ ...h, state: full(h.state) })),
  });
}

/** Abre a tela de partida, do começo ou de onde parou. */
async function openMatch(match) {
  Object.assign(game, match, { over: false, thinking: false, targeting: null, viewPly: null });
  const token = ++game.token, { level, player, state } = game;

  $('#bot-name').textContent = botName(level);
  $('#bot-sub').innerHTML = `<i>${level.name} · </i>${level.elo}`;
  $('#bot-avatar').innerHTML = `<img src="${pieceUrl('b', level.piece)}" alt="">`;
  $('#you-sub').textContent = player === 'w' ? 'Brancas' : 'Pretas';
  $('#thinking').classList.remove('on');
  $('#modal-result').hidden = true;

  board.setPosition([]); // limpa para as peças "nascerem"
  board.setOrientation(player);
  setDrawing(false);
  draftFocus = null;
  show('game');
  refresh();
  $$('.clock').forEach((el) => { el.hidden = !game.clock; });
  warned = !!game.clock?.isLow(player);
  syncClock();
  sfx.start();

  try {
    await bot.prepare(level, state.chaos || state.draft || state.powers[other(player)].length > 0);
  } catch {
    if (token === game.token) engineFailed();
    return;
  }
  if (token === game.token && state.turn !== player) botTurn();
}

function engineFailed() {
  game.over = true;
  game.thinking = false;
  syncClock();
  $('#thinking').classList.remove('on');
  refresh();
  setStatus('Stockfish não carregou');
  toast('Não foi possível iniciar o Stockfish. Recarregue a página.', 6000);
}

// ---------------- Relógio ----------------
// Só anda com a partida na tela, e só depois que cada lado fez o seu primeiro lance.
let clockTimer = null, warned = false; // warned: o aviso de pouco tempo já tocou
function syncClock() {
  const { clock, state, player } = game;
  const on = !!clock && !game.over && !document.hidden && game.history.length > 2
    && (state.turn === player || game.thinking); // o do bot espera o Stockfish carregar
  clock?.run(on ? state.turn : null);
  clearInterval(clockTimer);
  if (on) clockTimer = setInterval(tick, 100);
  drawClock();
}
function drawClock() {
  const { clock, player } = game;
  if (!clock) return;
  for (const [id, color] of [['#clock-top', other(player)], ['#clock-bottom', player]]) {
    const el = $(id), text = clockText(clock.read(color));
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('is-on', clock.running === color);
    el.classList.toggle('is-low', clock.isLow(color));
  }
}
function tick() {
  if (outOfTime()) return;
  drawClock();
  if (!warned && game.state.turn === game.player && game.clock.isLow(game.player)) { warned = true; sfx.low(); }
}
/** Acabou o tempo de quem está na vez? Se sim, encerra a partida. */
function outOfTime() {
  const { clock, state, player } = game;
  if (game.over || !clock || clock.read(state.turn) > 0) return false;
  const mine = state.turn === player;
  while (closeTop()); // uma escolha que ficou aberta não vale mais
  if (game.thinking) bot.stop();
  setThinking(false);
  if (!canStillMate(state, other(state.turn))) { // regra da FIDE
    endGame('draw', 'Empate', `${mine ? 'Seu tempo acabou, mas o bot não tem' : 'O tempo do bot acabou, mas você não tem'} peças para dar xeque-mate. Pela regra oficial, é empate.`);
  } else if (mine) endGame('lose', 'Derrota', 'Seu tempo acabou.');
  else endGame('win', 'Vitória', `O tempo do bot acabou. Você venceu o nível ${game.level.name}.`);
  refresh();
  saveMatch(); // acabou: não fica nada para continuar
  return true;
}
document.addEventListener('visibilitychange', () => { syncClock(); if (document.hidden) saveClock(); });

// ---------------- Lances ----------------
/** Registra o fim de um turno (lance normal ou poder que gasta turno). */
function commitTurn(state, { mark, label, power = null, note = '', capture = false }) {
  if (outOfTime()) return;
  // no fim de cada turno, menos no que termina a partida: a sorte do Chaos, ou a escolha do Draft se chegou a hora
  if ((state.chaos || state.offer) && !gameResult(state, [...game.history.map((h) => h.state), state])) state = state.chaos ? stir(state) : deal(state);
  const news = happenings(state), boom = news.some((n) => n.boom), luck = news.find((n) => n.effect)?.effect;
  game.state = state;
  game.mark = mark;
  game.freePower = null;
  if (state.turn !== game.player) game.botPower = null; // você já respondeu ao poder do bot
  game.history.push({ state, mark, label, power, note: [note, ...news.filter((n) => !n.effect).map((n) => n.text)].filter(Boolean).join(' · '), capture: capture || boom });
  refresh();
  stopExplaining();
  const alerts = news.filter((n) => !n.effect || !n.square); // o que a sorte deu aparece escrito em cima da peça
  if (alerts.length) toast(alerts.map((n) => n.text).join(' '), 5000);
  for (const { square, boom: burst, effect } of news) {
    if (!square) continue;
    const look = effect ? (effect.good ? 'good' : 'bad') : burst ? 'boom' : '';
    board.pulse([square], look);
    if (effect) board.float(square, effect.short ?? effect.name, look);
  }
  if (boom) sfx.boom();
  else if (inCheck(state)) sfx.check();
  else if (capture) sfx.capture();
  else if (power && !getPower(power).free) sfx.power();
  else sfx.move();
  if (luck) sfx.luck(luck.good);
  if (state.turn === game.player && state.offer) sfx.draft();
  checkGameOver();
  syncClock();
  saveMatch();
}

const PIECE_NAME = { p: 'peão', n: 'cavalo', b: 'bispo', r: 'torre', q: 'dama' };
/** O que a sorte deu no modo Chaos. Da Vingança do bot só se sabe que existe, não em que peça. */
function luckNews(st, { effect: id, color, sq }) {
  const effect = getEffect(id), mine = color === game.player, { type } = st.board[sq], she = type === 'r' || type === 'q';
  if (id === 'vengeance' && !mine) return { text: 'Uma peça do bot ganhou Vingança secreta.', square: null, effect };
  const who = mine ? `${she ? 'Sua' : 'Seu'} ${PIECE_NAME[type]} de ${sqName(sq)}` : `${she ? 'A' : 'O'} ${PIECE_NAME[type]} do bot em ${sqName(sq)}`;
  return { text: `${who} ${effect.got.replace('@', she ? 'a' : 'o')}.`, square: sqName(sq), effect };
}

/** O que aconteceu sozinho no turno que terminou: [{ text, square, boom, effect }]. effect: sorteado no modo Chaos. */
function happenings(st) {
  return st.events.flatMap((event) => {
    const { power, color, id, sq, safe } = event;
    if (power === 'chaos') return [luckNews(st, event)];
    const i = sq ?? st.board.findIndex((p) => p?.id === id);
    if (i < 0) return []; // a peça nem está mais no tabuleiro
    const mine = color === game.player, where = sqName(i);
    let text;
    if (power === 'guardacostas') {
      text = mine ? `Guarda-Costas: o peão caiu no lugar da sua peça, que foi para ${where}.` : `Guarda-Costas: você levou só o peão, e a peça escapou para ${where}.`;
    } else if (power === 'vinganca') {
      text = mine ? `Vingança: a peça que capturou a sua ficou congelada em ${where}.` : `Era a peça da Vingança! A sua, em ${where}, fica congelada no seu próximo turno.`;
    } else if (safe) text = `A bomba explodiu, mas a proteção salvou o peão de ${where}.`;
    else {
      text = `A bomba explodiu: ${mine ? 'você' : 'o bot'} perdeu o peão de ${where}.`;
      if (inCheck(st, color)) text += mine ? ' Seu rei ficou em xeque, e você responde no seu turno.' : ' O rei dele ficou em xeque, e ele responde no turno dele.';
    }
    return [{ text, square: where, boom: power === 'bomba' }];
  });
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
  syncClock();
}

async function botTurn() {
  const { token, clock } = game;
  let { state } = game;
  const stale = () => token !== game.token || game.over;
  setThinking(true);
  renderStatus();
  renderPowerBar();

  const timeLeft = () => clock?.read(state.turn), hurry = (ms) => Math.min(ms, turnBudget(timeLeft()));
  if (state.offer?.ids.length) { // modo Draft: primeiro ele escolhe o poder
    const id = await bot.draft(state, timeLeft());
    if (stale()) return;
    state = game.state = pick(state, id);
    callOut(getPower(id), 'O bot escolheu');
    renderBotPowers();
    saveMatch();
    await pause(hurry(1300)); // tempo de ver a escolha
    if (stale()) return;
  }
  const t0 = performance.now(), left = timeLeft();
  const plan = await bot.choose(state, game.history.map((h) => h.state), left);
  await pause(hurry(450) - (performance.now() - t0)); // para o lance do bot não parecer instantâneo
  if (stale()) return;

  if (plan.power) {
    const { id, path } = plan.power;
    const action = powerActions(state, id).find((a) => String(a.path) === String(path));
    game.botPower = { id, where: getPower(id).secret ? 'alvo secreto' : pathText(path) };
    announcePower(id, path);
    if (!getPower(id).free) setThinking(false);
    if (applyPower(id, action, benefit(plan))) return;
    await pause(hurry(1500)); // tempo de ver o poder antes do lance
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

/** Faixa sobre o tabuleiro: "O bot usou ...", "O bot escolheu ...". */
let callTimer;
function callOut(p, text) {
  const el = $('#power-call');
  el.className = `power-call tier-${p.cost} on`;
  el.innerHTML = `<div class="p-icon">${p.icon}</div><span>${text}<strong>${p.name}</strong></span>`;
  clearTimeout(callTimer);
  callTimer = setTimeout(() => el.classList.remove('on'), 2200);
}
function announcePower(id, path) {
  const p = getPower(id);
  callOut(p, 'O bot usou');
  if (!p.secret) board.pulse(path.filter((x) => typeof x === 'number').map(sqName));
}

// ---------------- Modo Draft: escolher um poder ----------------
let draftFocus = null; // telas pequenas: o primeiro toque explica o poder, o segundo escolhe
function renderDraft() {
  const box = $('#draft'), { offer } = game.state;
  box.hidden = !choosing() || game.viewPly !== null; // revendo lances, os painéis voltam a aparecer
  if (box.hidden) return;
  const lost = offer.lost ? `Você não usou ${getPower(offer.lost).name} e perdeu esse poder.` : '';
  $('#draft-note').textContent = lost || `Vale pelos seus próximos ${DRAFT_TURNS} lances, contando este.`;
  $('#draft-options').innerHTML = offer.ids.map(getPower).map((p) => `
    <button class="draft-card tier-${p.cost} ${p.id === draftFocus ? 'is-focused' : ''}" data-draft="${p.id}">
      <span class="p-icon">${p.icon}</span>
      <span class="draft-card__name">${p.name}</span>
      ${turnTag(p)}
      <small>${p.desc}</small>
    </button>`).join('');
  $('#draft-desc').textContent = draftFocus ? getPower(draftFocus).desc : `${lost} Toque num poder para ver o que ele faz.`.trim();
}
/** Chama a atenção para a escolha: sem ela, não dá para jogar. */
function nudgeDraft() {
  $('#draft').animate([0, -6, 6, -3, 0].map((x) => ({ transform: `translateX(${x}px)` })), 260);
}
$('#draft-options').addEventListener('click', (e) => {
  const id = e.target.closest('[data-draft]')?.dataset.draft;
  if (!id || !choosing()) return;
  if (smallScreen.matches && draftFocus !== id) { draftFocus = id; sfx.click(); renderDraft(); return; }
  draftFocus = null;
  game.state = pick(game.state, id);
  refresh();
  sfx.power();
  saveMatch(); // sair e voltar não sorteia de novo
});

// ---------------- Usar poderes ----------------
async function activatePower(id) {
  if (game.targeting?.id === id) { cancelPower(); return; }
  if (game.over) return;
  const status = game.thinking ? { ok: false, reason: 'Espere a sua vez.' } : powerStatus(game.state, game.player, id);
  if (!status.ok) {
    toast(`${getPower(id).name}: ${status.reason}`);
    renderPowerHint(id); // no toque, é assim que se lê o que o poder faz
    return;
  }
  if (game.viewPly !== null) viewTo(Infinity);
  sfx.click();
  setDrawing(false);
  if (!status.actions[0].path.length) { // nada para escolher: pergunta antes, para um toque sem querer não gastar o poder
    const st = game.state, p = getPower(id);
    if (await confirmBox(`Usar ${p.name}?`, p.desc, { danger: false }) && game.state === st && !game.over) executePower(id, status.actions[0]);
    return;
  }
  $('.board-wrap').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); // celular baixo: o alvo está no tabuleiro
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
  const p = getPower(id), hidden = p.secret && game.state.turn !== game.player;
  const note = [p.name, hidden ? 'alvo secreto' : pathText(action.path)].filter(Boolean).join(': ') + extra;
  if (p.free) {
    // não gasta turno: aplica o efeito e espera o lance normal
    game.state = action.state;
    game.freePower = { id, note };
    refresh();
    sfx.power();
    // o do bot só é salvo com o lance que ele já escolheu para jogar em seguida
    if (game.state.turn === game.player) saveMatch();
    return false;
  }
  const lost = (st) => st.captured.w.length + st.captured.b.length;
  commitTurn(action.state, { mark: action.mark, label: p.name, power: id, note, capture: lost(action.state) > lost(game.state) });
  return true;
}
function executePower(id, action) {
  if (applyPower(id, action)) { if (!game.over) botTurn(); }
  else if (id === 'coroacao') board.select(sqName(action.path[0])); // já mostra aonde ela vai como dama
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
  const { power } = game.history.at(-1), by = power && !getPower(power).free ? ` com ${getPower(power).name}` : ''; // mate dado por um poder
  if (result !== 'checkmate') endGame('draw', 'Empate', DRAW_TEXT[result]);
  else if (game.state.turn !== game.player) endGame('win', 'Vitória', `Xeque-mate${by}! Você venceu o nível ${game.level.name}.`);
  else endGame('lose', 'Derrota', `Xeque-mate${by}. O bot encontrou o caminho até seu rei.`);
}
/** Encerra a partida; o resultado aparece logo depois, para dar tempo de ver o último lance. */
function endGame(...args) {
  game.over = true;
  syncClock();
  renderStatus();
  renderPowerBar();
  renderDraft();
  const token = game.token;
  setTimeout(() => { if (token === game.token) showResult(...args); }, 700);
}

function showResult(kind, title, text) {
  const crestPiece = kind === 'win' ? pieceUrl(game.player, 'k') : kind === 'lose' ? pieceUrl(other(game.player), 'k') : pieceUrl('w', 'p');
  $('#result-crest').innerHTML = `<img src="${crestPiece}" alt="">`;
  $('#result-eyebrow').textContent = `${game.level.name}${MODES[modeOf(game.state)].tag}${game.clock ? ` · ${game.clock.minutes} min` : ''} · ${plural(Math.ceil((game.history.length - 1) / 2), 'lance', 'lances')}`;
  const t = $('#result-title');
  t.textContent = title;
  t.className = 'result-title ' + (kind === 'win' ? 'win' : '');
  $('#result-text').textContent = text;
  $('#modal-result').hidden = false;
  kind === 'win' ? sfx.win() : kind === 'lose' ? sfx.lose() : sfx.click();
}

// ---------------- Painéis ----------------
function renderStatus() {
  const check = myTurn() && inCheck(game.state);
  setStatus(game.over ? 'Partida encerrada'
    : game.thinking ? 'O bot está pensando…'
      : !myTurn() ? 'Vez do bot'
        : choosing() ? 'Escolha um poder'
        : check ? 'Você está em xeque!'
          : game.freePower ? 'Agora faça seu lance' : 'Sua vez', check);
}
/** O texto aparece no painel e, em telas pequenas, na sua barra (que também avisa quando você está revendo). */
function setStatus(text, warn = false) {
  for (const s of $$('.status')) {
    const reviewing = game.viewPly !== null && s.classList.contains('status--mini');
    s.textContent = reviewing ? `Revendo: ${plyName(game.viewPly)}` : text;
    s.classList.toggle('warn', warn && !reviewing);
  }
}

/** Modo Chaos: o que a sorte deu no fim do turno que levou a este estado. */
const luckOf = (st) => happenings(st).filter((n) => n.effect);
/** As duas últimas surpresas, a do seu turno e a do turno do bot. A mais nova fica embaixo. */
function renderLuck() {
  const ply = game.viewPly ?? game.history.length - 1;
  const last = game.history.slice(Math.max(1, ply - 1), ply + 1).flatMap((h) => luckOf(h.state));
  $('#luck').innerHTML = last.map((n) => `<li>${effectIcon(n.effect)}<span>${n.text}</span></li>`).join('') || '<li>Depois de cada turno, uma surpresa.</li>';
}
/** Em telas pequenas, elas ocupam o lugar dos poderes, que o Chaos não tem. */
const placeLuck = () => $(smallScreen.matches ? '.panel--powers' : '.panel--status').append($('#luck'));
smallScreen.addEventListener('change', placeLuck);
placeLuck();

function renderMoves() {
  const len = game.history.length - 1;
  const ol = $('#moves');
  const reviewing = game.viewPly !== null;
  const current = game.viewPly ?? len; // lance destacado
  const cell = (ply) => {
    const h = game.history[ply];
    if (!h) return '<span class="m"></span>';
    const p = h.power && getPower(h.power), title = [h.note, ...luckOf(h.state).map((n) => n.text)].filter(Boolean).join(' · ');
    return `<span class="m${ply === current ? ' current' : ''}${p ? ' m--power' : ''}" data-ply="${ply}" title="${title}">${p ? p.icon : ''}<span>${h.label}</span></span>`;
  };
  let html = '';
  for (let ply = 1; ply <= len; ply += 2) html += `<li><span class="n">${(ply + 1) / 2}.</span>${cell(ply)}${cell(ply + 1)}</li>`;
  ol.innerHTML = html;
  scrollMoves();

  // aviso "revendo" + botões de navegação
  $('#review-tag').hidden = !reviewing;
  $('#review-ply').textContent = plyName(current);
  board.el.classList.toggle('reviewing', reviewing);
  $$('#nav-bar button').forEach((b) => {
    const back = b.dataset.nav === 'start' || b.dataset.nav === 'prev';
    b.disabled = back ? current === 0 : current === len;
  });
}

/** Deixa à vista o lance destacado: a lista rola para baixo ou, em telas pequenas, para o lado. */
function scrollMoves() {
  const ol = $('#moves');
  if (game.viewPly === 0) ol.scrollTop = ol.scrollLeft = 0;
  else if (game.viewPly !== null) ol.querySelector('.current').scrollIntoView({ block: 'nearest', inline: 'center' });
  else { ol.scrollTop = ol.scrollHeight; ol.scrollLeft = ol.scrollWidth; }
}
addEventListener('resize', scrollMoves); // girar o celular muda a largura da lista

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
  if (game.state.draft && !mine.length) $('#power-bar').innerHTML = '<p class="power-slot">Nenhum poder agora</p>';
  else $('#power-bar').innerHTML = mine.map(({ id, used }) => {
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
  const st = game.state, foe = other(game.player), locked = lockedTurns(st, foe);
  const banned = st.bans.some((b) => b.color === foe);
  // Vingança ativa: o segredo é a peça, não o prazo. A do modo Chaos aparece mesmo que ele não tenha esse poder
  const secret = Math.max(0, ...st.vengeances.filter((v) => v.color === foe).map((v) => lasting(v.until, st).left));
  const kit = st.powers[foe].map(({ id, used }) => ({ ...getPower(id), used, left: used && getPower(id).secret ? secret : 0 }));
  if (secret && !kit.some((p) => p.left)) kit.push({ ...getPower('vinganca'), left: secret, foe: 'Ele tem uma peça marcada em segredo. Se você a capturar, a sua peça fica congelada no seu turno seguinte.' });
  $('#bot-powers').innerHTML = kit.map((p) => {
    const when = p.left ? `Em ação por mais ${plural(p.left, 'turno seu', 'turnos seus')}` : p.used ? 'Já usado'
      : locked > 0 ? `Liberado no ${LOCKED_TURNS + 1}º turno dele` : banned ? 'Proibido até o fim do turno dele'
        : picksNext(st, foe) ? 'Será trocado no próximo turno dele' : st.draft ? `Vale por mais ${plural(turnsLeft(st, foe), 'turno dele', 'turnos dele')}` : 'Pode ser usado a qualquer momento';
    return `<button class="foe-power ${p.left ? '' : p.used ? 'is-used' : locked > 0 || banned ? 'is-locked' : ''}" aria-label="${p.name}: ${p.foe} ${when}.">
      <span class="p-icon tier-${p.cost}">${p.icon}</span>${p.left ? `<b class="fx-badge fx-badge--vengeance">${p.left}</b>` : ''}
      <span class="foe-power__tip tier-${p.cost}"><strong>${p.name}</strong><em>${when}</em>${p.foe}</span>
    </button>`;
  }).join('');
}

/** O que acabou de acontecer: o poder que o bot usou e os efeitos que agiram sozinhos. O sorteio do Chaos tem um lugar só dele. */
function latestNews() {
  const { botPower } = game, p = botPower && getPower(botPower.id), acted = happenings(game.state).filter((n) => !n.effect);
  return [p && `O bot usou ${p.name}${botPower.where && ` (${botPower.where})`}. ${p.foe}`, ...acted.map((n) => n.text)].filter(Boolean).join(' ');
}

/** Modo Draft: até quando vale o poder que você tem e quando vem a próxima escolha. */
function draftHint(st) {
  const left = turnsLeft(st, game.player), [slot] = st.powers[game.player];
  if (picksNext(st, game.player)) return 'No seu próximo lance, você escolhe um poder novo.';
  if (slot && !slot.used) return left === 1 ? 'Último lance para usar este poder.' : `Você tem ${left} lances para usar este poder, contando ${st.turn === game.player ? 'este' : 'o próximo'}.`;
  return `${st.turnsDone[game.player] < DRAFT_TURNS ? 'Primeira' : 'Próxima'} escolha de poder ${left === 1 ? 'depois de mais 1 lance seu' : `depois de mais ${left} lances seus`}.`;
}

/** Linha de ajuda embaixo dos poderes; hoverId = poder com o mouse em cima. */
function renderPowerHint(hoverId = null) {
  const box = $('#power-hint'), t = game.targeting, seen = game.history[game.viewPly], news = game.over ? '' : latestNews();
  const locked = lockedTurns(game.state, game.player);
  let quiet = false; // nada importante a dizer
  $('#power-cancel').hidden = !t;
  box.classList.toggle('is-active', !!t);
  if (t) {
    const p = getPower(t.id);
    box.innerHTML = `${p.steps[t.picks.length]}.${t.picks.length ? '' : `<small>${p.desc}</small>`}`;
  } else if (hoverId) box.textContent = getPower(hoverId).desc;
  else if (board.drawing) box.textContent = 'Toque numa casa para pintar ou arraste para fazer uma seta. Para voltar a jogar, toque em Marcar.';
  else if (seen?.note) box.textContent = seen.note;
  else if (news && !seen) box.textContent = news;
  else if (game.freePower && myTurn() && !seen) box.textContent = 'Poder ativado. Agora faça seu lance.';
  else {
    quiet = true;
    box.textContent = seen && !game.over ? `Você está revendo a partida. ${TOUCH ? 'Toque' : 'Clique'} no tabuleiro para voltar à posição atual.`
      : game.state.draft ? draftHint(game.state)
      : !game.state.powers[game.player].length ? 'Nenhum poder equipado nesta partida.'
        : locked > 0 ? `Liberados no seu ${LOCKED_TURNS + 1}º turno (${locked === 1 ? 'falta' : 'faltam'} ${locked}).`
          : 'Um poder por turno, cada um uma vez por partida.';
  }
  box.classList.toggle('is-quiet', quiet);
}
$('#power-bar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-use-power]');
  if (b) activatePower(b.dataset.usePower);
});
if (!TOUCH) {
  $('#power-bar').addEventListener('mouseover', (e) => renderPowerHint(e.target.closest('[data-use-power]')?.dataset.usePower));
  $('#power-bar').addEventListener('mouseleave', () => renderPowerHint());
} else {
  // tocar num poder do bot abre a explicação dele; tocar de novo, ou em outro lugar, fecha
  const openTip = (tip) => $$('.foe-power').forEach((b) => b.classList.toggle('is-open', b === tip));
  $('#bot-powers').addEventListener('click', (e) => {
    const tapped = e.target.closest('.foe-power');
    openTip(tapped?.classList.contains('is-open') ? null : tapped);
  });
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.foe-power')) openTip(null); });
}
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
/** Liga ou desliga o modo "marcar" (casas e setas com o dedo). */
function setDrawing(on) {
  board.setDrawing(on);
  $('#btn-draw').classList.toggle('is-on', on);
  $('#btn-draw').setAttribute('aria-pressed', on);
  renderPowerHint();
}
$('#btn-draw').addEventListener('click', () => {
  sfx.click();
  if (game.targeting) cancelPower();
  setDrawing(!board.drawing);
});
$('#btn-resume').addEventListener('click', () => resumeGame());
$('#start-game').addEventListener('click', async () => {
  const old = savedMatch();
  if (old && !(await confirmBox('Começar outra partida?', `A partida em andamento contra o ${botName(getLevel(old.level))} será perdida.`))) return;
  startGame();
});
$('#btn-flip').addEventListener('click', () => { sfx.click(); board.setOrientation(board.orientation === 'w' ? 'b' : 'w'); });
$('#btn-resign').addEventListener('click', async () => {
  if (game.over) return;
  if (!(await confirmBox('Desistir da partida?', 'O bot será declarado vencedor.'))) return;
  leaveMatch();
  saveMatch(); // acabou: não fica nada para continuar
  refresh();
  showResult('lose', 'Derrota', 'Você desistiu da partida.');
});
// sair não perde a partida: ela continua salva e aparece em "Continuar"
$('#btn-menu').addEventListener('click', () => { sfx.click(); leaveMatch(); show('menu'); });
function leaveMatch() {
  saveClock();
  game.over = true;
  game.token++;
  if (game.thinking) bot.stop();
  setThinking(false);
}
$('#btn-rematch').addEventListener('click', () => startGame());
$('#btn-review').addEventListener('click', () => { $('#modal-result').hidden = true; });
$('#btn-result-menu').addEventListener('click', () => { $('#modal-result').hidden = true; show('menu'); });

// Começa a carregar o Stockfish em segundo plano já no menu
setTimeout(() => bot.warmUp(), 300);
setHistory('replaceState', null); // recarregou a página fora do menu: começa do zero
show('menu');
