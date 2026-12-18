import {
  auth, db, storage,
  createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut,
  onAuthStateChanged, sendPasswordResetEmail,
  collection, doc, setDoc, updateDoc, deleteDoc, addDoc, getDoc, getDocs,
  onSnapshot, query, where, writeBatch, increment, arrayUnion, serverTimestamp,
  storageRef, uploadBytes, getDownloadURL, deleteObject,
} from './firebase-init.js';

/* ============================================================
   CONSTANTES
   ============================================================ */
/* Tamanhos de camisa, na ordem em que a bateria pensa neles — do menor para o
   maior. A ordem importa: é ela que a encomenda de camisas usa para listar os
   tamanhos (alfabética poria GG antes de P). Tamanho novo entra aqui e aparece
   sozinho no cadastro, na inscrição, na edição do admin e na encomenda; quem já
   escolheu um tamanho antigo continua com ele até trocar. */
const CAMISAS = ["P", "M", "G", "GG", "XGG", "G1", "G2", "G3", "G4"];
const PLANOS = {
  avista:    { label: "À vista", parcelas: 1 },
  duasVezes: { label: "2x",      parcelas: 2 },
  tresVezes: { label: "3x",      parcelas: 3 },
};
const STATUS_ORDEM = ["Isenta", "Sem plano", "No prazo", "Atrasado", "Quitado"];

const DEFAULT_POSICOES = [
  { nome: "Agogô", isenta: false, percussao: true }, { nome: "Caixa", isenta: false, percussao: true },
  { nome: "Cuíca", isenta: false, percussao: true }, { nome: "Repique", isenta: false, percussao: true },
  { nome: "Rocar/Ganzá", isenta: false, percussao: true },
  { nome: "Surdo 1", isenta: false, percussao: true }, { nome: "Surdo 2", isenta: false, percussao: true },
  { nome: "Surdo 3", isenta: false, percussao: true }, { nome: "Tamborim", isenta: false, percussao: true },
  { nome: "Apoio", isenta: true, percussao: false }, { nome: "Breguete", isenta: true, percussao: false },
  { nome: "Harmonia", isenta: true, percussao: false }, { nome: "Princesa/Rainha", isenta: true, percussao: false },
  { nome: "Voz", isenta: true, percussao: false }, { nome: "Mestre", isenta: true, percussao: false },
  { nome: "Produção", isenta: true, percussao: false }, { nome: "Metais", isenta: true, percussao: false },
];
/* Quem NÃO é naipe de percussão, quando a posição ainda não tiver a marcação
   feita à mão. É só o ponto de partida: a marcação de cada posição manda, e
   está no painel (Posições → "Toca percussão"). Sem essa lista, toda posição
   cadastrada antes desta mudança cairia na tabela de quem toca — inclusive Voz
   e Produção —, e o percentual da bateria nasceria errado. */
const FORA_DA_PERCUSSAO_PADRAO = [
  "apoio", "breguete", "bregato", "breguete / bregato", "diretor", "diretoria",
  "guitarra", "metal", "metais", "harmonia", "mestre", "outro", "producao",
  "princesa/rainha", "princesa", "rainha", "voz",
];
const DEFAULT_PRECOS = {
  chavePix: "",
  avista:    { valor: 210, prazos: [""] },
  duasVezes: { valor: 230, prazos: ["", ""] },
  tresVezes: { valor: 250, prazos: ["", "", ""] },
};

/* Estados possíveis de uma edição do carnaval. */
const EDICAO_STATUS = {
  preparando: { label: "Em preparação", cls: "badge-warning", sub: "Ainda não liberada — não aparece para os batuqueiros no site" },
  aberta:     { label: "Aberta",        cls: "badge-good",    sub: "Em andamento — os batuqueiros estão usando" },
  encerrada:  { label: "Encerrada",     cls: "badge-isenta",  sub: "Histórico — ninguém edita mais, nem o admin" },
};

/* ============================================================
   CAMINHOS NO BANCO
   ------------------------------------------------------------
   Os dados permanentes de cada pessoa (nome, nascimento, contato e os acessos
   de organização) ficam em /pessoas/{uid} e valem para sempre. Tudo o que muda
   de um carnaval para o outro (posição, camisa, se vai tocar, isenção,
   pagamento, ensaios, músicas, preços, presença) vive dentro da edição
   correspondente, em /edicoes/{id}/..., de modo que um ano nunca se mistura
   com o outro e o histórico fica preservado.

   O id de uma edição é "ano-sequência" (ex: 2027-1, 2027-2): no Firestore o id
   de um documento é imutável, e a data do desfile muda com frequência — usar a
   data como id deixaria o identificador permanentemente errado. O ano não muda,
   a sequência cobre o caso de desfilar duas vezes no mesmo ano, e a data real
   fica no campo dataDoCarnaval, livre para editar.
   ============================================================ */
const P = {
  pessoas:    ()          => collection(db, "pessoas"),
  pessoa:     (uid)       => doc(db, "pessoas", uid),
  // Contato (celular e data de nascimento) fica FORA de /pessoas de propósito:
  // /pessoas é lido por qualquer pessoa logada (é o que monta a lista da bateria,
  // a presença e o histórico), e regra do Firestore não filtra campo — só
  // documento. Separando, o celular e o nascimento só podem ser lidos pelo
  // próprio dono e pela organização. Ver firestore.rules, match /contatos/{uid}.
  contatos:   ()          => collection(db, "contatos"),
  contato:    (uid)       => doc(db, "contatos", uid),
  // Repertório de antes do site existir (planilha de 2011 a 2026). Fica fora das
  // edições porque não é dado de um carnaval gerenciado aqui — é arquivo: só o
  // nome da música e em que anos ela tocou.
  repertorioHistorico: ()   => collection(db, "repertorioHistorico"),
  musicaHistorica:     (id) => doc(db, "repertorioHistorico", id),
  // WikiBrega: a enciclopédia do bloco. Fica FORA das edições de propósito —
  // uma história atravessa carnavais, e amarrá-la a um ano faria o verbete
  // sumir quando o carnaval em contexto mudasse.
  wiki:       ()          => collection(db, "wiki"),
  verbete:    (id)        => doc(db, "wiki", id),
  versoes:    (id)        => collection(db, "wiki", id, "versoes"),
  versao:     (id, vid)   => doc(db, "wiki", id, "versoes", vid),
  midias:     (id)        => collection(db, "wiki", id, "midias"),
  midia:      (id, mid)   => doc(db, "wiki", id, "midias", mid),
  comentarios: (id)       => collection(db, "wiki", id, "comentarios"),
  comentario: (id, cid)   => doc(db, "wiki", id, "comentarios", cid),
  edicoes:    ()          => collection(db, "edicoes"),
  edicao:     (eid)       => doc(db, "edicoes", eid),
  inscricoes: (eid)       => collection(db, "edicoes", eid, "inscricoes"),
  inscricao:  (eid, uid)  => doc(db, "edicoes", eid, "inscricoes", uid),
  // Dinheiro (forma de pagamento, total pago e isenção) fica FORA da inscrição
  // pelo mesmo motivo do contato: a inscrição é lida por qualquer pessoa logada
  // — é dela que saem a lista de naipes, a presença e a contagem de camisas — e
  // regra do Firestore filtra documento, não campo. Enquanto esses três campos
  // moravam ali, qualquer cadastrado conseguia ler, pelo console do navegador,
  // quanto cada pessoa da bateria pagou e quem está isento. Separando, só o
  // próprio dono e a organização leem. Ver firestore.rules,
  // match /edicoes/{eid}/financeiro/{uid}.
  financeiros: (eid)      => collection(db, "edicoes", eid, "financeiro"),
  financeiro: (eid, uid)  => doc(db, "edicoes", eid, "financeiro", uid),
  posicoes:   (eid)       => collection(db, "edicoes", eid, "posicoes"),
  posicao:    (eid, id)   => doc(db, "edicoes", eid, "posicoes", id),
  ensaios:    (eid)       => collection(db, "edicoes", eid, "ensaios"),
  ensaio:     (eid, id)   => doc(db, "edicoes", eid, "ensaios", id),
  musicas:    (eid)       => collection(db, "edicoes", eid, "musicas"),
  musica:     (eid, id)   => doc(db, "edicoes", eid, "musicas", id),
  precos:     (eid)       => doc(db, "edicoes", eid, "config", "precos"),
  pagamentos: (eid)       => collection(db, "edicoes", eid, "pagamentos"),
  presencas:  (eid)       => collection(db, "edicoes", eid, "presencas"),
  presenca:   (eid, id)   => doc(db, "edicoes", eid, "presencas", id),
  // Quem entrou no site e em que dias, um documento por pessoa por mês. Fica
  // FORA das edições porque não é dado de carnaval: é uso do site, e a conta
  // de novembro não muda quando o carnaval em contexto muda. Um documento por
  // pessoa (e não um só por mês, com todo mundo dentro) por dois motivos: a
  // regra do Firestore consegue dizer "cada um escreve o seu", e 90 pessoas
  // entrando na mesma noite de ensaio não disputam a escrita do mesmo papel.
  // Encomenda de peles e adesivos daquele carnaval. O catálogo (o que está à
  // venda, com tamanho e preço) é lido por qualquer pessoa logada — é a lista de
  // preços. Já o PEDIDO de cada um envolve dinheiro, então fica numa coleção
  // própria, lida só pelo dono e pela organização, pelo mesmo motivo de
  // /financeiro: regra do Firestore filtra documento, não campo.
  loja:       (eid)       => collection(db, "edicoes", eid, "loja"),
  lojaItem:   (eid, id)   => doc(db, "edicoes", eid, "loja", id),
  lojaConfig: (eid)       => doc(db, "edicoes", eid, "config", "loja"),
  pedidos:    (eid)       => collection(db, "edicoes", eid, "pedidos"),
  pedido:     (eid, uid)  => doc(db, "edicoes", eid, "pedidos", uid),
  acessos:    (mes)       => collection(db, "metricas", mes, "acessos"),
  acesso:     (mes, uid)  => doc(db, "metricas", mes, "acessos", uid),
};

/* ============================================================
   ESTADO EM MEMÓRIA (espelho local do Firestore, mantido sempre
   atualizado por listeners onSnapshot)
   ============================================================ */
let fbUser = null;          // usuário do Firebase Auth (ou null)
let pessoaLoaded = false;   // true assim que o listener de pessoas/{uid} respondeu 1x
let myPessoa = null;        // { id, ...campos } de pessoas/{uid} do usuário logado
let myLegado = null;        // cadastro do formato antigo (/users/{uid}), só até a importação
let legadoConsultado = false;
let pessoasCache = [];      // todas as pessoas cadastradas (dados permanentes)
/* uid -> { celular, dataNascimento }. Para um batuqueiro comum contém só o
   próprio contato; para o admin, o de todo mundo. É a diferença entre os dois
   listeners de /contatos, e ela é imposta pelas regras do Firestore — não é só
   uma escolha da tela. */
let contatosCache = {};
/* Repertório histórico: [{ id, nome, anos: ["2026", ...] }]. Carregado sob
   demanda, junto do histórico geral — não é dado do dia a dia. */
let repertorioHistorico = null;
let repertorioHistoricoCarregando = false;
let repertorioHistoricoFalhou = false;
let edicoesCache = [];      // todas as edições do carnaval
let inscricoesCache = [];   // inscrições da edição em contexto
let posicoesCache = [];
let ensaiosCache = [];
let musicasCache = [];
let precosCache = null;
let presencasCache = {};    // uid -> { ensaioId: true/false }
let myPagamentos = [];      // só os pagamentos do próprio usuário logado, na edição em contexto
/* uid -> { formaPagamento, totalPago, isencaoManual } da edição em contexto.
   O admin recebe a coleção inteira; quem não é admin recebe só o próprio
   documento, que é o que as regras permitem ler. */
let financeiroCache = {};
/* Encomenda de peles e adesivos da edição em contexto.
   lojaCache: o catálogo (o que está à venda, com tamanho e preço).
   lojaConfigCache: a arte, o aviso e se a encomenda está aberta.
   pedidosCache: uid -> pedido. O admin recebe a coleção inteira; quem não é
   admin recebe só o próprio documento, que é o que as regras deixam ler. */
let lojaCache = [];
let lojaConfigCache = null;
let pedidosCache = {};
let pedidosListenerPara = "";
/* Células de presença com gravação em andamento, para o segundo clique não
   recalcular o novo valor em cima de um cache que ainda não voltou. */
const presencasEmVoo = new Set();
/* Comprovantes sendo gravados agora, por id. Mesmo motivo de presencasEmVoo:
   o botão não desabilita e o retorno só vem no toast, segundos depois. */
const pagsEmVoo = new Set();

/* WikiBrega. A lista de verbetes é carregada com um listener (é pequena e muda
   pouco); o conteúdo de um verbete aberto — texto, mídias e versões — é buscado
   sob demanda, porque ninguém precisa do histórico de todos os verbetes. */
let wikiCache = null;            // null = ainda não carregou
let wikiAberto = null;           // { id, verbete, midias, versoes } do verbete em tela
let wikiCarregando = false;
/* Mídias por verbete, para a LISTA poder mostrar o verbete inteiro — texto e
   fotos — sem obrigar ninguém a clicar. Carregadas uma vez por verbete e
   guardadas aqui; a conversa e o histórico continuam sob demanda, porque esses
   sim só interessam a quem abriu. */
let wikiMidiasCache = {};
let wikiMidiasCarregando = false;
const unsub = { myPessoa: null, pessoas: null, edicoes: null, meuContato: null, contatos: null, wiki: null };
const unsubEd = { inscricoes: null, posicoes: null, ensaios: null, musicas: null, precos: null, presencas: null, myPagamentos: null, financeiro: null, loja: null, lojaConfig: null, pedidos: null };
let edicaoListenersFor = null;  // id da edição para a qual os listeners acima estão ativos
/* Quais listeners da edição já entregaram o primeiro resultado. Enquanto não
   entregaram, os caches estão vazios porque ainda não carregaram — e não porque
   a edição esteja vazia de verdade. Confundir as duas coisas fazia a caixa
   "carregar padrões" piscar a cada troca de edição; um clique nesse instante
   duplicava as 17 posições e sobrescrevia os valores da anuidade. */
let edicaoCarregou = { posicoes: false, precos: false, musicas: false, inscricoes: false };
/* true assim que o listener de /edicoes respondeu pela primeira vez. Antes disso
   não dá para saber se existe carnaval em andamento — e afirmar que não existe
   (ou que a pessoa não está inscrita) é pior do que dizer "carregando". */
let edicoesLoaded = false;
const pagamentosMigradosPara = new Set(); // edições cuja migração de pagamentos próprios já foi tentada

const session = {
  view: "landing",
  draftUser: null,
  errors: {},
  editingMyData: false,
  addPayOpenFor: null,
  presencaFiltro: [],
  presencaEnsaioFiltro: [],
  /* Qual ensaio está na tela da presença: o id de um ensaio ou "todos". Vazio
     quer dizer "ainda não escolhi", e a tela abre no ensaio mais recente que já
     aconteceu — é esse que quem entra quer ver. */
  presencaEnsaioSel: "",
  adminPessoasFiltro: [],
  relatorioFiltroStatus: [],
  relatorioFiltroPosicao: [],
  adminEditingUser: null,
  posicoesDraft: null,
  musicasDraft: null,
  ensaioMusicasAberto: null,
  ensaioMusicasDraft: null,
  edicaoId: null,             // edição em contexto (null = usar a que estiver aberta)
  novaEdicaoAberta: false,    // formulário de "criar nova edição" visível
  novaEdicaoAno: null,
  novaEdicaoNome: "",
  novaEdicaoData: "",
  emailDigitado: "",
  wikiId: null,               // verbete aberto
  wikiEditando: false,
  wikiDraft: null,            // { titulo, texto } enquanto edita
  wikiBusca: "",
  wikiHistoricoAberto: false,
  wikiSalvando: false,
  wikiSubindo: false,         // upload de mídia em andamento
  wikiProgresso: "",          // "2 de 5" enquanto sobe um lote de fotos
  wikiComentando: false,
  wikiComentarioDraft: "",
  wikiFotoAberta: null,       // { verbeteId, midiaId } da foto aberta em tela cheia
  videosBusca: "",
  videosTodos: false,         // na tela de vídeos, mostrar também outros carnavais
  anexandoPara: null,         // id do pagamento cujo comprovante está subindo
  imagemAberta: null,         // url da arte da encomenda aberta em tela cheia
  pedidoNovoItem: "",         // item escolhido na linha de acrescentar
  pedidoNovaQtd: 1,
  pedidoDraft: null,          // rascunho da encomenda de peles e adesivos
  pedidoSalvando: false,
  lojaSubindoArte: false,
  acessosMes: null,           // "aaaa-mm" escolhido na tela de acessos
  acessos: null,              // { mes, linhas } carregado sob demanda
  acessosBusy: false,
  historico: null,            // carregado sob demanda em "Meu histórico"
  historicoBusy: false,
  histGeral: null,            // carregado sob demanda no "Histórico geral" do admin
  histGeralBusy: false,
  histFiltro: "",
  repHistFiltro: "",
  repHistOrdem: "alfabetica",
  repSugestaoFiltro: "",
  setDestino: 1,
  repAdminBusca: "",
  repAdminFiltroSet: [],
  repAdminFiltroNova: [],
  repAdminFiltroTom: [],
  repAdminFiltroCantor: [],
  repAdminFiltroStatus: [],
  repBusca: "",
  repFiltroSet: [],
  repFiltroTom: [],
  repFiltroCantor: [],
  repFiltroEnsaio: [],
  repFiltroNova: [],
  repFiltroQtdEnsaios: [],
  repFiltroVideo: [],
  repOrdemCol: "",
  repOrdemDir: "asc",
  multiAberto: null,
  relatorioFiltroPago: [],
  relatorioFiltroSaldo: [],
  // Comprovantes da pessoa que o admin está editando. Carregados sob demanda —
  // não faz sentido manter um listener aberto para os pagamentos de todo mundo.
  pagsDoEditado: null,
  pagsDoEditadoDe: null,
  pagsDoEditadoBusy: false,
  draftInscricao: null,           // pré-preenchimento da tela de confirmar inscrição
  draftInscricaoDeEdicao: null,   // de qual edição veio esse pré-preenchimento
  draftInscricaoCarregadaPara: null,
  acabouDeCadastrar: false,
  busy: {},
};

/* Ordena posições (ou músicas — qualquer lista com campo .nome) em ordem alfabética, ignorando maiúsculas/acentos. */
function ordenarPosicoesAlfabetica(lista) {
  return [...lista].sort((a, b) => (a.nome || "").localeCompare(b.nome || "", "pt-BR", { sensitivity: "base" }));
}
const ordenarMusicasAlfabetica = ordenarPosicoesAlfabetica;

/* ------------------------------------------------------------
   Ordem de execução do repertório
   ------------------------------------------------------------
   O repertório do carnaval não é uma lista alfabética: é a ordem em que a
   bateria vai tocar, dividida em dois sets. Cada música guarda em que set entra
   (`set`, 1 ou 2) e a posição dentro dele (`ordem`, 1 em diante).

   Música gravada antes destes campos existirem não tem nenhum dos dois. Em vez
   de exigir uma migração, o padrão é set 1 e ordem infinita: ela cai no fim do
   set 1, em ordem alfabética, e recebe número de verdade na primeira vez que
   alguém reordenar o set. Ninguém some da tela por causa da atualização.
   ------------------------------------------------------------ */
const SETS_DO_CARNAVAL = [1, 2];
function setDaMusica(m) { return m && Number(m.set) === 2 ? 2 : 1; }
function ordemDaMusica(m) {
  const n = m && Number(m.ordem);
  return isFinite(n) && n > 0 ? n : Infinity;
}
/* Ordem de execução: set, depois posição dentro do set, e o nome só para
   desempatar quem ainda não tem posição. */
function ordenarRepertorio(lista) {
  return [...(lista || [])].sort((a, b) =>
    setDaMusica(a) - setDaMusica(b) ||
    ordemDaMusica(a) - ordemDaMusica(b) ||
    (a.nome || "").localeCompare(b.nome || "", "pt-BR", { sensitivity: "base" }));
}
function musicasDoSet(lista, set) {
  return ordenarRepertorio((lista || []).filter(m => setDaMusica(m) === set));
}
/* Próxima posição livre do set. Contar quantas músicas existem não serve: música
   antiga não tem `ordem` (vale Infinito e fica no fim), e remover uma do meio
   deixa buraco na numeração. Nos dois casos "quantidade + 1" devolvia um número
   JÁ USADO, e a música nova aparecia no meio do set — ou empatada com outra,
   com o desempate caindo na ordem alfabética. */
function proximaOrdemDoSet(lista, set) {
  const ordens = (lista || []).filter(m => setDaMusica(m) === set)
    .map(m => ordemDaMusica(m)).filter(n => isFinite(n));
  return (ordens.length ? Math.max(...ordens) : 0) + 1;
}
/* Renumera cada set de 1 a n e devolve só o que mudou de lugar — é o que vai
   para o banco. Renumerar tudo (em vez de trocar duas posições) conserta de
   quebra a lista antiga, que não tinha número nenhum. */
function diffDeOrdenacao(listaFinalPorSet, original) {
  const mudancas = [];
  SETS_DO_CARNAVAL.forEach(set => {
    (listaFinalPorSet[set] || []).forEach((m, i) => {
      const antes = (original || []).find(x => x.id === m.id);
      const novaOrdem = i + 1;
      if (!antes || setDaMusica(antes) !== set || ordemDaMusica(antes) !== novaOrdem) {
        mudancas.push({ id: m.id, set, ordem: novaOrdem });
      }
    });
  });
  return mudancas;
}
/* Nomes de posição únicos (para droplists de filtro), em ordem alfabética. */
const SEM_POSICAO = "__sem__";
/* Quem ainda não escolheu posição tem o campo vazio. Devolver "" aqui criava uma
   <option> de rótulo vazio que, ao ser escolhida, caía em "todas" — ou seja,
   não dava para isolar justamente quem está faltando escolher, e a tabela de
   naipes mostrava uma linha sem nome. A marca explícita resolve os dois. */
function posicoesUnicasOrdenadas(pessoas) {
  const nomes = [...new Set(pessoas.map(p => (p.posicao || "").trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "pt-BR", { sensitivity: "base" }));
  return pessoas.some(p => !(p.posicao || "").trim()) ? [...nomes, SEM_POSICAO] : nomes;
}
const rotuloDaPosicao = p => (p === SEM_POSICAO ? "Sem posição definida" : p);
/* ------------------------------------------------------------
   Rascunho de repertório
   ------------------------------------------------------------
   Cada música do carnaval carrega um campo `rascunho`. Enquanto ele for true, a
   música existe só para o admin: não aparece para o batuqueiro, não entra na
   lista de ensaio e não conta no histórico. Publicar é tirar essa marca.

   Música antiga, gravada antes deste campo existir, não tem `rascunho` — por
   isso o teste é `=== true` e não "é verdadeiro": o que já estava publicado
   continua publicado, ninguém some da tela por causa da atualização.

   Aviso que vale repetir: isto esconde da TELA, não do banco. A regra do
   Firestore deixa qualquer pessoa logada ler a coleção de músicas, então quem
   souber abrir o console do navegador consegue ver o rascunho. Serve para não
   anunciar antes da hora, não para guardar segredo.
   ------------------------------------------------------------ */
function ehRascunho(m) { return !!m && m.rascunho === true; }
function musicasPublicadas(lista) { return (lista || musicasCache).filter(m => !ehRascunho(m)); }
function musicasEmRascunho(lista) { return (lista || musicasCache).filter(ehRascunho); }

/* Nome da música + tom/cantor entre parênteses, quando cadastrados (ex: "Vem Ni Mim (Sol maior · Carla)"). */
function musicaResumo(id) {
  const m = musicasCache.find(x => x.id === id);
  // Música que voltou para rascunho depois de ter sido marcada num ensaio sai da
  // linha do ensaio também — senão o nome vazaria justamente por onde o
  // batuqueiro olha.
  if (!m || ehRascunho(m)) return null;
  const extras = [m.tom, m.cantor].filter(Boolean).join(" · ");
  return extras ? `${m.nome} (${extras})` : m.nome;
}

/* ============================================================
   EDIÇÕES — helpers de contexto
   ============================================================ */
function edicoesOrdenadas() {
  // mais recente primeiro (ano desc, depois sequência desc)
  return [...edicoesCache].sort((a, b) => (b.id || "").localeCompare(a.id || "", "pt-BR", { numeric: true }));
}
function edicaoAberta() { return edicoesCache.find(e => e.status === "aberta") || null; }
function edicaoCtxId() {
  if (session.edicaoId && edicoesCache.some(e => e.id === session.edicaoId)) return session.edicaoId;
  const aberta = edicaoAberta();
  if (aberta) return aberta.id;
  // Sem nenhum carnaval aberto, o admin continua vendo o mais recente — que
  // costuma ser justamente o que ele está preparando. Sem isso, bastava sair e
  // voltar para o painel afirmar que não havia edição nenhuma cadastrada.
  // Para o batuqueiro comum não há contexto: não existe carnaval em andamento.
  if (souAdmin()) {
    const maisRecente = edicoesOrdenadas()[0];
    return maisRecente ? maisRecente.id : null;
  }
  return null;
}
function edicaoCtx() { const id = edicaoCtxId(); return id ? edicoesCache.find(e => e.id === id) || null : null; }
function edicaoEditavel(ed) { return !!(ed && ed.status !== "encerrada"); }
/* Descrição do status de uma edição, tolerante a um valor inesperado no banco —
   uma tela inteira não pode ficar em branco por causa de um campo estranho. */
function statusInfo(ed) { return (ed && EDICAO_STATUS[ed.status]) || EDICAO_STATUS.preparando; }
function edicaoLabel(ed) {
  if (!ed) return "—";
  return ed.nome || `Carnaval ${ed.ano || ed.id}`;
}
/* Próximo id livre no formato ano-sequência (2027-1, 2027-2, ...). */
function proximoEdicaoId(ano) {
  let n = 1;
  while (edicoesCache.some(e => e.id === `${ano}-${n}`)) n++;
  return `${ano}-${n}`;
}
/* Estou inscrito na edição em contexto? */
function estouInscrito() { return !!(fbUser && inscricoesCache.some(i => i.id === fbUser.uid)); }

/* ============================================================
   BOOT — autenticação dirige tudo
   ============================================================ */
let uidAnterior = null;
onAuthStateChanged(auth, (user) => {
  fbUser = user;
  teardownUserListeners();
  // Ao sair (ou ao entrar com outra conta no mesmo navegador — o que acontece de
  // verdade num aparelho compartilhado), tudo o que era da sessão anterior tem
  // que ir embora: rascunhos de formulário, filtros, telas carregadas sob demanda
  // e a edição que estava sendo visualizada. Sem isso, a pessoa seguinte herda
  // estado que não é dela.
  if (!user || user.uid !== uidAnterior) { limparEstadoDeSessao(); esconderToast(); }
  uidAnterior = user ? user.uid : null;

  if (!user) {
    myPessoa = null; pessoaLoaded = false; myLegado = null; legadoConsultado = false;
    pessoasCache = []; edicoesCache = []; contatosCache = {}; edicoesLoaded = false;
    repertorioHistorico = null; repertorioHistoricoCarregando = false; repertorioHistoricoFalhou = false; musicasDaEdicaoCache = {};
    wikiCache = null; wikiAberto = null; wikiCarregando = false; wikiMidiasCache = {};
    musicasDeOutrasEdicoesCarregando = false; musicasDeOutrasEdicoesFalhou = false;
    limparCachesDaEdicao();
    if (session.view && !["landing", "login", "register1"].includes(session.view)) session.view = "landing";
    render();
    return;
  }
  setupUserListeners(user.uid);
  registrarAcesso(user.uid);
  render();
});

/* ============================================================
   PONTE COM O FORMATO ANTIGO
   ------------------------------------------------------------
   Enquanto a importação não foi feita, o cadastro da pessoa (inclusive o acesso
   de admin) ainda está em /users, e não em /pessoas. Sem enxergar isso, quem já
   era admin entraria no site sem o botão do painel — justamente quem precisa
   dele para rodar a importação. As regras de segurança já aceitam as duas
   origens; aqui o app passa a fazer o mesmo.
   ============================================================ */
async function carregarCadastroLegado(uid) {
  try {
    const snap = await getDoc(doc(db, "users", uid));
    myLegado = snap.exists() ? { id: snap.id, ...snap.data() } : null;
  } catch (err) {
    // Se as coleções antigas já foram removidas, simplesmente não há legado.
    myLegado = null;
  }
  legadoConsultado = true;
  ensureContatosListener();
  ensureEdicaoListeners();
  render();
}

/* Liga (ou desliga) o listener que lê o contato de TODO MUNDO. Só o admin tem
   permissão para isso, e a consulta de coleção inteira é recusada pelo Firestore
   para quem não é — por isso ela só pode ser aberta depois que já se sabe quem é
   o usuário, e precisa ser fechada se o acesso for revogado no meio da sessão. */
function ensureContatosListener() {
  if (souAdmin()) {
    if (unsub.contatos) return;
    unsub.contatos = onSnapshot(P.contatos(), snap => {
      const novo = {};
      snap.docs.forEach(d => { novo[d.id] = d.data(); });
      // preserva o próprio contato, que vem do outro listener
      if (fbUser && contatosCache[fbUser.uid] && !novo[fbUser.uid]) novo[fbUser.uid] = contatosCache[fbUser.uid];
      contatosCache = novo;
      renderExterno();
    }, onErr("contatos"));
  } else if (unsub.contatos) {
    unsub.contatos(); unsub.contatos = null;
    contatosCache = fbUser && contatosCache[fbUser.uid] ? { [fbUser.uid]: contatosCache[fbUser.uid] } : {};
    renderExterno();
  }
}

/* Contato de uma pessoa, com queda para os campos antigos que ainda estejam
   dentro de /pessoas enquanto a separação não foi rodada pelo admin. Quem não
   pode ler o contato simplesmente recebe vazio — a tela não quebra. */
function contatoDe(p) {
  const c = (p && contatosCache[p.id]) || {};
  return {
    celular: c.celular || (p && p.celular) || "",
    dataNascimento: c.dataNascimento || (p && p.dataNascimento) || "",
  };
}

/* Dinheiro e isenção de uma pessoa na edição em contexto, com queda para os
   campos antigos que ainda estejam dentro da inscrição enquanto a separação não
   foi rodada pelo admin. Quem não pode ler o financeiro alheio recebe o que a
   inscrição ainda tiver (nada, depois da separação) — a tela não quebra. */
function financeiroDe(p) {
  const f = (p && financeiroCache[p.id]) || {};
  const temDoc = Object.keys(f).length > 0;
  // isencaoManual tem três estados: "isento", "naoIsento" e null (automático).
  // O campo antigo isentoManual era booleano e só sabia dizer "isento".
  const manual = f.isencaoManual === "isento" || f.isencaoManual === "naoIsento"
    ? f.isencaoManual
    : (f.isentoManual === true || (!temDoc && p && p.isentoManual === true) ? "isento" : null);
  return {
    formaPagamento: temDoc ? (f.formaPagamento || null) : ((p && p.formaPagamento) || null),
    totalPago: numero(temDoc ? f.totalPago : (p && p.totalPago)),
    isencaoManual: manual,
  };
}

/* Cadastro do usuário logado, venha ele do formato novo ou do antigo. */
function meuCadastro() { return myPessoa || myLegado || null; }
/* Sou admin? Vale tanto o cadastro novo quanto o antigo (período de transição). */
function souAdmin() { return !!(myPessoa && myPessoa.adminAccess) || !!(myLegado && myLegado.adminAccess); }
/* Idem para quem pode marcar presença. */
function souEditorDePresenca() {
  return souAdmin() || !!(myPessoa && myPessoa.presencaAccess) || !!(myLegado && myLegado.presencaAccess);
}
/* Ainda existe cadastro no formato antigo esperando importação? */
function precisaImportarLegado() { return !!myLegado && !edicoesCache.some(e => e.migradaDoFormatoAntigo); }

/* Zera o estado que pertence a uma pessoa/sessão específica, preservando só o
   roteamento (a view atual é definida logo depois pelo próprio fluxo de login). */
function limparEstadoDeSessao() {
  Object.assign(session, {
    draftUser: null,
    draftInscricao: null,
    draftInscricaoDeEdicao: null,
    draftInscricaoCarregadaPara: null,
    acabouDeCadastrar: false,
    errors: {},
    busy: {},
    editingMyData: false,
    addPayOpenFor: null,
    presencaFiltro: [],
    presencaEnsaioFiltro: [],
    presencaEnsaioSel: "",
    adminPessoasFiltro: [],
    relatorioFiltroStatus: [],
    relatorioFiltroPosicao: [],
    adminEditingUser: null,
    posicoesDraft: null,
    musicasDraft: null,
    ensaioMusicasAberto: null,
    ensaioMusicasDraft: null,
    edicaoId: null,
    novaEdicaoAberta: false,
    novaEdicaoAno: null,
    novaEdicaoNome: "",
    novaEdicaoData: "",
    emailDigitado: "",
    historico: null,
    historicoBusy: false,
    videosBusca: "",
    videosTodos: false,
    anexandoPara: null,
    imagemAberta: null,
    pedidoNovoItem: "",
    pedidoNovaQtd: 1,
    pedidoDraft: null,
    pedidoSalvando: false,
    lojaSubindoArte: false,
    acessosMes: null,
    acessos: null,
    acessosBusy: false,
    histGeral: null,
    histGeralBusy: false,
    histFiltro: "",
  repHistFiltro: "",
  repHistOrdem: "alfabetica",
  repSugestaoFiltro: "",
  setDestino: 1,
  repAdminBusca: "",
  repAdminFiltroSet: [],
  repAdminFiltroNova: [],
  repAdminFiltroTom: [],
  repAdminFiltroCantor: [],
  repAdminFiltroStatus: [],
  repBusca: "",
  repFiltroSet: [],
  repFiltroTom: [],
  repFiltroCantor: [],
  repFiltroEnsaio: [],
  repFiltroNova: [],
  repFiltroQtdEnsaios: [],
  repFiltroVideo: [],
  repOrdemCol: "",
  repOrdemDir: "asc",
  multiAberto: null,
  relatorioFiltroPago: [],
  relatorioFiltroSaldo: [],
  // Comprovantes da pessoa que o admin está editando. Carregados sob demanda —
  // não faz sentido manter um listener aberto para os pagamentos de todo mundo.
  pagsDoEditado: null,
  pagsDoEditadoDe: null,
  pagsDoEditadoBusy: false,
  });
  pagamentosMigradosPara.clear();
}

function limparCachesDaEdicao() {
  inscricoesCache = []; posicoesCache = []; ensaiosCache = []; musicasCache = [];
  precosCache = null; presencasCache = {}; myPagamentos = []; financeiroCache = {};
  lojaCache = []; lojaConfigCache = null; pedidosCache = {};
}

function onErr(label) {
  return (err) => { console.error(label, err); showToast("Erro ao carregar dados: " + (err && err.message ? err.message : label)); };
}

function setupUserListeners(uid) {
  myLegado = null; legadoConsultado = false;
  carregarCadastroLegado(uid);

  unsub.myPessoa = onSnapshot(P.pessoa(uid), snap => {
    myPessoa = snap.exists() ? { id: snap.id, ...snap.data() } : null;
    pessoaLoaded = true;
    ensureContatosListener();
    // edicaoCtxId() depende de souAdmin(): fora de temporada (nenhuma edição
    // aberta) o admin enxerga a edição mais recente e o batuqueiro comum não
    // enxerga nenhuma. Quando o acesso admin chega depois — concedido com a
    // pessoa logada, ou vindo do cadastro antigo — o contexto muda e os
    // listeners da edição precisam ser reavaliados; senão o painel abria com
    // tudo zerado ("0 inscritos", "0 posições") e não se corrigia sozinho.
    ensureEdicaoListeners();
    ensureFinanceiroListener();
    ensurePedidosListener();
    renderExterno();
  }, onErr("perfil"));

  // O próprio contato, sempre. Um batuqueiro comum só consegue ler este.
  unsub.meuContato = onSnapshot(P.contato(uid), snap => {
    contatosCache = { ...contatosCache, [uid]: snap.exists() ? snap.data() : {} };
    renderExterno();
  }, onErr("meu contato"));

  unsub.pessoas = onSnapshot(P.pessoas(), snap => {
    pessoasCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderExterno();
  }, onErr("lista de pessoas"));

  unsub.wiki = onSnapshot(P.wiki(), snap => {
    wikiCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderExterno();
  }, onErr("WikiBrega"));

  unsub.edicoes = onSnapshot(P.edicoes(), snap => {
    edicoesCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    edicoesLoaded = true;
    ensureEdicaoListeners();
    renderExterno();
  }, onErr("edições do carnaval"));
}

function teardownUserListeners() {
  Object.keys(unsub).forEach(k => { if (unsub[k]) { unsub[k](); unsub[k] = null; } });
  teardownEdicaoListeners();
  edicaoListenersFor = null;
}
function teardownEdicaoListeners() {
  Object.keys(unsubEd).forEach(k => { if (unsubEd[k]) { unsubEd[k](); unsubEd[k] = null; } });
  financeiroListenerPara = "";
  pedidosListenerPara = "";
}

/* Listener do financeiro da edição. Fica separado dos outros porque depende de
   DUAS coisas: qual edição está em contexto e se quem está logado é admin. O
   acesso admin pode chegar no meio da sessão (concedido por outro organizador),
   e aí o listener precisa trocar de "só o meu documento" para "a coleção
   inteira" — sem isso, o painel abria o relatório de pagamentos zerado e não se
   corrigia sozinho. */
let financeiroListenerPara = "";
function ensureFinanceiroListener() {
  const eid = edicaoCtxId();
  const chave = !eid || !fbUser ? "" : `${eid}|${souAdmin() ? "admin" : "dono"}`;
  if (chave === financeiroListenerPara) return;
  if (unsubEd.financeiro) { unsubEd.financeiro(); unsubEd.financeiro = null; }
  financeiroListenerPara = chave;
  financeiroCache = {};
  if (!chave) { renderExterno(); return; }
  if (souAdmin()) {
    unsubEd.financeiro = onSnapshot(P.financeiros(eid), snap => {
      const novo = {};
      snap.docs.forEach(d => { novo[d.id] = d.data(); });
      financeiroCache = novo;
      renderExterno();
    }, onErr("financeiro da bateria"));
  } else {
    unsubEd.financeiro = onSnapshot(P.financeiro(eid, fbUser.uid), snap => {
      financeiroCache = { [fbUser.uid]: snap.exists() ? snap.data() : {} };
      renderExterno();
    }, onErr("meu financeiro"));
  }
}

/* Mesmo desenho do financeiro: o admin escuta a coleção inteira, o batuqueiro só
   o próprio pedido. A chave inclui o papel porque alguém pode ganhar (ou perder)
   acesso de admin no meio da sessão, e o listener precisa ser trocado. */
function ensurePedidosListener() {
  const eid = edicaoCtxId();
  const chave = !eid || !fbUser ? "" : `${eid}|${souAdmin() ? "admin" : "dono"}`;
  if (chave === pedidosListenerPara) return;
  if (unsubEd.pedidos) { unsubEd.pedidos(); unsubEd.pedidos = null; }
  pedidosListenerPara = chave;
  pedidosCache = {};
  if (!chave) { renderExterno(); return; }
  if (souAdmin()) {
    unsubEd.pedidos = onSnapshot(P.pedidos(eid), snap => {
      const novo = {};
      snap.docs.forEach(d => { novo[d.id] = d.data(); });
      pedidosCache = novo;
      renderExterno();
    }, onErr("encomendas da bateria"));
  } else {
    unsubEd.pedidos = onSnapshot(P.pedido(eid, fbUser.uid), snap => {
      pedidosCache = { [fbUser.uid]: snap.exists() ? snap.data() : null };
      renderExterno();
    }, onErr("minha encomenda"));
  }
}

/* (Re)liga os listeners das subcoleções da edição em contexto. Chamado sempre que
   a lista de edições muda ou que o admin troca a edição que está olhando. */
function ensureEdicaoListeners() {
  const eid = edicaoCtxId();
  if (eid === edicaoListenersFor) return;
  teardownEdicaoListeners();
  edicaoListenersFor = eid;
  limparCachesDaEdicao();
  limparEstadoDaEdicao();
  edicaoCarregou = { posicoes: false, precos: false, musicas: false, inscricoes: false };
  if (!eid || !fbUser) return;

  unsubEd.inscricoes = onSnapshot(P.inscricoes(eid), snap => {
    inscricoesCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    edicaoCarregou.inscricoes = true;
    // Se esta edição veio de uma migração do formato antigo, cada pessoa leva os
    // próprios comprovantes de pagamento na primeira vez que entra (as regras não
    // deixam o admin ler os pagamentos alheios, então isso não pôde ir na migração).
    const ed = edicoesCache.find(e => e.id === eid);
    if (ed && ed.migradaDoFormatoAntigo && !pagamentosMigradosPara.has(eid) && inscricoesCache.some(i => i.id === fbUser.uid)) {
      pagamentosMigradosPara.add(eid);
      migrarMeusPagamentos(eid);
    }
    renderExterno();
  }, onErr("inscrições"));

  ensureFinanceiroListener();
  ensurePedidosListener();

  unsubEd.loja = onSnapshot(P.loja(eid), snap => {
    lojaCache = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (Number(a.ordem) || 0) - (Number(b.ordem) || 0));
    renderExterno();
  }, onErr("peles e adesivos"));

  unsubEd.lojaConfig = onSnapshot(P.lojaConfig(eid), snap => {
    lojaConfigCache = snap.exists() ? snap.data() : null;
    renderExterno();
  }, onErr("configuração da encomenda"));

  unsubEd.posicoes = onSnapshot(P.posicoes(eid), snap => {
    posicoesCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    edicaoCarregou.posicoes = true;
    renderExterno();
  }, onErr("posições"));

  unsubEd.ensaios = onSnapshot(P.ensaios(eid), snap => {
    ensaiosCache = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.data || "").localeCompare(b.data || ""));
    renderExterno();
  }, onErr("ensaios"));

  unsubEd.musicas = onSnapshot(P.musicas(eid), snap => {
    musicasCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    // Só as publicadas entram no histórico: o que está em rascunho ainda não é
    // repertório deste carnaval.
    musicasDaEdicaoCache[eid] = new Map(musicasPublicadas().map(m => [chaveMusica(m.nome), m.nome]));
    edicaoCarregou.musicas = true;
    renderExterno();
  }, onErr("músicas"));

  unsubEd.precos = onSnapshot(P.precos(eid), snap => {
    precosCache = snap.exists() ? snap.data() : null;
    edicaoCarregou.precos = true;
    renderExterno();
  }, onErr("valores da anuidade"));

  unsubEd.presencas = onSnapshot(P.presencas(eid), snap => {
    const map = {};
    snap.docs.forEach(d => {
      const v = d.data();
      if (!map[v.uid]) map[v.uid] = {};
      map[v.uid][v.ensaioId] = !!v.presente;
    });
    presencasCache = map;
    renderExterno();
  }, onErr("presenças"));

  unsubEd.myPagamentos = onSnapshot(query(P.pagamentos(eid), where("uid", "==", fbUser.uid)), snap => {
    myPagamentos = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.data || "").localeCompare(b.data || ""));
    renderExterno();
  }, onErr("pagamentos"));
}

/* Troca a edição que está sendo visualizada (só o admin faz isso). */
/* Tudo que na sessão pertence a UMA edição. Precisa rodar tanto quando o admin
   troca de carnaval no seletor quanto quando a troca acontece sozinha — outro
   organizador abre um carnaval novo e o contexto muda por baixo de quem está
   com uma tela aberta. Antes, a troca automática limpava só os rascunhos, e o
   resto atravessava: o cadastro que estava aberto continuava aberto, com os
   COMPROVANTES da edição anterior na tela; o botão "Acertar total" ali do lado
   gravava aquele valor na inscrição do carnaval novo, dando por quitada uma
   pessoa que não pagou nada nele. */
function limparEstadoDaEdicao() {
  session.posicoesDraft = null; session.musicasDraft = null;
  // A encomenda é de um carnaval: o rascunho não pode atravessar a troca de
  // edição, senão o pedido do ano passado seria salvo no ano novo.
  session.pedidoDraft = null; session.pedidoSalvando = false;
  session.ensaioMusicasAberto = null; session.ensaioMusicasDraft = null;
  session.adminEditingUser = null;
  session.editingMyData = false;
  // Comprovantes carregados sob demanda: são de uma pessoa NUMA edição.
  session.pagsDoEditado = null; session.pagsDoEditadoDe = null; session.pagsDoEditadoBusy = false;
  // Os filtros guardam id de ensaio e nome de posição, que não existem na outra
  // edição: mantê-los deixava a tabela de presença sem nenhuma coluna e a lista
  // de cadastros vazia, com o seletor exibindo "Todos"/"Todas" — ou seja,
  // mentindo sobre o próprio estado, e sem disparar change ao reselecionar.
  session.presencaEnsaioFiltro = [];
  session.presencaEnsaioSel = "";
  session.presencaFiltro = [];
  session.adminPessoasFiltro = [];
  session.relatorioFiltroPosicao = [];
  session.relatorioFiltroPago = [];
  session.relatorioFiltroSaldo = [];
  // O filtro de ensaio guarda um id que não existe na outra edição, e tom e
  // cantor(a) mudam de um carnaval para o outro.
  session.repBusca = ""; session.repFiltroSet = []; session.repFiltroTom = [];
  session.repFiltroCantor = []; session.repFiltroEnsaio = [];
  session.repFiltroNova = []; session.repFiltroQtdEnsaios = []; session.repFiltroVideo = [];
  session.repAdminBusca = ""; session.repAdminFiltroSet = []; session.repAdminFiltroNova = [];
  session.repAdminFiltroTom = []; session.repAdminFiltroCantor = []; session.repAdminFiltroStatus = [];
  session.repOrdemCol = ""; session.repOrdemDir = "asc"; session.multiAberto = null;
  // O pré-preenchimento da inscrição é de UM carnaval. Sem zerar aqui, a troca
  // automática de edição levava as escolhas feitas para o carnaval anterior
  // (inclusive "não vou tocar", que decide a isenção da anuidade) para a tela
  // do carnaval novo, já marcadas.
  session.draftInscricao = null;
  session.draftInscricaoDeEdicao = null;
  session.draftInscricaoCarregadaPara = null;
}

function trocarEdicaoCtx(eid) {
  session.edicaoId = eid;
  limparEstadoDaEdicao();
  ensureEdicaoListeners();
  render();
}

/* ============================================================
   VISÃO UNIFICADA — pessoa + inscrição
   ------------------------------------------------------------
   As telas continuam recebendo um objeto único por batuqueiro (nome, posição,
   camisa, pagamento...), como sempre foi. A diferença é que agora esse objeto é
   montado juntando os dados permanentes da pessoa com a inscrição dela na
   edição em contexto.
   ============================================================ */
function minhaInscricao() { return fbUser ? inscricoesCache.find(i => i.id === fbUser.uid) || null : null; }
function perfilMesclado() {
  const base = meuCadastro();
  if (!base) return null;
  const insc = minhaInscricao();
  const id = fbUser ? fbUser.uid : base.id;
  const juntos = insc ? { ...base, ...insc, id } : { ...base, id };
  return { ...juntos, ...soDoCadastro(base), ...contatoDe(juntos), ...financeiroDe(juntos) };
}
/* Identidade e privilégio vêm SEMPRE de /pessoas, nunca da inscrição.
   A inscrição é escrita pelo próprio dono, e as telas montam cada batuqueiro
   fundindo os dois documentos com a inscrição por cima. Sem esta reimposição,
   bastava alguém gravar adminAccess: true na própria inscrição para o painel
   desenhar o selo de admin e deixar a caixa "Acesso ao painel admin" marcada —
   e o admin, ao salvar qualquer outra coisa daquela pessoa, gravava a promoção
   de verdade em /pessoas sem perceber. As regras do Firestore também bloqueiam
   isso agora; esta é a segunda camada. */
function soDoCadastro(pes) {
  return {
    nome: pes.nome, sobrenome: pes.sobrenome, apelido: pes.apelido, email: pes.email,
    adminAccess: !!pes.adminAccess, presencaAccess: !!pes.presencaAccess,
  };
}

/* Quem vai desfilar neste carnaval — a lista que as telas operacionais usam.
   Quem respondeu que NÃO vai tocar continua inscrito, com cadastro, isenção e
   histórico preservados, mas não entra na presença, nos naipes nem na conta de
   camisas: ele não vai ao ensaio nem desfila, e deixá-lo ali fazia a bateria
   parecer maior do que é e a lista de presença ficar cheia de gente que nunca
   seria marcada. Eles aparecem num bloco próprio na tela de Cadastros. */
function vaoTocarNaEdicao() { return batuqueirosDaEdicao().filter(p => !naoVaiTocar(p)); }
function naoVaoTocarNaEdicao() { return batuqueirosDaEdicao().filter(naoVaiTocar); }

/* Lista de batuqueiros inscritos na edição em contexto (pessoa + inscrição). */
function batuqueirosDaEdicao() {
  return inscricoesCache
    .map(i => {
      const pes = pessoasCache.find(x => x.id === i.id);
      if (!pes) return null;
      const juntos = { ...pes, ...i, id: i.id };
      // celular/nascimento e dinheiro entram só se o usuário logado tiver
      // permissão de ler; para os outros vêm vazios, e a tela se vira.
      return { ...juntos, ...soDoCadastro(pes), ...contatoDe(juntos), ...financeiroDe(juntos) };
    })
    .filter(Boolean)
    .sort((a, b) => fullName(a).localeCompare(fullName(b), "pt-BR", { sensitivity: "base" }));
}

/* ============================================================
   HELPERS
   ============================================================ */
const $ = (sel, el = document) => el.querySelector(sel);
/* Escapa texto vindo das pessoas antes de entrar no HTML. As telas são montadas
   com template strings e innerHTML, então um nome de música como Vem Ni Mim "2"
   quebraria o atributo value do campo, e um caractere < quebraria a página
   inteira. Vale para tudo que alguém digita: nomes, posições, tom, cantor,
   chave pix, nome da edição. */
const esc = v => String(v == null ? "" : v)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
/* Passa por numero() porque o valor pode chegar como texto do formato antigo:
   String.prototype.toLocaleString ignora as opções de moeda e devolveria a
   própria string, então "150,00" saía na tela sem o R$ e sem soma possível. */
const currency = v => numero(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
/* Escapa na origem: esta função é interpolada crua em dezenas de pontos, e as
   datas vêm do banco (inclusive de importação de dados antigos, que ninguém
   validou). Escapar aqui é mais seguro que lembrar de escapar em cada uso. */
/* Aceita o formato antigo ("10/05/1990") além do aaaa-mm-dd: ele existe em
   cadastros anteriores à separação de contatos, e a divisão crua imprimia
   "undefined/undefined/10/05/1990" na tela e na planilha exportada. */
const dateBR = iso => {
  if (!iso) return "—";
  const texto = String(iso).trim();
  if (!/^\d{4}-\d{2}-\d{2}/.test(texto)) {
    const normal = dataNascimentoNormalizada(texto);
    if (!normal) return esc(texto);
    const [y2, m2, d2] = normal.split("-");
    return esc(`${d2}/${m2}/${y2}`);
  }
  const [y, m, d] = texto.slice(0, 10).split("-");
  return esc(`${d}/${m}/${y}`);
};
const fullName = u => `${u.nome || ""} ${u.sobrenome || ""}`.trim();
/* Como a pessoa prefere ser chamada. Numa bateria quase todo mundo se conhece
   pelo apelido, então é ele que aparece na saudação; o nome completo continua
   sendo o registro formal nas listas e relatórios. */
const apelidoDe = u => ((u && u.apelido) || "").trim();
const nomeExibicao = u => apelidoDe(u) || (u && u.nome) || "";
/* Nome completo com o apelido ao lado, em texto secundário, para as listas em
   que é preciso reconhecer a pessoa sem perder o registro formal. */
const nomeComApelido = u => `${esc(fullName(u))}${apelidoDe(u) ? ` <span class="muted-sm">“${esc(apelidoDe(u))}”</span>` : ""}`;
/* Texto usado para busca: encontra tanto pelo nome quanto pelo apelido. */
const textoBusca = u => `${fullName(u)} ${apelidoDe(u)}`.trim().toLowerCase();
/* Data de hoje no fuso de quem está usando o site. NÃO pode ser toISOString():
   aquilo devolve UTC, e no Brasil (UTC-3) das 21h em diante já é o dia seguinte.
   O efeito era o site virar o dia à noite: parcela marcada como atrasada 27h
   antes do prazo, ensaio de amanhã contado como realizado, e o campo "data em
   que você pagou" vindo preenchido com a data de amanhã. */
const hojeISO = () => {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
};
const mesDoDia = iso => String(iso || "").slice(0, 7);
const mesAtual = () => mesDoDia(hojeISO());
/* Nome do mês em português, para o seletor e o título: "novembro de 2026". */
function mesPorExtenso(mes) {
  const [ano, mm] = String(mes || "").split("-");
  const nomes = ["janeiro", "fevereiro", "março", "abril", "maio", "junho",
                 "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  const nome = nomes[Number(mm) - 1];
  return nome ? `${nome} de ${ano}` : mes;
}

/* Registro de acesso ao site. Um por pessoa por dia: abrir o site cinco vezes
   no mesmo dia continua sendo um dia de uso, que é o que mede hábito — contar
   cada abertura transformaria quem deixa a aba aberta no campeão de acessos.
   A gravação é silenciosa e nunca derruba a tela: se falhar, a pessoa usa o
   site do mesmo jeito e o mês fica com um registro a menos.
   Está no aviso de privacidade do rodapé, de propósito: a organização passa a
   ver quem entrou e quando, e isso não pode ser surpresa para a bateria. */
async function registrarAcesso(uid) {
  if (!uid) return;
  const dia = hojeISO();
  const chave = `fp-acesso-${uid}-${dia}`;
  // Marca no próprio aparelho para não gravar a cada tela aberta no mesmo dia.
  // localStorage pode estar bloqueado (aba anônima, navegador travado): nesse
  // caso grava de novo, e o arrayUnion faz a gravação repetida não duplicar nada.
  try { if (localStorage.getItem(chave)) return; } catch { /* sem localStorage */ }
  try {
    await setDoc(P.acesso(mesDoDia(dia), uid), {
      dias: arrayUnion(dia), ultimo: serverTimestamp(),
    }, { merge: true });
    try { localStorage.setItem(chave, "1"); } catch { /* idem */ }
  } catch (err) {
    console.warn("registro de acesso:", err);
  }
}

const ensaioLabel = e => dateBR(e.data);
/* Data de nascimento válida é só o formato aaaa-mm-dd. Vale para tudo que vem
   do banco: o formato antigo guardava "10/05/1990" em alguns cadastros, e essa
   string entrava direto em calcIdade, que devolvia NaN — a tela imprimia
   "(NaN anos)" e a planilha exportada saía com NaN na coluna Idade. */
const ehDataISO = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
function dataNascimentoNormalizada(v) {
  const texto = String(v || "").trim();
  if (ehDataISO(texto)) return texto;
  // "10/05/1990" e "10-05-1990" são o formato brasileiro do cadastro antigo.
  const br = texto.match(/^(\d{2})[\/-](\d{2})[\/-](\d{4})$/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return "";
}

/* O carimbo de data/hora do Firestore chega como objeto com toDate(); no banco
   simulado dos testes chega como string ISO; e de uma importação antiga pode
   chegar como número de milissegundos. Esta função aceita os três e devolve um
   Date de verdade — ou null, quando não há data. */
function dataDoCarimbo(v) {
  if (!v) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  if (typeof v.toDate === "function") { const d = v.toDate(); return isNaN(d.getTime()) ? null : d; }
  if (typeof v === "object" && typeof v.seconds === "number") return new Date(v.seconds * 1000);
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}
/* Data local no formato dd/mm/aaaa. Local, e não UTC: às 21h no Brasil o UTC já
   está no dia seguinte, e a inscrição apareceria com a data de amanhã. */
function dataBRdoCarimbo(v) {
  const d = dataDoCarimbo(v);
  if (!d) return "";
  const dia = String(d.getDate()).padStart(2, "0");
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  return `${dia}/${mes}/${d.getFullYear()}`;
}

function calcIdade(dataNascISO) {
  if (!ehDataISO(dataNascISO)) return null;
  const [y, m, d] = dataNascISO.split("-").map(Number);
  const hoje = new Date();
  let idade = hoje.getFullYear() - y;
  const aindaNaoFezAniversario = (hoje.getMonth() + 1 < m) || (hoje.getMonth() + 1 === m && hoje.getDate() < d);
  if (aindaNaoFezAniversario) idade--;
  return idade;
}

/* ============================================================
   DATA DE NASCIMENTO — dia/mês/ano em três campos separados.
   Um <input type="date"> nativo mostra os campos na ordem do idioma
   do NAVEGADOR (não da página), e em muitos navegadores isso é
   mês/dia/ano mesmo com o site em português. Quem digita pensando em
   dia/mês (padrão brasileiro) pode acabar salvando uma data diferente
   da pretendida sem perceber — por isso aqui usamos três seletores
   nomeados (Dia / Mês por extenso / Ano), sem nenhuma ambiguidade.
   ============================================================ */
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
function dataNascimentoFieldsHtml(idPrefix, isoValue, anoMax) {
  // A data vem do banco, e o banco aceita o que a pessoa gravar — inclusive por
  // fora do site. Uma data fora do formato aaaa-mm-dd é descartada aqui, e o que
  // sobra ainda vai escapado para o HTML: sem isso, alguém podia gravar aspas e
  // um atributo de evento no próprio nascimento e o código rodaria na sessão de
  // quem abrisse o cadastro dela no painel — ou seja, na sessão do admin.
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(String(isoValue || "")) ? isoValue : "";
  const [anoAtual, mesAtual, diaAtual] = iso.split("-");
  const diaOpts = Array.from({ length: 31 }, (_, i) => i + 1)
    .map(n => { const v = String(n).padStart(2, "0"); return `<option value="${v}" ${diaAtual === v ? "selected" : ""}>${n}</option>`; }).join("");
  const mesOpts = MESES.map((nome, i) => { const v = String(i + 1).padStart(2, "0"); return `<option value="${v}" ${mesAtual === v ? "selected" : ""}>${nome}</option>`; }).join("");
  return `
    <div class="grid-3">
      <div class="field"><label>Dia</label><select id="${idPrefix}-dia"><option value="">Dia</option>${diaOpts}</select></div>
      <div class="field"><label>Mês</label><select id="${idPrefix}-mes"><option value="">Mês</option>${mesOpts}</select></div>
      <div class="field"><label>Ano</label><input type="number" id="${idPrefix}-ano" placeholder="aaaa" value="${esc(anoAtual || "")}" min="1920" max="${anoMax || new Date().getFullYear()}"></div>
    </div>`;
}
function lerDataNascimento(idPrefix) {
  const dia = $(`#${idPrefix}-dia`)?.value, mes = $(`#${idPrefix}-mes`)?.value, ano = $(`#${idPrefix}-ano`)?.value;
  if (!dia || !mes || !ano) return "";
  // Ano com menos de 4 dígitos ("27") montava "27-05-10": uma data que nenhum
  // campo de calendário aceita e que faria a idade sair absurda. Melhor não
  // gravar nada do que gravar lixo — quem chama já trata o "" como não
  // preenchido e mostra a mensagem de erro.
  if (!/^\d{4}$/.test(String(ano))) return "";
  return `${ano}-${mes}-${dia}`;
}

function temAcessoAdmin(u) { return !!(u && u.adminAccess); }
/* Admins sempre podem editar presença; além deles, só quem recebeu o acesso individual (presencaAccess). */
function temAcessoPresenca(u) { return !!(u && (u.adminAccess || u.presencaAccess)); }
function posicaoInfo(nome) { return posicoesCache.find(p => p.nome === nome); }
/* Quem não vai tocar no carnaval não paga anuidade — é a regra da bateria.
   Isso vale junto com as outras duas isenções: por função (Voz, Mestre, Apoio...)
   e a individual, concedida caso a caso pela organização. */
/* Normaliza a resposta de "vai tocar". O valor vem do banco e nem sempre foi
   digitado por este site: a importação do formato antigo traz o que estivesse
   lá ("NÃO", "nao", " Não "), e uma comparação exata com "Não" deixava essas
   pessoas escapando dos filtros — voltando a aparecer na lista de presença,
   nos naipes e na conta de camisas como se fossem desfilar. */
function respostaVaiTocar(u) {
  const bruto = String((u && u.vaiTocar) || "").trim().toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "");   // tira acento
  if (bruto === "nao" || bruto === "n") return "Não";
  if (bruto === "sim" || bruto === "s") return "Sim";
  return "";
}
function naoVaiTocar(u) { return respostaVaiTocar(u) === "Não"; }
/* A isenção tem três estados, e a decisão da organização vence as duas
   automáticas. "Não isento" existe porque a posição isenta é automática: quem
   toca numa função isenta mas combinou de pagar precisava ser cobrado à mão, e
   antes só dava para tirá-lo da função — o que bagunçava o naipe. */
function isencaoManualDe(u) {
  if (!u) return null;
  if (u.isencaoManual === "isento" || u.isencaoManual === "naoIsento") return u.isencaoManual;
  return u.isentoManual === true ? "isento" : null;
}
function isIsento(u) {
  const manual = isencaoManualDe(u);
  if (manual === "isento") return true;
  if (manual === "naoIsento") return false;
  const info = posicaoInfo(u.posicao);
  return naoVaiTocar(u) || !!(info && info.isenta);
}
function isentoMotivo(u) {
  if (isencaoManualDe(u) === "isento") return "isenção especial concedida pela organização";
  const info = posicaoInfo(u.posicao);
  if (naoVaiTocar(u)) return "você não vai tocar neste carnaval";
  if (info && info.isenta) return `isento pela função de ${u.posicao}`;
  return "";
}
function posicaoOptionsHtml(selected) {
  let opts = ordenarPosicoesAlfabetica(posicoesCache).map(p => `<option value="${esc(p.nome)}" ${p.nome === selected ? "selected" : ""}>${esc(p.nome)}</option>`).join("");
  opts += `<option value="Outro" ${selected === "Outro" ? "selected" : ""}>Outro</option>`;
  if (selected && selected !== "Outro" && !posicoesCache.some(p => p.nome === selected)) {
    opts = `<option value="${esc(selected)}" selected>${esc(selected)} (removida da lista)</option>` + opts;
  } else if (!selected) {
    // Sem esta opção, um cadastro sem posição (vindo da importação, por exemplo)
    // abria o formulário com a primeira da lista já selecionada — e o admin, ao
    // salvar qualquer outro campo, escolhia um instrumento por ela sem saber.
    opts = `<option value="" selected>Ainda não escolheu</option>` + opts;
  }
  return opts;
}
function chavePixDaEdicao() { return ((precosCache && precosCache.chavePix) || "").trim(); }
/* Dinheiro que vem do banco pode chegar como texto: o formato antigo gravava
   "150,00" e a migração copia o campo cru. Sem converter, `0 + "150,00" + 100`
   vira a string "0150,00100" no tile de arrecadação e `"150,00" / 250` vira NaN
   na barra de progresso — e a comparação com o valor devido nunca é verdadeira,
   então a pessoa não quita nunca. Aceita ponto e vírgula decimal. */
function numero(v) {
  if (typeof v === "number") return isFinite(v) ? v : 0;
  if (v === null || v === undefined || v === "") return 0;
  const n = parseFloat(String(v).replace(/\s/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", "."));
  return isFinite(n) ? n : 0;
}
function valorDoPlano(k) { return precosCache && precosCache[k] ? numero(precosCache[k].valor) : 0; }
function prazosDoPlano(k) { return precosCache && precosCache[k] ? precosCache[k].prazos : []; }
function totalDevido(u) { return planoValido(u.formaPagamento) ? valorDoPlano(u.formaPagamento) : null; }
function planoLabel(k) {
  const p = PLANOS[k], total = valorDoPlano(k);
  return p.parcelas === 1 ? `${p.label} — ${currency(total)}` : `${p.label} — ${currency(total)} (${p.parcelas}x de ${currency(total / p.parcelas)})`;
}
function totalPago(u) { return numero(u.totalPago); }
/* Só trata como plano válido o que existe em PLANOS — protege contra um valor
   inesperado gravado no banco (dado antigo, importação, edição manual). */
function planoValido(k) { return !!(k && PLANOS[k]); }

/* Um plano só produz cobrança se tiver valor configurado. Sem esse teste, um
   documento de preços incompleto (importação, edição nova, campo apagado) fazia
   totalDevido() valer 0 — e "0 pago de 0" era exibido como QUITADO, com a
   adimplência do painel indo a 100% sem ninguém ter pago nada. */
function planoComValor(u) { return planoValido(u.formaPagamento) && !!precosCache && valorDoPlano(u.formaPagamento) > 0; }

/* Tolerância de centavo do parcelamento.

   A parcela é exibida arredondada (R$ 250 em 3x vira "3x de R$ 83,33"), mas a
   conferência usava o alvo exato. Quem pagava exatamente o que o site pediu
   depositava 83,33 tres vezes = R$ 249,99 e ficava eternamente "Atrasado", com
   saldo de R$ 0,01 e fora da adimplência. Cada parcela pode se afastar meio
   centavo do exato por causa do arredondamento, então a folga aceita é meio
   centavo por parcela — o suficiente para o erro de exibição, pequeno demais
   para perdoar qualquer pagamento a menos de verdade. */
function folgaDeCentavos(parcelas) { return 0.005 * Math.max(1, parcelas || 1); }
function estaQuitado(u) {
  const meta = totalDevido(u);
  const { parcelas } = PLANOS[u.formaPagamento] || { parcelas: 1 };
  return totalPago(u) >= meta - folgaDeCentavos(parcelas);
}

function parcelasInfo(u) {
  if (!planoComValor(u)) return [];
  const { parcelas } = PLANOS[u.formaPagamento];
  const meta = totalDevido(u), prazos = prazosDoPlano(u.formaPagamento), pago = totalPago(u), hoje = hojeISO();
  const valorParcela = meta / parcelas;
  const out = [];
  for (let i = 0; i < parcelas; i++) {
    // A última parcela fecha no total devido, não no múltiplo do valor exibido.
    // A folga cresce com o número de parcelas já vencidas: quem pagou duas de
    // R$ 83,33 depositou R$ 166,66 contra um alvo de R$ 166,666..., e com a
    // tolerância fixa a 2ª parcela aparecia "Atrasada" por menos de um centavo.
    const alvo = i === parcelas - 1 ? meta - folgaDeCentavos(parcelas) : valorParcela * (i + 1) - folgaDeCentavos(i + 1);
    const prazo = prazos[i];
    let status;
    if (pago >= alvo - 0.005) status = { label: "Paga", cls: "badge-good" };
    else if (prazo && prazo <= hoje) status = { label: "Atrasada", cls: "badge-critical" };
    else status = { label: "No prazo", cls: "badge-warning" };
    out.push({ n: i + 1, prazo, valor: valorParcela, status });
  }
  return out;
}
function isAtrasado(u) { return parcelasInfo(u).some(p => p.status.label === "Atrasada"); }

function paymentStatus(u) {
  if (isIsento(u)) return { label: "Isenta", cls: "badge-isenta" };
  if (!planoComValor(u)) return { label: "Sem plano", cls: "badge-warning" };
  if (estaQuitado(u)) return { label: "Quitado", cls: "badge-good" };
  if (isAtrasado(u)) return { label: "Atrasado", cls: "badge-critical" };
  return { label: "No prazo", cls: "badge-warning" };
}
function statusBadgeCls(label) {
  if (label === "Isenta") return "badge-isenta";
  if (label === "Quitado") return "badge-good";
  if (label === "Atrasado") return "badge-critical";
  return "badge-warning";
}
function contagemPorStatus(pessoas) {
  const map = {};
  pessoas.forEach(p => { const l = paymentStatus(p).label; map[l] = (map[l] || 0) + 1; });
  return map;
}
/* Quantas camisas de cada tamanho encomendar. Só de quem vai desfilar. */
function contagemPorCamisa(pessoas) {
  const mapa = {};
  pessoas.forEach(p => { const c = (p.camisa || "").trim() || "Sem tamanho"; mapa[c] = (mapa[c] || 0) + 1; });
  // Na ordem dos tamanhos, não alfabética — GG antes de P não ajuda ninguém.
  return [...CAMISAS, "Sem tamanho"].filter(c => mapa[c]).map(c => [c, mapa[c]]);
}

/* Devolve o filtro de posição só se ele ainda existir entre as opções da tela.
   Mesmo problema já corrigido no filtro de ensaio: quando a última pessoa de um
   naipe muda de posição (ou avisa que não vai tocar), a opção some da lista,
   nenhum <option> fica selecionado, o navegador mostra "Todas as posições" — e
   a tabela aparece vazia, com o seletor mentindo sobre o próprio estado.
   Reselecionar "Todas" nem dispara change, então não havia saída sem trocar de
   tela. */
/* Saldo em aberto de uma pessoa. Devolve null quando não dá para saber: quem
   ainda não escolheu a forma de pagamento não tem valor devido definido, e
   fingir que deve zero colocaria essa pessoa junto de quem já quitou. */
function saldoEmAberto(p) {
  if (isIsento(p)) return 0;
  if (!planoComValor(p)) return null;
  return Math.max(0, totalDevido(p) - totalPago(p));
}

/* Faixas de R$ 100 para os seletores de Pago e Saldo, geradas a partir do maior
   valor que existe na lista — assim acompanham a anuidade de cada carnaval sem
   nada fixo no código. A opção "zero" fica separada porque é a que mais se usa:
   quem não pagou nada, e quem não deve mais nada. */
function faixasDeValor(valores) {
  const maximo = Math.max(0, ...valores.filter(v => typeof v === "number"));
  const faixas = [];
  for (let inicio = 0; inicio < maximo; inicio += 100) {
    faixas.push({ chave: `${inicio}-${inicio + 100}`, min: inicio, max: inicio + 100 });
  }
  return faixas;
}
function rotuloDaFaixa(f) {
  return f.min === 0 ? `Até ${currency(f.max)}` : `${currency(f.min)} a ${currency(f.max)}`;
}

function contagemPorPosicao(pessoas) {
  const map = {};
  // Sem o rótulo, quem não escolheu posição virava uma linha sem nome na tabela
  // de naipes, com a contagem solta ao lado.
  pessoas.forEach(p => {
    const chave = (p.posicao || "").trim() || rotuloDaPosicao(SEM_POSICAO);
    map[chave] = (map[chave] || 0) + 1;
  });
  return Object.entries(map).sort((a, b) => b[1] - a[1]);
}

function friendlyAuthError(err) {
  const map = {
    "auth/email-already-in-use": "Já existe um cadastro com esse e-mail. Tente entrar.",
    "auth/invalid-email": "E-mail inválido.",
    "auth/weak-password": "A senha precisa ter pelo menos 6 caracteres.",
    "auth/invalid-credential": "E-mail ou senha incorretos.",
    "auth/wrong-password": "E-mail ou senha incorretos.",
    "auth/user-not-found": "E-mail ou senha incorretos.",
    "auth/too-many-requests": "Muitas tentativas. Aguarde um pouco e tente de novo.",
    "auth/network-request-failed": "Falha de conexão. Verifique sua internet e tente de novo.",
  };
  return (err && map[err.code]) || "Não foi possível completar a ação. Tente novamente.";
}
function friendlyFirestoreError(err) {
  if (err && err.code === "permission-denied") return "Você não tem permissão para fazer isso.";
  return (err && err.message) || "Ocorreu um erro inesperado.";
}

/* O aviso flutuante vive FORA de #app e é manipulado direto no DOM, de propósito.
   Antes ele fazia parte do HTML redesenhado, então aparecer e — 3,5 segundos
   depois — sumir disparava dois redesenhos completos da tela. Se a pessoa
   estivesse preenchendo qualquer formulário nesse intervalo (o que é comum: um
   aviso aparece logo após salvar algo, e é justamente aí que se continua
   digitando), o que ela tinha escrito era apagado. Fora de #app, o aviso vai e
   volta sem tocar no resto da página. */
let toastTimer = null;
function toastHost() {
  let host = document.getElementById("toast-host");
  if (!host) {
    host = document.createElement("div");
    host.id = "toast-host";
    host.className = "toast";
    host.style.display = "none";
    document.body.appendChild(host);
  }
  return host;
}
/* Some com o aviso na hora — usado ao trocar de usuário, para que um aviso do
   organizador não fique pendurado na tela de quem entra em seguida. */
function esconderToast() {
  clearTimeout(toastTimer);
  const host = document.getElementById("toast-host");
  if (host) host.style.display = "none";
}
function showToast(msg) {
  const host = toastHost();
  host.textContent = msg;   // textContent, não innerHTML: nada de marcação vinda de texto digitado
  host.style.display = "";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { host.style.display = "none"; }, 3500);
}

function go(view, extra = {}) {
  // Mensagens de erro pertencem à tela onde aconteceram: sem isso, um "e-mail ou
  // senha incorretos" continuava aparecendo sobre o formulário limpo depois de
  // navegar para outra tela e voltar.
  session.errors = {};
  Object.assign(session, { view }, extra);
  render();
}

/* ============================================================
   RENDER — roteador principal
   ============================================================ */
const VIEWS_ADMIN = ["admin", "admin-edicoes", "admin-historico", "admin-precos", "admin-ensaios", "admin-relatorio", "admin-posicoes", "admin-musicas", "admin-pessoas", "admin-repertorio-historico", "admin-acessos", "admin-loja"];

/* ============================================================
   REDESENHO POR DADOS QUE CHEGAM DE FORA
   ------------------------------------------------------------
   render() reconstrói a tela inteira, e ele é chamado a cada dado que chega em
   tempo real — presença marcada por outra pessoa, um pagamento registrado, um
   cadastro novo. Se isso acontece enquanto alguém preenche um formulário, o que
   estava digitado é destruído junto com os elementos, e o foco vai para o corpo
   da página: a pessoa continua digitando e as letras não aparecem em lugar
   nenhum. Guardar campo por campo em session resolveria só os formulários que
   alguém lembrou de cobrir; aqui a proteção é geral — antes de um redesenho
   causado por dados externos, o conteúdo dos campos, o foco e a posição do
   cursor são fotografados e recolocados depois.

   Redesenhos disparados por uma ação da própria pessoa continuam usando
   render() puro: ali limpar o formulário costuma ser o comportamento desejado
   (por exemplo, o campo "nova posição" tem que esvaziar depois de adicionar).
   ============================================================ */
function seletorDoCampo(el) {
  if (el.id) return `#${CSS.escape(el.id)}`;
  const dados = Object.entries(el.dataset || {});
  if (!dados.length) return null;
  const classe = (el.className || "").split(/\s+/).filter(Boolean)[0];
  const attrs = dados
    .map(([k, v]) => `[data-${k.replace(/[A-Z]/g, m => "-" + m.toLowerCase())}="${CSS.escape(v)}"]`)
    .join("");
  return `${el.tagName.toLowerCase()}${classe ? "." + CSS.escape(classe) : ""}${attrs}`;
}

/* De qual edição são os campos que estão na tela agora. Gravado a cada render e
   comparado na hora de restaurar: quando a troca de carnaval acontece sozinha
   (outro organizador abre uma edição nova), a foto dos formulários pertence ao
   carnaval antigo, e restaurá-la em cima da tela nova é pior do que perder o que
   foi digitado — a tela de Valores passava a mostrar o cabeçalho do carnaval
   novo com os preços do antigo, e "Salvar" gravava os preços errados por cima. */
let domDaEdicao = null;

function fotografarFormularios() {
  const app = document.getElementById("app");
  if (!app) return null;
  const valores = [];
  app.querySelectorAll("input, select, textarea").forEach(el => {
    // Campo marcado como derivado fica fora da foto. São os campos cujo valor
    // já é preservado por outro caminho — o rascunho local, que guarda cada
    // tecla digitada — ou que são calculados no render. Repor a foto neles
    // fazia a tela mentir: o número da posição voltava com buraco depois de uma
    // remoção, e o tom corrigido por outro organizador era apagado da tela pelo
    // valor velho, voltando ao banco no próximo "Salvar todas as músicas".
    if (el.dataset && el.dataset.derivado) return;
    const sel = seletorDoCampo(el);
    if (!sel) return;
    valores.push({ sel, valor: el.type === "checkbox" || el.type === "radio" ? el.checked : el.value });
  });
  // As escolhas de "vai tocar" e tamanho de camisa não são <input>: são <div>
  // com a classe .active, e o HTML é redesenhado a partir do que está salvo.
  // Sem fotografá-las, quem estivesse com o formulário aberto perdia a escolha
  // em silêncio a cada dado que chegasse em tempo real — e "vai tocar" é o que
  // decide a isenção da anuidade.
  const pills = [];
  app.querySelectorAll(".radio-row[id]").forEach(row => {
    const ativo = row.querySelector(".radio-pill.active");
    pills.push({ row: row.id, valor: ativo ? ativo.dataset.val : null });
  });
  // Campos mostrados/escondidos por handler (o "Qual?" da posição "Outro").
  const visibilidade = [];
  app.querySelectorAll('[id$="-wrap-posicao-outro"]').forEach(el => {
    visibilidade.push({ id: el.id, display: el.style.display });
  });

  // Rolagem das tabelas largas. render() troca o HTML inteiro, e as tabelas
  // nascem no começo: quem tinha rolado para o lado (ou para baixo) para
  // marcar alguma coisa voltava ao início a cada clique. Guardadas por ordem
  // de aparição, que é estável dentro da mesma tela.
  const rolagens = [...app.querySelectorAll(".table-scroll")]
    .map((el, i) => ({ i, left: el.scrollLeft, top: el.scrollTop }))
    .filter(r => r.left || r.top);

  const ativo = document.activeElement;
  const foco = ativo && app.contains(ativo) ? seletorDoCampo(ativo) : null;
  let selInicio = null, selFim = null;
  if (foco && typeof ativo.selectionStart === "number") { selInicio = ativo.selectionStart; selFim = ativo.selectionEnd; }
  return { valores, pills, visibilidade, rolagens, foco, selInicio, selFim, edicao: domDaEdicao };
}

function restaurarFormularios(foto) {
  if (!foto) return;
  if (foto.edicao !== domDaEdicao) return;   // a tela trocou de carnaval no meio
  const app = document.getElementById("app");
  if (!app) return;
  foto.valores.forEach(({ sel, valor }) => {
    let el;
    try { el = app.querySelector(sel); } catch { return; }
    if (!el) return;
    if (el.type === "checkbox" || el.type === "radio") { el.checked = valor; return; }
    // Num <select>, repor um valor que não existe mais entre as opções deixa o
    // campo com value "" e o navegador exibindo a primeira opção — o seletor
    // passa a mentir sobre o próprio estado. Acontece sempre que a lista de
    // opções encolhe (uma faixa de valor some, um ensaio é removido). Nesse
    // caso a escolha recém-renderizada é a boa: ela já foi validada por quem
    // desenhou a tela.
    if (el.tagName === "SELECT" && !Array.from(el.options).some(o => o.value === valor)) return;
    el.value = valor;
  });
  (foto.pills || []).forEach(({ row, valor }) => {
    const el = document.getElementById(row);
    if (!el || !app.contains(el)) return;
    el.querySelectorAll(".radio-pill").forEach(p => p.classList.toggle("active", p.dataset.val === valor));
  });
  (foto.visibilidade || []).forEach(({ id, display }) => {
    const el = document.getElementById(id);
    if (el && app.contains(el)) el.style.display = display;
  });
  if (foto.rolagens && foto.rolagens.length) {
    const caixas = [...app.querySelectorAll(".table-scroll")];
    foto.rolagens.forEach(({ i, left, top }) => {
      const el = caixas[i];
      if (!el) return;
      el.scrollLeft = left;
      el.scrollTop = top;
    });
  }
  if (!foto.foco) return;
  let alvo;
  try { alvo = app.querySelector(foto.foco); } catch { return; }
  if (!alvo) return;
  alvo.focus();
  if (foto.selInicio !== null && typeof alvo.setSelectionRange === "function") {
    try { alvo.setSelectionRange(foto.selInicio, foto.selFim); } catch { /* campos que não aceitam seleção */ }
  }
}

/* Usado por todos os listeners onSnapshot: redesenha sem atropelar quem digita. */
function renderExterno() {
  const foto = fotografarFormularios();
  render();
  restaurarFormularios(foto);
}

function render() {
  const app = document.getElementById("app");
  domDaEdicao = edicaoCtxId();
  let html = "";

  if (fbUser) {
    // Só decide o que mostrar depois de saber se existe cadastro novo E se existe
    // cadastro antigo — senão quem ainda não foi importado seria mandado para a
    // tela de "criar cadastro" e acabaria com um registro duplicado.
    if (!pessoaLoaded || !legadoConsultado) {
      html = viewLoading("Carregando seus dados...");
    } else if (!meuCadastro()) {
      if (!session.draftUser) session.draftUser = { email: fbUser.email };
      html = viewRegister2();
    } else {
      const u = perfilMesclado();
      const validViews = ["batuqueiro", "historico", "wiki", "wiki-verbete", "videos", ...VIEWS_ADMIN];
      if (!validViews.includes(session.view)) session.view = "batuqueiro";
      if (VIEWS_ADMIN.includes(session.view) && !souAdmin()) session.view = "batuqueiro";

      if (session.view === "historico") html = viewHistorico(u);
      else if (session.view === "videos") html = viewVideos(u);
      else if (session.view === "wiki") html = viewWiki(u);
      else if (session.view === "wiki-verbete") html = viewVerbete(u);
      else if (session.view === "admin") html = viewAdmin();
      else if (session.view === "admin-edicoes") html = viewAdminEdicoes();
      else if (session.view === "admin-historico") html = viewAdminHistorico();
      else if (session.view === "admin-precos") html = viewAdminPrecos();
      else if (session.view === "admin-ensaios") html = viewAdminEnsaios();
      else if (session.view === "admin-relatorio") html = viewAdminRelatorio();
      else if (session.view === "admin-posicoes") html = viewAdminPosicoes();
      else if (session.view === "admin-musicas") html = viewAdminMusicas();
      else if (session.view === "admin-repertorio-historico") html = viewAdminRepertorioHistorico();
      else if (session.view === "admin-acessos") html = viewAdminAcessos();
      else if (session.view === "admin-loja") html = viewAdminLoja();
      else if (session.view === "admin-pessoas") html = viewAdminPessoas();
      // Estas duas esperas existem para NÃO afirmar coisa errada enquanto os
      // dados ainda estão chegando. Sem elas, quem já respondeu tudo via, por
      // cerca de um segundo a cada login, a tela de confirmar inscrição — e um
      // clique ali dentro naquele instante reescrevia a inscrição por cima,
      // zerando forma de pagamento e valor já pago.
      else if (!edicoesLoaded) html = viewLoading("Carregando o carnaval...");
      else if (!edicaoCtx()) html = viewSemEdicao(u);
      else if (!edicaoCarregou.inscricoes) html = viewLoading("Carregando sua inscrição...");
      else if (!estouInscrito()) { prepararDraftInscricao(); html = viewConfirmarInscricao(u); }
      else html = viewBatuqueiro();
    }
  } else {
    if (session.view === "register1") html = viewRegister1();
    else if (session.view === "login") html = viewLogin();
    else html = viewLanding();
  }

  app.innerHTML = html + rodape();
  wireEvents();
}

/* Rodapé fixo em todas as telas. O aviso de privacidade fica aberto de propósito
   em vez de escondido atrás de um link: é curto, e a pessoa está entregando
   celular e data de nascimento a poucos cliques dali. */
function rodape() {
  return `
  <footer class="rodape">
    <div class="wrap">
      <h3>Privacidade</h3>
      <div class="rodape-blocos">
      <p><b>O que é guardado:</b> nome, apelido, e-mail, celular e data de nascimento; e, a cada carnaval, sua posição, tamanho de camisa, se vai tocar, presença nos ensaios e os pagamentos da anuidade que você registrar, com o comprovante do Pix se você anexar um; e, quando houver encomenda de pele ou adesivo, o que você pediu, se marcou que pagou, o comprovante e se marcou que recebeu.</p>
      <p><b>Para que serve:</b> só para organizar a bateria — montar os naipes, encomendar camisas, controlar a anuidade e acompanhar os ensaios. Nada é usado para outra finalidade, vendido ou enviado para fora do bloco.</p>
      <p><b>Quem enxerga o quê:</b> quem tem cadastro no site vê o nome, o apelido, a posição e a presença dos outros nos ensaios — é o que faz a lista de ensaio funcionar. Seu <b>celular e sua data de nascimento</b> só são vistos por você e pela organização. Sua <b>encomenda de pele e adesivo</b> (o que pediu, se pagou e se recebeu) e seus <b>pagamentos</b> (valor, data, o nome de quem pagou e o comprovante que você anexar) são vistos por você e pela organização, que precisa conferir cada Pix no extrato do bloco — nenhum outro batuqueiro vê.</p>
      <p><b>WikiBrega:</b> o que você escrever no verbete, comentar na conversa, fotografar ou gravar lá é visto por toda a bateria e fica assinado com o seu nome; o texto do verbete guarda as versões anteriores. Foto em que você aparece e não quer que fique: peça a remoção a quem subiu ou à organização, que tira.</p>
      <p><b>Uso do site:</b> o site anota em que dias você entrou, para a organização saber quantas pessoas da bateria estão acompanhando os avisos publicados aqui. É o dia, não o que você fez dentro do site, e só a organização vê.</p>
      <p><b>Seus direitos:</b> você pode ver e corrigir seus dados a qualquer momento em "Meus dados", e pode pedir a exclusão do seu cadastro falando com a organização do bloco. Os dados ficam guardados enquanto você fizer parte da bateria.</p>
      <p class="rodape-fim">Carnaval do Fogo e Paixão · site de uso interno da bateria</p>
      </div>
    </div>
  </footer>`;
}

function viewLoading(msg) {
  return `<div class="wrap"><div class="loading-screen"><div class="spinner"></div>${msg || "Carregando..."}</div></div>`;
}

/* ============================================================
   VIEW: LANDING
   ============================================================ */
function viewLanding() {
  return `
  <div class="hero"><div class="hero-inner">
    <div style="display:flex; align-items:center; gap:14px; justify-content:center;">
      <img src="logo.png" alt="Logo Carnaval do Fogo e Paixão" class="brand-logo">
      <h1 style="margin:0;">Carnaval do Fogo e Paixão</h1>
    </div>
    <p>Cadastro oficial de batuqueiros da bateria</p>
  </div></div>
  <div class="wrap">
    <div class="center-wrap card">
      <h2 style="text-align:center">Bem-vindo(a)!</h2>
      <p class="card-sub" style="text-align:center">Crie seu login para se cadastrar na bateria, ou entre se já tiver uma conta.</p>
      <div style="display:flex; flex-direction:column; gap:10px;">
        <button class="btn-primary" id="btn-goto-register" style="width:100%">Criar meu cadastro</button>
        <button class="btn-secondary" id="btn-goto-login" style="width:100%">Já tenho login — Entrar</button>
      </div>
    </div>
  </div>`;
}

/* ============================================================
   VIEW: REGISTER STEP 1 — login e senha (Firebase Auth)
   ============================================================ */
function viewRegister1() {
  const err = session.errors.register1;
  const busy = !!session.busy.register1;
  return `
  <div class="hero"><div class="hero-inner"><h1>Criar cadastro</h1><p>Passo 1 — seu login individual</p></div></div>
  <div class="wrap">
    <div class="center-wrap card">
      <h2>Crie seu login e senha</h2>
      <p class="card-sub">Escolha um e-mail e uma senha para acessar sua área de batuqueiro.</p>
      ${err ? `<div class="error-box">${esc(err)}</div>` : ""}
      <form id="form-register1">
        <div class="field"><label>E-mail</label><input type="email" id="reg-email" required placeholder="seuemail@exemplo.com" value="${esc(session.emailDigitado)}" ${busy ? "disabled" : ""}></div>
        <div class="field"><label>Senha</label><input type="password" id="reg-senha" required placeholder="Mínimo 6 caracteres" ${busy ? "disabled" : ""}></div>
        <div class="field"><label>Confirmar senha</label><input type="password" id="reg-senha2" required ${busy ? "disabled" : ""}></div>
        <button class="btn-primary" style="width:100%" type="submit" ${busy ? "disabled" : ""}>${busy ? "Enviando..." : "Continuar"}</button>
      </form>
      <p style="text-align:center; margin-top:14px;"><button class="link-btn" id="back-to-landing">← Voltar</button></p>
    </div>
  </div>`;
}

/* ============================================================
   VIEW: REGISTER STEP 2 — dados do batuqueiro
   Cria o cadastro permanente (/pessoas) e, se houver uma edição aberta,
   já inscreve a pessoa nela.
   ============================================================ */
function viewRegister2() {
  const d = session.draftUser || { email: fbUser.email };
  const err = session.errors.register2;
  const busy = !!session.busy.register2;
  const ed = edicaoAberta();
  // Só o que é permanente. Posição, camisa e "vai tocar" mudam a cada carnaval e
  // são pedidos na tela de inscrição — a mesma que a pessoa vai reencontrar todo
  // ano. Assim quem se cadastra dentro ou fora de temporada segue o mesmo caminho,
  // e esses três campos existem num lugar só no site inteiro.
  const totalPassos = ed ? 3 : 2;
  return `
  <div class="hero"><div class="hero-inner"><h1>Criar cadastro</h1><p>Passo 2 de ${totalPassos} — seus dados</p></div></div>
  <div class="wrap">
    <div class="center-wrap card" style="max-width:560px">
      <div class="step-dots"><div class="step-dot"></div><div class="step-dot active"></div>${ed ? `<div class="step-dot"></div>` : ""}</div>
      <h2>Complete seu cadastro</h2>
      <p class="card-sub">Logado como <b>${esc(d.email)}</b>. Estes dados valem para sempre — você não precisa preenchê-los de novo a cada carnaval.</p>
      ${err ? `<div class="error-box">${esc(err)}</div>` : ""}
      ${!ed ? `<div class="seed-box" style="text-align:left;">As inscrições para o próximo carnaval ainda não estão abertas. Você pode deixar seu cadastro pronto agora — quando a organização abrir, é só entrar e confirmar sua inscrição.</div>` : ""}
      <form id="form-register2">
        <div class="grid-2">
          <div class="field"><label>Nome</label><input type="text" id="c-nome" required value="${esc(d.nome)}"></div>
          <div class="field"><label>Sobrenome</label><input type="text" id="c-sobrenome" required value="${esc(d.sobrenome)}"></div>
        </div>
        <div class="field"><label>Apelido / como prefere ser chamado(a)</label><input type="text" id="c-apelido" placeholder="Opcional — é assim que a bateria vai te chamar no site" value="${esc(d.apelido)}"></div>
        <div class="field"><label>Celular</label><input type="tel" id="c-celular" required placeholder="(21) 90000-0000" value="${esc(d.celular)}"></div>
        <div class="field">
          <label>Data de nascimento</label>
          ${dataNascimentoFieldsHtml("c-datanasc", d.dataNascimento)}
        </div>
        <button class="btn-primary" style="width:100%" type="submit" ${busy ? "disabled" : ""}>${busy ? "Salvando..." : (ed ? "Continuar" : "Finalizar cadastro")}</button>
      </form>
    </div>
  </div>`;
}

/* ============================================================
   VIEW: LOGIN
   ============================================================ */
function viewLogin() {
  const err = session.errors.login;
  const busy = !!session.busy.login;
  return `
  <div class="hero"><div class="hero-inner"><h1>Entrar</h1><p>Acesse sua área de batuqueiro</p></div></div>
  <div class="wrap">
    <div class="center-wrap card">
      <h2>Entrar na minha conta</h2>
      ${err ? `<div class="error-box">${esc(err)}</div>` : ""}
      <form id="form-login">
        <div class="field"><label>E-mail</label><input type="email" id="log-email" required value="${esc(session.emailDigitado)}" ${busy ? "disabled" : ""}></div>
        <div class="field"><label>Senha</label><input type="password" id="log-senha" required ${busy ? "disabled" : ""}></div>
        <button class="btn-primary" style="width:100%" type="submit" ${busy ? "disabled" : ""}>${busy ? "Entrando..." : "Entrar"}</button>
      </form>
      <p style="text-align:center; margin-top:14px;"><button class="link-btn" id="btn-forgot-password">Esqueci minha senha</button></p>
      <p style="text-align:center; margin-top:4px;"><button class="link-btn" id="goto-register-from-login">Ainda não tenho cadastro</button></p>
      <p style="text-align:center; margin-top:4px;"><button class="link-btn" id="back-to-landing2">← Voltar</button></p>
    </div>
  </div>`;
}

/* ============================================================
   VIEW: SEM EDIÇÃO ABERTA
   ============================================================ */
function viewSemEdicao(u) {
  const encerradas = edicoesOrdenadas().filter(e => e.status === "encerrada");
  // Caso do período de transição: o site foi atualizado, mas os dados antigos
  // ainda não foram importados. Quem é admin precisa ser levado direto ao botão
  // de importar, em vez de ver só "inscrições fechadas".
  if (precisaImportarLegado() && souAdmin()) {
    return `
    ${headerBar(u)}
    <div class="wrap">
      <div class="seed-box" style="text-align:left;">
        <b>Seus dados ainda estão no formato antigo.</b>
        <p style="margin:8px 0 0;">O site foi atualizado para guardar um carnaval por edição, mas os cadastros, ensaios, músicas, valores e presenças que já existiam ainda não foram importados. Enquanto isso não for feito, os batuqueiros veem o site como se não houvesse carnaval aberto.</p>
        <div style="margin-top:10px;">
          <button class="btn-primary btn-sm" id="btn-migrar-legado">Importar dados do formato antigo</button>
        </div>
        <p class="hint" style="margin-top:8px;">Prefere conferir antes? O botão <b>Painel admin</b>, no topo da página, também leva ao mesmo lugar.</p>
      </div>
    </div>`;
  }
  // Site recém-instalado: ninguém é admin ainda, então não há quem crie a primeira
  // edição. Sem essa dica, o dono do site fica sem saída nesta tela. A condição é
  // estreita de propósito — nenhum batuqueiro comum chega a ver isso.
  const siteNovoSemAdmin = edicoesCache.length === 0 && !myLegado && !pessoasCache.some(p => p.adminAccess);
  return `
  ${headerBar(u)}
  <div class="wrap">
    ${precisaImportarLegado() ? `<div class="seed-box" style="text-align:left;">Seu cadastro já existe e está guardado. A organização ainda está terminando de preparar o próximo carnaval no site — assim que abrir, é só entrar e confirmar sua inscrição.</div>` : ""}
    ${siteNovoSemAdmin ? `<div class="seed-box" style="text-align:left;">
      <b>É você quem organiza a bateria?</b>
      <p style="margin:8px 0 0;">Este site ainda não tem nenhum organizador definido, e por isso ninguém consegue criar o primeiro carnaval. Esse passo é feito uma única vez, direto no Firebase (por segurança, ninguém pode se tornar organizador pelo próprio site): no <b>Firebase Console → Firestore Database → Dados</b>, abra a coleção <b>pessoas</b>, encontre o registro com o seu e-mail e mude o campo <b>adminAccess</b> de <code>false</code> para <code>true</code>. Depois é só atualizar esta página. O passo a passo completo está no arquivo SETUP.md.</p>
    </div>` : ""}
    <div class="center-wrap card">
      <h2 style="text-align:center">Inscrições fechadas no momento</h2>
      <p class="card-sub" style="text-align:center">Não há nenhum carnaval com inscrições abertas agora. Assim que a organização abrir a próxima edição, é só entrar aqui e confirmar sua inscrição — seus dados de cadastro continuam guardados.</p>
      <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap;">
        ${encerradas.length > 0 ? `<button class="btn-secondary btn-sm" id="btn-goto-historico">Ver meu histórico de carnavais</button>` : ""}
        <button class="btn-secondary btn-sm" id="btn-goto-wiki">Abrir a WikiBrega</button>
      </div>
      <p class="hint" style="text-align:center; margin-top:10px;">A WikiBrega não depende de carnaval aberto: a história do bloco continua lá entre uma temporada e outra.</p>
    </div>
  </div>`;
}

/* ============================================================
   VIEW: CONFIRMAR INSCRIÇÃO NA EDIÇÃO
   Ao abrir uma nova edição, quem já participou antes vê os campos
   pré-preenchidos com o último carnaval em que esteve inscrito.
   ============================================================ */
function viewConfirmarInscricao(u) {
  const ed = edicaoCtx();
  const err = session.errors.inscricao;
  const busy = !!session.busy.inscricao;
  const d = session.draftInscricao || {};
  const jaParticipou = !!session.draftInscricaoDeEdicao;

  if (ed.status !== "aberta") {
    // Dois casos caem aqui e o texto precisa dizer a verdade sobre cada um: um
    // carnaval encerrado do qual a pessoa não participou, e um carnaval ainda em
    // preparação (o admin acabou de criar e voltou para a própria área). Antes,
    // os dois diziam "está encerrado" e a tela não tinha nenhuma saída.
    const emPreparacao = ed.status === "preparando";
    return `
    ${headerBar(u)}
    <div class="wrap">
      ${bannerEdicao(ed)}
      <div class="center-wrap card">
        <h2 style="text-align:center">${emPreparacao ? "Este carnaval ainda não foi aberto" : "Você não participou desta edição"}</h2>
        <p class="card-sub" style="text-align:center">${emPreparacao
          ? `O ${esc(edicaoLabel(ed))} está em preparação, então ainda não dá para se inscrever nele. Abra-o em "Gerenciar edições" quando estiver pronto.`
          : `O ${esc(edicaoLabel(ed))} está encerrado e você não tinha inscrição nele.`}</p>
        <div style="display:flex; justify-content:center; gap:8px; flex-wrap:wrap;">
          <button class="btn-secondary btn-sm" id="btn-goto-historico">Ver meu histórico</button>
        </div>
        <p class="hint" style="text-align:center; margin-top:10px;">${edicaoAberta()
          ? `Use o botão acima para voltar ao ${esc(edicaoLabel(edicaoAberta()))}, o carnaval em andamento.`
          : "Nenhum carnaval está aberto no momento."}</p>
      </div>
    </div>`;
  }

  // A mesma tela serve a dois momentos: o último passo de quem acabou de se
  // cadastrar, e a renovação anual de quem já é da bateria. Muda só o texto.
  const recemCadastrado = !!session.acabouDeCadastrar;
  return `
  ${headerBar(u)}
  <div class="wrap">
    <div class="center-wrap card" style="max-width:560px">
      ${recemCadastrado ? `<div class="step-dots"><div class="step-dot"></div><div class="step-dot"></div><div class="step-dot active"></div></div>` : ""}
      <h2>${recemCadastrado ? "Sua inscrição no" : "Confirmar inscrição —"} ${esc(edicaoLabel(ed))}</h2>
      <p class="card-sub">${recemCadastrado
        ? `Falta só dizer como você vai participar deste carnaval. A cada novo carnaval o site pergunta isso de novo, porque instrumento, camisa e disponibilidade mudam de um ano para o outro — seu cadastro em si já está pronto.`
        : jaParticipou
        ? `Preenchemos abaixo com os seus dados do ${esc(edicaoLabel(session.draftInscricaoDeEdicao))}. Confira, ajuste o que mudou e confirme para participar deste carnaval.`
        : `Preencha os dados da sua participação neste carnaval.`}</p>
      ${ed.dataDoCarnaval ? `<p class="hint" style="margin-top:-10px;">Desfile em ${dateBR(ed.dataDoCarnaval)}</p>` : ""}
      ${err ? `<div class="error-box">${esc(err)}</div>` : ""}
      <form id="form-inscricao">
        <div class="field">
          <label>Vai tocar no ${esc(edicaoLabel(ed))}?</label>
          <div class="radio-row" id="insc-radio-vaitocar">
            <div class="radio-pill ${respostaVaiTocar(d) === "Sim" ? "active" : ""}" data-val="Sim">Sim</div>
            <div class="radio-pill ${respostaVaiTocar(d) === "Não" ? "active" : ""}" data-val="Não">Não</div>
          </div>
        </div>
        <div class="field">
          <label>Posição / instrumento</label>
          <select id="insc-posicao">${posicaoOptionsHtml(d.posicao)}</select>
        </div>
        <div class="field" id="insc-wrap-posicao-outro" style="display:${d.posicao === "Outro" ? "block" : "none"}">
          <label>Qual?</label><input type="text" id="insc-posicao-outro" value="${esc(d.posicaoOutro)}">
        </div>
        <div class="field">
          <label>Tamanho da camisa</label>
          <div class="radio-row" id="insc-radio-camisa">
            ${CAMISAS.map(c => `<div class="radio-pill ${d.camisa === c ? "active" : ""}" data-val="${c}">${c}</div>`).join("")}
          </div>
        </div>
        <button class="btn-primary" style="width:100%" type="submit" ${busy ? "disabled" : ""}>${busy ? "Confirmando..." : "Confirmar minha inscrição"}</button>
      </form>
      <p style="text-align:center; margin-top:14px;"><button class="link-btn" id="btn-goto-historico">Ver meu histórico de carnavais</button> · <button class="link-btn" data-ir-videos="1">Vídeos dos arranjos</button> · <button class="link-btn" id="btn-goto-wiki">Abrir a WikiBrega</button></p>
    </div>
  </div>`;
}

/* ============================================================
   PRESENÇA POR NAIPE
   ------------------------------------------------------------
   A conta que a organização usa para saber que naipe precisa de puxada de
   orelha. O que decide tudo aqui é o UNIVERSO de cada naipe: ele é formado por
   quem está inscrito no carnaval E respondeu que vai tocar — não pela lista de
   cadastrados. Contar a lista inteira faria um naipe com muita gente que já
   avisou que não vem parecer pior do que é, e a conversa com o naipe começaria
   por um número errado.

   Duas medidas, porque uma esconde a outra: a média de presença pode estar
   razoável com metade do naipe faltando sempre, desde que a outra metade vá a
   tudo. Por isso entra também quantos NUNCA apareceram.
   ============================================================ */
/* Normaliza o nome da posição para comparar: sem acento, sem caixa, sem espaço
   sobrando. "Produção" e "producao" são a mesma coisa. */
function chaveDePosicao(nome) {
  return String(nome || "").trim().toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}
/* A posição é naipe de percussão? Quem decide é a marcação da própria posição,
   feita no painel; a lista acima só responde enquanto ninguém marcou nada. */
function ehNaipeDePercussao(nome) {
  if (!nome || nome === SEM_POSICAO) return false;      // sem posição definida não é naipe
  const pos = posicoesCache.find(p => p.nome === nome);
  if (pos && (pos.percussao === true || pos.percussao === false)) return pos.percussao;
  const chave = chaveDePosicao(nome);
  // "Diretor", "Diretor de Bateria", "Diretora de bateria": a função é a mesma.
  if (chave.startsWith("diretor")) return false;
  return !FORA_DA_PERCUSSAO_PADRAO.includes(chave);
}

/* Ensaios que entram na conta: os que JÁ ACONTECERAM e têm presença anotada.

   Ensaio marcado para daqui a três semanas não é falta de ninguém — contá-lo
   derrubava a média da bateria inteira no começo da temporada, e o naipe levava
   bronca por ensaio que ainda nem existiu. Ensaio que já passou e está sem
   nenhum registro também fica de fora: na prática é ensaio que ninguém anotou
   (ou que não houve), e tratá-lo como "ninguém foi" transformaria esquecimento
   da organização em falta de 150 pessoas. */
function ensaiosJaRealizados() {
  const hoje = hojeISO();
  return ensaiosCache.filter(e =>
    (e.data || "") <= hoje && Object.values(presencasCache).some(m => m && m[e.id]));
}

function estatisticasDePresenca() {
  const ativos = vaoTocarNaEdicao();
  const ensaios = ensaiosJaRealizados();
  const hoje = hojeISO();
  const futuros = ensaiosCache.filter(e => (e.data || "") > hoje).length;
  const semRegistro = ensaiosCache.length - ensaios.length - futuros;
  const naipeDe = p => (p.posicao || "").trim() || SEM_POSICAO;
  const esteve = (p, e) => !!(presencasCache[p.id] && presencasCache[p.id][e.id]);
  const linha = (chave, gente) => {
    const total = gente.length;
    const porEnsaio = ensaios.map(e => {
      const presentes = gente.filter(p => esteve(p, e)).length;
      return { id: e.id, rotulo: ensaioLabel(e), presentes, pct: total ? presentes / total : null };
    });
    const somaPresencas = porEnsaio.reduce((soma, x) => soma + x.presentes, 0);
    const nunca = gente.filter(p => !ensaios.some(e => esteve(p, e))).length;
    return {
      chave, rotulo: rotuloDaPosicao(chave), total, porEnsaio, nunca,
      // Média ponderada pelo tamanho do naipe, que é a mesma coisa que a média
      // dos percentuais dos ensaios (o denominador não muda de um para o outro).
      media: total && ensaios.length ? somaPresencas / (total * ensaios.length) : null,
      pctNunca: total ? nunca / total : null,
    };
  };
  const montarGrupo = gente => {
    const naipes = [...new Set(gente.map(naipeDe))]
      .map(n => linha(n, gente.filter(p => naipeDe(p) === n)))
      .sort((a, b) => a.rotulo.localeCompare(b.rotulo, "pt-BR", { sensitivity: "base" }));
    return { naipes, total: linha("__total__", gente) };
  };
  // Duas tabelas, não uma: quem toca percussão e quem está na bateria com outra
  // função (apoio, voz, produção, harmonia). Misturar os dois mexia no número
  // que interessa — a presença de quem toca — e cobrava de um grupo a régua do
  // outro, que vai a ensaio por motivos diferentes.
  const percussao = ativos.filter(p => ehNaipeDePercussao(naipeDe(p)));
  const apoio = ativos.filter(p => !ehNaipeDePercussao(naipeDe(p)));
  return { ensaios, percussao: montarGrupo(percussao), apoio: montarGrupo(apoio), ativos, futuros, semRegistro };
}

const pctTexto = v => (v === null || v === undefined ? "—" : Math.round(v * 100) + "%");

function boxPresencaPorNaipe() {
  const { ensaios, percussao, apoio, futuros, semRegistro } = estatisticasDePresenca();
  if (!ensaios.length || (!percussao.naipes.length && !apoio.naipes.length)) return "";

  const tabela = (grupo, titulo, explicacao, rotuloTotal) => {
    if (!grupo.naipes.length) return "";
    // O destaque é relativo ao PRÓPRIO grupo: comparar um apoiador com a média
    // da percussão seria cobrar dele uma régua que não é a dele.
    const abaixoDaMedia = n => grupo.total.media !== null && n.media !== null && n.media < grupo.total.media;
    const linhaHtml = (n, ehTotal) => `
      <tr class="${ehTotal ? "presenca-total-row" : ""}">
        <td class="name-cell">${ehTotal ? `<b>${esc(rotuloTotal)}</b>` : esc(n.rotulo)}</td>
        <td class="center">${n.total}</td>
        ${n.porEnsaio.map(x => `<td class="center">${pctTexto(x.pct)}</td>`).join("")}
        <td class="center">${ehTotal || !abaixoDaMedia(n)
          ? `<b>${pctTexto(n.media)}</b>`
          : `<span class="badge badge-warning" title="Abaixo da média do grupo (${pctTexto(grupo.total.media)})">${pctTexto(n.media)}</span>`}</td>
        <td class="center">${n.nunca === 0
          ? `<span class="hint">ninguém</span>`
          : `<span class="badge badge-critical" title="${n.nunca} de ${n.total} nunca apareceram">${pctTexto(n.pctNunca)}</span>`}</td>
      </tr>`;
    return `
      <div class="set-bloco" style="margin-top:14px;">
        <div class="set-head">
          <h3>${esc(titulo)}</h3>
          <span class="hint">${grupo.total.total} pessoa${grupo.total.total === 1 ? "" : "s"} · ${explicacao}</span>
        </div>
        <div class="table-scroll">
          <table>
            <thead><tr>
              <th>Posição</th>
              <th class="center" title="Inscritos nessa posição que responderam que vão tocar">Ativos</th>
              ${ensaios.map(e => `<th class="center">${ensaioLabel(e)}</th>`).join("")}
              <th class="center">Média</th>
              <th class="center" title="Quanto do grupo não apareceu em nenhum ensaio">Nunca foi</th>
            </tr></thead>
            <tbody>${grupo.naipes.map(n => linhaHtml(n, false)).join("")}</tbody>
            <tfoot>${linhaHtml(grupo.total, true)}</tfoot>
          </table>
        </div>
      </div>`;
  };

  return `
    <div class="card">
      <div class="card-head">
        <div>
          <h2>Presença por naipe</h2>
          <p class="card-sub" style="margin-bottom:0">Percentual de presença nos <b>${ensaios.length} ensaio${ensaios.length === 1 ? "" : "s"} já realizado${ensaios.length === 1 ? "" : "s"}</b>, separado em quem toca percussão e quem está na bateria com outra função. A conta é sobre quem está inscrito e respondeu que vai tocar; quem avisou que não vai fica fora, para o naipe não parecer pior do que é.${futuros || semRegistro ? ` Fora da conta: ${[futuros ? `${futuros} ensaio${futuros === 1 ? "" : "s"} ainda por vir` : "", semRegistro ? `${semRegistro} sem presença anotada` : ""].filter(Boolean).join(" e ")}.` : ""}</p>
        </div>
        ${souAdmin() ? `<button class="btn-secondary btn-sm" id="btn-exportar-presenca-xlsx" title="Baixa a matriz de presença e os percentuais por naipe, com as contas em fórmulas">Baixar Excel (.xlsx)</button>` : ""}
      </div>
      ${tabela(percussao, "Naipes de percussão", "é esta a presença da bateria tocando", "Percussão — total")}
      ${tabela(apoio, "Apoio, voz e outras funções", "conta à parte, com régua própria", "Apoio — total")}
      <p class="hint" style="margin-top:12px;">A média destacada em amarelo é a de uma posição abaixo da média do próprio grupo. A coluna <b>Nunca foi</b> existe porque a média esconde esse caso: metade do naipe indo a tudo e a outra metade não indo a nada dá a mesma média de todo mundo indo à metade dos ensaios — e são problemas diferentes. Quem entra em cada tabela é definido em <b>Painel admin → Posições</b>, pela marcação "Toca percussão". Os filtros acima valem para a tabela de presença; estas são sempre o carnaval inteiro.</p>
    </div>`;
}

/* ============================================================
   VIEW: BATUQUEIRO
   ============================================================ */
/* Chamada curta da WikiBrega, no alto da área do batuqueiro. Uma linha e um
   botão: ela convive com "Meus dados" e "Pagamento" sem empurrar os dois para
   baixo da dobra. O texto muda conforme o acervo — wiki vazia pede história,
   wiki com conteúdo mostra o que mexeram por último, que é o que faz alguém
   clicar. */
function faixaWikiBrega() {
  const lista = wikiCache || [];
  const recente = lista.length
    ? lista.slice().sort((a, b) => dataDoCarimbo(b.atualizadoEm) - dataDoCarimbo(a.atualizadoEm))[0]
    : null;
  // Só a mídia do verbete em destaque: uma leitura, não uma por verbete do
  // acervo inteiro numa tela que todo mundo abre o tempo todo.
  if (recente) carregarMidiasDe([recente.id]);
  const foto = recente ? (wikiMidiasCache[recente.id] || []).find(m => m.tipo === "imagem") : null;

  if (!recente) {
    return `
    <div class="faixa-wiki">
      <div class="faixa-wiki-texto">
        <b>WikiBrega</b>
        <span>A enciclopédia do bloco: de onde veio o nome, a história das músicas, o ensaio que virou lenda. Qualquer um escreve, qualquer um corrige.</span>
      </div>
      <button class="btn-secondary btn-sm" id="btn-goto-wiki">Escrever a primeira história</button>
    </div>`;
  }
  // O teaser é o verbete mais recente, com o começo do texto e a foto: é ele
  // que faz a pessoa clicar. "WikiBrega · 3 verbetes" não desperta nada.
  return `
    <div class="faixa-wiki">
      <button class="faixa-wiki-teaser" data-abrir-verbete="${recente.id}" title="Abrir este verbete">
        ${foto ? `<img class="faixa-wiki-foto" src="${esc(foto.url)}" alt="" loading="lazy">` : ""}
        <span class="faixa-wiki-texto">
          <span class="faixa-wiki-etiqueta">WikiBrega · ${lista.length} ${lista.length === 1 ? "verbete" : "verbetes"}</span>
          <b>${esc(recente.titulo || "(sem título)")}</b>
          <span class="faixa-wiki-trecho">${esc(resumoDoVerbete(recente, 220)) || "Verbete ainda em branco — abra e conte a história."}</span>
        </span>
      </button>
      <button class="btn-secondary btn-sm" id="btn-goto-wiki">Abrir a WikiBrega</button>
    </div>`;
}

/* Faixa dos vídeos, logo abaixo da WikiBrega e pelo mesmo motivo: um link de
   texto solto no meio da tela não é visto. Mostra qual foi o último vídeo que
   entrou, que é a única novidade que essa tela tem de um dia para o outro. */
function faixaVideos() {
  const comVideo = linhasDoRepertorio(musicasPublicadas()).filter(l => l.video);
  if (!comVideo.length) {
    return `
    <div class="faixa-wiki faixa-videos">
      <div class="faixa-wiki-texto">
        <span class="faixa-wiki-etiqueta">Vídeos dos arranjos</span>
        <span>Nenhuma música deste carnaval tem vídeo ainda. Os dos carnavais anteriores continuam aqui.</span>
      </div>
      <button class="btn-secondary btn-sm" data-ir-videos="1">Ver os vídeos</button>
    </div>`;
  }
  // Sem carimbo (vídeo colado antes desta versão do site) a música vai para o
  // fim da fila em vez de disputar o posto de "último" com data inventada.
  const recente = [...comVideo].sort((a, b) => dataDoCarimbo(b.videoEm) - dataDoCarimbo(a.videoEm))[0];
  const mini = miniaturaDoVideo(recente.video);
  const detalhe = [`Set ${recente.set} · ${recente.pos}ª`, recente.tom && `Tom ${recente.tom}`, recente.cantor]
    .filter(Boolean).map(esc).join(" · ");
  return `
    <div class="faixa-wiki faixa-videos">
      <a class="faixa-wiki-teaser" href="${esc(recente.video)}" target="_blank" rel="noopener noreferrer"
         title="Abrir o vídeo de ${esc(recente.nome)} no YouTube">
        <span class="faixa-video-thumb"${mini ? ` style="background-image:url('${esc(mini)}')"` : ""}><span class="video-play">&#9654;</span></span>
        <span class="faixa-wiki-texto">
          <span class="faixa-wiki-etiqueta">Vídeos dos arranjos · ${comVideo.length} ${comVideo.length === 1 ? "música" : "músicas"}</span>
          <b>${esc(recente.nome)}</b>
          <span class="faixa-wiki-trecho">${recente.videoEm ? "Último vídeo que entrou" : "Vídeo do arranjo"} · ${detalhe}</span>
        </span>
      </a>
      <button class="btn-secondary btn-sm" data-ir-videos="1">Ver os vídeos</button>
    </div>`;
}

/* Qual ensaio a tela da presença está mostrando. Sem escolha feita, abre no
   mais recente que já aconteceu (é o que acabou de ser marcado na chamada); não
   havendo nenhum realizado, no primeiro que vem pela frente. Escolha que aponta
   para ensaio apagado é descartada, em vez de deixar a tabela vazia com o
   seletor dizendo outra coisa. */
function escolhaDeEnsaioDaPresenca() {
  if (!ensaiosCache.length) return "todos";
  const escolha = session.presencaEnsaioSel;
  if (escolha === "todos") return "todos";
  if (escolha && ensaiosCache.some(e => e.id === escolha)) return escolha;
  const hoje = hojeISO();
  const realizados = ensaiosCache.filter(e => (e.data || "") <= hoje);
  const alvo = realizados.length ? realizados[realizados.length - 1] : ensaiosCache[0];
  return alvo.id;
}

function viewBatuqueiro() {
  const u = perfilMesclado();
  const ed = edicaoCtx();
  // Um filtro que aponta para algo que não existe mais (ensaio apagado, posição
  // removida) esvaziava a tela enquanto o seletor exibia "Todos" — o filtro
  // mentia sobre o próprio estado, e reselecionar "Todos" nem disparava change.
  limparFiltroInvalido("presencaEnsaioFiltro", ensaiosCache.map(e => e.id));
  /* A tabela mostra UM ensaio por vez. Com a temporada inteira lado a lado,
     ver a data de hoje exigia rolar a tabela para o lado — e, como marcar
     presença redesenha a tela, a rolagem voltava ao começo a cada clique. */
  const ensaioEscolhido = escolhaDeEnsaioDaPresenca();
  const ensaios = ensaioEscolhido === "todos"
    ? ensaiosCache
    : ensaiosCache.filter(e => e.id === ensaioEscolhido);
  // Quem avisou que não vai tocar não vai a ensaio: fora da tabela de presença.
  const todos = vaoTocarNaEdicao();
  limparFiltroInvalido("presencaFiltro", valoresExistentes(todos, p => (p.posicao || "").trim() || SEM_POSICAO));
  // As duas listas se encadeiam: escolhido um ensaio, o filtro de posição passa
  // a oferecer só os naipes que têm alguém com presença marcada nele; escolhido
  // um naipe, a lista de ensaios encolhe do mesmo jeito.
  const temPresencaNoEnsaio = (p, eid) => !!(presencasCache[p.id] && presencasCache[p.id][eid]);
  const pessoasParaOpcoes = todos;
  const opcPresencaPosicao = [...new Set([
    ...valoresExistentes(pessoasParaOpcoes, p => (p.posicao || "").trim() || SEM_POSICAO),
    ...listaDeFiltro("presencaFiltro"),
  ])].map(v => ({
    valor: v, rotulo: rotuloDaPosicao(v),
    qtd: pessoasParaOpcoes.filter(p => ((p.posicao || "").trim() || SEM_POSICAO) === v).length,
  })).sort((a, b) => a.rotulo.localeCompare(b.rotulo, "pt-BR", { sensitivity: "base" }));
  const editavel = edicaoEditavel(ed);

  return `
  ${headerBar(u)}
  <div class="wrap">
    ${bannerEdicao(ed)}

    <!-- FAIXA DA WIKIBREGA: fica no alto porque é o que a pessoa não vem
         procurar. Pagamento e presença ela abre por obrigação; a história do
         bloco só é lida se estiver no caminho. -->
    ${faixaWikiBrega()}

    <!-- A caixa do repertório só nasce quando já existe repertório; esta faixa
         não depende dela, senão no começo do ano ninguém chega aos vídeos. -->
    ${faixaVideos()}

    <div class="two-col">
      <!-- BOX 1: MEUS DADOS -->
      <div class="card">
        <div class="card-head">
          <div><h2>Meus dados</h2><p class="card-sub" style="margin-bottom:0">Suas informações de cadastro</p></div>
          ${!session.editingMyData && editavel ? `<button class="btn-secondary btn-sm" id="btn-edit-data">Editar</button>` : ``}
        </div>
        ${session.editingMyData ? renderEditMyData(u) : renderViewMyData(u, ed)}
      </div>

      <!-- BOX 2: PAGAMENTO DA ANUIDADE -->
      <div class="card">
        <div class="card-head">
          <div><h2>Pagamento da anuidade</h2><p class="card-sub" style="margin-bottom:0">${isIsento(u) ? "Situação da sua anuidade" : (planoValido(u.formaPagamento) ? `Forma escolhida: ${planoLabel(u.formaPagamento)}` : "Escolha como prefere pagar")}</p></div>
          ${isIsento(u) || !planoValido(u.formaPagamento) ? "" : `<span class="badge ${paymentStatus(u).cls}">${paymentStatus(u).label}</span>`}
        </div>
        ${renderPaymentBoxBody(u, editavel)}
      </div>
    </div>

    <!-- BOX 2b: ENCOMENDA DE PELES E ADESIVOS -->
    ${boxEncomenda(u)}
    ${visualizadorDeImagem()}

    <!-- BOX 3: PRESENÇA EM ENSAIOS -->
    <div class="card">
      <div class="card-head">
        <div><h2>Presença em ensaios</h2><p class="card-sub" style="margin-bottom:0">${souEditorDePresenca() && editavel ? "Clique em SIM/NÃO para marcar a presença de qualquer batuqueiro em cada ensaio" : "Veja a presença de todos os batuqueiros em cada ensaio"}</p></div>
      </div>
      <div class="filter-row">
        ${filtroMulti("presencaFiltro", "Filtrar por posição", opcPresencaPosicao, "Todas as posições")}
        <div class="multi">
          <label for="presenca-ensaio">Ensaio</label>
          <select id="presenca-ensaio">
            ${ensaiosCache.map(e => `<option value="${e.id}" ${e.id === ensaioEscolhido ? "selected" : ""}>${esc(ensaioLabel(e))}${(e.data || "") <= hojeISO() ? "" : " (ainda vem)"}</option>`).join("")}
            <option value="todos" ${ensaioEscolhido === "todos" ? "selected" : ""}>Todos os ensaios (tabela larga)</option>
          </select>
        </div>
        ${filtroAtivo("presencaFiltro") ? `<div class="multi"><label>&nbsp;</label><button class="btn-ghost btn-sm" id="presenca-limpar-filtros">Limpar filtros</button></div>` : ""}
      </div>
      ${ensaiosCache.length === 0 ? `<div class="hint">Nenhum ensaio cadastrado ainda.</div>` : (() => {
        const pessoasFiltradas = todos.filter(p => passaNoFiltro("presencaFiltro", (p.posicao || "").trim() || SEM_POSICAO));
        return `
      <div class="table-scroll">
        <table>
          <thead><tr>
            <th>Batuqueiro</th><th>Posição</th>
            ${ensaios.map(e => `<th>${ensaioLabel(e)}</th>`).join("")}
          </tr></thead>
          <tbody>
            ${pessoasFiltradas.map(p => `
              <tr class="${p.id === u.id ? "me" : ""}">
                <td class="name-cell">${nomeComApelido(p)}${p.id === u.id ? ' <span class="muted-sm">(você)</span>' : ""}</td>
                <td>${esc(p.posicao)}</td>
                ${ensaios.map(e => {
                  const on = !!(presencasCache[p.id] && presencasCache[p.id][e.id]);
                  if (!souEditorDePresenca() || !editavel) return `<td><span class="badge ${on ? "badge-good" : "badge-critical"}">${on ? "Presente" : "Ausente"}</span></td>`;
                  return `<td><div class="toggle ${on ? "on" : "off"}" data-uid="${p.id}" data-eid="${e.id}"><span class="yes">SIM</span><span class="no">NÃO</span></div></td>`;
                }).join("")}
              </tr>`).join("") || `<tr><td colspan="${2 + ensaios.length}" class="hint">Ninguém encontrado com esse filtro.</td></tr>`}
          </tbody>
        </table>
      </div>
      <div class="legend"><span><i style="background:var(--good)"></i>Presente</span><span><i style="background:var(--critical)"></i>Ausente</span></div>

      <!-- Os totais ficam FORA da tabela de marcação, e sempre com a temporada
           inteira: o número que interessa é a comparação entre os ensaios, e ele
           sumia junto com as colunas quando a tela passou a mostrar uma data. -->
      <h3 style="margin-top:20px;">Total de presentes, ensaio a ensaio</h3>
      <p class="hint" style="margin-top:0;">A conta acompanha o filtro de posição${filtroAtivo("presencaFiltro") ? ` (${pessoasFiltradas.length} pessoa${pessoasFiltradas.length === 1 ? "" : "s"} no filtro)` : ""}, mas não a data escolhida acima — aqui estão todos os ensaios.</p>
      <div class="table-scroll">
        <table>
          <thead><tr><th>Ensaio</th><th class="center">Presentes</th><th class="center">Do total</th><th class="center">%</th></tr></thead>
          <tbody id="presenca-totais-tbody">
            ${ensaiosCache.map(e => {
              const presentes = pessoasFiltradas.filter(p => presencasCache[p.id] && presencasCache[p.id][e.id]).length;
              const pct = pessoasFiltradas.length ? Math.round((presentes / pessoasFiltradas.length) * 100) : 0;
              const vindouro = (e.data || "") > hojeISO();
              return `<tr class="${e.id === ensaioEscolhido ? "me" : ""}">
                <td class="name-cell">${esc(ensaioLabel(e))}${vindouro ? ' <span class="muted-sm">(ainda vem)</span>' : ""}</td>
                <td class="center"><b>${presentes}</b></td>
                <td class="center">${pessoasFiltradas.length}</td>
                <td class="center">${vindouro && presentes === 0 ? "—" : `${pct}%`}</td>
              </tr>`;
            }).join("")}
          </tbody>
          ${ensaiosJaRealizados().length ? `<tfoot><tr class="presenca-total-row">
            <td class="name-cell">Média dos ensaios já realizados</td>
            <td class="center"><b>${(() => {
              const feitos = ensaiosJaRealizados();
              const soma = feitos.reduce((t, e) => t + pessoasFiltradas.filter(p => presencasCache[p.id] && presencasCache[p.id][e.id]).length, 0);
              return feitos.length ? Math.round(soma / feitos.length) : 0;
            })()}</b></td>
            <td class="center">${pessoasFiltradas.length}</td>
            <td class="center">${(() => {
              const feitos = ensaiosJaRealizados();
              const soma = feitos.reduce((t, e) => t + pessoasFiltradas.filter(p => presencasCache[p.id] && presencasCache[p.id][e.id]).length, 0);
              const base = feitos.length * pessoasFiltradas.length;
              return base ? `${Math.round((soma / base) * 100)}%` : "—";
            })()}</td>
          </tr></tfoot>` : ""}
        </table>
      </div>`;
      })()}
    </div>

    <!-- BOX 3b: PRESENÇA POR NAIPE -->
    ${boxPresencaPorNaipe()}

    <!-- BOX 4: REPERTÓRIO ENSAIADO -->
    ${(() => {
      const todasLinhas = linhasDoRepertorio(musicasPublicadas());
      if (!todasLinhas.length) return "";

      const busca = (session.repBusca || "").trim().toLowerCase();
      const ordCol = COLUNAS_REPERTORIO[session.repOrdemCol] ? session.repOrdemCol : "";
      const ordDir = session.repOrdemDir === "desc" ? "desc" : "asc";

      // Cada filtro diz qual valor da linha ele olha. "sem" e "nenhum" são
      // valores de verdade aqui (sem tom definido, ainda não ensaiada), por isso
      // entram como opção normal em vez de caso especial.
      const filtrosRep = [
        { chave: "repFiltroSet", campos: l => String(l.set) },
        { chave: "repFiltroTom", campos: l => l.tom || "sem" },
        { chave: "repFiltroCantor", campos: l => l.cantor || "sem" },
        { chave: "repFiltroEnsaio", campos: l => (l.ensaios.length ? l.ensaios : ["nenhum"]) },
        { chave: "repFiltroNova", campos: l => (l.nova ? "nova" : "repetida") },
        { chave: "repFiltroQtdEnsaios", campos: l => String(l.ensaios.length) },
        { chave: "repFiltroVideo", campos: l => (l.video ? "com" : "sem") },
      ];
      const porBusca = todasLinhas.filter(l => !busca || l.nome.toLowerCase().includes(busca));
      const ordenarRotulos = lista => lista.sort((a, b) => a.rotulo.localeCompare(b.rotulo, "pt-BR", { sensitivity: "base" }));
      const contar = (base, campos, valor) => base.filter(l => {
        const v = campos(l);
        return (Array.isArray(v) ? v : [v]).includes(valor);
      }).length;
      const opcoesDe = (chave, rotuloDe, ordenar = true) => {
        const alvo = filtrosRep.find(f => f.chave === chave);
        const base = porBusca.filter(l => filtrosRep.every(f => f.chave === chave || passaNoFiltro(f.chave, f.campos(l))));
        // Valida contra a lista INTEIRA, não contra o que a busca deixou: digitar
        // na busca não pode apagar o filtro escolhido.
        limparFiltroInvalido(chave, valoresExistentes(todasLinhas, alvo.campos));
        const valores = opcoesEncadeadas(porBusca, filtrosRep, chave);
        const lista = valores.map(v => ({ valor: v, rotulo: rotuloDe(v), qtd: contar(base, alvo.campos, v) }));
        return ordenar ? ordenarRotulos(lista) : lista;
      };
      const nomeDoEnsaio = id => {
        if (id === "nenhum") return "Ainda não ensaiada";
        const e = ensaiosCache.find(x => x.id === id);
        return e ? ensaioLabel(e) : id;
      };
      const opcSet = opcoesDe("repFiltroSet", v => `Set ${v}`, false).sort((a, b) => Number(a.valor) - Number(b.valor));
      const opcTom = opcoesDe("repFiltroTom", v => (v === "sem" ? "Sem tom definido" : v));
      const opcCantor = opcoesDe("repFiltroCantor", v => (v === "sem" ? "Sem cantor(a) definido" : v));
      const opcEnsaio = opcoesDe("repFiltroEnsaio", nomeDoEnsaio);
      const opcNova = opcoesDe("repFiltroNova", v => (v === "nova" ? "Nova no bloco" : "Já tocou antes"));
      const opcVideo = opcoesDe("repFiltroVideo", v => (v === "com" ? "Com vídeo" : "Sem vídeo"));
      const opcQtdEnsaios = opcoesDe("repFiltroQtdEnsaios",
        v => (v === "0" ? "Nenhum ensaio ainda" : `${v} ensaio${v === "1" ? "" : "s"}`), false)
        .sort((a, b) => Number(a.valor) - Number(b.valor));

      const linhas = ordenarLinhasRepertorio(
        porBusca.filter(l => filtrosRep.every(f => passaNoFiltro(f.chave, f.campos(l)))),
        ordCol, ordDir);

      const filtrando = filtrosRep.some(f => filtroAtivo(f.chave)) || !!busca;
      const seta = col => ordCol === col ? (ordDir === "asc" ? " \u2191" : " \u2193") : "";
      const th = (col, rotulo, classe) =>
        `<th class="${classe || ""} ord" data-ord-rep="${col}" title="Clique para ordenar por ${rotulo.toLowerCase()}" aria-sort="${ordCol === col ? (ordDir === "asc" ? "ascending" : "descending") : "none"}">${rotulo}${seta(col)}</th>`;

      return `
    <div class="card">
      <div class="card-head">
        <div><h2>Repertório</h2><p class="card-sub" style="margin-bottom:0">Músicas do ${esc(edicaoLabel(ed))} na ordem dos dois sets, e em quais ensaios cada uma foi tocada. Clique no título de uma coluna para ordenar por ela.${
          // A explicação da cor só aparece quando existe o que explicar: num
          // repertório sem nenhum vídeo ela seria uma linha a mais para ler,
          // sobre algo que a pessoa não vê na tela.
          todasLinhas.some(l => l.video)
            ? ` <b class="legenda-video">Música com o nome em azul tem vídeo do arranjo no YouTube — é só clicar no nome para abrir. O botão <b>Vídeos</b> reúne todas elas numa tela só.</b>`
            : ""}</p></div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <!-- Sempre visível, mesmo sem nenhum vídeo neste carnaval: é justamente
               no começo do ano, com o repertório novo e ainda sem link, que a
               pessoa quer rever os vídeos dos carnavais anteriores. A tela
               explica o vazio e oferece os outros anos. -->
          <button class="btn-primary btn-sm" data-ir-videos="1" title="Abre a lista só com as músicas que têm vídeo do arranjo">Vídeos</button>
          <button class="btn-secondary btn-sm" id="btn-exportar-repertorio-batuqueiro" title="Baixa o repertório completo em Excel, na ordem dos sets — o filtro da tela não muda a planilha">Baixar Excel (.xlsx)</button>
        </div>
      </div>

      <div class="filter-row">
        <div style="flex:1; min-width:200px;">
          <label>Buscar música</label>
          <input type="text" id="rep-busca" value="${esc(session.repBusca || "")}" placeholder="Digite parte do nome">
        </div>
        ${filtroMulti("repFiltroSet", "Set", opcSet, "Os dois")}
        ${filtroMulti("repFiltroTom", "Tom", opcTom, "Todos")}
        ${filtroMulti("repFiltroCantor", "Cantor(a)", opcCantor, "Todos")}
        ${filtroMulti("repFiltroEnsaio", "Ensaiada em", opcEnsaio, "Qualquer ensaio")}
        ${filtroMulti("repFiltroNova", "Nova no bloco?", opcNova, "Todas")}
        ${filtroMulti("repFiltroQtdEnsaios", "Quantos ensaios", opcQtdEnsaios, "Qualquer quantidade")}
        ${filtroMulti("repFiltroVideo", "Vídeo do arranjo", opcVideo, "Com e sem")}
        ${(filtrando || ordCol) ? `<div><label>&nbsp;</label><button class="btn-ghost btn-sm" id="rep-limpar">Limpar e voltar à ordem dos sets</button></div>` : ""}
      </div>

      <div class="table-scroll">
        <table id="tabela-repertorio-batuqueiro">
          <thead><tr>
            ${th("set", "Set", "center")}
            ${th("pos", "#", "center")}
            ${th("nome", "Música")}
            ${th("nova", "Nova?", "center")}
            ${th("tom", "Tom")}
            ${th("cantor", "Cantor(a)")}
            ${th("ensaios", "Ensaios", "center")}
            <th>Ensaiada em</th>
          </tr></thead>
          <tbody>
            ${linhas.map((l, i) => `<tr data-musica-rep="${l.id}">
                <td class="center">${(!ordCol && (i === 0 || linhas[i - 1].set !== l.set)) ? `<b>${l.set}</b>` : (ordCol ? l.set : "")}</td>
                <td class="center">${l.pos}</td>
                <td class="name-cell">${l.video
                  ? `<a class="musica-com-video" href="${esc(l.video)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(l.nome)} — abrir o vídeo no YouTube" title="Abrir o vídeo desta música no YouTube">${esc(l.nome)}</a>`
                  : esc(l.nome)}</td>
                <td class="center"><span class="badge ${l.nova ? "badge-isenta" : "badge-good"}">${l.nova ? "Nova" : "Já tocou"}</span></td>
                <td>${esc(l.tom) || "—"}</td>
                <td>${esc(l.cantor) || "—"}</td>
                <td class="center">${l.ensaios.length}</td>
                <td>${l.datas.length ? esc(l.datas.join(", ")) : '<span class="hint">Ainda não</span>'}</td>
              </tr>`).join("") || `<tr><td colspan="8" class="hint">Nenhuma música com esses filtros.</td></tr>`}
          </tbody>
        </table>
      </div>
      <p class="hint" style="margin-top:10px;">${linhas.length} de ${todasLinhas.length} música${todasLinhas.length === 1 ? "" : "s"}${ordCol ? " · ordenado por coluna, não pela ordem de tocar" : ""}</p>
    </div>`;
    })()}
  </div>`;
}

/* ------------------------------------------------------------
   Repertório do batuqueiro: ordenar e filtrar
   ------------------------------------------------------------
   A tabela nasce na ordem dos sets, que é a ordem de tocar. Mas com repertório
   grande, quem procura uma música específica (ou quer ver o que ainda não foi
   ensaiado, ou tudo que uma pessoa canta) precisa de outro caminho — por isso
   cada coluna ordena, e as colunas de valor repetido filtram.

   Toda opção escolhida é conferida contra as opções que existem AGORA: uma
   música removida levava embora o tom que estava selecionado, o seletor voltava
   a exibir "Todos" e a tabela continuava filtrada por um valor invisível, sem
   jeito de desfazer.
   ------------------------------------------------------------ */
/* ------------------------------------------------------------
   Filtros de múltipla escolha, com opções encadeadas
   ------------------------------------------------------------
   Todo filtro do site guarda uma LISTA de valores escolhidos. Lista vazia quer
   dizer "todos" — é o estado inicial e o que o botão Limpar devolve.

   As opções de cada filtro são calculadas sobre os dados já filtrados pelos
   OUTROS filtros. Assim, escolher um naipe faz o filtro de ensaio passar a
   oferecer só os ensaios em que aquele naipe aparece, em vez de oferecer
   combinações que não têm nenhuma linha. O valor que já está escolhido entra na
   lista de qualquer jeito, senão não haveria como desmarcá-lo.
   ------------------------------------------------------------ */
function listaDeFiltro(chave) {
  const v = session[chave];
  if (Array.isArray(v)) return v;
  // Tolera o formato antigo (um valor só) para a troca não quebrar uma sessão
  // que já estava aberta.
  return v && v !== "todas" && v !== "todos" ? [v] : [];
}
function filtroAtivo(chave) { return listaDeFiltro(chave).length > 0; }
function passaNoFiltro(chave, valores) {
  const escolhidos = listaDeFiltro(chave);
  if (!escolhidos.length) return true;
  const lista = Array.isArray(valores) ? valores : [valores];
  return lista.some(v => escolhidos.includes(v));
}
/* Opções de um filtro: os valores que sobrevivem aos outros filtros, mais o que
   já está escolhido. `campos` devolve, para cada item, o(s) valor(es) dele. */
function opcoesEncadeadas(itens, filtros, chave) {
  const outros = filtros.filter(f => f.chave !== chave);
  const sobrevivem = itens.filter(item => outros.every(f => passaNoFiltro(f.chave, f.campos(item))));
  const alvo = filtros.find(f => f.chave === chave);
  const vistos = new Set();
  sobrevivem.forEach(item => {
    const v = alvo.campos(item);
    (Array.isArray(v) ? v : [v]).forEach(x => { if (x !== null && x !== undefined && x !== "") vistos.add(x); });
  });
  listaDeFiltro(chave).forEach(x => vistos.add(x));
  return [...vistos];
}
/* Todos os valores que existem de verdade na lista, sem considerar escolha
   nenhuma. É o universo usado para validar o que está marcado — separado de
   opcoesEncadeadas, que inclui de propósito o valor já escolhido para ele poder
   ser desmarcado. Misturar os dois fazia a validação se aprovar sozinha. */
function valoresExistentes(itens, campos) {
  const vistos = new Set();
  itens.forEach(item => {
    const v = campos(item);
    (Array.isArray(v) ? v : [v]).forEach(x => { if (x !== null && x !== undefined && x !== "") vistos.add(x); });
  });
  return [...vistos];
}

/* Tira da escolha o que não existe mais. Devolve true se mexeu — o chamador usa
   isso para não deixar um filtro morto continuar escondendo linhas. */
function limparFiltroInvalido(chave, opcoesValidas) {
  const antes = listaDeFiltro(chave);
  const depois = antes.filter(v => opcoesValidas.includes(v));
  if (antes.length === depois.length) { session[chave] = antes; return false; }
  session[chave] = depois;
  return true;
}
function resumoDoFiltro(chave, opcoes, rotuloVazio) {
  const escolhidos = listaDeFiltro(chave);
  if (!escolhidos.length) return rotuloVazio;
  if (escolhidos.length === 1) {
    const achou = opcoes.find(o => o.valor === escolhidos[0]);
    return achou ? achou.rotulo : escolhidos[0];
  }
  return `${escolhidos.length} selecionados`;
}
/* O seletor em si. É um botão que abre uma caixa de caixas-de-seleção: o
   <select multiple> nativo exige ctrl+clique no computador e é praticamente
   inutilizável no celular, que é por onde a bateria usa o site. */
function filtroMulti(chave, rotulo, opcoes, rotuloVazio) {
  const escolhidos = listaDeFiltro(chave);
  const aberto = session.multiAberto === chave;
  return `
    <div class="multi" data-multi="${esc(chave)}">
      <label>${esc(rotulo)}</label>
      <button type="button" class="multi-btn${escolhidos.length ? " tem-escolha" : ""}" data-abrir-multi="${esc(chave)}" aria-expanded="${aberto}" aria-haspopup="true">
        <span>${esc(resumoDoFiltro(chave, opcoes, rotuloVazio))}</span><span class="multi-seta">${aberto ? "\u25B4" : "\u25BE"}</span>
      </button>
      ${aberto ? `
      <div class="multi-pop">
        ${opcoes.length === 0 ? `<p class="hint" style="margin:4px 8px;">Nenhuma opção com os outros filtros.</p>` : opcoes.map(o => `
          <label class="multi-item">
            <input type="checkbox" class="multi-opt" data-multi-chave="${esc(chave)}" data-valor="${esc(o.valor)}" ${escolhidos.includes(o.valor) ? "checked" : ""}>
            <span>${esc(o.rotulo)}</span>${o.qtd === undefined ? "" : `<span class="multi-qtd">${o.qtd}</span>`}
          </label>`).join("")}
        <div class="multi-rodape">
          <button type="button" class="btn-ghost btn-sm" data-limpar-multi="${esc(chave)}" ${escolhidos.length ? "" : "disabled"}>Limpar</button>
          <button type="button" class="btn-secondary btn-sm" data-fechar-multi="1">Fechar</button>
        </div>
      </div>` : ""}
    </div>`;
}

function opcaoValida(valor, opcoes) {
  return valor && opcoes.includes(valor) ? valor : "todas";
}
/* Uma linha da tabela já com tudo que ordena e filtra resolvido. A posição no
   set é calculada aqui, na ordem de execução, e segue com a linha quando a
   tabela é reordenada por outra coluna — senão o número viraria o índice da
   linha e mentiria sobre a ordem de tocar. */
/* Link de vídeo da música. Só YouTube, de propósito: o campo existe para os
   vídeos de arranjo que o bloco já publica lá, e um campo de URL livre num site
   que todo mundo abre no celular é um convite a colar qualquer coisa — inclusive
   link de golpe. Aceita as formas que o YouTube realmente entrega (youtu.be,
   youtube.com/watch, /live, /shorts, com ou sem www ou m). */
function linkDeVideoValido(url) {
  const texto = String(url || "").trim();
  if (!texto) return "";
  let u;
  try { u = new URL(texto.startsWith("http") ? texto : `https://${texto}`); }
  catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const permitidos = ["youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com", "youtu.be"];
  if (!permitidos.includes(host)) return null;
  u.protocol = "https:";
  return u.toString();
}

/* Id do vídeo dentro do endereço do YouTube, nos formatos que a organização
   cola na prática: youtu.be/ID, watch?v=ID, /shorts/ID e /embed/ID. Serve para
   montar a miniatura — e, não achando, a tela mostra o cartão sem imagem em vez
   de pedir uma imagem quebrada ao navegador. */
function idDoVideoYoutube(url) {
  const texto = String(url || "").trim();
  if (!texto) return "";
  let u;
  try { u = new URL(texto.startsWith("http") ? texto : `https://${texto}`); } catch { return ""; }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  let id = "";
  if (host === "youtu.be") id = u.pathname.slice(1);
  else if (u.searchParams.get("v")) id = u.searchParams.get("v");
  else {
    const m = u.pathname.match(/\/(shorts|embed|v)\/([^/?#]+)/);
    if (m) id = m[2];
  }
  id = (id || "").split("/")[0];
  return /^[A-Za-z0-9_-]{6,24}$/.test(id) ? id : "";
}
function miniaturaDoVideo(url) {
  const id = idDoVideoYoutube(url);
  return id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : "";
}

/* AVISO DA REGÊNCIA. Texto do bloco, exibido inteiro e no alto: é a diferença
   entre a pessoa estudar o arranjo do vídeo e achar que ele é lei. */
const AVISO_VIDEOS = "Esses vídeos, arranjos e formas são ORIENTATIVOS e não definitivos. Pode haver mudanças de acordo com necessidades identificadas pela regência e harmonia. Portanto, como sempre, OLHO E CONFIA NO MESTRE!";

/* Tela de vídeos: só as músicas que têm vídeo, em cartões grandes para o dedo
   no celular. Existe porque a lista de vídeos é usada em outra hora que não a
   do repertório — a pessoa senta para estudar o arranjo e não quer caçar as
   azuis no meio de quarenta linhas. */
function viewVideos(u) {
  const ed = edicaoCtx();
  const doCarnaval = linhasDoRepertorio(musicasPublicadas()).filter(l => l.video);
  const busca = (session.videosBusca || "").trim().toLowerCase();

  // Carnavais anteriores entram só quando pedido: o catálogo inteiro é leitura
  // grande para abrir uma tela que a maioria usa só com o repertório do ano.
  let deOutrosAnos = [];
  if (session.videosTodos) {
    if (repertorioHistorico === null && !repertorioHistoricoCarregando) {
      repertorioHistoricoCarregando = true;
      carregarRepertorioHistorico().then(renderExterno);
    }
    const noCarnaval = new Set(doCarnaval.map(l => chaveMusica(l.nome)));
    deOutrosAnos = (repertorioHistorico || [])
      .filter(m => (m.video || "").trim() && !noCarnaval.has(chaveMusica(m.nome)))
      .map(m => ({ id: m.id, nome: m.nome || "", video: (m.video || "").trim(), tom: (m.tom || "").trim(), cantor: (m.cantor || "").trim() }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR", { sensitivity: "base" }));
  }

  const filtra = lista => lista.filter(l => !busca || l.nome.toLowerCase().includes(busca));
  const doAno = filtra(doCarnaval);
  const outros = filtra(deOutrosAnos);

  const cartao = (l, etiqueta) => `
    <a class="video-card" href="${esc(l.video)}" target="_blank" rel="noopener noreferrer"
       title="Abrir o vídeo de ${esc(l.nome)} no YouTube">
      <!-- A miniatura entra como fundo, não como <img>: imagem que não carrega
           (vídeo apagado, rede do ensaio ruim) deixaria o ícone de imagem
           quebrada no meio da lista, e a CSP não permite onerror inline para
           escondê-la. Como fundo, o que sobra é o quadro escuro com o play. -->
      <span class="video-thumb"${miniaturaDoVideo(l.video)
        ? ` style="background-image:url('${esc(miniaturaDoVideo(l.video))}')"` : ""}><span class="video-play">&#9654;</span></span>
      <span class="video-texto">
        <b>${esc(l.nome)}</b>
        <span class="muted-sm">${etiqueta}${[l.tom && `Tom ${esc(l.tom)}`, l.cantor && esc(l.cantor)].filter(Boolean).join(" · ")}</span>
      </span>
    </a>`;

  return `
  ${headerBar(u)}
  <div class="wrap">
    <p><button class="link-btn" id="btn-back-videos">← Voltar para a área do batuqueiro</button></p>
    <div class="card">
      <div class="card-head">
        <div>
          <h2>Vídeos dos arranjos</h2>
          <p class="card-sub" style="margin-bottom:0">${doCarnaval.length} música${doCarnaval.length === 1 ? "" : "s"} do ${esc(edicaoLabel(ed))} com vídeo${doCarnaval.length ? ". Toque no cartão para abrir no YouTube." : ""}</p>
        </div>
      </div>

      <div class="aviso-regencia"><b>Atenção:</b> ${esc(AVISO_VIDEOS)}</div>

      ${doCarnaval.length || session.videosTodos ? `
      <div class="filter-row">
        <div style="flex:1; min-width:200px;">
          <label>Buscar música</label>
          <input type="text" id="videos-busca" value="${esc(session.videosBusca || "")}" placeholder="Digite parte do nome">
        </div>
      </div>` : ""}

      ${doAno.length ? `<div class="video-grade">${doAno.map(l => cartao(l, `Set ${l.set} · ${l.pos}ª · `)).join("")}</div>`
        : `<p class="hint">${doCarnaval.length
            ? "Nenhuma música com esse nome."
            : "Nenhuma música do repertório deste carnaval tem vídeo ainda. Quando a organização colar o link de um vídeo, ele aparece aqui."}</p>`}

      <p style="margin-top:16px;">
        <button class="link-btn" id="btn-videos-todos">${session.videosTodos
          ? "Mostrar só as músicas deste carnaval"
          : "Mostrar também as músicas de outros carnavais que têm vídeo"}</button>
      </p>

      ${session.videosTodos ? (repertorioHistorico === null
        ? `<p class="hint">Carregando as músicas dos outros carnavais...</p>`
        : (outros.length
          ? `<h3 style="margin-top:4px;">De outros carnavais</h3>
             <div class="video-grade">${outros.map(l => cartao(l, "")).join("")}</div>`
          : `<p class="hint">Fora deste carnaval, não há outra música com vídeo guardado.</p>`)) : ""}
    </div>
  </div>`;
}

function linhasDoRepertorio(lista) {
  const linhas = [];
  SETS_DO_CARNAVAL.forEach(st => {
    musicasDoSet(lista, st).forEach((m, i) => {
      const datas = ensaiosCache.filter(e => (e.musicaIds || []).includes(m.id));
      linhas.push({
        id: m.id, set: st, pos: i + 1, nome: m.nome || "",
        tom: (m.tom || "").trim(), cantor: (m.cantor || "").trim(),
        ensaios: datas.map(e => e.id), datas: datas.map(ensaioLabel),
        nova: ehMusicaNova(m),
        video: (m.video || "").trim(), videoEm: m.videoEm || null,
      });
    });
  });
  return linhas;
}
const COLUNAS_REPERTORIO = {
  set:     l => l.set * 1000 + l.pos,          // ordenar por set mantém a ordem de tocar dentro dele
  pos:     l => l.pos,
  nova:    l => (l.nova ? 0 : 1),              // as novas primeiro, que é o que se quer ver
  nome:    l => l.nome,
  tom:     l => l.tom,
  cantor:  l => l.cantor,
  ensaios: l => l.datas.length,
};
function ordenarLinhasRepertorio(linhas, col, dir) {
  const campo = COLUNAS_REPERTORIO[col];
  if (!campo) return linhas;                   // sem coluna escolhida: ordem dos sets
  const sinal = dir === "desc" ? -1 : 1;
  return [...linhas].sort((a, b) => {
    const va = campo(a), vb = campo(b);
    // Vazio vai para o fim nos dois sentidos: "—" no meio da lista não ajuda
    // ninguém a achar nada.
    if (typeof va === "string") {
      if (!va && vb) return 1;
      if (va && !vb) return -1;
      const c = va.localeCompare(vb, "pt-BR", { sensitivity: "base" });
      return c !== 0 ? sinal * c : a.set - b.set || a.pos - b.pos;
    }
    return sinal * (va - vb) || a.set - b.set || a.pos - b.pos;
  });
}

/* Faixa no topo avisando quando a edição em contexto não é a que está aberta. */
function bannerEdicao(ed) {
  if (!ed) return "";
  if (ed.status === "aberta") return "";
  const s = statusInfo(ed);
  return `<div class="seed-box" style="text-align:left; margin-bottom:18px;">
    <b>${esc(edicaoLabel(ed))} — ${s.label}.</b> ${s.sub}. Você está vendo dados de um carnaval que não está em andamento.
    ${edicaoAberta() ? `<div style="margin-top:8px;"><button class="btn-secondary btn-sm" id="btn-voltar-edicao-aberta">Voltar para o ${esc(edicaoLabel(edicaoAberta()))}</button></div>` : ""}
  </div>`;
}

/* A chave Pix é a informação mais procurada da tela — é com ela que a pessoa
   paga. Ficava só no trecho de quem JÁ escolheu a forma de pagamento, então
   quem ainda estava escolhendo não via chave nenhuma; e quando a organização
   não tinha cadastrado a chave, a área inteira sumia em silêncio, sem nada
   dizer que faltava cadastrar. Agora aparece em todos os estados de quem paga,
   e a falta é dita em voz alta. */
function blocoPix({ aviso = true } = {}) {
  const chave = chavePixDaEdicao();
  if (!chave) {
    return `<div class="pix-box pix-box-vazio">
      <div>
        <div class="hint">Chave Pix da bateria</div>
        <div class="muted-sm">A organização ainda não cadastrou a chave deste carnaval. Fale com ela para combinar o pagamento.</div>
      </div>
    </div>`;
  }
  return `
    <div class="pix-box">
      <div>
        <div class="hint">Chave Pix da bateria</div>
        <div class="pix-chave">${esc(chave)}</div>
      </div>
      <button class="btn-secondary btn-sm" data-copiar-pix="1">Copiar</button>
    </div>
    ${aviso ? `<p class="hint">Faça o pix por aqui e depois registre o pagamento abaixo — só entra na sua conta o que for registrado.</p>` : ""}`;
}

/* ============================================================
   ENCOMENDA DE PELES E ADESIVOS
   ------------------------------------------------------------
   A bateria compra pele de tamborim, caixa e repique e adesivo de surdo com a
   arte do carnaval. Isso era planilha e mensagem no grupo: quem quer, de que
   tamanho, quantas, quem já pagou e quem já pegou. Aqui vira um pedido por
   pessoa, somado sozinho e com o Pix do bloco do lado.

   O catálogo (instrumento, tamanho e preço) é cadastrado pela organização no
   painel, e não fica escrito no código: os tamanhos e os preços mudam a cada
   ano, e ninguém deveria precisar de um programador para trocar um número.
   ============================================================ */
/* Tipos de item da encomenda. A primeira versão saiu com "Pele", "Adesivo" e
   "Outro" — nomes que a bateria não usa. Os nomes certos são estes, e os
   antigos continuam sendo entendidos: o catálogo já cadastrado não se perde, e
   o botão no painel troca os guardados de uma vez. */
const GRUPOS_LOJA = ["Nylon", "Adesivo para couro", "Plástico para couro"];
const GRUPOS_LOJA_ANTIGOS = {
  "Pele": "Nylon",
  "Adesivo": "Adesivo para couro",
  "Outro": "Plástico para couro",
};
/* O tipo de um item, já com o nome de hoje. Tudo que mostra, agrupa ou exporta
   passa por aqui — assim um item gravado antes da correção aparece com o nome
   certo mesmo antes de alguém clicar no botão de atualizar. */
function grupoDoItem(i) {
  const bruto = String((i && i.grupo) || "").trim();
  if (!bruto) return GRUPOS_LOJA[0];
  return GRUPOS_LOJA_ANTIGOS[bruto] || bruto;
}
const itensComGrupoAntigo = () => lojaCache.filter(i => GRUPOS_LOJA_ANTIGOS[String(i.grupo || "").trim()]);

const lojaItensAtivos = () => lojaCache.filter(i => i.ativo !== false);
const lojaEstaAberta = () => !!(lojaConfigCache && lojaConfigCache.aberta);
const arteDaLoja = () => ((lojaConfigCache && lojaConfigCache.arte) || []).filter(a => a && a.url);
function meuPedido() { return (fbUser && pedidosCache[fbUser.uid]) || null; }
/* Rótulo de um item: "Pele de Tamborim 10" ". Cada pedaço é opcional porque o
   catálogo é digitado à mão pela organização — item sem tamanho não pode virar
   "Pele de Surdo undefined". */
function rotuloDoItemLoja(i) {
  return [grupoDoItem(i), i.instrumento && `de ${i.instrumento}`, i.tamanho].filter(Boolean).join(" ").trim() || "Item";
}
function totalDoPedido(itens) {
  return lojaItensAtivos().reduce((t, i) => t + (Number((itens || {})[i.id]) || 0) * (Number(i.preco) || 0), 0);
}
function unidadesDoPedido(itens) {
  return lojaItensAtivos().reduce((t, i) => t + (Number((itens || {})[i.id]) || 0), 0);
}
/* O rascunho começa do que está gravado. Sem isso, abrir a tela e salvar sem
   mexer em nada apagaria o pedido que a pessoa fez semana passada. */
function pedidoDraft() {
  if (!session.pedidoDraft) {
    const p = meuPedido() || {};
    session.pedidoDraft = {
      quer: p.quer === "sim" || p.quer === "nao" ? p.quer : "",
      itens: { ...(p.itens || {}) },
      pago: !!p.pago,
      recebido: !!p.recebido,
    };
  }
  return session.pedidoDraft;
}

function boxEncomenda(u) {
  const ed = edicaoCtx();
  const gravado = meuPedido();
  // Encomenda fechada e sem pedido nenhum: a caixa não aparece. Caixa vazia
  // dizendo "não há nada" é ruído numa tela que já tem muita coisa.
  if (!lojaEstaAberta() && !gravado) return "";
  const editavel = edicaoEditavel(ed) && lojaEstaAberta();
  const d = pedidoDraft();
  const itens = lojaItensAtivos();
  const grupos = [...new Set(itens.map(grupoDoItem))];
  const total = totalDoPedido(d.itens);
  const unidades = unidadesDoPedido(d.itens);
  const salvando = session.pedidoSalvando;

  // Só os itens que a pessoa escolheu viram linha. A lista inteira na tela
  // obrigava a rolar quarenta tamanhos para pedir uma pele — e, num celular, a
  // maioria desistia antes de chegar no total.
  const escolhidos = itens
    .filter(i => (Number(d.itens[i.id]) || 0) > 0)
    .map(i => ({ item: i, qtd: Number(d.itens[i.id]) || 0 }));
  const disponiveis = itens.filter(i => !(Number(d.itens[i.id]) > 0));
  const escolhaAtual = disponiveis.some(i => i.id === session.pedidoNovoItem)
    ? session.pedidoNovoItem : (disponiveis[0] ? disponiveis[0].id : "");

  const linhaEscolhida = ({ item, qtd }) => `
    <tr>
      <td class="name-cell cell-wrap">${esc(rotuloDoItemLoja(item))}</td>
      <td class="center">${currency(Number(item.preco) || 0)}</td>
      <td class="center">
        <input type="number" class="pedido-qtd" data-item-pedido="${item.id}" min="1" max="20" step="1"
               value="${qtd}" ${editavel ? "" : "disabled"} aria-label="Quantidade de ${esc(rotuloDoItemLoja(item))}">
      </td>
      <td class="center">${currency(qtd * (Number(item.preco) || 0))}</td>
      <td class="row-actions">${editavel ? `<button class="btn-ghost btn-sm" data-remover-item-pedido="${item.id}">Remover</button>` : ""}</td>
    </tr>`;

  return `
    <div class="card">
      <div class="card-head">
        <div>
          <h2>Peles e adesivos</h2>
          <p class="card-sub" style="margin-bottom:0">${lojaEstaAberta()
            ? "Encomenda aberta. Escolha o que você quer, confira o total e faça o Pix."
            : "A encomenda deste carnaval foi encerrada. Abaixo fica o que você pediu."}</p>
        </div>
      </div>

      ${lojaConfigCache && (lojaConfigCache.observacao || "").trim()
        ? `<p class="hint" style="white-space:pre-wrap;">${esc(lojaConfigCache.observacao.trim())}</p>` : ""}

      ${arteDaLoja().length ? `
      <div class="loja-artes">
        ${arteDaLoja().map(a => `
          <button class="loja-arte-botao" data-ampliar-imagem="${esc(a.url)}" title="Clique para ver a arte grande">
            <img src="${esc(a.url)}" alt="${esc(a.legenda || "Arte da encomenda")}" loading="lazy">
          </button>`).join("")}
        <span class="hint loja-arte-dica">Clique na arte para ver grande.</span>
      </div>` : ""}

      ${!editavel ? resumoDoMeuPedido(gravado) : (!itens.length ? `<p class="hint">A organização ainda não cadastrou os tamanhos e preços. Assim que cadastrar, eles aparecem aqui.</p>` : `
      <div class="field">
        <label>Vai querer comprar?</label>
        <div class="radio-row" id="pedido-radio-quer">
          <div class="radio-pill ${d.quer === "sim" ? "active" : ""}" data-val="sim">Sim</div>
          <div class="radio-pill ${d.quer === "nao" ? "active" : ""}" data-val="nao">Não</div>
        </div>
      </div>

      ${d.quer === "sim" ? `
      <div class="filter-row pedido-acrescentar" style="align-items:flex-end;">
        <div style="flex:1; min-width:220px;">
          <label for="pedido-novo-item">Item</label>
          <select id="pedido-novo-item" ${disponiveis.length ? "" : "disabled"}>
            ${disponiveis.length
              ? grupos.filter(g => disponiveis.some(i => grupoDoItem(i) === g)).map(g => `
                  <optgroup label="${esc(g)}">
                    ${disponiveis.filter(i => grupoDoItem(i) === g).map(i => `
                      <option value="${i.id}" ${i.id === escolhaAtual ? "selected" : ""}>${esc(rotuloDoItemLoja(i))} — ${esc(currency(Number(i.preco) || 0))}</option>`).join("")}
                  </optgroup>`).join("")
              : `<option value="">Você já escolheu todos os itens da lista</option>`}
          </select>
        </div>
        <div>
          <label for="pedido-nova-qtd">Quantas</label>
          <input type="number" id="pedido-nova-qtd" class="pedido-qtd" min="1" max="20" step="1" value="${Number(session.pedidoNovaQtd) || 1}" ${disponiveis.length ? "" : "disabled"}>
        </div>
        <button class="btn-primary btn-sm" id="btn-pedido-acrescentar" ${disponiveis.length ? "" : "disabled"}>Acrescentar</button>
      </div>

      ${escolhidos.length ? `
      <div class="table-scroll">
        <table>
          <thead><tr><th>Item</th><th class="center">Preço</th><th class="center">Quantas</th><th class="center">Subtotal</th><th></th></tr></thead>
          <tbody id="pedido-tbody">${escolhidos.map(linhaEscolhida).join("")}</tbody>
          <tfoot>
            <tr>
              <td><b>Total</b></td>
              <td class="center">—</td>
              <td class="center"><b id="pedido-unidades">${unidades}</b></td>
              <td class="center"><b id="pedido-total">${currency(total)}</b></td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>`
      : `<p class="hint">Escolha o item e a quantidade acima e clique em <b>Acrescentar</b>. Dá para acrescentar quantas linhas quiser.</p>`}

      ${blocoPix({ aviso: false })}
      <p class="hint">Mesma chave da anuidade. Faça o Pix do valor acima e marque abaixo que pagou.</p>

      <div class="field" style="margin-top:12px;">
        <label class="check-linha">
          <input type="checkbox" id="pedido-pago" ${d.pago ? "checked" : ""} ${editavel ? "" : "disabled"}>
          Já fiz o pagamento desta encomenda
        </label>
        <div class="field" style="margin:8px 0 0;">
          <label for="pedido-comprovante">Comprovante do Pix (opcional)</label>
          ${gravado && gravado.comprovanteUrl
            ? `<p class="hint" style="margin:0 0 6px;">Você já anexou um comprovante. ${linkComprovante(gravado)} — enviar outro substitui este.</p>` : ""}
          <input type="file" id="pedido-comprovante" accept="image/*,.jpg,.jpeg,.png,.heic,.heif,.webp,application/pdf,.pdf" ${editavel ? "" : "disabled"}>
          <p class="hint" style="margin:4px 0 0;">Print ou PDF, até ${MAX_MB_COMPROVANTE} MB. Ele sobe junto quando você salvar a encomenda.</p>
        </div>
        ${gravado && gravado.pago && gravado.pagoEm ? `<p class="hint" style="margin:4px 0 0;">Marcado em ${esc(dataHoraBRdoCarimbo(gravado.pagoEm))}.</p>` : ""}
        <label class="check-linha">
          <input type="checkbox" id="pedido-recebido" ${d.recebido ? "checked" : ""} ${editavel ? "" : "disabled"}>
          Já recebi o que pedi
        </label>
        ${gravado && gravado.recebido && gravado.recebidoEm ? `<p class="hint" style="margin:4px 0 0;">Entrega marcada em ${esc(dataHoraBRdoCarimbo(gravado.recebidoEm))}${gravado.recebidoPor ? ` por ${esc(nomeDeUid(gravado.recebidoPor))}` : ""}.</p>` : ""}
      </div>
      ` : ""}

      ${editavel ? `<button class="btn-primary" id="btn-salvar-pedido" ${salvando ? "disabled" : ""}>${salvando ? "Salvando..." : "Salvar minha encomenda"}</button>` : ""}
      ${gravado && gravado.atualizadoEm ? `<p class="hint" style="margin-top:10px;">Sua última resposta: ${esc(dataHoraBRdoCarimbo(gravado.atualizadoEm))}${gravado.quer === "nao" ? " — você respondeu que não vai querer." : ""}</p>` : ""}
      <p class="hint">O pagamento e a entrega que você marcar aqui são conferidos pela organização, que também pode marcar pelo painel.</p>
      `)}
    </div>`;
}

/* Encomenda fechada (ou carnaval encerrado): a pessoa não mexe mais, então em
   vez do formulário vai o que ela pediu. Formulário que não grava nada é pior
   que texto: a pessoa mexe, sai da tela e acha que mudou alguma coisa. */
function resumoDoMeuPedido(p) {
  if (!p) return `<p class="hint">Você não respondeu a esta encomenda.</p>`;
  if (p.quer !== "sim") return `<p class="hint">Você respondeu que não vai querer comprar.</p>`;
  const linhas = Object.entries(p.itens || {}).map(([id, qtd]) => {
    const item = lojaCache.find(x => x.id === id);
    return {
      rotulo: item ? rotuloDoItemLoja(item) : "Item removido do catálogo",
      qtd: Number(qtd) || 0,
      valor: (Number(qtd) || 0) * (item ? Number(item.preco) || 0 : 0),
    };
  });
  const total = linhas.reduce((t, l) => t + l.valor, 0);
  return `
    <div class="table-scroll">
      <table>
        <thead><tr><th>Item</th><th class="center">Quantas</th><th class="center">Valor</th></tr></thead>
        <tbody>
          ${linhas.map(l => `<tr><td class="name-cell cell-wrap">${esc(l.rotulo)}</td><td class="center">${l.qtd}</td><td class="center">${currency(l.valor)}</td></tr>`).join("")
            || `<tr><td colspan="3" class="hint">Você não escolheu nenhum item.</td></tr>`}
        </tbody>
        ${linhas.length ? `<tfoot><tr><td><b>Total</b></td><td class="center"></td><td class="center"><b>${currency(total)}</b></td></tr></tfoot>` : ""}
      </table>
    </div>
    <p class="hint">Pagamento: <b>${p.pago ? "marcado como pago" : "ainda não marcado"}</b>${p.comprovanteUrl ? ` (${linkComprovante(p, "ver comprovante")})` : ""} · Entrega: <b>${p.recebido ? "recebida" : "ainda não recebida"}</b>. Se algo aqui estiver errado, fale com a organização.</p>`;
}

function renderPaymentBoxBody(u, editavel = true) {
  if (isIsento(u)) {
    // Se a pessoa já tinha pago algo antes de ficar isenta (por exemplo, pagou e
    // depois avisou que não vai tocar), o valor continua à vista dela — some da
    // cobrança, não do registro.
    const jaPagou = totalPago(u) > 0;
    return `<div class="isenta-box">Anuidade ISENTA<div class="sub">Você está isento(a) — ${esc(isentoMotivo(u))}.</div></div>
    ${jaPagou ? `
    <p class="card-sub" style="margin:14px 0 6px;">Pagamentos que você já tinha registrado</p>
    <div>
      ${myPagamentos.map(p => `
        <div class="pay-row">
          <span>${dateBR(p.data)}</span>
          <span class="muted-sm">Pago por: ${esc(p.pix) || "—"}</span>
          <span class="pv">${currency(p.valor)}</span>
        </div>`).join("")}
      <div class="pay-total"><span>Total registrado</span><span class="amt">${currency(totalPago(u))}</span></div>
    </div>
    <p class="hint">Como você está isento(a), esse valor não é mais cobrado. Fale com a organização para combinar a devolução ou o crédito.</p>` : ""}`;
  }
  if (!precosCache) {
    return `<div class="hint">O organizador ainda não configurou os valores da anuidade. Volte em breve.</div>
    ${blocoPix()}`;
  }
  if (!planoValido(u.formaPagamento)) {
    if (!editavel) return `<div class="hint">Nenhuma forma de pagamento foi escolhida neste carnaval.</div>`;
    return `
      <p class="card-sub" style="margin-bottom:12px">Pagando à vista sai mais barato; parcelar em 2x ou 3x custa um pouco mais. Cada parcela tem uma data-limite.</p>
      <div style="display:flex; gap:10px; flex-wrap:wrap;" id="plan-picker">
        ${Object.keys(PLANOS).map(k => `<div class="plan-pill" data-plano="${k}">
          <div style="font-weight:700;">${PLANOS[k].label}</div>
          <div class="muted-sm">${currency(valorDoPlano(k))}${PLANOS[k].parcelas > 1 ? ` (${PLANOS[k].parcelas}x de ${currency(valorDoPlano(k) / PLANOS[k].parcelas)})` : ""}</div>
          <div class="muted-sm">${prazosDoPlano(k).map((d, i) => `${PLANOS[k].parcelas > 1 ? `${i + 1}ª: ` : ""}até ${dateBR(d)}`).join(" · ")}</div>
        </div>`).join("")}
      </div>
      ${blocoPix()}`;
  }
  const meta = totalDevido(u);
  const pago = totalPago(u);
  const pct = meta > 0 ? Math.min(100, Math.round((pago / meta) * 100)) : 0;
  const parcelas = parcelasInfo(u);
  // Pagou mais do que o plano cobra — acontece quando o plano é trocado depois
  // do pagamento (de 3x R$ 250 para à vista R$ 210, por exemplo). Sem dizer isso
  // aqui, o crédito sumia: a barra travava em 100% e o saldo em R$ 0,00.
  const credito = pago - meta;
  return `
    <div class="progress-bar"><div style="width:${pct}%"></div></div>
    <div class="hint">${currency(pago)} pagos de ${currency(meta)} (${pct}%)</div>
    ${credito > 0.005 ? `<div class="hint"><b>Você pagou ${currency(credito)} a mais do que este plano cobra.</b> Fale com a organização para devolver ou usar como crédito.</div>` : ""}

    <div style="margin-top:14px;">
      ${parcelas.map(pc => `
        <div class="pay-row">
          <span>Parcela ${pc.n}/${parcelas.length}</span>
          <span class="muted-sm">até ${dateBR(pc.prazo)} · ${currency(pc.valor)}</span>
          <span class="badge ${pc.status.cls}" style="margin-left:auto">${pc.status.label}</span>
        </div>`).join("")}
    </div>

    <p class="card-sub" style="margin:14px 0 6px;">Pagamentos registrados</p>
    <div>
      ${myPagamentos.length === 0 ? `<div class="hint">Nenhum pagamento registrado ainda.</div>` : myPagamentos.map(p => `
        <div class="pay-row">
          <span>${dateBR(p.data)}</span>
          <span class="muted-sm">Pago por: ${esc(p.pix) || "—"}</span>
          <span class="pv">${currency(p.valor)}</span>
          ${p.comprovanteUrl
            ? linkComprovante(p)
            : (editavel ? `<button class="btn-ghost btn-sm" data-anexar-pag="${p.id}" ${session.anexandoPara === p.id ? "disabled" : ""}>${session.anexandoPara === p.id ? "Enviando..." : "Anexar comprovante"}</button>` : "")}
          ${editavel ? `<button class="btn-ghost btn-sm" data-remove-pay="${p.id}" title="Remover este lançamento">Remover</button>` : ""}
        </div>`).join("")}
    <input type="file" id="anexo-pagamento" accept="image/*,.jpg,.jpeg,.png,.heic,.heif,.webp,application/pdf,.pdf" style="display:none">
    </div>
    ${myPagamentos.length && editavel ? `<p class="hint">Lançou errado? Remova e registre de novo — o valor sai da sua conta na hora. Um lançamento não pode ser editado: some e entra outro no lugar, para não mudar um registro por baixo.</p>` : ""}

    ${blocoPix()}

    ${editavel ? `
    <div style="display:flex; gap:8px; margin-top:14px; flex-wrap:wrap;">
      <button class="btn-secondary btn-sm" id="btn-toggle-addpay">+ Adicionar pagamento</button>
      ${totalPago(u) > 0 ? "" : `<button class="btn-ghost btn-sm" id="btn-change-plan">Alterar forma de pagamento</button>`}
    </div>
    ${totalPago(u) > 0 ? `<p class="hint">A forma de pagamento não pode mais ser trocada, porque você já registrou um pagamento nela.</p>` : ""}
    <div class="add-pay-form ${session.addPayOpenFor === u.id ? "open" : ""}" id="add-pay-form">
      <div class="grid-3">
        <div class="field"><label>Data em que você pagou</label><input type="date" id="pay-data" value="${hojeISO()}" max="${hojeISO()}"></div>
        <div class="field"><label>Valor (R$)</label><input type="number" id="pay-valor" min="1" step="0.01"></div>
        <div class="field"><label>Nome de quem fez o Pix</label><input type="text" id="pay-pix" placeholder="${esc(fullName(u))}"></div>
      </div>
      <div class="field"><label for="pay-comprovante">Comprovante do Pix (opcional)</label>
        <input type="file" id="pay-comprovante" accept="image/*,.jpg,.jpeg,.png,.heic,.heif,.webp,application/pdf,.pdf">
        <p class="hint" style="margin:4px 0 0;">Print ou PDF, até ${MAX_MB_COMPROVANTE} MB. Anexar ajuda a organização a conferir sem precisar te procurar — e dá para anexar depois, no pagamento já lançado.</p>
      </div>
      <p class="hint" style="margin:-6px 0 10px;">É o nome do titular da conta de onde saiu o Pix, como aparece no extrato. Se você mesmo pagou, é o seu nome. Se quem pagou foi outra pessoa (marido, esposa, pai, mãe, um amigo), escreva o nome dela — é assim que a organização acha o seu pagamento no extrato do bloco. Deixando em branco, entra o seu nome.</p>
      <button class="btn-primary btn-sm" id="btn-save-pay">Salvar pagamento</button>
    </div>` : ""}`;
}

function renderViewMyData(u, ed) {
  return `
    <div class="grid-2">
      <div><div class="hint">Nome completo</div><div>${esc(fullName(u))}</div></div>
      <div><div class="hint">Apelido</div><div>${esc(apelidoDe(u)) || "—"}</div></div>
      <div><div class="hint">E-mail</div><div>${esc(u.email)}</div></div>
      <div><div class="hint">Celular</div><div>${esc(u.celular)}</div></div>
      <div><div class="hint">Data de nascimento</div><div>${dateBR(u.dataNascimento)}${calcIdade(u.dataNascimento) !== null ? ` (${calcIdade(u.dataNascimento)} anos)` : ""}</div></div>
      <div><div class="hint">Vai tocar no ${esc(edicaoLabel(ed))}?</div><div>${esc(u.vaiTocar) || "—"}</div></div>
      <div><div class="hint">Posição / instrumento</div><div>${esc(u.posicao) || "—"}${u.posicao === "Outro" && u.posicaoOutro ? ` (${esc(u.posicaoOutro)})` : ""}</div></div>
      <div><div class="hint">Tamanho da camisa</div><div>${esc(u.camisa) || "—"}</div></div>
    </div>
    <p style="margin-top:14px;"><button class="link-btn" id="btn-goto-historico">Ver meu histórico de carnavais →</button></p>`;
}

function renderEditMyData(u) {
  const ed = edicaoCtx();
  return `
    <form id="form-edit-mydata">
      <div class="grid-2">
        <div class="field"><label>Nome</label><input type="text" id="e-nome" value="${esc(u.nome)}" required></div>
        <div class="field"><label>Sobrenome</label><input type="text" id="e-sobrenome" value="${esc(u.sobrenome)}" required></div>
      </div>
      <div class="field"><label>Apelido / como prefere ser chamado(a)</label><input type="text" id="e-apelido" placeholder="Opcional" value="${esc(apelidoDe(u))}"></div>
      <div class="field"><label>Celular</label><input type="tel" id="e-celular" value="${esc(u.celular)}" required></div>
      <div class="field">
        <label>Data de nascimento</label>
        ${dataNascimentoFieldsHtml("e-datanasc", u.dataNascimento)}
      </div>
      <div class="field">
        <label>Vai tocar no ${esc(edicaoLabel(ed))}?</label>
        <div class="radio-row" id="edit-radio-vaitocar">
          <div class="radio-pill ${respostaVaiTocar(u) === "Sim" ? "active" : ""}" data-val="Sim">Sim</div>
          <div class="radio-pill ${respostaVaiTocar(u) === "Não" ? "active" : ""}" data-val="Não">Não</div>
        </div>
      </div>
      <div class="field">
        <label>Posição / instrumento</label>
        <select id="e-posicao">${posicaoOptionsHtml(u.posicao)}</select>
      </div>
      <div class="field" id="edit-wrap-posicao-outro" style="display:${u.posicao === "Outro" ? "block" : "none"}">
        <label>Qual?</label><input type="text" id="e-posicao-outro" value="${esc(u.posicaoOutro)}">
      </div>
      <div class="field">
        <label>Tamanho da camisa</label>
        <div class="radio-row" id="edit-radio-camisa">${CAMISAS.map(c => `<div class="radio-pill ${u.camisa === c ? "active" : ""}" data-val="${c}">${c}</div>`).join("")}</div>
      </div>
      <p class="hint">Nome, sobrenome, celular e data de nascimento valem para todos os carnavais. Posição, camisa e "vai tocar" são só deste carnaval.</p>
      <div style="display:flex; gap:8px; margin-top:10px;">
        <button class="btn-primary btn-sm" type="submit">Salvar alterações</button>
        <button class="btn-secondary btn-sm" type="button" id="btn-cancel-edit">Cancelar</button>
      </div>
    </form>`;
}

function headerBar(u) {
  const ed = edicaoCtx();
  return `
  <div class="hero" style="padding-bottom:20px;"><div class="hero-inner">
    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
      <div style="display:flex; align-items:center; gap:10px;">
        <img src="logo.png" alt="Logo Carnaval do Fogo e Paixão" class="brand-logo brand-logo-sm">
        <div>
          <h1 style="font-size:22px; margin:0;">Área do Batuqueiro</h1>
          <p style="margin:0;">Bem-vindo(a), ${esc(nomeExibicao(u))}!${ed ? ` · ${esc(edicaoLabel(ed))}` : ""}</p>
        </div>
      </div>
      <div style="display:flex; gap:8px;">
        ${souAdmin() ? `<button class="btn-secondary" id="btn-goto-admin">Painel admin</button>` : ""}
        <button class="btn-secondary" id="btn-logout">Sair</button>
      </div>
    </div>
  </div></div>`;
}

/* ============================================================
   VIEW: MEU HISTÓRICO DE CARNAVAIS
   ============================================================ */
/* ============================================================
   UPLOAD DE FOTO E ÁUDIO (Firebase Storage)
   ------------------------------------------------------------
   Três limites, e cada um existe por um motivo diferente:
   - TIPO: só imagem e áudio. O Storage não executa nada, mas um arquivo
     qualquer num bucket público-por-link é hospedagem de arquivo alheio de
     graça — e a conta é do bloco.
   - TAMANHO: teto antes de enviar, e de novo na regra do Storage. Checar só no
     navegador não protege nada: quem abrir o console sobe o que quiser.
   - DIMENSÃO: a foto é reduzida AQUI, antes de subir. Uma foto de celular de
     hoje tem 4 a 8 MB; a mesma foto com 1600px de lado tem 300 KB e aparece
     igual na tela. Sem isso, 150 pessoas enchem os 5 GB gratuitos em uma
     temporada, e o que era gratuito vira conta no fim do mês.
   ============================================================ */
const MAX_ARQUIVOS_POR_VEZ = 20;
const MAX_MB_IMAGEM = 8;
const MAX_MB_AUDIO = 15;
const LADO_MAX_FOTO = 1600;

/* Reduz a imagem no navegador. Se qualquer passo falhar (formato que o canvas
   não abre, HEIC em navegador antigo), devolve o arquivo original: melhor subir
   grande do que não subir. */
async function reduzirImagem(file) {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const escala = Math.min(1, LADO_MAX_FOTO / Math.max(bitmap.width, bitmap.height));
    if (escala === 1 && file.size <= 1024 * 1024) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * escala);
    canvas.height = Math.round(bitmap.height * escala);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch (err) {
    console.warn("não consegui reduzir a imagem, subindo como está:", err);
    return file;
  }
}

/* ============================================================
   WIKIBREGA — a enciclopédia do bloco
   ------------------------------------------------------------
   Qualquer pessoa com cadastro escreve e corrige qualquer verbete; é wiki, não
   mural de recados. O que torna isso seguro não é travar a edição, é guardar o
   que havia antes: cada gravação arquiva a versão anterior, com autor e hora, e
   a organização restaura com um clique. Em um bloco de 150 pessoas, o risco
   real não é vandalismo — é alguém apagar sem querer a história que outro
   escreveu, e não ter como voltar.

   O texto é guardado e exibido como TEXTO, nunca como HTML: o verbete é escrito
   por qualquer pessoa logada e vai para a tela de todo mundo, então interpretar
   marcação ali seria abrir a porta para um <script> no meio da história do
   bloco. Links viram links na exibição, e só eles.
   ============================================================ */
const WIKI_TITULO_MAX = 120;
const WIKI_TEXTO_MAX = 20000;

function dataHoraBRdoCarimbo(v) {
  const d = dataDoCarimbo(v);
  if (!d) return "";
  const hora = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dataBRdoCarimbo(v)} às ${hora}:${min}`;
}
function nomeDeUid(uid) {
  const p = pessoasCache.find(x => x.id === uid);
  return p ? fullName(p) : "alguém que saiu do bloco";
}
/* Texto do verbete para exibição: escapado primeiro, links depois. A ordem
   importa — transformar em link antes de escapar deixaria o atributo href
   montado a partir de texto não escapado. */
function wikiTextoHtml(texto) {
  const seguro = esc(texto || "");
  const comLinks = seguro.replace(/(https?:\/\/[^\s<]+)/g, url =>
    `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
  return comLinks
    .split(/\n{2,}/)
    .map(par => `<p>${par.replace(/\n/g, "<br>")}</p>`)
    .join("");
}
function resumoDoVerbete(v, limite = 180) {
  const t = (v.texto || "").replace(/\s+/g, " ").trim();
  return t.length > limite ? t.slice(0, limite).trimEnd() + "…" : t;
}

/* Busca as mídias dos verbetes que ainda não têm, para a lista mostrar as
   fotos junto do texto. Uma leitura por verbete novo, e só uma vez. */
async function carregarMidiasDe(ids) {
  // Sai antes de qualquer coisa quando já está tudo em cache: esta função é
  // chamada de dentro do render, e render -> leitura -> render que chama a
  // leitura de novo é laço infinito.
  if (wikiMidiasCarregando) return;
  const faltando = [...new Set(ids)].filter(id => id && !wikiMidiasCache[id]);
  if (!faltando.length) return;
  wikiMidiasCarregando = true;
  try {
    const resultados = await Promise.all(faltando.map(id => getDocs(P.midias(id)).catch(() => null)));
    resultados.forEach((snap, i) => {
      wikiMidiasCache[faltando[i]] = snap
        ? snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => String(a.em || "").localeCompare(String(b.em || "")))
        : [];
    });
  } finally {
    wikiMidiasCarregando = false;
    renderExterno();
  }
}
function carregarMidiasDaLista() {
  if (!wikiCache) return;
  carregarMidiasDe(wikiCache.map(v => v.id));
}

/* Carrega o verbete aberto (mídias e versões) sob demanda. */
async function carregarVerbete(id) {
  if (wikiCarregando) return;
  wikiCarregando = true;
  try {
    const [midSnap, verSnap, comSnap] = await Promise.all([
      getDocs(P.midias(id)), getDocs(P.versoes(id)), getDocs(P.comentarios(id)),
    ]);
    wikiAberto = {
      id,
      midias: midSnap.docs.map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => String(a.em || "").localeCompare(String(b.em || ""))),
      versoes: verSnap.docs.map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => dataDoCarimbo(b.em) - dataDoCarimbo(a.em)),
      // Comentário é conversa: a ordem é a de quem chegou primeiro, como numa
      // roda. Inverter deixaria a resposta antes da pergunta.
      comentarios: comSnap.docs.map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => dataDoCarimbo(a.em) - dataDoCarimbo(b.em)),
    };
    wikiMidiasCache[id] = wikiAberto.midias;
  } catch (err) {
    console.warn("verbete", err);
    wikiAberto = { id, midias: [], versoes: [], comentarios: [], erro: friendlyFirestoreError(err) };
  }
  wikiCarregando = false;
  renderExterno();
}

function viewWiki(u) {
  const lista = wikiCache || [];
  if (lista.length) carregarMidiasDaLista();
  const busca = (session.wikiBusca || "").trim().toLowerCase();
  const filtrados = busca
    ? lista.filter(v => `${v.titulo || ""} ${v.texto || ""}`.toLowerCase().includes(busca))
    : lista;
  const ordenados = [...filtrados].sort((a, b) => dataDoCarimbo(b.atualizadoEm) - dataDoCarimbo(a.atualizadoEm));
  return `
  ${headerBar(u)}
  <div class="wrap">
    <p><button class="link-btn" id="btn-wiki-voltar">← Voltar para a área do batuqueiro</button></p>
    <div class="card">
      <div class="card-head">
        <div>
          <h2>WikiBrega</h2>
          <p class="card-sub" style="margin-bottom:0">A enciclopédia do bloco, escrita por quem fez a história. Qualquer pessoa da bateria pode criar um verbete e corrigir o que já existe — toda alteração fica guardada, com autor e hora, e dá para voltar atrás.</p>
        </div>
        <button class="btn-primary btn-sm" id="btn-wiki-novo">Escrever um verbete</button>
      </div>

      ${wikiCache === null ? `<p class="hint">Carregando os verbetes...</p>` : ""}
      ${wikiCache !== null && lista.length === 0 ? `
        <div class="seed-box" style="text-align:left; border-style:solid;">
          <b>A WikiBrega ainda está em branco.</b>
          <p style="margin:8px 0 0;">Ela serve para o que não cabe em planilha: de onde veio o nome do bloco, a história de cada música do repertório, o ensaio que virou lenda, quem inventou a marcação do tamborim. Comece por uma história que só você sabe contar.</p>
        </div>` : ""}

      ${lista.length ? `
      <div class="filter-row">
        <div style="flex:1; min-width:220px;">
          <label>Buscar no acervo</label>
          <input type="text" id="wiki-busca" value="${esc(session.wikiBusca || "")}" placeholder="Título ou qualquer palavra do texto">
        </div>
      </div>
      ${ordenados.length === 0 ? `<p class="hint">Nenhum verbete com esse termo.</p>` : ""}
      <div class="wiki-lista">
        ${ordenados.map(v => {
          // O verbete sai INTEIRO aqui, texto e fotos. Lista de títulos com
          // resumo cortado é a forma mais segura de ninguém ler: a pessoa entra
          // para ver pagamento, passa os olhos e vai embora. Se a história
          // estiver aberta na frente dela, ela lê sem decidir ler.
          const midias = wikiMidiasCache[v.id] || [];
          return `
          <article class="wiki-verbete-lista">
            <h3>${esc(v.titulo || "(sem título)")}</h3>
            <p class="wiki-item-pe">${v.atualizadoEm ? `atualizado em ${esc(dataHoraBRdoCarimbo(v.atualizadoEm))}` : ""}${v.atualizadoPor ? ` por ${esc(nomeDeUid(v.atualizadoPor))}` : ""}</p>
            <div class="wiki-texto">${v.texto ? wikiTextoHtml(v.texto) : `<p class="hint">Este verbete ainda está vazio. Abra e conte a história.</p>`}</div>
            ${galeriaHtml(midias.filter(m => m.tipo === "imagem"), midias.filter(m => m.tipo === "audio"), false, v.id)}
            <div class="wiki-verbete-pe">
              <button class="btn-secondary btn-sm" data-abrir-verbete="${v.id}">Comentar, editar ou ver o histórico</button>
            </div>
          </article>`;
        }).join("")}
      </div>` : ""}
    </div>
  </div>
  ${visualizadorDeFoto()}`;
}

function viewVerbete(u) {
  const v = (wikiCache || []).find(x => x.id === session.wikiId);
  if (!v) {
    return `
    ${headerBar(u)}
    <div class="wrap">
      <p><button class="link-btn" id="btn-wiki-lista">← Voltar para a WikiBrega</button></p>
      <div class="card"><p class="hint">${wikiCache === null ? "Carregando..." : "Esse verbete não existe mais."}</p></div>
    </div>`;
  }
  if (!wikiAberto || wikiAberto.id !== v.id) carregarVerbete(v.id);
  const aberto = wikiAberto && wikiAberto.id === v.id ? wikiAberto : { midias: [], versoes: [], comentarios: [] };
  const editando = session.wikiEditando;
  const draft = session.wikiDraft || { titulo: v.titulo || "", texto: v.texto || "" };
  const imagens = aberto.midias.filter(m => m.tipo === "imagem");
  const audios = aberto.midias.filter(m => m.tipo === "audio");

  return `
  ${headerBar(u)}
  <div class="wrap">
    <p><button class="link-btn" id="btn-wiki-lista">← Voltar para a WikiBrega</button></p>
    <div class="card">
      <div class="card-head">
        <div style="flex:1; min-width:0;">
          ${editando
            ? `<input type="text" id="wiki-titulo" value="${esc(draft.titulo)}" maxlength="${WIKI_TITULO_MAX}" placeholder="Título do verbete" style="font-size:20px; font-weight:600;">`
            : `<h2 style="margin:0;">${esc(v.titulo || "(sem título)")}</h2>`}
          <p class="card-sub" style="margin:6px 0 0;">
            ${v.criadoPor ? `Começado por ${esc(nomeDeUid(v.criadoPor))}` : ""}${v.criadoEm ? ` em ${esc(dataBRdoCarimbo(v.criadoEm))}` : ""}${v.atualizadoEm ? ` · última alteração ${esc(dataHoraBRdoCarimbo(v.atualizadoEm))}${v.atualizadoPor ? ` por ${esc(nomeDeUid(v.atualizadoPor))}` : ""}` : ""}
          </p>
        </div>
        ${editando ? "" : `<button class="btn-secondary btn-sm" id="btn-wiki-editar">Editar</button>`}
      </div>

      ${editando ? `
        <div class="field" style="margin-top:12px;">
          <label>Texto</label>
          <textarea id="wiki-texto" rows="16" maxlength="${WIKI_TEXTO_MAX}" placeholder="Conte a história. Pode colar link de vídeo ou de foto que esteja em outro lugar — o site transforma em link clicável.">${esc(draft.texto)}</textarea>
          <p class="hint">O texto sai do jeito que você escrever: parágrafos separados por linha em branco. Nada de formatação, de propósito — o que vale aqui é a história.</p>
        </div>
        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          <button class="btn-primary btn-sm" id="btn-wiki-salvar" ${session.wikiSalvando ? "disabled" : ""}>${session.wikiSalvando ? "Salvando..." : "Salvar alterações"}</button>
          <button class="btn-ghost btn-sm" id="btn-wiki-cancelar">Cancelar</button>
          ${souAdmin() ? `<button class="btn-ghost btn-sm" id="btn-wiki-remover" style="margin-left:auto; color:var(--critical);">Remover verbete</button>` : ""}
        </div>` : `
        <div class="wiki-texto">${v.texto ? wikiTextoHtml(v.texto) : `<p class="hint">Este verbete ainda está vazio. Clique em Editar e conte a história.</p>`}</div>`}

      ${aberto.erro ? `<p class="hint" style="margin-top:12px; color:var(--critical);">Não consegui carregar as fotos, a conversa e o histórico deste verbete: ${esc(aberto.erro)}. O texto acima está certo; recarregue a página para tentar de novo.</p>` : ""}

      ${bocaDeMidia(v, imagens, audios)}

      ${blocoDeComentarios(aberto.comentarios || [])}

      <div style="margin-top:18px; border-top:1px solid var(--gridline); padding-top:12px;">
        <button class="link-btn" id="btn-wiki-historico">${session.wikiHistoricoAberto ? "Esconder o histórico de alterações" : `Ver o histórico de alterações${aberto.versoes.length ? ` (${aberto.versoes.length})` : ""}`}</button>
        ${session.wikiHistoricoAberto ? `
          ${aberto.versoes.length === 0 ? `<p class="hint" style="margin-top:8px;">Nenhuma alteração ainda — o verbete está como foi escrito.</p>` : `
          <div class="table-scroll" style="margin-top:10px;">
            <table>
              <thead><tr><th>Quando</th><th>Quem</th><th>Título naquela versão</th><th></th></tr></thead>
              <tbody>
                ${aberto.versoes.map(ver => `
                  <tr>
                    <td class="nowrap">${esc(dataHoraBRdoCarimbo(ver.em))}</td>
                    <td class="name-cell">${esc(nomeDeUid(ver.por))}</td>
                    <td>${esc(ver.titulo || "(sem título)")}</td>
                    <td class="row-actions nowrap">
                      <button class="btn-ghost btn-sm" data-ver-versao="${ver.id}">Ver o texto</button>
                      ${souAdmin() ? `<button class="btn-secondary btn-sm" data-restaurar-versao="${ver.id}">Restaurar</button>` : ""}
                    </td>
                  </tr>
                  ${session.wikiVersaoAberta === ver.id ? `<tr><td colspan="4"><div class="wiki-texto wiki-versao">${wikiTextoHtml(ver.texto)}</div></td></tr>` : ""}`).join("")}
              </tbody>
            </table>
          </div>`}` : ""}
      </div>
    </div>
  </div>
  ${visualizadorDeFoto()}`;
}

/* Galeria do verbete: fotos e áudios. Vídeo entra como link no texto, de
   propósito — hospedar vídeo é o que faz a conta do Storage sair do zero, e o
   YouTube já faz isso de graça e melhor. */
function bocaDeMidia(v, imagens, audios) {
  return `
    <div style="margin-top:18px;">
      <div class="set-head">
        <h3>Fotos e áudios</h3>
        <span class="hint">${imagens.length + audios.length === 0 ? "nenhum ainda" : `${imagens.length} foto${imagens.length === 1 ? "" : "s"} · ${audios.length} áudio${audios.length === 1 ? "" : "s"}`}</span>
      </div>
      ${galeriaHtml(imagens, audios, true, v.id)}
      <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-top:10px;">
        <input type="file" id="wiki-arquivo" accept="image/*,audio/*" multiple ${session.wikiSubindo ? "disabled" : ""}>
        <input type="text" id="wiki-legenda" placeholder="Legenda (opcional, vale para todas)" style="flex:1; min-width:160px;" ${session.wikiSubindo ? "disabled" : ""}>
        <button class="btn-secondary btn-sm" id="btn-wiki-subir" ${session.wikiSubindo ? "disabled" : ""}>${session.wikiSubindo ? `Enviando ${esc(session.wikiProgresso || "")}...` : "Enviar"}</button>
      </div>
      <p class="hint">Dá para escolher <b>várias fotos de uma vez</b> (até ${MAX_ARQUIVOS_POR_VEZ} por envio) — no celular, segure o dedo numa foto e marque as outras. A legenda, se preenchida, vale para todas do envio. Foto até ${MAX_MB_IMAGEM} MB e áudio até ${MAX_MB_AUDIO} MB; as fotos são reduzidas no seu próprio aparelho antes de subir (lado maior de ${LADO_MAX_FOTO} pixels), para não estourar o espaço do bloco nem gastar sua internet. <b>Vídeo não sobe aqui</b>: suba no YouTube ou no Drive e cole o link no texto.</p>
    </div>`;
}
function podeApagarMidia(m) {
  return souAdmin() || (fbUser && m.por === fbUser.uid);
}

/* As fotos e os áudios em si. A mesma peça serve na lista (sem os botões de
   remover, que ali seriam um clique errado esperando acontecer) e no verbete
   aberto. */
/* Nome de arquivo para o download: o do upload, se der para recuperar do
   caminho; senão um nome legível, porque "foto" repetido dez vezes na pasta de
   downloads não ajuda ninguém. */
function nomeDeArquivoDaMidia(m) {
  const doCaminho = String(m.caminho || "").split("/").pop() || "";
  const limpo = doCaminho.replace(/^\d+-\d+-/, "").replace(/^\d+-/, "");
  if (limpo) return limpo;
  const base = (m.legenda || (m.tipo === "audio" ? "audio" : "foto")).replace(/[^a-zA-Z0-9.\-_ ]/g, "").trim() || "arquivo";
  return `${base}.${m.tipo === "audio" ? "mp3" : "jpg"}`;
}

/* Foto em tela cheia. Fica fora das telas (é desenhada no fim de qualquer uma
   que tenha galeria) porque a mesma foto pode ser aberta tanto da lista quanto
   do verbete, e duplicar o visualizador criaria dois estados para a mesma
   coisa. Fecha no X, no clique fora e no Esc; as setas andam pelas fotos
   daquele verbete, que é o que se espera de uma galeria. */
/* Imagem em tela cheia para a arte da encomenda. É irmão do visualizador da
   WikiBrega, mas separado de propósito: aquele navega entre as fotos de um
   verbete e depende do cache de mídias; aqui é uma imagem só, vinda da
   configuração da edição. Os dois usam o mesmo CSS. */
function visualizadorDeImagem() {
  const url = session.imagemAberta;
  if (!url) return "";
  return `
    <div class="lightbox" data-fundo-imagem="1">
      <div class="lightbox-caixa">
        <img src="${esc(url)}" alt="Arte da encomenda">
      </div>
      <button class="lightbox-fechar" data-fechar-imagem="1" title="Fechar (Esc)" aria-label="Fechar">&times;</button>
    </div>`;
}

function visualizadorDeFoto() {
  const alvo = session.wikiFotoAberta;
  if (!alvo) return "";
  const midias = wikiMidiasCache[alvo.verbeteId] || [];
  const fotos = midias.filter(m => m.tipo === "imagem");
  const i = fotos.findIndex(m => m.id === alvo.midiaId);
  if (i < 0) return "";
  const m = fotos[i];
  return `
    <div class="lightbox" data-fundo-foto="1">
      <div class="lightbox-caixa">
        <img src="${esc(m.url)}" alt="${esc(m.legenda || "Foto do verbete")}">
        <div class="lightbox-pe">
          <span>${esc(m.legenda || "")}${m.legenda ? " · " : ""}<span class="muted-sm">${esc(nomeDeUid(m.por))}${fotos.length > 1 ? ` · foto ${i + 1} de ${fotos.length}` : ""}</span></span>
          <button class="btn-secondary btn-sm" data-baixar-midia="${esc(m.url)}" data-nome-arquivo="${esc(nomeDeArquivoDaMidia(m))}">Baixar</button>
        </div>
      </div>
      ${fotos.length > 1 ? `
        <button class="lightbox-nav lightbox-ant" data-foto-vizinha="-1" title="Foto anterior" aria-label="Foto anterior">&#8249;</button>
        <button class="lightbox-nav lightbox-prox" data-foto-vizinha="1" title="Próxima foto" aria-label="Próxima foto">&#8250;</button>` : ""}
      <button class="lightbox-fechar" data-fechar-foto="1" title="Fechar (Esc)" aria-label="Fechar">&times;</button>
    </div>`;
}

function galeriaHtml(imagens, audios, comRemover, verbeteId) {
  const remover = m => (comRemover && podeApagarMidia(m)
    ? `<button class="btn-ghost btn-sm" data-remover-midia="${m.id}">Remover</button>` : "");
  const baixar = m => `<button class="btn-ghost btn-sm" data-baixar-midia="${esc(m.url)}" data-nome-arquivo="${esc(nomeDeArquivoDaMidia(m))}">Baixar</button>`;
  return `
      ${imagens.length ? `
      <div class="wiki-galeria">
        ${imagens.map(m => `
          <figure class="wiki-foto">
            <button class="wiki-foto-abrir" data-ampliar-foto="${m.id}" data-verbete-foto="${esc(verbeteId || "")}" title="Clique para ver a foto grande">
              <img src="${esc(m.url)}" alt="${esc(m.legenda || "Foto do verbete")}" loading="lazy">
            </button>
            <figcaption>
              ${esc(m.legenda || "")}
              <span class="muted-sm">${m.legenda ? "· " : ""}${esc(nomeDeUid(m.por))}</span>
              ${baixar(m)}
              ${remover(m)}
            </figcaption>
          </figure>`).join("")}
      </div>` : ""}
      ${audios.length ? `
      <div class="wiki-audios">
        ${audios.map(m => `
          <div class="wiki-audio">
            <div class="wiki-audio-cab"><b>${esc(m.legenda || "Áudio")}</b><span class="muted-sm">${esc(nomeDeUid(m.por))}</span>
              ${baixar(m)}${remover(m)}</div>
            <audio controls preload="none" src="${esc(m.url)}"></audio>
          </div>`).join("")}
      </div>` : ""}`;
}

/* Comentários do verbete.

   Existem porque quase ninguém edita o texto de outra pessoa — parece
   atrevimento, e a maioria não se sente à vontade. Comentar, todo mundo
   comenta. É a mesma divisão que a Wikipédia usa há vinte anos: o verbete é a
   versão consolidada, a conversa fica embaixo. Sem o verbete, a história se
   espalha por quarenta comentários e ninguém sabe o que é consenso; sem a
   conversa, a página nasce morta.

   Comentário não é editável, só apagável: é fala de uma pessoa, com nome em
   cima. Corrigir a fala de alguém por baixo, sem ninguém ver, é pior do que
   apagar — e o texto do verbete está logo acima para quem quiser consolidar. */
const WIKI_COMENTARIO_MAX = 2000;

function blocoDeComentarios(comentarios) {
  const podeApagar = c => souAdmin() || (fbUser && c.por === fbUser.uid);
  return `
    <div style="margin-top:20px; border-top:1px solid var(--gridline); padding-top:14px;">
      <div class="set-head">
        <h3>Conversa</h3>
        <span class="hint">${comentarios.length === 0 ? "ninguém comentou ainda" : `${comentarios.length} comentário${comentarios.length === 1 ? "" : "s"}`}</span>
      </div>
      ${comentarios.length === 0 ? `<p class="hint">Lembra de alguma coisa que falta aqui? Escreva embaixo. O que virar consenso alguém incorpora ao texto do verbete depois.</p>` : `
      <div class="wiki-comentarios">
        ${comentarios.map(c => `
          <div class="wiki-comentario">
            <div class="wiki-comentario-cab">
              <b>${esc(nomeDeUid(c.por))}</b>
              <span class="muted-sm">${esc(dataHoraBRdoCarimbo(c.em))}</span>
              ${podeApagar(c) ? `<button class="btn-ghost btn-sm" data-remover-comentario="${c.id}">Apagar</button>` : ""}
            </div>
            <div class="wiki-comentario-texto">${wikiTextoHtml(c.texto)}</div>
          </div>`).join("")}
      </div>`}
      <div class="field" style="margin-top:12px;">
        <textarea id="wiki-comentario" rows="3" maxlength="${WIKI_COMENTARIO_MAX}" placeholder="Acrescente o que você lembra, corrija uma data, conte a sua versão..." ${session.wikiComentando ? "disabled" : ""}>${esc(session.wikiComentarioDraft || "")}</textarea>
      </div>
      <button class="btn-secondary btn-sm" id="btn-wiki-comentar" ${session.wikiComentando ? "disabled" : ""}>${session.wikiComentando ? "Enviando..." : "Comentar"}</button>
      <span class="hint" style="margin-left:10px;">Fica com o seu nome, visível para a bateria inteira.</span>
    </div>`;
}

function viewHistorico(u) {
  const linhas = session.historico;
  return `
  ${headerBar(u)}
  <div class="wrap">
    <p><button class="link-btn" id="btn-back-from-historico">← Voltar</button></p>
    <div class="card">
      <h2>Meu histórico de carnavais</h2>
      <p class="card-sub">Todos os carnavais em que você participou, com a sua posição, a situação da anuidade e a sua presença nos ensaios de cada ano.</p>
      ${session.historicoBusy ? `<div class="loading-screen"><div class="spinner"></div>Carregando seu histórico...</div>` :
        !linhas ? `<div class="hint">Carregando...</div>` :
        linhas.length === 0 ? `<div class="hint">Você ainda não participou de nenhum carnaval registrado aqui.</div>` : `
      <div class="table-scroll">
        <table>
          <thead><tr><th>Carnaval</th><th>Desfile</th><th>Posição</th><th>Vai tocar</th><th>Camisa</th><th>Anuidade</th><th>Presença nos ensaios</th></tr></thead>
          <tbody>
            ${linhas.map(l => `
              <tr>
                <td class="name-cell">${esc(edicaoLabel(l.edicao))}</td>
                <td>${dateBR(l.edicao.dataDoCarnaval)}</td>
                <td>${esc(l.inscricao.posicao) || "—"}</td>
                <td>${esc(l.inscricao.vaiTocar) || "—"}</td>
                <td>${esc(l.inscricao.camisa) || "—"}</td>
                <td><span class="badge ${statusBadgeCls(l.statusPagamento)}">${l.statusPagamento}</span></td>
                <td>${l.totalEnsaios === 0 ? "—" : `${l.presencas} de ${l.totalEnsaios} ensaio${l.totalEnsaios === 1 ? "" : "s"}`}</td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>`}
    </div>
  </div>`;
}

/* Rascunhos dos formulários de cadastro e inscrição, criados na hora se ainda
   não existirem. Guardar o que já foi preenchido fora do DOM é o que permite
   redesenhar a tela (por causa de dados chegando em tempo real) sem apagar o
   que a pessoa está digitando. */
function draftInscricao() {
  if (!session.draftInscricao) session.draftInscricao = {};
  return session.draftInscricao;
}
function draftUser() {
  if (!session.draftUser) session.draftUser = { email: fbUser ? fbUser.email : "" };
  return session.draftUser;
}

/* Busca a inscrição mais recente da pessoa em edições anteriores, para
   pré-preencher a tela de confirmação da edição nova — assim quem já participou
   só revisa o que mudou em vez de digitar tudo de novo. Roda uma única vez por
   edição (o render() é chamado muitas vezes; o guard evita repetir a consulta). */
async function prepararDraftInscricao() {
  const ed = edicaoCtx();
  if (!ed || !fbUser) return;
  if (session.draftInscricaoCarregadaPara === ed.id) return;
  session.draftInscricaoCarregadaPara = ed.id;
  try {
    for (const anterior of edicoesOrdenadas()) {
      if (anterior.id === ed.id) continue;
      const snap = await getDoc(P.inscricao(anterior.id, fbUser.uid));
      if (!snap.exists()) continue;
      const v = snap.data();
      // Só preenche o que a pessoa ainda não escolheu — se ela já começou a
      // mexer no formulário enquanto essa consulta corria, o que ela fez vence.
      const d = draftInscricao();
      ["vaiTocar", "posicao", "posicaoOutro", "camisa"].forEach(k => { if (d[k] === undefined) d[k] = v[k]; });
      session.draftInscricaoDeEdicao = anterior;
      render();
      return;
    }
  } catch (err) {
    console.warn("não foi possível pré-preencher a inscrição:", err);
  }
}

/* Carrega, sob demanda, os dados de todas as edições em que a pessoa participou.
   Não usa listeners em tempo real de propósito: é uma tela de consulta, e manter
   listeners abertos em todas as edições passadas custaria leituras à toa. */
async function carregarHistorico() {
  if (!fbUser || session.historicoBusy) return;
  const uid = fbUser.uid;            // fixado antes dos awaits: pode sair no meio
  session.historicoBusy = true;
  render();
  const out = [];
  try {
    for (const ed of edicoesOrdenadas()) {
      const inscSnap = await getDoc(P.inscricao(ed.id, uid));
      if (!inscSnap.exists()) continue;
      // O dinheiro daquele ano vive fora da inscrição (área restrita). Cada
      // pessoa lê o próprio, em qualquer carnaval; se o documento não existir,
      // valem os campos antigos que ainda estejam na inscrição.
      const finSnap = await getDoc(P.financeiro(ed.id, uid)).catch(() => null);
      const fin = finSnap && finSnap.exists() ? finSnap.data() : null;
      const inscricao = { id: uid, ...inscSnap.data(), ...(fin ? {
        formaPagamento: fin.formaPagamento || null,
        totalPago: numero(fin.totalPago),
        isencaoManual: fin.isencaoManual || (fin.isentoManual ? "isento" : null),
      } : {}) };

      const [posSnap, precoSnap, ensaiosSnap, presSnap] = await Promise.all([
        getDocs(P.posicoes(ed.id)),
        getDoc(P.precos(ed.id)),
        getDocs(P.ensaios(ed.id)),
        getDocs(query(P.presencas(ed.id), where("uid", "==", uid))),
      ]);
      const posicoes = posSnap.docs.map(d => ({ id: d.id, ...d.data() }));
      const precos = precoSnap.exists() ? precoSnap.data() : null;
      const totalEnsaios = ensaiosSnap.docs.length;
      // Cruza com os ensaios que ainda existem: apagar um ensaio não apaga os
      // registros de presença dele, e sem o cruzamento o histórico chegava a
      // dizer "5 de 4 ensaios" — três telas com três números para o mesmo fato.
      const idsDeEnsaio = ensaiosSnap.docs.map(d => d.id);
      const presencas = presSnap.docs.filter(d => d.data().presente && idsDeEnsaio.includes(d.data().ensaioId)).length;

      out.push({
        edicao: ed,
        inscricao,
        totalEnsaios,
        presencas,
        statusPagamento: statusPagamentoHistorico(inscricao, posicoes, precos),
      });
    }
    if (fbUser && fbUser.uid === uid) session.historico = out;
  } catch (err) {
    console.error("histórico", err);
    // Se a pessoa saiu no meio do carregamento, o erro é dela e não interessa a
    // quem estiver na tela agora — some sem avisar ninguém.
    if (fbUser && fbUser.uid === uid) {
      session.historico = [];
      showToast("Não foi possível carregar o histórico: " + friendlyFirestoreError(err));
    }
  }
  if (fbUser && fbUser.uid === uid) { session.historicoBusy = false; render(); }
}

/* Mesma regra de paymentStatus(), mas calculada com as posições/preços de uma
   edição específica (que não é necessariamente a que está carregada em memória). */
function statusPagamentoHistorico(insc, posicoes, precos) {
  const info = posicoes.find(p => p.nome === insc.posicao);
  // A decisão da organização vem primeiro, nos dois sentidos, e só depois as
  // duas isenções automáticas: não vai tocar e função isenta. Sem a segunda, o
  // histórico cobrava anuidade de quem tinha avisado que não ia desfilar.
  const manual = isencaoManualDe(insc);
  if (manual === "isento") return "Isenta";
  if (manual !== "naoIsento" && (respostaVaiTocar(insc) === "Não" || (info && info.isenta))) return "Isenta";
  if (!planoValido(insc.formaPagamento) || !precos) return "Sem plano";
  const cfg = precos[insc.formaPagamento];
  // valor 0 não é "quitado": é anuidade que ninguém configurou ainda.
  if (!cfg || !(cfg.valor > 0)) return "Sem plano";
  const pago = numero(insc.totalPago);
  const parcelas = PLANOS[insc.formaPagamento].parcelas;
  // Mesma folga de centavo do resto do site: sem ela, 3x de R$ 83,33 somava
  // R$ 249,99 e a pessoa aparecia "Atrasado" no histórico por um centavo.
  if (pago >= cfg.valor - folgaDeCentavos(parcelas)) return "Quitado";
  const hoje = hojeISO();
  for (let i = 0; i < parcelas; i++) {
    const alvo = i === parcelas - 1 ? cfg.valor - folgaDeCentavos(parcelas) : (cfg.valor / parcelas) * (i + 1);
    const prazo = (cfg.prazos || [])[i];
    if (pago < alvo - 0.005 && prazo && prazo <= hoje) return "Atrasado";
  }
  return "No prazo";
}

/* ============================================================
   EXPORTAÇÃO DA LISTA DE CADASTROS (Excel / CSV)
   ------------------------------------------------------------
   Uma linha por pessoa INSCRITA no carnaval selecionado, juntando o que é
   permanente (nome, contato) com o que é daquele ano (posição, camisa, dinheiro,
   presença). Sai do painel de Cadastros, então só o admin gera — e é ele quem
   tem permissão de ler o contato de todo mundo.

   Repare que a planilha leva dados pessoais para fora do controle de acesso do
   site: quem receber o arquivo passa a ter o telefone e o nascimento da bateria
   inteira, sem nenhuma das restrições montadas aqui. Por isso a primeira linha
   do arquivo é um aviso — não impede nada tecnicamente, mas fica registrado
   para quem abrir.
   ============================================================ */
const AVISO_EXPORTACAO = "ATENÇÃO: esta planilha contém dados pessoais da bateria (telefone e data de nascimento). Use só para a organização do carnaval e não repasse para fora.";

/* Linhas da planilha, já como texto pronto para exibição. A primeira é o
   cabeçalho. Devolve também um nome de arquivo com o carnaval e a data. */
function dadosDaExportacao() {
  const ed = edicaoCtx();
  const pessoas = batuqueirosDaEdicao();
  const ensaios = ensaiosCache;
  const totalEnsaios = ensaios.length;

  const cabecalho = [
    "Nome", "Sobrenome", "Apelido", "E-mail", "Celular", "Data de nascimento", "Idade",
    "Data da inscrição",
    "Vai tocar", "Posição", "Camisa",
    "Isento", "Motivo da isenção",
    "Forma de pagamento", "Valor devido", "Valor pago", "Saldo", "Pago a mais", "Situação",
    "Presenças", "Total de ensaios", "% presença",
    "Acesso admin", "Marca presença",
  ];

  const linhas = pessoas.map(p => {
    const presencas = ensaios.filter(e => presencasCache[p.id] && presencasCache[p.id][e.id]).length;
    const isento = isIsento(p);
    // Quem é isento não deve nada, mesmo tendo plano escolhido antes da isenção.
    const semPlano = !isento && !planoComValor(p);
    const devido = isento ? 0 : (planoComValor(p) ? valorDoPlano(p.formaPagamento) : 0);
    const pago = totalPago(p);
    // Quem ainda não escolheu o plano não deve zero — não se sabe quanto deve.
    // Sair como 0 fazia a soma da coluna "Saldo" no Excel dizer que não falta
    // entrar nada, com a bateria inteira sem plano escolhido.
    const saldo = semPlano ? "" : Math.max(0, devido - pago);
    // Pagou mais do que o plano cobra (normalmente porque o plano foi trocado
    // depois do pagamento). O crédito ficava escondido pelo Math.max.
    const credito = !semPlano && pago > devido ? pago - devido : "";
    return [
      p.nome || "", p.sobrenome || "", apelidoDe(p), p.email || "",
      p.celular || "", p.dataNascimento ? dateBR(p.dataNascimento) : "",
      calcIdade(p.dataNascimento) === null ? "" : String(calcIdade(p.dataNascimento)),
      // Date de verdade, não texto: assim o Excel ordena e filtra por data em vez
      // de ordenar "01/12" antes de "02/01" como se fosse palavra. O CSV e a
      // largura das colunas sabem converter para dd/mm/aaaa na hora de escrever.
      dataDoCarimbo(p.inscritoEm) || "",
      p.vaiTocar || "", p.posicao === "Outro" && p.posicaoOutro ? `Outro (${p.posicaoOutro})` : (p.posicao || ""),
      p.camisa || "",
      isento ? "Sim" : "Não", isento ? isentoMotivo(p) : "",
      planoValido(p.formaPagamento) ? PLANOS[p.formaPagamento].label : "",
      semPlano ? "" : devido, pago, saldo, credito,
      paymentStatus(p).label,
      presencas, totalEnsaios,
      totalEnsaios ? Math.round((presencas / totalEnsaios) * 100) + "%" : "",
      p.adminAccess ? "Sim" : "Não", p.presencaAccess ? "Sim" : "Não",
    ];
  });

  const nomeBase = `batuqueiros-${(ed && ed.id) || "carnaval"}-${hojeISO()}`;
  return { cabecalho, linhas, nomeBase, ed, quantas: linhas.length };
}

/* ============================================================
   BACKUP DO BANCO (feito pelo navegador, pelo admin)
   ------------------------------------------------------------
   Baixa em um único JSON tudo que a organização consegue ler: os cadastros, os
   contatos e todas as edições com suas subcoleções. Serve para o dia a dia —
   antes de mexer em algo grande, antes de encerrar um carnaval, de vez em
   quando por garantia.

   O QUE ESTE BACKUP NÃO LEVA, e por quê: os comprovantes individuais de
   pagamento (/edicoes/{id}/pagamentos). As regras de segurança só deixam cada
   pessoa ler os próprios — nem o admin lê os dos outros, e isso é de propósito,
   para preservar os dados de pagamento de cada um. O total pago de cada pessoa
   vai junto (está na inscrição), então o financeiro consolidado está coberto;
   o que falta é o detalhe de cada lançamento. Para um backup realmente
   completo, use o script backup/backup.mjs, que roda com credencial de
   servidor e enxerga tudo. O SETUP explica.
   ============================================================ */
async function baixarBackup() {
  if (!souAdmin()) return;
  const botao = $("#btn-backup");
  if (botao) { botao.disabled = true; botao.textContent = "Montando backup..."; }
  try {
    const lerColecao = async (ref) => {
      const snap = await getDocs(ref);
      const out = {};
      snap.docs.forEach(d => { out[d.id] = d.data(); });
      return out;
    };

    const backup = {
      geradoEm: new Date().toISOString(),
      geradoPor: (meuCadastro() && meuCadastro().email) || "",
      formato: 1,
      aviso: "Contém dados pessoais da bateria (telefone, data de nascimento e os comprovantes de pagamento) — guarde em local privado.",
      pessoas: await lerColecao(P.pessoas()),
      contatos: await lerColecao(P.contatos()),
      edicoes: {},
    };

    const naoLidos = [];
    const edicoes = await getDocs(P.edicoes());
    for (const ed of edicoes.docs) {
      const eid = ed.id;
      backup.edicoes[eid] = {
        dados: ed.data(),
        inscricoes: await lerColecao(P.inscricoes(eid)),
        financeiro: await lerColecao(P.financeiros(eid)),
        posicoes: await lerColecao(P.posicoes(eid)),
        ensaios: await lerColecao(P.ensaios(eid)),
        musicas: await lerColecao(P.musicas(eid)),
        presencas: await lerColecao(P.presencas(eid)),
        // Os comprovantes entram desde que as regras passaram a deixar o admin
        // lê-los. Antes ficavam de fora por falta de permissão, e o backup saía
        // sem o detalhe de cada lançamento — justamente o que não dá para
        // reconstruir depois. Se a leitura falhar (regra antiga ainda publicada),
        // o backup continua, marcando o que faltou em vez de morrer na metade.
        pagamentos: await lerColecao(P.pagamentos(eid)).catch(err => {
          console.warn("backup: pagamentos de " + eid, err);
          naoLidos.push(eid);
          return null;
        }),
        config: {},
      };
      const precos = await getDoc(P.precos(eid));
      if (precos.exists()) backup.edicoes[eid].config.precos = precos.data();
    }

    const quantas = Object.keys(backup.pessoas).length;
    const quantasEd = Object.keys(backup.edicoes).length;
    baixarArquivo(
      `backup-carnaval-FP-${hojeISO()}.json`,
      new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" })
    );
    if (naoLidos.length) backup.aviso += " ATENÇÃO: não foi possível ler os comprovantes de pagamento de " + naoLidos.join(", ") + " — publique as regras de segurança atualizadas e gere o backup de novo.";
    showToast(`Backup baixado: ${quantas} cadastros e ${quantasEd} carnaval${quantasEd === 1 ? "" : "s"}.${naoLidos.length ? " Sem os comprovantes — veja o aviso no arquivo." : ""}`);
  } catch (err) {
    alert("Não foi possível montar o backup: " + friendlyFirestoreError(err));
  }
  render();
}

/* Entrega um arquivo ao navegador. Um <a download> criado na hora é o caminho
   que funciona em todos os navegadores usados pela bateria, inclusive celular. */
function baixarArquivo(nomeArquivo, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = nomeArquivo;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Revogar na hora cortaria o download em alguns navegadores.
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* CSV no dialeto que o Excel em português entende sem perguntar nada:
   separador ponto-e-vírgula (vírgula é separador decimal aqui) e BOM UTF-8 no
   começo, sem o qual o Excel abre "Jos<C3><A9>" em vez de "José". */
function exportarCSV() {
  const { cabecalho, linhas, nomeBase, quantas } = dadosDaExportacao();
  if (quantas === 0) { alert("Não há ninguém inscrito neste carnaval para exportar."); return; }
  const campo = v => {
    if (typeof v === "number") return String(v).replace(".", ",");
    if (v instanceof Date) return dataBRdoCarimbo(v);
    let texto = String(v == null ? "" : v);
    // Excel, LibreOffice e Google Sheets tratam uma célula que começa com
    // = + - @ (ou tabulação) como FÓRMULA, e aspas não impedem isso. Como nome e
    // apelido são digitados pelos próprios batuqueiros, alguém poderia cadastrar
    // =HYPERLINK(...) e a fórmula rodaria na máquina de quem abrisse a planilha —
    // que é justamente a planilha com o telefone de todo mundo. O apóstrofo à
    // frente obriga a célula a ser tratada como texto.
    if (/^[=+\-@\t\r]/.test(texto)) texto = "'" + texto;
    // Aspas duplas dentro do campo viram duas aspas; qualquer campo com
    // separador, aspas ou quebra de linha precisa ir entre aspas.
    return /[";\n\r]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
  };
  const corpo = [[AVISO_EXPORTACAO], cabecalho, ...linhas]
    .map(linha => linha.map(campo).join(";")).join("\r\n");
  baixarArquivo(`${nomeBase}.csv`, new Blob(["\uFEFF" + corpo], { type: "text/csv;charset=utf-8;" }));
}

/* Carrega o SheetJS sob demanda — só quando alguém clica em "Excel (.xlsx)".
   Não faz parte do site: se o CDN estiver fora do ar ou bloqueado, a promessa
   falha e quem chamou cai para o CSV. */
let promessaSheetJS = null;
function carregarSheetJS() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (promessaSheetJS) return promessaSheetJS;
  // Tenta primeiro uma cópia hospedada junto com o site (vendor/xlsx.full.min.js)
  // e só depois o CDN. Um script de terceiro roda com todos os privilégios da
  // página — e esta função só é chamada na tela do admin, com o login dele
  // ativo; se o CDN for comprometido ou interceptado na rede, o estrago é a
  // conta de organizador e, por ela, o banco inteiro. Hospedar o arquivo junto
  // remove esse terceiro do caminho. O SETUP explica como (é baixar um arquivo
  // e subir na pasta vendor/); enquanto isso não for feito, o CDN continua
  // valendo, e se nenhum dos dois carregar o site cai para o CSV.
  const tentar = (src) => new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.crossOrigin = "anonymous";
    script.onload = () => (window.XLSX ? resolve(window.XLSX) : reject(new Error("biblioteca carregou sem se registrar")));
    script.onerror = () => reject(new Error("falhou: " + src));
    document.head.appendChild(script);
  });
  promessaSheetJS = tentar("vendor/xlsx.full.min.js")
    .catch(() => tentar("https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.20.3/xlsx.full.min.js"))
    .catch(err => { promessaSheetJS = null; throw err; });
  return promessaSheetJS;
}

async function exportarXLSX() {
  const { cabecalho, linhas, nomeBase, quantas } = dadosDaExportacao();
  if (quantas === 0) { alert("Não há ninguém inscrito neste carnaval para exportar."); return; }
  let XLSX;
  try {
    XLSX = await carregarSheetJS();
  } catch (err) {
    // Não deixa o admin na mão: entrega o mesmo conteúdo no formato que não
    // depende de nada e explica o que aconteceu.
    alert("Não consegui carregar a biblioteca que gera o arquivo .xlsx (pode ser a internet ou um bloqueio de rede).\n\nVou baixar a mesma planilha em CSV, que o Excel abre normalmente.");
    exportarCSV();
    return;
  }
  const matriz = [[AVISO_EXPORTACAO], cabecalho, ...linhas];
  // cellDates faz o SheetJS gravar os Date como célula de data do Excel, com
  // formato brasileiro — sem isso ele gravaria o texto longo do objeto Date.
  const aba = XLSX.utils.aoa_to_sheet(matriz, { cellDates: true, dateNF: "dd/mm/yyyy" });
  // Largura das colunas pelo maior conteúdo, com teto para o aviso não esticar
  // a primeira coluna até o infinito.
  aba["!cols"] = cabecalho.map((titulo, i) => ({
    wch: Math.min(38, Math.max(titulo.length + 2, ...linhas.map(l => (l[i] instanceof Date ? 12 : String(l[i] == null ? "" : l[i]).length + 2)))),
  }));
  aba["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: cabecalho.length - 1 } }];
  const livro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(livro, aba, "Batuqueiros");
  const bytes = XLSX.write(livro, { bookType: "xlsx", type: "array" });
  baixarArquivo(`${nomeBase}.xlsx`, new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
}

/* ============================================================
   GERADOR DE PLANILHA .XLSX COM FORMATAÇÃO (sem biblioteca)
   ------------------------------------------------------------
   O .xlsx é um ZIP com arquivos XML dentro (formato OOXML, ECMA-376). Este
   trecho escreve esse ZIP à mão, por um motivo concreto: a versão aberta do
   SheetJS — usada na exportação de cadastros, acima — IGNORA estilo de célula
   ao gravar (cor, negrito, borda são da versão paga). Para uma planilha que
   precisa sair formatada e com fórmulas, ou se paga uma licença, ou se escreve
   o arquivo. São ~200 linhas e nenhuma dependência nova no site.

   Duas escolhas que valem registro:
   - O ZIP sai SEM compressão (método "stored"). Comprimir exigiria um deflate
     em JavaScript, e o arquivo aqui tem dezenas de KB — não compensa.
   - As fórmulas vão sem valor calculado. O Excel, o LibreOffice e o Google
     Sheets calculam na abertura porque o arquivo pede isso (fullCalcOnLoad).
     Nome de função e separador de argumentos são SEMPRE em inglês e vírgula no
     arquivo; quem abre no Excel em português vê "CONT.SE" e ponto-e-vírgula,
     porque a tradução é da interface, não do formato.
   ============================================================ */
let crcTabela = null;
function crc32(bytes) {
  if (!crcTabela) {
    crcTabela = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      crcTabela[n] = c >>> 0;
    }
  }
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = (crcTabela[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8)) >>> 0;
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/* ZIP no formato mínimo que o Excel aceita: cabeçalho local + dado por arquivo,
   diretório central no fim. */
function zipSemCompressao(arquivos) {
  const enc = new TextEncoder();
  const u16 = n => [n & 0xFF, (n >>> 8) & 0xFF];
  const u32 = n => [n & 0xFF, (n >>> 8) & 0xFF, (n >>> 16) & 0xFF, (n >>> 24) & 0xFF];
  const agora = new Date();
  const hora = (agora.getHours() << 11) | (agora.getMinutes() << 5) | Math.floor(agora.getSeconds() / 2);
  const data = ((agora.getFullYear() - 1980) << 9) | ((agora.getMonth() + 1) << 5) | agora.getDate();

  const blocos = [];
  const entradas = [];
  let deslocamento = 0;
  arquivos.forEach(({ nome, conteudo }) => {
    const dados = enc.encode(conteudo);
    const nomeBytes = enc.encode(nome);
    const crc = crc32(dados);
    const local = new Uint8Array([
      ...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(hora), ...u16(data),
      ...u32(crc), ...u32(dados.length), ...u32(dados.length), ...u16(nomeBytes.length), ...u16(0),
    ]);
    blocos.push(local, nomeBytes, dados);
    entradas.push({ crc, tam: dados.length, nomeBytes, deslocamento });
    deslocamento += local.length + nomeBytes.length + dados.length;
  });

  const inicioCentral = deslocamento;
  let tamanhoCentral = 0;
  entradas.forEach(e => {
    const central = new Uint8Array([
      ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(hora), ...u16(data),
      ...u32(e.crc), ...u32(e.tam), ...u32(e.tam), ...u16(e.nomeBytes.length),
      ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(e.deslocamento),
    ]);
    blocos.push(central, e.nomeBytes);
    tamanhoCentral += central.length + e.nomeBytes.length;
  });
  blocos.push(new Uint8Array([
    ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entradas.length), ...u16(entradas.length),
    ...u32(tamanhoCentral), ...u32(inicioCentral), ...u16(0),
  ]));
  return new Blob(blocos, { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

function xmlEsc(v) {
  return String(v == null ? "" : v)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Caractere de controle quebra o XML e o Excel se recusa a abrir o arquivo
    // inteiro por causa de um byte perdido num nome de música.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}
function colunaLetra(n) {
  let s = "";
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
/* Uma célula: { t: texto } ou { n: número } ou { f: fórmula }, com s = estilo. */
function xlsxCelula(ref, c) {
  if (!c) return "";
  const s = c.s ? ` s="${c.s}"` : "";
  if (c.f) return `<c r="${ref}"${s}><f>${xmlEsc(c.f)}</f></c>`;
  if (typeof c.n === "number" && isFinite(c.n)) return `<c r="${ref}"${s}><v>${c.n}</v></c>`;
  const texto = c.t == null ? "" : String(c.t);
  if (!texto) return `<c r="${ref}"${s}/>`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(texto)}</t></is></c>`;
}
function xlsxLinhas(linhas) {
  return linhas.map((celulas, i) => {
    const numero = i + 1;
    const corpo = celulas.map((c, j) => xlsxCelula(colunaLetra(j + 1) + numero, c)).join("");
    if (!corpo) return "";
    const altura = celulas.altura ? ` ht="${celulas.altura}" customHeight="1"` : "";
    return `<row r="${numero}"${altura}>${corpo}</row>`;
  }).join("");
}
/* A ordem dos elementos dentro de <worksheet> é fixa no esquema do OOXML:
   cols, sheetData, autoFilter, mergeCells. Trocar a ordem faz o Excel recusar
   o arquivo como corrompido. */
function xlsxFolha({ larguras = [], congelarEm = 0, autofiltro = "", merges = [], linhas = [] }) {
  const cols = larguras.length
    ? `<cols>${larguras.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`
    : "";
  const painel = congelarEm
    ? `<sheetView showGridLines="0" workbookViewId="0"><pane ySplit="${congelarEm}" topLeftCell="A${congelarEm + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${congelarEm + 1}" sqref="A${congelarEm + 1}"/></sheetView>`
    : `<sheetView showGridLines="0" workbookViewId="0"/>`;
  // Impressão em paisagem e tudo na largura de uma folha: a tabela tem dez
  // colunas e, no padrão retrato, o Excel quebra as últimas para outra página.
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews>${painel}</sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${xlsxLinhas(linhas)}</sheetData>${autofiltro ? `<autoFilter ref="${autofiltro}"/>` : ""}${merges.length ? `<mergeCells count="${merges.length}">${merges.map(r => `<mergeCell ref="${r}"/>`).join("")}</mergeCells>` : ""}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0" paperSize="9"/></worksheet>`;
}

/* Paleta igual à do site, para a planilha parecer parte do mesmo material. */
const XLSX_ESTILOS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;R$&quot;\ #,##0.00"/></numFmts>
<fonts count="9">
<font><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="16"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><i/><sz val="10"/><color rgb="FF898781"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FF4A3AA7"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FF0A7A0A"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FF8A5A00"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FF0B0B0B"/><name val="Calibri"/></font>
<font><sz val="11"/><color rgb="FF52514E"/><name val="Calibri"/></font>
</fonts>
<fills count="9">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE34948"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF514F49"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF5F4F0"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFECE9FB"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE5F6E1"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFF4DC"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF0EEE7"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="3">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FFE1E0D9"/></left><right style="thin"><color rgb="FFE1E0D9"/></right><top style="thin"><color rgb="FFE1E0D9"/></top><bottom style="thin"><color rgb="FFE1E0D9"/></bottom><diagonal/></border>
<border><left style="thin"><color rgb="FFE1E0D9"/></left><right style="thin"><color rgb="FFE1E0D9"/></right><top style="medium"><color rgb="FF514F49"/></top><bottom style="thin"><color rgb="FFE1E0D9"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="21">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" indent="1"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center" indent="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="5" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="6" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="8" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="7" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="7" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="9" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="7" fillId="8" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="7" fillId="8" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="9" fontId="7" fillId="8" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf numFmtId="164" fontId="7" fillId="8" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/* Nomes dos estilos, para o código abaixo não virar uma lista de números. */
const E = {
  titulo: 1, subtitulo: 2, cabecalho: 3, texto: 4, textoZebra: 5, centro: 6, centroZebra: 7,
  nova: 8, jaTocou: 9, rascunho: 10, publicada: 11, secao: 12, textoQuebra: 13,
  numero: 14, percentual: 15, totalRotulo: 16, totalNumero: 17, totalPercentual: 18,
  // Dinheiro com "R$" e duas casas: no relatório de pagamentos, número cru
  // obriga quem abre a planilha a adivinhar se 166.66 é real ou centavo.
  dinheiro: 19, dinheiroTotal: 20,
};

/* Monta o .xlsx a partir de uma lista de abas já descritas. */
function montarXLSX(abas) {
  const arquivos = [
    { nome: "[Content_Types].xml", conteudo: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${abas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
    { nome: "_rels/.rels", conteudo: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { nome: "xl/workbook.xml", conteudo: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${abas.map((a, i) => `<sheet name="${xmlEsc(a.nome)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr calcId="0" fullCalcOnLoad="1"/></workbook>` },
    { nome: "xl/_rels/workbook.xml.rels", conteudo: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${abas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${abas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { nome: "xl/styles.xml", conteudo: XLSX_ESTILOS },
  ];
  abas.forEach((a, i) => arquivos.push({ nome: `xl/worksheets/sheet${i + 1}.xml`, conteudo: xlsxFolha(a) }));
  return zipSemCompressao(arquivos);
}

/* ============================================================
   EXPORTAÇÃO DO REPERTÓRIO DO CARNAVAL
   ------------------------------------------------------------
   Duas abas: o repertório linha a linha e um resumo que NÃO é texto fixo — são
   fórmulas apontando para a primeira aba. Quem receber a planilha pode corrigir
   um cantor ou apagar uma música e os totais acompanham, em vez de ficarem
   mentindo a partir do dia em que o arquivo foi gerado.
   ============================================================ */
function dadosDoRepertorio({ somentePublicadas = false } = {}) {
  const ed = edicaoCtx();
  const eid = edicaoCtxId();
  // Sai o repertório INTEIRO, mesmo com filtro ou ordenação ligados na tela:
  // planilha com parte das músicas e sem dizer isso é o tipo de arquivo que
  // circula no WhatsApp e vira a versão oficial errada.
  //
  // No painel admin sai o que está na TELA (o rascunho local), porque é o que o
  // admin acabou de digitar — uma planilha que discorda da tela que a gerou não
  // teria explicação possível. Na área do batuqueiro não existe rascunho local:
  // sai o que está publicado, que é exatamente o que ele enxerga.
  const doBanco = m => ({
    id: m.id, nome: m.nome, tom: m.tom || "", cantor: m.cantor || "", video: (m.video || "").trim(),
    rascunho: ehRascunho(m), set: setDaMusica(m), ordem: m.ordem,
    novaManual: m.novaManual === true || m.novaManual === false ? m.novaManual : null,
  });
  const lista = ordenarRepertorio(somentePublicadas
    ? musicasPublicadas().map(doBanco)
    : (session.musicasDraft && session.musicasDraft.length
      ? session.musicasDraft
      : musicasCache.map(doBanco)));
  const linhas = [];
  SETS_DO_CARNAVAL.forEach(set => {
    musicasDoSet(lista, set).forEach((m, i) => {
      const ensaios = ensaiosCache.filter(e => (e.musicaIds || []).includes(m.id));
      const sit = situacaoDeNovidade(m, eid);
      linhas.push({
        set, posicao: i + 1,
        nome: (m.nome || "").trim(),
        nova: sit.nova ? "Nova" : "Já tocou",
        decididoPeloAdmin: sit.decididoPeloAdmin,
        tom: (m.tom || "").trim() || "Sem tom definido",
        cantor: (m.cantor || "").trim() || "Sem cantor(a) definido",
        ensaios: ensaios.length,
        video: (m.video || "").trim(),
        datas: ensaios.map(e => ensaioLabel(e)).join(", "),
        situacao: m.rascunho ? "Rascunho" : "Publicada",
        anos: sit.anos.join(", "),
      });
    });
  });
  const nomeBase = `repertorio-${(edicaoLabel(ed) || "carnaval").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${hojeISO()}`;
  return { linhas, ed, nomeBase };
}

/* A aba do repertório, igual nas duas telas. A coluna "Situação" (publicada ou
   rascunho) só existe na versão do admin: rascunho é assunto da organização, e
   na área do batuqueiro todas as músicas da planilha já estão publicadas. */
function abaDoRepertorio(linhas, ed, { comSituacao }) {
  const COLS = ["Set", "#", "Música", "Nova no bloco?", "Tom", "Cantor(a)", "Vídeo", "Ensaios", "Ensaiada em"]
    .concat(comSituacao ? ["Situação"] : [])
    .concat(["Carnavais anteriores"]);
  const PRIMEIRA = 5;                      // linha 1 título, 2 subtítulo, 3 vazia, 4 cabeçalho
  const ULTIMA = PRIMEIRA + linhas.length - 1;
  const novas = linhas.filter(l => l.nova === "Nova").length;
  const dados = [
    Object.assign([{ t: `Repertório — ${edicaoLabel(ed)}`, s: E.titulo }], { altura: 34 }),
    Object.assign([{ t: `${linhas.length} música${linhas.length === 1 ? "" : "s"} · ${novas} nova${novas === 1 ? "" : "s"} no bloco · na ordem dos sets · gerado em ${dateBR(hojeISO())}${comSituacao ? " · a aba Resumo calcula sozinha a partir desta" : ""}`, s: E.subtitulo }], { altura: 20 }),
    [],
    Object.assign(COLS.map(c => ({ t: c, s: E.cabecalho })), { altura: 26 }),
  ];
  linhas.forEach((l, i) => {
    const zebra = i % 2 === 1;
    const texto = zebra ? E.textoZebra : E.texto;
    const centro = zebra ? E.centroZebra : E.centro;
    dados.push([
      { n: l.set, s: centro },
      { n: l.posicao, s: centro },
      { t: l.nome, s: texto },
      { t: l.nova, s: l.nova === "Nova" ? E.nova : E.jaTocou },
      { t: l.tom, s: texto },
      { t: l.cantor, s: texto },
      { t: l.video, s: texto },
      { n: l.ensaios, s: centro },
      { t: l.datas, s: E.textoQuebra },
      ...(comSituacao ? [{ t: l.situacao, s: l.situacao === "Rascunho" ? E.rascunho : E.publicada }] : []),
      { t: l.anos, s: texto },
    ]);
  });
  const larguras = [6, 5, 38, 16, 18, 22, 34, 10, 34].concat(comSituacao ? [14] : []).concat([22]);
  return {
    aba: {
      nome: "Repertório",
      larguras,
      congelarEm: 4,
      autofiltro: `A4:${colunaLetra(COLS.length)}${ULTIMA}`,
      merges: [`A1:${colunaLetra(COLS.length)}1`, `A2:${colunaLetra(COLS.length)}2`],
      linhas: dados,
    },
    PRIMEIRA, ULTIMA, COLS,
  };
}

/* Planilha da encomenda: uma aba com o que pedir ao fornecedor e outra com o
   pedido de cada pessoa, que é o que a organização leva para a entrega. */
function exportarEncomendaXLSX() {
  const ed = edicaoCtx();
  const r = resumoDaEncomenda();
  const pedidos = Object.entries(pedidosCache)
    .filter(([, p]) => p && p.quer === "sim" && Object.keys(p.itens || {}).length)
    .map(([uid, p]) => ({
      nome: nomeDeUid(uid),
      itens: Object.entries(p.itens || {}).map(([id, qtd]) => {
        const item = lojaCache.find(x => x.id === id);
        return item ? `${qtd}× ${rotuloDoItemLoja(item)}` : `${qtd}× (item removido)`;
      }).join(" · "),
      total: Object.entries(p.itens || {}).reduce((t, [id, qtd]) => {
        const item = lojaCache.find(x => x.id === id);
        return t + (Number(qtd) || 0) * (item ? Number(item.preco) || 0 : 0);
      }, 0),
      pago: p.pago ? "Sim" : "Não",
      recebido: p.recebido ? "Sim" : "Não",
    }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR", { sensitivity: "base" }));
  if (!pedidos.length) { alert("Ninguém pediu nada ainda — não há o que exportar."); return; }

  const COLS1 = ["Item", "Unidades", "Valor (R$)"];
  const linhas1 = [
    Object.assign([{ t: `Peles e adesivos — ${edicaoLabel(ed)}`, s: E.titulo }], { altura: 34 }),
    Object.assign([{ t: `O que encomendar · ${pedidos.length} ${pedidos.length === 1 ? "pessoa" : "pessoas"} · gerado em ${dateBR(hojeISO())}`, s: E.subtitulo }], { altura: 20 }),
    [],
    Object.assign(COLS1.map(c => ({ t: c, s: E.cabecalho })), { altura: 26 }),
  ];
  r.porItem.forEach((l, i) => {
    const zebra = i % 2 === 1;
    linhas1.push([
      { t: rotuloDoItemLoja(l.item), s: zebra ? E.textoZebra : E.texto },
      { n: l.unidades, s: zebra ? E.centroZebra : E.centro },
      { n: l.valor, s: E.numero },
    ]);
  });
  linhas1.push([
    { t: "Total", s: E.totalRotulo },
    { n: r.porItem.reduce((t, l) => t + l.unidades, 0), s: E.totalNumero },
    { n: r.totalGeral, s: E.totalNumero },
  ]);

  const COLS2 = ["Pessoa", "Pediu", "Total (R$)", "Pago", "Entregue"];
  const linhas2 = [
    Object.assign([{ t: `Pedido de cada um — ${edicaoLabel(ed)}`, s: E.titulo }], { altura: 34 }),
    Object.assign([{ t: `${r.pagaram} já pagaram · ${r.receberam} já receberam · gerado em ${dateBR(hojeISO())}`, s: E.subtitulo }], { altura: 20 }),
    [],
    Object.assign(COLS2.map(c => ({ t: c, s: E.cabecalho })), { altura: 26 }),
  ];
  pedidos.forEach((p, i) => {
    const zebra = i % 2 === 1;
    linhas2.push([
      { t: p.nome, s: zebra ? E.textoZebra : E.texto },
      { t: p.itens, s: zebra ? E.textoZebra : E.texto },
      { n: p.total, s: E.numero },
      { t: p.pago, s: zebra ? E.centroZebra : E.centro },
      { t: p.recebido, s: zebra ? E.centroZebra : E.centro },
    ]);
  });

  baixarArquivo(`peles-e-adesivos-${(ed && ed.id) || "carnaval"}.xlsx`, montarXLSX([
    { nome: "Encomendar", larguras: [40, 12, 14], congelarEm: 4, merges: ["A1:C1", "A2:C2"], linhas: linhas1 },
    { nome: "Por pessoa", larguras: [28, 48, 14, 10, 12], congelarEm: 4,
      autofiltro: `A4:E${4 + pedidos.length}`, merges: ["A1:E1", "A2:E2"], linhas: linhas2 },
  ]));
  showToast(`Planilha da encomenda baixada (${pedidos.length} ${pedidos.length === 1 ? "pessoa" : "pessoas"}).`);
}

/* Versão da área do batuqueiro: só a lista, sem resumo e sem rascunho. */
function exportarRepertorioBatuqueiroXLSX() {
  const { linhas, ed, nomeBase } = dadosDoRepertorio({ somentePublicadas: true });
  if (!linhas.length) { alert("Este carnaval ainda não tem repertório publicado para exportar."); return; }
  const { aba } = abaDoRepertorio(linhas, ed, { comSituacao: false });
  baixarArquivo(`${nomeBase}.xlsx`, montarXLSX([aba]));
  showToast(`Planilha do repertório baixada (${linhas.length} músicas).`);
}

function exportarRepertorioXLSX() {
  const { linhas, ed, nomeBase } = dadosDoRepertorio();
  if (!linhas.length) { alert("Este carnaval ainda não tem nenhuma música no repertório para exportar."); return; }
  const { aba, PRIMEIRA, ULTIMA } = abaDoRepertorio(linhas, ed, { comSituacao: true });

  // ---- aba 2: só fórmulas, nenhum número digitado ----
  const col = { set: "A", nova: "D", tom: "E", cantor: "F", ensaios: "G", situacao: "I" };
  const faixa = letra => `'Repertório'!$${letra}$${PRIMEIRA}:$${letra}$${ULTIMA}`;
  const resumo = [
    Object.assign([{ t: `Resumo do repertório — ${edicaoLabel(ed)}`, s: E.titulo }], { altura: 34 }),
    Object.assign([{ t: "Todos os números desta aba são fórmulas sobre a aba Repertório: corrigir uma música lá atualiza tudo aqui.", s: E.subtitulo }], { altura: 20 }),
    [],
    [{ t: "Visão geral", s: E.secao }, { t: "", s: E.secao }],
    [{ t: "Total de músicas", s: E.texto }, { f: `COUNTA(${faixa("C")})`, s: E.numero }],
    [{ t: "Novas no bloco", s: E.texto }, { f: `COUNTIF(${faixa(col.nova)},"Nova")`, s: E.numero }],
    [{ t: "Já tocadas em outros carnavais", s: E.texto }, { f: `COUNTIF(${faixa(col.nova)},"Já tocou")`, s: E.numero }],
    [{ t: "% de novidade no repertório", s: E.texto }, { f: `IF(B5=0,0,B6/B5)`, s: E.percentual }],
    [{ t: "Músicas no Set 1", s: E.texto }, { f: `COUNTIF(${faixa(col.set)},1)`, s: E.numero }],
    [{ t: "Músicas no Set 2", s: E.texto }, { f: `COUNTIF(${faixa(col.set)},2)`, s: E.numero }],
    [{ t: "Publicadas", s: E.texto }, { f: `COUNTIF(${faixa(col.situacao)},"Publicada")`, s: E.numero }],
    [{ t: "Em rascunho (só a organização vê)", s: E.texto }, { f: `COUNTIF(${faixa(col.situacao)},"Rascunho")`, s: E.numero }],
    [{ t: "Ainda sem nenhum ensaio", s: E.texto }, { f: `COUNTIF(${faixa(col.ensaios)},0)`, s: E.numero }],
    [],
  ];
  const cabecalhoCantor = resumo.length + 1;
  resumo.push([
    { t: "Cantor(a)", s: E.cabecalho }, { t: "Músicas", s: E.cabecalho }, { t: "Novas", s: E.cabecalho },
    { t: "Já tocadas", s: E.cabecalho }, { t: "% do repertório", s: E.cabecalho },
  ]);
  const cantores = [...new Set(linhas.map(l => l.cantor))]
    .sort((a, b) => linhas.filter(l => l.cantor === b).length - linhas.filter(l => l.cantor === a).length
      || a.localeCompare(b, "pt-BR", { sensitivity: "base" }));
  cantores.forEach(nome => {
    const r = resumo.length + 1;
    resumo.push([
      { t: nome, s: E.texto },
      { f: `COUNTIF(${faixa(col.cantor)},$A${r})`, s: E.numero },
      { f: `COUNTIFS(${faixa(col.cantor)},$A${r},${faixa(col.nova)},"Nova")`, s: E.numero },
      { f: `COUNTIFS(${faixa(col.cantor)},$A${r},${faixa(col.nova)},"Já tocou")`, s: E.numero },
      { f: `IF($B$5=0,0,B${r}/$B$5)`, s: E.percentual },
    ]);
  });
  const primeiroCantor = cabecalhoCantor + 1;
  const ultimoCantor = resumo.length;
  resumo.push([
    { t: "Total", s: E.totalRotulo },
    { f: `SUM(B${primeiroCantor}:B${ultimoCantor})`, s: E.totalNumero },
    { f: `SUM(C${primeiroCantor}:C${ultimoCantor})`, s: E.totalNumero },
    { f: `SUM(D${primeiroCantor}:D${ultimoCantor})`, s: E.totalNumero },
    { f: `SUM(E${primeiroCantor}:E${ultimoCantor})`, s: E.totalPercentual },
  ]);
  resumo.push([]);
  resumo.push([{ t: "Tom", s: E.cabecalho }, { t: "Músicas", s: E.cabecalho }, { t: "Novas", s: E.cabecalho }]);
  [...new Set(linhas.map(l => l.tom))]
    .sort((a, b) => a.localeCompare(b, "pt-BR", { sensitivity: "base" }))
    .forEach(tom => {
      const r = resumo.length + 1;
      resumo.push([
        { t: tom, s: E.texto },
        { f: `COUNTIF(${faixa(col.tom)},$A${r})`, s: E.numero },
        { f: `COUNTIFS(${faixa(col.tom)},$A${r},${faixa(col.nova)},"Nova")`, s: E.numero },
      ]);
    });

  const arquivo = montarXLSX([
    aba,
    {
      nome: "Resumo",
      larguras: [34, 12, 12, 14, 16],
      merges: ["A1:E1", "A2:E2"],
      linhas: resumo,
    },
  ]);
  baixarArquivo(`${nomeBase}.xlsx`, arquivo);
  showToast(`Planilha do repertório baixada (${linhas.length} músicas).`);
}

/* ============================================================
   EXPORTAÇÃO DA PRESENÇA (matriz + percentual por naipe)
   ------------------------------------------------------------
   Reproduz, com os dados do site, a planilha que a organização já usava: uma
   aba com a matriz de presença pessoa × ensaio e outra com o percentual por
   naipe. Como no resumo do repertório, a segunda aba é SÓ fórmula.

   Um detalhe de desenho, e é o que a planilha original tinha de mais cuidadoso:
   a aba da matriz leva TODOS os inscritos, com a coluna "Vai tocar", e cada
   fórmula filtra por ela. O universo fica à vista e auditável dentro do
   arquivo, em vez de ser uma decisão escondida na exportação — quem abrir
   consegue conferir, e mudar de ideia sobre quem conta é mexer na fórmula, não
   pedir outro arquivo.
   ============================================================ */
/* Planilha do relatório de pagamentos: três abas que respondem três perguntas
   diferentes — "quem pagou o quê" (lançamento a lançamento, para bater com o
   extrato do banco), "como está cada pessoa" e "como está o carnaval". O resumo
   é só fórmula sobre as outras duas: número digitado numa aba de resumo não
   acompanha a correção feita na aba de dados, e a planilha passa a mentir
   silenciosamente depois da primeira edição. */
async function exportarRelatorioXLSX() {
  const ed = edicaoCtx();
  const eid = edicaoCtxId();
  if (!eid) return;
  const inscritos = batuqueirosDaEdicao();
  if (!inscritos.length) { alert("Este carnaval ainda não tem ninguém inscrito."); return; }

  // Os lançamentos não ficam em memória (são de todo mundo, e a tela só carrega
  // os de uma pessoa quando o admin pede). Uma leitura só, aqui.
  let lancamentos = [];
  try {
    const snap = await getDocs(P.pagamentos(eid));
    lancamentos = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(a.data || "").localeCompare(String(b.data || "")));
  } catch (err) {
    alert("Não foi possível ler os pagamentos: " + friendlyFirestoreError(err));
    return;
  }

  // ---- aba 1: lançamento a lançamento ----
  const COLS_L = ["Data", "Pessoa", "Quem fez o Pix", "Valor (R$)", "Comprovante"];
  const PRIM_L = 5;
  const ULT_L = PRIM_L + Math.max(lancamentos.length, 1) - 1;
  const abaLancamentos = [
    Object.assign([{ t: `Pagamentos lançados — ${edicaoLabel(ed)}`, s: E.titulo }], { altura: 34 }),
    Object.assign([{ t: `${lancamentos.length} lançamento${lancamentos.length === 1 ? "" : "s"} · em ordem de data · gerado em ${dateBR(hojeISO())} · "Quem fez o Pix" é o nome a procurar no extrato do bloco`, s: E.subtitulo }], { altura: 20 }),
    [],
    Object.assign(COLS_L.map(c => ({ t: c, s: E.cabecalho })), { altura: 26 }),
  ];
  lancamentos.forEach((l, i) => {
    const zebra = i % 2 === 1;
    abaLancamentos.push([
      { t: dateBR(l.data), s: zebra ? E.centroZebra : E.centro },
      { t: nomeDeUid(l.uid), s: zebra ? E.textoZebra : E.texto },
      { t: l.pix || "", s: zebra ? E.textoZebra : E.texto },
      { n: numero(l.valor), s: E.dinheiro },
      { t: l.comprovanteUrl ? (l.comprovanteTipo === "pdf" ? "PDF" : "Imagem") : "—", s: zebra ? E.centroZebra : E.centro },
    ]);
  });
  if (!lancamentos.length) {
    abaLancamentos.push([{ t: "Nenhum pagamento lançado neste carnaval.", s: E.texto }]);
  } else {
    abaLancamentos.push([
      { t: "Total", s: E.totalRotulo }, { t: "", s: E.totalRotulo }, { t: "", s: E.totalRotulo },
      { f: `SUM(D${PRIM_L}:D${ULT_L})`, s: E.dinheiroTotal },
      { t: "", s: E.totalRotulo },
    ]);
  }

  // ---- aba 2: a situação de cada pessoa ----
  const COLS_P = ["Nome", "Apelido", "Posição", "Vai tocar", "Isenta", "Forma de pagamento", "Devido (R$)", "Pago (R$)", "Saldo (R$)", "Status"];
  const PRIM_P = 5;
  const ULT_P = PRIM_P + inscritos.length - 1;
  const ordenados = [...inscritos].sort((a, b) => fullName(a).localeCompare(fullName(b), "pt-BR", { sensitivity: "base" }));
  const abaPessoas = [
    Object.assign([{ t: `Situação de cada batuqueiro — ${edicaoLabel(ed)}`, s: E.titulo }], { altura: 34 }),
    Object.assign([{ t: `${inscritos.length} inscrito${inscritos.length === 1 ? "" : "s"} · quem não vai tocar entra isento e sem cobrança · "Saldo" em branco é de quem ainda não escolheu a forma de pagamento · gerado em ${dateBR(hojeISO())}`, s: E.subtitulo }], { altura: 20 }),
    [],
    Object.assign(COLS_P.map(c => ({ t: c, s: E.cabecalho })), { altura: 26 }),
  ];
  ordenados.forEach((p, i) => {
    const zebra = i % 2 === 1;
    const texto = zebra ? E.textoZebra : E.texto;
    const centro = zebra ? E.centroZebra : E.centro;
    const isenta = isIsento(p);
    const comPlano = planoValido(p.formaPagamento);
    const saldo = saldoEmAberto(p);
    abaPessoas.push([
      { t: fullName(p), s: texto },
      { t: apelidoDe(p) || "", s: texto },
      { t: rotuloDaPosicao((p.posicao || "").trim() || SEM_POSICAO), s: texto },
      { t: naoVaiTocar(p) ? "Não" : "Sim", s: centro },
      { t: isenta ? "Sim" : "Não", s: centro },
      { t: isenta ? (isentoMotivo(p) || "isenta") : (comPlano ? PLANOS[p.formaPagamento].label : "Ainda não escolheu"), s: texto },
      // Isento não tem valor devido, e zero aqui seria lido como "já quitou".
      isenta ? { t: "—", s: centro } : (comPlano ? { n: numero(totalDevido(p)), s: E.dinheiro } : { t: "—", s: centro }),
      { n: numero(totalPago(p)), s: E.dinheiro },
      saldo === null ? { t: "", s: centro } : { n: numero(saldo), s: E.dinheiro },
      { t: paymentStatus(p).label, s: centro },
    ]);
  });
  abaPessoas.push([
    { t: "Total", s: E.totalRotulo }, { t: "", s: E.totalRotulo }, { t: "", s: E.totalRotulo },
    { t: "", s: E.totalRotulo }, { t: "", s: E.totalRotulo }, { t: "", s: E.totalRotulo },
    { f: `SUM(G${PRIM_P}:G${ULT_P})`, s: E.dinheiroTotal },
    { f: `SUM(H${PRIM_P}:H${ULT_P})`, s: E.dinheiroTotal },
    { f: `SUM(I${PRIM_P}:I${ULT_P})`, s: E.dinheiroTotal },
    { t: "", s: E.totalRotulo },
  ]);

  // ---- aba 3: o carnaval inteiro, só em fórmulas ----
  const faixaP = letra => `'Por pessoa'!$${letra}$${PRIM_P}:$${letra}$${ULT_P}`;
  const resumo = [
    Object.assign([{ t: `Resumo — ${edicaoLabel(ed)}`, s: E.titulo }], { altura: 34 }),
    Object.assign([{ t: 'Tudo aqui é fórmula sobre as outras duas abas. Corrigiu um valor lá, este resumo acompanha.', s: E.subtitulo }], { altura: 20 }),
    [],
    Object.assign([{ t: "Pessoas", s: E.cabecalho }, { t: "Quantas", s: E.cabecalho }, { t: "Valor (R$)", s: E.cabecalho }], { altura: 26 }),
    [{ t: "Inscritos no carnaval", s: E.texto }, { f: `COUNTA(${faixaP("A")})`, s: E.numero }, { t: "", s: E.texto }],
    [{ t: "Vão desfilar", s: E.texto }, { f: `COUNTIF(${faixaP("D")},"Sim")`, s: E.numero }, { t: "", s: E.texto }],
    [{ t: "Isentos de anuidade", s: E.texto }, { f: `COUNTIF(${faixaP("E")},"Sim")`, s: E.numero }, { t: "", s: E.texto }],
    [],
    Object.assign([{ t: "Dinheiro", s: E.cabecalho }, { t: "Quantas", s: E.cabecalho }, { t: "Valor (R$)", s: E.cabecalho }], { altura: 26 }),
    [{ t: "Total devido pelos pagantes", s: E.texto }, { t: "", s: E.texto }, { f: `SUM(${faixaP("G")})`, s: E.dinheiro }],
    [{ t: "Arrecadado", s: E.texto }, { t: "", s: E.texto }, { f: `SUM(${faixaP("H")})`, s: E.dinheiro }],
    [{ t: "Ainda a receber", s: E.texto }, { t: "", s: E.texto }, { f: `SUM(${faixaP("I")})`, s: E.dinheiro }],
    [{ t: "Soma dos lançamentos (confere com o arrecadado)", s: E.texto }, { f: `COUNTA('Pagamentos'!$A$${PRIM_L}:$A$${ULT_L})`, s: E.numero }, { f: `SUM('Pagamentos'!$D$${PRIM_L}:$D$${ULT_L})`, s: E.dinheiro }],
    [],
    Object.assign([{ t: "Por status", s: E.cabecalho }, { t: "Pessoas", s: E.cabecalho }, { t: "Pago (R$)", s: E.cabecalho }], { altura: 26 }),
  ];
  STATUS_ORDEM.forEach(st => {
    resumo.push([
      { t: st, s: E.texto },
      { f: `COUNTIF(${faixaP("J")},"${st}")`, s: E.numero },
      { f: `SUMIF(${faixaP("J")},"${st}",${faixaP("H")})`, s: E.dinheiro },
    ]);
  });
  resumo.push([]);
  resumo.push(Object.assign([{ t: "Por forma de pagamento", s: E.cabecalho }, { t: "Pessoas", s: E.cabecalho }, { t: "Pago (R$)", s: E.cabecalho }], { altura: 26 }));
  Object.values(PLANOS).forEach(pl => {
    resumo.push([
      { t: pl.label, s: E.texto },
      { f: `COUNTIF(${faixaP("F")},"${pl.label}")`, s: E.numero },
      { f: `SUMIF(${faixaP("F")},"${pl.label}",${faixaP("H")})`, s: E.dinheiro },
    ]);
  });
  resumo.push([
    { t: "Ainda não escolheu", s: E.texto },
    { f: `COUNTIF(${faixaP("F")},"Ainda não escolheu")`, s: E.numero },
    { f: `SUMIF(${faixaP("F")},"Ainda não escolheu",${faixaP("H")})`, s: E.dinheiro },
  ]);

  baixarArquivo(`pagamentos-${(ed && ed.id) || "carnaval"}.xlsx`, montarXLSX([
    { nome: "Pagamentos", larguras: [12, 28, 28, 14, 14], congelarEm: 4,
      autofiltro: `A4:E${ULT_L}`, merges: ["A1:E1", "A2:E2"], linhas: abaLancamentos },
    { nome: "Por pessoa", larguras: [26, 18, 18, 10, 9, 22, 13, 13, 13, 12], congelarEm: 4,
      autofiltro: `A4:J${ULT_P}`, merges: ["A1:J1", "A2:J2"], linhas: abaPessoas },
    { nome: "Resumo", larguras: [44, 12, 16], merges: ["A1:C1", "A2:C2"], linhas: resumo },
  ]));
  showToast(`Planilha baixada: ${lancamentos.length} lançamento${lancamentos.length === 1 ? "" : "s"} e ${inscritos.length} pessoa${inscritos.length === 1 ? "" : "s"}.`);
}

function exportarPresencaXLSX() {
  const ed = edicaoCtx();
  // Mesma régua da tela: só ensaio que já aconteceu e tem presença anotada.
  // Planilha e tela discordando sobre a mesma conta é pior do que as duas
  // erradas — ninguém saberia em qual acreditar.
  const ensaios = ensaiosJaRealizados();
  const pessoas = batuqueirosDaEdicao();
  if (!ensaios.length) {
    alert(ensaiosCache.length
      ? "Nenhum ensaio deste carnaval já aconteceu com presença anotada. A planilha sairia com todas as colunas zeradas."
      : "Este carnaval ainda não tem ensaios cadastrados.");
    return;
  }
  if (!pessoas.length) { alert("Este carnaval ainda não tem ninguém inscrito."); return; }

  const PRIMEIRA = 5;
  const ULTIMA = PRIMEIRA + pessoas.length - 1;
  const COL_NAIPE = "A", COL_GRUPO = "B", COL_VAITOCAR = "D";
  const GRUPO_PERC = "Percussão", GRUPO_APOIO = "Apoio";
  const primeiroEnsaio = 5;                                   // coluna E
  const colTotal = colunaLetra(primeiroEnsaio + ensaios.length);
  const naipeDe = p => (p.posicao || "").trim() || SEM_POSICAO;
  const ativos = pessoas.filter(p => !naoVaiTocar(p)).length;

  const cabecalho = ["Naipe", "Grupo", "Batuqueiro", "Vai tocar", ...ensaios.map(e => ensaioLabel(e)), "Presenças"];
  const matriz = [
    Object.assign([{ t: `Presença — ${edicaoLabel(ed)}`, s: E.titulo }], { altura: 34 }),
    Object.assign([{ t: `${pessoas.length} inscritos · ${ativos} responderam que vão tocar · ${ensaios.length} ensaio${ensaios.length === 1 ? "" : "s"} já realizado${ensaios.length === 1 ? "" : "s"} (ensaio por vir ou sem presença anotada fica fora da conta) · gerado em ${dateBR(hojeISO())} · a aba "Percentual por naipe" calcula sozinha a partir desta`, s: E.subtitulo }], { altura: 20 }),
    [],
    Object.assign(cabecalho.map(c => ({ t: c, s: E.cabecalho })), { altura: 26 }),
  ];
  pessoas.forEach((p, i) => {
    const zebra = i % 2 === 1;
    const texto = zebra ? E.textoZebra : E.texto;
    const centro = zebra ? E.centroZebra : E.centro;
    const linha = i + PRIMEIRA;
    matriz.push([
      { t: rotuloDaPosicao(naipeDe(p)), s: texto },
      // A coluna do grupo existe para as fórmulas poderem somar "a percussão
      // inteira" sem listar naipe por naipe — e para quem abrir o arquivo ver
      // de onde saiu cada total.
      { t: ehNaipeDePercussao(naipeDe(p)) ? GRUPO_PERC : GRUPO_APOIO, s: centro },
      { t: fullName(p), s: texto },
      // "Sim", "Não" ou vazio para quem nunca respondeu: o vazio é informação,
      // e transformá-lo em "Não" faria a planilha afirmar o que ninguém disse.
      { t: respostaVaiTocar(p), s: centro },
      ...ensaios.map(e => ({ n: presencasCache[p.id] && presencasCache[p.id][e.id] ? 1 : 0, s: centro })),
      { f: `SUM(${colunaLetra(primeiroEnsaio)}${linha}:${colunaLetra(primeiroEnsaio + ensaios.length - 1)}${linha})`, s: E.numero },
    ]);
  });

  // ---- aba 2: percentual por naipe, só fórmulas, nos dois grupos ----
  const faixa = letra => `'Presença'!$${letra}$${PRIMEIRA}:$${letra}$${ULTIMA}`;
  const colunaDoEnsaio = j => colunaLetra(primeiroEnsaio + j);
  const colPrimeiroPct = colunaLetra(3);                       // C
  const colUltimoPct = colunaLetra(2 + ensaios.length);
  const cabecalhoPct = ["Posição", "Ativos", ...ensaios.map(e => ensaioLabel(e)), "Média", "Não foi a nenhum"];
  const larguraPct = cabecalhoPct.length;

  const resumo = [
    Object.assign([{ t: `Percentual de presença por naipe — ${edicaoLabel(ed)}`, s: E.titulo }], { altura: 34 }),
    Object.assign([{ t: 'Tudo aqui é fórmula sobre a aba "Presença". O universo de cada posição é quem respondeu que VAI TOCAR, e a coluna "Grupo" é o que separa a percussão do apoio — as duas decisões ficam dentro das fórmulas, à vista.', s: E.subtitulo }], { altura: 20 }),
    [],
  ];

  const bloco = (titulo, grupo, rotuloTotal) => {
    const naipes = [...new Set(pessoas
      .filter(p => (ehNaipeDePercussao(naipeDe(p)) ? GRUPO_PERC : GRUPO_APOIO) === grupo)
      .map(p => rotuloDaPosicao(naipeDe(p))))]
      .sort((a, b) => a.localeCompare(b, "pt-BR", { sensitivity: "base" }));
    if (!naipes.length) return;
    resumo.push([{ t: titulo, s: E.secao }, ...Array(larguraPct - 1).fill({ t: "", s: E.secao })]);
    resumo.push(Object.assign(cabecalhoPct.map(c => ({ t: c, s: E.cabecalho })), { altura: 26 }));
    naipes.forEach(nome => {
      const r = resumo.length + 1;
      resumo.push([
        { t: nome, s: E.texto },
        { f: `COUNTIFS(${faixa(COL_NAIPE)},$A${r},${faixa(COL_VAITOCAR)},"Sim")`, s: E.numero },
        ...ensaios.map((_, j) => ({
          f: `IF($B${r}=0,"",SUMIFS('Presença'!${colunaDoEnsaio(j)}$${PRIMEIRA}:${colunaDoEnsaio(j)}$${ULTIMA},${faixa(COL_NAIPE)},$A${r},${faixa(COL_VAITOCAR)},"Sim")/$B${r})`,
          s: E.percentual,
        })),
        { f: `IF($B${r}=0,"",AVERAGE(${colPrimeiroPct}${r}:${colUltimoPct}${r}))`, s: E.percentual },
        { f: `IF($B${r}=0,"",COUNTIFS(${faixa(COL_NAIPE)},$A${r},${faixa(COL_VAITOCAR)},"Sim",${faixa(colTotal)},0)/$B${r})`, s: E.percentual },
      ]);
    });
    const rTotal = resumo.length + 1;
    resumo.push([
      { t: rotuloTotal, s: E.totalRotulo },
      { f: `COUNTIFS(${faixa(COL_GRUPO)},"${grupo}",${faixa(COL_VAITOCAR)},"Sim")`, s: E.totalNumero },
      ...ensaios.map((_, j) => ({
        f: `IF($B${rTotal}=0,"",SUMIFS('Presença'!${colunaDoEnsaio(j)}$${PRIMEIRA}:${colunaDoEnsaio(j)}$${ULTIMA},${faixa(COL_GRUPO)},"${grupo}",${faixa(COL_VAITOCAR)},"Sim")/$B${rTotal})`,
        s: E.totalPercentual,
      })),
      { f: `IF($B${rTotal}=0,"",AVERAGE(${colPrimeiroPct}${rTotal}:${colUltimoPct}${rTotal}))`, s: E.totalPercentual },
      { f: `IF($B${rTotal}=0,"",COUNTIFS(${faixa(COL_GRUPO)},"${grupo}",${faixa(COL_VAITOCAR)},"Sim",${faixa(colTotal)},0)/$B${rTotal})`, s: E.totalPercentual },
    ]);
    resumo.push([]);
  };

  bloco("Naipes de percussão — a bateria tocando", GRUPO_PERC, "Percussão — total");
  bloco("Apoio, voz e outras funções", GRUPO_APOIO, "Apoio — total");

  const nomeBase = `presenca-${(edicaoLabel(ed) || "carnaval").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${hojeISO()}`;
  const arquivo = montarXLSX([
    {
      nome: "Presença",
      larguras: [20, 12, 30, 11, ...ensaios.map(() => 13), 12],
      congelarEm: 4,
      autofiltro: `A4:${colTotal}${ULTIMA}`,
      merges: [`A1:${colTotal}1`, `A2:${colTotal}2`],
      linhas: matriz,
    },
    {
      nome: "Percentual por naipe",
      larguras: [26, 10, ...ensaios.map(() => 13), 11, 18],
      merges: [`A1:${colunaLetra(larguraPct)}1`, `A2:${colunaLetra(larguraPct)}2`],
      linhas: resumo,
    },
  ]);
  baixarArquivo(`${nomeBase}.xlsx`, arquivo);
  showToast(`Planilha de presença baixada (${pessoas.length} inscritos, ${ensaios.length} ensaios).`);
}

/* ============================================================
   VIEW: ADMIN — painel principal
   ============================================================ */
/* Aviso no topo do painel enquanto houver contato guardado em local legível por
   qualquer pessoa logada. Some sozinho depois que a separação é feita. */
function boxContatosExpostos() {
  const n = contatosExpostos().length;
  if (!n) return "";
  return `
  <div class="seed-box" style="text-align:left; border-style:solid;">
    <b>Celular e data de nascimento de ${n} cadastro${n === 1 ? "" : "s"} ainda estão em área de leitura geral.</b>
    <p style="margin:8px 0 0;">No formato antigo esses dados ficavam junto do cadastro, que é lido por qualquer pessoa logada no site — inclusive fora das telas, consultando o banco direto. A separação move o celular e o nascimento para uma área que só a própria pessoa e a organização conseguem ler. Nada é apagado.</p>
    <div style="margin-top:10px;">
      <button class="btn-primary btn-sm" id="btn-separar-contatos">Restringir esses dados agora</button>
    </div>
  </div>`;
}

/* Mesmo aviso, para o dinheiro: enquanto houver inscrição com forma de
   pagamento, valor pago ou isenção guardados dentro dela, qualquer pessoa
   logada consegue ler isso pelo console do navegador. */
function boxFinanceiroExposto() {
  const n = financeirosExpostos().length;
  if (!n) return "";
  return `
  <div class="seed-box" style="text-align:left; border-style:solid;">
    <b>Dados de pagamento de ${n} ${n === 1 ? "inscrição" : "inscrições"} deste carnaval ainda estão em área de leitura geral.</b>
    <p style="margin:8px 0 0;">Forma de pagamento, valor já pago e isenção ficavam dentro da inscrição, que é lida por qualquer pessoa logada no site — inclusive fora das telas, consultando o banco direto. A separação move esses três para uma área que só a própria pessoa e a organização conseguem ler. Nada é apagado, e nenhum valor muda.</p>
    <div style="margin-top:10px;">
      <button class="btn-primary btn-sm" id="btn-separar-financeiro">Restringir esses dados agora</button>
    </div>
  </div>`;
}

function viewAdmin() {
  // Carrega o arquivo uma vez, em segundo plano, só para o card saber se já foi
  // importado. Não trava a tela: quando chegar, um render acontece.
  if (repertorioHistorico === null && !repertorioHistoricoCarregando) {
    repertorioHistoricoCarregando = true;
    carregarRepertorioHistorico().then(renderExterno);
  }
  const u = perfilMesclado();
  const ed = edicaoCtx();
  // "todos" aqui é só quem vai desfilar: é dele que saem naipes, camisas,
  // presença e cobrança. Quem avisou que não vai tocar tem contagem à parte.
  const todos = vaoTocarNaEdicao();
  const foraDesteCarnaval = naoVaoTocarNaEdicao();
  const pagantes = todos.filter(p => !isIsento(p));
  const isentos = todos.filter(isIsento);
  const totalInscritos = todos.length;
  const confirmados = todos.filter(p => respostaVaiTocar(p) === "Sim").length;
  // O arrecadado precisa contar TODO MUNDO: quem pagou e depois avisou que não
  // vai tocar continua com dinheiro no caixa, à espera de devolução ou crédito.
  const arrecadado = batuqueirosDaEdicao().reduce((s, p) => s + totalPago(p), 0);
  // planoComValor, não planoValido: com um plano de valor 0 (documento de preços
  // incompleto), totalPago >= 0 é sempre verdade e a adimplência ia a 100% com o
  // painel logo abaixo dizendo "Sem plano: 12". É o mesmo guard de paymentStatus.
  const quitados = pagantes.filter(p => planoComValor(p) && estaQuitado(p)).length;
  const adimplencia = pagantes.length ? Math.round((quitados / pagantes.length) * 100) : 0;
  const hoje = hojeISO();
  const ensaiosRealizados = ensaiosCache.filter(e => e.data <= hoje);
  const statusCounts = contagemPorStatus(todos);   // "todos" = quem vai desfilar
  const precisaSeed = ed && edicaoEditavel(ed) && edicaoCarregou.posicoes && edicaoCarregou.precos
    // E, não OU: com posições cadastradas mas sem preços (ou o contrário) a
    // caixa aparecia e o botão sempre recusava, por checar a condição inversa.
    && !precosCache && posicoesCache.length === 0;

  if (!ed) {
    return `
    ${headerBar(u)}
    <div class="wrap">
      <p><button class="link-btn" id="btn-back-batuqueiro">← Voltar para minha área</button></p>
      ${boxContatosExpostos()}
      ${boxFinanceiroExposto()}
      ${precisaImportarLegado() ? `
      <div class="seed-box" style="text-align:left; border-style:solid;">
        <b>Encontrei dados no formato antigo esperando importação.</b>
        <p style="margin:8px 0 0;">Seu cadastro (e o dos outros batuqueiros) ainda está na estrutura anterior. Clique em importar abaixo: é um passo único e leva tudo — cadastros, posições, ensaios, músicas, valores e presenças — para dentro de uma edição.</p>
      </div>` : ""}
      <div class="seed-box" style="text-align:left;">
        <b>Nenhuma edição do carnaval cadastrada ainda.</b>
        <p style="margin:8px 0 0;">Cada carnaval (2027, 2028...) é uma "edição": um pacote com as suas próprias posições, ensaios, músicas, valores de anuidade, inscrições e presenças. Isso é o que permite guardar o histórico de um ano sem misturar com o outro.</p>
        <div style="margin-top:10px; display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn-primary btn-sm" id="btn-goto-edicoes">Criar a primeira edição</button>
          <button class="btn-secondary btn-sm" id="btn-migrar-legado">Importar dados do formato antigo</button>
        </div>
        <p class="hint" style="margin-top:8px;">Se o site já estava em uso antes desta atualização, clique em "Importar dados do formato antigo" — ele reorganiza os cadastros, ensaios, músicas, preços e presenças que já existem para dentro de uma edição, automaticamente.</p>
      </div>
    </div>`;
  }

  return `
  ${headerBar(u)}
  <div class="wrap">
    <p><button class="link-btn" id="btn-back-batuqueiro">← Voltar para minha área</button></p>
      ${boxContatosExpostos()}
      ${boxFinanceiroExposto()}

    <!-- ÁREA 1: um carnaval por vez ------------------------------------- -->
    <h2 class="section-title">Acompanhar um carnaval</h2>
    <p class="section-sub">Escolha o carnaval e trabalhe nele: inscritos, ensaios, valores, posições, repertório e pagamentos daquele ano.</p>

    <div class="card">
      <div class="card-head">
        <div style="flex:1; min-width:220px;">
          <label style="display:block; margin-bottom:6px;">Carnaval selecionado</label>
          <select id="admin-troca-edicao" style="max-width:420px;">
            ${edicoesOrdenadas().map(e => `<option value="${esc(e.id)}" ${e.id === ed.id ? "selected" : ""}>${esc(edicaoLabel(e))} — ${statusInfo(e).label}</option>`).join("")}
          </select>
          <p class="card-sub" style="margin:8px 0 0;">${ed.dataDoCarnaval ? `Desfile em ${dateBR(ed.dataDoCarnaval)} · ` : ""}${statusInfo(ed).sub}</p>
          ${ed.status !== "aberta" && edicaoAberta() ? `<p class="hint" style="margin-top:6px;">O carnaval em andamento para os batuqueiros é o ${esc(edicaoLabel(edicaoAberta()))}. Aqui você está olhando outro.</p>` : ""}
        </div>
        <button class="btn-secondary btn-sm" id="btn-goto-edicoes">Gerenciar edições</button>
      </div>
    </div>

    ${precisaSeed ? `
    <div class="seed-box">
      <b>Primeiro acesso desta edição:</b> ainda faltam posições e/ou valores de anuidade cadastrados.
      <div style="margin-top:8px;"><button class="btn-primary btn-sm" id="btn-seed-defaults">Carregar posições e valores padrão</button></div>
    </div>` : ""}

    <div class="stat-row">
      <div class="stat-tile"><div class="label">Vão desfilar</div><div class="value">${totalInscritos}</div>${totalInscritos !== confirmados ? `<div class="sub">${confirmados} confirmaram, ${totalInscritos - confirmados} ainda não responderam</div>` : ""}</div>
      <div class="stat-tile"><div class="label">Avisaram que não vão tocar</div><div class="value">${foraDesteCarnaval.length}</div></div>
      <div class="stat-tile"><div class="label">Arrecadado</div><div class="value">${currency(arrecadado)}</div></div>
      <div class="stat-tile"><div class="label">Adimplência (pagantes)</div><div class="value">${adimplencia}<small>%</small></div></div>
    </div>
    <p class="hint" style="margin:-10px 0 22px;">${isentos.length} de ${totalInscritos} que vão desfilar são isentos de anuidade (não entram no cálculo de adimplência).${foraDesteCarnaval.length ? ` Quem avisou que não vai tocar fica fora das listas deste carnaval — naipes, camisas e presença — e aparece em Cadastros, num bloco separado.` : ""}</p>

    <div class="two-col">
      <div class="card">
        <div class="card-head">
          <div><h2>Datas de ensaio</h2><p class="card-sub" style="margin-bottom:0">${ensaiosRealizados.length} de ${ensaiosCache.length} ensaios já realizados</p></div>
          <button class="btn-secondary btn-sm" id="btn-goto-ensaios">Ver detalhes dos ensaios</button>
        </div>
      </div>
      <div class="card">
        <div class="card-head">
          <div><h2>Valores e prazos da anuidade</h2><p class="card-sub" style="margin-bottom:0">${precosCache ? `À vista ${currency(valorDoPlano("avista"))} · 2x ${currency(valorDoPlano("duasVezes"))} · 3x ${currency(valorDoPlano("tresVezes"))}` : "Ainda não configurado"}</p></div>
          <button class="btn-secondary btn-sm" id="btn-goto-precos">Editar valores e prazos</button>
        </div>
        ${edicaoEditavel(ed) && !chavePixDaEdicao() ? `<p class="hint" style="color:var(--critical); margin-top:10px;"><b>A chave Pix deste carnaval não está cadastrada.</b> Sem ela, a área de pagamento do batuqueiro não tem para onde mandar o dinheiro. Preencha em "Editar valores e prazos".</p>` : ""}
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>Posições / instrumentos</h2><p class="card-sub" style="margin-bottom:0">${posicoesCache.length} posições cadastradas · ${posicoesCache.filter(p => p.isenta).length} isentas automaticamente</p></div>
        <button class="btn-secondary btn-sm" id="btn-goto-posicoes">Gerenciar posições</button>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>Repertório / músicas</h2><p class="card-sub" style="margin-bottom:0">${musicasCache.length} música${musicasCache.length === 1 ? "" : "s"} cadastrada${musicasCache.length === 1 ? "" : "s"}${musicasEmRascunho().length ? ` · <b>${musicasEmRascunho().length} em rascunho</b>` : ""}</p></div>
        <button class="btn-secondary btn-sm" id="btn-goto-musicas">Gerenciar músicas</button>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>Peles e adesivos</h2><p class="card-sub" style="margin-bottom:0">${lojaCache.length
          ? `${lojaCache.length} ${lojaCache.length === 1 ? "item" : "itens"} no catálogo · ${resumoDaEncomenda().pediram} ${resumoDaEncomenda().pediram === 1 ? "pessoa pediu" : "pessoas pediram"}${lojaEstaAberta() ? "" : " · encomenda fechada"}`
          : "Cadastre os tamanhos e preços para abrir a encomenda deste carnaval"}</p></div>
        <button class="btn-secondary btn-sm" id="btn-goto-loja">Gerenciar encomenda</button>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>Acesso ao site</h2><p class="card-sub" style="margin-bottom:0">Quantas pessoas da bateria entraram no site em cada mês, e quem não entrou</p></div>
        <button class="btn-secondary btn-sm" id="btn-goto-acessos">Ver acessos por mês</button>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>Relatório geral de pagamentos</h2><p class="card-sub" style="margin-bottom:0">Quantas pessoas em cada status</p></div>
        <button class="btn-secondary btn-sm" id="btn-goto-relatorio">Ver relatório completo</button>
      </div>
      <div style="display:flex; gap:10px; flex-wrap:wrap; margin-top:6px;">
        ${STATUS_ORDEM.map(s => `<span class="badge ${statusBadgeCls(s)}">${s}: ${statusCounts[s] || 0}</span>`).join("")}
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>Cadastros</h2><p class="card-sub" style="margin-bottom:0">${totalInscritos} pessoa${totalInscritos === 1 ? "" : "s"} vão desfilar neste carnaval${foraDesteCarnaval.length ? ` · ${foraDesteCarnaval.length} avisaram que não vão tocar` : ""}</p></div>
        <button class="btn-secondary btn-sm" id="btn-goto-pessoas">Ver lista completa</button>
      </div>
      <div class="two-col">
        <div class="table-scroll">
          <table>
            <thead><tr><th>Posição</th><th>Vão desfilar</th></tr></thead>
            <tbody>${contagemPorPosicao(todos).map(([nome, n]) => `<tr><td>${esc(nome)}</td><td>${n}</td></tr>`).join("") || '<tr><td colspan="2" class="hint">Ninguém confirmado para desfilar ainda.</td></tr>'}</tbody>
          </table>
        </div>
        <div class="table-scroll">
          <table>
            <thead><tr><th>Camisa</th><th>Quantas</th></tr></thead>
            <tbody>${contagemPorCamisa(todos).map(([tam, n]) => `<tr><td>${esc(tam)}</td><td>${n}</td></tr>`).join("") || '<tr><td colspan="2" class="hint">Nenhuma camisa a encomendar ainda.</td></tr>'}</tbody>
          </table>
        </div>
      </div>
      <p class="hint" style="margin-top:10px;">A encomenda de camisas conta só quem vai desfilar. Se alguém que não vai tocar quiser comprar, some à mão.</p>
    </div>

    <!-- ÁREA 2: todos os carnavais juntos -------------------------------- -->
    <div style="border-top:1px solid var(--gridline); margin:34px 0 22px;"></div>
    <h2 class="section-title">Todos os carnavais juntos</h2>
    <p class="section-sub">Visão consolidada, que não muda conforme o carnaval selecionado acima.</p>

    <div class="card">
      <div class="card-head">
        <div><h2>Histórico geral</h2><p class="card-sub" style="margin-bottom:0">Uma coluna por carnaval: quem tocou em cada um, com a posição daquele ano, e o repertório de cada edição</p></div>
        <button class="btn-secondary btn-sm" id="btn-goto-historico-geral">Ver histórico geral</button>
      </div>
      <div class="stat-row" style="margin-top:4px;">
        <div class="stat-tile"><div class="label">Carnavais registrados</div><div class="value">${edicoesCache.length}</div></div>
        <div class="stat-tile"><div class="label">Pessoas já cadastradas</div><div class="value">${pessoasCache.length}</div></div>
        <div class="stat-tile"><div class="label">Carnavais já encerrados</div><div class="value">${edicoesCache.filter(e => e.status === "encerrada").length}</div></div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div>
          <h2>Repertório histórico</h2>
          <p class="card-sub" style="margin-bottom:0">${arquivoFoiImportado() ? `${(repertorioHistorico || []).filter(m => (m.anos || []).length).length} músicas dos anos anteriores ao site, de ${anosDoRepertorioHistorico().slice(-1)[0]} a ${anosDoRepertorioHistorico()[0]}` : "As músicas que a bateria tocou antes deste site existir, vindas da planilha antiga"}</p>
        </div>
        ${arquivoFoiImportado()
          ? `<button class="btn-secondary btn-sm" id="btn-goto-repertorio-historico">Ver e editar</button>`
          : `<button class="btn-secondary btn-sm" id="btn-importar-repertorio">Importar repertório histórico</button>`}
      </div>
      <p class="hint">${arquivoFoiImportado()
        ? `Esses anos aparecem no Histórico geral, na mesma tabela dos carnavais do site, e alimentam as sugestões na tela de Repertório. Em "Ver e editar" dá para corrigir um nome, marcar ou desmarcar um ano e acrescentar música que ficou de fora da planilha.`
        : `Passo único. Depois de importar, os anos antigos entram na tabela "Músicas por carnaval" do Histórico geral e o site passa a dizer, em cada música, há quantos anos ela está no repertório.`}</p>
    </div>

    <div class="card">
      <div class="card-head">
        <div>
          <h2>Backup do banco</h2>
          <p class="card-sub" style="margin-bottom:0">Baixa num arquivo só os cadastros, os contatos e todos os carnavais com ensaios, músicas, posições, valores, inscrições, presenças e comprovantes de pagamento</p>
        </div>
        <button class="btn-secondary btn-sm" id="btn-backup">Baixar backup</button>
      </div>
      <p class="hint">Vale rodar antes de encerrar um carnaval, antes de importar dados ou de tempos em tempos. O arquivo contém telefone e data de nascimento de todo mundo — guarde num lugar privado, não no grupo.</p>
      <p class="hint">O arquivo leva também os comprovantes de pagamento de cada pessoa, que hoje as regras deixam a organização ler. Se o backup avisar que não conseguiu lê-los, é sinal de que as regras de segurança atualizadas ainda não foram publicadas no Console do Firebase. Para o backup completo do banco, fora do navegador, use os scripts da pasta <code>backup/</code> — o SETUP explica em cinco passos.</p>
    </div>
  </div>`;
}

/* ============================================================
   VIEW: ADMIN — edições do carnaval
   ============================================================ */
function viewAdminEdicoes() {
  const u = perfilMesclado();
  const lista = edicoesOrdenadas();
  const anoSugerido = new Date().getFullYear() + 1;
  const anterior = lista[0];
  return `
  ${headerBar(u)}
  <div class="wrap">
    <p><button class="link-btn" id="btn-back-admin7">← Voltar para o painel admin</button></p>
    <div class="card">
      <div class="card-head">
        <div>
          <h2>Edições do carnaval</h2>
          <p class="card-sub" style="margin-bottom:0">Cada carnaval é uma edição, com as próprias posições, ensaios, músicas, valores, inscrições e presenças. Só uma edição fica aberta por vez.</p>
        </div>
        <button class="btn-primary btn-sm" id="btn-toggle-nova-edicao">${session.novaEdicaoAberta ? "Cancelar" : "Criar nova edição"}</button>
      </div>

      ${session.novaEdicaoAberta ? `
      <div class="add-pay-form open">
        <div class="grid-3">
          <div class="field"><label>Ano</label><input type="number" id="nova-edicao-ano" value="${esc(session.novaEdicaoAno || anoSugerido)}" min="2024" max="2100"></div>
          <div class="field"><label>Nome</label><input type="text" id="nova-edicao-nome" placeholder="Carnaval do Fogo e Paixão ${anoSugerido}" value="${esc(session.novaEdicaoNome || "")}"></div>
          <div class="field"><label>Data do desfile</label>${dataNascimentoFieldsHtml("nova-edicao-data", session.novaEdicaoData || "", new Date().getFullYear() + 5)}</div>
        </div>
        ${anterior ? `
        <label style="display:flex; align-items:center; gap:8px; font-weight:400; font-size:13px; cursor:pointer; margin-bottom:10px;">
          <input type="checkbox" id="nova-edicao-copiar" checked style="width:auto;">
          Copiar posições e valores de anuidade do ${esc(edicaoLabel(anterior))} como ponto de partida
        </label>` : ""}
        <p class="hint" style="margin-bottom:10px;">A edição nasce "em preparação": só você a enxerga, então dá para ajustar posições, valores e ensaios com calma antes de liberar para os batuqueiros. A data do desfile pode ser alterada depois quando quiser.</p>
        <button class="btn-primary btn-sm" id="btn-criar-edicao">Criar edição</button>
      </div>` : ""}

      ${lista.length === 0 ? `<div class="hint">Nenhuma edição cadastrada ainda.</div>` : `
      <div class="table-scroll">
        <table>
          <thead><tr><th>Edição</th><th>Data do desfile</th><th>Situação</th><th>Vão desfilar</th><th></th></tr></thead>
          <tbody>
            ${lista.map(e => {
              const emCtx = e.id === edicaoCtxId();
              return `<tr class="${emCtx ? "me" : ""}">
                <td class="name-cell">${esc(edicaoLabel(e))} <span class="muted-sm">(${esc(e.id)})</span></td>
                <td><input type="date" class="edicao-data-input" data-edicao-id="${e.id}" value="${esc(e.dataDoCarnaval || "")}" ${e.status === "encerrada" ? "disabled" : ""}></td>
                <td><span class="badge ${statusInfo(e).cls}">${statusInfo(e).label}</span></td>
                <td>${emCtx ? vaoTocarNaEdicao().length : "—"}</td>
                <td class="row-actions">
                  ${e.status !== "encerrada" ? `<button class="btn-secondary btn-sm" data-save-edicao="${e.id}">Salvar data</button>` : ""}
                  ${!emCtx ? `<button class="btn-ghost btn-sm" data-ver-edicao="${e.id}">Ver dados</button>` : `<span class="muted-sm">visualizando</span>`}
                  ${e.status === "preparando" ? `<button class="btn-primary btn-sm" data-abrir-edicao="${e.id}">Abrir para os batuqueiros</button>` : ""}
                  ${e.status === "aberta" ? `<button class="btn-danger btn-sm" data-encerrar-edicao="${e.id}">Encerrar</button>` : ""}
                  ${e.status === "encerrada" ? `<button class="btn-ghost btn-sm" data-reabrir-edicao="${e.id}">Reabrir</button>` : ""}
                </td>
              </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>
      <p class="hint" style="margin-top:12px;">Ao abrir uma edição, a que estiver aberta no momento é encerrada automaticamente — sempre há no máximo uma edição em andamento. Uma edição encerrada vira histórico e fica travada até para você; use "Reabrir" só se precisar corrigir algo depois do carnaval.</p>`}
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>Importar dados do formato antigo</h2><p class="card-sub" style="margin-bottom:0">Só é necessário uma única vez, se o site já estava em uso antes da separação por edições</p></div>
        <button class="btn-secondary btn-sm" id="btn-migrar-legado">Importar agora</button>
      </div>
      <p class="hint">Move os cadastros, posições, ensaios, músicas, valores e presenças que estavam no formato antigo para dentro de uma edição nova, separando o que é permanente (nome, nascimento, contato) do que muda a cada carnaval. Rodar de novo depois não duplica nada: o processo avisa se não houver dados antigos a importar.</p>
    </div>
  </div>`;
}

/* ============================================================
   VIEW: ADMIN — histórico geral (todos os carnavais lado a lado)
   ------------------------------------------------------------
   Esta é a única tela que atravessa as edições: em vez de olhar um carnaval por
   vez, mostra a lista completa de batuqueiros (e de músicas) com uma coluna por
   carnaval. Os dados são buscados sob demanda, sem listeners em tempo real — é
   uma tela de consulta, e manter listeners abertos em todas as edições passadas
   custaria leituras à toa.
   ============================================================ */
/* ============================================================
   REPERTÓRIO HISTÓRICO (anos anteriores ao site)
   ------------------------------------------------------------
   Vem de uma planilha que a bateria mantinha desde 2011: música na linha, ano na
   coluna, um X quando tocou. Aqui vira um documento por música, com a lista de
   anos. Não tem tom, cantor nem contagem de ensaios — a planilha não tinha, e
   inventar isso seria inventar dado.
   ============================================================ */
async function carregarRepertorioHistorico() {
  if (repertorioHistorico !== null) return repertorioHistorico;
  repertorioHistoricoCarregando = true;
  try {
    const snap = await getDocs(P.repertorioHistorico());
    repertorioHistorico = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    repertorioHistoricoFalhou = false;
  } catch (err) {
    console.warn("repertório histórico não pôde ser carregado:", err);
    repertorioHistorico = [];
    // Marca que o vazio é falha, não ausência de dados: quem escreve no
    // catálogo precisa saber a diferença para não criar entrada duplicada.
    repertorioHistoricoFalhou = true;
  }
  repertorioHistoricoCarregando = false;
  return repertorioHistorico;
}

/* ------------------------------------------------------------
   Catálogo de músicas do bloco: tom e cantor(a) que atravessam os carnavais
   ------------------------------------------------------------
   O tom e quem canta são da MÚSICA, não do ano: mudam de vez em quando, mas
   não se reinventam a cada carnaval. Então ficam guardados no repertório
   histórico, que é a lista de tudo que a bateria já tocou — e voltam
   preenchidos quando a mesma música entra no repertório do ano seguinte.

   Quem manda é sempre o carnaval mais recente. Cada registro guarda de que ano
   veio o tom (`anoTomCantor`); corrigir um carnaval antigo não sobrescreve o
   que foi decidido num mais novo. A música é reconhecida pelo nome, a mesma
   chave que o histórico usa para juntar os anos.
   ------------------------------------------------------------ */
/* A planilha dos anos anteriores ao site já foi importada? Conta só as músicas
   com ANO marcado: a mesma coleção guarda o catálogo de tom e cantor(a), cujas
   entradas nascem sem ano nenhum. Sem esta distinção, cadastrar uma música no
   repertório do ano escondia o botão de importar a planilha. */
function arquivoFoiImportado() {
  return (repertorioHistorico || []).some(m => (m.anos || []).length > 0);
}

function anoDaEdicao(ed) {
  const a = Number((ed && ed.ano) || String((ed && ed.id) || "").split("-")[0]);
  return isFinite(a) && a > 1900 ? a : 0;
}
function doCatalogo(nome) {
  const chave = chaveMusica(nome);
  if (!chave) return null;
  const todas = (repertorioHistorico || []).filter(m => chaveMusica(m.nome) === chave);
  // Havendo mais de uma entrada com o mesmo nome, o tom vai para a que tem anos
  // marcados — é a do arquivo, a que as outras telas tratam como a música.
  return todas.find(m => (m.anos || []).length) || todas[0] || null;
}
/* Tom, cantor(a) e vídeo guardados para essa música, para preencher a linha
   nova. O vídeo do arranjo é da MÚSICA, não do ano: se ficasse só na edição,
   o link colado em 2027 se perderia e alguém teria que colar tudo de novo em
   2028 — que foi exatamente o buraco que esta função fecha. */
function dadosDoCatalogo(nome) {
  const reg = doCatalogo(nome);
  return {
    tom: (reg && reg.tom) || "",
    cantor: (reg && reg.cantor) || "",
    video: (reg && reg.video) || "",
  };
}

/* Leva o link do vídeo para TODOS os carnavais que têm essa música. O vídeo é
   da música, não do ano: quem corrige o link no catálogo espera ver a correção
   no carnaval em andamento, e quem cola o link num ano espera que os outros
   anos mostrem o mesmo vídeo. Cada carnaval guarda a sua cópia (é o que faz a
   tela do batuqueiro abrir sem precisar carregar o catálogo inteiro no celular),
   então manter as cópias iguais é trabalho de quem escreve. */
async function espalharVideoNasEdicoes(nome, video, { exceto } = {}) {
  const chave = chaveMusica(nome);
  if (!chave) return;
  const link = (video || "").trim();
  try {
    for (const ed of edicoesCache) {
      if (exceto && ed.id === exceto) continue;
      const snap = await getDocs(P.musicas(ed.id));
      for (const d of snap.docs) {
        const dados = d.data();
        if (chaveMusica(dados.nome) !== chave) continue;
        if ((dados.video || "") === link) continue;
        await updateDoc(P.musica(ed.id, d.id), { video: link, videoEm: serverTimestamp() });
        // cache e rascunho da edição em contexto, para a tela não ficar velha
        const naTela = (musicasCache || []).find(m => m.id === d.id);
        if (naTela) naTela.video = link;
        const noRascunho = (session.musicasDraft || []).find(m => m.id === d.id);
        if (noRascunho) noRascunho.video = link;
      }
    }
  } catch (err) {
    console.warn("espalhar vídeo pelas edições:", err);
  }
}

/* Guarda no catálogo o link do vídeo escolhido num carnaval, para a música
   chegar com o vídeo já ligado no carnaval seguinte. Selo de ano próprio
   (`anoVideo`), separado do de tom/cantor: trocar o tom em 2028 não pode
   bloquear o link colado em 2027, nem o contrário. Diferente do tom, aqui o
   campo em branco É decisão — só se esvazia por quem apagou o link de
   propósito, nunca por um formulário salvo vazio. */
async function registrarVideoNoCatalogo(nome, video, ano) {
  const limpo = (nome || "").trim();
  if (!limpo) return;
  // Catálogo que não carregou: gravar criaria uma entrada paralela sem anos,
  // e a música apareceria duas vezes. Mesmo cuidado de registrarNoCatalogo.
  if (repertorioHistoricoFalhou) return;
  const link = (video || "").trim();
  try {
    const reg = doCatalogo(limpo);
    if (reg) {
      const atual = await getDoc(P.musicaHistorica(reg.id));
      const dados = atual.exists() ? atual.data() : reg;
      if (ano < (Number(dados.anoVideo) || 0)) return;
      if ((dados.video || "") === link) return;
      await updateDoc(P.musicaHistorica(reg.id), { video: link, anoVideo: ano });
      reg.video = link; reg.anoVideo = ano;
    } else {
      const ref = await addDoc(P.repertorioHistorico(), { nome: limpo, anos: [], video: link, anoVideo: ano });
      if (repertorioHistorico) repertorioHistorico.push({ id: ref.id, nome: limpo, anos: [], video: link, anoVideo: ano });
    }
  } catch (err) {
    console.warn("catálogo de músicas (vídeo):", err);
  }
}

/* Guarda no catálogo o tom e o cantor(a) escolhidos num carnaval. Silencioso de
   propósito: é efeito colateral de salvar o repertório, não uma ação do admin —
   se falhar, o repertório do ano já está salvo e o catálogo tenta de novo na
   próxima edição. */
async function registrarNoCatalogo(nome, tom, cantor, ano, nomeAnterior) {
  const limpo = (nome || "").trim();
  if (!limpo) return;
  try {
    if (repertorioHistorico === null) await carregarRepertorioHistorico();
    // Se a leitura do catálogo falhou, o cache fica vazio e TODA música parece
    // inédita: gravar aqui criaria uma segunda entrada ao lado da verdadeira,
    // com `anos` zerado, e a música mais tocada do bloco passaria a dizer
    // "não aparece no histórico". Melhor não tocar no catálogo desta vez.
    if (repertorioHistoricoFalhou) return;
    const novoTom = (tom || "").trim(), novoCantor = (cantor || "").trim();
    // Renomear a música no repertório renomeia a entrada do catálogo, em vez de
    // criar uma segunda com o nome novo e abandonar a primeira com o tom certo.
    const anterior = (nomeAnterior || "").trim();
    const reg = doCatalogo(limpo)
      || (anterior && chaveMusica(anterior) !== chaveMusica(limpo) ? doCatalogo(anterior) : null);
    if (reg) {
      // Relê do banco antes de decidir: o cache local foi carregado quando a
      // tela abriu e pode estar velho — outro organizador pode ter escolhido o
      // tom num carnaval mais recente nesse meio-tempo, e a comparação contra
      // o cache deixaria o carnaval antigo sobrescrever a escolha nova.
      const atual = await getDoc(P.musicaHistorica(reg.id));
      const dados = atual.exists() ? atual.data() : reg;
      const anoGravado = Number(dados.anoTomCantor) || 0;
      // Carnaval mais antigo não desfaz decisão de carnaval mais novo.
      if (ano < anoGravado) return;
      // Campo em branco NÃO é decisão. O caminho normal de cadastrar uma música
      // deixa Tom e Cantor(a) vazios; tratar isso como escolha apagava do
      // catálogo o tom de anos de bloco e, como o selo de ano subia junto, a
      // trava de recência impedia o valor certo de voltar. Em branco, o que já
      // estava guardado é preservado.
      const tomFinal = novoTom || (dados.tom || "");
      const cantorFinal = novoCantor || (dados.cantor || "");
      const mudouNome = (dados.nome || "") !== limpo;
      if (!mudouNome && tomFinal === (dados.tom || "") && cantorFinal === (dados.cantor || "")) return;
      // O ano só é carimbado quando houve escolha de verdade: senão uma música
      // salva em branco em 2028 bloquearia a correção vinda de 2027.
      const carimbo = (novoTom || novoCantor) ? { anoTomCantor: ano } : {};
      await updateDoc(P.musicaHistorica(reg.id), { nome: limpo, tom: tomFinal, cantor: cantorFinal, ...carimbo });
      reg.nome = limpo; reg.tom = tomFinal; reg.cantor = cantorFinal;
      if (carimbo.anoTomCantor) reg.anoTomCantor = ano;
    } else {
      // Música que o bloco nunca tocou antes: entra no catálogo sem nenhum ano
      // marcado. `anos` vazio porque ela não tocou em nenhum carnaval ANTERIOR
      // ao site — o ano em que está entrando é contado pela própria edição.
      const ref = await addDoc(P.repertorioHistorico(), {
        nome: limpo, anos: [], tom: novoTom, cantor: novoCantor, anoTomCantor: ano,
      });
      if (repertorioHistorico) repertorioHistorico.push({ id: ref.id, nome: limpo, anos: [], tom: novoTom, cantor: novoCantor, anoTomCantor: ano });
    }
  } catch (err) {
    console.warn("catálogo de músicas:", err);
  }
}

/* Anos do arquivo, do mais recente para o mais antigo. */
/* Os anos do arquivo. Não é só a lista dos que têm música marcada: se fosse,
   um ano em que ninguém marcou nada não teria coluna nem opção no seletor —
   não haveria como registrar a primeira música dele. Pior, desmarcar a última
   música de um ano fazia a coluna desaparecer e o ano virava inalcançável pelo
   site. Por isso o intervalo é contínuo, do ano mais antigo do arquivo até o
   mais recente entre arquivo e carnavais do site. */
function anosDoRepertorioHistorico() {
  const anos = new Set();
  (repertorioHistorico || []).forEach(m => (m.anos || []).forEach(a => anos.add(String(a))));
  edicoesCache.forEach(e => { const a = String(e.ano || (e.id || "").split("-")[0]); if (/^\d{4}$/.test(a)) anos.add(a); });
  const numeros = [...anos].map(Number).filter(n => n >= 1900 && n <= 2999);
  if (!numeros.length) return [];
  const menor = Math.min(...numeros), maior = Math.max(...numeros);
  const todos = [];
  for (let a = maior; a >= menor; a--) todos.push(String(a));
  return todos;
}

/* Quantos anos (arquivo + carnavais do site) uma música já teve, e qual foi o
   mais recente. É o que transforma a planilha em ajuda na hora de montar o
   repertório do ano, em vez de tabela para consultar. */
/* Chave de comparação de nome de música. Uma só, usada em todo lugar que
   pergunta "é a mesma música?": sem isso, o botão Adicionar comparava sem
   .trim() enquanto a checagem do Salvar comparava com — dava para criar
   "Vem Ni Mim " ao lado de "Vem Ni Mim", a música aparecia duas vezes para o
   batuqueiro e o botão "Salvar todas as músicas" travava a tela inteira
   acusando nome repetido. */
function chaveMusica(nome) { return (nome || "").trim().toLowerCase(); }

function historicoDaMusica(nome) {
  const chave = chaveMusica(nome);
  if (!chave) return { anos: [], total: 0, ultimo: null };
  // Mesma razão de carnavaisAnterioresDaMusica: pode haver mais de uma entrada
  // com o mesmo nome, e os anos de todas contam.
  const anosArquivo = (repertorioHistorico || [])
    .filter(m => chaveMusica(m.nome) === chave)
    .flatMap(m => (m.anos || []).map(String));
  // os carnavais do site entram pelo ano da edição, para a conta ser uma só
  const anosDoSite = edicoesCache
    .filter(e => musicasDaEdicaoCache[e.id] && musicasDaEdicaoCache[e.id].has(chave))
    .map(e => String(e.ano || (e.id || "").split("-")[0]));
  const todos = [...new Set([...anosArquivo, ...anosDoSite])].sort((a, b) => b.localeCompare(a));
  return { anos: todos, total: todos.length, ultimo: todos[0] || null };
}

/* ------------------------------------------------------------
   Música nova no bloco
   ------------------------------------------------------------
   "Nova" é a música que a bateria nunca tocou ANTES deste carnaval — nem no
   arquivo dos anos anteriores ao site, nem num carnaval do site. O carnaval em
   contexto fica de fora da conta de propósito: a música está nele justamente
   porque alguém acabou de botar, e contá-la faria toda música deixar de ser
   nova no instante em que entra no repertório.

   O site calcula sozinho, mas quem manda é o admin: `novaManual` guarda a
   decisão dele (true, false) e, quando não existe, vale o automático. Existe
   caso que o site não tem como saber — a música tocada antes do arquivo
   começar, ou a que mudou de nome.
   ------------------------------------------------------------ */
function carnavaisAnterioresDaMusica(nome, eidAtual) {
  const chave = chaveMusica(nome);
  if (!chave) return [];
  // Junta TODAS as entradas com esse nome, não a primeira: a mesma coleção
  // guarda o arquivo (com anos) e o catálogo de tom/cantor (sem ano nenhum), e
  // pegar só a primeira fazia uma música do arquivo ser avaliada como nova
  // porque a entrada de catálogo apareceu antes na lista.
  const anosArquivo = (repertorioHistorico || [])
    .filter(m => chaveMusica(m.nome) === chave)
    .flatMap(m => (m.anos || []).map(String));
  const anosDoSite = edicoesCache
    .filter(e => e.id !== eidAtual && musicasDaEdicaoCache[e.id] && musicasDaEdicaoCache[e.id].has(chave))
    .map(e => String(e.ano || (e.id || "").split("-")[0]));
  return [...new Set([...anosArquivo, ...anosDoSite])].sort((a, b) => b.localeCompare(a));
}
/* Devolve o que mostrar e de onde veio a informação, para a tela poder dizer
   quando a avaliação é do site e quando foi o admin que decidiu. */
function situacaoDeNovidade(m, eidAtual) {
  const anos = carnavaisAnterioresDaMusica(m && m.nome, eidAtual || edicaoCtxId());
  const automatico = anos.length === 0;
  const manual = m && (m.novaManual === true || m.novaManual === false) ? m.novaManual : null;
  return {
    nova: manual === null ? automatico : manual,
    decididoPeloAdmin: manual !== null,
    anos,
  };
}
const ehMusicaNova = (m, eid) => situacaoDeNovidade(m, eid).nova;

/* Nomes das músicas de cada edição do site, para historicoDaMusica() não ter que
   ir ao banco a cada linha. Preenchido pelo listener de músicas da edição em
   contexto e pelo carregamento do histórico geral. Map de nome-normalizado para
   o nome como foi escrito, para a sugestão poder mostrar a grafia original. */
let musicasDaEdicaoCache = {};
let musicasDeOutrasEdicoesCarregando = false;
let musicasDeOutrasEdicoesFalhou = false;

/* O listener só traz as músicas da edição em contexto. Para a tela de repertório
   sugerir também o que tocou nos carnavais anteriores DO SITE (e não só no
   arquivo antigo), faltam as outras edições. São leituras pequenas — só a
   coleção de músicas de cada uma — e acontecem uma vez por sessão. */
async function carregarMusicasDasOutrasEdicoes() {
  const faltando = edicoesCache.filter(e => !musicasDaEdicaoCache[e.id]);
  if (!faltando.length || musicasDeOutrasEdicoesCarregando || musicasDeOutrasEdicoesFalhou) return false;
  musicasDeOutrasEdicoesCarregando = true;
  try {
    const snaps = await Promise.all(faltando.map(e => getDocs(P.musicas(e.id))));
    faltando.forEach((e, i) => {
      musicasDaEdicaoCache[e.id] = new Map(snaps[i].docs.filter(d => d.data().rascunho !== true).map(d => [chaveMusica(d.data().nome), d.data().nome]));
    });
  } catch (err) {
    // Sem a trava, o cache continuaria vazio, o render chamaria de novo e a tela
    // ficaria num laço de leituras que falham.
    musicasDeOutrasEdicoesFalhou = true;
    console.error("músicas de outras edições", err);
  }
  musicasDeOutrasEdicoesCarregando = false;
  return true;
}

/* Tudo que a bateria já tocou — arquivo antigo mais os carnavais do site —
   com em quantos anos e a vez mais recente. A mesma música é reconhecida de um
   ano para o outro pelo nome, que é o único identificador estável entre edições. */
function tudoQueJaTocou() {
  const nomes = new Map();
  (repertorioHistorico || []).forEach(m => {
    const chave = (m.nome || "").trim().toLowerCase();
    if (chave) nomes.set(chave, m.nome);
  });
  Object.values(musicasDaEdicaoCache).forEach(mapa => {
    if (!mapa || typeof mapa.forEach !== "function") return;
    mapa.forEach((nome, chave) => { if (chave && !nomes.has(chave)) nomes.set(chave, nome); });
  });
  return [...nomes.values()].map(nome => {
    const h = historicoDaMusica(nome);
    return { nome, total: h.total, ultimo: h.ultimo };
  });
}

/* Importa o arquivo de repertório que vem junto com o site. Passo único: se a
   coleção já tem música, recusa — rodar duas vezes duplicaria o histórico. */
async function importarRepertorioHistorico() {
  const botao = $("#btn-importar-repertorio");
  if (botao) { botao.disabled = true; botao.textContent = "Importando..."; }
  try {
    const jaTem = await getDocs(P.repertorioHistorico());
    // A trava olha só para quem tem ANO marcado. O catálogo de músicas também
    // mora nesta coleção: toda música cadastrada num carnaval do site entra
    // aqui para guardar tom e cantor(a), com `anos` vazio. Se a trava contasse
    // essas, bastaria cadastrar uma música antes da importação para bloquear a
    // importação da planilha de 2011 a 2026 para sempre.
    const comAnos = jaTem.docs.filter(d => ((d.data().anos || []).length > 0));
    // As que já existem só como catálogo (tom e cantor, sem ano) são
    // atualizadas pelo nome, em vez de viverem duas vezes na coleção.
    const existentesPorNome = new Map(jaTem.docs.map(d => [chaveMusica(d.data().nome), d.id]));
    const resp = await fetch("repertorio-historico.json");
    if (!resp.ok) throw new Error("arquivo repertorio-historico.json não encontrado junto do site");
    const dados = await resp.json();
    const musicas = (dados.musicas || []).filter(m => (m.nome || "").trim());
    if (!musicas.length) throw new Error("o arquivo não tem nenhuma música");

    // A trava antiga recusava assim que achasse UMA música com ano marcado, e
    // mandava apagar a coleção no Console para refazer. Duas coisas pioraram
    // isso: a gravação em blocos pode parar no meio (rede caindo), deixando a
    // importação pela metade e sem saída pelo site; e a mesma coleção passou a
    // guardar o catálogo de tom e cantor(a) do site, então apagá-la joga fora
    // dado que não está em mais lugar nenhum.
    // Como a gravação agora MESCLA por nome, repetir é seguro: o que falta
    // entra, o que já está é reescrito igual. Só recusa quando não falta nada.
    const jaTemPorNome = new Set(comAnos.map(d => chaveMusica(d.data().nome)));
    const faltando = musicas.filter(m => !jaTemPorNome.has(chaveMusica(m.nome)));
    if (!faltando.length) {
      alert(`O repertório histórico já está completo: as ${musicas.length} músicas da planilha estão no site.\n\nNão há o que importar.`);
      render();
      return;
    }
    if (comAnos.length && !confirm(`A planilha tem ${musicas.length} músicas e ${comAnos.length} já estão no site. Importar agora acrescenta as ${faltando.length} que faltam.\n\nAs que já existem são atualizadas pelo nome, sem duplicar e sem perder o tom e o cantor(a) guardados. Continuar?`)) {
      render();
      return;
    }

    const escritas = faltando.map(m => {
      const existente = existentesPorNome.get(chaveMusica(m.nome));
      return [
        existente ? P.musicaHistorica(existente) : doc(P.repertorioHistorico()),
        { nome: m.nome.trim(), anos: (m.anos || []).map(String) },
      ];
    });
    // mesclar: a música que já existia como catálogo mantém tom e cantor(a) e
    // só ganha os anos da planilha.
    await gravarEmBlocos(escritas, 400, true);
    repertorioHistorico = null;           // força reler na próxima consulta
    repertorioHistoricoCarregando = false;
    session.histGeral = null;             // o histórico geral precisa ser refeito
    showToast(`Repertório histórico importado: ${faltando.length} música${faltando.length === 1 ? "" : "s"}.`);
  } catch (err) {
    alert("Não foi possível importar o repertório histórico: " + (err && err.message ? err.message : err));
  }
  render();
}

async function carregarHistoricoGeral() {
  if (!fbUser || session.histGeralBusy) return;
  const uid = fbUser.uid;
  session.histGeralBusy = true;
  render();
  try {
    const eds = [...edicoesOrdenadas()].reverse(); // do carnaval mais antigo para o mais recente
    const porPessoa = {};
    const musicasPorNome = new Map();
    await carregarRepertorioHistorico();

    for (const ed of eds) {
      const [inscSnap, musSnap, ensSnap] = await Promise.all([
        getDocs(P.inscricoes(ed.id)),
        getDocs(P.musicas(ed.id)),
        getDocs(P.ensaios(ed.id)),
      ]);

      inscSnap.docs.forEach(d => {
        if (!porPessoa[d.id]) porPessoa[d.id] = {};
        porPessoa[d.id][ed.id] = d.data();
      });

      const ensaios = ensSnap.docs.map(d => d.data());
      musSnap.docs.forEach(d => {
        const m = d.data();
        if (m.rascunho === true) return; // rascunho não é repertório: fica fora do histórico
        // As músicas são documentos independentes em cada edição (a cópia de um
        // ano para o outro gera ids novos), então o nome é o que identifica a
        // mesma música ao longo dos carnavais.
        const chave = (m.nome || "").trim().toLowerCase();
        if (!chave) return;
        if (!musicasPorNome.has(chave)) musicasPorNome.set(chave, { nome: m.nome, tom: "", cantor: "", porEdicao: {} });
        const reg = musicasPorNome.get(chave);
        reg.nome = m.nome;
        if (m.tom) reg.tom = m.tom;
        if (m.cantor) reg.cantor = m.cantor;
        reg.porEdicao[ed.id] = { ensaios: ensaios.filter(e => (e.musicaIds || []).includes(d.id)).length };
      });
      musicasDaEdicaoCache[ed.id] = new Map(musSnap.docs.filter(d => d.data().rascunho !== true).map(d => [chaveMusica(d.data().nome), d.data().nome]));
    }

    // O arquivo entra na MESMA lista: uma música que tocou em 2014 e voltou em
    // 2027 é uma linha só, não duas. Quem só existe no arquivo entra aqui.
    (repertorioHistorico || []).forEach(mh => {
      const chave = (mh.nome || "").trim().toLowerCase();
      if (!chave) return;
      if (!musicasPorNome.has(chave)) musicasPorNome.set(chave, { nome: mh.nome, tom: "", cantor: "", porEdicao: {} });
      musicasPorNome.get(chave).anosArquivo = (mh.anos || []).map(String);
    });

    if (fbUser && fbUser.uid === uid) {
      session.histGeral = {
        edicoes: eds,
        anosArquivo: anosDoRepertorioHistorico(),
        porPessoa,
        musicas: [...musicasPorNome.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR", { sensitivity: "base" })),
      };
    }
  } catch (err) {
    console.error("histórico geral", err);
    if (fbUser && fbUser.uid === uid) {
      session.histGeral = null;
      showToast("Não foi possível carregar o histórico geral: " + friendlyFirestoreError(err));
    }
  }
  if (fbUser && fbUser.uid === uid) { session.histGeralBusy = false; render(); }
}

/* Recalcula os totais do rodapé a partir das linhas que estão visíveis, para que
   eles acompanhem o filtro sem precisar redesenhar a tela inteira. */
function atualizarRodapesHistorico() {
  const conta = (tbodyId, seletorRodape, seletorCelula) => {
    const linhas = [...document.querySelectorAll(`#${tbodyId} tr[data-hist-nome]`)].filter(tr => tr.style.display !== "none");
    document.querySelectorAll(seletorRodape).forEach(td => {
      const i = td.cellIndex;
      td.textContent = linhas.filter(tr => tr.cells[i] && tr.cells[i].querySelector(seletorCelula)).length;
    });
  };
  conta("hist-pessoas-tbody", ".hist-rodape-pessoas", ".badge-good");   // quem tocou
  conta("hist-musicas-tbody", ".hist-rodape-musicas", ".badge");        // esteve no repertório
}

function viewAdminHistorico() {
  const u = perfilMesclado();
  const dados = session.histGeral;
  const termo = (session.histFiltro || "").trim().toLowerCase();

  if (session.histGeralBusy || !dados) {
    // Sem o botão aqui, uma falha de rede deixava a tela girando para sempre: o
    // toast de erro sumia em segundos e o "Atualizar" só existia no caminho de
    // sucesso, então não havia como tentar de novo sem sair da tela.
    return `
    ${headerBar(u)}
    <div class="wrap">
      <p><button class="link-btn" id="btn-back-admin8">← Voltar para o painel admin</button></p>
      <div class="card"><h2>Histórico geral</h2>
        ${session.histGeralBusy
          ? viewLoading("Juntando os dados de todos os carnavais...")
          : `<p class="hint">Não foi possível carregar o histórico agora.</p>
             <button class="btn-secondary btn-sm" id="btn-recarregar-historico">Tentar de novo</button>`}
      </div>
    </div>`;
  }

  const eds = dados.edicoes;
  const anosArquivo = dados.anosArquivo || [];
  const pessoas = [...pessoasCache].sort((a, b) => fullName(a).localeCompare(fullName(b), "pt-BR", { sensitivity: "base" }));
  const pessoasFiltradas = termo ? pessoas.filter(p => textoBusca(p).includes(termo)) : pessoas;
  const musicasFiltradas = termo ? dados.musicas.filter(m => m.nome.toLowerCase().includes(termo)) : dados.musicas;

  // Três estados, não dois: "Sim", "Não" e quem nunca respondeu. Tratar o
  // silêncio como "Não tocou" afirmava, no histórico, algo que ninguém disse —
  // e nas telas da edição essa mesma pessoa conta como quem vai desfilar.
  const tocou = (uid, edId) => {
    const reg = dados.porPessoa[uid] && dados.porPessoa[uid][edId];
    return !!(reg && respostaVaiTocar(reg) === "Sim");
  };

  return `
  ${headerBar(u)}
  <div class="wrap">
    <p><button class="link-btn" id="btn-back-admin8">← Voltar para o painel admin</button></p>

    <div class="card">
      <div class="card-head">
        <div>
          <h2>Histórico geral</h2>
          <p class="card-sub" style="margin-bottom:0">Todos os carnavais lado a lado — quem tocou em cada um e quais músicas fizeram parte de cada repertório. Independe da edição que você está visualizando no painel.</p>
        </div>
        <button class="btn-secondary btn-sm" id="btn-recarregar-historico">Atualizar</button>
      </div>
      <div class="filter-row">
        <div style="flex:1;">
          <label>Buscar por nome (pessoa ou música)</label>
          <input type="text" id="hist-filtro" value="${esc(session.histFiltro)}" placeholder="Digite para filtrar as duas tabelas">
        </div>
      </div>
    </div>

    ${eds.length === 0 ? `<div class="card"><div class="hint">Nenhuma edição cadastrada ainda.</div></div>` : `

    <div class="card">
      <h2>Batuqueiros por carnaval</h2>
      <p class="card-sub">Todo mundo que já teve cadastro no site, tenha participado de um carnaval ou de todos. Quando a pessoa tocou, a célula mostra a posição dela naquele ano.</p>
      <div class="table-scroll">
        <table id="hist-pessoas-table">
          <thead><tr>
            <th>Batuqueiro</th>
            ${eds.map(e => `<th>${esc(edicaoLabel(e))}${e.dataDoCarnaval ? `<br><span class="muted-sm">${dateBR(e.dataDoCarnaval)}</span>` : ""}</th>`).join("")}
            <th>Carnavais</th>
          </tr></thead>
          <tbody id="hist-pessoas-tbody">
            ${pessoasFiltradas.map(p => {
              const total = eds.filter(e => tocou(p.id, e.id)).length;
              return `<tr data-hist-nome="${esc(textoBusca(p))}">
                <td class="name-cell">${nomeComApelido(p)}</td>
                ${eds.map(e => {
                  const reg = dados.porPessoa[p.id] && dados.porPessoa[p.id][e.id];
                  if (!reg) return `<td><span class="hint">—</span></td>`;
                  if (respostaVaiTocar(reg) === "") return `<td><span class="badge badge-warning" title="Essa pessoa estava inscrita, mas nunca respondeu se ia tocar">Não respondeu</span></td>`;
    if (respostaVaiTocar(reg) === "Sim") return `<td><span class="badge badge-good">${esc(reg.posicao) || "Tocou"}</span></td>`;
                  return `<td><span class="badge badge-warning">Não tocou</span></td>`;
                }).join("")}
                <td class="hist-total-pessoa">${total}</td>
              </tr>`;
            }).join("") || `<tr><td colspan="${2 + eds.length}" class="hint">Ninguém encontrado com esse filtro.</td></tr>`}
          </tbody>
          <tfoot>
            <tr class="presenca-total-row">
              <td class="name-cell">Total que tocou</td>
              ${eds.map(e => `<td class="hist-rodape-pessoas">${pessoasFiltradas.filter(p => tocou(p.id, e.id)).length}</td>`).join("")}
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div class="legend">
        <span><i style="background:var(--good)"></i>Tocou (mostra a posição)</span>
        <span><i style="background:var(--warning)"></i>Inscrito, mas não tocou</span>
        <span><i style="background:var(--gridline)"></i>Sem inscrição naquele carnaval</span>
      </div>
    </div>

    <div class="card">
      <h2>Músicas por carnaval</h2>
      <p class="card-sub">Todo o repertório, dos carnavais do site e dos anos anteriores a ele. Nos carnavais do site a célula mostra em quantos ensaios a música foi tocada; nos anos de arquivo, só que ela tocou — a planilha antiga não registrava ensaio.</p>
      <div class="table-scroll">
        <table id="hist-musicas-table">
          <thead><tr>
            <th>Música</th><th>Tom</th><th>Cantor(a)</th>
            ${eds.map(e => `<th>${esc(edicaoLabel(e))}</th>`).join("")}
            ${anosArquivo.map(a => `<th>${esc(a)}</th>`).join("")}
            <th>Anos</th>
          </tr></thead>
          <tbody id="hist-musicas-tbody">
            ${musicasFiltradas.map(m => {
              const doArquivo = (m.anosArquivo || []).map(String);
              // Contar sem juntar dava número diferente do que a tela de
              // Repertório mostra para a mesma música: um carnaval do site cujo
              // ano também está no arquivo era contado duas vezes.
              const anosDaMusica = new Set(doArquivo);
              eds.filter(e => m.porEdicao[e.id]).forEach(e => anosDaMusica.add(String(e.ano || (e.id || "").split("-")[0])));
              const total = anosDaMusica.size;
              return `<tr data-hist-nome="${esc(m.nome.toLowerCase())}">
                <td class="name-cell">${esc(m.nome)}</td>
                <td>${esc(m.tom) || "—"}</td>
                <td>${esc(m.cantor) || "—"}</td>
                ${eds.map(e => {
                  const reg = m.porEdicao[e.id];
                  if (!reg) return `<td><span class="hint">—</span></td>`;
                  if (reg.ensaios > 0) return `<td><span class="badge badge-good">${reg.ensaios} ensaio${reg.ensaios === 1 ? "" : "s"}</span></td>`;
                  return `<td><span class="badge badge-warning">No repertório</span></td>`;
                }).join("")}
                ${anosArquivo.map(a => doArquivo.includes(a)
                  ? `<td><span class="badge badge-isenta">Tocou</span></td>`
                  : `<td><span class="hint">—</span></td>`).join("")}
                <td class="hist-total-musica">${total}</td>
              </tr>`;
            }).join("") || `<tr><td colspan="${4 + eds.length + anosArquivo.length}" class="hint">Nenhuma música encontrada com esse filtro.</td></tr>`}
          </tbody>
          <tfoot>
            <tr class="presenca-total-row">
              <td class="name-cell">Total no repertório</td>
              <td></td><td></td>
              ${eds.map(e => `<td class="hist-rodape-musicas">${musicasFiltradas.filter(m => !!m.porEdicao[e.id]).length}</td>`).join("")}
              ${anosArquivo.map(a => `<td class="hist-rodape-musicas">${musicasFiltradas.filter(m => (m.anosArquivo || []).includes(a)).length}</td>`).join("")}
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div class="legend">
        <span><i style="background:var(--good)"></i>Ensaiada (mostra em quantos ensaios)</span>
        <span><i style="background:var(--warning)"></i>No repertório, mas não ensaiada</span>
        <span><i style="background:var(--gridline)"></i>Fora do repertório daquele carnaval</span>
        <span><i style="background:var(--brand-fire)"></i>Anos de arquivo, anteriores ao site</span>
      </div>
    </div>`}
  </div>`;
}

/* ============================================================
   VIEW: ADMIN — ensaios
   ============================================================ */
function viewAdminEnsaios() {
  const u = perfilMesclado();
  const ed = edicaoCtx();
  const editavel = edicaoEditavel(ed);
  const hoje = hojeISO();
  const totalPessoas = vaoTocarNaEdicao().length;
  return `
  ${headerBar(u)}
  <div class="wrap">
    <p><button class="link-btn" id="btn-back-admin4">← Voltar para o painel admin</button></p>
    ${bannerEdicao(ed)}
    <div class="card">
      <h2>Ensaios — ${esc(edicaoLabel(ed))}</h2>
      <p class="card-sub">Edite a data, veja quantas pessoas foram em cada ensaio, registre as músicas ensaiadas e adicione novas datas</p>
      <p class="hint" style="margin-bottom:12px;">A data grava sozinha assim que você troca — não há botão de salvar. Os batuqueiros passam a ver a data nova na mesma hora, sem precisar recarregar o site.</p>
      <div class="table-scroll">
        <table>
          <thead><tr><th>Data</th><th>Situação</th><th>Presença</th><th>Músicas ensaiadas</th><th></th></tr></thead>
          <tbody>
            ${ensaiosCache.length === 0 ? `<tr><td colspan="5" class="hint">Nenhum ensaio cadastrado.</td></tr>` : ensaiosCache.map(e => {
              const realizado = e.data <= hoje;
              // Sobre a MESMA lista do denominador (quem vai tocar). Contando
              // inscricoesCache, uma marca de presença de quem depois avisou que
              // não vai tocar continuava somando e a tela mostrava "10/9".
              const presentes = vaoTocarNaEdicao().filter(p => presencasCache[p.id] && presencasCache[p.id][e.id]).length;
              const musicaIds = e.musicaIds || [];
              const nomesMusicas = musicaIds.map(musicaResumo).filter(Boolean);
              const aberto = session.ensaioMusicasAberto === e.id;
              const draftIds = aberto ? (session.ensaioMusicasDraft || []) : musicaIds;
              return `<tr>
                <td><input type="date" class="ensaio-data-input" data-ensaio-id="${e.id}" value="${esc(e.data)}" ${editavel ? "" : "disabled"}></td>
                <td><span class="badge ${realizado ? "badge-good" : "badge-warning"}">${realizado ? "Realizado" : "Agendado"}</span></td>
                <td>${presentes}/${totalPessoas} presentes</td>
                <td>
                  <div>${nomesMusicas.length ? esc(nomesMusicas.join(", ")) : '<span class="hint">Nenhuma</span>'}</div>
                  ${editavel ? `<button class="btn-ghost btn-sm" style="margin-top:4px;" data-toggle-musicas-ensaio="${e.id}">${aberto ? "Fechar" : "Editar músicas"}</button>` : ""}
                </td>
                <td class="row-actions">
                  ${editavel ? `
                  <button class="btn-ghost btn-sm" data-remove-ensaio="${e.id}">Remover</button>` : `<span class="muted-sm">só leitura</span>`}
                </td>
              </tr>
              ${aberto ? `<tr><td colspan="5">
                <div class="add-pay-form open">
                  <p class="card-sub" style="margin:0 0 10px;">Marque as músicas ensaiadas em ${dateBR(e.data)}:</p>
                  ${musicasPublicadas().length === 0 ? `<p class="hint">${musicasEmRascunho().length ? "As músicas deste carnaval ainda estão em rascunho. Publique no repertório (painel admin → Repertório / músicas) para poder marcá-las nos ensaios." : "Nenhuma música cadastrada ainda. Cadastre no repertório (painel admin → Repertório / músicas)."}</p>` : `
                  <div style="display:flex; flex-direction:column; gap:8px;">
                    ${SETS_DO_CARNAVAL.map(st => musicasDoSet(musicasPublicadas(), st).map((m, i) => `
                      ${i === 0 ? `<div class="hint" style="margin-top:6px;"><b>Set ${st}</b></div>` : ""}
                      <label style="display:flex; align-items:center; gap:6px; font-weight:400; font-size:13.5px;">
                        <input type="checkbox" class="musica-ensaio-check" data-musica-id="${m.id}" ${draftIds.includes(m.id) ? "checked" : ""} style="width:auto;"> ${i + 1}. ${esc(m.nome)}${(m.tom || m.cantor) ? ` <span class="hint">${esc([m.tom, m.cantor].filter(Boolean).join(" · "))}</span>` : ""}
                      </label>`).join("")).join("")}
                  </div>`}
                  <div style="display:flex; gap:8px; margin-top:14px;">
                    <button class="btn-primary btn-sm" data-save-musicas-ensaio="${e.id}">Salvar músicas deste ensaio</button>
                    <button class="btn-ghost btn-sm" data-cancel-musicas-ensaio="1">Cancelar</button>
                  </div>
                </div>
              </td></tr>` : ""}`;
            }).join("")}
          </tbody>
        </table>
      </div>
      ${editavel ? `
      <div style="display:flex; gap:8px; margin-top:14px;">
        <input type="date" id="new-ensaio-data" style="flex:1">
        <button class="btn-primary btn-sm" id="btn-add-ensaio">Adicionar ensaio</button>
      </div>` : ""}
    </div>
  </div>`;
}

/* ============================================================
   VIEW: ADMIN — relatório
   ============================================================ */
function viewAdminRelatorio() {
  const u = perfilMesclado();
  const ed = edicaoCtx();
  const todos = vaoTocarNaEdicao();
  // Quem não vai tocar não é cobrado — mas se já tinha pago, esse dinheiro está
  // no caixa e alguém precisa decidir se devolve ou credita. Some da lista de
  // cobrança e reaparece embaixo, só quem tem valor pago.
  const aDevolver = naoVaoTocarNaEdicao().filter(p => totalPago(p) > 0);
  // Quem não escolheu plano não entra na soma de saldo: não dá para saber quanto
  // deve, e somar zero faria o rodapé dizer que não falta entrar nada.
  const faixasPago = faixasDeValor(todos.map(totalPago));
  const faixasSaldo = faixasDeValor(todos.map(saldoEmAberto));
  const chaveDaFaixa = (valor, faixas) => {
    if (valor === null || valor === undefined) return "";
    if (valor === 0) return "zero";
    const f = faixas.find(x => valor > x.min && valor <= x.max);
    return f ? f.chave : "";
  };
  const filtrosRel = [
    { chave: "relatorioFiltroStatus", campos: p => paymentStatus(p).label },
    { chave: "relatorioFiltroPosicao", campos: p => (p.posicao || "").trim() || SEM_POSICAO },
    { chave: "relatorioFiltroPago", campos: p => chaveDaFaixa(totalPago(p), faixasPago) },
    { chave: "relatorioFiltroSaldo", campos: p => chaveDaFaixa(saldoEmAberto(p), faixasSaldo) },
  ];
  const opcoesRel = (chave, rotuloDe, ordenador) => {
    const alvo = filtrosRel.find(f => f.chave === chave);
    limparFiltroInvalido(chave, valoresExistentes(todos, alvo.campos));
    const base = todos.filter(p => filtrosRel.every(f => f.chave === chave || passaNoFiltro(f.chave, f.campos(p))));
    const lista = opcoesEncadeadas(todos, filtrosRel, chave)
      .map(v => ({ valor: v, rotulo: rotuloDe(v), qtd: base.filter(p => alvo.campos(p) === v).length }));
    return ordenador ? lista.sort(ordenador) : lista.sort((a, b) => a.rotulo.localeCompare(b.rotulo, "pt-BR", { sensitivity: "base" }));
  };
  const rotuloDaFaixaPorChave = (chave, faixas, rotuloZero) => {
    if (chave === "zero") return rotuloZero;
    const f = faixas.find(x => x.chave === chave);
    return f ? rotuloDaFaixa(f) : chave;
  };
  const ordemDeFaixa = (a, b) => (a.valor === "zero" ? -1 : b.valor === "zero" ? 1 : Number(a.valor.split("-")[0]) - Number(b.valor.split("-")[0]));
  const opcStatus = opcoesRel("relatorioFiltroStatus", v => v, (a, b) => STATUS_ORDEM.indexOf(a.valor) - STATUS_ORDEM.indexOf(b.valor));
  const opcPosicao = opcoesRel("relatorioFiltroPosicao", rotuloDaPosicao);
  const opcPago = opcoesRel("relatorioFiltroPago", v => rotuloDaFaixaPorChave(v, faixasPago, "Não pagou nada"), ordemDeFaixa);
  const opcSaldo = opcoesRel("relatorioFiltroSaldo", v => rotuloDaFaixaPorChave(v, faixasSaldo, "Não deve nada"), ordemDeFaixa);
  const filtrados = todos.filter(p => filtrosRel.every(f => passaNoFiltro(f.chave, f.campos(p))));
  const semSaldoConhecido = filtrados.filter(p => saldoEmAberto(p) === null).length;
  return `
  ${headerBar(u)}
  <div class="wrap">
    <p><button class="link-btn" id="btn-back-admin5">← Voltar para o painel admin</button></p>
    ${bannerEdicao(ed)}
    <div class="card">
      <div class="card-head">
        <div>
          <h2>Relatório geral de pagamentos — ${esc(edicaoLabel(ed))}</h2>
          <p class="card-sub" style="margin-bottom:0">Visão completa — só o organizador vê os pagamentos de todos</p>
        </div>
        <button class="btn-secondary btn-sm" id="btn-exportar-relatorio" title="Baixa três abas: lançamento a lançamento, a situação de cada pessoa e um resumo em fórmulas. O filtro da tela não muda a planilha.">Baixar Excel (.xlsx)</button>
      </div>
      <div class="filter-row">
        ${filtroMulti("relatorioFiltroStatus", "Status", opcStatus, "Todos os status")}
        ${filtroMulti("relatorioFiltroPosicao", "Posição", opcPosicao, "Todas as posições")}
        ${filtroMulti("relatorioFiltroPago", "Pago", opcPago, "Qualquer valor")}
        ${filtroMulti("relatorioFiltroSaldo", "Saldo", opcSaldo, "Qualquer valor")}
        ${filtrosRel.some(f => filtroAtivo(f.chave)) ? `<div class="multi"><label>&nbsp;</label><button class="btn-ghost btn-sm" id="relatorio-limpar-filtros">Limpar filtros</button></div>` : ""}
      </div>
      <div class="table-scroll">
        <table>
          <thead><tr><th>Nome</th><th>Posição</th><th>Forma pagto</th><th>Pago</th><th>Devido</th><th>Saldo</th><th>Status</th></tr></thead>
          <tbody>
            ${filtrados.map(p => {
              const status = paymentStatus(p);
              // Coluna "Pago" preenchida mesmo para isentos: alguém pode ter pago
              // antes de ficar isento (por exemplo, avisou depois que não vai
              // tocar), e esse dinheiro não pode sumir do relatório.
              if (isIsento(p)) return `<tr><td class="name-cell">${esc(fullName(p))}</td><td>${esc(p.posicao)}</td><td>—</td><td>${totalPago(p) > 0 ? currency(totalPago(p)) : "—"}</td><td>Isenta</td><td>—</td><td><span class="badge ${status.cls}">${status.label}</span></td></tr>`;
              if (!planoValido(p.formaPagamento)) return `<tr><td class="name-cell">${esc(fullName(p))}</td><td>${esc(p.posicao)}</td><td colspan="4">Ainda não escolheu a forma de pagamento</td><td><span class="badge ${status.cls}">${status.label}</span></td></tr>`;
              const pago = totalPago(p), meta = totalDevido(p);
              return `<tr>
                <td class="name-cell">${esc(fullName(p))}</td>
                <td>${esc(p.posicao)}</td>
                <td>${PLANOS[p.formaPagamento].label}</td>
                <td>${currency(pago)}</td>
                <td>${currency(meta)}</td>
                <td>${currency(Math.max(0, meta - pago))}</td>
                <td><span class="badge ${status.cls}">${status.label}</span></td>
              </tr>`;
            }).join("") || '<tr><td colspan="7" class="hint">Ninguém encontrado com esses filtros.</td></tr>'}
          </tbody>
          <tfoot>
            <tr>
              <th>${filtrados.length} pessoa${filtrados.length === 1 ? "" : "s"}</th>
              <th></th><th></th>
              <th>${currency(filtrados.reduce((soma, p) => soma + totalPago(p), 0))}</th>
              <th></th>
              <th>${currency(filtrados.reduce((soma, p) => soma + (saldoEmAberto(p) || 0), 0))}${semSaldoConhecido ? `<div class="hint" style="font-weight:400">+ ${semSaldoConhecido} sem plano escolhido</div>` : ""}</th>
              <th></th>
            </tr>
          </tfoot>
        </table>
      </div>
      <p class="hint" style="margin-top:10px;">A lista traz só quem vai desfilar. Quem avisou que não vai tocar está isento e não é cobrado. O rodapé soma o que está na tela, então acompanha os filtros.</p>
      <p class="hint">Quem ainda não escolheu a forma de pagamento não tem saldo definido — essas pessoas só aparecem com o filtro de Saldo em "Qualquer valor".</p>
    </div>

    ${aDevolver.length > 0 ? `
    <div class="card">
      <div class="card-head">
        <div>
          <h2>Pagaram, mas não vão tocar</h2>
          <p class="card-sub" style="margin-bottom:0">${aDevolver.length} pessoa${aDevolver.length === 1 ? "" : "s"} registrou pagamento antes de avisar que não vai desfilar. O dinheiro está no caixa e precisa ser devolvido ou virar crédito para o próximo carnaval — o site não decide isso por você.</p>
        </div>
      </div>
      <div class="table-scroll">
        <table>
          <thead><tr><th>Nome</th><th>Valor pago</th></tr></thead>
          <tbody>
            ${aDevolver.map(p => `<tr><td class="name-cell">${esc(fullName(p))}</td><td>${currency(totalPago(p))}</td></tr>`).join("")}
            <tr><td><b>Total</b></td><td><b>${currency(aDevolver.reduce((soma, p) => soma + totalPago(p), 0))}</b></td></tr>
          </tbody>
        </table>
      </div>
    </div>` : ""}
  </div>`;
}

/* ============================================================
   VIEW: ADMIN — preços
   ============================================================ */
function viewAdminPrecos() {
  const u = perfilMesclado();
  const ed = edicaoCtx();
  const editavel = edicaoEditavel(ed);
  const precos = precosCache || DEFAULT_PRECOS;
  return `
  ${headerBar(u)}
  <div class="wrap">
    <p><button class="link-btn" id="btn-back-admin3">← Voltar para o painel admin</button></p>
    ${bannerEdicao(ed)}
    <div class="card">
      <h2>Valores e datas-limite da anuidade — ${esc(edicaoLabel(ed))}</h2>
      <p class="card-sub">Preço total e prazo de cada parcela, conforme a forma de pagamento. Valem só para este carnaval.</p>
      <div class="field">
        <label>Chave Pix para receber a anuidade</label>
        <input type="text" id="admin-chave-pix" value="${esc(precos.chavePix)}" placeholder="e-mail, telefone, CPF/CNPJ ou chave aleatória" ${editavel ? "" : "disabled"}>
        <p class="hint">Aparece na área de pagamento de cada batuqueiro, com um botão de copiar. Deixe em branco para não mostrar nada.</p>
      </div>
      ${Object.keys(PLANOS).map(k => pricingPlanFieldset(k, precos, editavel)).join("")}
      ${editavel ? `<button class="btn-primary btn-sm" id="btn-save-precos" data-precos-vistos="${esc(assinaturaDosPrecos(precosCache))}">Salvar valores e prazos</button>` : `<p class="hint">Edição encerrada — os valores ficam como registro histórico.</p>`}
    </div>
  </div>`;
}

/* Assinatura do que a tela de valores está mostrando. Comparada no momento de
   salvar: a foto dos formulários repõe nos campos o valor com que a tela foi
   desenhada, então uma alteração feita por outro organizador fica invisível
   aqui — e "Salvar valores e prazos" gravaria o valor velho por cima do novo,
   mudando a anuidade da bateria inteira sem ninguém pedir. */
function assinaturaDosPrecos(p) {
  const base = p || {};
  return JSON.stringify([
    (base.chavePix || ""),
    ...Object.keys(PLANOS).map(k => [numero(base[k] && base[k].valor), ((base[k] && base[k].prazos) || []).join("|")]),
  ]);
}

function pricingPlanFieldset(planoKey, precos, editavel = true) {
  const plano = PLANOS[planoKey];
  // Tolera um documento de preços incompleto (por exemplo vindo da importação):
  // sem isso, a tela inteira ficava em branco por causa de um campo faltando.
  const base = (precos && precos[planoKey]) || DEFAULT_PRECOS[planoKey];
  const cfg = { valor: base.valor, prazos: Array.isArray(base.prazos) ? base.prazos : [] };
  while (cfg.prazos.length < plano.parcelas) cfg.prazos.push("");
  const dis = editavel ? "" : "disabled";
  return `
    <div style="border:1px solid var(--gridline); border-radius:10px; padding:12px; margin-bottom:12px;">
      <div style="font-weight:700; font-size:13.5px; margin-bottom:8px;">${plano.label}</div>
      <div class="field"><label>Valor total (R$)</label><input type="number" id="admin-preco-${planoKey}" value="${esc(cfg.valor)}" min="1" step="0.01" ${dis}></div>
      <div class="${plano.parcelas > 1 ? "grid-" + plano.parcelas : ""}">
        ${cfg.prazos.map((d, i) => `<div class="field"><label>${plano.parcelas > 1 ? `Parcela ${i + 1} — ` : ""}Data-limite</label><input type="date" id="admin-prazo-${planoKey}-${i}" value="${esc(d || "")}" ${dis}></div>`).join("")}
      </div>
    </div>`;
}

/* ============================================================
   VIEW: ADMIN — posições
   ============================================================ */
function viewAdminPosicoes() {
  const u = perfilMesclado();
  const ed = edicaoCtx();
  const editavel = edicaoEditavel(ed);
  // O rascunho local (session.posicoesDraft) é a fonte da verdade enquanto essa
  // tela está aberta — assim, edições digitadas não se perdem se um re-render
  // acontecer por outro motivo (ex: alguém mais mexendo em outra parte do
  // sistema em tempo real). Só é recriado a partir do servidor quando ainda
  // não existe (entrada na tela) ou depois de salvar/adicionar/remover.
  // O rascunho só pode ser montado DEPOIS que o cache respondeu. Montá-lo de um
  // cache ainda vazio (logo depois de trocar de edição, por exemplo) o
  // congelava vazio para sempre — [] é truthy —, a tela dizia "nenhuma posição"
  // numa edição que tem 17, e o admin recadastraria tudo por cima, duplicando.
  if (!session.posicoesDraft && edicaoCarregou.posicoes) {
    session.posicoesDraft = ordenarPosicoesAlfabetica(posicoesCache.map(p => ({
      id: p.id, nome: p.nome, isenta: !!p.isenta,
      // Posição cadastrada antes desta marcação existir chega aqui já com o
      // valor que a tela está usando, não em branco: assim o que o admin vê na
      // caixinha é o que a tabela de presença está fazendo.
      percussao: ehNaipeDePercussao(p.nome),
    })));
  }
  const draft = session.posicoesDraft || [];
  return `
  ${headerBar(u)}
  <div class="wrap">
    <p><button class="link-btn" id="btn-back-admin">← Voltar para o painel admin</button></p>
    ${bannerEdicao(ed)}
    <div class="card">
      <h2>Posições / instrumentos — ${esc(edicaoLabel(ed))}</h2>
      <p class="card-sub">Adicione, edite, diga se a posição é isenta de anuidade automaticamente e se ela toca percussão (é o que separa as duas tabelas de presença por naipe) — em ordem alfabética. Valem só para este carnaval. Depois de editar, clique em "Salvar todas as posições" uma única vez.</p>
      ${draft.map(p => `
        <div class="list-row">
          <input type="text" class="pos-name-input" data-pos-id="${p.id}" value="${esc(p.nome)}" style="flex:1; max-width:220px;" ${editavel ? "" : "disabled"}>
          <label style="display:flex; align-items:center; gap:6px; font-weight:400; font-size:12.5px; white-space:nowrap;">
            <input type="checkbox" class="pos-isenta-input" data-pos-id="${p.id}" ${p.isenta ? "checked" : ""} style="width:auto;" ${editavel ? "" : "disabled"}> Isenta automaticamente
          </label>
          <label style="display:flex; align-items:center; gap:6px; font-weight:400; font-size:12.5px; white-space:nowrap;" title="Desmarcado, a posição vai para a tabela de apoio, voz e outras funções">
            <input type="checkbox" class="pos-percussao-input" data-pos-id="${p.id}" ${p.percussao ? "checked" : ""} style="width:auto;" ${editavel ? "" : "disabled"}> Toca percussão
          </label>
          ${editavel ? `<button class="btn-ghost btn-sm" data-remove-posicao="${p.id}">Remover</button>` : ""}
        </div>`).join("")}
      ${editavel ? `
      <div style="display:flex; gap:8px; margin-top:14px; align-items:center; flex-wrap:wrap;">
        <input type="text" id="new-posicao-nome" placeholder="Nova posição/instrumento" style="flex:1; min-width:180px;">
        <label style="display:flex; align-items:center; gap:6px; font-size:12.5px; white-space:nowrap;"><input type="checkbox" id="new-posicao-isenta" style="width:auto;"> Isenta</label>
        <label style="display:flex; align-items:center; gap:6px; font-size:12.5px; white-space:nowrap;"><input type="checkbox" id="new-posicao-percussao" checked style="width:auto;"> Toca percussão</label>
        <button class="btn-secondary btn-sm" id="btn-add-posicao">Adicionar</button>
      </div>
      <button class="btn-primary btn-sm" id="btn-save-all-posicoes" style="margin-top:16px;">Salvar todas as posições</button>
      <p class="hint" style="margin-top:10px">"Outro" continua disponível no formulário de cadastro e nunca é isento automaticamente — só por isenção individual.</p>` : `<p class="hint" style="margin-top:10px">Edição encerrada — as posições ficam como registro histórico.</p>`}
    </div>
  </div>`;
}

/* Valores únicos já usados em Tom/Cantor entre as músicas do rascunho atual —
   viram as opções sugeridas (<datalist>) nos campos livres de tom e cantor,
   para reaproveitar nomes já digitados sem impedir digitar um novo. */
function valoresUnicosOrdenados(lista, campo) {
  return [...new Set(lista.map(m => (m[campo] || "").trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "pt-BR", { sensitivity: "base" }));
}

/* ============================================================
   VIEW: ADMIN — músicas
   ============================================================ */
function viewAdminMusicas() {
  const u = perfilMesclado();
  const ed = edicaoCtx();
  const editavel = edicaoEditavel(ed);
  // Mesmo padrão de rascunho local usado nas posições: evita perder edições
  // digitadas se a tela for redesenhada por outro motivo antes de salvar.
  // Mesmo cuidado das posições: só monta o rascunho depois que o cache respondeu.
  /* `base` guarda os valores com que a linha foi desenhada. É o que permite
     saber, campo a campo, se o texto que está na tela foi digitado por quem
     está aqui ou se é só o espelho do banco. */
  const linhaDeMusica = m => ({
    id: m.id, nome: m.nome, tom: m.tom || "", cantor: m.cantor || "",
    video: (m.video || "").trim(),
    rascunho: ehRascunho(m), set: setDaMusica(m), ordem: m.ordem,
    novaManual: m.novaManual === true || m.novaManual === false ? m.novaManual : null,
    base: { nome: m.nome, tom: m.tom || "", cantor: m.cantor || "" },
  });
  if (!session.musicasDraft && edicaoCarregou.musicas) {
    session.musicasDraft = ordenarRepertorio(musicasCache.map(linhaDeMusica));
  } else if (session.musicasDraft && edicaoCarregou.musicas) {
    // O rascunho é montado uma vez e preservado para não apagar o que está
    // sendo digitado, mas não pode ficar cego para o que chega depois.
    //
    // Acrescenta as músicas que chegaram, tira as que sumiram e, nas que
    // continuam, atualiza:
    //   - set, ordem e rascunho SEMPRE, porque esses três nunca são digitados:
    //     mudam por botão que grava na hora. Mantê-los velhos fazia a tela
    //     mostrar uma ordem e o banco ter outra, e o próximo arrastar gravava
    //     numeração com buraco por cima do que o outro organizador tinha feito.
    //   - nome, tom e cantor(a) só quando o campo NÃO foi editado aqui. Sem
    //     isso, salvar devolvia ao banco o texto velho da minha tela, desfazendo
    //     em silêncio a correção que outra pessoa tinha acabado de fazer.
    const noDraft = new Set(session.musicasDraft.map(m => m.id));
    const noCache = new Map(musicasCache.map(m => [m.id, m]));
    const chegaram = musicasCache.filter(m => !noDraft.has(m.id)).map(linhaDeMusica);
    const sumiram = session.musicasDraft.some(m => !noCache.has(m.id));
    let mudouAlgumaLinha = false;
    session.musicasDraft.forEach(row => {
      const atual = noCache.get(row.id);
      if (!atual) return;
      const novoSet = setDaMusica(atual), novoRascunho = ehRascunho(atual);
      const novaManualAtual = atual.novaManual === true || atual.novaManual === false ? atual.novaManual : null;
      const novoVideo = (atual.video || "").trim();
      if (row.set !== novoSet || row.ordem !== atual.ordem || row.rascunho !== novoRascunho
          || row.novaManual !== novaManualAtual || row.video !== novoVideo) {
        row.set = novoSet; row.ordem = atual.ordem; row.rascunho = novoRascunho;
        row.novaManual = novaManualAtual; row.video = novoVideo;
        mudouAlgumaLinha = true;
      }
      const base = row.base || (row.base = { nome: row.nome, tom: row.tom, cantor: row.cantor });
      [["nome", atual.nome || ""], ["tom", atual.tom || ""], ["cantor", atual.cantor || ""]].forEach(([campo, valorNoBanco]) => {
        if (row[campo] !== base[campo]) return;      // editado aqui: a digitação manda
        if (row[campo] === valorNoBanco) return;
        row[campo] = valorNoBanco;
        mudouAlgumaLinha = true;
      });
      base.nome = atual.nome || ""; base.tom = atual.tom || ""; base.cantor = atual.cantor || "";
    });
    if (chegaram.length || sumiram || mudouAlgumaLinha) {
      session.musicasDraft = ordenarRepertorio([
        ...session.musicasDraft.filter(m => noCache.has(m.id)),
        ...chegaram,
      ]);
    }
  }
  const draft = session.musicasDraft || [];
  const setDestino = Number(session.setDestino) === 2 ? 2 : 1;
  const emRascunho = draft.filter(m => m.rascunho);
  /* Um filtro por coluna da tabela, no mesmo formato do resto do site: múltipla
     escolha, com as opções de cada um calculadas sobre o que os OUTROS já
     deixaram passar. Quem monta o repertório precisa das mesmas perguntas que o
     batuqueiro faz na área dele — o que é novo, o que está sem tom, quem canta
     o quê — e ainda de uma que é só da organização: o que ainda está em
     rascunho. Tom e cantor(a) olham o texto que está na tela (o rascunho local),
     não o que está gravado, senão o filtro discordaria da linha que ele filtra. */
  const eidAqui = edicaoCtxId();
  const novidadeDe = m => (ehMusicaNova(m, eidAqui) ? "nova" : "repetida");
  const buscaAdmin = (session.repAdminBusca || "").trim().toLowerCase();
  const filtrosAdmin = [
    { chave: "repAdminFiltroSet", campos: m => String(m.set) },
    { chave: "repAdminFiltroNova", campos: novidadeDe },
    { chave: "repAdminFiltroTom", campos: m => (m.tom || "").trim() || "sem" },
    { chave: "repAdminFiltroCantor", campos: m => (m.cantor || "").trim() || "sem" },
    { chave: "repAdminFiltroStatus", campos: m => (m.rascunho ? "rascunho" : "publicada") },
  ];
  const draftPorBusca = draft.filter(m => !buscaAdmin || (m.nome || "").toLowerCase().includes(buscaAdmin));
  const opcoesAdminDe = (chave, rotuloDe, ordenar = true) => {
    const alvo = filtrosAdmin.find(f => f.chave === chave);
    const base = draftPorBusca.filter(m => filtrosAdmin.every(f => f.chave === chave || passaNoFiltro(f.chave, f.campos(m))));
    // Valida contra o repertório INTEIRO, não contra o que a busca deixou:
    // digitar na busca não pode apagar o filtro que já estava escolhido.
    limparFiltroInvalido(chave, valoresExistentes(draft, alvo.campos));
    const lista = opcoesEncadeadas(draftPorBusca, filtrosAdmin, chave)
      .map(v => ({ valor: v, rotulo: rotuloDe(v), qtd: base.filter(m => alvo.campos(m) === v).length }));
    return ordenar ? lista.sort((a, b) => a.rotulo.localeCompare(b.rotulo, "pt-BR", { sensitivity: "base" })) : lista;
  };
  const opcAdminSet = opcoesAdminDe("repAdminFiltroSet", v => `Set ${v}`, false)
    .sort((a, b) => Number(a.valor) - Number(b.valor));
  const opcNovidade = opcoesAdminDe("repAdminFiltroNova", v => (v === "nova" ? "Nova no bloco" : "Já tocou antes"));
  const opcAdminTom = opcoesAdminDe("repAdminFiltroTom", v => (v === "sem" ? "Sem tom definido" : v));
  const opcAdminCantor = opcoesAdminDe("repAdminFiltroCantor", v => (v === "sem" ? "Sem cantor(a) definido" : v));
  const opcAdminStatus = opcoesAdminDe("repAdminFiltroStatus", v => (v === "rascunho" ? "Rascunho" : "Publicada"));
  const filtrandoAdmin = filtrosAdmin.some(f => filtroAtivo(f.chave)) || !!buscaAdmin;
  const draftVisivel = draftPorBusca.filter(m => filtrosAdmin.every(f => passaNoFiltro(f.chave, f.campos(m))));
  // Com filtro ligado a tabela mostra parte do repertório: reordenar ali moveria
  // a música por cima das linhas escondidas, sem ninguém ver.
  const podeOrdenar = editavel && !filtrandoAdmin;
  /* A posição vem sempre do set INTEIRO, não do índice da linha visível. */
  const posicaoReal = (m, set) => musicasDoSet(draft, set).findIndex(x => x.id === m.id) + 1;
  /* A caixinha: diz o que vale agora e deixa o admin trocar. Três estados, um
     clique de cada vez — automático, forçar Nova, forçar Já tocou — porque a
     avaliação do site erra nos dois sentidos (música anterior ao arquivo, ou
     que mudou de nome) e quem sabe é o bloco. */
  const caixinhaNovidade = (m) => {
    const sit = situacaoDeNovidade(m, eidAqui);
    const anos = sit.anos.length;
    const titulo = sit.decididoPeloAdmin
      ? `Marcada à mão como ${sit.nova ? "nova" : "já tocada"} — clique para mudar. O site tinha avaliado como ${anos ? "já tocada" : "nova"}.`
      : (anos ? `Já tocou em ${anos} carnaval${anos === 1 ? "" : "is"}: ${esc(sit.anos.join(", "))}. Clique para corrigir à mão.`
              : "Não aparece em nenhum carnaval anterior nem no arquivo. Clique para corrigir à mão.");
    const rotulo = sit.nova ? "Nova" : "Já tocou";
    const classe = sit.nova ? "badge-isenta" : "badge-good";
    if (!editavel) return `<span class="badge ${classe}">${rotulo}</span>`;
    return `<button class="badge ${classe} badge-botao" data-ciclar-nova="${m.id}" title="${titulo}">${rotulo}${sit.decididoPeloAdmin ? " *" : ""}</button>`;
  };

  // Quantas músicas cada pessoa canta neste carnaval — ajuda a equilibrar o
  // repertório entre as vozes antes do carnaval, e não depois.
  const porCantor = (() => {
    const mapa = new Map();
    draft.forEach(m => {
      const nome = (m.cantor || "").trim() || "Sem cantor(a) definido";
      mapa.set(nome, (mapa.get(nome) || 0) + 1);
    });
    return [...mapa.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pt-BR", { sensitivity: "base" }));
  })();
  const tonsSugeridos = valoresUnicosOrdenados(draft, "tom");
  const cantoresSugeridos = valoresUnicosOrdenados(draft, "cantor");

  // O arquivo (anos anteriores ao site) é carregado sob demanda também aqui: é
  // ele que diz há quanto tempo cada música está no repertório e quais clássicas
  // ainda não entraram neste carnaval.
  if (repertorioHistorico === null && !repertorioHistoricoCarregando) {
    repertorioHistoricoCarregando = true;
    carregarRepertorioHistorico().then(renderExterno);
  }
  // As músicas dos outros carnavais do site também entram na sugestão, então a
  // tela busca as que o listener não trouxe.
  if (repertorioHistorico !== null) carregarMusicasDasOutrasEdicoes().then(mudou => { if (mudou) renderExterno(); });

  const jaNoAno = new Set(draft.map(m => chaveMusica(m.nome)));
  // Tudo que a bateria já tocou e ainda não está neste carnaval, da mais tocada
  // para a menos tocada. Sem corte por quantidade de anos: o que é clássica e o
  // que foi experiência de um ano só é decisão da bateria, não do site — a ordem
  // e a busca já resolvem achar qualquer uma das duas.
  const termoSugestao = (session.repSugestaoFiltro || "").trim().toLowerCase();
  const jaTocadas = tudoQueJaTocou()
    .filter(m => !jaNoAno.has(chaveMusica(m.nome)))
    .sort((a, b) => b.total - a.total || a.nome.localeCompare(b.nome, "pt-BR", { sensitivity: "base" }));
  const sugestoes = termoSugestao
    ? jaTocadas.filter(m => (m.nome || "").toLowerCase().includes(termoSugestao))
    : jaTocadas;

  return `
  ${headerBar(u)}
  <div class="wrap">
    <p><button class="link-btn" id="btn-back-admin6">← Voltar para o painel admin</button></p>
    ${bannerEdicao(ed)}
    <div class="card">
      <div class="card-head">
        <h2 style="margin:0;">Repertório / músicas — ${esc(edicaoLabel(ed))}</h2>
        ${draft.length ? `<button class="btn-secondary btn-sm" id="btn-exportar-repertorio-xlsx" title="Baixa o repertório completo em Excel, com uma aba de resumo em fórmulas">Baixar Excel (.xlsx)</button>` : ""}
      </div>
      <p class="card-sub">O repertório deste carnaval na ordem em que a bateria vai tocar, dividido nos dois sets. Use as setas para subir e descer cada música, ou digite o número da posição; para passar uma música de um set para o outro, troque o set na própria linha. <b>A ordem e o set gravam na hora</b> — o botão "Salvar todas as músicas" é só para nome, tom e cantor(a). Tom e Cantor(a) são campos livres e ficam guardados para os próximos carnavais: ao trazer a mesma música de volta, eles voltam preenchidos.</p>

      ${emRascunho.length && editavel ? `
      <div class="ok-box" style="display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; background:var(--warning-bg); color:#8a5a00;">
        <span><b>${emRascunho.length} música${emRascunho.length === 1 ? "" : "s"} em rascunho.</b> Só você vê — ${emRascunho.length === 1 ? "ela não aparece" : "elas não aparecem"} para os batuqueiros nem ${emRascunho.length === 1 ? "pode ser marcada" : "podem ser marcadas"} nos ensaios até serem publicadas.</span>
        <button class="btn-primary btn-sm" id="btn-publicar-todas-musicas">${emRascunho.length === 1 ? "Publicar a música" : `Publicar as ${emRascunho.length} músicas`}</button>
      </div>` : ""}

      ${draft.length === 0 ? `<p class="hint">Nenhuma música cadastrada ainda.</p>` : ""}
      ${draft.length ? `
      <div class="filter-row" style="margin-top:14px;">
        <div style="flex:1; min-width:200px;">
          <label>Buscar música</label>
          <input type="text" id="rep-admin-busca" value="${esc(session.repAdminBusca || "")}" placeholder="Digite parte do nome">
        </div>
        ${filtroMulti("repAdminFiltroSet", "Set", opcAdminSet, "Os dois")}
        ${filtroMulti("repAdminFiltroNova", "Nova no bloco?", opcNovidade, "Todas")}
        ${filtroMulti("repAdminFiltroTom", "Tom", opcAdminTom, "Todos")}
        ${filtroMulti("repAdminFiltroCantor", "Cantor(a)", opcAdminCantor, "Todos")}
        ${filtroMulti("repAdminFiltroStatus", "Situação", opcAdminStatus, "Todas")}
        ${filtrandoAdmin ? `<div class="multi"><label>&nbsp;</label><button class="btn-ghost btn-sm" id="rep-admin-limpar">Limpar filtros</button></div>` : ""}
      </div>` : ""}

      ${filtrandoAdmin ? `<p class="hint" style="margin-top:10px;"><b>Filtro ligado:</b> a tabela está mostrando parte do repertório, então os controles de ordem estão desligados — reordenar vendo só algumas músicas moveria por cima das escondidas. Limpe os filtros para voltar a mexer na ordem. O número de cada música continua sendo a posição dela no set inteiro.</p>` : ""}

      ${SETS_DO_CARNAVAL.map(set => {
        const doSet = musicasDoSet(draftVisivel, set);
        const totalDoSet = musicasDoSet(draft, set).length;
        return `
        <div class="set-bloco" data-set-bloco="${set}">
          <div class="set-head">
            <h3>Set ${set}</h3>
            <span class="hint">${doSet.length} música${doSet.length === 1 ? "" : "s"}${filtrandoAdmin ? ` de ${totalDoSet}` : ""}</span>
          </div>
          ${doSet.length === 0 ? `<p class="hint" style="padding:10px 0 14px;">${filtrandoAdmin && totalDoSet ? `Nenhuma das ${totalDoSet} música${totalDoSet === 1 ? "" : "s"} deste set passa nos filtros.` : "Nenhuma música neste set ainda."}</p>` : `
          <div class="table-scroll">
            <table class="tabela-repertorio">
              <thead><tr>
                <th class="center">#</th>
                ${podeOrdenar ? `<th class="center">Mover</th>` : ""}
                <th>Música</th><th class="center" title="Se a bateria já tocou essa música em algum carnaval anterior">Nova?</th><th>Tom</th><th>Cantor(a)</th>
                ${editavel ? `<th class="center">Set</th><th></th>` : ""}
              </tr></thead>
              <tbody>
                ${doSet.map((m, i) => {
                  const h = historicoDaMusica(m.nome);
                  return `
                <tr class="musica-linha${m.rascunho ? " e-rascunho" : ""}" data-musica-linha="${m.id}">
                  <td class="center">
                    ${podeOrdenar
                      ? `<input type="number" class="musica-posicao-input" data-derivado="1" data-musica-id="${m.id}" value="${posicaoReal(m, set)}" min="1" max="${totalDoSet}" step="1" title="Digite a posição para mover a música para lá" aria-label="Posição no set ${set}">`
                      : `<b>${posicaoReal(m, set)}</b>`}
                  </td>
                  ${podeOrdenar ? `<td class="center nowrap">
                    <button class="btn-secondary btn-sm mover" data-mover-musica="${m.id}" data-delta="-1" ${posicaoReal(m, set) === 1 ? "disabled" : ""} title="Subir no set ${set}" aria-label="Subir">↑</button>
                    <button class="btn-secondary btn-sm mover" data-mover-musica="${m.id}" data-delta="1" ${posicaoReal(m, set) === totalDoSet ? "disabled" : ""} title="Descer no set ${set}" aria-label="Descer">↓</button>
                  </td>` : ""}
                  <td class="col-musica" title="${h.total ? `Já tocou em ${h.total} ano${h.total === 1 ? "" : "s"} · mais recente: ${esc(h.ultimo)}` : "Música nova — não aparece no histórico"}">
                    <input type="text" class="musica-name-input" data-derivado="1" data-musica-id="${m.id}" value="${esc(m.nome)}" ${editavel ? "" : "disabled"} aria-label="Nome da música">
                    ${/* O link do vídeo fica EMBAIXO do nome, não numa coluna
                          nova: a tabela já cabe na tela na medida, e mais uma
                          coluna obrigaria a rolar para o lado só para alcançar
                          os botões de ação. */""}
                    ${m.video
                      ? `<div class="linha-video"><a href="${esc(m.video)}" target="_blank" rel="noopener noreferrer" title="Abrir no YouTube">vídeo ▶</a>${editavel ? `<button class="link-btn" data-video-musica="${m.id}">trocar</button>` : ""}</div>`
                      : (editavel ? `<div class="linha-video"><button class="link-btn sem-video" data-video-musica="${m.id}">+ link do vídeo</button></div>` : "")}
                  </td>
                  <td class="center">${caixinhaNovidade(m)}</td>
                  <td><input type="text" class="musica-tom-input" data-derivado="1" data-musica-id="${m.id}" value="${esc(m.tom)}" list="lista-tons" placeholder="Ex: Sol maior" ${editavel ? "" : "disabled"} aria-label="Tom"></td>
                  <td><input type="text" class="musica-cantor-input" data-derivado="1" data-musica-id="${m.id}" value="${esc(m.cantor)}" list="lista-cantores" placeholder="Nome" ${editavel ? "" : "disabled"} aria-label="Cantor(a)"></td>
                  ${editavel ? `
                  <td class="center">
                    <select class="musica-set-input" data-musica-id="${m.id}" aria-label="Set da música">
                      ${SETS_DO_CARNAVAL.map(s2 => `<option value="${s2}" ${s2 === set ? "selected" : ""}>${s2}</option>`).join("")}
                    </select>
                  </td>
                  <td class="row-actions nowrap">
                    ${m.rascunho
                      ? `<span class="badge badge-warning">Rascunho</span><button class="btn-secondary btn-sm" data-publicar-musica="${m.id}">Publicar</button>`
                      : `<button class="btn-ghost btn-sm" data-despublicar-musica="${m.id}" title="Voltar para rascunho: some para os batuqueiros">Despublicar</button>`}
                    <button class="btn-ghost btn-sm" data-remove-musica="${m.id}" title="Tirar do repertório deste carnaval">Remover</button>
                  </td>` : ""}
                </tr>`;
                }).join("")}
              </tbody>
            </table>
          </div>`}
        </div>`;
      }).join("")}

      ${editavel ? `
      <div class="grid-3" style="margin-top:14px;">
        <div class="field" style="margin-bottom:0;"><label>Nova música</label><input type="text" id="new-musica-nome" placeholder="Nome da música"></div>
        <div class="field" style="margin-bottom:0;"><label>Tom</label><input type="text" id="new-musica-tom" placeholder="Ex: Sol maior" list="lista-tons"></div>
        <div class="field" style="margin-bottom:0;"><label>Cantor(a) / voz</label><input type="text" id="new-musica-cantor" placeholder="Nome" list="lista-cantores"></div>
      </div>
      <div style="display:flex; gap:10px; align-items:center; margin-top:10px; flex-wrap:wrap;">
        <button class="btn-secondary btn-sm" id="btn-add-musica">Adicionar</button>
        <label class="inline-campo">no fim do Set
          <select id="novo-musica-set">
            ${SETS_DO_CARNAVAL.map(st => `<option value="${st}" ${st === setDestino ? "selected" : ""}>${st}</option>`).join("")}
          </select>
        </label>
        <span class="hint">Vale também para o botão "Adicionar ao repertório" da lista de baixo.</span>
      </div>

      <button class="btn-primary btn-sm" id="btn-save-all-musicas" style="margin-top:16px; display:block;">Salvar todas as músicas</button>` : `<p class="hint" style="margin-top:10px">Edição encerrada — o repertório fica como registro histórico.</p>`}

      ${porCantor.length ? `
      <div class="set-bloco" style="margin-top:18px;">
        <div class="set-head"><h3>Músicas por cantor(a)</h3><span class="hint">${draft.length} música${draft.length === 1 ? "" : "s"} no repertório deste carnaval</span></div>
        <div class="table-scroll">
          <table>
            <thead><tr><th>Cantor(a)</th><th class="center">Músicas</th><th>Quais</th></tr></thead>
            <tbody>
              ${porCantor.map(([nome, qtd]) => `<tr>
                <td class="name-cell">${esc(nome)}</td>
                <td class="center"><b>${qtd}</b></td>
                <td class="cell-wrap">${esc(draft.filter(m => ((m.cantor || "").trim() || "Sem cantor(a) definido") === nome).map(m => m.nome).join(", "))}</td>
              </tr>`).join("")}
            </tbody>
          </table>
        </div>
      </div>` : ""}

      <datalist id="lista-tons">${tonsSugeridos.map(t => `<option value="${esc(t)}">`).join("")}</datalist>
      <datalist id="lista-cantores">${cantoresSugeridos.map(c => `<option value="${esc(c)}">`).join("")}</datalist>
    </div>

    ${jaTocadas.length && editavel ? `
    <div class="card">
      <div class="card-head">
        <div>
          <h2>Músicas que a bateria já tocou</h2>
          <p class="card-sub" style="margin-bottom:0">${jaTocadas.length} música${jaTocadas.length === 1 ? "" : "s"} do arquivo e dos carnavais anteriores que ainda não está no repertório de ${esc(edicaoLabel(ed))}, das mais tocadas para as menos tocadas</p>
        </div>
      </div>

      <div class="filter-row">
        <div style="flex:1; min-width:240px;">
          <label>Procurar música</label>
          <input type="text" id="rep-sugestao-filtro" value="${esc(session.repSugestaoFiltro || "")}" placeholder="Digite parte do nome">
        </div>
      </div>

      <div class="table-scroll">
        <table>
          <thead><tr><th>Música</th><th class="center">Anos</th><th class="center">Última vez</th><th></th></tr></thead>
          <tbody id="rep-sugestao-tbody">
            ${sugestoes.map(m => `
              <tr>
                <td class="name-cell cell-wrap">${esc(m.nome)}${dadosDoCatalogo(m.nome).video ? `<span class="marca-video" title="Esta música já tem vídeo do arranjo guardado — ele vem junto ao adicionar"></span>` : ""}</td>
                <td class="center">${m.total}</td>
                <td class="center">${esc(m.ultimo || "—")}</td>
                <td class="row-actions"><button class="btn-secondary btn-sm" data-add-classica="${esc(m.nome)}">Adicionar ao repertório</button></td>
              </tr>`).join("") || `<tr><td colspan="4" class="hint">Nenhuma música encontrada com esse nome.</td></tr>`}
          </tbody>
        </table>
      </div>
      <p class="hint" style="margin-top:10px;">${termoSugestao ? `${sugestoes.length} com o filtro atual. ` : ""}É lembrete, não obrigação — o repertório de cada ano é escolha da bateria. Tom e cantor(a) vêm preenchidos com o que foi usado da última vez; é só corrigir na linha se mudou. O sinal &#9654; ao lado do nome diz que a música já tem vídeo do arranjo guardado — ele entra junto.</p>
    </div>` : ""}
  </div>`;
}

/* ============================================================
   VIEW: ADMIN — repertório histórico
   ------------------------------------------------------------
   O arquivo dos anos anteriores ao site. Cada linha é uma música e um ano é um
   botão que liga e desliga — a planilha original era exatamente isso, um X numa
   célula, então a tela imita o gesto em vez de inventar um formulário.

   Diferente da tela de músicas do carnaval, aqui cada mudança grava na hora. São
   correções pontuais de um registro que quase nunca muda; um botão de "salvar
   tudo" só criaria a chance de sair da tela e perder a correção.
   ============================================================ */
/* ------------------------------------------------------------
   Acesso ao site, mês a mês
   ------------------------------------------------------------
   Pergunta que o painel passou a responder: quantas pessoas da bateria usam o
   site e com que frequência. Serve para saber se um aviso publicado aqui foi
   visto — e para parar de supor que "todo mundo viu no site".

   A contagem começa no dia em que isto entrou no ar: o Firebase guarda só o
   último login de cada pessoa, sem histórico, então não há como reconstruir
   mês passado. ------------------------------------------------------------ */
/* Últimos doze meses, do mais recente para o mais antigo. Lista fixa em vez de
   descoberta no banco: um índice de meses seria mais um documento para manter
   em dia, e doze opções cobrem o ano inteiro do bloco. */
function mesesParaAcesso() {
  const out = [];
  const d = new Date();
  for (let i = 0; i < 12; i++) {
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    d.setMonth(d.getMonth() - 1);
  }
  return out;
}

async function carregarAcessos(mes) {
  if (!fbUser || session.acessosBusy) return;
  const uid = fbUser.uid;
  session.acessosBusy = true;
  session.acessosMes = mes;
  render();
  try {
    const snap = await getDocs(P.acessos(mes));
    const linhas = snap.docs.map(d => {
      const dados = d.data() || {};
      const dias = [...new Set((dados.dias || []).map(String))].sort();
      return { uid: d.id, dias, ultimo: dados.ultimo || null };
    });
    if (fbUser && fbUser.uid === uid) session.acessos = { mes, linhas };
  } catch (err) {
    console.error("acessos", err);
    if (fbUser && fbUser.uid === uid) {
      session.acessos = { mes, linhas: [], falhou: true };
      showToast("Não foi possível carregar os acessos: " + friendlyFirestoreError(err));
    }
  }
  if (fbUser && fbUser.uid === uid) { session.acessosBusy = false; render(); }
}

/* ------------------------------------------------------------
   Painel: peles e adesivos
   ------------------------------------------------------------
   Três coisas numa tela: o que está à venda (catálogo), o que a bateria pediu
   (resumo para encomendar com o fornecedor) e quem pagou e quem recebeu.
   ------------------------------------------------------------ */
function resumoDaEncomenda() {
  const itens = lojaCache;
  const porItem = {};
  itens.forEach(i => { porItem[i.id] = { item: i, unidades: 0, valor: 0 }; });
  let totalGeral = 0, pagaram = 0, receberam = 0, pediram = 0, recusaram = 0, devendo = 0;
  Object.entries(pedidosCache).forEach(([uid, p]) => {
    if (!p) return;
    if (p.quer === "nao") { recusaram++; return; }
    const linhas = Object.entries(p.itens || {});
    if (!linhas.length) return;
    pediram++;
    let total = 0;
    linhas.forEach(([id, qtd]) => {
      const n = Number(qtd) || 0;
      const item = itens.find(x => x.id === id);
      if (!item) return;   // item apagado do catálogo depois do pedido
      const valor = n * (Number(item.preco) || 0);
      porItem[id].unidades += n;
      porItem[id].valor += valor;
      total += valor;
    });
    totalGeral += total;
    if (p.pago) pagaram++; else devendo += total;
    if (p.recebido) receberam++;
  });
  return {
    porItem: Object.values(porItem).filter(l => l.unidades > 0),
    totalGeral, pagaram, receberam, pediram, recusaram, devendo,
  };
}

function viewAdminLoja() {
  const u = perfilMesclado();
  const ed = edicaoCtx();
  const editavel = edicaoEditavel(ed);
  const r = resumoDaEncomenda();
  const aberta = lojaEstaAberta();
  const semResposta = batuqueirosDaEdicao().filter(p => !pedidosCache[p.id]);

  const linhasPessoas = Object.entries(pedidosCache)
    .filter(([, p]) => !!p)
    .map(([uid, p]) => {
      const itens = Object.entries(p.itens || {})
        .map(([id, qtd]) => {
          const item = lojaCache.find(x => x.id === id);
          return item ? `${qtd}× ${rotuloDoItemLoja(item)}` : `${qtd}× (item removido do catálogo)`;
        });
      const total = Object.entries(p.itens || {}).reduce((t, [id, qtd]) => {
        const item = lojaCache.find(x => x.id === id);
        return t + (Number(qtd) || 0) * (item ? Number(item.preco) || 0 : 0);
      }, 0);
      return {
        uid, nome: nomeDeUid(uid), quer: p.quer, itens, total,
        pago: !!p.pago, recebido: !!p.recebido,
        comprovante: p.comprovanteUrl ? p : null,
      };
    })
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR", { sensitivity: "base" }));

  return `
  ${headerBar(u)}
  <div class="wrap">
    <p><button class="link-btn" id="btn-back-admin11">← Voltar para o painel admin</button></p>
    ${bannerEdicao(ed)}

    <div class="card">
      <div class="card-head">
        <div>
          <h2>Peles e adesivos</h2>
          <p class="card-sub" style="margin-bottom:0">O que está à venda neste carnaval, quanto custa e quem pediu o quê</p>
        </div>
        <button class="btn-${aberta ? "secondary" : "primary"} btn-sm" id="btn-loja-abrir" ${editavel ? "" : "disabled"}>
          ${aberta ? "Encerrar a encomenda" : "Abrir a encomenda"}
        </button>
      </div>
      <p class="hint">${aberta
        ? "A caixa está aparecendo na área do batuqueiro. Enquanto estiver aberta, cada um pode mudar o próprio pedido."
        : "A encomenda está fechada: a caixa não aparece para quem ainda não respondeu, e quem já respondeu vê o pedido sem poder mexer."}</p>

      <div class="field">
        <label for="loja-observacao">Aviso que aparece na caixa do batuqueiro (opcional)</label>
        <textarea id="loja-observacao" rows="2" placeholder="Prazo para encomendar, onde retirar, o que mais a bateria precisa saber" ${editavel ? "" : "disabled"}>${esc((lojaConfigCache && lojaConfigCache.observacao) || "")}</textarea>
        <button class="btn-secondary btn-sm" id="btn-loja-salvar-obs" style="margin-top:8px;" ${editavel ? "" : "disabled"}>Salvar aviso</button>
      </div>

      <h3>Arte</h3>
      <p class="hint" style="margin-top:0;">A imagem que o batuqueiro vê na caixa. Pode ser mais de uma (a da pele e a do adesivo). Até 8 MB cada.</p>
      ${arteDaLoja().length ? `
      <div class="loja-artes">
        ${arteDaLoja().map((a, i) => `
          <figure class="loja-arte-fig">
            <button class="loja-arte-botao" data-ampliar-imagem="${esc(a.url)}" title="Clique para ver a arte grande"><img src="${esc(a.url)}" alt="${esc(a.legenda || "Arte")}" loading="lazy"></button>
            ${editavel ? `<figcaption><button class="btn-ghost btn-sm" data-remover-arte="${i}">Remover</button></figcaption>` : ""}
          </figure>`).join("")}
      </div>` : `<p class="hint">Nenhuma arte enviada ainda.</p>`}
      ${visualizadorDeImagem()}
      ${editavel ? `
      <div class="filter-row" style="align-items:flex-end;">
        <div><label for="loja-arquivo">Enviar arte (JPG ou PNG)</label><input type="file" id="loja-arquivo" accept="image/*"></div>
        <button class="btn-secondary btn-sm" id="btn-loja-subir-arte" ${session.lojaSubindoArte ? "disabled" : ""}>${session.lojaSubindoArte ? "Enviando..." : "Enviar"}</button>
      </div>` : ""}
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>Catálogo</h2><p class="card-sub" style="margin-bottom:0">Cada linha é um item que o batuqueiro pode pedir. Alterar um campo grava na hora.</p></div>
      </div>
      ${itensComGrupoAntigo().length && editavel ? `
      <p class="hint" style="border-left:3px solid var(--warning); padding-left:10px;">
        <b>${itensComGrupoAntigo().length} ${itensComGrupoAntigo().length === 1 ? "item está" : "itens estão"} com o nome de tipo antigo</b>
        (Pele, Adesivo, Outro). A tela já mostra o nome novo para todo mundo; o botão abaixo acerta também o que está gravado.
        <button class="btn-secondary btn-sm" id="btn-loja-renomear-grupos" style="margin-left:8px;">Atualizar os tipos</button>
      </p>` : ""}
      <div class="table-scroll">
        <table>
          <thead><tr><th>Tipo</th><th>Instrumento</th><th>Tamanho</th><th class="center">Preço</th><th class="center">À venda</th><th></th></tr></thead>
          <tbody id="loja-tbody">
            ${lojaCache.map(i => `
              <tr>
                <td><select class="loja-campo" data-loja-id="${i.id}" data-campo="grupo" ${editavel ? "" : "disabled"}>
                  ${[...new Set([...GRUPOS_LOJA, grupoDoItem(i)])].map(g => `<option ${(grupoDoItem(i) === g) ? "selected" : ""}>${esc(g)}</option>`).join("")}
                </select></td>
                <td><input type="text" class="loja-campo" data-loja-id="${i.id}" data-campo="instrumento" value="${esc(i.instrumento || "")}" placeholder="Tamborim" ${editavel ? "" : "disabled"}></td>
                <td><input type="text" class="loja-campo" data-loja-id="${i.id}" data-campo="tamanho" value="${esc(i.tamanho || "")}" placeholder='10"' ${editavel ? "" : "disabled"}></td>
                <td class="center"><input type="number" class="loja-campo loja-preco" data-loja-id="${i.id}" data-campo="preco" value="${Number(i.preco) || 0}" min="0" step="0.01" ${editavel ? "" : "disabled"}></td>
                <td class="center"><button class="toggle ${i.ativo === false ? "" : "on"}" data-loja-ativo="${i.id}" ${editavel ? "" : "disabled"}>${i.ativo === false ? "não" : "SIM"}</button></td>
                <td class="row-actions"><button class="btn-ghost btn-sm" data-remover-loja="${i.id}" ${editavel ? "" : "disabled"}>Remover</button></td>
              </tr>`).join("") || `<tr><td colspan="6" class="hint">Nenhum item cadastrado. Acrescente abaixo os tamanhos e preços deste carnaval.</td></tr>`}
          </tbody>
        </table>
      </div>
      ${editavel ? `
      <div class="add-pay-form open" style="margin-top:14px;">
        <p class="card-sub" style="margin:0 0 10px;">Acrescentar item</p>
        <div class="filter-row" style="align-items:flex-end;">
          <div><label>Tipo</label><select id="novo-loja-grupo">${GRUPOS_LOJA.map(g => `<option>${esc(g)}</option>`).join("")}</select></div>
          <div><label>Instrumento</label><input type="text" id="novo-loja-instrumento" placeholder="Tamborim"></div>
          <div><label>Tamanho</label><input type="text" id="novo-loja-tamanho" placeholder='10"'></div>
          <div><label>Preço (R$)</label><input type="number" id="novo-loja-preco" min="0" step="0.01" placeholder="0,00"></div>
          <button class="btn-primary btn-sm" id="btn-add-loja">Acrescentar</button>
        </div>
      </div>` : ""}
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>O que encomendar</h2><p class="card-sub" style="margin-bottom:0">Soma de todos os pedidos — é esta lista que vai para o fornecedor</p></div>
        <button class="btn-secondary btn-sm" id="btn-exportar-encomenda">Baixar Excel (.xlsx)</button>
      </div>
      <div class="stat-row">
        <div class="stat-tile"><div class="label">Pediram</div><div class="value">${r.pediram}</div><div class="sub">${r.recusaram} responderam que não querem · ${semResposta.length} ainda não responderam</div></div>
        <div class="stat-tile"><div class="label">Total da encomenda</div><div class="value">${currency(r.totalGeral)}</div></div>
        <div class="stat-tile"><div class="label">Já pagaram</div><div class="value">${r.pagaram}</div><div class="sub">faltam ${currency(r.devendo)} a receber</div></div>
        <div class="stat-tile"><div class="label">Já receberam</div><div class="value">${r.receberam}</div></div>
      </div>
      <div class="table-scroll">
        <table>
          <thead><tr><th>Item</th><th class="center">Unidades</th><th class="center">Valor</th></tr></thead>
          <tbody id="loja-resumo-tbody">
            ${r.porItem.map(l => `<tr>
              <td class="name-cell cell-wrap">${esc(rotuloDoItemLoja(l.item))}</td>
              <td class="center"><b>${l.unidades}</b></td>
              <td class="center">${currency(l.valor)}</td>
            </tr>`).join("") || `<tr><td colspan="3" class="hint">Ninguém pediu nada ainda.</td></tr>`}
          </tbody>
          ${r.porItem.length ? `<tfoot><tr><td><b>Total</b></td><td class="center"><b>${r.porItem.reduce((t, l) => t + l.unidades, 0)}</b></td><td class="center"><b>${currency(r.totalGeral)}</b></td></tr></tfoot>` : ""}
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>Pedido de cada um</h2><p class="card-sub" style="margin-bottom:0">Clique em PAGO ou ENTREGUE para marcar pela organização</p></div>
      </div>
      <div class="table-scroll">
        <table>
          <thead><tr><th>Pessoa</th><th>Pediu</th><th class="center">Total</th><th class="center">Pago</th><th class="center">Comprovante</th><th class="center">Entregue</th></tr></thead>
          <tbody id="loja-pedidos-tbody">
            ${linhasPessoas.map(l => `<tr data-pedido-de="${esc(l.nome.toLowerCase())}">
              <td class="name-cell cell-wrap">${esc(l.nome)}</td>
              <td class="cell-wrap">${l.quer === "nao" ? '<span class="hint">Não vai querer</span>' : esc(l.itens.join(" · ")) || '<span class="hint">—</span>'}</td>
              <td class="center">${l.quer === "nao" ? "—" : currency(l.total)}</td>
              <td class="center">${l.quer === "nao" ? "—" : `<button class="toggle ${l.pago ? "on" : ""}" data-pedido-pago="${l.uid}" ${editavel ? "" : "disabled"}>${l.pago ? "SIM" : "não"}</button>`}</td>
              <td class="center">${l.comprovante ? linkComprovante(l.comprovante, "ver") : '<span class="hint">—</span>'}</td>
              <td class="center">${l.quer === "nao" ? "—" : `<button class="toggle ${l.recebido ? "on" : ""}" data-pedido-recebido="${l.uid}" ${editavel ? "" : "disabled"}>${l.recebido ? "SIM" : "não"}</button>`}</td>
            </tr>`).join("") || `<tr><td colspan="6" class="hint">Ninguém respondeu ainda.</td></tr>`}
          </tbody>
        </table>
      </div>
      ${semResposta.length ? `
      <h3 style="margin-top:18px;">Ainda não responderam <span class="muted-sm">(${semResposta.length})</span></h3>
      <p class="hint" style="margin-top:0;">Quem precisa ser cobrado para a encomenda fechar.</p>
      <div class="table-scroll">
        <table>
          <thead><tr><th>Pessoa</th><th>Posição</th></tr></thead>
          <tbody id="loja-sem-resposta-tbody">
            ${semResposta.map(p => `<tr><td class="name-cell cell-wrap">${esc(fullName(p))}</td><td>${esc(rotuloDaPosicao((p.posicao || "").trim() || SEM_POSICAO))}</td></tr>`).join("")}
          </tbody>
        </table>
      </div>` : ""}
    </div>
  </div>`;
}

function viewAdminAcessos() {
  const u = perfilMesclado();
  const mes = session.acessosMes || mesAtual();
  const carregado = session.acessos && session.acessos.mes === mes ? session.acessos : null;
  if (!carregado && !session.acessosBusy) carregarAcessos(mes);

  const linhas = (carregado ? carregado.linhas : [])
    .map(l => ({ ...l, nome: nomeDeUid(l.uid) }))
    .sort((a, b) => b.dias.length - a.dias.length || a.nome.localeCompare(b.nome, "pt-BR", { sensitivity: "base" }));
  const pessoas = linhas.length;
  const acessos = linhas.reduce((t, l) => t + l.dias.length, 0);

  // Quem está inscrito neste carnaval e não apareceu no mês. É a informação que
  // faz a tela valer: saber que o aviso não chegou em dez pessoas é mais útil
  // que saber que chegou em oitenta.
  const comAcesso = new Set(linhas.map(l => l.uid));
  const inscritos = batuqueirosDaEdicao();
  const semAcesso = inscritos.filter(p => !comAcesso.has(p.id))
    .sort((a, b) => fullName(a).localeCompare(fullName(b), "pt-BR", { sensitivity: "base" }));
  const proporcao = inscritos.length
    ? Math.round((inscritos.filter(p => comAcesso.has(p.id)).length / inscritos.length) * 100)
    : 0;

  return `
  ${headerBar(u)}
  <div class="wrap">
    <p><button class="link-btn" id="btn-back-admin10">← Voltar para o painel admin</button></p>
    <div class="card">
      <div class="card-head">
        <div>
          <h2>Acesso ao site</h2>
          <p class="card-sub" style="margin-bottom:0">Quem entrou no site e em quantos dias, mês a mês. Abrir o site várias vezes no mesmo dia conta um só — o número mede dias de uso, não cliques.</p>
        </div>
        <div><label>Mês</label>
          <select id="acessos-mes">
            ${mesesParaAcesso().map(m => `<option value="${esc(m)}" ${m === mes ? "selected" : ""}>${esc(mesPorExtenso(m))}</option>`).join("")}
          </select>
        </div>
      </div>

      ${session.acessosBusy ? viewLoading("Carregando os acessos...") : `
        <div class="stat-row">
          <div class="stat-tile"><div class="label">Pessoas que entraram</div><div class="value">${pessoas}</div></div>
          <div class="stat-tile"><div class="label">Dias de uso somados</div><div class="value">${acessos}</div><div class="sub">cada pessoa conta um por dia</div></div>
          <div class="stat-tile"><div class="label">Da bateria inscrita</div><div class="value">${proporcao}<small>%</small></div><div class="sub">${inscritos.length} inscritos neste carnaval</div></div>
        </div>

        ${linhas.length ? `
        <div class="table-scroll" style="margin-top:14px;">
          <table>
            <thead><tr><th>Pessoa</th><th class="center">Dias no mês</th><th>Último acesso</th></tr></thead>
            <tbody id="acessos-tbody">
              ${linhas.map(l => `<tr>
                <td class="name-cell cell-wrap">${esc(l.nome)}</td>
                <td class="center"><b>${l.dias.length}</b></td>
                <td>${l.ultimo ? esc(dataHoraBRdoCarimbo(l.ultimo)) : '<span class="hint">—</span>'}</td>
              </tr>`).join("")}
            </tbody>
          </table>
        </div>` : `<p class="hint" style="margin-top:14px;">Nenhum acesso registrado em ${esc(mesPorExtenso(mes))}. A contagem começou quando esta tela entrou no ar — meses anteriores a isso aparecem vazios.</p>`}

        ${semAcesso.length ? `
        <h3 style="margin-top:20px;">Não entraram no site em ${esc(mesPorExtenso(mes))} <span class="muted-sm">(${semAcesso.length} de ${inscritos.length} inscritos)</span></h3>
        <p class="hint" style="margin-top:0;">Quem precisa ser avisado por outro caminho — no ensaio ou no grupo — porque o aviso publicado aqui não chegou.</p>
        <div class="table-scroll">
          <table>
            <thead><tr><th>Pessoa</th><th>Posição</th></tr></thead>
            <tbody id="acessos-ausentes-tbody">
              ${semAcesso.map(p => `<tr>
                <td class="name-cell cell-wrap">${esc(fullName(p))}</td>
                <td>${esc(rotuloDaPosicao((p.posicao || "").trim() || SEM_POSICAO))}</td>
              </tr>`).join("")}
            </tbody>
          </table>
        </div>` : (inscritos.length ? `<p class="hint" style="margin-top:18px;">Todo mundo que está inscrito neste carnaval entrou no site em ${esc(mesPorExtenso(mes))}.</p>` : "")}
      `}

      <p class="hint" style="margin-top:16px;">O rodapé do site avisa a toda a bateria que esse registro existe. Ele guarda o dia, não o que a pessoa fez dentro do site.</p>
    </div>
  </div>`;
}

function viewAdminRepertorioHistorico() {
  const u = perfilMesclado();
  if (repertorioHistorico === null) {
    if (!repertorioHistoricoCarregando) {
      repertorioHistoricoCarregando = true;
      carregarRepertorioHistorico().then(renderExterno);
    }
    return `${headerBar(u)}<div class="wrap"><div class="card">${viewLoading("Carregando o repertório histórico...")}</div></div>`;
  }

  const anos = anosDoRepertorioHistorico();
  const termo = (session.repHistFiltro || "").trim().toLowerCase();
  const ordem = session.repHistOrdem || "alfabetica";
  const porNome = (a, b) => (a.nome || "").localeCompare(b.nome || "", "pt-BR", { sensitivity: "base" });
  const qtd = m => (m.anos || []).length;
  const lista = [...repertorioHistorico]
    .filter(m => !termo || (m.nome || "").toLowerCase().includes(termo))
    .sort((a, b) => {
      if (ordem === "mais") return qtd(b) - qtd(a) || porNome(a, b);
      if (ordem === "menos") return qtd(a) - qtd(b) || porNome(a, b);
      return porNome(a, b);
    });

  // Quantas músicas estão marcadas em cada ano. Conta a lista que está na tela,
  // não o arquivo inteiro: com filtro aplicado, o número tem que bater com o que
  // dá para conferir olhando a coluna, senão vira dois totais discordando.
  const porAno = {};
  anos.forEach(a => { porAno[a] = 0; });
  lista.forEach(m => (m.anos || []).forEach(a => {
    const k = String(a);
    if (k in porAno) porAno[k]++;
  }));

  return `
  ${headerBar(u)}
  <div class="wrap">
    <p><button class="link-btn" id="btn-back-admin9">← Voltar para o painel admin</button></p>
    <div class="card">
      <h2>Repertório histórico</h2>
      <p class="card-sub">As músicas dos anos anteriores a este site, como estavam na planilha da bateria. Clique num ano para marcar ou desmarcar que a música tocou nele. Cada alteração grava na hora — não há botão de salvar. O número embaixo de cada ano é quantas músicas da tabela estão marcadas naquele ano. A coluna <b>Vídeo</b> é o link do arranjo no YouTube: fica guardado na música, não no carnaval. Mexer nele aqui muda em todos os carnavais que têm essa música, inclusive o que está em andamento, e ela já entra com o vídeo quando for para o repertório de um ano novo.</p>

      <div class="filter-row">
        <div style="flex:1; min-width:240px;">
          <label>Buscar música</label>
          <input type="text" id="rep-hist-filtro" value="${esc(session.repHistFiltro || "")}" placeholder="Digite parte do nome">
        </div>
        <div><label>Ordenar por</label>
          <select id="rep-hist-ordem">
            <option value="alfabetica" ${ordem === "alfabetica" ? "selected" : ""}>Ordem alfabética</option>
            <option value="mais" ${ordem === "mais" ? "selected" : ""}>Mais tocadas primeiro</option>
            <option value="menos" ${ordem === "menos" ? "selected" : ""}>Menos tocadas primeiro</option>
          </select>
        </div>
      </div>

      <div class="add-pay-form open" style="margin-bottom:16px;">
        <p class="card-sub" style="margin:0 0 10px;">Acrescentar uma música que ficou de fora da planilha</p>
        <div class="grid-2">
          <div class="field" style="margin-bottom:0;"><label>Nome da música</label><input type="text" id="nova-hist-nome" placeholder="Como aparece no repertório"></div>
          <div class="field" style="margin-bottom:0;"><label>Ano em que tocou</label>
            <select id="nova-hist-ano">${anos.map(a => `<option value="${esc(a)}">${esc(a)}</option>`).join("")}</select>
          </div>
        </div>
        <button class="btn-primary btn-sm" id="btn-add-hist" style="margin-top:10px;">Acrescentar</button>
        <p class="hint" style="margin-top:8px;">Depois de acrescentar, marque os outros anos direto na tabela.</p>
      </div>

      <div class="table-scroll">
        <table>
          <thead><tr><th>Música</th><th class="center">Anos</th><th>Vídeo</th><th></th>${anos.map(a => `<th class="center" data-ano-col="${esc(a)}">${esc(a)}<span class="th-sub">${porAno[a]}</span></th>`).join("")}</tr></thead>
          <tbody id="rep-hist-tbody">
            ${lista.map(m => {
              const marcados = (m.anos || []).map(String);
              return `<tr data-hist-musica="${esc((m.nome || "").toLowerCase())}">
                <td class="name-cell"><input type="text" class="hist-nome-input" data-hist-id="${m.id}" value="${esc(m.nome)}" style="min-width:220px;"></td>
                <td class="center"><b>${marcados.length}</b></td>
                <td class="cel-video">${m.video
                  ? `<a href="${esc(m.video)}" target="_blank" rel="noopener noreferrer" title="Abrir no YouTube">vídeo &#9654;</a><button class="link-btn" data-video-hist="${m.id}">trocar</button>`
                  : `<button class="link-btn sem-video" data-video-hist="${m.id}">+ link do vídeo</button>`}</td>
                <td class="row-actions"><button class="btn-ghost btn-sm" data-remove-hist="${m.id}">Remover</button></td>
                ${anos.map(a => `<td class="center"><button class="toggle ${marcados.includes(a) ? "on" : ""}" data-hist-ano="${esc(a)}" data-hist-id="${m.id}" title="${marcados.includes(a) ? `Tocou em ${esc(a)} — clique para desmarcar` : `Não tocou em ${esc(a)} — clique para marcar`}">${marcados.includes(a) ? "SIM" : "não"}</button></td>`).join("")}
              </tr>`;
            }).join("") || `<tr><td colspan="${4 + anos.length}" class="hint">Nenhuma música encontrada com esse filtro.</td></tr>`}
          </tbody>
        </table>
      </div>
      <p class="hint" style="margin-top:10px;">${repertorioHistorico.filter(m => (m.anos || []).length).length} músicas no arquivo${(() => { const soCat = repertorioHistorico.length - repertorioHistorico.filter(m => (m.anos || []).length).length; return soCat ? ` · ${soCat} do catálogo do site, sem ano marcado (guardam o tom e o cantor(a) de músicas dos carnavais daqui)` : ""; })()}${termo ? `, ${lista.length} com o filtro atual` : ""}. Mudar o nome aqui muda só o arquivo — o repertório de cada carnaval no site é independente, mas as duas listas se juntam pelo nome no Histórico geral, então vale manter a grafia igual.</p>
    </div>
  </div>`;
}

/* ============================================================
   VIEW: ADMIN — cadastros
   ============================================================ */
function viewAdminPessoas() {
  const u = perfilMesclado();
  const ed = edicaoCtx();
  const editavel = edicaoEditavel(ed);
  const todos = vaoTocarNaEdicao();
  const foraDesteCarnaval = naoVaoTocarNaEdicao();
  const posicaoDe = p => (p.posicao || "").trim() || SEM_POSICAO;
  limparFiltroInvalido("adminPessoasFiltro", valoresExistentes(todos, posicaoDe));
  const opcCadastros = [...new Set([...valoresExistentes(todos, posicaoDe), ...listaDeFiltro("adminPessoasFiltro")])]
    .map(v => ({ valor: v, rotulo: rotuloDaPosicao(v), qtd: todos.filter(p => posicaoDe(p) === v).length }))
    .sort((a, b) => a.rotulo.localeCompare(b.rotulo, "pt-BR", { sensitivity: "base" }));
  const lista = todos.filter(p => passaNoFiltro("adminPessoasFiltro", posicaoDe(p)));
  const naoInscritos = pessoasCache.filter(p => !inscricoesCache.some(i => i.id === p.id));
  return `
  ${headerBar(u)}
  <div class="wrap">
    <p><button class="link-btn" id="btn-back-admin2">← Voltar para o painel admin</button></p>
    ${bannerEdicao(ed)}
    <div class="card">
      <div class="card-head">
        <div><h2>Quem vai desfilar — ${esc(edicaoLabel(ed))}</h2><p class="card-sub" style="margin-bottom:0">${todos.length} pessoa${todos.length === 1 ? "" : "s"}. Editar dados, marcar isenção individual de anuidade, dar acesso admin ou tirar alguém desta edição</p></div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
          <button class="btn-secondary btn-sm" id="btn-exportar-xlsx">Baixar Excel (.xlsx)</button>
          <button class="btn-ghost btn-sm" id="btn-exportar-csv">Baixar CSV</button>
        </div>
        ${filtroMulti("adminPessoasFiltro", "Posição", opcCadastros, "Todas as posições")}
      </div>
      ${lista.length === 0 ? '<div class="hint">Nenhuma pessoa encontrada com esse filtro.</div>' : lista.map(p => `
        <div class="list-row">
          <span class="grow"><b>${nomeComApelido(p)}</b> <span class="muted-sm">— ${esc(p.posicao)} · ${esc(p.email)} · camisa ${esc(p.camisa)} · vai tocar: ${esc(p.vaiTocar)}${isIsento(p) ? ` · <span class="badge badge-isenta">Isento — ${esc(isentoMotivo(p))}</span>` : ""}${p.adminAccess ? ` · <span class="badge badge-good">Acesso admin</span>` : ""}${!p.adminAccess && p.presencaAccess ? ` · <span class="badge badge-good">Edita presença</span>` : ""}</span></span>
          <button class="btn-secondary btn-sm" data-edit-user="${p.id}">Editar</button>
          ${editavel ? `<button class="btn-danger btn-sm" data-remove-user="${p.id}">Tirar da edição</button>` : ""}
        </div>
        <div class="add-pay-form ${session.adminEditingUser === p.id ? "open" : ""}" id="admin-edit-${p.id}">
          ${session.adminEditingUser === p.id ? renderAdminEditUserForm(p, editavel) : ""}
        </div>
      `).join("")}
      <p class="hint" style="margin-top:12px;">A planilha traz uma linha por pessoa inscrita neste carnaval — inclusive quem avisou que não vai tocar, identificado na coluna "Vai tocar", para você ter o registro de quem respondeu o quê. Vai com contato, posição, camisa, situação da anuidade e presença nos ensaios, sem o filtro de posição acima. Ela contém telefone e data de nascimento, então sai do controle de acesso do site: quem receber o arquivo passa a ver esses dados de todo mundo.</p>
    </div>

    ${foraDesteCarnaval.length > 0 ? `
    <div class="card">
      <div class="card-head">
        <div>
          <h2>Não vão tocar no ${esc(edicaoLabel(ed))}</h2>
          <p class="card-sub" style="margin-bottom:0">${foraDesteCarnaval.length} pessoa${foraDesteCarnaval.length === 1 ? "" : "s"} respondeu que não vai desfilar neste carnaval. Ficam de fora da presença, dos naipes e da encomenda de camisas, e são isentas da anuidade — mas o cadastro e o histórico delas continuam intactos, e no próximo carnaval a inscrição aparece normalmente.</p>
        </div>
      </div>
      ${foraDesteCarnaval.map(p => `
        <div class="list-row">
          <span class="grow"><b>${nomeComApelido(p)}</b> <span class="muted-sm">— ${esc(p.email)}${totalPago(p) > 0 ? ` · <span class="badge badge-warning">Pagou ${currency(totalPago(p))} — ver devolução</span>` : ""}</span></span>
          <button class="btn-secondary btn-sm" data-edit-user="${p.id}">Editar</button>
          ${editavel ? `<button class="btn-danger btn-sm" data-remove-user="${p.id}">Tirar da edição</button>` : ""}
        </div>
        <div class="add-pay-form ${session.adminEditingUser === p.id ? "open" : ""}" id="admin-edit-${p.id}">
          ${session.adminEditingUser === p.id ? renderAdminEditUserForm(p, editavel) : ""}
        </div>
      `).join("")}
      <p class="hint" style="margin-top:10px;">Se alguém mudar de ideia, quem corrige é a própria pessoa em "Meus dados" — ou você, no botão Editar acima.</p>
    </div>` : ""}

    ${naoInscritos.length > 0 ? `
    <div class="card">
      <div class="card-head">
        <div><h2>Cadastrados sem inscrição nesta edição</h2><p class="card-sub" style="margin-bottom:0">${naoInscritos.length} pessoa(s) com cadastro no site que ainda não confirmaram participação no ${esc(edicaoLabel(ed))}</p></div>
      </div>
      ${naoInscritos.map(p => `
        <div class="list-row">
          <span class="grow"><b>${nomeComApelido(p)}</b> <span class="muted-sm">— ${esc(p.email)}</span></span>
          <span class="badge badge-warning">Sem inscrição</span>
        </div>`).join("")}
      <p class="hint" style="margin-top:10px;">Elas continuam com login e cadastro; basta entrarem no site e confirmarem a inscrição nesta edição.</p>
    </div>` : ""}
  </div>`;
}

function renderAdminEditUserForm(p, editavel = true) {
  const dis = editavel ? "" : "disabled";
  return `
    <form data-admin-edit-form="${p.id}">
      <div class="grid-2">
        <div class="field"><label>Nome</label><input type="text" id="ae-nome-${p.id}" value="${esc(p.nome)}" ${dis}></div>
        <div class="field"><label>Sobrenome</label><input type="text" id="ae-sobrenome-${p.id}" value="${esc(p.sobrenome)}" ${dis}></div>
      </div>
      <div class="field"><label>Apelido / como prefere ser chamado(a)</label><input type="text" id="ae-apelido-${p.id}" value="${esc(apelidoDe(p))}"></div>
      <div class="field"><label>Celular</label><input type="tel" id="ae-celular-${p.id}" value="${esc(p.celular)}" ${dis}></div>
      <div class="field">
        <label>Data de nascimento</label>
        ${dataNascimentoFieldsHtml(`ae-datanasc-${p.id}`, p.dataNascimento)}
      </div>
      <div class="field">
        <label>Vai tocar neste carnaval?</label>
        <select id="ae-vaitocar-${p.id}" ${dis}>
          <option value="" ${!respostaVaiTocar(p) ? "selected" : ""}>Ainda não respondeu</option>
          <option value="Sim" ${respostaVaiTocar(p) === "Sim" ? "selected" : ""}>Sim</option>
          <option value="Não" ${respostaVaiTocar(p) === "Não" ? "selected" : ""}>Não</option>
        </select>
        <p class="hint">Quem não vai tocar sai da presença, dos naipes e da encomenda de camisas, e fica isento da anuidade.</p>
      </div>
      <div class="field">
        <label>Posição</label>
        <select id="ae-posicao-${p.id}" ${dis}>${posicaoOptionsHtml(p.posicao)}</select>
      </div>
      <div class="field"><label>Camisa</label>
        <select id="ae-camisa-${p.id}" ${dis}>
          <option value="" ${!CAMISAS.includes(p.camisa) ? "selected" : ""}>Sem tamanho informado</option>
          ${CAMISAS.map(x => `<option ${x === p.camisa ? "selected" : ""}>${esc(x)}</option>`).join("")}
        </select>
      </div>
      <div class="field">
        <label>Forma de pagamento</label>
        <select id="ae-formapagamento-${p.id}" ${dis}>
          <option value="" ${!p.formaPagamento ? "selected" : ""}>Ainda não escolheu</option>
          ${Object.entries(PLANOS).map(([k, v]) => `<option value="${esc(k)}" ${k === p.formaPagamento ? "selected" : ""}>${esc(v.label)}</option>`).join("")}
        </select>
        <p class="hint">O próprio batuqueiro só troca isso enquanto não registrou nenhum pagamento. Você pode trocar a qualquer momento — o valor já pago continua contando, e o total devido é recalculado pelo novo plano.</p>
      </div>
      <div class="field">
        <label>Isenção de anuidade</label>
        <select id="ae-isento-${p.id}" ${dis}>
          <option value="" ${!isencaoManualDe(p) ? "selected" : ""}>Automática — ${esc(isIsento(p) ? `hoje isenta (${isentoMotivo(p)})` : "hoje paga a anuidade")}</option>
          <option value="isento" ${isencaoManualDe(p) === "isento" ? "selected" : ""}>Isenta — decisão da organização</option>
          <option value="naoIsento" ${isencaoManualDe(p) === "naoIsento" ? "selected" : ""}>Paga a anuidade — mesmo em função isenta</option>
        </select>
        <p class="hint">No automático, vale a regra do site: quem respondeu que não vai tocar e quem está numa função marcada como isenta não pagam. As outras duas opções são decisão sua e passam por cima da regra, nos dois sentidos.</p>
      </div>
      <div class="field">
        <label style="display:flex; align-items:center; gap:8px; font-weight:400; cursor:pointer;">
          <input type="checkbox" id="ae-adminaccess-${p.id}" ${p.adminAccess ? "checked" : ""} style="width:auto;">
          Acesso ao painel admin (co-organizador — continua aparecendo normalmente na presença e nos pagamentos)
        </label>
      </div>
      <div class="field">
        <label style="display:flex; align-items:center; gap:8px; font-weight:400; cursor:pointer;">
          <input type="checkbox" id="ae-presencaaccess-${p.id}" ${p.presencaAccess ? "checked" : ""} style="width:auto;">
          Pode marcar presença nos ensaios (de qualquer batuqueiro) sem ser admin
        </label>
        <p class="hint" style="margin-top:4px;">Quem tem acesso ao painel admin já pode marcar presença automaticamente, não precisa marcar aqui também.</p>
      </div>
      <p class="hint">Nome, sobrenome, celular, nascimento e os dois acessos acima valem para todos os carnavais. Posição, camisa e isenção são só desta edição.</p>
      <button class="btn-primary btn-sm" type="submit" style="margin-top:10px;">Salvar</button>
      <button class="btn-secondary btn-sm" type="button" data-cancel-admin-edit="${p.id}">Cancelar</button>
    </form>
    ${renderAdminPagamentos(p, editavel)}`;
}

/* Comprovantes de pagamento de uma pessoa, dentro do formulário de edição do
   admin. Ficam FORA do <form> acima de propósito: são gravações independentes,
   cada uma com efeito imediato no total, e misturá-las no submit geral faria um
   clique em "Salvar" mexer em dinheiro sem que ninguém tivesse pedido. */
function renderAdminPagamentos(p, editavel) {
  const carregados = session.pagsDoEditadoDe === p.id;
  const pags = carregados ? (session.pagsDoEditado || []) : null;
  const somaComprovantes = (pags || []).reduce((s, x) => s + numero(x.valor), 0);
  const total = totalPago(p);
  const divergencia = carregados && Math.abs(somaComprovantes - total) > 0.005;

  return `
  <div class="card" style="margin-top:14px; background:var(--surface-2);">
    <div class="card-head">
      <div>
        <h2 style="font-size:16px;">Pagamentos de ${esc(fullName(p))}</h2>
        <p class="card-sub" style="margin-bottom:0">Total lançado: <b>${currency(total)}</b>${carregados ? ` · soma dos comprovantes: <b>${currency(somaComprovantes)}</b>` : ""}</p>
      </div>
      ${carregados ? "" : `<button class="btn-secondary btn-sm" data-ver-pagamentos="${p.id}" ${session.pagsDoEditadoBusy ? "disabled" : ""}>${session.pagsDoEditadoBusy ? "Carregando..." : "Ver pagamentos"}</button>`}
    </div>

    ${!carregados ? `<p class="hint">Os comprovantes são carregados só quando você pede — são dados financeiros de outra pessoa.</p>` : `
      ${divergencia ? `
      <div class="seed-box" style="text-align:left; border-style:solid; margin-bottom:12px;">
        <b>O total não bate com os comprovantes.</b>
        <p style="margin:6px 0 0;">O total diz ${currency(total)} e os comprovantes somam ${currency(somaComprovantes)}. A diferença costuma vir da importação do site antigo, que trouxe o valor já pago sem os comprovantes atrás. Você pode acertar o total pela soma dos comprovantes — mas confira antes se o que falta não é um pagamento real que simplesmente nunca foi lançado aqui.</p>
        ${editavel ? `<button class="btn-primary btn-sm" style="margin-top:10px;" data-recalcular-total="${p.id}">Acertar total para ${currency(somaComprovantes)}</button>` : ""}
      </div>` : ""}

      ${pags.length === 0 ? `<p class="hint">Nenhum comprovante lançado por esta pessoa.</p>` : `
      <div class="table-scroll">
        <table>
          <thead><tr><th>Data</th><th>Quem pagou</th><th>Valor</th><th>Comprovante</th><th></th></tr></thead>
          <tbody>
            ${pags.map(pag => `
              <tr>
                <td><input type="date" class="pg-data" data-pag-id="${pag.id}" value="${esc(pag.data || "")}" ${editavel ? "" : "disabled"} style="min-width:150px;"></td>
                <td><input type="text" class="pg-pagador" data-pag-id="${pag.id}" value="${esc(pag.pix || "")}" ${editavel ? "" : "disabled"}></td>
                <td><input type="number" class="pg-valor" data-pag-id="${pag.id}" value="${pag.valor || 0}" min="0.01" step="0.01" ${editavel ? "" : "disabled"} style="min-width:110px;"></td>
                <td class="center">${pag.comprovanteUrl ? linkComprovante(pag, "ver") : '<span class="hint">—</span>'}</td>
                <td class="row-actions">
                  ${editavel ? `
                  <button class="btn-secondary btn-sm" data-salvar-pag="${pag.id}" data-dono="${p.id}">Salvar</button>
                  <button class="btn-ghost btn-sm" data-remover-pag="${pag.id}" data-dono="${p.id}">Remover</button>` : `<span class="muted-sm">só leitura</span>`}
                </td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>`}

      ${editavel ? `
      <div class="add-pay-form open" style="margin-top:12px;">
        <p class="card-sub" style="margin:0 0 10px;">Lançar um pagamento por ela (dinheiro em mãos, Pix que você conferiu no extrato)</p>
        <div class="grid-3">
          <div class="field"><label>Data</label><input type="date" id="novo-pag-data-${p.id}" value="${hojeISO()}"></div>
          <div class="field"><label>Valor (R$)</label><input type="number" id="novo-pag-valor-${p.id}" min="0.01" step="0.01"></div>
          <div class="field"><label>Quem pagou</label><input type="text" id="novo-pag-pagador-${p.id}" placeholder="${esc(fullName(p))}"></div>
        </div>
        <button class="btn-primary btn-sm" data-add-pag="${p.id}">Lançar pagamento</button>
      </div>` : ""}
      <p class="hint" style="margin-top:10px;">Toda alteração aqui já muda o total lançado — não depende do botão "Salvar" do cadastro acima.</p>
    `}
  </div>`;
}

/* ============================================================
   MIGRAÇÃO DO FORMATO ANTIGO
   ------------------------------------------------------------
   Reorganiza os dados que estavam todos "soltos" na raiz (/users, /posicoes,
   /ensaios, /musicas, /config/precos, /presencas) para dentro de uma edição,
   separando os dados permanentes de cada pessoa (/pessoas) dos dados daquele
   carnaval (/edicoes/{id}/inscricoes). Roda uma única vez.

   Os pagamentos individuais NÃO são movidos por aqui de propósito: as regras
   de segurança só deixam cada pessoa ler os próprios comprovantes (nem o admin
   vê os dos outros), então cada um leva os seus na primeira vez que entrar —
   ver migrarMeusPagamentos(). O total pago vai junto na inscrição, então
   nenhum saldo fica errado nesse meio-tempo.
   ============================================================ */
/* Grava uma lista de [referência, dados] respeitando o limite de 500 operações
   por lote do Firestore. Cada bloco é atômico; o conjunto não é — se um bloco
   falhar, quem chama decide o que fazer com o que já entrou. */
async function gravarEmBlocos(escritas, tamanhoDoBloco = 400, mesclar = false) {
  const enviar = async (fatia) => {
    const batch = writeBatch(db);
    // Com mesclar = true o documento existente é preservado e só os campos
    // passados mudam. Sem isso, um set apagaria o resto do cadastro.
    fatia.forEach(([ref, dados]) => batch.set(ref, dados, mesclar ? { merge: true } : undefined));
    await batch.commit();
  };
  for (let i = 0; i < escritas.length; i += tamanhoDoBloco) {
    const fatia = escritas.slice(i, i + tamanhoDoBloco);
    try {
      await enviar(fatia);
    } catch (err) {
      // Cada escrita faz o Firestore consultar outros documentos para avaliar a
      // regra (quem é o autor, em que status está a edição), e há um teto
      // dessas consultas por requisição. Um lote grande normalmente passa
      // porque são sempre os MESMOS documentos, mas não é garantido. Em vez de
      // deixar a importação inteira falhar — o que faz o admin perder a edição
      // recém-criada e entrar num ciclo —, reenvia em lotes pequenos.
      if (!err || err.code !== "permission-denied" || fatia.length <= 5) throw err;
      console.warn("lote grande recusado; reenviando em blocos de 5", err);
      for (let j = 0; j < fatia.length; j += 5) await enviar(fatia.slice(j, j + 5));
    }
  }
}

/* Cadastros que ainda guardam celular ou nascimento dentro de /pessoas — ou
   seja, legíveis por qualquer pessoa logada. É o que a separação abaixo resolve. */
function contatosExpostos() {
  return pessoasCache.filter(p => (p.celular || "").trim() || (p.dataNascimento || "").trim());
}

/* Inscrições que ainda guardam dinheiro ou isenção dentro de si — ou seja,
   legíveis por qualquer pessoa logada. É o que a separação abaixo resolve.
   Só conta o que tem conteúdo: inscrição com totalPago 0, sem plano e sem
   isenção não expõe nada e não entra na lista. */
function financeirosExpostos() {
  return inscricoesCache.filter(i =>
    numero(i.totalPago) > 0 || !!i.formaPagamento || i.isentoManual === true);
}

/* Passo único por carnaval: move o financeiro de cada inscrição para
   /edicoes/{eid}/financeiro e zera o campo na inscrição. Pode ser rodado
   quantas vezes for preciso — o que já foi separado não aparece na lista. */
async function separarFinanceiro() {
  const expostos = financeirosExpostos();
  const eid = edicaoCtxId();
  if (!eid || expostos.length === 0) { alert("Nenhuma inscrição deste carnaval está com dado de pagamento em local visível para todos. Nada a fazer."); return; }
  if (!confirm(`Mover forma de pagamento, valor pago e isenção de ${expostos.length} ${expostos.length === 1 ? "inscrição" : "inscrições"} para uma área restrita?\n\nDepois disso, esses dados só podem ser lidos pela própria pessoa e pela organização. Nada é apagado e nenhum valor muda — eles só saem de onde qualquer pessoa logada conseguia ler.`)) return;

  const escritas = [];
  expostos.forEach(i => {
    // não sobrescreve o que já estiver na área restrita e for mais recente
    const atual = financeiroCache[i.id] || {};
    const temDoc = Object.keys(atual).length > 0;
    escritas.push([P.financeiro(eid, i.id), {
      formaPagamento: (temDoc ? atual.formaPagamento : i.formaPagamento) || null,
      totalPago: numero(temDoc ? atual.totalPago : i.totalPago),
      isencaoManual: temDoc
        ? (atual.isencaoManual || (atual.isentoManual ? "isento" : null))
        : (i.isentoManual ? "isento" : null),
    }]);
  });
  try {
    await gravarEmBlocos(escritas);
    // só limpa a origem depois que a cópia entrou, para nunca ficar sem o dado.
    // Os campos ficam com valor neutro em vez de serem apagados: as regras da
    // inscrição ainda os conhecem, e um documento sem eles é tratado igual.
    await gravarEmBlocos(expostos.map(i => [P.inscricao(eid, i.id), {
      formaPagamento: null, totalPago: 0, isentoManual: false,
    }]), 400, true);
    showToast(`Pronto: o financeiro de ${expostos.length} ${expostos.length === 1 ? "inscrição" : "inscrições"} agora é restrito.`);
  } catch (err) {
    alert(friendlyFirestoreError(err));
  }
}

/* Passo único: move o contato de cada cadastro para /contatos e apaga o campo
   de /pessoas. Pode ser rodado quantas vezes for preciso — se não houver nada
   exposto, não faz nada; e um cadastro já separado não aparece na lista. */
async function separarContatos() {
  const expostos = contatosExpostos();
  if (expostos.length === 0) { alert("Nenhum cadastro está com celular ou data de nascimento em local visível para todos. Nada a fazer."); return; }
  if (!confirm(`Mover o celular e a data de nascimento de ${expostos.length} cadastro${expostos.length === 1 ? "" : "s"} para uma área restrita?\n\nDepois disso, esses dados só podem ser lidos pela própria pessoa e pela organização. Nada é apagado — só sai de onde qualquer pessoa logada conseguia ler.`)) return;

  const escritas = [];
  expostos.forEach(p => {
    const atual = contatosCache[p.id] || {};
    // não sobrescreve um contato já separado que esteja mais atualizado
    escritas.push([P.contato(p.id), {
      celular: atual.celular || p.celular || "",
      dataNascimento: dataNascimentoNormalizada(atual.dataNascimento || p.dataNascimento),
    }]);
  });
  try {
    await gravarEmBlocos(escritas);
    // só limpa a origem depois que a cópia entrou, para nunca ficar sem o dado
    await gravarEmBlocos(expostos.map(p => [P.pessoa(p.id), { celular: "", dataNascimento: "" }]), 400, true);
    showToast(`Pronto: contato de ${expostos.length} cadastro${expostos.length === 1 ? "" : "s"} agora é restrito.`);
  } catch (err) {
    alert(friendlyFirestoreError(err));
  }
}

async function migrarDoFormatoAntigo() {
  // As coleções antigas continuam existindo depois da importação (são só de
  // leitura, e o próprio SETUP.md orienta apagá-las à mão só depois de conferir
  // tudo). Por isso "existem dados antigos" NÃO serve de guarda: sem o teste
  // abaixo, um segundo clique recriaria tudo numa edição nova, sobrescreveria
  // cada /pessoas com os dados antigos — rebaixando admins promovidos depois —
  // e deixaria dois carnavais abertos ao mesmo tempo.
  const jaImportada = edicoesCache.find(e => e.migradaDoFormatoAntigo);
  if (jaImportada) {
    alert(`A importação já foi feita: os dados antigos estão no ${edicaoLabel(jaImportada)}.\n\nRodar de novo criaria uma edição duplicada e desfaria mudanças feitas depois (inclusive acessos concedidos no painel), por isso está bloqueado.\n\nSe precisar mesmo refazer, apague antes essa edição no Firebase Console.`);
    return;
  }
  // A edição importada nasce aberta. Se já houver outra aberta, o site passaria a
  // ter dois carnavais em andamento e qual deles os batuqueiros veem viraria
  // sorteio — então esse caso é barrado antes de começar.
  const aberta = edicaoAberta();
  if (aberta) {
    alert(`O ${edicaoLabel(aberta)} está aberto agora.\n\nA importação cria um carnaval já aberto, e o site não pode ter dois ao mesmo tempo. Encerre esse carnaval em "Gerenciar edições" antes de importar os dados antigos.`);
    return;
  }
  if (!confirm("Importar os dados do formato antigo para uma edição nova?\n\nIsso reorganiza os cadastros, posições, ensaios, músicas, valores e presenças que já existem. É feito uma única vez.")) return;
  try {
    const usersSnap = await getDocs(collection(db, "users"));
    if (usersSnap.docs.length === 0) {
      alert("Não encontrei nenhum cadastro no formato antigo. Nada a importar — provavelmente a migração já foi feita.");
      return;
    }

    const anoStr = prompt("De que ano é o carnaval desses dados?", String(new Date().getFullYear() + 1));
    if (!anoStr) return;
    const ano = parseInt(anoStr, 10);
    if (!ano || ano < 2000 || ano > 2100) { alert("Ano inválido."); return; }
    const eid = proximoEdicaoId(ano);

    const [posSnap, ensSnap, musSnap, precoSnap, presSnap] = await Promise.all([
      getDocs(collection(db, "posicoes")),
      getDocs(collection(db, "ensaios")),
      getDocs(collection(db, "musicas")),
      getDoc(doc(db, "config", "precos")),
      getDocs(collection(db, "presencas")),
    ]);

    const nomeEdicao = `Carnaval do Fogo e Paixão ${ano}`;

    // IMPORTANTE: a edição precisa ser criada e confirmada ANTES de gravar
    // qualquer coisa dentro dela. As regras de segurança de cada subcoleção
    // consultam o status da edição, e o Firestore avalia cada escrita de um
    // lote contra o estado anterior ao lote — se a edição fosse criada no mesmo
    // lote, essa consulta cairia num documento inexistente e tudo seria negado.
    await setDoc(P.edicao(eid), {
      ano, nome: nomeEdicao,
      dataDoCarnaval: "", status: "aberta",
      criadaEm: serverTimestamp(), migradaDoFormatoAntigo: true,
    });

    // Um writeBatch do Firestore aceita no máximo 500 operações. Uma bateria de
    // tamanho real estoura isso fácil só com as presenças (uma por pessoa por
    // ensaio: 40 pessoas × 12 ensaios já são 480), e o lote inteiro seria
    // recusado. Por isso as escritas são montadas numa lista e enviadas em
    // blocos.
    const escritas = [];
    usersSnap.docs.forEach(d => {
      const v = d.data();
      escritas.push([P.pessoa(d.id), {
        nome: v.nome || "", sobrenome: v.sobrenome || "", apelido: v.apelido || "", email: v.email || "",
        celular: "", dataNascimento: "",   // contato vai para /contatos, logo abaixo
        adminAccess: !!v.adminAccess, presencaAccess: !!v.presencaAccess,
        criadoEm: v.createdAt || serverTimestamp(),
      }]);
      escritas.push([P.contato(d.id), {
        celular: v.celular || "", dataNascimento: dataNascimentoNormalizada(v.dataNascimento),
      }]);
      escritas.push([P.financeiro(eid, d.id), {
        formaPagamento: v.formaPagamento || null, totalPago: numero(v.totalPago),
        isencaoManual: v.isentoManual ? "isento" : null,
      }]);
      escritas.push([P.inscricao(eid, d.id), {
        vaiTocar: respostaVaiTocar(v), posicao: v.posicao || "", posicaoOutro: v.posicaoOutro || "",
        camisa: v.camisa || "",
        // Sem data de inscrição de propósito: o formato antigo não guardava
        // quando a pessoa respondeu, e carimbar a hora da importação faria a
        // planilha afirmar que a bateria inteira se inscreveu no mesmo minuto.
        // Célula vazia quer dizer "não se sabe", que é a verdade aqui.
      }]);
    });

    posSnap.docs.forEach(d => escritas.push([P.posicao(eid, d.id), d.data()]));
    ensSnap.docs.forEach(d => escritas.push([P.ensaio(eid, d.id), d.data()]));
    musSnap.docs.forEach(d => escritas.push([P.musica(eid, d.id), d.data()]));
    if (precoSnap.exists()) escritas.push([P.precos(eid), precoSnap.data()]);
    presSnap.docs.forEach(d => escritas.push([P.presenca(eid, d.id), d.data()]));

    try {
      await gravarEmBlocos(escritas);
    } catch (err) {
      // Apagar o documento da edição desfaz a marca "já importada", deixando o
      // admin tentar de novo depois de resolver a causa. O que já tiver entrado
      // nas subcoleções é reescrito por cima na próxima tentativa, porque o id
      // da edição volta a ficar livre.
      await deleteDoc(P.edicao(eid)).catch(() => {});
      alert("A importação não foi concluída: " + friendlyFirestoreError(err) + "\n\nNada ficou valendo — pode tentar de novo.");
      return;
    }

    session.edicaoId = eid;
    ensureEdicaoListeners();
    showToast(`Dados importados para o ${nomeEdicao}!`);
    go("admin");
  } catch (err) {
    alert("Não foi possível importar: " + friendlyFirestoreError(err));
  }
}

/* Cada pessoa leva os próprios comprovantes de pagamento para a edição migrada
   na primeira vez que entra depois da migração — as regras só permitem que o
   dono leia os próprios pagamentos, então isso não pode ser feito pelo admin. */
async function migrarMeusPagamentos(eid) {
  if (!fbUser) return;
  try {
    const antigos = await getDocs(query(collection(db, "pagamentos"), where("uid", "==", fbUser.uid)));
    if (antigos.docs.length === 0) return;
    const jaMigrados = await getDocs(query(P.pagamentos(eid), where("uid", "==", fbUser.uid)));
    if (jaMigrados.docs.length > 0) return;
    // As regras exigem valor numérico e positivo em cada comprovante. Um único
    // lançamento antigo com valor em texto ("150,00") ou zerado faria o
    // Firestore recusar o LOTE INTEIRO — e a pessoa ficaria com o total
    // importado e nenhum comprovante na tela, sem ninguém perceber, porque o
    // erro só vai para o console. Por isso o valor é normalizado aqui e o que
    // não puder virar número positivo é deixado de fora, com aviso.
    const paraNumero = v => {
      if (typeof v === "number") return v;
      const n = parseFloat(String(v == null ? "" : v).replace(/\./g, "").replace(",", "."));
      return isNaN(n) ? 0 : n;
    };
    const validos = [], invalidos = [];
    antigos.docs.forEach(d => {
      const dados = { ...d.data(), valor: paraNumero(d.data().valor) };
      (dados.valor > 0 ? validos : invalidos).push({ id: d.id, dados });
    });
    if (invalidos.length) console.warn("comprovantes antigos sem valor válido, não migrados:", invalidos.map(x => x.id));
    if (validos.length === 0) return;
    const batch = writeBatch(db);
    validos.forEach(({ id, dados }) => batch.set(doc(P.pagamentos(eid), id), dados));
    await batch.commit();
  } catch (err) {
    console.warn("migração de pagamentos própria não realizada:", err);
  }
}

/* ============================================================
   EVENTOS
   ============================================================ */
function wireEvents() {
  // LANDING
  on("#btn-goto-register", "click", () => { session.draftUser = {}; go("register1"); });
  on("#btn-goto-login", "click", () => go("login"));
  // O e-mail digitado fica na sessão para não se perder quando um erro de
  // validação redesenha a tela. Senhas nunca são guardadas.
  on("#log-email", "input", e => { session.emailDigitado = e.target.value; });
  on("#reg-email", "input", e => { session.emailDigitado = e.target.value; });
  on("#back-to-landing", "click", () => go("landing"));
  on("#back-to-landing2", "click", () => go("landing"));
  on("#goto-register-from-login", "click", () => { session.draftUser = {}; go("register1"); });

  // REGISTER STEP 1 — cria a conta no Firebase Auth
  on("#form-register1", "submit", async e => {
    e.preventDefault();
    const email = $("#reg-email").value.trim().toLowerCase();
    const senha = $("#reg-senha").value;
    const senha2 = $("#reg-senha2").value;
    if (senha.length < 6) { session.errors.register1 = "A senha precisa ter pelo menos 6 caracteres."; render(); return; }
    if (senha !== senha2) { session.errors.register1 = "As senhas não coincidem."; render(); return; }
    session.busy.register1 = true; render();
    try {
      await createUserWithEmailAndPassword(auth, email, senha);
      session.errors.register1 = null;
      session.draftUser = { email };
    } catch (err) {
      session.errors.register1 = friendlyAuthError(err);
    }
    session.busy.register1 = false;
    render();
  });

  // REGISTER STEP 2 — cria só /pessoas/{uid}, com os dados que valem para sempre.
  // A participação em um carnaval específico é o passo seguinte, na tela de
  // inscrição. Cada campo alterado atualiza o rascunho local (session.draftUser)
  // para que um redesenho em segundo plano não apague o que já foi preenchido.
  Object.entries({ "c-nome": "nome", "c-sobrenome": "sobrenome", "c-apelido": "apelido", "c-celular": "celular" })
    .forEach(([id, campo]) => { on(`#${id}`, "input", e => { draftUser()[campo] = e.target.value; }); });
  ["c-datanasc-dia", "c-datanasc-mes", "c-datanasc-ano"].forEach(id => {
    on(`#${id}`, "change", () => { draftUser().dataNascimento = lerDataNascimento("c-datanasc"); });
  });
  on("#form-register2", "submit", async e => {
    e.preventDefault();
    const dataNascimento = lerDataNascimento("c-datanasc");
    if (!dataNascimento) { session.errors.register2 = "Preencha dia, mês e ano de nascimento."; render(); return; }
    const pessoa = {
      email: fbUser.email,
      nome: $("#c-nome").value.trim(), sobrenome: $("#c-sobrenome").value.trim(),
      apelido: $("#c-apelido").value.trim(),
      adminAccess: false, presencaAccess: false,
      criadoEm: serverTimestamp(),
    };
    // Celular e nascimento vão para /contatos, que só o dono e a organização
    // leem. Em /pessoas eles apareceriam para qualquer pessoa logada.
    const contato = { celular: $("#c-celular").value.trim(), dataNascimento };
    session.busy.register2 = true; render();
    try {
      const batch = writeBatch(db);
      batch.set(P.pessoa(fbUser.uid), pessoa);
      batch.set(P.contato(fbUser.uid), contato);
      await batch.commit();
      session.errors.register2 = null;
      // Marca que a próxima tela (inscrição) é a continuação do cadastro, e não a
      // renovação anual de quem já é da bateria — muda só o texto e os passinhos.
      session.acabouDeCadastrar = !!edicaoAberta();
      session.view = "batuqueiro";
    } catch (err) {
      session.errors.register2 = friendlyFirestoreError(err);
    }
    session.busy.register2 = false;
    render();
  });

  // CONFIRMAÇÃO DE INSCRIÇÃO NUMA EDIÇÃO
  // Cada campo alterado também atualiza o rascunho local (session.draftInscricao),
  // sem chamar render(). É o mesmo cuidado usado nas telas de posições e músicas:
  // se algo redesenhar a tela enquanto a pessoa preenche (por exemplo, outro
  // batuqueiro se inscrevendo naquele instante, o que chega em tempo real), o que
  // ela já escolheu não é perdido.
  on("#insc-posicao", "change", e => {
    $("#insc-wrap-posicao-outro").style.display = e.target.value === "Outro" ? "block" : "none";
    draftInscricao().posicao = e.target.value;
  });
  on("#insc-posicao-outro", "input", e => { draftInscricao().posicaoOutro = e.target.value; });
  onAll("#insc-radio-vaitocar .radio-pill", "click", el => {
    $("#insc-radio-vaitocar").querySelectorAll(".radio-pill").forEach(x => x.classList.remove("active"));
    el.classList.add("active");
    draftInscricao().vaiTocar = el.dataset.val;
  });
  onAll("#insc-radio-camisa .radio-pill", "click", el => {
    $("#insc-radio-camisa").querySelectorAll(".radio-pill").forEach(x => x.classList.remove("active"));
    el.classList.add("active");
    draftInscricao().camisa = el.dataset.val;
  });
  on("#form-inscricao", "submit", async e => {
    e.preventDefault();
    const ed = edicaoCtx();
    const vaiTocar = $("#insc-radio-vaitocar .radio-pill.active")?.dataset.val;
    const camisa = $("#insc-radio-camisa .radio-pill.active")?.dataset.val;
    if (!vaiTocar || !camisa) { session.errors.inscricao = "Preencha se vai tocar neste carnaval e o tamanho da camisa."; render(); return; }
    session.busy.inscricao = true; render();
    try {
      const dadosDoAno = {
        vaiTocar, posicao: $("#insc-posicao").value,
        posicaoOutro: $("#insc-posicao-outro") ? $("#insc-posicao-outro").value.trim() : "",
        camisa,
      };
      // Se a inscrição JÁ existe, este formulário só pode atualizar os dados do
      // ano — nunca reescrever o documento inteiro. Um setDoc completo zeraria
      // forma de pagamento e valor pago de quem já tinha pago, e essa tela chega
      // a aparecer por um instante durante o carregamento: bastava um clique
      // apressado ali para apagar o pagamento da pessoa.
      const jaEstavaInscrito = estouInscrito();
      if (jaEstavaInscrito) {
        await updateDoc(P.inscricao(ed.id, fbUser.uid), dadosDoAno);
      } else {
        await setDoc(P.inscricao(ed.id, fbUser.uid), {
          ...dadosDoAno, inscritoEm: serverTimestamp(),
        });
      }
      // Se a pessoa já tinha comprovantes nesta edição (foi tirada e voltou, ou
      // o admin apagou a inscrição por engano), o total precisa voltar junto —
      // senão ela é cobrada de novo com os próprios comprovantes na tela.
      // A inscrição nasce com 0 porque as regras exigem isso; a soma entra numa
      // segunda escrita, que as regras aceitam por só aumentar o total.
      const jaPago = jaEstavaInscrito ? 0 : myPagamentos.reduce((soma, p) => soma + numero(p.valor), 0);
      if (jaPago > 0) {
        try { await setDoc(P.financeiro(ed.id, fbUser.uid), { totalPago: jaPago }, { merge: true }); }
        catch (err) { console.warn("total já pago não pôde ser recomposto:", err); }
      }
      session.errors.inscricao = null;
      session.draftInscricao = null;
      session.draftInscricaoDeEdicao = null;
      session.acabouDeCadastrar = false;
      showToast(`Inscrição confirmada no ${edicaoLabel(ed)}!`);
    } catch (err) {
      session.errors.inscricao = friendlyFirestoreError(err);
    }
    session.busy.inscricao = false;
    render();
  });

  // LOGIN
  on("#form-login", "submit", async e => {
    e.preventDefault();
    const email = $("#log-email").value.trim().toLowerCase();
    const senha = $("#log-senha").value;
    session.busy.login = true; render();
    try {
      await signInWithEmailAndPassword(auth, email, senha);
      session.errors.login = null;
    } catch (err) {
      session.errors.login = friendlyAuthError(err);
    }
    session.busy.login = false;
    render();
  });
  on("#btn-forgot-password", "click", async () => {
    const email = ($("#log-email")?.value || "").trim().toLowerCase();
    if (!email) { alert("Digite seu e-mail no campo acima primeiro."); return; }
    try { await sendPasswordResetEmail(auth, email); showToast("Enviamos um e-mail para redefinir sua senha."); }
    catch (err) { alert(friendlyAuthError(err)); }
  });

  // HEADER / NAVEGAÇÃO
  on("#btn-logout", "click", async () => { await signOut(auth); go("landing"); });
  on("#btn-goto-admin", "click", () => go("admin"));
  on("#btn-back-batuqueiro", "click", () => go("batuqueiro"));
  on("#btn-goto-posicoes", "click", () => { session.posicoesDraft = null; go("admin-posicoes"); });
  on("#btn-back-admin", "click", () => { session.posicoesDraft = null; go("admin"); });
  on("#btn-goto-musicas", "click", () => { session.musicasDraft = null; go("admin-musicas"); });
  on("#btn-back-admin6", "click", () => { session.musicasDraft = null; go("admin"); });
  on("#btn-goto-pessoas", "click", () => go("admin-pessoas"));
  on("#btn-back-admin2", "click", () => go("admin"));
  on("#btn-goto-precos", "click", () => go("admin-precos"));
  on("#btn-back-admin3", "click", () => go("admin"));
  on("#btn-goto-ensaios", "click", () => go("admin-ensaios"));
  on("#btn-back-admin4", "click", () => go("admin"));
  on("#btn-goto-relatorio", "click", () => go("admin-relatorio"));
  on("#btn-back-admin5", "click", () => go("admin"));
  on("#btn-goto-edicoes", "click", () => go("admin-edicoes"));
  on("#btn-back-admin7", "click", () => { session.novaEdicaoAberta = false; go("admin"); });
  on("#btn-goto-historico-geral", "click", () => { go("admin-historico"); if (!session.histGeral) carregarHistoricoGeral(); });
  on("#btn-back-admin8", "click", () => go("admin"));
  on("#btn-recarregar-historico", "click", () => carregarHistoricoGeral());

  // Filtro do histórico geral: filtra as linhas direto no DOM, sem chamar render().
  // Redesenhar a tela a cada tecla faria o campo perder o foco e o cursor — e o
  // termo fica guardado na sessão para o caso de a tela ser redesenhada por outro
  // motivo, de modo que o filtro sobrevive a isso também.
  on("#hist-filtro", "input", e => {
    const termo = e.target.value.trim().toLowerCase();
    session.histFiltro = e.target.value;
    ["hist-pessoas-tbody", "hist-musicas-tbody"].forEach(tbodyId => {
      document.querySelectorAll(`#${tbodyId} tr[data-hist-nome]`).forEach(tr => {
        tr.style.display = tr.dataset.histNome.includes(termo) ? "" : "none";
      });
    });
    atualizarRodapesHistorico();
  });
  on("#btn-voltar-edicao-aberta", "click", () => { const a = edicaoAberta(); if (a) trocarEdicaoCtx(a.id); });

  on("#btn-exportar-csv", "click", exportarCSV);
  on("#btn-exportar-xlsx", "click", exportarXLSX);
  on("#relatorio-limpar-filtros", "click", () => {
    session.relatorioFiltroStatus = []; session.relatorioFiltroPosicao = [];
    session.relatorioFiltroPago = []; session.relatorioFiltroSaldo = [];
    session.multiAberto = null;
    render();
  });
  on("#admin-troca-edicao", "change", e => trocarEdicaoCtx(e.target.value));

  // HISTÓRICO
  on("#btn-goto-historico", "click", () => { session.historico = null; go("historico"); carregarHistorico(); });
  on("#btn-back-from-historico", "click", () => go("batuqueiro"));

  /* ---------- WikiBrega ---------- */
  on("#btn-goto-wiki", "click", () => { session.wikiBusca = ""; go("wiki"); });
  on("#btn-wiki-voltar", "click", () => go("batuqueiro"));
  on("#btn-wiki-lista", "click", () => {
    session.wikiId = null; session.wikiEditando = false; session.wikiDraft = null;
    session.wikiHistoricoAberto = false; session.wikiVersaoAberta = null;
    session.wikiComentarioDraft = "";
    wikiAberto = null;
    go("wiki");
  });
  // A busca só mexe no estado e redesenha por fora, para não perder o foco.
  on("#wiki-busca", "input", e => { session.wikiBusca = e.target.value; renderExterno(); });
  onAll("[data-abrir-verbete]", "click", el => {
    session.wikiId = el.dataset.abrirVerbete;
    session.wikiEditando = false; session.wikiDraft = null;
    session.wikiHistoricoAberto = false; session.wikiVersaoAberta = null;
    // O comentário pela metade pertence ao verbete em que estava sendo escrito:
    // levá-lo junto fazia o texto reaparecer na caixa de outro verbete, onde
    // bastava um clique para publicá-lo fora de contexto.
    session.wikiComentarioDraft = "";
    wikiAberto = null;
    go("wiki-verbete");
  });

  on("#btn-wiki-novo", "click", async () => {
    const titulo = prompt("Sobre o que é o verbete? (ex: \"Como nasceu o Fogo e Paixão\", \"Eva (música)\", \"Ensaio da chuva de 2023\")");
    if (titulo === null) return;
    const limpo = titulo.trim().slice(0, WIKI_TITULO_MAX);
    if (!limpo) return;
    try {
      const ref = await addDoc(P.wiki(), {
        titulo: limpo, texto: "",
        criadoPor: fbUser.uid, criadoEm: serverTimestamp(),
        atualizadoPor: fbUser.uid, atualizadoEm: serverTimestamp(),
      });
      session.wikiId = ref.id;
      session.wikiComentarioDraft = "";
      session.wikiEditando = true;
      session.wikiDraft = { titulo: limpo, texto: "" };
      wikiAberto = { id: ref.id, midias: [], versoes: [], comentarios: [] };
      go("wiki-verbete");
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });

  on("#btn-wiki-editar", "click", () => {
    const v = (wikiCache || []).find(x => x.id === session.wikiId);
    session.wikiDraft = { titulo: (v && v.titulo) || "", texto: (v && v.texto) || "" };
    session.wikiEditando = true;
    render();
  });
  on("#btn-wiki-cancelar", "click", () => {
    session.wikiEditando = false; session.wikiDraft = null;
    render();
  });
  // Os campos só atualizam o rascunho local: a tela pode ser redesenhada por
  // outro motivo (alguém mexeu em outro verbete) e o texto digitado tem de
  // continuar onde está.
  on("#wiki-titulo", "input", e => {
    if (!session.wikiDraft) session.wikiDraft = { titulo: "", texto: "" };
    session.wikiDraft.titulo = e.target.value;
  });
  on("#wiki-texto", "input", e => {
    if (!session.wikiDraft) session.wikiDraft = { titulo: "", texto: "" };
    session.wikiDraft.texto = e.target.value;
  });

  on("#btn-wiki-salvar", "click", async () => {
    if (session.wikiSalvando) return;
    const id = session.wikiId;
    const atual = (wikiCache || []).find(x => x.id === id);
    if (!id || !atual) return;
    const draft = session.wikiDraft || { titulo: "", texto: "" };
    const titulo = (draft.titulo || "").trim().slice(0, WIKI_TITULO_MAX);
    const texto = (draft.texto || "").slice(0, WIKI_TEXTO_MAX);
    if (!titulo) { alert("O verbete precisa de um título."); return; }
    if (titulo === (atual.titulo || "") && texto === (atual.texto || "")) {
      session.wikiEditando = false; session.wikiDraft = null; render(); return;
    }
    session.wikiSalvando = true; render();
    try {
      // A versão ANTERIOR é arquivada junto com a gravação da nova: é o que
      // permite desfazer. Vai no mesmo lote, para não existir estado em que o
      // texto novo entrou e o histórico se perdeu.
      const batch = writeBatch(db);
      batch.set(doc(P.versoes(id)), {
        titulo: atual.titulo || "", texto: atual.texto || "",
        por: atual.atualizadoPor || atual.criadoPor || fbUser.uid,
        em: atual.atualizadoEm || atual.criadoEm || serverTimestamp(),
      });
      batch.update(P.verbete(id), {
        titulo, texto, atualizadoPor: fbUser.uid, atualizadoEm: serverTimestamp(),
      });
      await batch.commit();
      session.wikiEditando = false; session.wikiDraft = null;
      wikiAberto = null;
      showToast("Verbete salvo. A versão anterior ficou no histórico.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
    session.wikiSalvando = false;
    render();
  });

  on("#btn-wiki-remover", "click", async () => {
    const id = session.wikiId;
    const v = (wikiCache || []).find(x => x.id === id);
    if (!id || !v) return;
    if (!confirm(`Remover o verbete "${v.titulo || ""}"?\n\nO texto, o histórico de alterações e a conversa somem junto. As fotos e áudios deixam de aparecer no site; os arquivos em si continuam no armazenamento do bloco até serem apagados pelo Firebase Console.`)) return;
    try {
      // O Firestore NÃO apaga subcoleção junto com o documento: sem isto, o
      // histórico, os comentários e as referências de mídia ficariam no banco
      // para sempre, invisíveis e impossíveis de achar pela tela.
      const [vers, coms, mids] = await Promise.all([
        getDocs(P.versoes(id)), getDocs(P.comentarios(id)), getDocs(P.midias(id)),
      ]);
      const filhos = [
        ...vers.docs.map(d => P.versao(id, d.id)),
        ...coms.docs.map(d => P.comentario(id, d.id)),
        ...mids.docs.map(d => P.midia(id, d.id)),
      ];
      // Em blocos de 400: o lote do Firestore trava em 500 operações, e um
      // verbete antigo pode ter mais versões do que isso.
      for (let i = 0; i < filhos.length; i += 400) {
        const lote = writeBatch(db);
        filhos.slice(i, i + 400).forEach(ref => lote.delete(ref));
        await lote.commit();
      }
      await deleteDoc(P.verbete(id));
      session.wikiId = null; session.wikiEditando = false; session.wikiDraft = null;
      wikiAberto = null;
      showToast("Verbete removido.");
      go("wiki");
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });

  on("#btn-wiki-historico", "click", () => {
    session.wikiHistoricoAberto = !session.wikiHistoricoAberto;
    session.wikiVersaoAberta = null;
    render();
  });
  onAll("[data-ver-versao]", "click", el => {
    const id = el.dataset.verVersao;
    session.wikiVersaoAberta = session.wikiVersaoAberta === id ? null : id;
    render();
  });
  onAll("[data-restaurar-versao]", "click", async el => {
    const vid = el.dataset.restaurarVersao;
    const id = session.wikiId;
    const atual = (wikiCache || []).find(x => x.id === id);
    const versao = wikiAberto && wikiAberto.versoes.find(x => x.id === vid);
    if (!id || !atual || !versao) return;
    if (!confirm(`Restaurar a versão de ${dataHoraBRdoCarimbo(versao.em)}?\n\nO texto que está no ar agora vira mais uma entrada do histórico — nada se perde.`)) return;
    try {
      const batch = writeBatch(db);
      batch.set(doc(P.versoes(id)), {
        titulo: atual.titulo || "", texto: atual.texto || "",
        por: atual.atualizadoPor || atual.criadoPor || fbUser.uid,
        em: atual.atualizadoEm || atual.criadoEm || serverTimestamp(),
      });
      batch.update(P.verbete(id), {
        titulo: versao.titulo || "", texto: versao.texto || "",
        atualizadoPor: fbUser.uid, atualizadoEm: serverTimestamp(),
      });
      await batch.commit();
      wikiAberto = null;
      showToast("Versão restaurada.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  });

  on("#btn-wiki-subir", "click", async () => {
    if (session.wikiSubindo) return;
    const id = session.wikiId;
    const campo = $("#wiki-arquivo");
    const escolhidos = campo && campo.files ? [...campo.files] : [];
    if (!id || !escolhidos.length) { alert("Escolha uma foto ou um áudio primeiro."); return; }
    if (escolhidos.length > MAX_ARQUIVOS_POR_VEZ) {
      alert(`São ${escolhidos.length} arquivos de uma vez, e o limite por envio é ${MAX_ARQUIVOS_POR_VEZ}.\n\nMande em levas: o navegador do celular costuma travar com lote grande, e assim você vê o que já subiu em vez de perder tudo no meio.`);
      return;
    }
    const legenda = ($("#wiki-legenda") ? $("#wiki-legenda").value : "").trim().slice(0, 200);

    // Um a um, em ordem: assim a barra de progresso diz a verdade, uma foto
    // ruim no meio não derruba as outras, e o que já subiu fica subido. Em
    // paralelo seria mais rápido no wi-fi e pior em tudo o mais.
    session.wikiSubindo = true;
    session.wikiProgresso = `1 de ${escolhidos.length}`;
    render();
    const recusados = [];
    let enviados = 0;
    for (let i = 0; i < escolhidos.length; i++) {
      const file = escolhidos[i];
      session.wikiProgresso = `${i + 1} de ${escolhidos.length}`;
      if (escolhidos.length > 1) render();
      const ehImagem = file.type.startsWith("image/");
      const ehAudio = file.type.startsWith("audio/");
      if (!ehImagem && !ehAudio) { recusados.push(`${file.name}: não é foto nem áudio`); continue; }
      try {
        const pronto = ehImagem ? await reduzirImagem(file) : file;
        const limite = (ehImagem ? MAX_MB_IMAGEM : MAX_MB_AUDIO) * 1024 * 1024;
        if (pronto.size > limite) {
          recusados.push(`${file.name}: ${(pronto.size / 1024 / 1024).toFixed(1)} MB, acima do limite de ${ehImagem ? MAX_MB_IMAGEM : MAX_MB_AUDIO} MB`);
          continue;
        }
        // O uid entra no CAMINHO porque a regra do Storage não consegue
        // consultar o banco: é pelo caminho que ela sabe quem pode apagar o
        // arquivo depois.
        const nomeLimpo = file.name.replace(/[^a-zA-Z0-9.\-_]/g, "_").slice(-60);
        const caminho = `wiki/${id}/${fbUser.uid}/${Date.now()}-${i}-${nomeLimpo}`;
        const alvo = storageRef(storage, caminho);
        await uploadBytes(alvo, pronto, { contentType: pronto.type });
        const url = await getDownloadURL(alvo);
        await addDoc(P.midias(id), {
          tipo: ehImagem ? "imagem" : "audio",
          url, caminho, legenda, por: fbUser.uid, em: serverTimestamp(),
        });
        enviados++;
      } catch (err) {
        recusados.push(`${file.name}: ${err && err.message ? err.message : friendlyFirestoreError(err)}`);
      }
    }
    if (campo) campo.value = "";
    if ($("#wiki-legenda")) $("#wiki-legenda").value = "";
    wikiAberto = null;
    wikiMidiasCache[id] = undefined;
    session.wikiSubindo = false;
    session.wikiProgresso = "";
    // O que subiu, subiu — o aviso é sobre o que ficou de fora, com o nome do
    // arquivo, para a pessoa saber qual repetir em vez de mandar tudo de novo.
    if (recusados.length) {
      alert(`${enviados ? `${enviados} ${enviados === 1 ? "arquivo entrou" : "arquivos entraram"} no verbete.` : "Nenhum arquivo entrou."}\n\nFicaram de fora:\n${recusados.join("\n")}`);
    } else if (enviados) {
      showToast(enviados === 1 ? "Arquivo enviado." : `${enviados} arquivos enviados.`);
    }
    render();
  });

  // O texto do comentário fica no estado enquanto é digitado: a tela pode ser
  // redesenhada por outro motivo (alguém salvou outro verbete) e o que a pessoa
  // escreveu não pode sumir junto.
  on("#wiki-comentario", "input", e => { session.wikiComentarioDraft = e.target.value; });
  on("#btn-wiki-comentar", "click", async () => {
    if (session.wikiComentando) return;
    const id = session.wikiId;
    const texto = (session.wikiComentarioDraft || "").trim().slice(0, WIKI_COMENTARIO_MAX);
    if (!id || !texto) { alert("Escreva alguma coisa antes de enviar."); return; }
    session.wikiComentando = true; render();
    try {
      await addDoc(P.comentarios(id), { texto, por: fbUser.uid, em: serverTimestamp() });
      session.wikiComentarioDraft = "";
      wikiAberto = null;
      showToast("Comentário publicado.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
    session.wikiComentando = false;
    render();
  });
  onAll("[data-remover-comentario]", "click", async el => {
    const cid = el.dataset.removerComentario;
    const id = session.wikiId;
    if (!id || !cid) return;
    if (!confirm("Apagar este comentário? Não dá para desfazer.")) return;
    try {
      await deleteDoc(P.comentario(id, cid));
      wikiAberto = null;
      showToast("Comentário apagado.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  });

  /* Foto grande. O estado é da sessão, não do DOM: assim um dado que chegue em
     tempo real (alguém comentou) redesenha a tela sem fechar a foto na cara de
     quem está olhando. */
  onAll("[data-ampliar-foto]", "click", el => {
    session.wikiFotoAberta = { verbeteId: el.dataset.verbeteFoto || session.wikiId, midiaId: el.dataset.ampliarFoto };
    render();
  });
  onAll("[data-fechar-foto]", "click", () => { session.wikiFotoAberta = null; render(); });
  /* Clique no fundo escuro fecha; clique nas setas, na foto ou no botão de
     baixar sobe até o fundo por bolha e NÃO pode fechar - daí o alvo exato. */
  document.querySelectorAll("[data-fundo-foto]").forEach(el => el.addEventListener("click", e => {
    if (e.target === el) { session.wikiFotoAberta = null; render(); }
  }));
  onAll("[data-foto-vizinha]", "click", el => {
    const passo = Number(el.dataset.fotoVizinha) || 1;
    const alvo = session.wikiFotoAberta;
    if (!alvo) return;
    const fotos = (wikiMidiasCache[alvo.verbeteId] || []).filter(m => m.tipo === "imagem");
    const i = fotos.findIndex(m => m.id === alvo.midiaId);
    if (i < 0 || fotos.length < 2) return;
    // dá a volta: na última, a próxima é a primeira
    const prox = (i + passo + fotos.length) % fotos.length;
    session.wikiFotoAberta = { verbeteId: alvo.verbeteId, midiaId: fotos[prox].id };
    render();
  });

  /* Baixar a foto ou o áudio. O arquivo mora no Storage, em outro domínio, e
     navegador nenhum obedece ao atributo download entre domínios: o clique
     abriria a imagem numa aba em vez de salvar. Então o site busca o arquivo e
     entrega como download de verdade — e, quando o navegador barra a busca
     (CORS não configurado no bucket), cai para abrir em outra aba dizendo o que
     fazer, em vez de não fazer nada. */
  onAll("[data-baixar-midia]", "click", async el => {
    const url = el.dataset.baixarMidia;
    const nome = el.dataset.nomeArquivo || "arquivo";
    if (!url) return;
    const original = el.textContent;
    el.textContent = "Baixando...";
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error("resposta " + resp.status);
      baixarArquivo(nome, await resp.blob());
    } catch (err) {
      console.warn("download direto não rolou, abrindo em outra aba:", err);
      window.open(url, "_blank", "noopener");
      showToast("Abri o arquivo em outra aba — toque e segure (ou botão direito) para salvar.");
    }
    el.textContent = original;
  });

  onAll("[data-remover-midia]", "click", async el => {
    const mid = el.dataset.removerMidia;
    const id = session.wikiId;
    const m = wikiAberto && wikiAberto.midias.find(x => x.id === mid);
    if (!id || !m) return;
    if (!confirm("Remover do verbete?")) return;
    try {
      await deleteDoc(P.midia(id, mid));
      // O arquivo em si só pode ser apagado por quem o subiu — a regra do
      // Storage usa o uid que está no caminho. Quando a organização remove a
      // foto de outra pessoa, ela some do site e o arquivo fica no bucket;
      // está documentado no SETUP, com o caminho para apagar no Console.
      if (fbUser && m.por === fbUser.uid && m.caminho) {
        try { await deleteObject(storageRef(storage, m.caminho)); }
        catch (err) { console.warn("arquivo não apagado do Storage:", err); }
      }
      wikiAberto = null;
      showToast("Removido do verbete.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  });

  // BATUQUEIRO — meus dados
  on("#btn-edit-data", "click", () => { session.editingMyData = true; render(); });
  on("#btn-cancel-edit", "click", () => { session.editingMyData = false; render(); });
  on("#e-posicao", "change", e => { $("#edit-wrap-posicao-outro").style.display = e.target.value === "Outro" ? "block" : "none"; });
  onAll("#edit-radio-vaitocar .radio-pill", "click", el => {
    $("#edit-radio-vaitocar").querySelectorAll(".radio-pill").forEach(x => x.classList.remove("active"));
    el.classList.add("active");
  });
  onAll("#edit-radio-camisa .radio-pill", "click", el => {
    $("#edit-radio-camisa").querySelectorAll(".radio-pill").forEach(x => x.classList.remove("active"));
    el.classList.add("active");
  });
  on("#form-edit-mydata", "submit", async e => {
    e.preventDefault();
    const u = perfilMesclado();
    const eid = edicaoCtxId();
    // Os dados permanentes vão para /pessoas; os que mudam a cada carnaval vão
    // para a inscrição daquela edição.
    const pessoaPatch = {
      nome: $("#e-nome").value.trim(), sobrenome: $("#e-sobrenome").value.trim(),
      apelido: $("#e-apelido").value.trim(),
      // zera o que possa ter sobrado do formato em que o contato ficava aqui:
      // salvar os próprios dados já limpa o vazamento para este cadastro.
      celular: "", dataNascimento: "",
    };
    const contatoPatch = {
      celular: $("#e-celular").value.trim(),
      dataNascimento: lerDataNascimento("e-datanasc") || dataNascimentoNormalizada(u.dataNascimento),
    };
    const inscricaoPatch = {
      vaiTocar: $("#edit-radio-vaitocar .radio-pill.active")?.dataset.val || u.vaiTocar,
      posicao: $("#e-posicao").value,
      posicaoOutro: $("#e-posicao-outro") ? $("#e-posicao-outro").value.trim() : "",
      camisa: $("#edit-radio-camisa .radio-pill.active")?.dataset.val || u.camisa,
    };
    try {
      const batch = writeBatch(db);
      if (myPessoa) {
        batch.update(P.pessoa(fbUser.uid), pessoaPatch);
      } else {
        // Cadastro ainda só no formato antigo: um update falharia por não existir
        // documento. Cria o registro novo já preservando os acessos do antigo.
        batch.set(P.pessoa(fbUser.uid), {
          ...pessoaPatch,
          email: (myLegado && myLegado.email) || fbUser.email,
          adminAccess: !!(myLegado && myLegado.adminAccess),
          // As regras só deixam alguém criar o PRÓPRIO cadastro sem privilégios
          // (é o que impede autopromoção). Copiar presencaAccess do formato
          // antigo aqui fazia o Firestore recusar a gravação inteira, e quem
          // tinha só esse acesso não conseguia salvar "Meus dados" antes da
          // importação. Não se perde nada: até importar, o acesso continua
          // valendo pelo cadastro antigo (nas regras e no app), e a importação
          // grava o valor definitivo.
          presencaAccess: souAdmin() ? !!(myLegado && myLegado.presencaAccess) : false,
          criadoEm: serverTimestamp(),
        });
      }
      batch.set(P.contato(fbUser.uid), contatoPatch, { merge: true });
      if (eid && estouInscrito()) batch.update(P.inscricao(eid, fbUser.uid), inscricaoPatch);
      await batch.commit();
      session.editingMyData = false;
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  });

  // BATUQUEIRO — escolha / troca de forma de pagamento
  onAll("#plan-picker .plan-pill", "click", async el => {
    const eid = edicaoCtxId();
    try { await setDoc(P.financeiro(eid, fbUser.uid), { formaPagamento: el.dataset.plano }, { merge: true }); }
    catch (err) { alert(friendlyFirestoreError(err)); }
  });
  on("#btn-change-plan", "click", async () => {
    // Segunda barreira, além de o botão nem ser desenhado nesse caso: trocar de
    // plano depois de já ter pago mudaria o valor devido deixando o pagamento
    // registrado no ar.
    if (totalPago(perfilMesclado()) > 0) {
      alert("Você já registrou um pagamento nesta forma de pagamento, então ela não pode mais ser trocada.");
      return;
    }
    if (!confirm("Alterar a forma de pagamento? O valor total devido será recalculado.")) return;
    const eid = edicaoCtxId();
    try { await setDoc(P.financeiro(eid, fbUser.uid), { formaPagamento: null }, { merge: true }); }
    catch (err) { alert(friendlyFirestoreError(err)); }
  });

  // BATUQUEIRO — pagamento
  /* ---- encomenda de peles e adesivos (área do batuqueiro) ---- */
  onAll("#pedido-radio-quer .radio-pill", "click", el => {
    // Marca a escolha no DOM antes de redesenhar. Sem isto, a fotografia dos
    // formulários (que preserva o que está digitado) é tirada com NENHUMA
    // opção marcada e, ao ser reposta por cima do HTML novo, apaga o destaque
    // que o render acabou de pôr — a pessoa clica em "Sim" e nada acende.
    $("#pedido-radio-quer").querySelectorAll(".radio-pill").forEach(x => x.classList.remove("active"));
    el.classList.add("active");
    pedidoDraft().quer = el.dataset.val;
    // Redesenha: escolher "Sim" abre a tabela de itens, "Não" fecha. Externo,
    // para o que já estava digitado nos campos não se perder.
    renderExterno();
  });
  onAll("[data-ampliar-imagem]", "click", el => { session.imagemAberta = el.dataset.ampliarImagem; render(); });
  onAll("[data-fechar-imagem]", "click", () => { session.imagemAberta = null; render(); });
  document.querySelectorAll("[data-fundo-imagem]").forEach(el => el.addEventListener("click", e => {
    // Só o fundo fecha; clique na própria imagem, não.
    if (e.target === el) { session.imagemAberta = null; render(); }
  }));

  on("#pedido-novo-item", "change", e => { session.pedidoNovoItem = e.target.value; });
  on("#pedido-nova-qtd", "input", e => { session.pedidoNovaQtd = e.target.value; });
  on("#btn-pedido-acrescentar", "click", () => {
    const sel = $("#pedido-novo-item");
    const id = sel ? sel.value : "";
    if (!id) return;
    const campo = $("#pedido-nova-qtd");
    const n = Math.max(1, Math.min(20, Math.floor(Number(campo ? campo.value : 1) || 1)));
    const d = pedidoDraft();
    // Item que já está na lista soma em vez de criar linha repetida: duas
    // linhas da mesma pele confundiriam na hora de conferir a entrega.
    const antes = Number(d.itens[id]) || 0;
    d.itens[id] = Math.min(20, antes + n);
    session.pedidoNovoItem = "";
    session.pedidoNovaQtd = 1;
    if (antes) showToast("Esse item já estava na sua lista — somei a quantidade.");
    render();
  });
  onAll("[data-remover-item-pedido]", "click", el => {
    const d = pedidoDraft();
    delete d.itens[el.dataset.removerItemPedido];
    render();
  });
  onAll("[data-item-pedido]", "input", el => {
    const id = el.dataset.itemPedido;
    // Quantidade é número inteiro e não negativa: o campo do navegador aceita
    // "-3" e "2e4" digitados na unha, e isso vira total negativo no caixa.
    const n = Math.max(1, Math.min(20, Math.floor(Number(el.value) || 1)));
    pedidoDraft().itens[id] = n;
    // Só o total é recalculado na hora; redesenhar a tela inteira a cada tecla
    // tiraria o foco do campo que está sendo digitado.
    const d = pedidoDraft();
    const elTotal = $("#pedido-total"), elUnid = $("#pedido-unidades");
    if (elTotal) elTotal.textContent = currency(totalDoPedido(d.itens));
    if (elUnid) elUnid.textContent = String(unidadesDoPedido(d.itens));
    const linha = el.closest("tr");
    const item = lojaCache.find(i => i.id === id);
    if (linha && item) {
      const sub = linha.querySelector("td:last-child");
      if (sub) sub.textContent = currency(n * (Number(item.preco) || 0));
    }
  });
  on("#pedido-pago", "change", e => { pedidoDraft().pago = e.target.checked; });
  on("#pedido-recebido", "change", e => { pedidoDraft().recebido = e.target.checked; });
  on("#btn-salvar-pedido", "click", async () => {
    const eid = edicaoCtxId();
    if (!eid || !fbUser) return;
    const d = pedidoDraft();
    if (!d.quer) { alert("Responda se vai querer comprar."); return; }
    const gravado = meuPedido() || {};
    // "Não vou querer" apaga a lista: deixar os itens gravados faria a
    // organização encomendar pele para quem desistiu.
    const itens = {};
    if (d.quer === "sim") {
      lojaItensAtivos().forEach(i => {
        const n = Math.max(0, Math.min(20, Math.floor(Number(d.itens[i.id]) || 0)));
        if (n > 0) itens[i.id] = n;
      });
      if (!Object.keys(itens).length) {
        alert("Você respondeu que vai querer comprar, mas não escolheu nenhuma quantidade.");
        return;
      }
    }
    const pago = d.quer === "sim" && d.pago;
    const recebido = d.quer === "sim" && d.recebido;
    // O arquivo é lido ANTES de qualquer render: render() reescreve a tela
    // inteira, o campo de arquivo nasce vazio e o comprovante escolhido se
    // perderia em silêncio — a encomenda salvava sem ele.
    const campoArq = $("#pedido-comprovante");
    const arquivo = campoArq && campoArq.files && campoArq.files[0];
    session.pedidoSalvando = true; render();
    try {
      // Sobe antes de gravar, como no pagamento da anuidade: upload que falha
      // não pode deixar a encomenda salva dizendo que tem comprovante.
      const c = arquivo ? await subirComprovante(arquivo, eid, fbUser.uid) : null;
      await setDoc(P.pedido(eid, fbUser.uid), {
        ...(c ? {
          comprovanteUrl: c.url, comprovanteCaminho: c.caminho, comprovanteTipo: c.tipo,
          comprovanteEm: serverTimestamp(),
        } : {}),
        quer: d.quer,
        itens,
        // Fotografia do valor no momento do pedido. O painel recalcula pelo
        // catálogo de hoje — se o preço mudar depois, quem manda é o catálogo,
        // e este número serve para a organização ver que mudou.
        total: totalDoPedido(itens),
        pago,
        // O carimbo só nasce quando a marca nasce: remarcar a toda hora faria
        // "pago em" andar para a frente sozinho.
        pagoEm: pago ? (gravado.pago && gravado.pagoEm ? gravado.pagoEm : serverTimestamp()) : null,
        recebido,
        recebidoEm: recebido ? (gravado.recebido && gravado.recebidoEm ? gravado.recebidoEm : serverTimestamp()) : null,
        recebidoPor: recebido ? (gravado.recebido && gravado.recebidoPor ? gravado.recebidoPor : fbUser.uid) : null,
        atualizadoEm: serverTimestamp(),
      }, { merge: true });
      session.pedidoDraft = null;
      showToast(d.quer === "sim" ? "Encomenda registrada!" : "Resposta registrada: você não vai querer.");
    } catch (err) {
      alert(err && err.message ? err.message : friendlyFirestoreError(err));
    }
    session.pedidoSalvando = false; render();
  });

  /* Copiar a chave Pix. onAll, não on: desde a encomenda de peles existe MAIS
     DE UM botão de copiar na mesma tela (anuidade e encomenda), e o on()
     liga só no primeiro que encontra — o de baixo não fazia nada ao ser
     clicado, e quem tentou copiar dali teve de digitar a chave à mão. */
  onAll("[data-copiar-pix]", "click", async () => {
    const valor = chavePixDaEdicao();
    if (!valor) return;
    if (await copiarTexto(valor)) showToast("Chave Pix copiada!");
    // Último caso: o navegador não deixa copiar por código (acontece no
    // navegador de dentro do WhatsApp). Mostrar a chave é melhor que falhar
    // calado — dá para selecionar e copiar daí.
    else alert("Seu navegador não deixou copiar sozinho. Copie a chave Pix:\n\n" + valor);
  });
  on("#btn-toggle-addpay", "click", () => {
    session.addPayOpenFor = session.addPayOpenFor === fbUser.uid ? null : fbUser.uid;
    render();
  });
  on("#btn-save-pay", "click", async (ev) => {
    const data = $("#pay-data").value, valor = parseFloat($("#pay-valor").value);
    // O campo guarda o NOME de quem fez o Pix (nem sempre é a própria pessoa —
    // muita gente paga da conta do cônjuge ou de um parente). É por esse nome
    // que a organização acha o lançamento no extrato do bloco, então vazio não
    // serve: sem ele o pagamento fica sem como ser conferido. A chave do campo
    // no banco continua "pix" para não invalidar os registros que já existem.
    const pix = $("#pay-pix").value.trim() || fullName(perfilMesclado());
    if (!data || !valor || valor <= 0) { alert("Preencha data e valor do pagamento."); return; }
    if (!pix) { alert("Diga o nome de quem fez o Pix — é por ele que a organização acha o pagamento no extrato."); return; }
    // Sem esta trava, dois toques rápidos (fácil no celular) gravavam DOIS
    // comprovantes e somavam o valor duas vezes no total. As regras proíbem
    // apagar ou editar pagamento, então o estrago só sairia no console do
    // Firebase. O botão volta ao normal no render() do fim.
    if (session.salvandoPagamento) return;
    session.salvandoPagamento = true;
    if (ev && ev.target) { ev.target.disabled = true; ev.target.textContent = "Salvando..."; }
    const eid = edicaoCtxId();
    try {
      // O arquivo sobe ANTES de gravar: se o upload falhar, nada é lançado e a
      // pessoa tenta de novo com o formulário ainda preenchido. Na ordem
      // inversa, ficaria um pagamento sem o comprovante que ela anexou.
      const campoArquivo = $("#pay-comprovante");
      const arquivo = campoArquivo && campoArquivo.files && campoArquivo.files[0];
      let comprovante = null;
      if (arquivo) {
        if (ev && ev.target) ev.target.textContent = "Enviando comprovante...";
        comprovante = await subirComprovante(arquivo, eid, fbUser.uid);
      }
      const batch = writeBatch(db);
      const payRef = doc(P.pagamentos(eid));
      batch.set(payRef, {
        uid: fbUser.uid, data, valor, pix, createdAt: serverTimestamp(),
        ...(comprovante ? {
          comprovanteUrl: comprovante.url,
          comprovanteCaminho: comprovante.caminho,
          comprovanteTipo: comprovante.tipo,
          comprovanteEm: serverTimestamp(),
        } : {}),
      });
      // set com merge, não update: na primeira vez o documento do financeiro
      // ainda não existe, e update falharia justo no primeiro pagamento.
      batch.set(P.financeiro(eid, fbUser.uid), { totalPago: increment(valor) }, { merge: true });
      await batch.commit();
      session.addPayOpenFor = null;
    } catch (err) {
      alert("Não foi possível salvar o pagamento: " + (err && err.message ? err.message : friendlyFirestoreError(err)));
    }
    session.salvandoPagamento = false;
    render();
  });

  /* Anexar o comprovante a um pagamento já lançado. É o caso comum: a pessoa
     paga, lança na hora e só depois lembra do print. O campo de arquivo é um
     só, escondido, reaproveitado por qualquer linha — um por linha encheria a
     tela de botões em branco. */
  onAll("[data-anexar-pag]", "click", el => {
    const campo = $("#anexo-pagamento");
    if (!campo) return;
    campo.value = "";
    campo.dataset.pagId = el.dataset.anexarPag;
    campo.click();
  });
  on("#anexo-pagamento", "change", async e => {
    const arquivo = e.target.files && e.target.files[0];
    const id = e.target.dataset.pagId;
    const eid = edicaoCtxId();
    if (!arquivo || !id || !eid || !fbUser) return;
    session.anexandoPara = id; render();
    try {
      const c = await subirComprovante(arquivo, eid, fbUser.uid);
      await updateDoc(doc(P.pagamentos(eid), id), {
        comprovanteUrl: c.url, comprovanteCaminho: c.caminho, comprovanteTipo: c.tipo,
        comprovanteEm: serverTimestamp(),
      });
      showToast("Comprovante anexado!");
    } catch (err) {
      alert("Não foi possível anexar o comprovante: " + (err && err.message ? err.message : friendlyFirestoreError(err)));
    }
    session.anexandoPara = null; render();
  });

  /* ---------- ADMIN: comprovantes de outra pessoa ---------- */
  // Carregados sob demanda, num clique explícito: são dados financeiros de
  // terceiro, e abrir a lista de todo mundo junto com a tela seria varrer o
  // banco inteiro sem ninguém ter pedido.
  onAll("[data-ver-pagamentos]", "click", async el => {
    const uid = el.dataset.verPagamentos;
    session.pagsDoEditadoBusy = true; render();
    try {
      const snap = await getDocs(query(P.pagamentos(edicaoCtxId()), where("uid", "==", uid)));
      session.pagsDoEditado = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.data || "").localeCompare(b.data || ""));
      session.pagsDoEditadoDe = uid;
    } catch (err) { alert(friendlyFirestoreError(err)); }
    session.pagsDoEditadoBusy = false;
    render();
  });

  /* Relê os comprovantes do banco depois de cada mudança, para a tela e a soma
     não ficarem contando com o que estava em memória antes da gravação. */
  const recarregarPagsDoEditado = async (uid) => {
    const snap = await getDocs(query(P.pagamentos(edicaoCtxId()), where("uid", "==", uid)));
    session.pagsDoEditado = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.data || "").localeCompare(b.data || ""));
    session.pagsDoEditadoDe = uid;
  };

  /* O total é sempre ajustado pela DIFERENÇA, nunca refeito pela soma dos
     comprovantes: parte do total pode ter vindo da importação do formato antigo,
     sem comprovante atrás, e refazer a soma apagaria esse valor em silêncio.
     Quem decide acertar os dois é o admin, no botão de recalcular. */
  /* (A trava pagsEmVoo é declarada no escopo do módulo, junto de presencasEmVoo:
     aqui dentro ela seria recriada vazia a cada render — e um render acontece
     entre os dois cliques, justamente por causa da gravação do primeiro.)
     Trava de duplo clique, do mesmo tipo que a da presença e a de #btn-save-pay.
     O botão não desabilita e o retorno só aparece no toast, segundos depois —
     no celular é fácil tocar duas vezes. Cada clique somava a mesma diferença:
     corrigir um comprovante de R$ 100 para R$ 250 subia o total R$ 300 em vez de
     R$ 150, e o admin só via a divergência depois, sem saber de onde veio. */
  const ajustarTotal = async (uid, delta) => {
    const pessoa = batuqueirosDaEdicao().find(x => x.id === uid);
    const novo = Math.max(0, totalPago(pessoa || {}) + delta);
    await setDoc(P.financeiro(edicaoCtxId(), uid), { totalPago: novo }, { merge: true });
  };

  onAll("[data-salvar-pag]", "click", async el => {
    const id = el.dataset.salvarPag, uid = el.dataset.dono;
    const original = (session.pagsDoEditado || []).find(x => x.id === id);
    if (!original) return;
    if (pagsEmVoo.has(id)) return;
    const data = $(`.pg-data[data-pag-id="${id}"]`).value;
    const pagador = $(`.pg-pagador[data-pag-id="${id}"]`).value.trim();
    const valor = parseFloat($(`.pg-valor[data-pag-id="${id}"]`).value);
    if (!data || !(valor > 0)) { alert("Preencha a data e um valor maior que zero."); return; }
    pagsEmVoo.add(id);
    try {
      await updateDoc(doc(P.pagamentos(edicaoCtxId()), id), { data, valor, pix: pagador, uid: original.uid });
      await ajustarTotal(uid, valor - numero(original.valor));
      await recarregarPagsDoEditado(uid);
      showToast("Pagamento corrigido.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
    finally { pagsEmVoo.delete(id); }
    render();
  });

  onAll("[data-remover-pag]", "click", async el => {
    const id = el.dataset.removerPag, uid = el.dataset.dono;
    const pag = (session.pagsDoEditado || []).find(x => x.id === id);
    if (!pag) return;
    if (!confirm(`Remover o lançamento de ${currency(pag.valor)} do dia ${dateBR(pag.data)}?\n\nO valor sai do total desta pessoa e ela volta a ser cobrada por ele.`)) return;
    if (pagsEmVoo.has(id)) return;
    pagsEmVoo.add(id);
    try {
      await deleteDoc(doc(P.pagamentos(edicaoCtxId()), id));
      await ajustarTotal(uid, -numero(pag.valor));
      await recarregarPagsDoEditado(uid);
      showToast("Lançamento removido.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
    finally { pagsEmVoo.delete(id); }
    render();
  });

  onAll("[data-add-pag]", "click", async el => {
    const uid = el.dataset.addPag;
    const pessoa = batuqueirosDaEdicao().find(x => x.id === uid);
    const data = $(`#novo-pag-data-${uid}`).value;
    const valor = parseFloat($(`#novo-pag-valor-${uid}`).value);
    const pagador = $(`#novo-pag-pagador-${uid}`).value.trim() || fullName(pessoa || {});
    if (!data || !(valor > 0)) { alert("Preencha a data e um valor maior que zero."); return; }
    // Sem trava, dois toques lançavam DOIS comprovantes iguais e dobravam o
    // total: o botão não desabilita, o retorno só vem no toast segundos depois,
    // e o formulário volta preenchido depois do redesenho, como se nada tivesse
    // sido enviado. A chave é o dono, porque o lançamento ainda não tem id.
    const chaveLancamento = "novo_" + uid;
    if (pagsEmVoo.has(chaveLancamento)) return;
    pagsEmVoo.add(chaveLancamento);
    try {
      await setDoc(doc(P.pagamentos(edicaoCtxId())), {
        uid, data, valor, pix: pagador, createdAt: serverTimestamp(), lancadoPelaOrganizacao: true,
      });
      await ajustarTotal(uid, valor);
      await recarregarPagsDoEditado(uid);
      showToast("Pagamento lançado.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
    finally { pagsEmVoo.delete(chaveLancamento); }
    render();
  });

  onAll("[data-recalcular-total]", "click", async el => {
    const uid = el.dataset.recalcularTotal;
    const soma = (session.pagsDoEditado || []).reduce((s, x) => s + numero(x.valor), 0);
    const pessoa = batuqueirosDaEdicao().find(x => x.id === uid);
    if (!confirm(`Acertar o total de ${fullName(pessoa || {})} de ${currency(totalPago(pessoa || {}))} para ${currency(soma)}?\n\nIsso descarta qualquer valor que esteja no total sem comprovante lançado aqui — normalmente resíduo da importação do site antigo. Não dá para desfazer pelo site.`)) return;
    try {
      await setDoc(P.financeiro(edicaoCtxId(), uid), { totalPago: soma }, { merge: true });
      showToast("Total acertado pela soma dos comprovantes.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  });

  // Remover um lançamento próprio. É a única saída de quem digitou o valor ou a
  // data errada: o comprovante não pode ser editado (mudaria um registro por
  // baixo), e a organização não consegue nem ler o comprovante alheio para
  // corrigir. Apagar só reduz o que a própria pessoa declarou ter pago, então
  // não abre brecha para ninguém.
  onAll("[data-remove-pay]", "click", async el => {
    const id = el.dataset.removePay;
    const pag = myPagamentos.find(p => p.id === id);
    if (!pag) return;
    if (!confirm(`Remover o lançamento de ${currency(pag.valor)} do dia ${dateBR(pag.data)}?\n\nEsse valor sai da sua conta e volta a ser cobrado. Se foi só um erro de digitação, remova e registre de novo com os dados certos.`)) return;
    const eid = edicaoCtxId();
    const u = perfilMesclado();
    try {
      const batch = writeBatch(db);
      batch.delete(doc(P.pagamentos(eid), id));
      // Calculado aqui, e não com increment(-valor), para nunca deixar o total
      // negativo caso ele e os comprovantes estejam fora de sincronia (o total
      // pode ter vindo da importação do formato antigo, sem comprovante atrás).
      batch.set(P.financeiro(eid, fbUser.uid), { totalPago: Math.max(0, totalPago(u) - (pag.valor || 0)) }, { merge: true });
      await batch.commit();
      showToast("Lançamento removido.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  });

  on("#btn-exportar-presenca-xlsx", "click", exportarPresencaXLSX);
  on("#btn-exportar-relatorio", "click", exportarRelatorioXLSX);
  on("#presenca-ensaio", "change", e => { session.presencaEnsaioSel = e.target.value; render(); });
  on("#presenca-limpar-filtros", "click", () => {
    session.presencaFiltro = []; session.presencaEnsaioFiltro = []; session.presencaEnsaioSel = ""; session.multiAberto = null;
    render();
  });

  // BATUQUEIRO — presença (só quem tem acesso — admin ou presencaAccess — pode alterar; os
  // demais só veem a tabela, o próprio HTML nem gera o toggle clicável para eles, mas o
  // guard abaixo é uma segunda camada de proteção do lado do cliente).
  // O seletor precisa exigir data-uid: a classe .toggle também é usada nos botões
  // de ano do repertório histórico, que não têm uid nem ensaio. Sem isso, cada
  // clique num ano caía aqui e gravava uma presença de ninguém — em produção o
  // SDK recusa o `undefined` e o admin levava um alerta de erro a cada célula
  // clicada; no banco de teste o documento "undefined_undefined" era criado de
  // verdade. A guarda logo abaixo é a segunda trava, para o dia em que outra
  // tela reaproveitar a classe.
  onAll(".toggle[data-uid]", "click", async el => {
    const u = perfilMesclado();
    const ed = edicaoCtx();
    if (!souEditorDePresenca() || !edicaoEditavel(ed)) return;
    const targetUid = el.dataset.uid, eid = el.dataset.eid;
    if (!targetUid || !eid) return;
    // O valor atual vem do cache, que só é atualizado pelo snapshot seguinte.
    // Dois cliques rápidos na mesma célula liam o mesmo "atual" e gravavam o
    // mesmo valor duas vezes — o segundo clique não desfazia o primeiro e a
    // célula parecia travada. A chave em voo segura o segundo clique.
    const chave = `${eid}_${targetUid}`;
    if (presencasEmVoo.has(chave)) return;
    presencasEmVoo.add(chave);
    const atual = !!(presencasCache[targetUid] && presencasCache[targetUid][eid]);
    try {
      await setDoc(P.presenca(ed.id, chave), {
        ensaioId: eid, uid: targetUid, presente: !atual,
        updatedAt: serverTimestamp(), updatedBy: fbUser.uid,
      });
    } catch (err) { alert("Não foi possível salvar a presença: " + friendlyFirestoreError(err)); }
    finally { presencasEmVoo.delete(chave); }
  });

  // ADMIN — edições
  on("#btn-toggle-nova-edicao", "click", () => {
    session.novaEdicaoAberta = !session.novaEdicaoAberta;
    if (!session.novaEdicaoAberta) { session.novaEdicaoAno = null; session.novaEdicaoNome = ""; session.novaEdicaoData = ""; }
    render();
  });
  // Mesmo cuidado dos demais formulários: o que já foi digitado fica guardado
  // fora do DOM, para não se perder se a tela for redesenhada no meio.
  on("#nova-edicao-ano", "input", e => { session.novaEdicaoAno = e.target.value; });
  on("#nova-edicao-nome", "input", e => { session.novaEdicaoNome = e.target.value; });
  ["nova-edicao-data-dia", "nova-edicao-data-mes", "nova-edicao-data-ano"].forEach(id => {
    on(`#${id}`, "change", () => { session.novaEdicaoData = lerDataNascimento("nova-edicao-data"); });
  });
  on("#btn-criar-edicao", "click", async () => {
    const ano = parseInt($("#nova-edicao-ano").value, 10);
    if (!ano || ano < 2024 || ano > 2100) { alert("Informe um ano válido."); return; }
    const nome = ($("#nova-edicao-nome").value || "").trim() || `Carnaval do Fogo e Paixão ${ano}`;
    const dataDoCarnaval = lerDataNascimento("nova-edicao-data");
    const copiar = $("#nova-edicao-copiar") ? $("#nova-edicao-copiar").checked : false;
    const eid = proximoEdicaoId(ano);
    const anterior = edicoesOrdenadas()[0];
    try {
      // A edição é criada e confirmada primeiro; só depois se copia o conteúdo
      // para dentro dela. As regras de segurança das subcoleções consultam o
      // status da edição, e o Firestore avalia cada escrita de um lote contra o
      // estado anterior ao lote — no mesmo lote, essa consulta cairia num
      // documento que ainda não existe e a cópia inteira seria negada.
      await setDoc(P.edicao(eid), { ano, nome, dataDoCarnaval, status: "preparando", criadaEm: serverTimestamp() });
      session.novaEdicaoAberta = false;
      session.novaEdicaoAno = null; session.novaEdicaoNome = ""; session.novaEdicaoData = "";
      trocarEdicaoCtx(eid);

      if (copiar && anterior) {
        try {
          const [posSnap, precoSnap] = await Promise.all([getDocs(P.posicoes(anterior.id)), getDoc(P.precos(anterior.id))]);
          const batch = writeBatch(db);
          posSnap.docs.forEach(d => batch.set(doc(P.posicoes(eid), d.id), d.data()));
          if (precoSnap.exists()) batch.set(P.precos(eid), precoSnap.data());
          await batch.commit();
        } catch (err) {
          alert(`A edição "${nome}" foi criada, mas não foi possível copiar as posições e os valores do ${edicaoLabel(anterior)}: ${friendlyFirestoreError(err)}\n\nVocê pode cadastrá-los manualmente ou usar o botão de carregar os padrões.`);
          return;
        }
      }
      showToast(`${nome} criada! Ela está em preparação — só você a vê por enquanto.`);
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });
  onAll("[data-save-edicao]", "click", async el => {
    const id = el.dataset.saveEdicao;
    const input = document.querySelector(`.edicao-data-input[data-edicao-id="${id}"]`);
    try { await updateDoc(P.edicao(id), { dataDoCarnaval: input.value || "" }); showToast("Data do desfile atualizada."); }
    catch (err) { alert(friendlyFirestoreError(err)); }
  });
  onAll("[data-ver-edicao]", "click", el => trocarEdicaoCtx(el.dataset.verEdicao));
  onAll("[data-abrir-edicao]", "click", async el => {
    const id = el.dataset.abrirEdicao;
    const aberta = edicaoAberta();
    const msg = aberta && aberta.id !== id
      ? `Abrir esta edição para os batuqueiros?\n\nO ${edicaoLabel(aberta)}, que está aberto agora, será encerrado automaticamente e virará histórico.`
      : "Abrir esta edição para os batuqueiros? A partir de agora eles verão e preencherão os dados dela.";
    if (!confirm(msg)) return;
    try {
      const batch = writeBatch(db);
      if (aberta && aberta.id !== id) batch.update(P.edicao(aberta.id), { status: "encerrada", encerradaEm: serverTimestamp() });
      batch.update(P.edicao(id), { status: "aberta", abertaEm: serverTimestamp() });
      await batch.commit();
      trocarEdicaoCtx(id);
      showToast("Edição aberta para os batuqueiros!");
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });
  onAll("[data-encerrar-edicao]", "click", async el => {
    if (!confirm("Encerrar esta edição?\n\nEla vira histórico: ninguém mais edita nada nela, nem você. Dá para reabrir depois, se precisar corrigir algo.")) return;
    try { await updateDoc(P.edicao(el.dataset.encerrarEdicao), { status: "encerrada", encerradaEm: serverTimestamp() }); showToast("Edição encerrada."); }
    catch (err) { alert(friendlyFirestoreError(err)); }
  });
  onAll("[data-reabrir-edicao]", "click", async el => {
    const id = el.dataset.reabrirEdicao;
    if (!confirm("Reabrir esta edição para correções?\n\nEla volta ao estado \"em preparação\" (visível só para você). Para os batuqueiros voltarem a usá-la, é preciso abri-la de novo.")) return;
    try { await updateDoc(P.edicao(id), { status: "preparando" }); showToast("Edição reaberta em modo de preparação."); }
    catch (err) { alert(friendlyFirestoreError(err)); }
  });
  on("#btn-migrar-legado", "click", migrarDoFormatoAntigo);
  on("#btn-separar-contatos", "click", separarContatos);
  on("#btn-separar-financeiro", "click", separarFinanceiro);
  on("#btn-backup", "click", baixarBackup);
  on("#btn-importar-repertorio", "click", importarRepertorioHistorico);
  on("#btn-goto-repertorio-historico", "click", () => go("admin-repertorio-historico"));
  /* ---- painel: peles e adesivos ---- */
  on("#btn-goto-loja", "click", () => go("admin-loja"));
  on("#btn-exportar-encomenda", "click", exportarEncomendaXLSX);
  /* Troca os nomes antigos de tipo pelos de hoje no que está GRAVADO. Só mexe
     no campo do tipo: instrumento, tamanho, preço e os pedidos já feitos ficam
     como estão — era esse o medo de quem já cadastrou o catálogo inteiro. */
  on("#btn-loja-renomear-grupos", "click", async () => {
    const eid = edicaoCtxId();
    const alvos = itensComGrupoAntigo();
    if (!eid || !alvos.length) return;
    if (!confirm(`Atualizar o tipo de ${alvos.length} ${alvos.length === 1 ? "item" : "itens"}?\n\nPele vira Nylon, Adesivo vira Adesivo para couro e Outro vira Plástico para couro. Instrumento, tamanho, preço e os pedidos já feitos não mudam.`)) return;
    try {
      const lote = writeBatch(db);
      alvos.forEach(i => lote.update(P.lojaItem(eid, i.id), { grupo: grupoDoItem(i) }));
      await lote.commit();
      showToast(`${alvos.length} ${alvos.length === 1 ? "item atualizado" : "itens atualizados"}.`);
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });
  on("#btn-back-admin11", "click", () => go("admin"));
  on("#btn-loja-abrir", "click", async () => {
    const eid = edicaoCtxId();
    if (!eid) return;
    const abrindo = !lojaEstaAberta();
    if (!abrindo && !confirm("Encerrar a encomenda? A caixa some da área de quem ainda não respondeu, e quem já pediu não consegue mais mudar.")) return;
    if (abrindo && !lojaItensAtivos().length) {
      alert("Cadastre pelo menos um item no catálogo antes de abrir a encomenda — senão a caixa aparece sem nada para escolher.");
      return;
    }
    try {
      await setDoc(P.lojaConfig(eid), { aberta: abrindo }, { merge: true });
      showToast(abrindo ? "Encomenda aberta para a bateria." : "Encomenda encerrada.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });
  on("#btn-loja-salvar-obs", "click", async () => {
    const eid = edicaoCtxId();
    if (!eid) return;
    const texto = ($("#loja-observacao") ? $("#loja-observacao").value : "").trim().slice(0, 500);
    try {
      await setDoc(P.lojaConfig(eid), { observacao: texto }, { merge: true });
      showToast("Aviso salvo.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });
  on("#btn-add-loja", "click", async () => {
    const eid = edicaoCtxId();
    if (!eid) return;
    const grupo = $("#novo-loja-grupo").value;
    const instrumento = $("#novo-loja-instrumento").value.trim();
    const tamanho = $("#novo-loja-tamanho").value.trim();
    const preco = Math.max(0, Number($("#novo-loja-preco").value) || 0);
    if (!instrumento) { alert("Diga de que instrumento é o item."); return; }
    if (!preco) { alert("Preencha o preço — é ele que monta o total que a pessoa vai depositar."); return; }
    const repetido = lojaCache.some(i =>
      (i.instrumento || "").trim().toLowerCase() === instrumento.toLowerCase()
      && (i.tamanho || "").trim().toLowerCase() === tamanho.toLowerCase()
      && grupoDoItem(i) === grupo);
    if (repetido && !confirm("Já existe um item igual no catálogo. Acrescentar assim mesmo?")) return;
    try {
      await addDoc(P.loja(eid), {
        grupo, instrumento, tamanho, preco, ativo: true,
        ordem: lojaCache.length ? Math.max(...lojaCache.map(i => Number(i.ordem) || 0)) + 1 : 1,
      });
      $("#novo-loja-instrumento").value = "";
      $("#novo-loja-tamanho").value = "";
      $("#novo-loja-preco").value = "";
      showToast("Item acrescentado.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });
  // Grava ao sair do campo, não a cada tecla: por tecla seriam dezenas de
  // escritas e brigaria com o redesenho enquanto a pessoa digita.
  onAll(".loja-campo", "change", async el => {
    const eid = edicaoCtxId();
    const id = el.dataset.lojaId, campo = el.dataset.campo;
    if (!eid || !id || !campo) return;
    const valor = campo === "preco" ? Math.max(0, Number(el.value) || 0) : el.value.trim();
    const atual = lojaCache.find(i => i.id === id);
    if (atual && String(atual[campo] ?? "") === String(valor)) return;
    try { await updateDoc(P.lojaItem(eid, id), { [campo]: valor }); }
    catch (err) { alert(friendlyFirestoreError(err)); render(); }
  });
  onAll("[data-loja-ativo]", "click", async el => {
    const eid = edicaoCtxId(), id = el.dataset.lojaAtivo;
    const atual = lojaCache.find(i => i.id === id);
    if (!eid || !atual) return;
    try { await updateDoc(P.lojaItem(eid, id), { ativo: atual.ativo === false }); }
    catch (err) { alert(friendlyFirestoreError(err)); }
  });
  onAll("[data-remover-loja]", "click", async el => {
    const eid = edicaoCtxId(), id = el.dataset.removerLoja;
    if (!eid) return;
    // Quem já pediu esse item fica com um pedido apontando para o nada: o
    // painel avisa em vez de apagar em silêncio.
    const pediram = Object.values(pedidosCache).filter(p => p && p.itens && p.itens[id]).length;
    const aviso = pediram
      ? `${pediram} ${pediram === 1 ? "pessoa já pediu" : "pessoas já pediram"} esse item. Removendo, o pedido delas perde essa linha. Prefira desligar "À venda". Remover assim mesmo?`
      : "Remover este item do catálogo?";
    if (!confirm(aviso)) return;
    try { await deleteDoc(P.lojaItem(eid, id)); showToast("Item removido."); }
    catch (err) { alert(friendlyFirestoreError(err)); }
  });
  onAll("[data-pedido-pago]", "click", async el => {
    const eid = edicaoCtxId(), uid = el.dataset.pedidoPago;
    const p = pedidosCache[uid];
    if (!eid || !p) return;
    const novo = !p.pago;
    try {
      await updateDoc(P.pedido(eid, uid), { pago: novo, pagoEm: novo ? serverTimestamp() : null });
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });
  onAll("[data-pedido-recebido]", "click", async el => {
    const eid = edicaoCtxId(), uid = el.dataset.pedidoRecebido;
    const p = pedidosCache[uid];
    if (!eid || !p) return;
    const novo = !p.recebido;
    try {
      await updateDoc(P.pedido(eid, uid), {
        recebido: novo,
        recebidoEm: novo ? serverTimestamp() : null,
        recebidoPor: novo ? fbUser.uid : null,
      });
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });
  on("#btn-loja-subir-arte", "click", async () => {
    const eid = edicaoCtxId();
    const campo = $("#loja-arquivo");
    const file = campo && campo.files && campo.files[0];
    if (!eid || !fbUser) return;
    if (!file) { alert("Escolha o arquivo da arte."); return; }
    if (!file.type.startsWith("image/")) { alert("A arte precisa ser uma imagem (JPG ou PNG)."); return; }
    session.lojaSubindoArte = true; render();
    try {
      const pronto = await reduzirImagem(file);
      const nomeLimpo = file.name.replace(/[^a-zA-Z0-9.\-_]/g, "_").slice(-60);
      const caminho = `loja/${eid}/${fbUser.uid}/${Date.now()}-${nomeLimpo}`;
      const alvo = storageRef(storage, caminho);
      await uploadBytes(alvo, pronto, { contentType: pronto.type });
      const url = await getDownloadURL(alvo);
      const arte = [...arteDaLoja(), { url, caminho, por: fbUser.uid }];
      await setDoc(P.lojaConfig(eid), { arte }, { merge: true });
      if (campo) campo.value = "";
      showToast("Arte enviada.");
    } catch (err) {
      alert(friendlyFirestoreError(err));
    }
    session.lojaSubindoArte = false; render();
  });
  onAll("[data-remover-arte]", "click", async el => {
    const eid = edicaoCtxId();
    const i = Number(el.dataset.removerArte);
    const arte = arteDaLoja();
    if (!eid || !arte[i]) return;
    if (!confirm("Remover esta arte da caixa do batuqueiro?")) return;
    const alvo = arte[i];
    try {
      await setDoc(P.lojaConfig(eid), { arte: arte.filter((_, k) => k !== i) }, { merge: true });
      // O arquivo some do bucket junto, quando quem subiu é quem está apagando
      // — a regra do Storage não deixa apagar arquivo de outra pessoa.
      try { if (alvo.caminho) await deleteObject(storageRef(storage, alvo.caminho)); } catch { /* fica no bucket */ }
      showToast("Arte removida.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });

  on("#btn-goto-acessos", "click", () => { session.acessos = null; session.acessosMes = mesAtual(); go("admin-acessos"); });
  on("#btn-back-admin10", "click", () => go("admin"));
  on("#acessos-mes", "change", e => { session.acessos = null; carregarAcessos(e.target.value); });
  on("#btn-back-admin9", "click", () => go("admin"));

  /* ---------- edição do repertório histórico ---------- */
  // O filtro só mexe no estado e redesenha por fora, para não perder o foco de
  // quem está digitando — mesmo cuidado do filtro do histórico geral.
  on("#rep-hist-filtro", "input", e => { session.repHistFiltro = e.target.value; renderExterno(); });
  on("#rep-hist-ordem", "change", e => { session.repHistOrdem = e.target.value; render(); });
  on("#rep-sugestao-filtro", "input", e => { session.repSugestaoFiltro = e.target.value; renderExterno(); });
  // Busca e filtros do repertório no painel admin. Mesmo cuidado dos outros
  // campos de texto: só mexe no estado e redesenha por fora, para não tirar o
  // foco de quem está digitando.
  on("#rep-admin-busca", "input", e => { session.repAdminBusca = e.target.value; renderExterno(); });
  on("#btn-exportar-repertorio-xlsx", "click", exportarRepertorioXLSX);
  on("#btn-exportar-repertorio-batuqueiro", "click", exportarRepertorioBatuqueiroXLSX);
  on("#rep-admin-limpar", "click", () => {
    session.repAdminBusca = ""; session.repAdminFiltroSet = []; session.repAdminFiltroNova = [];
    session.repAdminFiltroTom = []; session.repAdminFiltroCantor = []; session.repAdminFiltroStatus = [];
    session.multiAberto = null;
    render();
  });

  // Repertório do batuqueiro: ordenar por coluna e filtrar por valor.
  // Filtros de múltipla escolha (todas as telas usam os mesmos handlers).
  onAll("[data-abrir-multi]", "click", el => {
    const chave = el.dataset.abrirMulti;
    session.multiAberto = session.multiAberto === chave ? null : chave;
    renderExterno();
  });
  onAll("[data-fechar-multi]", "click", () => { session.multiAberto = null; renderExterno(); });
  onAll(".multi-opt", "change", el => {
    const chave = el.dataset.multiChave, valor = el.dataset.valor;
    const atual = new Set(listaDeFiltro(chave));
    if (el.checked) atual.add(valor); else atual.delete(valor);
    session[chave] = [...atual];
    renderExterno();
  });
  onAll("[data-limpar-multi]", "click", el => {
    session[el.dataset.limparMulti] = [];
    renderExterno();
  });

  on("#rep-busca", "input", e => { session.repBusca = e.target.value; renderExterno(); });
  onAll("[data-ord-rep]", "click", el => {
    const col = el.dataset.ordRep;
    // Terceiro clique na mesma coluna devolve a ordem dos sets: sem isso, só
    // dava para sair da ordenação pelo botão de limpar.
    if (session.repOrdemCol !== col) { session.repOrdemCol = col; session.repOrdemDir = "asc"; }
    else if (session.repOrdemDir === "asc") { session.repOrdemDir = "desc"; }
    else { session.repOrdemCol = ""; session.repOrdemDir = "asc"; }
    render();
  });
  on("#rep-limpar", "click", () => {
    session.repBusca = ""; session.repFiltroSet = []; session.repFiltroTom = [];
    session.repFiltroCantor = []; session.repFiltroEnsaio = [];
    session.repFiltroNova = []; session.repFiltroQtdEnsaios = []; session.repFiltroVideo = [];
    session.repOrdemCol = ""; session.repOrdemDir = "asc";
    session.multiAberto = null;
    render();
  });

  /* Atualiza o arquivo em memória junto com o banco, para a tela responder na
     hora — não há listener aberto nesta coleção (é dado que quase nunca muda). */
  const atualizarMusicaHistorica = (id, mudanca) => {
    repertorioHistorico = (repertorioHistorico || []).map(m => (m.id === id ? { ...m, ...mudanca } : m));
  };

  /* Link do vídeo direto no catálogo: é onde ele mora de verdade. Serve para
     corrigir o link de uma música que não está no carnaval em andamento — sem
     isto, a única porta de entrada era o repertório do ano. */
  onAll("[data-video-hist]", "click", async el => {
    const id = el.dataset.videoHist;
    const musica = (repertorioHistorico || []).find(m => m.id === id);
    if (!musica) return;
    const digitado = prompt(
      `Link do vídeo desta música no YouTube.\n\nFica guardado na música: quando ela entrar no repertório de um carnaval, o link vem junto. Para tirar o link, apague tudo e confirme.`,
      (musica.video || "").trim());
    if (digitado === null) return;
    const limpo = linkDeVideoValido(digitado);
    if (limpo === null) {
      alert("Esse endereço não é um link do YouTube.\n\nO campo aceita só youtube.com e youtu.be — é onde o bloco publica os vídeos de arranjo.");
      return;
    }
    try {
      // Carimbo do ano corrente, nunca menor que o que já estava: correção
      // feita agora não pode ser desfeita por um carnaval mais antigo.
      const ano = Math.max(new Date().getFullYear(), Number(musica.anoVideo) || 0);
      await updateDoc(P.musicaHistorica(id), { video: limpo, anoVideo: ano });
      atualizarMusicaHistorica(id, { video: limpo, anoVideo: ano });
      // A música pode estar no repertório de um carnaval agora mesmo: corrigir
      // aqui sem alcançar lá deixaria a bateria vendo o link errado.
      await espalharVideoNasEdicoes(musica.nome, limpo);
      showToast(limpo ? "Vídeo ligado à música." : "Link do vídeo removido.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  });

  onAll("[data-hist-ano]", "click", async el => {
    const id = el.dataset.histId, ano = el.dataset.histAno;
    const musica = (repertorioHistorico || []).find(m => m.id === id);
    if (!musica) return;
    const atuais = (musica.anos || []).map(String);
    const novos = atuais.includes(ano) ? atuais.filter(a => a !== ano) : [...atuais, ano].sort((a, b) => b.localeCompare(a));
    try {
      await updateDoc(P.musicaHistorica(id), { anos: novos });
      atualizarMusicaHistorica(id, { anos: novos });
      session.histGeral = null;   // o histórico geral precisa ser refeito
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  });

  // O nome grava ao sair do campo, não a cada tecla: gravar por tecla encheria
  // o banco de escritas e brigaria com o redesenho enquanto a pessoa digita.
  onAll(".hist-nome-input", "change", async el => {
    const id = el.dataset.histId;
    const nome = el.value.trim();
    const musica = (repertorioHistorico || []).find(m => m.id === id);
    if (!musica || nome === (musica.nome || "").trim()) return;
    if (!nome) { alert("O nome da música não pode ficar vazio."); render(); return; }
    try {
      await updateDoc(P.musicaHistorica(id), { nome });
      atualizarMusicaHistorica(id, { nome });
      session.histGeral = null;
      showToast("Nome corrigido.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  });

  onAll("[data-remove-hist]", "click", async el => {
    const id = el.dataset.removeHist;
    const musica = (repertorioHistorico || []).find(m => m.id === id);
    if (!musica) return;
    const soCatalogo = !((musica.anos || []).length);
    const aviso = soCatalogo
      ? `Remover "${musica.nome}" do catálogo?\n\nEla não tem nenhum ano do arquivo marcado: o que existe aqui é o TOM e o CANTOR(A) guardados para os próximos carnavais${(musica.tom || musica.cantor) ? ` (${[musica.tom, musica.cantor].filter(Boolean).join(" · ")})` : ""}. Isso se perde e não dá para desfazer pelo site. O repertório dos carnavais não é afetado.`
      : `Remover "${musica.nome}" do repertório histórico?\n\nIsso apaga o registro de que ela tocou nos anos marcados${(musica.tom || musica.cantor) ? `, e também o tom e o cantor(a) guardados para os próximos carnavais` : ""}. O repertório dos carnavais do site não é afetado.`;
    if (!confirm(aviso)) return;
    try {
      await deleteDoc(P.musicaHistorica(id));
      repertorioHistorico = (repertorioHistorico || []).filter(m => m.id !== id);
      session.histGeral = null;
      showToast("Música removida do arquivo.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  });

  on("#btn-add-hist", "click", async () => {
    const nome = $("#nova-hist-nome").value.trim();
    const ano = $("#nova-hist-ano").value;
    if (!nome) { alert("Diga o nome da música."); return; }
    const jaExiste = (repertorioHistorico || []).some(m => chaveMusica(m.nome) === chaveMusica(nome));
    if (jaExiste) { alert("Essa música já está no arquivo. Marque o ano direto na tabela."); return; }
    try {
      const ref = await addDoc(P.repertorioHistorico(), { nome, anos: [ano] });
      repertorioHistorico = [...(repertorioHistorico || []), { id: ref.id, nome, anos: [ano] }];
      session.histGeral = null;
      showToast(`"${nome}" entrou no arquivo.`);
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  });
  // Adiciona ao repertório do ano uma música vinda do arquivo. Tom e cantor
  // ficam em branco de propósito: a planilha antiga não tinha esses campos, e
  // preencher com o de outro ano seria inventar informação.
  onAll("[data-add-classica]", "click", async el => {
    const nome = el.dataset.addClassica;
    if (!edicaoCarregou.musicas) { alert("O repertório ainda está carregando. Tente de novo em um instante."); return; }
    const jaExiste = arr => (arr || []).some(m => chaveMusica(m.nome) === chaveMusica(nome));
    if (jaExiste(musicasCache) || jaExiste(session.musicasDraft)) { alert("Essa música já está no repertório deste carnaval."); return; }
    try {
      const destino = Number(session.setDestino) === 2 ? 2 : 1;
      const ordem = proximaOrdemDoSet(session.musicasDraft || musicasCache, destino);
      // Tom, cantor(a) e link do vídeo vêm do catálogo: é o que o bloco decidiu
      // da última vez que tocou essa música. Fica editável aqui, e a edição
      // volta para lá.
      const { tom, cantor, video } = dadosDoCatalogo(nome);
      const carimbo = video ? { videoEm: serverTimestamp() } : {};
      const ref = await addDoc(P.musicas(edicaoCtxId()), { nome, tom, cantor, video, ...carimbo, rascunho: true, set: destino, ordem });
      acrescentarAoDraft({ id: ref.id, nome, tom, cantor, video, rascunho: true, set: destino, ordem });
      showToast(`"${nome}" entrou no repertório.`);
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  });

  // ADMIN — seed de dados iniciais da edição
  on("#btn-seed-defaults", "click", async () => {
    const eid = edicaoCtxId();
    if (posicoesCache.length > 0 || precosCache) {
      alert("Esta edição já tem posições ou valores cadastrados — não vou carregar os padrões por cima.");
      return;
    }
    try {
      const batch = writeBatch(db);
      DEFAULT_POSICOES.forEach(p => { batch.set(doc(P.posicoes(eid)), p); });
      batch.set(P.precos(eid), DEFAULT_PRECOS);
      await batch.commit();
      showToast("Posições e valores padrão carregados!");
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });

  // ADMIN — ensaios
  on("#btn-add-ensaio", "click", async () => {
    const val = $("#new-ensaio-data").value;
    if (!val) return;
    try { await addDoc(P.ensaios(edicaoCtxId()), { data: val, createdAt: serverTimestamp() }); }
    catch (err) { alert(friendlyFirestoreError(err)); }
  });
  // A data do ensaio grava sozinha quando muda. Antes dependia do botão
  // "Salvar" de cada linha — e como um redesenho em segundo plano repõe no campo
  // o que foi digitado, a tela continuava exibindo a data nova mesmo sem ter
  // salvado nada. O admin achava que tinha atualizado; os batuqueiros seguiam
  // vendo as datas antigas, porque a tela deles lê o banco.
  onAll(".ensaio-data-input", "change", async el => {
    const id = el.dataset.ensaioId, nova = el.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nova)) return;   // data incompleta: espera terminar
    const atual = ensaiosCache.find(x => x.id === id);
    if (atual && atual.data === nova) return;
    try {
      await updateDoc(P.ensaio(edicaoCtxId(), id), { data: nova });
      showToast(`Ensaio movido para ${dateBR(nova)}.`);
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });

  onAll("[data-remove-ensaio]", "click", async el => {
    try { await deleteDoc(P.ensaio(edicaoCtxId(), el.dataset.removeEnsaio)); }
    catch (err) { alert(friendlyFirestoreError(err)); }
  });

  // ADMIN — músicas ensaiadas em cada ensaio (abre um editor por ensaio;
  // os checkboxes só mexem no rascunho local, sem render(), para não perder
  // as marcações se algo mais causar um redesenho da tela antes de salvar).
  onAll("[data-toggle-musicas-ensaio]", "click", el => {
    const id = el.dataset.toggleMusicasEnsaio;
    if (session.ensaioMusicasAberto === id) {
      session.ensaioMusicasAberto = null;
      session.ensaioMusicasDraft = null;
    } else {
      const e = ensaiosCache.find(x => x.id === id);
      session.ensaioMusicasAberto = id;
      session.ensaioMusicasDraft = [...((e && e.musicaIds) || [])];
    }
    render();
  });
  onAll(".musica-ensaio-check", "change", el => {
    if (!session.ensaioMusicasDraft) session.ensaioMusicasDraft = [];
    const id = el.dataset.musicaId;
    if (el.checked) {
      if (!session.ensaioMusicasDraft.includes(id)) session.ensaioMusicasDraft.push(id);
    } else {
      session.ensaioMusicasDraft = session.ensaioMusicasDraft.filter(x => x !== id);
    }
  });
  onAll("[data-cancel-musicas-ensaio]", "click", () => {
    session.ensaioMusicasAberto = null;
    session.ensaioMusicasDraft = null;
    render();
  });
  onAll("[data-save-musicas-ensaio]", "click", async el => {
    const id = el.dataset.saveMusicasEnsaio;
    const musicaIds = session.ensaioMusicasDraft || [];
    try {
      await updateDoc(P.ensaio(edicaoCtxId(), id), { musicaIds });
      session.ensaioMusicasAberto = null;
      session.ensaioMusicasDraft = null;
      showToast("Músicas do ensaio salvas!");
    } catch (err) { alert(friendlyFirestoreError(err)); }
    // Sem este render o editor continuava aberto na tela com o rascunho já
    // zerado: marcar mais uma música criava um rascunho do zero, e salvar de
    // novo gravava SÓ ela, apagando as que tinham acabado de ser salvas.
    render();
  });

  // ADMIN — valores/prazos
  on("#btn-save-precos", "click", async (e) => {
    const vistos = e.currentTarget && e.currentTarget.dataset.precosVistos;
    if (vistos !== undefined && vistos !== assinaturaDosPrecos(precosCache)) {
      alert("Os valores deste carnaval mudaram enquanto esta tela estava aberta — provavelmente outra pessoa da organização salvou algo.\n\nA tela vai recarregar com os valores atuais para você conferir antes de salvar.");
      render();
      return;
    }
    const novo = { avista: {}, duasVezes: {}, tresVezes: {} };
    novo.chavePix = ($("#admin-chave-pix")?.value || "").trim();
    // Valor zerado não pode ser salvo: com ele, "0 pago de 0" aparecia como
    // QUITADO para a bateria inteira e a adimplência do painel ia a 100%.
    const semValor = Object.keys(PLANOS).filter(k => {
      const digitado = parseFloat($(`#admin-preco-${k}`).value);
      return !(digitado > 0) && !(precosCache?.[k]?.valor > 0);
    });
    if (semValor.length) {
      alert(`Preencha o valor de: ${semValor.map(k => PLANOS[k].label).join(", ")}.\n\nUm plano sem valor faz todo mundo aparecer como quitado sem ter pago nada.`);
      return;
    }
    Object.keys(PLANOS).forEach(k => {
      const valor = parseFloat($(`#admin-preco-${k}`).value);
      novo[k].valor = valor > 0 ? valor : (precosCache?.[k]?.valor || 0);
      const prazos = [];
      for (let i = 0; i < PLANOS[k].parcelas; i++) {
        const el = $(`#admin-prazo-${k}-${i}`);
        prazos.push(el.value || precosCache?.[k]?.prazos?.[i] || "");
      }
      novo[k].prazos = prazos;
    });
    try { await setDoc(P.precos(edicaoCtxId()), novo, { merge: true }); showToast("Valores salvos."); }
    catch (err) { alert(friendlyFirestoreError(err)); }
  });

  // ADMIN — posições/instrumentos
  // Os campos de nome/isenção só atualizam o rascunho local (session.posicoesDraft),
  // sem chamar render() — assim o que foi digitado não é perdido se a tela for
  // redesenhada por outro motivo enquanto o admin ainda está editando.
  onAll(".pos-name-input", "input", el => {
    const row = session.posicoesDraft && session.posicoesDraft.find(p => p.id === el.dataset.posId);
    if (row) row.nome = el.value;
  });
  onAll(".pos-isenta-input", "change", el => {
    const row = session.posicoesDraft && session.posicoesDraft.find(p => p.id === el.dataset.posId);
    if (row) row.isenta = el.checked;
  });
  onAll(".pos-percussao-input", "change", el => {
    const row = session.posicoesDraft && session.posicoesDraft.find(p => p.id === el.dataset.posId);
    if (row) row.percussao = el.checked;
  });

  on("#btn-add-posicao", "click", async () => {
    if (!edicaoCarregou.posicoes) { alert("As posições ainda estão carregando. Tente de novo em um instante."); return; }
    const nome = $("#new-posicao-nome").value.trim();
    if (!nome) return;
    // O rascunho também entra na checagem: ele é atualizado na hora, enquanto o
    // cache só chega no snapshot seguinte — dois cliques rápidos passavam pela
    // validação e cadastravam a mesma posição duas vezes.
    const jaExiste = arr => (arr || []).some(p => (p.nome || "").toLowerCase() === nome.toLowerCase());
    if (jaExiste(posicoesCache) || jaExiste(session.posicoesDraft)) { alert("Essa posição já existe."); return; }
    const isenta = $("#new-posicao-isenta").checked;
    const percussao = $("#new-posicao-percussao") ? $("#new-posicao-percussao").checked : true;
    try {
      const ref = await addDoc(P.posicoes(edicaoCtxId()), { nome, isenta, percussao });
      if (session.posicoesDraft) {
        session.posicoesDraft = ordenarPosicoesAlfabetica([...session.posicoesDraft, { id: ref.id, nome, isenta, percussao }]);
      }
      render();
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });

  on("#btn-save-all-posicoes", "click", async () => {
    const eid = edicaoCtxId();
    const draft = session.posicoesDraft || [];
    for (const row of draft) {
      row.nome = (row.nome || "").trim();
      if (!row.nome) { alert("O nome da posição não pode ficar vazio."); return; }
    }
    const nomesMinusculos = draft.map(r => chaveMusica(r.nome));
    const duplicado = nomesMinusculos.find((n, i) => nomesMinusculos.indexOf(n) !== i);
    if (duplicado) { alert(`Existe mais de uma posição chamada "${duplicado}". Ajuste os nomes antes de salvar.`); return; }
    try {
      const batch = writeBatch(db);
      let algumaMudanca = false;
      draft.forEach(row => {
        const original = posicoesCache.find(p => p.id === row.id);
        if (!original) return;
        const mudouNome = row.nome !== original.nome;
        const mudouIsenta = row.isenta !== !!original.isenta;
        // A marcação de percussão pode nunca ter sido gravada: nesse caso o
        // rascunho traz o que a lista padrão respondeu, e salvar é justamente o
        // que fixa a decisão no banco.
        const mudouPercussao = row.percussao !== original.percussao;
        if (!mudouNome && !mudouIsenta && !mudouPercussao) return;
        algumaMudanca = true;
        batch.update(P.posicao(eid, row.id), { nome: row.nome, isenta: row.isenta, percussao: !!row.percussao });
        if (mudouNome) {
          // renomear a posição também atualiza quem está inscrito com ela NESTA edição
          inscricoesCache.filter(i => i.posicao === original.nome).forEach(i => { batch.update(P.inscricao(eid, i.id), { posicao: row.nome }); });
        }
      });
      if (!algumaMudanca) { showToast("Nenhuma alteração para salvar."); return; }
      await batch.commit();
      session.posicoesDraft = null;
      showToast("Posições salvas!");
      // Mesmo motivo do repertório: o rascunho local acabou de virar null e é o
      // render que o remonta. Sem ele, a próxima correção digitada não entra em
      // lugar nenhum e "Salvar" responde "Nenhuma alteração para salvar".
      render();
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });

  onAll("[data-remove-posicao]", "click", async el => {
    const id = el.dataset.removePosicao;
    const pos = posicoesCache.find(p => p.id === id);
    if (!pos) {
      // Alguém já removeu essa posição de outro navegador; tira da lista local.
      if (session.posicoesDraft) session.posicoesDraft = session.posicoesDraft.filter(p => p.id !== id);
      render();
      return;
    }
    const emUso = inscricoesCache.filter(i => i.posicao === pos.nome).length;
    if (emUso > 0 && !confirm(`${emUso} pessoa(s) estão inscritas com "${pos.nome}". Remover mesmo assim? Elas continuam com essa posição na inscrição, mas ela deixa de aparecer nas listas.`)) return;
    try {
      await deleteDoc(P.posicao(edicaoCtxId(), id));
      if (session.posicoesDraft) session.posicoesDraft = session.posicoesDraft.filter(p => p.id !== id);
      render();
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });

  // ADMIN — repertório de músicas (mesmo padrão de rascunho local das posições)
  onAll(".musica-name-input", "input", el => {
    const row = session.musicasDraft && session.musicasDraft.find(m => m.id === el.dataset.musicaId);
    if (row) row.nome = el.value;
  });
  onAll(".musica-tom-input", "input", el => {
    const row = session.musicasDraft && session.musicasDraft.find(m => m.id === el.dataset.musicaId);
    if (row) row.tom = el.value;
  });
  onAll(".musica-cantor-input", "input", el => {
    const row = session.musicasDraft && session.musicasDraft.find(m => m.id === el.dataset.musicaId);
    if (row) row.cantor = el.value;
  });

  on("#btn-add-musica", "click", async () => {
    const nome = $("#new-musica-nome").value.trim();
    if (!nome) return;
    // Enquanto o cache da edição não respondeu, a lista está vazia e a checagem
    // de duplicidade passa em vácuo — dava para cadastrar de novo uma música que
    // já existe, com a numeração recomeçando do 1. A tela fica assim por um
    // instante sempre que o carnaval em contexto troca.
    if (!edicaoCarregou.musicas) { alert("O repertório ainda está carregando. Tente de novo em um instante."); return; }
    const jaNoRepertorio = arr => (arr || []).some(m => chaveMusica(m.nome) === chaveMusica(nome));
    if (jaNoRepertorio(musicasCache) || jaNoRepertorio(session.musicasDraft)) { alert("Essa música já está cadastrada."); return; }
    const tom = $("#new-musica-tom").value.trim();
    const cantor = $("#new-musica-cantor").value.trim();
    try {
      // Entra como rascunho: assim dá para montar o repertório inteiro com calma
      // e só depois anunciar. Publicar é um clique, individual ou de uma vez.
      const destino = Number(session.setDestino) === 2 ? 2 : 1;
      const ordem = proximaOrdemDoSet(session.musicasDraft || musicasCache, destino);
      // Tom e cantor(a) são os digitados aqui; o vídeo não tem campo neste
      // formulário, então vem do catálogo: quem digita o nome de uma música
      // que o bloco já toca não precisa colar o link de novo.
      const { video } = dadosDoCatalogo(nome);
      const ref = await addDoc(P.musicas(edicaoCtxId()), { nome, tom, cantor, video, rascunho: true, set: destino, ordem });
      acrescentarAoDraft({ id: ref.id, nome, tom, cantor, video, rascunho: true, set: destino, ordem });
      await registrarNoCatalogo(nome, tom, cantor, anoDaEdicao(edicaoCtx()));
      render();
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });

  on("#btn-save-all-musicas", "click", async () => {
    const eid = edicaoCtxId();
    const draft = session.musicasDraft || [];
    for (const row of draft) {
      row.nome = (row.nome || "").trim();
      if (!row.nome) { alert("O nome da música não pode ficar vazio."); return; }
    }
    const nomesMinusculos = draft.map(r => r.nome.toLowerCase());
    const duplicado = nomesMinusculos.find((n, i) => nomesMinusculos.indexOf(n) !== i);
    if (duplicado) { alert(`Existe mais de uma música chamada "${duplicado}". Ajuste os nomes antes de salvar.`); return; }
    try {
      const batch = writeBatch(db);
      let algumaMudanca = false;
      const alteradas = [];
      draft.forEach(row => {
        const original = musicasCache.find(m => m.id === row.id);
        if (!original) return;
        const tom = (row.tom || "").trim(), cantor = (row.cantor || "").trim();
        const mudou = row.nome !== original.nome || tom !== (original.tom || "") || cantor !== (original.cantor || "");
        if (!mudou) return;
        algumaMudanca = true;
        alteradas.push({ row: { ...row, tom, cantor }, nomeAnterior: original.nome });
        // Só nome/tom/cantor: publicar e despublicar têm botão próprio e gravam
        // na hora, então o "Salvar todas" não pode carregar um `rascunho` velho
        // do rascunho local por cima do que já foi publicado.
        batch.update(P.musica(eid, row.id), { nome: row.nome, tom, cantor });
      });
      if (!algumaMudanca) { showToast("Nenhuma alteração para salvar."); return; }
      await batch.commit();
      // O tom e o cantor(a) são da música, não do ano: vão para o catálogo do
      // site, para voltarem preenchidos no próximo carnaval.
      // Só as linhas que mudaram. Antes o laço percorria o rascunho inteiro:
      // num repertório de 40 músicas eram 40 leituras e 40 gravações a cada
      // clique em Salvar, e o selo de ano era carimbado em músicas que ninguém
      // tocou — o que depois impedia um carnaval anterior de corrigi-las.
      const ano = anoDaEdicao(edicaoCtx());
      for (const { row, nomeAnterior } of alteradas) {
        await registrarNoCatalogo(row.nome, row.tom, row.cantor, ano, nomeAnterior);
      }
      session.musicasDraft = null;
      showToast("Músicas salvas!");
      // Precisa redesenhar aqui: o rascunho local acabou de virar null e é o
      // render que o remonta a partir do que foi gravado. Sem isto, a tela
      // continua com os campos antigos ligados a um rascunho que não existe
      // mais, e a PRÓXIMA alteração digitada é perdida em silêncio ao salvar.
      render();
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });

  /* O rascunho da tela pode já ter recebido a música pela conciliação com o
     cache (o snapshot do Firestore chega antes de o `await addDoc` retornar).
     Acrescentar sem conferir o id punha a mesma música duas vezes na tabela,
     com dois campos editando o mesmo documento. */
  const acrescentarAoDraft = (linha) => {
    if (!session.musicasDraft) return;
    if (session.musicasDraft.some(m => m.id === linha.id)) return;
    session.musicasDraft = ordenarRepertorio([...session.musicasDraft, linha]);
  };

  /* Ordem de execução e set. Gravam na hora, como publicar: montar a ordem é
     arrastar música por música, e um "Salvar" esquecido jogaria o trabalho todo
     fora. O "Salvar todas as músicas" continua cuidando só de nome, tom e
     cantor(a), e nunca escreve set nem ordem. */
  const persistirOrdem = async (mudancas) => {
    if (!mudancas.length) return;
    const eid = edicaoCtxId();
    const batch = writeBatch(db);
    mudancas.forEach(c => batch.update(P.musica(eid, c.id), { set: c.set, ordem: c.ordem }));
    await batch.commit();
    mudancas.forEach(c => {
      const row = (session.musicasDraft || []).find(m => m.id === c.id);
      if (row) { row.set = c.set; row.ordem = c.ordem; }
    });
  };

  /* Tira a música de onde está e encaixa na posição pedida do set de destino.
     Depois renumera os dois sets de 1 a n — é o que faz a lista antiga, sem
     número nenhum, ganhar ordem de verdade no primeiro movimento. */
  const reordenarMusica = async (id, destinoSet, destinoIndice) => {
    const draft = session.musicasDraft || [];
    const atual = draft.find(m => m.id === id);
    if (!atual) return;
    const porSet = {};
    SETS_DO_CARNAVAL.forEach(st => { porSet[st] = musicasDoSet(draft, st).filter(m => m.id !== id); });
    const alvo = porSet[destinoSet] || porSet[1];
    const pos = Math.max(0, Math.min(alvo.length, destinoIndice));
    alvo.splice(pos, 0, atual);
    try {
      await persistirOrdem(diffDeOrdenacao(porSet, draft));
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  };

  const indiceNoSet = (id) => {
    const draft = session.musicasDraft || [];
    const row = draft.find(m => m.id === id);
    if (!row) return { set: 1, indice: 0 };
    const lista = musicasDoSet(draft, setDaMusica(row));
    return { set: setDaMusica(row), indice: lista.findIndex(m => m.id === id) };
  };

  onAll("[data-mover-musica]", "click", el => {
    const id = el.dataset.moverMusica;
    const delta = Number(el.dataset.delta) || 0;
    const { set, indice } = indiceNoSet(id);
    reordenarMusica(id, set, indice + delta);
  });

  onAll(".musica-set-input", "change", el => {
    const id = el.dataset.musicaId;
    const destino = Number(el.value) === 2 ? 2 : 1;
    // Entra no fim do set escolhido: é o lugar previsível. Dali, as setas e o
    // campo de posição levam para onde for preciso.
    reordenarMusica(id, destino, Number.MAX_SAFE_INTEGER);
  });

  onAll(".musica-posicao-input", "change", el => {
    const id = el.dataset.musicaId;
    const n = parseInt(el.value, 10);
    if (!isFinite(n)) { render(); return; }
    const { set } = indiceNoSet(id);
    reordenarMusica(id, set, n - 1);
  });

  on("#novo-musica-set", "change", e => { session.setDestino = Number(e.target.value) === 2 ? 2 : 1; });

  // Publicar / voltar para rascunho. Grava na hora, sem depender do "Salvar
  // todas as músicas": é uma decisão de visibilidade, não uma edição de texto —
  // sair da tela sem salvar não pode deixar a música publicada por engano nem o
  // contrário.
  const mudarRascunho = async (id, rascunho) => {
    try {
      await updateDoc(P.musica(edicaoCtxId(), id), { rascunho });
      const row = (session.musicasDraft || []).find(m => m.id === id);
      if (row) row.rascunho = rascunho;
      const nome = row ? row.nome : "A música";
      showToast(rascunho ? `"${nome}" voltou para rascunho.` : `"${nome}" foi publicada.`);
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  };
  /* Ciclo da caixinha: automático -> Nova -> Já tocou -> automático. Grava na
     hora, como publicar: é decisão, não texto em edição. */
  /* Link do vídeo da música. Grava na hora, como o set e a ordem: é um campo
     que se mexe sozinho, e misturá-lo no "Salvar todas as músicas" só criaria
     mais uma chance de perder o que foi colado. */
  onAll("[data-ir-videos]", "click", () => { session.videosBusca = ""; go("videos"); });
  on("#btn-back-videos", "click", () => go("batuqueiro"));
  on("#videos-busca", "input", e => { session.videosBusca = e.target.value; renderExterno(); });
  on("#btn-videos-todos", "click", () => { session.videosTodos = !session.videosTodos; render(); });

  onAll("[data-video-musica]", "click", async el => {
    const id = el.dataset.videoMusica;
    const row = (session.musicasDraft || []).find(m => m.id === id);
    if (!row) return;
    const atual = (row.video || "").trim();
    const digitado = prompt(
      `Link do vídeo desta música no YouTube.\n\nCole o endereço do vídeo (youtube.com ou youtu.be). Para tirar o link, apague tudo e confirme.`,
      atual);
    if (digitado === null) return;
    const limpo = linkDeVideoValido(digitado);
    if (limpo === null) {
      alert("Esse endereço não é um link do YouTube.\n\nO campo aceita só youtube.com e youtu.be — é onde o bloco publica os vídeos de arranjo.");
      return;
    }
    try {
      // Carimbo de quando o vídeo entrou: é o que a faixa da área do batuqueiro
      // usa para dizer qual foi o último. Sem ele, "último" seria chute.
      await updateDoc(P.musica(edicaoCtxId(), id), { video: limpo, videoEm: serverTimestamp() });
      row.video = limpo;
      // Sobe para o catálogo do site: é o que faz o link estar lá no ano que vem.
      await registrarVideoNoCatalogo(row.nome, limpo, anoDaEdicao(edicaoCtx()));
      // E alcança os outros carnavais que têm a mesma música.
      await espalharVideoNasEdicoes(row.nome, limpo, { exceto: edicaoCtxId() });
      showToast(limpo ? "Vídeo ligado à música." : "Link do vídeo removido.");
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  });

  onAll("[data-ciclar-nova]", "click", async el => {
    const id = el.dataset.ciclarNova;
    const row = (session.musicasDraft || []).find(m => m.id === id);
    if (!row) return;
    const atual = row.novaManual === true || row.novaManual === false ? row.novaManual : null;
    const proximo = atual === null ? true : (atual === true ? false : null);
    try {
      // null em vez de apagar o campo: o site trata tudo que não é true/false
      // como "automático", e gravar null evita depender de deleteField, que
      // não está importado nem existe no banco simulado dos testes.
      await updateDoc(P.musica(edicaoCtxId(), id), { novaManual: proximo });
      row.novaManual = proximo;
      showToast(proximo === null
        ? `"${row.nome}": voltou para a avaliação automática.`
        : `"${row.nome}": marcada à mão como ${proximo ? "nova" : "já tocada"}.`);
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  });

  onAll("[data-publicar-musica]", "click", el => mudarRascunho(el.dataset.publicarMusica, false));
  onAll("[data-despublicar-musica]", "click", async el => {
    const id = el.dataset.despublicarMusica;
    const emUso = ensaiosCache.filter(e => (e.musicaIds || []).includes(id)).length;
    if (emUso > 0 && !confirm(`Essa música está marcada em ${emUso} ensaio(s). Voltando para rascunho ela some da lista do ensaio para os batuqueiros, mas a marcação continua guardada e volta quando você publicar de novo. Continuar?`)) return;
    mudarRascunho(id, true);
  });

  on("#btn-publicar-todas-musicas", "click", async () => {
    const pendentes = (session.musicasDraft || []).filter(m => m.rascunho);
    if (!pendentes.length) return;
    if (!confirm(`Publicar ${pendentes.length} música${pendentes.length === 1 ? "" : "s"}? A partir daí ${pendentes.length === 1 ? "ela aparece" : "elas aparecem"} para todos os batuqueiros.`)) return;
    const eid = edicaoCtxId();
    try {
      const batch = writeBatch(db);
      pendentes.forEach(m => batch.update(P.musica(eid, m.id), { rascunho: false }));
      await batch.commit();
      pendentes.forEach(m => { m.rascunho = false; });
      showToast(`${pendentes.length} música${pendentes.length === 1 ? "" : "s"} publicada${pendentes.length === 1 ? "" : "s"}.`);
    } catch (err) { alert(friendlyFirestoreError(err)); }
    render();
  });

  onAll("[data-remove-musica]", "click", async el => {
    const id = el.dataset.removeMusica;
    const emUso = ensaiosCache.filter(e => (e.musicaIds || []).includes(id)).length;
    if (emUso > 0 && !confirm(`Essa música está marcada em ${emUso} ensaio(s). Remover mesmo assim? Ela deixa de aparecer nas listas, mas o histórico dos ensaios não é alterado automaticamente.`)) return;
    try {
      await deleteDoc(P.musica(edicaoCtxId(), id));
      if (session.musicasDraft) session.musicasDraft = session.musicasDraft.filter(m => m.id !== id);
      render();
    } catch (err) { alert(friendlyFirestoreError(err)); }
  });

  // ADMIN — cadastros
  onAll("[data-edit-user]", "click", el => {
    session.adminEditingUser = session.adminEditingUser === el.dataset.editUser ? null : el.dataset.editUser;
    // Os comprovantes carregados pertencem a quem estava aberto antes; deixá-los
    // em memória mostraria o financeiro de uma pessoa no cadastro de outra.
    session.pagsDoEditado = null; session.pagsDoEditadoDe = null;
    render();
  });
  onAll("[data-cancel-admin-edit]", "click", () => {
    session.adminEditingUser = null;
    session.pagsDoEditado = null; session.pagsDoEditadoDe = null;
    render();
  });
  onAll("[data-remove-user]", "click", async el => {
    const id = el.dataset.removeUser;
    const ed = edicaoCtx();
    const pessoa = batuqueirosDaEdicao().find(x => x.id === id);
    const jaPago = pessoa ? totalPago(pessoa) : 0;
    // Os comprovantes de pagamento são imutáveis por regra e NÃO são apagados
    // junto. Se a pessoa se inscrever de novo, a inscrição nasce com totalPago 0
    // e ela é cobrada outra vez, com os comprovantes antigos ainda na tela dela.
    // O site recompõe o total na reinscrição, mas o admin precisa saber disso
    // antes de clicar.
    const aviso = jaPago > 0
      ? `\n\nATENÇÃO: ela já registrou ${currency(jaPago)} nesta edição. Os comprovantes não são apagados e o valor volta a contar se ela se inscrever de novo — mas até lá ela some do relatório de pagamentos.`
      : "";
    if (!confirm(`Tirar esta pessoa do ${edicaoLabel(ed)}?\n\nO cadastro e o histórico dela em outros carnavais continuam intactos — ela só deixa de constar nesta edição.${aviso}`)) return;
    try { await deleteDoc(P.inscricao(ed.id, id)); }
    catch (err) { alert(friendlyFirestoreError(err)); }
  });
  document.querySelectorAll("[data-admin-edit-form]").forEach(form => {
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const id = form.dataset.adminEditForm;
      const eid = edicaoCtxId();
      const original = batuqueirosDaEdicao().find(x => x.id === id);
      const pessoaPatch = {
        nome: $(`#ae-nome-${id}`).value.trim(),
        sobrenome: $(`#ae-sobrenome-${id}`).value.trim(),
        apelido: $(`#ae-apelido-${id}`).value.trim(),
        celular: "", dataNascimento: "",   // o contato mora em /contatos, não aqui
        adminAccess: $(`#ae-adminaccess-${id}`).checked,
        presencaAccess: $(`#ae-presencaaccess-${id}`).checked,
      };
      // Só grava o que foi realmente preenchido. Se o listener de /contatos ainda
      // não respondeu (ou falhou), o formulário abre com telefone e nascimento em
      // branco — e gravar esse branco apagaria os dados de verdade sem aviso.
      const contatoPatch = {};
      const celularDigitado = $(`#ae-celular-${id}`).value.trim();
      const nascDigitado = lerDataNascimento(`ae-datanasc-${id}`);
      if (celularDigitado) contatoPatch.celular = celularDigitado;
      if (nascDigitado) contatoPatch.dataNascimento = nascDigitado;
      const inscricaoPatch = {
        vaiTocar: $(`#ae-vaitocar-${id}`).value,
        posicao: $(`#ae-posicao-${id}`).value,
        camisa: $(`#ae-camisa-${id}`).value,
      };
      // Dinheiro e isenção vão para a área restrita, não para a inscrição, que
      // qualquer pessoa logada lê.
      const escolhaIsencao = $(`#ae-isento-${id}`).value;
      const financeiroPatch = {
        // O admin é a única saída quando alguém escolhe o plano errado e já
        // registrou um pagamento (aí o botão do próprio batuqueiro some).
        formaPagamento: $(`#ae-formapagamento-${id}`).value || null,
        isencaoManual: escolhaIsencao === "isento" || escolhaIsencao === "naoIsento" ? escolhaIsencao : null,
      };
      try {
        const batch = writeBatch(db);
        batch.update(P.pessoa(id), pessoaPatch);
        if (Object.keys(contatoPatch).length) batch.set(P.contato(id), contatoPatch, { merge: true });
        if (eid && edicaoEditavel(edicaoCtx())) {
          batch.update(P.inscricao(eid, id), inscricaoPatch);
          batch.set(P.financeiro(eid, id), financeiroPatch, { merge: true });
        }
        await batch.commit();
        session.adminEditingUser = null;
        render();
      } catch (err) { alert(friendlyFirestoreError(err)); }
    });
  });
}

/* Sobe um comprovante de Pix (imagem ou PDF) e devolve onde ele ficou. Imagem
   é reduzida no próprio aparelho antes de subir, como as fotos da WikiBrega:
   print de celular tem 3 a 6 MB e, reduzido, fica em algumas centenas de KB
   sem perder a leitura do valor e da data. PDF sobe como está — reduzir PDF no
   navegador não existe, e comprovante de banco em PDF costuma ser pequeno.
   O uid entra no CAMINHO porque a regra do Storage não consulta o banco: é por
   ele que ela sabe de quem é o arquivo. */
const MAX_MB_COMPROVANTE = 8;
/* Tipo do arquivo, pelo que o navegador informa e, quando ele não informa
   nada, pela extensão do nome. Isso não é zelo excessivo: arquivo vindo de
   gerenciador de arquivos do Android, de .heic do iPhone no Windows, ou do
   WhatsApp às vezes chega com file.type VAZIO — e a checagem olhando só o type
   recusava uma figura legítima dizendo que não era figura. */
const TIPO_POR_EXTENSAO = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif",
  webp: "image/webp", bmp: "image/bmp", heic: "image/heic", heif: "image/heif",
  tif: "image/tiff", tiff: "image/tiff", pdf: "application/pdf",
};
function tipoDoArquivo(file) {
  const informado = (file.type || "").toLowerCase();
  if (informado) return informado;
  const ext = (file.name || "").toLowerCase().split(".").pop();
  return TIPO_POR_EXTENSAO[ext] || "";
}

async function subirComprovante(file, eid, uid) {
  const tipo = tipoDoArquivo(file);
  const ehImagem = tipo.startsWith("image/");
  const ehPdf = tipo === "application/pdf";
  if (!ehImagem && !ehPdf) {
    // A mensagem diz o nome e o que o navegador achou que era: sem isso, quem
    // reclama no grupo não tem como dizer o que aconteceu, e eu também não.
    throw new Error(
      `"${file.name || "arquivo"}" não parece ser uma imagem nem um PDF`
      + `${file.type ? ` (o navegador informou "${file.type}")` : " (o navegador não informou o tipo)"}.`
      + `\n\nVale print, foto do comprovante (JPG, PNG, HEIC) ou PDF. Se o arquivo for uma figura mesmo, abra e salve como JPG ou PNG e tente de novo.`);
  }
  // reduzirImagem devolve o arquivo original quando não consegue abrir (HEIC em
  // navegador que não lê HEIC, por exemplo), então o envio continua valendo.
  const pronto = ehImagem ? await reduzirImagem(file) : file;
  if (pronto.size > MAX_MB_COMPROVANTE * 1024 * 1024) {
    throw new Error(`O arquivo tem ${(pronto.size / 1024 / 1024).toFixed(1)} MB e o limite é ${MAX_MB_COMPROVANTE} MB.`);
  }
  const nomeLimpo = (file.name || "comprovante").replace(/[^a-zA-Z0-9.\-_]/g, "_").slice(-60);
  const caminho = `comprovantes/${eid}/${uid}/${Date.now()}-${nomeLimpo}`;
  const alvo = storageRef(storage, caminho);
  // contentType explícito: subir sem ele faria o arquivo chegar como
  // application/octet-stream e a REGRA do Storage recusaria — a mesma figura
  // que a tela acabou de aceitar.
  await uploadBytes(alvo, pronto, { contentType: pronto.type || tipo });
  return { url: await getDownloadURL(alvo), caminho, tipo: ehPdf ? "pdf" : "imagem" };
}
/* Link para ver um comprovante já enviado. Abre em outra aba: dentro da página
   não dá para ampliar um print, e PDF nem renderiza. */
function linkComprovante(reg, rotulo = "Ver comprovante") {
  if (!reg || !reg.comprovanteUrl) return "";
  return `<a class="link-comprovante" href="${esc(reg.comprovanteUrl)}" target="_blank" rel="noopener noreferrer" title="Abrir o comprovante em outra aba">${esc(rotulo)}${reg.comprovanteTipo === "pdf" ? " (PDF)" : ""}</a>`;
}

/* Copiar texto para a área de transferência. Dois caminhos porque um só não
   cobre os celulares da bateria: a API moderna (navigator.clipboard) exige
   página segura e permissão, e é bloqueada em navegador embutido de aplicativo;
   o caminho antigo (campo escondido + execCommand) ainda funciona lá. Devolve
   true se copiou. */
async function copiarTexto(texto) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(texto);
      return true;
    }
  } catch { /* cai no caminho antigo */ }
  try {
    const campo = document.createElement("textarea");
    campo.value = texto;
    // Fora da tela, mas não display:none — campo escondido assim não é
    // selecionável, e sem seleção não há o que copiar.
    campo.setAttribute("readonly", "");
    campo.style.position = "fixed";
    campo.style.top = "-1000px";
    document.body.appendChild(campo);
    campo.select();
    campo.setSelectionRange(0, texto.length);
    const deu = document.execCommand("copy");
    document.body.removeChild(campo);
    return !!deu;
  } catch { return false; }
}

function on(sel, evt, fn) { const el = $(sel); if (el) el.addEventListener(evt, fn); }
function onAll(sel, evt, fn) { document.querySelectorAll(sel).forEach(el => el.addEventListener(evt, () => fn(el))); }

/* Esc fecha a foto em tela cheia. Registrado uma única vez, no documento: por
   render seriam dezenas de listeners empilhados na mesma tecla. */
document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if (session.wikiFotoAberta) { session.wikiFotoAberta = null; render(); return; }
  if (session.imagemAberta) { session.imagemAberta = null; render(); }
});

/* boot inicial: mostra tela de carregamento até o primeiro onAuthStateChanged responder */
render();
