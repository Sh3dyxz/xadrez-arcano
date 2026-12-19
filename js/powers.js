// Catálogo de poderes: o que aparece no inventário e na partida.
// O que cada poder FAZ está em power-rules.js, com o mesmo id.
//
// free:  true = não gasta o turno (usa o poder e depois ainda faz um lance normal)
// desc:  texto para quem usa (seus poderes); foe: o mesmo poder visto por quem joga contra (poderes do adversário)
// steps: instrução mostrada a cada escolha do jogador
// none:  por que o poder está apagado, quando "nenhum alvo válido" não explica bem
// secret: o adversário só fica sabendo que o poder foi usado, não em que peça
//
// O Espelho ainda não existe no jogo (regras em "Xadrez com Poderes").

export const MAX_POINTS = 8;

const svg = (d) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

export const POWERS = [
  {
    id: 'passo', name: 'Passo Lateral', cost: 1, free: false,
    desc: 'Um peão seu anda 1 casa para a esquerda ou para a direita. A casa precisa estar vazia.',
    foe: 'Um peão dele anda 1 casa para o lado.',
    steps: ['Escolha um peão', 'Escolha para que lado ele vai'],
    icon: svg('<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/>'),
  },
  {
    id: 'recuo', name: 'Recuo', cost: 1, free: false,
    desc: 'Um peão seu anda 1 casa para trás. Ele não pode ir para a 1ª fileira nem recupera o avanço duplo.',
    foe: 'Um peão dele volta 1 casa.',
    steps: ['Escolha um peão', 'Confirme a casa de trás'],
    icon: svg('<path d="M12 4v15M6 13l6 6 6-6"/>'),
  },
  {
    id: 'roque', name: 'Roque Tardio', cost: 1, free: false,
    desc: 'Faz o roque mesmo que o rei ou a torre já tenham se movido. Os dois precisam estar nas casas originais, com o caminho livre e sem passar por xeque.',
    foe: 'Ele pode rocar mesmo que o rei ou a torre já tenham se movido.',
    steps: ['Escolha para onde o rei vai'],
    icon: svg('<path d="M6 20h12M7 20V10h10v10M6 10V5h3v2h2V5h2v2h2V5h3v5"/>'),
  },
  {
    id: 'metamorfose', name: 'Metamorfose', cost: 1, free: false,
    desc: 'Transforma um cavalo seu em bispo, ou um bispo em cavalo, na mesma casa.',
    foe: 'Um cavalo dele vira bispo, ou um bispo vira cavalo.',
    steps: ['Escolha um cavalo ou bispo'],
    icon: svg('<path d="M4 9a8 8 0 0 1 14-3l2 2M20 4v4h-4M20 15a8 8 0 0 1-14 3l-2-2M4 20v-4h4"/>'),
  },
  {
    id: 'trote', name: 'Trote', cost: 1, free: false,
    desc: 'Um cavalo seu anda 1 casa em linha reta, para qualquer lado. A casa precisa estar vazia.',
    foe: 'Um cavalo dele anda 1 casa em linha reta, para qualquer lado. Não captura.',
    steps: ['Escolha um cavalo', 'Escolha para onde ele vai'],
    icon: svg('<path d="M5 20.5l2.5-2.2A9 9 0 0 1 4 11a8 8 0 0 1 16 0 9 9 0 0 1-3.5 7.3l2.5 2.2h-5.2v-4.3A5 5 0 0 0 16 11a4 4 0 0 0-8 0 5 5 0 0 0 2.2 5.2v4.3z"/>'),
  },
  {
    id: 'salto', name: 'Salto', cost: 2, free: false,
    desc: 'Um bispo ou torre se move na sua direção normal pulando exatamente 1 peça sua. Não captura.',
    foe: 'Um bispo ou torre dele pula por cima de 1 peça dele mesmo. Não captura.',
    steps: ['Escolha um bispo ou torre', 'Escolha onde aterrissar'],
    icon: svg('<path d="M3 17C5 5 17 5 20 16M16 13l4 3 1-5"/><circle cx="11.5" cy="17" r="2"/>'),
  },
  {
    id: 'marcha', name: 'Marcha Dupla', cost: 2, free: false,
    desc: 'Dois peões seus andam 1 casa para frente cada um, no mesmo turno. Não captura nem promove.',
    foe: 'Dois peões dele andam 1 casa no mesmo turno.',
    steps: ['Escolha o primeiro peão', 'Escolha o segundo peão'],
    icon: svg('<path d="M7 20V5M3 9l4-4 4 4M17 20V5M13 9l4-4 4 4"/>'),
  },
  {
    id: 'camelo', name: 'Cavalo Camelo', cost: 2, free: false,
    desc: 'Um cavalo seu dá um salto em "L" esticado: 3 casas numa direção e 1 para o lado. Pode capturar. Enquanto o poder está disponível, um cavalo seu a essa distância do rei inimigo dá xeque.',
    foe: 'Um cavalo dele salta 3 casas numa direção e 1 para o lado, e pode capturar. A essa distância do seu rei, ele dá xeque.',
    steps: ['Escolha um cavalo', 'Escolha o destino do salto'],
    icon: svg('<path d="M6 20V5h12M14 1.5L18 5l-4 3.5"/><circle cx="6" cy="20" r="1.2"/>'),
  },
  {
    id: 'rastro', name: 'Rastro', cost: 2, free: false,
    desc: 'Uma torre ou bispo seu faz um lance normal, que pode capturar, e deixa uma muralha na casa de onde saiu até o fim do próximo turno do adversário. Não vale se a peça estiver ao lado do rei inimigo.',
    foe: 'Uma torre ou bispo dele faz um lance e deixa uma muralha na casa de onde saiu, durante o seu próximo turno.',
    steps: ['Escolha uma torre ou bispo', 'Escolha o destino'],
    icon: svg('<path d="M3 7h7v10H3zM3 12h7M6.5 7v5M13.5 12H21M18 8.5l3.5 3.5-3.5 3.5"/>'),
  },
  {
    id: 'lanca', name: 'Lança', cost: 2, free: false,
    desc: 'Um peão seu captura uma peça (menos rei e dama) que esteja 2 casas à frente na diagonal, e vai para lá. A casa do meio precisa estar vazia, e ele não pode chegar à última fileira.',
    foe: 'Um peão dele captura uma peça sua (menos rei e dama) 2 casas à frente na diagonal. A casa do meio precisa estar vazia.',
    steps: ['Escolha um peão', 'Escolha a peça inimiga'],
    icon: svg('<path d="M3.5 20.5L15 9M12.5 6.5L20.5 3.5l-3 8z"/>'),
  },
  {
    id: 'trincheira', name: 'Trincheira', cost: 2, free: true,
    desc: 'Um peão seu fica imune a captura por 2 turnos do adversário, mas não pode se mover nesse tempo. Ele continua atacando as casas.',
    foe: 'Um peão dele fica imune a captura por 2 turnos seus, mas preso no lugar.',
    steps: ['Escolha um peão'],
    icon: svg('<path d="M3 19h18M4 15h4v4M16 19v-4h4M8 15l2-3h4l2 3"/><circle cx="12" cy="7" r="2.2"/>'),
  },
  {
    id: 'proibicao', name: 'Proibição', cost: 2, free: true,
    desc: 'O adversário não pode usar nenhum poder no próximo turno dele. Só serve se ele tiver poderes para usar.',
    foe: 'Você não pode usar nenhum poder no seu próximo turno.',
    steps: [],
    none: 'O adversário não tem mais nenhum poder para usar.',
    icon: svg('<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>'),
  },
  {
    id: 'marca', name: 'Marca do Caçador', cost: 2, free: true,
    desc: 'Uma peça inimiga (menos o rei) não pode receber Escudo nem Trincheira nos próximos 3 turnos do adversário. Não tira a proteção que ela já tiver. Só serve se ele tiver um desses dois poderes.',
    foe: 'Uma peça sua (menos o rei) não pode receber Escudo nem Trincheira nos seus próximos 3 turnos.',
    steps: ['Escolha a peça inimiga'],
    none: 'O adversário não tem Escudo nem Trincheira para usar.',
    icon: svg('<circle cx="12" cy="12" r="6.5"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/>'),
  },
  {
    id: 'muralha', name: 'Muralha', cost: 2, free: false,
    desc: 'Ergue um obstáculo numa casa vazia por 2 turnos do adversário. Ninguém passa, para nela ou ataca através dela. Não pode ficar ao lado do rei inimigo.',
    foe: 'Ele ergue um obstáculo numa casa vazia por 2 turnos seus. Ninguém passa nem ataca através dele.',
    steps: ['Escolha uma casa vazia'],
    icon: svg('<path d="M3 5h18v14H3zM3 9.7h18M3 14.3h18M9 5v4.7M15 5v4.7M6 9.7v4.6M12 9.7v4.6M18 9.7v4.6M9 14.3V19M15 14.3V19"/>'),
  },
  {
    id: 'bomba', name: 'Bomba-Relógio', cost: 2, free: false,
    desc: 'Prende uma bomba num peão inimigo. No fim do 3º turno do adversário, o peão explode. Se ele for promovido antes, a bomba some.',
    foe: 'Ele prende uma bomba num peão seu, que explode no fim do seu 3º turno. Escudo ou Trincheira nessa hora salvam o peão.',
    steps: ['Escolha um peão inimigo'],
    icon: svg('<circle cx="10.5" cy="14" r="7"/><path d="M15.5 9l2-2M17.5 7c.5-2 2-2.8 3.5-2.2M10.5 10v4l2.5 1.5"/>'),
  },
  {
    id: 'renascimento', name: 'Renascimento', cost: 2, free: false,
    desc: 'Um peão seu que foi capturado volta numa casa vazia da sua 2ª fileira, como novo.',
    foe: 'Um peão que você capturou volta para a 2ª fileira dele.',
    steps: ['Escolha uma casa da 2ª fileira'],
    icon: svg('<path d="M12 21c-4 0-7-3-7-7 0-5 7-11 7-11s7 6 7 11c0 4-3 7-7 7z"/><path d="M12 21c-1.8 0-3-1.4-3-3.2 0-2.3 3-4.8 3-4.8s3 2.5 3 4.8c0 1.8-1.2 3.2-3 3.2z"/>'),
  },
  {
    id: 'kamikaze', name: 'Kamikaze', cost: 2, free: false,
    desc: 'Um peão seu explode e leva junto um peão inimigo vizinho.',
    foe: 'Um peão dele explode e leva junto um peão seu vizinho.',
    steps: ['Escolha o peão que vai explodir', 'Escolha o peão inimigo'],
    icon: svg('<path d="M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3.5 3.5M15.5 15.5L19 19M19 5l-3.5 3.5M8.5 15.5L5 19"/>'),
  },
  {
    id: 'bateevolta', name: 'Bate e Volta', cost: 3, free: false,
    desc: 'Um cavalo seu captura uma peça (menos o rei) com um salto normal e volta na hora para a casa de onde saiu.',
    foe: 'Um cavalo dele captura uma peça sua e volta na hora para a casa de onde saiu.',
    steps: ['Escolha um cavalo', 'Escolha a peça inimiga'],
    icon: svg('<path d="M4 20V9.5a5.5 5.5 0 0 1 11 0V16M11.5 12.5L15 16l3.5-3.5M19 4l2.5 2.5M21.5 4L19 6.5"/>'),
  },
  {
    id: 'cerco', name: 'Cerco', cost: 3, free: false,
    desc: 'Captura uma peça inimiga (menos rei e dama) que esteja encostada em 2 ou mais peças suas. O seu rei não conta.',
    foe: 'Ele captura uma peça sua (menos rei e dama) que esteja encostada em 2 ou mais peças dele.',
    steps: ['Escolha a peça cercada'],
    icon: svg('<circle cx="12" cy="12" r="2"/><path d="M12 2.5V7M10 5l2 2 2-2M12 21.5V17M10 19l2-2 2 2M2.5 12H7M5 10l2 2-2 2M21.5 12H17M19 10l-2 2 2 2"/>'),
  },
  {
    id: 'veterano', name: 'Veterano', cost: 3, free: false,
    desc: 'Pelo resto da partida, um peão seu também pode capturar a peça que estiver 1 casa reto à frente dele, e o rei inimigo não pode parar ali. Acaba se ele for promovido.',
    foe: 'Pelo resto da partida, um peão dele também pode capturar 1 casa reto para a frente. Seu rei não pode parar ali.',
    steps: ['Escolha um peão'],
    icon: svg('<path d="M7.5 2.5L12 10l4.5-7.5"/><circle cx="12" cy="15.5" r="6"/><path d="M12 12.6l.9 1.8 2 .3-1.5 1.4.4 2-1.8-1-1.8 1 .4-2-1.5-1.4 2-.3z"/>'),
  },
  {
    id: 'trocainimiga', name: 'Troca Inimiga', cost: 3, free: false,
    desc: 'Duas peças inimigas vizinhas (menos rei e dama) trocam de casa. Peões não podem parar na 1ª nem na última fileira.',
    foe: 'Duas peças suas vizinhas (menos rei e dama) trocam de casa.',
    steps: ['Escolha uma peça inimiga', 'Escolha a vizinha que troca com ela'],
    icon: svg('<circle cx="5" cy="12" r="2.5"/><circle cx="19" cy="12" r="2.5"/><path d="M6.5 6.5c3-3 8-3 11 0M17.5 3v3.5H14M17.5 17.5c-3 3-8 3-11 0M6.5 21v-3.5H10"/>'),
  },
  {
    id: 'troca', name: 'Troca de Lugar', cost: 3, free: false,
    desc: 'Duas peças suas vizinhas trocam de casa. O rei não participa, e peões não podem parar na 1ª nem na última fileira.',
    foe: 'Duas peças vizinhas dele trocam de casa.',
    steps: ['Escolha uma peça', 'Escolha a vizinha que troca com ela'],
    icon: svg('<path d="M4 8h15l-4-4M20 16H5l4 4"/>'),
  },
  {
    id: 'empurrao', name: 'Empurrão', cost: 3, free: true,
    desc: 'Empurra um peão inimigo 1 casa para trás, e você ainda faz o seu lance. A casa precisa estar vazia.',
    foe: 'Ele empurra um peão seu 1 casa para trás e ainda faz um lance.',
    steps: ['Escolha um peão inimigo', 'Confirme para onde ele vai'],
    icon: svg('<path d="M4 4v16M8 12h9M13 8l4 4-4 4"/><path d="M21 9v6"/>'),
  },
  {
    id: 'escudo', name: 'Escudo', cost: 3, free: true,
    desc: 'Uma peça sua (menos rei e dama) não pode ser capturada no próximo turno do adversário. Se ela der xeque, o escudo quebra.',
    foe: 'Uma peça dele (menos rei e dama) não pode ser capturada no seu próximo turno.',
    steps: ['Escolha a peça a proteger'],
    icon: svg('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>'),
  },
  {
    id: 'vinganca', name: 'Vingança', cost: 3, free: true, secret: true,
    desc: 'Marca em segredo uma peça sua (menos o rei) por 2 turnos do adversário. Se ela for capturada, a peça que a capturou fica congelada por 3 turnos dele. O rei não congela.',
    foe: 'Ele marca em segredo uma peça dele, por 2 turnos seus. Se você a capturar, a sua peça fica congelada por 3 turnos seus. O rei não congela.',
    steps: ['Escolha a peça que será vingada'],
    icon: svg('<path d="M12 2.5l2.5 4.5v7h-5V7zM6.5 14h11M12 14v5.5M10 20.5h4"/>'),
  },
  {
    id: 'guardacostas', name: 'Guarda-Costas', cost: 3, free: true,
    desc: 'Um peão seu protege uma peça encostada nele (menos o rei) no próximo turno do adversário. Se ela for capturada, o peão cai no lugar dela, e ela vai para a casa do peão.',
    foe: 'Um peão dele protege uma peça encostada nele no seu próximo turno. Se você a capturar, leva só o peão, e a peça vai para a casa dele.',
    steps: ['Escolha a peça a proteger', 'Escolha o peão que a protege'],
    icon: svg('<circle cx="8.5" cy="6.5" r="3.2"/><path d="M2.5 20c0-4.5 2.5-7 6-7 1 0 2 .2 2.8.7"/><path d="M17 10.5l4.5 1.6V16c0 2.7-2 4.4-4.5 5.2-2.5-.8-4.5-2.5-4.5-5.2v-3.9z"/>'),
  },
  {
    id: 'portal', name: 'Portal', cost: 3, free: false,
    desc: 'Abre dois portais em casas vazias, por 4 turnos do adversário. A primeira peça que parar num deles, sua ou do adversário, sai na hora pelo outro, e os dois se fecham. Um peão não sai na 1ª nem na última fileira: ele fica onde parou.',
    foe: 'Ele abre dois portais por 4 turnos seus. A primeira peça que parar num deles, sua ou dele, sai na hora pelo outro, e os dois se fecham.',
    steps: ['Escolha a casa do primeiro portal', 'Escolha a casa do segundo portal'],
    icon: svg('<ellipse cx="5.5" cy="12" rx="3" ry="8"/><ellipse cx="18.5" cy="12" rx="3" ry="8"/><path d="M10.5 12h3"/>'),
  },
  {
    id: 'promocao', name: 'Promoção Antecipada', cost: 3, free: false,
    desc: 'Um peão seu na 6ª fileira é promovido na hora, na mesma casa, a cavalo ou bispo.',
    foe: 'Um peão dele que chegou à 6ª fileira vira cavalo ou bispo na hora.',
    steps: ['Escolha um peão na 6ª fileira', 'Escolha a peça'],
    icon: svg('<path d="M5 18h14M5 18L3.5 7.5 8.5 11 12 5l3.5 6 5-3.5L19 18"/>'),
  },
  {
    id: 'congelar', name: 'Congelar', cost: 4, free: true,
    desc: 'Uma peça inimiga (menos rei e dama) não pode se mover no próximo turno do adversário. Ela continua atacando. Não pode deixá-lo sem lances.',
    foe: 'Uma peça sua (menos rei e dama) não pode se mover no seu próximo turno.',
    steps: ['Escolha a peça inimiga'],
    icon: svg('<path d="M12 2v20M4.9 6.5l14.2 11M19.1 6.5L4.9 17.5"/><path d="M9 4l3 2 3-2M9 20l3-2 3 2"/>'),
  },
  {
    id: 'coroacao', name: 'Coroação Temporária', cost: 4, free: true,
    desc: 'Neste turno, uma torre ou bispo seu pode se mover como dama, até para capturar.',
    foe: 'Por um turno, uma torre ou bispo dele se move como dama e pode capturar.',
    steps: ['Escolha uma torre ou bispo'],
    icon: svg('<path stroke-dasharray="2.4 2.8" d="M5 15.5L3.5 5.5 8.5 9 12 3l3.5 6 5-3.5-1.5 10z"/><path d="M6 20h12"/>'),
  },
  {
    id: 'divisao', name: 'Divisão', cost: 4, free: false,
    desc: 'Cria um peão novo numa casa vazia ao lado ou atrás de um peão seu. Só se você tiver menos de 8 peões.',
    foe: 'Ele cria um peão novo ao lado ou atrás de um peão dele.',
    steps: ['Escolha um peão', 'Escolha onde nasce o peão novo'],
    none: 'Você precisa ter menos de 8 peões e uma casa livre ao lado ou atrás de um deles.',
    icon: svg('<circle cx="7.5" cy="12" r="4.5"/><circle cx="17" cy="12" r="4.5" stroke-dasharray="2.4 2.5"/><path d="M12 3v3M12 18v3"/>'),
  },
  {
    id: 'trocareal', name: 'Troca Real', cost: 6, free: false,
    desc: 'Um peão seu e a sua dama trocam de casa, estejam onde estiverem. O peão pode parar na 1ª fileira, mas não na última.',
    foe: 'Um peão dele e a dama dele trocam de casa, estejam onde estiverem.',
    steps: ['Escolha o peão', 'Confirme na dama'],
    icon: svg('<path d="M3 12L2 4.5 5.5 7 8 3l2.5 4L14 4.5 13 12z"/><circle cx="18" cy="14" r="2.2"/><path d="M15 21h6M16 21l1-4.8M20 21l-1-4.8M4 16c0 3 2 5 6 5M8 18.5l2.2 2.5L8 23"/>'),
  },
];

export const getPower = (id) => POWERS.find((p) => p.id === id);
export const totalCost = (ids) => ids.reduce((s, id) => s + getPower(id).cost, 0);
