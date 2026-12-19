// As cenas animadas da partida: a tela de batalha, as cartas do Draft e os anúncios de poder.
// Aqui fica só o que se vê; quem decide quando cada cena acontece é o main.js.

import { pieceUrl } from './board.js';
import { sfx } from './sound.js';

const $ = (s) => document.querySelector(s);
/** A pessoa pediu menos movimento no aparelho: as cenas aparecem prontas, sem animação. */
const CALM = matchMedia('(prefers-reduced-motion: reduce)');
const wait = (ms) => new Promise((r) => setTimeout(r, CALM.matches ? 0 : ms));

// ---------------- Tela de batalha ----------------
const SIDE = { w: 'Peças brancas', b: 'Peças pretas' };
const SWIRL = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 12c0-1.7 2.6-1.7 2.9.3.4 2.6-2.4 4.4-5 3.6-3.4-1-4.4-5-2.5-7.9C9.7 4.6 14.7 4.2 17.7 6.9c3.7 3.4 3.3 9.3-.3 12.6"/></svg>';
/** O que cada lado traz: os poderes, três cartas viradas (Draft) ou a sorte (Chaos). */
const ARMS = {
  classic: (powers) => powers.map((p, i) => `<li class="tier-${p.cost}" style="--i:${i}"><span class="p-icon">${p.icon}</span>${p.name}</li>`).join('')
    || '<li class="duel__plain">Sem poderes</li>',
  draft: () => `<li class="duel__deck">${'<i class="card-back"></i>'.repeat(3)}</li><li class="duel__plain">Poderes a cada 3 lances</li>`,
  chaos: () => `<li class="duel__swirl">${SWIRL}</li><li class="duel__plain">A sorte decide os efeitos</li>`,
};
function fighter(el, { name, color, piece, rating, powers, mode, max }) {
  el.className = `duel__half duel__half--${el.dataset.side} is-${color} ${max ? 'is-max' : ''}`;
  el.innerHTML = `<div class="fighter">
    <img class="fighter__piece" src="${pieceUrl(color, piece)}" alt="">
    <div class="fighter__id"><h2></h2><p>${SIDE[color]}${rating ? `, ${rating}` : ''}</p></div>
    <ul class="fighter__arms">${ARMS[mode](powers)}</ul>
  </div>`;
  const title = el.querySelector('h2');
  title.textContent = name; // escrito pela pessoa: nunca como HTML
  title.style.setProperty('--n', Math.max(6, name.length)); // nome comprido, letra menor
}

let endDuel = null;
/** A tela de batalha está aberta? */
export const duelOpen = () => !!endDuel;
export const skipDuel = () => endDuel?.();

/**
 * Os dois lados entram, batem no meio e mostram o que trazem. Resolve quando a cena começa a se abrir
 * para o tabuleiro: sozinha, depois de um tempo, ou quando a pessoa toca na tela.
 */
export function duel({ you, foe, mode, label }) {
  const box = $('#duel'), hold = mode === 'classic' && (you.powers.length || foe.powers.length) ? 5200 : 3600;
  fighter($('#duel-you'), { ...you, mode });
  fighter($('#duel-foe'), { ...foe, mode });
  $('#duel-label').textContent = label;
  box.setAttribute('aria-label', `${you.name} contra ${foe.name}`);
  box.style.setProperty('--hold', `${hold}ms`);
  box.classList.remove('is-over');
  box.hidden = false;
  $('#duel-go').focus({ preventScroll: true });
  sfx.clash();
  return new Promise((resolve) => {
    const timer = setTimeout(() => endDuel?.(), hold);
    endDuel = () => {
      clearTimeout(timer);
      endDuel = null;
      box.classList.add('is-over');
      sfx.start();
      resolve();
      wait(420).then(() => { if (!endDuel) box.hidden = true; }); // a menos que outra partida já tenha começado
    };
  });
}
$('#duel').addEventListener('click', () => skipDuel());

// ---------------- Cartas do Draft ----------------
/** Uma carta grande, de frente e verso: ela entra virada para baixo e se revela no ar. */
export const draftCard = (p, i, tag) => `
  <button class="draft-card tier-${p.cost}" data-draft="${p.id}" style="--i:${i}">
    <span class="draft-card__turn">
      <span class="draft-card__face">
        <span class="gem">${p.icon}</span>
        <span class="draft-card__name">${p.name}</span>
        ${tag}
        <small>${p.desc}</small>
      </span>
      <span class="draft-card__back card-back" aria-hidden="true"></span>
    </span>
  </button>`;

/** A carta escolhida cresce e voa até o lugar dela na partida. As outras caem pelo CSS (.is-leaving). */
export async function flyCard(card, target) {
  if (CALM.matches) return;
  const a = card.getBoundingClientRect(), b = target.getBoundingClientRect();
  const dx = b.left + b.width / 2 - a.left - a.width / 2, dy = b.top + b.height / 2 - a.top - a.height / 2;
  await card.animate([
    { transform: 'none', opacity: 1 },
    { transform: 'scale(1.08)', opacity: 1, offset: 0.35, easing: 'cubic-bezier(.6, 0, .8, .4)' },
    { transform: `translate(${dx}px, ${dy}px) scale(.12)`, opacity: 0.3 },
  ], { duration: 520, easing: 'ease-out', fill: 'forwards' }).finished.catch(() => {});
}

// ---------------- Anúncio de poder ----------------
const timers = {};
/** Faixa inclinada na borda do tabuleiro: a do adversário em cima, a sua embaixo. side: 'foe' ou 'you'. */
export function callOut(side, p, text) {
  const el = $(`#call-${side}`);
  el.className = `power-call power-call--${side} tier-${p.cost}`;
  el.innerHTML = `<div class="p-icon">${p.icon}</div><span>${text}<strong>${p.name}</strong></span>`;
  el.offsetWidth; // recomeça a entrada, mesmo se a faixa anterior ainda estiver na tela
  el.classList.add('on');
  clearTimeout(timers[side]);
  timers[side] = setTimeout(() => el.classList.remove('on'), 2200);
}
/** Tira as faixas da tela: o tabuleiro virou, e "você" agora é a outra pessoa. */
export const hushCalls = () => document.querySelectorAll('.power-call').forEach((el) => el.classList.remove('on'));
