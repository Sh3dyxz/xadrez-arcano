// Os efeitos do jogo, separados em positivos e negativos. Efeito é o que continua valendo depois que
// um poder foi usado. Os outros poderes são lances especiais: agem na hora e não deixam nada.
//
// good:    true = positivo, ajuda quem está com ele; false = negativo, atrapalha
// drawn:   true = o modo Chaos sorteia (ver chaos.js). Só os que ficam em uma peça e valem a pena sem poderes: a Marca não
// rare:    true = sai menos no sorteio, por ser forte demais para aparecer toda hora
// powers:  os poderes que causam o efeito (ver powers.js)
// short:   nome curto, para caber em cima da peça
// got:     como contar que uma peça recebeu o efeito (@ = "a" ou "o", conforme a peça)
// text:    o que ele faz, na lista de efeitos do modo Chaos

export const EFFECTS = [
  {
    id: 'shield', good: true, drawn: true, powers: ['escudo'], name: 'Escudo', got: 'ganhou Escudo',
    text: 'A peça não pode ser capturada no próximo turno do adversário. Quebra se ela der xeque.',
  },
  {
    id: 'trench', good: true, drawn: true, powers: ['trincheira'], name: 'Trincheira', got: 'ganhou Trincheira',
    text: 'O peão não pode ser capturado por 2 turnos do adversário, mas fica preso no lugar.',
  },
  {
    id: 'guard', good: true, drawn: true, powers: ['guardacostas'], name: 'Guarda-Costas', got: 'ganhou Guarda-Costas',
    text: 'Se a peça for capturada no próximo turno do adversário, quem cai é o peão encostado nela.',
  },
  {
    id: 'vengeance', good: true, drawn: true, powers: ['vinganca'], name: 'Vingança', got: 'ganhou Vingança',
    text: 'Por 2 turnos do adversário, a peça que a capturar fica congelada por 3 turnos. Ele não sabe em qual ela está.',
  },
  {
    id: 'crown', good: true, drawn: true, powers: ['coroacao'], name: 'Coroação Temporária', short: 'Coroação', got: 'ganhou a Coroação',
    text: 'No próximo turno do dono, a torre ou o bispo também anda como dama.',
  },
  {
    id: 'veteran', good: true, drawn: true, rare: true, powers: ['veterano'], name: 'Veterano', got: 'virou Veterano',
    text: 'Até o fim da partida, o peão também captura reto para a frente, e o rei inimigo não pode parar ali.',
  },
  {
    id: 'portal', good: true, drawn: false, powers: ['portal'], name: 'Portal',
    text: 'Liga duas casas: a primeira peça que parar numa delas, de qualquer lado, sai na outra, e ele se fecha.',
  },
  {
    id: 'frozen', good: false, drawn: true, powers: ['congelar'], name: 'Congelada', got: 'ficou congelad@',
    text: 'A peça não pode se mover no próximo turno do dono. O gelo da Vingança dura 3.',
  },
  {
    id: 'bomb', good: false, drawn: true, rare: true, powers: ['bomba'], name: 'Bomba-Relógio', short: 'Bomba', got: 'ganhou uma bomba',
    text: 'O peão explode no fim do 3º turno do dono. Só Escudo ou Trincheira nessa hora o salvam.',
  },
  {
    id: 'marked', good: false, drawn: false, powers: ['marca'], name: 'Marca do Caçador', short: 'Marca', got: 'recebeu a Marca',
    text: 'A peça não pode receber Escudo nem Trincheira por 3 turnos do dono.',
  },
  {
    id: 'wall', good: false, drawn: false, powers: ['muralha', 'rastro'], name: 'Muralha',
    text: 'Fecha uma casa por um tempo: ninguém para nela nem passa por ela.',
  },
  {
    id: 'ban', good: false, drawn: false, powers: ['proibicao'], name: 'Proibição',
    text: 'O adversário passa um turno sem poder usar poderes.',
  },
];

export const getEffect = (id) => EFFECTS.find((e) => e.id === id);
/** O efeito que um poder deixa; undefined se ele é só um lance especial. */
export const effectOf = (power) => EFFECTS.find((e) => e.powers.includes(power));
