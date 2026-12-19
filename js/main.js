import { Bot } from './bot.js';
import { MATE } from './engine.js';
import { Board, pieceUrl } from './board.js';
import { LEVELS, getLevel } from './levels.js';
import { POWERS, MAX_POINTS, getPower, totalCost } from './powers.js';
import { powerStatus, lockedTurns, LOCKED_TURNS } from './power-rules.js';
import { EFFECTS, getEffect, effectOf } from './effects.js';
import { pick, turnsLeft, picksNext } from './draft.js';
import { findPower, findMove, closeTurn } from './turns.js';
import { CODE_LENGTH, newCode, cleanCode } from './rooms.js';
import { Clock, TIMES, clockText, turnBudget } from './clock.js';
import { pickBotKit } from './power-values.js';
import {
  newGame, legalMoves, play, toSan, inCheck, kingSq, gameResult, canStillMate, sqName, sqIdx, other, onEdge, DRAFT_TURNS, ICE_TURNS,
} from './rules.js';
import { sfx, setSound } from './sound.js';
import { load, store } from './store.js';
import { duel, duelOpen, skipDuel, draftCard, flyCard, callOut, hushCalls } from './scenes.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const TOUCH = matchMedia('(hover: none)').matches; // celular ou tablet: não existe "passar o mouse"
const smallScreen = matchMedia('(max-width: 980px), (max-height: 560px)'); // mesma condição do style.css

// ======================================================
// Dados salvos no navegador (localStorage)
// ======================================================
const SAVE_KEY = 'xadrez-arcano:v1';
const defaults = {
  name: null, // como a pessoa se chama; null = ainda não perguntamos, '' = prefere sem nome
  level: 'clube',
  color: 'w',
  loadout: [], // ids dos poderes equipados
  botPowers: true, // o bot joga com 3 poderes?
  mode: 'classic', // ou 'chaos' (ver chaos.js) ou 'draft' (ver draft.js)
  minutes: 0, // tempo de cada lado no relógio; 0 = sem tempo (ver clock.js)
  local: { mode: 'classic', minutes: 0, names: { w: null, b: '' }, kits: { w: [], b: [] } }, // a partida de dois no mesmo aparelho
  sound: true,
  hints: true,
  coords: true,
  theme: 'marfim',
};
const save = Object.assign({}, defaults, load(SAVE_KEY));
/** Um conjunto guardado por uma versão antiga pode ter poderes que mudaram de preço ou não existem mais. */
const tidyKit = (ids) => {
  const kit = [...new Set(ids)].filter(getPower);
  while (totalCost(kit) > MAX_POINTS) kit.pop();
  return kit;
};
const kept = tidyKit(save.loadout), dropped = save.loadout.filter((id) => getPower(id) && !kept.includes(id)).map((id) => getPower(id).name);
save.loadout = kept;
for (const c of ['w', 'b']) save.local.kits[c] = tidyKit(save.local.kits[c]);
if (save.chaos) save.mode = 'chaos'; // versão antiga: só havia dois modos
delete save.chaos;
if (!TIMES.includes(save.minutes)) save.minutes = defaults.minutes;
const persist = () => store(SAVE_KEY, save);
const yourName = () => save.name || 'Você';
const tidyName = (text) => text.trim().replace(/\s+/g, ' ').slice(0, 16);
const setName = (text) => { save.name = tidyName(text); persist(); };
store('xadrez-arcano:partida', null); // versões antigas guardavam a partida para continuar depois

// ======================================================
// Navegação entre telas
// ======================================================
/** Aonde o botão de voltar leva. O inventário também pode ser aberto no meio da escolha de partida. */
const parent = { play: 'menu', setup: 'play', match: 'setup', local: 'play', online: 'play', room: 'online', inventory: 'menu', options: 'menu', game: 'menu' };
/** O que cada tela precisa desenhar quando aparece. */
const onShow = {
  menu: () => renderMenu(), setup: () => renderLevels(), match: () => renderMatchSetup(),
  local: () => openLocal(), online: () => openOnline(), room: () => renderRoom(), inventory: () => inventory.open(),
};
const currentScreen = () => $('.screen.is-active').dataset.screen;
function show(name) {
  $('#toast').classList.remove('on'); // um aviso vale só para a tela em que apareceu
  if (name === 'inventory') parent.inventory = ['match', 'room'].includes(currentScreen()) ? currentScreen() : 'menu';
  $$('.screen').forEach((s) => s.classList.toggle('is-active', s.dataset.screen === name));
  document.body.classList.toggle('in-game', name === 'game');
  tint(name === 'game' ? modeOf(game.state) : 'classic');
  onShow[name]?.();
  // fora do menu existe um passo a mais no histórico, para o botão "voltar" do celular
  if (name !== 'menu' && !history.state?.inside) setHistory('pushState', { inside: true });
  else if (name === 'menu' && history.state?.inside) { goingBack = true; history.back(); }
}
const icon = (d) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const MODES = {
  classic: { name: 'Clássico', tag: '', icon: icon('M4 8l4 4 4-7 4 7 4-4-2 11H6z'), rule: 'Com os poderes que cada lado trouxer.' },
  chaos: {
    name: 'Chaos', tag: ' · Chaos', rule: 'Sem poderes. A cada turno, a sorte dá um efeito a uma peça.',
    icon: icon('M12 12c0-1.7 2.6-1.7 2.9.3.4 2.6-2.4 4.4-5 3.6-3.4-1-4.4-5-2.5-7.9C9.7 4.6 14.7 4.2 17.7 6.9c3.7 3.4 3.3 9.3-.3 12.6'),
  },
  draft: {
    name: 'Draft', tag: ' · Draft', rule: `A cada ${DRAFT_TURNS} lances, cada lado escolhe 1 de 3 poderes sorteados e tem ${DRAFT_TURNS} lances para usá-lo.`,
    short: `A cada ${DRAFT_TURNS} lances, cada lado escolhe 1 de 3 poderes sorteados.`, icon: icon('M8.5 5h7v14h-7zM5.5 7.5L2.5 8.5l2.5 9M18.5 7.5l3 1-2.5 9'),
  },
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
  if (screen === 'menu' || history.state?.inside) { goingBack = false; return; }
  const playing = () => { if (screen !== 'game' || game.over) return false; quitMatch(); return true; }; // no meio da partida, pergunta antes
  const stay = goingBack || board.interrupted || closeTop() || playing();
  goingBack = false;
  if (stay) { setHistory('pushState', { inside: true }); return; }
  if (screen === 'game') leaveMatch();
  $('#modal-result').hidden = true;
  show(parent[screen]);
});
/** Fecha a pergunta, o painel ou a escolha de alvo que estiver aberta. Retorna se havia alguma. */
function closeTop() {
  if (duelOpen()) skipDuel();
  else if (!$('#modal-name').hidden) closeName(false);
  else if (!$('#modal-confirm').hidden) $('#confirm-no').click();
  else if (!$('#modal-effects').hidden) $('#modal-effects').hidden = true;
  else if (!$('#modal-promo').hidden) $('#modal-promo').click(); // tocar fora das peças cancela
  else if (game.targeting) cancelPower();
  else if (pickers.some((p) => p.close()));
  else if (currentScreen() === 'game' && !$('#draft').hidden) peekBoard();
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

// ---------------- Menu ----------------
const botName = (level) => (level.max ? 'Stockfish 19' : `Bot ${level.name}`);

function renderMenu() {
  const eq = equippedPowers();
  $('#menu-loadout').innerHTML = eq.map((p) => powerIcon(p)).join('');
  $('#menu-loadout-hint').textContent = eq.length ? plural(eq.length, 'poder equipado', 'poderes equipados') : 'Equipe seus poderes';
}

// ---------------- Modo, tempo e cor: os mesmos botões em três telas ----------------
const SIDE_NAME = { w: 'Brancas', b: 'Pretas' };
/** big: o cartão grande do treino com bot; small: o botão pequeno da partida local e da sala. */
const PICKS = {
  mode: Object.entries(MODES).map(([value, m]) => ({ value, big: `<strong>${m.icon} ${m.name}</strong><small>${m.short ?? m.rule}</small>`, small: `${m.icon} ${m.name}` })),
  minutes: TIMES.map((value) => ({
    value, big: `<strong>${value || icon('M12 12c-2-2.7-3.4-4-5.4-4a4 4 0 0 0 0 8c2 0 3.4-1.3 5.4-4s3.4-4 5.4-4a4 4 0 0 1 0 8c-2 0-3.4-1.3-5.4-4z')}</strong><span>${value ? (value === 1 ? 'minuto' : 'minutos') : 'Sem tempo'}</span>`,
    small: value ? `${value} min` : 'Sem tempo',
  })),
  color: [
    { value: 'w', small: `<img src="${pieceUrl('w', 'k')}" alt=""> Brancas` },
    { value: 'random', small: `<span class="half-king"><img src="${pieceUrl('w', 'k')}" alt=""><img src="${pieceUrl('b', 'k')}" alt=""></span> Sorteio` },
    { value: 'b', small: `<img src="${pieceUrl('b', 'k')}" alt=""> Pretas` },
  ],
};
/** Cria os botões dos grupos [data-pick] de uma tela. prefs: onde as escolhas dela ficam; render: redesenha a tela. */
function bindPicks(screen, prefs, render) {
  for (const box of screen.querySelectorAll('[data-pick]')) {
    const key = box.dataset.pick, big = box.matches('.choices__row');
    box.innerHTML = PICKS[key].map((o) => `<button class="${big ? `choice choice--${key}` : ''}" data-${key}="${o.value}" role="radio">${big ? o.big : o.small}</button>`).join('');
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      prefs[key] = PICKS[key].find((o) => String(o.value) === b.dataset[key]).value;
      persist(); render();
      if (key === 'mode' && prefs.mode !== 'classic') sfx.power(); else sfx.click();
    });
  }
}
/** Mostra as escolhas atuais, com a explicação do modo e do tempo, e pinta a tela com as cores do modo. */
function drawPicks(screen, prefs) {
  const note = (what, text) => { const el = screen.querySelector(`[data-note="${what}"]`); if (el) el.textContent = text; };
  tint(prefs.mode);
  for (const box of screen.querySelectorAll('[data-pick]')) {
    for (const b of box.children) {
      const on = b.dataset[box.dataset.pick] === String(prefs[box.dataset.pick]);
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-checked', on);
    }
  }
  note('mode', MODES[prefs.mode].rule);
  note('minutes', prefs.minutes ? `${plural(prefs.minutes, 'minuto', 'minutos')} para cada lado. Quem ficar sem tempo perde.` : 'Sem relógio: pense o quanto quiser.');
}

// ---------------- Treino com bot, passo 1: o adversário ----------------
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

// ---------------- Treino com bot, passo 2: modo, tempo e o resto ----------------
bindPicks($('#screen-match'), save, renderMatchSetup);
function renderMatchSetup() {
  drawPicks($('#screen-match'), save);
  $('#match-rival').textContent = `Contra o ${botName(getLevel(save.level))}`;
  $$('#bot-powers-picker button').forEach((b) => {
    const on = (b.dataset.bot === 'on') === save.botPowers;
    b.classList.toggle('is-selected', on);
    b.setAttribute('aria-checked', on);
  });
  $('#setup-loadout').innerHTML = miniLoadout();
}
const miniLoadout = () => equippedPowers().map((p) => powerIcon(p)).join('') || '<span class="mini-loadout__empty">Nenhum</span>';
$('#bot-powers-picker').addEventListener('click', (e) => {
  const b = e.target.closest('[data-bot]');
  if (!b) return;
  sfx.click();
  save.botPowers = b.dataset.bot === 'on'; persist(); renderMatchSetup();
});

// ---------------- Lista de efeitos ----------------
/** Todos os efeitos do jogo, separados em positivos e negativos. */
for (const good of [true, false]) {
  $(good ? '#effects-good' : '#effects-bad').innerHTML = EFFECTS.filter((e) => e.good === good).map((e) => `
    <li>${effectIcon(e)}<p><strong>${e.name}</strong>${!e.drawn ? '<em>só no Clássico</em>' : e.rare ? '<em>raro</em>' : ''}${e.text}</p></li>`).join('');
}
$$('[data-effects]').forEach((el) => el.addEventListener('click', () => { sfx.click(); $('#modal-effects').hidden = false; }));
$('#modal-effects').addEventListener('click', (e) => {
  if (e.target.closest('[data-close-effects]') || e.target === e.currentTarget) e.currentTarget.hidden = true;
});

// ---------------- Montar um conjunto de poderes ----------------
const turnTag = (p) => (p.free ? '<span class="turn-tag turn-tag--free">Livre</span>' : '<span class="turn-tag">Gasta turno</span>');
const costTag = (p) => `<span class="cost">${plural(p.cost, 'ponto', 'pontos')}</span>`;
/** O efeito que o poder deixa é positivo ou negativo? Nada, se ele for só um lance especial. */
function signTag(p) {
  const effect = effectOf(p.id);
  return effect ? `<span class="sign-tag ${signClass(effect)}">Efeito ${effect.good ? 'positivo' : 'negativo'}</span>` : '';
}

/** Os pontos livres e os poderes de um conjunto. */
function drawBudget(box, ids) {
  const used = totalCost(ids);
  box.querySelector('[data-left]').textContent = MAX_POINTS - used;
  box.querySelector('[data-meter]').innerHTML = Array.from({ length: MAX_POINTS }, (_, i) => `<i class="${i < used ? 'on' : ''}"></i>`).join('');
  box.querySelector('.loadout').innerHTML = ids.map(getPower).map((p) => `
    <button class="chip tier-${p.cost}" data-unequip="${p.id}" title="Remover ${p.name}">
      ${powerIcon(p)}<span>${p.name}</span><b>✕</b>
    </button>`).join('') || '<p class="loadout__empty">Nenhum poder equipado ainda.</p>';
}

/**
 * A lista de todos os poderes com o detalhe de um deles, no Inventário e na partida local.
 * kit(): o conjunto que está sendo montado; change(ids): troca esse conjunto; render: redesenha a tela.
 */
const pickers = [];
function kitPicker(screen, { kit, change, render }) {
  const grid = screen.querySelector('.power-grid'), detail = screen.querySelector('.power-detail');
  let focused = null;

  function toggle(id) {
    const ids = kit(), p = getPower(id), left = MAX_POINTS - totalCost(ids);
    if (ids.includes(id)) { change(ids.filter((x) => x !== id)); sfx.click(); }
    else if (p.cost <= left) { change([...ids, id]); sfx.power(); }
    else { toast(`${p.name} custa ${plural(p.cost, 'ponto', 'pontos')} e só ${plural(left, 'resta', 'restam')}.`); return; }
    persist();
    render();
  }

  const picker = {
    /** Mostra o detalhe de um poder; null fecha. Em telas pequenas ele abre por cima da lista. */
    focus(id) {
      focused = id;
      detail.classList.toggle('is-open', !!id);
      render();
    },
    /** A tela acabou de abrir. */
    open() { picker.focus(smallScreen.matches ? null : focused); },
    /** Fecha o detalhe, se ele estiver por cima da lista. Retorna se estava. */
    close() {
      if (!focused || !smallScreen.matches || !screen.matches('.is-active')) return false;
      picker.focus(null);
      return true;
    },
    draw() {
      const ids = kit(), left = MAX_POINTS - totalCost(ids);
      grid.innerHTML = POWERS.map((p, i) => {
        const heading = p.cost === POWERS[i - 1]?.cost ? '' : `<h3 class="power-grid__head eyebrow">${plural(p.cost, 'ponto', 'pontos')}</h3>`;
        const equipped = ids.includes(p.id);
        const cls = [equipped && 'is-equipped', !equipped && p.cost > left && 'is-pricey', focused === p.id && 'is-focused'].filter(Boolean).join(' ');
        return `${heading}<button class="power-card tier-${p.cost} ${cls}" data-power="${p.id}">
          <span class="power-card__cost">${p.cost}</span>
          ${powerIcon(p)}
          <span class="power-card__name">${p.name}</span>
          ${turnTag(p)}
        </button>`;
      }).join('');

      const p = getPower(focused);
      if (!p) {
        // em tela pequena o conteúdo fica até o painel terminar de descer
        if (!smallScreen.matches) detail.innerHTML = '<p class="power-detail__empty">Selecione um poder<br>para ver seus segredos.</p>';
        return;
      }
      const equipped = ids.includes(p.id);
      detail.innerHTML = `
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
    },
  };
  screen.addEventListener('click', (e) => {
    const card = e.target.closest('[data-power]'), un = e.target.closest('[data-unequip]'), tog = e.target.closest('[data-toggle-equip]');
    if (e.target.closest('[data-close-detail]')) picker.focus(null);
    else if (un) toggle(un.dataset.unequip);
    else if (card && focused === card.dataset.power) toggle(focused); // o segundo clique no mesmo poder equipa ou remove
    else if (card) { sfx.click(); picker.focus(card.dataset.power); }
    else if (tog) { toggle(tog.dataset.toggleEquip); picker.close(); }
  });
  // girar o tablet ou esticar a janela muda o jeito de mostrar o detalhe
  smallScreen.addEventListener('change', () => { if (screen.matches('.is-active')) render(); });
  pickers.push(picker);
  return picker;
}

// ---------------- Inventário ----------------
const inventory = kitPicker($('#screen-inventory'), { kit: () => save.loadout, change: (ids) => { save.loadout = ids; }, render: renderInventory });
function renderInventory() {
  drawBudget($('#screen-inventory'), save.loadout);
  inventory.draw();
}

// ---------------- Partida local: os dois lados no mesmo aparelho ----------------
const PLAYER = { w: 'Jogador 1', b: 'Jogador 2' }; // quem não disse o nome
let corner = 'w'; // de que lado são os poderes que estão sendo escolhidos
bindPicks($('#screen-local'), save.local, renderLocal);
$('#screen-local').addEventListener('click', (e) => { // antes do kitPicker: tirar um poder do outro lado também passa para ele
  const side = e.target.closest('[data-corner]')?.dataset.corner;
  if (!side || side === corner) return;
  corner = side;
  if (!e.target.closest('[data-unequip]')) { sfx.click(); renderLocal(); }
});
const localKits = kitPicker($('#screen-local'), { kit: () => save.local.kits[corner], change: (ids) => { save.local.kits[corner] = ids; }, render: renderLocal });
const cornerBoxes = $$('[data-corner]');

function openLocal() {
  save.local.names.w ??= save.name || ''; // na primeira vez, as brancas já vêm com o seu nome
  for (const box of cornerBoxes) box.querySelector('input').value = save.local.names[box.dataset.corner];
  localKits.open();
}
function renderLocal() {
  drawPicks($('#screen-local'), save.local);
  for (const box of cornerBoxes) {
    const color = box.dataset.corner, on = color === corner;
    box.classList.toggle('is-picking', on);
    drawBudget(box, save.local.kits[color]);
    const pick = box.querySelector('.corner__pick');
    pick.textContent = on ? 'Escolhendo' : 'Escolher poderes';
    pick.setAttribute('aria-pressed', on);
  }
  $('#local-who').textContent = `Poderes das ${SIDE_NAME[corner].toLowerCase()}`;
  localKits.draw();
}
for (const box of cornerBoxes) {
  box.querySelector('input').addEventListener('input', (e) => { save.local.names[box.dataset.corner] = tidyName(e.target.value); persist(); });
}
$('#local-swap').addEventListener('click', () => {
  const { names, kits } = save.local;
  [names.w, names.b] = [names.b, names.w];
  [kits.w, kits.b] = [kits.b, kits.w];
  persist(); sfx.move(); openLocal();
});

// ---------------- Multiplayer: criar uma sala ou entrar numa ----------------
// Só as telas: as salas ainda não estão ligadas à internet (ver rooms.js).
const room = { code: '' };
const codeTiles = (code) => Array.from({ length: CODE_LENGTH }, (_, i) => `<i class="${i === code.length ? 'is-next' : ''}">${code[i] ?? ''}</i>`).join('');

function openOnline() {
  room.code = ''; // voltar da sala fecha a sala
  $('#join-code').value = '';
  renderJoin();
}
function renderJoin(note = '') {
  const code = $('#join-code').value;
  $('#join-tiles').innerHTML = codeTiles(code);
  $('#form-join .cta').disabled = code.length < CODE_LENGTH;
  $('#join-note').textContent = note;
}
$('#join-code').addEventListener('input', (e) => { e.target.value = cleanCode(e.target.value); renderJoin(); });
$('#form-join').addEventListener('submit', (e) => {
  e.preventDefault();
  sfx.click();
  renderJoin(`Ainda não dá para entrar na sala ${$('#join-code').value}. As salas vão abrir quando o jogo estiver ligado à internet.`);
});
$('#room-new').addEventListener('click', async () => {
  sfx.click();
  if (save.name === null && !(await askName())) return;
  room.code = newCode();
  show('room');
});

bindPicks($('#screen-room'), save, renderRoom);
function renderRoom() {
  drawPicks($('#screen-room'), save);
  $('#room-code').innerHTML = codeTiles(room.code);
  $('#room-code').setAttribute('aria-label', `Código da sala: ${[...room.code].join(' ')}`);
  $('#room-you').textContent = yourName();
  $('#room-loadout').innerHTML = miniLoadout();
}
$('#room-copy').addEventListener('click', async () => {
  sfx.click();
  try { await navigator.clipboard.writeText(room.code); toast('Código copiado.'); } catch { toast(`Não deu para copiar. O código é ${room.code}.`); }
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
  $('#opt-name').value = save.name ?? '';
  $('#opt-hints').checked = save.hints;
  $('#opt-coords').checked = save.coords;
  $('#theme-picker').innerHTML = THEMES.map(([id, a, b]) => `
    <button class="theme-swatch ${save.theme === id ? 'is-selected' : ''}" data-theme-id="${id}" title="${id}">
      <i style="background:${a}"></i><i style="background:${b}"></i><i style="background:${b}"></i><i style="background:${a}"></i>
    </button>`).join('');
}
$('#opt-name').addEventListener('change', (e) => { setName(e.target.value); applyOptions(); });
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
/** Pergunta o nome antes da primeira partida. Responde false se a pessoa desistiu de começar. */
let closeName = () => {};
function askName() {
  return new Promise((resolve) => {
    const m = $('#modal-name'), input = $('#first-name');
    closeName = (go) => { m.hidden = true; input.blur(); resolve(go); };
    m.hidden = false;
    input.value = '';
    if (!TOUCH) input.focus(); // no celular, o teclado só sobe quando a pessoa toca no campo
  });
}
$('#form-name').addEventListener('submit', (e) => { e.preventDefault(); setName($('#first-name').value); closeName(true); });
$('#name-skip').addEventListener('click', () => { setName(''); closeName(true); });
$('#modal-name').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeName(false); });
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
  local: false,        // duas pessoas no mesmo aparelho? Se não, é contra o bot
  level: getLevel(save.level), // o nível do bot; null na partida local
  sides: null,         // quem joga de cada lado: { w, b }, cada um { name, sub, avatar, bot }
  player: 'w',         // quem está na parte de baixo da tela: você ou, na partida local, quem está na vez
  over: true,
  thinking: false,
  state: newGame(),    // posição atual (ver rules.js)
  // uma "foto" por turno: { state, by, mark, label, power, note, veiled, capture }. A primeira é a posição inicial.
  // note conta o poder usado para quem o usou (by); veiled é o que o outro lado pode saber dele
  history: [],
  mark: null,          // casas destacadas do último lance
  freePower: null,     // poder livre usado neste turno, à espera do lance normal: { id, note, veiled }
  lastPower: null,     // o último poder usado, para o outro lado ficar sabendo: { color, id, where }
  clock: null,         // relógio da partida (ver clock.js); null = sem tempo
  targeting: null,     // escolhendo alvo: { id, actions, picks }
  viewPly: null,       // null = posição atual; número = revendo o tabuleiro depois daquele lance
};
/** Como os textos chamam quem joga contra você: "o bot" ou "o adversário". */
const rival = () => (game.local ? 'adversário' : 'bot');
/** Na partida local os dois veem a mesma tela: o segredo de um só aparece enquanto é a vez dele. */
const canSee = (color, st = game.state) => color === game.player && (!game.local || st.turn === color);
const myTurn = () => !game.over && !game.thinking && game.state.turn === game.player;
/** Modo Draft: você precisa escolher um poder antes de jogar? */
const choosing = () => myTurn() && !!game.state.offer?.ids.length;

const board = new Board($('#board'), {
  canInteract: () => myTurn() && !choosing() && game.viewPly === null,
  onBlocked: () => { // clicou revendo: volta ao presente; clicou sem escolher o poder do Draft: chama a atenção para ele
    if (game.viewPly !== null && !game.over) viewTo(Infinity);
    else if (choosing()) openDraft();
  },
  isOwnPiece: (sq) => game.state.board[sqIdx(sq)]?.color === game.player,
  targets: (sq) => legalMoves(game.state, { from: sqIdx(sq) }).map((m) => ({ to: sqName(m.to), capture: m.capSq != null })),
  onMove: (from, to) => playerMove(sqIdx(from), sqIdx(to)),
  onInspect: (sq) => explainEffects(sqIdx(sq)),
  onTarget: (sq) => pickTarget(sqIdx(sq)),
  onTrip: () => sfx.trip(),
});
applyOptions();

/** O que cada efeito faz com a peça, do mais urgente ao menos. mine: a peça é sua; n: turnos que faltam (você só clica no seu turno). */
const EXPLAIN = {
  frozen: (mine, n) => `Peça congelada: ela não se move ${mine ? (n === 1 ? 'neste turno' : `por ${n} turnos, contando este`)
    : n === 1 ? `no próximo turno do ${rival()}` : `nos próximos ${n} turnos do ${rival()}`}.`,
  bomb: (mine, n) => (mine ? `Há uma bomba neste peão. Ele explode no fim ${n === 1 ? 'deste turno' : `do seu ${n}º turno, contando este`}.`
    : `Há uma bomba neste peão do ${rival()}. Ele explode no fim do ${n === 1 ? 'próximo' : `${n}º`} turno dele.`),
  shield: (mine) => (mine ? `Escudo: o ${rival()} não pode capturar esta peça no próximo turno dele.` : 'Escudo: você não pode capturar esta peça neste turno.'),
  trench: (mine, n) => (mine ? 'Trincheira: este peão está protegido, mas preso no lugar.'
    : `Trincheira: você não pode capturar este peão ${n === 1 ? 'neste turno' : `por ${n} turnos, contando este`}. Ele está preso no lugar.`),
  guard: (mine) => (mine ? `Guarda-Costas: se o ${rival()} capturar esta peça, quem cai é o peão encostado nela.` : 'Guarda-Costas: se você capturar esta peça agora, leva só o peão encostado nela.'),
  guardian: () => 'Este peão é o Guarda-Costas de uma peça encostada nele.',
  vengeance: () => `Vingança: se o ${rival()} capturar esta peça, a dele fica congelada por ${ICE_TURNS} turnos.`,
  crown: (mine) => `Coroação: ${mine ? 'neste turno' : `no próximo turno do ${rival()}`}, esta peça também anda como dama.`,
  veteran: () => 'Veterano: este peão também captura reto para a frente, e o rei inimigo não pode parar ali.',
  marked: (mine, n) => `Marca do Caçador: esta peça não pode receber Escudo nem Trincheira por ${mine ? plural(n, 'turno seu', 'turnos seus') : plural(n, `turno do ${rival()}`, `turnos do ${rival()}`)}.`,
};
/** Conta que efeitos há na peça clicada, sua ou do adversário (por que ela não se move, quando explode...), ou aonde leva o portal. */
function explainEffects(i) {
  const st = game.state, p = st.board[i], portal = st.portals.find((o) => o.squares.includes(i));
  stopExplaining();
  let text = '';
  if (portal) text = `Portal: a primeira peça que parar aqui, de qualquer lado, sai em ${sqName(portal.squares.find((x) => x !== i))}, e ele se fecha.`;
  else if (p) {
    const mine = p.color === game.player, loose = mine && p.frozen && legalMoves(st, { from: i }).length > 0; // o gelo derreteu
    const fx = effectsOn(p, st).filter((f) => !(loose && f.kind === 'frozen'));
    text = Object.entries(EXPLAIN).map(([kind, say]) => { const f = fx.find((x) => x.kind === kind); return f && say(mine, f.left); }).filter(Boolean).join(' ');
  }
  if (text) { toast(text, Math.min(7000, 1500 + text.length * 35)); explaining = true; }
}

// ---------------- Desenho ----------------
/** Quantos turnos do adversário de quem usou o poder o efeito ainda dura, e de quem são esses turnos. */
const lasting = (until, st) => ({
  left: Math.ceil((until - st.turnNo + 1) / 2),
  yours: ((until - st.turnNo) % 2 === 0 ? st.turn : other(st.turn)) === game.player,
});

/** Efeitos que aparecem em cima de uma peça. A Vingança é secreta: só a sua é mostrada. */
function effectsOn(p, st) {
  const fx = ['shield', 'trench', 'frozen', 'marked', 'bomb'].filter((k) => p[k]).map((k) => ({ kind: k, ...lasting(p[k], st) }));
  for (const g of st.guards) {
    if (g.piece === p.id) fx.push({ kind: 'guard', ...lasting(g.until, st) });
    if (g.pawn === p.id) fx.push({ kind: 'guardian' });
  }
  for (const v of st.vengeances) if (v.piece === p.id && canSee(v.color, st)) fx.push({ kind: 'vengeance', ...lasting(v.until, st) });
  return [...fx, ...['veteran', 'crown'].filter((k) => p[k]).map((kind) => ({ kind }))];
}

function drawState(st, mark) {
  const checked = ['w', 'b'].find((c) => inCheck(st, c)); // uma bomba pode deixar em xeque quem acabou de jogar
  const trips = st.events.filter((e) => e.power === 'portal' && !e.stays).map(({ id, from, to }) => ({ id, from: sqName(from), to: sqName(to) }));
  board.setPosition(st.board.flatMap((p, i) => (p ? [{ id: p.id, square: sqName(i), type: p.type, color: p.color, fx: effectsOn(p, st) }] : [])), {
    lastMove: mark ? [sqName(mark.from), sqName(mark.to), ...trips.map((t) => t.to)] : [],
    check: checked && sqName(kingSq(st, checked)),
    things: [
      ...st.walls.map(({ sq, until }) => ({ kind: 'wall', square: sqName(sq), ...lasting(until, st) })),
      ...st.portals.flatMap(({ squares, pair, until }) => squares.map((sq) => ({ kind: 'portal', square: sqName(sq), pair, ...lasting(until, st) }))),
    ],
    trips,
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
  renderFoePowers();
  renderDraft();
  if (game.over && game.fallen) board.topple(sqName(kingSq(game.state, game.fallen)));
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
  if (duelOpen() || $$('.modal').some((m) => !m.hidden)) { if (e.key === 'Escape') skipDuel(); return; }
  if (e.key === 'Escape' && game.targeting) { cancelPower(); return; }
  if (e.key === 'Escape' && !$('#draft').hidden) { peekBoard(); return; }
  const key = { ArrowLeft: 'prev', ArrowRight: 'next', ArrowUp: 'start', Home: 'start', ArrowDown: 'end', End: 'end' }[e.key];
  if (!key) return;
  e.preventDefault();
  navigate(key);
});

// ---------------- Começo da partida ----------------
/** A posição inicial. A semente faz os sorteios do Chaos e do Draft (ver rollsOf em rules.js). */
const freshState = (mode, kits) => ({
  ...newGame(mode === 'classic' ? kits : undefined), // nos outros modos ninguém leva poderes
  chaos: mode === 'chaos', draft: mode === 'draft', seed: crypto.getRandomValues(new Uint32Array(1))[0],
});
const matchLabel = (mode, minutes) => `${MODES[mode].name}, ${minutes ? plural(minutes, 'minuto', 'minutos') : 'sem relógio'}`;
/** O que cada lado mostra na tela de batalha. */
const fighterOf = (state, color, extra) => ({ name: game.sides[color].name, color, piece: 'k', powers: state.powers[color].map((p) => getPower(p.id)), ...extra });

/** Treino com bot. */
function startGame() {
  const level = getLevel(save.level), { mode, minutes } = save;
  const player = save.color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : save.color, foe = other(player);
  const state = freshState(mode, { [player]: save.loadout, [foe]: save.botPowers ? pickBotKit(save.loadout, level) : [] });
  openMatch({
    local: false, level, player, state, clock: minutes ? new Clock(minutes) : null,
    sides: {
      [player]: { name: yourName(), sub: SIDE_NAME[player], avatar: pieceUrl(player, 'k') },
      [foe]: { name: botName(level), sub: `<i>${level.name} · </i>${level.elo}`, avatar: pieceUrl('b', level.piece), bot: true },
    },
  }, () => duel({
    you: fighterOf(state, player), foe: fighterOf(state, foe, { piece: level.piece, max: level.max, rating: level.max ? 'força máxima' : level.elo }),
    mode, label: matchLabel(mode, minutes),
  }));
}

/** Partida local: os dois jogam no mesmo aparelho, e as brancas começam na parte de baixo da tela. */
function startLocal() {
  const { mode, minutes, names, kits } = save.local, state = freshState(mode, kits);
  const side = (color) => ({ name: names[color] || PLAYER[color], sub: SIDE_NAME[color], avatar: pieceUrl(color, 'k') });
  openMatch({
    local: true, level: null, player: 'w', state, clock: minutes ? new Clock(minutes) : null, sides: { w: side('w'), b: side('b') },
  }, () => duel({ you: fighterOf(state, 'w'), foe: fighterOf(state, 'b'), mode, label: matchLabel(mode, minutes) }));
}

/** As duas barras: em cima quem joga contra, embaixo você ou, na partida local, quem está na vez. */
function renderSides() {
  for (const [at, color] of [['foe', other(game.player)], ['you', game.player]]) {
    const { name, sub, avatar, bot: isBot } = game.sides[color], face = $(`#${at}-avatar`);
    $(`#${at}-name`).textContent = name; // escrito pela pessoa: nunca como HTML
    $(`#${at}-sub`).innerHTML = sub;
    face.className = `avatar avatar--${isBot ? 'bot' : 'you'}`;
    face.innerHTML = `<img src="${avatar}" alt="">`;
  }
}

/** Abre a tela de partida. intro: a tela de batalha, que avisa quando a partida pode começar. */
async function openMatch(match, intro) {
  Object.assign(game, match, {
    over: false, thinking: false, targeting: null, viewPly: null, fallen: null, mark: null, freePower: null, lastPower: null,
    history: [{ state: match.state, mark: null }],
  });
  const token = ++game.token, { level, player, state } = game;
  $('#thinking').classList.remove('on');
  $('#modal-result').hidden = true;
  document.body.classList.toggle('is-local', game.local);

  board.setPosition([]); // limpa para as peças "nascerem"
  board.setOrientation(player);
  setDrawing(false);
  resetDraft();
  show('game');
  renderSides();
  refresh();
  $$('.clock').forEach((el) => { el.hidden = !game.clock; });
  warned.clear();
  syncClock();
  const ready = intro(); // enquanto a batalha aparece, o Stockfish carrega
  ready.then(() => {
    if (token !== game.token) return;
    board.enter();
    if (state.draft) toast(`A primeira escolha de poder vem depois do ${DRAFT_TURNS}º lance de cada lado.`, 4500);
  });
  if (game.local) return;

  try {
    await bot.prepare(level, state.chaos || state.draft || state.powers[other(player)].length > 0);
  } catch {
    if (token === game.token) engineFailed();
    return;
  }
  await ready;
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
let clockTimer = null;
const warned = new Set(); // as cores que já ouviram o aviso de pouco tempo
function syncClock() {
  const { clock, state, player } = game;
  const on = !!clock && !game.over && !document.hidden && game.history.length > 2
    && (state.turn === player || game.thinking) // o do bot espera o Stockfish carregar, e na partida local o tabuleiro virar
    && !(draft.hold && choosing()); // o seu espera as cartas do Draft chegarem
  clock?.run(on ? state.turn : null);
  clearInterval(clockTimer);
  if (on) clockTimer = setInterval(tick, 100);
  drawClock();
}
function drawClock() {
  const { clock, player } = game;
  if (!clock) return;
  for (const [id, color] of [['#clock-top', other(player)], ['#clock-bottom', player], ['#clock-draft', player]]) {
    const el = $(id), text = clockText(clock.read(color));
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('is-on', clock.running === color);
    el.classList.toggle('is-low', clock.isLow(color));
  }
}
function tick() {
  if (outOfTime()) return;
  drawClock();
  const { player } = game;
  if (!warned.has(player) && game.state.turn === player && game.clock.isLow(player)) { warned.add(player); sfx.low(); }
}
/** Acabou o tempo de quem está na vez? Se sim, encerra a partida. */
function outOfTime() {
  const { clock, state, player } = game;
  if (game.over || !clock || clock.read(state.turn) > 0) return false;
  const loser = state.turn, mine = loser === player, winner = other(loser), fair = canStillMate(state, winner); // regra da FIDE
  while (closeTop()); // uma escolha que ficou aberta não vale mais
  if (game.thinking) bot.stop();
  setThinking(false);
  const late = game.local ? `O tempo d${army(loser)} acabou` : mine ? 'Seu tempo acabou' : 'O tempo do bot acabou';
  if (!fair) {
    const lacks = game.local ? `${army(winner)} não têm` : mine ? 'o bot não tem' : 'você não tem';
    endGame(null, `${late}, mas ${lacks} peças para dar xeque-mate. Pela regra oficial, é empate.`);
  } else endGame(winner, `${late}.${game.local ? ` ${wins(winner)}` : mine ? '' : ` Você venceu o nível ${game.level.name}.`}`);
  refresh();
  return true;
}
document.addEventListener('visibilitychange', syncClock);

// ---------------- Lances ----------------
/** Registra o fim de um turno (lance normal ou poder que gasta turno). */
function commitTurn(state, { mark, label, power = null, note = '', veiled = note, capture = false }) {
  if (outOfTime()) return;
  const by = game.state.turn;
  state = closeTurn(state, game.history.map((h) => h.state));
  const news = happenings(state), boom = news.some((n) => n.boom), luck = news.find((n) => n.effect)?.effect;
  game.state = state;
  game.mark = mark;
  game.freePower = null;
  if (game.lastPower?.color !== by) game.lastPower = null; // o poder do outro lado já teve resposta
  game.history.push({ state, by, mark, label, power, note, veiled, capture: capture || boom });
  refresh();
  stopExplaining();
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
  checkGameOver();
  if (!game.local || game.over) tellNews(); // na partida local, quem precisa saber é quem joga agora: passBoard conta
  syncClock();
}
/** Um aviso com o que aconteceu sozinho no último turno. O que a sorte deu aparece escrito em cima da peça. */
function tellNews() {
  const alerts = happenings(game.state).filter((n) => !n.effect || !n.square);
  if (alerts.length) toast(alerts.map((n) => n.text).join(' '), 5000);
}

/** O turno passou para o outro lado: o bot pensa ou, na partida local, o tabuleiro vira para quem joga agora. */
function nextPlayer() {
  if (game.over) return;
  if (game.local) passBoard(); else botTurn();
}
async function passBoard() {
  const { token, state } = game, stale = () => token !== game.token || game.over;
  await pause(game.history.at(-1).power || state.events.length ? 1300 : 600); // tempo de ver o que aconteceu
  if (stale()) return;
  await board.turn(() => {
    if (stale()) return;
    game.player = state.turn;
    board.setOrientation(game.player);
    hushCalls();
    renderSides();
    refresh();
    syncClock(); // só agora o tempo de quem joga começa a correr
    tellNews();
  });
}

const PIECE_NAME = { p: 'peão', n: 'cavalo', b: 'bispo', r: 'torre', q: 'dama', k: 'rei' };
const isShe = (type) => type === 'r' || type === 'q';
/** "Sua torre" ou "A torre do bot" */
const whose = (type, mine) => (mine ? `${isShe(type) ? 'Sua' : 'Seu'} ${PIECE_NAME[type]}` : `${isShe(type) ? 'A' : 'O'} ${PIECE_NAME[type]} do ${rival()}`);
/** O que a sorte deu no modo Chaos. Da Vingança do outro lado só se sabe que existe, não em que peça. */
function luckNews(st, { effect: id, color, sq }) {
  const effect = getEffect(id), mine = color === game.player, { type } = st.board[sq];
  if (id === 'vengeance' && !canSee(color)) return { text: `Uma peça ${mine ? 'sua' : `do ${rival()}`} ganhou Vingança secreta.`, square: null, effect };
  return { text: `${whose(type, mine)} ${mine ? 'de' : 'em'} ${sqName(sq)} ${effect.got.replace('@', isShe(type) ? 'a' : 'o')}.`, square: sqName(sq), effect };
}
/** Alguém usou um portal no turno que acabou de terminar? */
const tripped = (st) => st.events.some((e) => e.power === 'portal');
/** Quem atravessou o portal, ou por que ele se fechou sem levar ninguém. */
function portalNews({ color, type, from, to, stays }) {
  const why = type === 'p' && onEdge(to) ? `um peão não pode sair em ${sqName(to)}` : 'as duas pontas foram ocupadas de uma vez';
  return { text: stays ? `O portal se fechou: ${why}.` : `${whose(type, color === game.player)} entrou no portal em ${sqName(from)} e saiu em ${sqName(to)}.`, square: null };
}

/** O que aconteceu sozinho no turno que terminou: [{ text, square, boom, effect }]. effect: sorteado no modo Chaos. */
function happenings(st) {
  return st.events.flatMap((event) => {
    const { power, color, id, sq, safe } = event;
    if (power === 'chaos') return [luckNews(st, event)];
    if (power === 'portal') return [portalNews(event)];
    const i = sq ?? st.board.findIndex((p) => p?.id === id);
    if (i < 0) return []; // a peça nem está mais no tabuleiro
    const mine = color === game.player, where = sqName(i);
    let text;
    if (power === 'guardacostas') {
      text = mine ? `Guarda-Costas: o peão caiu no lugar da sua peça, que foi para ${where}.` : `Guarda-Costas: você levou só o peão, e a peça escapou para ${where}.`;
    } else if (power === 'vinganca') {
      text = mine ? `Vingança: a peça que capturou a sua ficou congelada em ${where} por ${ICE_TURNS} turnos.`
        : `Era a peça da Vingança! A sua, em ${where}, fica congelada nos seus próximos ${ICE_TURNS} turnos.`;
    } else if (safe) text = `A bomba explodiu, mas a proteção salvou o peão de ${where}.`;
    else {
      text = `A bomba explodiu: ${mine ? 'você' : `o ${rival()}`} perdeu o peão de ${where}.`;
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
    veiled: game.freePower?.veiled,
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
  nextPlayer();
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
    callOut('foe', getPower(id), 'O bot escolheu');
    renderFoePowers();
    await pause(hurry(1300)); // tempo de ver a escolha
    if (stale()) return;
  }
  const t0 = performance.now(), left = timeLeft();
  const plan = await bot.choose(state, game.history.map((h) => h.state), left);
  const beat = tripped(state) ? 1000 : 450; // o lance do bot não pode parecer instantâneo, nem atropelar uma viagem pelo portal
  await pause(hurry(beat) - (performance.now() - t0));
  if (stale()) return;

  const action = plan.power && findPower(state, plan.power);
  if (action) {
    const { id, path } = plan.power;
    announcePower(id, path);
    if (!getPower(id).free) setThinking(false);
    if (applyPower(id, action, benefit(plan))) return;
    await pause(hurry(1500)); // tempo de ver o poder antes do lance
    if (stale()) return;
  }
  setThinking(false);
  commitMove(findMove(game.state, plan.uci) ?? legalMoves(game.state)[0]); // aconteça o que acontecer, a partida continua
}

/** O que o bot esperava conseguir com o poder; aparece ao passar o mouse na lista de lances. */
function benefit({ gain, before, after }) {
  const lost = before < -MATE / 2;
  if (after > MATE / 2) return ' · leva ao mate';
  if (lost) return after < -MATE / 2 ? ' · adia o mate' : ' · evita o mate';
  const pawns = (gain / 100).toFixed(1);
  return gain < 10 ? '' : ` · ganho estimado: ${pawns.replace('.', ',')} ${pawns >= 2 ? 'peões' : 'peão'}`;
}

function announcePower(id, path) {
  const p = getPower(id);
  callOut('foe', p, 'O bot usou');
  if (!p.secret) board.pulse(path.filter((x) => typeof x === 'number').map(sqName));
}

// ---------------- Modo Draft: escolher um poder ----------------
// view: 'wait' = você ainda está vendo o lance do bot; 'cards' = cartas na tela; 'peek' = olhando o tabuleiro
const draft = { key: null, view: 'wait', timer: 0, ready: 0, hold: false };
/** Deixa tudo pronto para outra partida. */
function resetDraft() {
  clearTimeout(draft.timer);
  Object.assign(draft, { key: null, view: 'wait', hold: false });
  $('#draft').classList.remove('is-leaving', 'is-dealing');
  $('#draft').hidden = true;
}
function renderDraft() {
  const box = $('#draft');
  if (!choosing()) {
    clearTimeout(draft.timer);
    if (!box.classList.contains('is-leaving')) box.hidden = true; // a carta escolhida ainda está voando
    return;
  }
  const key = `${game.state.turnNo} ${game.state.offer.ids}`;
  if (key !== draft.key) { // escolha nova: primeiro você vê o lance do bot. O seu relógio espera
    clearTimeout(draft.timer);
    Object.assign(draft, { key, view: 'wait', hold: true });
    draft.timer = setTimeout(openDraft, tripped(game.state) ? 1500 : 800); // um portal leva mais tempo para ser visto
  }
  box.hidden = draft.view !== 'cards' || game.viewPly !== null;
}
/** As cartas saltam na tela; voltando do tabuleiro, só reaparecem. */
function openDraft() {
  if (!choosing()) return;
  const box = $('#draft'), fresh = draft.view === 'wait', { offer } = game.state;
  clearTimeout(draft.timer);
  draft.view = 'cards';
  if (game.viewPly !== null) viewTo(Infinity);
  setDrawing(false);
  box.classList.remove('is-leaving');
  box.classList.toggle('is-dealing', fresh);
  $('#draft h3').textContent = game.local ? `Poder das ${SIDE_NAME[game.player].toLowerCase()}` : 'Escolha um poder';
  $('#draft-note').textContent = offer.lost ? `Você não usou ${getPower(offer.lost).name} e perdeu esse poder.` : `Vale pelos seus próximos ${DRAFT_TURNS} lances, contando este.`;
  $('#draft-cards').innerHTML = offer.ids.map((id, i) => draftCard(getPower(id), i, turnTag(getPower(id)))).join('');
  box.hidden = false;
  if (!fresh) return;
  sfx.deal();
  draft.ready = performance.now() + 450; // um clique que era para o tabuleiro não escolhe uma carta sem querer
  draft.timer = setTimeout(() => { draft.hold = false; box.classList.remove('is-dealing'); syncClock(); }, 820);
}
/** Guarda as cartas para você olhar o tabuleiro. Clicar nele, ou em "Escolher um poder", traz de volta. */
function peekBoard() {
  clearTimeout(draft.timer);
  Object.assign(draft, { view: 'peek', hold: false });
  $('#draft').classList.remove('is-dealing');
  syncClock();
  renderDraft();
}
$('#btn-peek').addEventListener('click', () => { sfx.click(); peekBoard(); });
$('#draft-cards').addEventListener('click', async (e) => {
  const card = e.target.closest('[data-draft]'), box = $('#draft');
  if (!card || !choosing() || performance.now() < draft.ready) return;
  clearTimeout(draft.timer);
  draft.hold = false;
  box.classList.remove('is-dealing');
  box.classList.add('is-leaving');
  card.classList.add('is-picked');
  game.state = pick(game.state, card.dataset.draft);
  refresh();
  syncClock();
  sfx.power();
  await flyCard(card, $('#power-bar'));
  if (box.classList.contains('is-leaving')) { box.classList.remove('is-leaving'); box.hidden = true; }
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

/** Aplica um poder, seu ou do outro lado. Retorna true se ele gastou o turno. */
function applyPower(id, action, extra = '') {
  const p = getPower(id), target = pathText(action.path), where = p.secret ? 'alvo secreto' : target;
  const tell = (at) => [p.name, at].filter(Boolean).join(': ') + extra, note = tell(target), veiled = tell(where);
  game.lastPower = { color: game.state.turn, id, where };
  if (p.free) {
    // não gasta turno: aplica o efeito e espera o lance normal
    game.state = action.state;
    game.freePower = { id, note, veiled };
    refresh();
    sfx.power();
    return false;
  }
  const lost = (st) => st.captured.w.length + st.captured.b.length;
  commitTurn(action.state, { mark: action.mark, label: p.name, power: id, note, veiled, capture: lost(action.state) > lost(game.state) });
  return true;
}
function executePower(id, action) {
  const spent = applyPower(id, action);
  callOut('you', getPower(id), 'Você usou');
  board.pulse(action.path.filter((x) => typeof x === 'number').map(sqName));
  if (spent) nextPlayer();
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
  const winner = other(game.state.turn);
  if (result !== 'checkmate') endGame(null, DRAW_TEXT[result]);
  else if (game.local) endGame(winner, `Xeque-mate${by}! ${wins(winner)}`);
  else if (winner === game.player) endGame(winner, `Xeque-mate${by}! Você venceu o nível ${game.level.name}.`);
  else endGame(winner, `Xeque-mate${by}. O bot encontrou o caminho até seu rei.`);
}
const wins = (color) => `${game.sides[color].name} venceu.`;
/** "as brancas", "as pretas" */
const army = (color) => `as ${SIDE_NAME[color].toLowerCase()}`;
/** Encerra a partida; winner: 'w', 'b' ou null (empate). O resultado aparece logo depois, para dar tempo de ver o último lance. */
function endGame(winner, text) {
  game.over = true;
  game.fallen = winner && other(winner); // o rei de quem perdeu tomba
  if (game.fallen) { board.topple(sqName(kingSq(game.state, game.fallen))); setTimeout(() => sfx.fall(), 420); }
  syncClock();
  renderStatus();
  renderPowerBar();
  renderDraft();
  const token = game.token;
  setTimeout(() => { if (token === game.token) showResult(winner, text); }, 1000);
}

function showResult(winner, text) {
  const up = winner ?? game.player, happy = winner && (game.local || winner === game.player); // na partida local, alguém sempre comemora
  const title = !winner ? 'Empate' : game.local ? `${SIDE_NAME[winner]} vencem` : happy ? 'Vitória' : 'Derrota';
  $('#result-crest').innerHTML = `<img src="${pieceUrl(up, 'k')}" alt=""><img class="${winner ? 'is-fallen' : ''}" src="${pieceUrl(other(up), 'k')}" alt="">`;
  $('#result-eyebrow').textContent = `${game.local ? 'Partida local' : game.level.name}${MODES[modeOf(game.state)].tag}${game.clock ? ` · ${game.clock.minutes} min` : ''} · ${plural(Math.ceil((game.history.length - 1) / 2), 'lance', 'lances')}`;
  const t = $('#result-title');
  t.textContent = title;
  t.className = `result-title ${happy ? 'win' : ''}`;
  $('#result-text').textContent = text;
  $('#modal-result').hidden = false;
  happy ? sfx.win() : winner ? sfx.lose() : sfx.click();
}

// ---------------- Painéis ----------------
function renderStatus() {
  const check = myTurn() && inCheck(game.state);
  setStatus(game.over ? 'Partida encerrada'
    : game.thinking ? 'O bot está pensando…'
      : !myTurn() ? (game.local ? 'Virando o tabuleiro…' : 'Vez do bot')
        : choosing() ? 'Escolha um poder'
        : check ? 'Você está em xeque!'
          : game.freePower ? 'Agora faça seu lance' : game.local ? `Vez das ${SIDE_NAME[game.player].toLowerCase()}` : 'Sua vez', check);
}
/** O texto aparece no painel e, em telas pequenas, na sua barra (que também avisa quando você está revendo). */
function setStatus(text, warn = false) {
  for (const s of $$('.status')) {
    const reviewing = game.viewPly !== null && s.classList.contains('status--mini');
    s.textContent = reviewing ? `Revendo: ${plyName(game.viewPly)}` : text;
    s.classList.toggle('warn', warn && !reviewing);
  }
}

/** O que houve num turno já jogado, contado para quem está vendo a tela agora. */
const noteOf = (h) => [canSee(h.by) ? h.note : h.veiled, ...happenings(h.state).filter((n) => !n.effect).map((n) => n.text)].filter(Boolean).join(' · ');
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
    const p = h.power && getPower(h.power), title = [noteOf(h), ...luckOf(h.state).map((n) => n.text)].filter(Boolean).join(' · ');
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
  const me = game.player, foe = other(me);
  const material = (c) => st.board.reduce((s, p) => s + (p?.color === c ? VALUE[p.type] : 0), 0);
  const html = (c) => [...st.captured[c]].sort((a, b) => VALUE[b] - VALUE[a])
    .map((t) => `<img src="${pieceUrl(c, t)}" alt="">`).join('');
  const diff = material(me) - material(foe);
  // em baixo: peças que o adversário perdeu; em cima: peças que você perdeu
  $('#captured-bottom').innerHTML = html(foe) + (diff > 0 ? `<span class="adv">+${diff}</span>` : '');
  $('#captured-top').innerHTML = html(me) + (diff < 0 ? `<span class="adv">+${-diff}</span>` : '');
}

function renderPowerBar() {
  const mine = game.state.powers[game.player];
  const t = game.targeting;
  if (choosing()) $('#power-bar').innerHTML = '<button class="power-slot power-slot--pick" data-open-draft>Escolher um poder</button>';
  else if (game.state.draft && !mine.length) $('#power-bar').innerHTML = '<p class="power-slot">Nenhum poder agora</p>';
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

/** Poderes do adversário, sempre à vista na barra dele. */
function renderFoePowers() {
  const st = game.state, foe = other(game.player), locked = lockedTurns(st, foe);
  const banned = st.bans.some((b) => b.color === foe);
  // Vingança ativa: o segredo é a peça, não o prazo. A do modo Chaos aparece mesmo que ele não tenha esse poder
  const secret = Math.max(0, ...st.vengeances.filter((v) => v.color === foe).map((v) => lasting(v.until, st).left));
  const kit = st.powers[foe].map(({ id, used }) => ({ ...getPower(id), used, left: used && getPower(id).secret ? secret : 0 }));
  if (secret && !kit.some((p) => p.left)) kit.push({ ...getPower('vinganca'), left: secret, foe: `Ele tem uma peça marcada em segredo. Se você a capturar, a sua peça fica congelada por ${ICE_TURNS} turnos seus.` });
  $('#foe-powers').innerHTML = kit.map((p) => {
    const when = p.left ? `Em ação por mais ${plural(p.left, 'turno seu', 'turnos seus')}` : p.used ? 'Já usado'
      : locked > 0 ? `Liberado no ${LOCKED_TURNS + 1}º turno dele` : banned ? 'Proibido até o fim do turno dele'
        : picksNext(st, foe) ? 'Será trocado no próximo turno dele' : st.draft ? `Vale por mais ${plural(turnsLeft(st, foe), 'turno dele', 'turnos dele')}` : 'Pode ser usado a qualquer momento';
    return `<button class="foe-power ${p.left ? '' : p.used ? 'is-used' : locked > 0 || banned ? 'is-locked' : ''}" aria-label="${p.name}: ${p.foe} ${when}.">
      <span class="p-icon tier-${p.cost}">${p.icon}</span>${p.left ? `<b class="fx-badge fx-badge--vengeance">${p.left}</b>` : ''}
      <span class="foe-power__tip tier-${p.cost}"><strong>${p.name}</strong><em>${when}</em>${p.foe}</span>
    </button>`;
  }).join('');
}

/** O que acabou de acontecer: o poder que o outro lado usou e os efeitos que agiram sozinhos. O sorteio do Chaos tem um lugar só dele. */
function latestNews() {
  const { lastPower: last } = game, p = last && last.color !== game.player && getPower(last.id), acted = happenings(game.state).filter((n) => !n.effect);
  return [p && `O ${rival()} usou ${p.name}${last.where && ` (${last.where})`}. ${p.foe}`, ...acted.map((n) => n.text)].filter(Boolean).join(' ');
}

/** Modo Draft: até quando vale o poder que você tem e quando vem a próxima escolha. */
function draftHint(st) {
  if (choosing()) return 'Escolha um poder para poder jogar.';
  const left = turnsLeft(st, game.player), [slot] = st.powers[game.player];
  if (picksNext(st, game.player)) return 'No seu próximo lance, você escolhe um poder novo.';
  if (slot && !slot.used) return left === 1 ? 'Último lance para usar este poder.' : `Você tem ${left} lances para usar este poder, contando ${st.turn === game.player ? 'este' : 'o próximo'}.`;
  return `${st.turnsDone[game.player] < DRAFT_TURNS ? 'Primeira' : 'Próxima'} escolha de poder ${left === 1 ? 'depois de mais 1 lance seu' : `depois de mais ${left} lances seus`}.`;
}

/** Linha de ajuda embaixo dos poderes; hoverId = poder com o mouse em cima. */
function renderPowerHint(hoverId = null) {
  const box = $('#power-hint'), t = game.targeting, seen = game.history[game.viewPly], seenNote = seen && noteOf(seen), news = game.over ? '' : latestNews();
  const locked = lockedTurns(game.state, game.player);
  let quiet = false; // nada importante a dizer
  $('#power-cancel').hidden = !t;
  box.classList.toggle('is-active', !!t);
  if (t) {
    const p = getPower(t.id);
    box.innerHTML = `${p.steps[t.picks.length]}.${t.picks.length ? '' : `<small>${p.desc}</small>`}`;
  } else if (hoverId) box.textContent = getPower(hoverId).desc;
  else if (board.drawing) box.textContent = 'Toque numa casa para pintar ou arraste para fazer uma seta. Para voltar a jogar, toque em Marcar.';
  else if (seenNote) box.textContent = seenNote;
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
  else if (e.target.closest('[data-open-draft]')) openDraft();
});
if (!TOUCH) {
  $('#power-bar').addEventListener('mouseover', (e) => renderPowerHint(e.target.closest('[data-use-power]')?.dataset.usePower));
  $('#power-bar').addEventListener('mouseleave', () => renderPowerHint());
} else {
  // tocar num poder do adversário abre a explicação dele; tocar de novo, ou em outro lugar, fecha
  const openTip = (tip) => $$('.foe-power').forEach((b) => b.classList.toggle('is-open', b === tip));
  $('#foe-powers').addEventListener('click', (e) => {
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
$('#start-local').addEventListener('click', startLocal);
$('#start-game').addEventListener('click', async () => {
  if (save.name === null && !(await askName())) return;
  startGame();
});
$('#btn-flip').addEventListener('click', () => { sfx.click(); board.setOrientation(board.orientation === 'w' ? 'b' : 'w'); });
$('#btn-resign').addEventListener('click', async () => {
  if (game.over) return;
  const loser = game.player, winner = other(loser), them = army(loser);
  if (!(await confirmBox('Desistir da partida?', game.local ? `${them[0].toUpperCase()}${them.slice(1)} desistem, e ${army(winner)} vencem.` : 'O bot será declarado vencedor.'))) return;
  leaveMatch();
  endGame(winner, game.local ? `${game.sides[loser].name} desistiu. ${wins(winner)}` : 'Você desistiu da partida.');
  refresh();
});
// o empate combinado é regra oficial, mas só entre duas pessoas e depois que cada uma jogou pelo menos um lance
$('#btn-agree').addEventListener('click', async () => {
  if (game.over) return;
  if (game.history.length < 3) { toast('O empate só vale depois que cada lado fizer um lance.'); return; }
  if (!(await confirmBox('Empatar a partida?', 'Os dois jogadores precisam concordar.', { danger: false }))) return;
  leaveMatch();
  endGame(null, 'Os dois jogadores concordaram com o empate.');
  refresh();
});
$('#btn-menu').addEventListener('click', () => { sfx.click(); quitMatch(); });
/** Sair encerra a partida de vez. Por isso, se ela ainda está valendo, pergunta antes. */
async function quitMatch() {
  if (!game.over && !(await confirmBox('Sair da partida?', 'A partida acaba se você sair. Não dá para continuar depois.'))) return;
  leaveMatch();
  show('menu');
}
function leaveMatch() {
  game.over = true;
  game.token++;
  if (game.thinking) bot.stop();
  setThinking(false);
}
$('#btn-rematch').addEventListener('click', () => (game.local ? startLocal : startGame)());
$('#btn-review').addEventListener('click', () => { $('#modal-result').hidden = true; });
$('#btn-result-menu').addEventListener('click', () => { $('#modal-result').hidden = true; show('menu'); });

// Começa a carregar o Stockfish em segundo plano já no menu
setTimeout(() => bot.warmUp(), 300);
setHistory('replaceState', null); // recarregou a página fora do menu: começa do zero
show('menu');
if (dropped.length) { // os preços mudaram desde a última vez
  persist();
  toast(`${dropped.join(' e ')} ${dropped.length > 1 ? 'saíram' : 'saiu'} do seu inventário: alguns poderes mudaram de preço, e só cabem ${MAX_POINTS} pontos.`, 7000);
}
