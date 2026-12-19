// As salas do multiplayer. Por enquanto só existem os códigos: nada aqui fala com a internet ainda, e por isso
// nenhuma sala abre de verdade. As telas (main.js) já estão prontas para quando essa parte chegar.

/** Quantas letras tem o código de uma sala. */
export const CODE_LENGTH = 5;
/** Sem vogais, para nunca formar uma palavra, e sem o que se confunde ao ditar ou ler: 0 e O, 1, I e L. */
const LETTERS = 'BCDFGHJKMNPQRSTVWXYZ23456789';

/** Um código novo, ao acaso. */
export const newCode = () => Array.from(crypto.getRandomValues(new Uint32Array(CODE_LENGTH)), (n) => LETTERS[n % LETTERS.length]).join('');

/** O que a pessoa digitou ou colou, só com as letras que um código pode ter. */
export const cleanCode = (text) => [...text.toUpperCase()].filter((c) => LETTERS.includes(c)).slice(0, CODE_LENGTH).join('');
