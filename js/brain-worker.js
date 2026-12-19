// Roda o cérebro de poderes fora da tela, para o jogo não travar enquanto o bot pensa.
import { Brain } from './brain.js';
import { EnginePool } from './engine.js';

let brain = null;
let base = null; // { id, resolve } à espera do lance normal do Stockfish do nível

onmessage = async ({ data }) => {
  if (data.type === 'wake') brain ??= new Brain(new EnginePool(data.helpers));
  else if (data.type === 'base') { if (base?.id === data.id) base.resolve(data.uci); }
  else if (data.type === 'cancel') brain?.cancel();
  else if (data.type === 'draft') postMessage({ id: data.id, plan: await brain.draft(data.state, { mind: data.mind }).catch(() => null) });
  else if (data.type === 'think') {
    const normal = new Promise((resolve) => { base = { id: data.id, resolve }; });
    const plan = await brain.think(data.state, { mind: data.mind, past: data.past, base: normal });
    postMessage({ id: data.id, plan });
  }
};
