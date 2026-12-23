// Bot da Karen Martins Cosméticos — consórcio, formulários do site e loja, no Discord.
// Roda no PC do Ítalo. O banco é o Firestore do painel (ti/base/*): o bot lê os grupos e os
// pedidos do site, avisa no Discord e grava de volta as baixas de parcela e as respostas.
import "dotenv/config";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  ActivityType, Client, GatewayIntentBits, Events, REST, Routes, SlashCommandBuilder, EmbedBuilder, ActionRowBuilder,
  ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, MessageFlags, PermissionFlagsBits, ChannelType,
  AttachmentBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
} from "discord.js";
import * as db from "./firestore.js";
import * as C from "./consorcio.js";
import { montarServidor, alternarAreaClientes, completarCanais, completarCargos, aplicarAcessosEquipe, ESTRUTURA, mapaServidor, permissoes, RE_EQUIPE, cargosEquipeExtras } from "./servidor.js";
import * as CR from "./crediario.js";
import { sincronizarRevendi, estadoRevendi, revendiAtivo, forcarSincronizacao, buscarCatalogo, abrirPainel, pegarParcelas } from "./revendi.js";
import * as PR from "./painel-revendi.js";
import { assinatura, lerCartoesPostados, atualizarCartoes, marcarApagadas } from "./cartoes-vendas.js";
import * as Q from "./consorcio-revendi.js";
import * as G from "./graficos.js";
import * as V from "./visual.js";
import * as S from "./sets.js";
import * as CV from "./conversa.js";
import { instalarMidia } from "./midia.js";
import { criarRevezamento, LIDER_EXPIRA, BATIDA_PRINCIPAL, BATIDA_RESERVA, SINAL_RESERVA } from "./revezamento.js";

const TOKEN = process.env.DISCORD_TOKEN || "";
const GUILD_ID = process.env.DISCORD_GUILD_ID || "";
const PORTA = Number(process.env.PORT || 3100);
const PASTA = process.env.KAREN_BOT_DATA || path.resolve("dados");
const INTERVALO = Math.max(45, Number(process.env.INTERVALO_SEGUNDOS || 90)) * 1000;
const COR = V.CORES.marca, VERDE = V.CORES.pago, VERMELHO = V.CORES.atraso, AZUL = V.CORES.info, AMARELO = V.CORES.atencao, ROXO = V.CORES.crediario;
const EFEMERA = { flags: MessageFlags.Ephemeral };
// Revezamento entre PCs: só um bot fica ligado ao Discord; os outros esperam de reserva.
const PC = String(process.env.NOME_DO_PC || process.env.COMPUTERNAME || os.hostname()).slice(0, 60);
// PRIORIDADE no .env (1 = preferido, 2 = reserva): quando o preferido volta, pega o bot de volta.
const PRIORIDADE = Math.max(0, Number(process.env.PRIORIDADE || 1)) || 1;
let papel = "iniciando";

if (!TOKEN || !GUILD_ID) { console.error("Faltam DISCORD_TOKEN e/ou DISCORD_GUILD_ID no .env."); process.exit(1); }
if (!db.firestoreConfigurado()) console.error("ATENÇÃO: falta FIREBASE_SERVICE_ACCOUNT_JSON no .env — o bot não consegue ler o painel.");

// ---------------------------------------------------------------- estado
fs.mkdirSync(PASTA, { recursive: true });
const ARQ = path.join(PASTA, "estado.json");
let estado = { canais: {}, cargos: {}, threads: {}, versoes: {}, vistos: {}, cursorLeads: "", resumoDia: "", cobrancaMes: {}, vinculos: {}, clientesAbertos: false };
function carregarLocal() { try { return JSON.parse(fs.readFileSync(ARQ, "utf8")); } catch { return null; } }
let salvarTimer = null;
const copiarEstado = () => { clearTimeout(salvarTimer); return db.definir("botKaren", "estado", { json: JSON.stringify(estado), salvoEm: estado._salvoEm || new Date(db.agora()).toISOString() }); };
function salvar() {
  estado._salvoEm = new Date(db.agora()).toISOString();
  fs.writeFileSync(ARQ, JSON.stringify(estado, null, 2));
  clearTimeout(salvarTimer);
  // Cópia no Firestore: reinstalar o bot em outro PC não perde canais, tópicos nem vínculos.
  salvarTimer = setTimeout(() => copiarEstado().catch((e) => log("cópia do estado falhou: " + e.message)), 5000);
}
async function carregarEstado() {
  // Com dois PCs revezando, vale o estado mais novo (o do Firestore costuma ser o do outro PC).
  const local = carregarLocal();
  let remoto = null;
  try { const d = await db.obter("botKaren", "estado"); if (d?.json) remoto = { ...JSON.parse(d.json), _salvoEm: d.salvoEm || "" }; }
  catch (e) { log("estado do Firestore indisponível: " + e.message); }
  const usarRemoto = remoto && (!local || String(remoto._salvoEm) > String(local._salvoEm || ""));
  estado = { ...estado, ...(usarRemoto ? remoto : local || {}) };
  if (usarRemoto) log("estado recuperado do Firestore");
  V.usarEmojis(estado.emojis);
}

// ---------------------------------------------------------------- utilidades
// GuildMessages (não privilegiado) só para saber que chegou um print em #comprovantes.
// LER_CONVERSAS=sim (+ "Message Content Intent" ligado no Developer Portal) faz a conversa dos tickets sair completa no arquivo.
const LER_CONVERSAS = String(process.env.LER_CONVERSAS || "").toLowerCase() === "sim";
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildVoiceStates, ...(LER_CONVERSAS ? [GatewayIntentBits.MessageContent] : [])] });
let guild = null;
let grupos = new Map();
let ultimoCiclo = null, ultimoErro = "";
function log(msg) { console.log(`[${new Date().toISOString()}] ${msg}`); }
async function canal(chave) {
  const id = estado.canais?.[chave];
  if (!id || !guild) return null;
  try { return guild.channels.cache.get(id) || await guild.channels.fetch(id); } catch { return null; }
}
async function enviar(chave, conteudo) {
  const c = await canal(chave);
  if (!c) return null;
  try { return await c.send(V.decorar(conteudo)); } catch (e) { log(`não consegui postar em ${chave}: ${e.message}`); return null; }
}
async function avisarLog(texto) { log(texto); await enviar("logs", { content: texto.slice(0, 1900) }); }
const curto = (t, n) => { const s = String(t || ""); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const ehEquipe = (i) => {
  const m = i.member;
  if (!m) return false;
  if (m.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  const ids = [estado.cargos?.dona, estado.cargos?.admin].filter(Boolean);
  return ids.some((id) => m.roles?.cache?.has(id));
};
/** Karen, Admin ou 💰 Financeiro: crediário, consórcio, vendas e baixas. */
const ehFinanceiro = (i) => ehEquipe(i) || Boolean(estado.cargos?.financeiro && i.member?.roles?.cache?.has(estado.cargos.financeiro));
/** Qualquer pessoa da equipe (inclui 💼 Atendente e cargos criados à mão). */
const ehAtendente = (i) => ehFinanceiro(i) || Boolean(ehDaEquipe(i.member));
/** Cargos marcados nos avisos para a equipe. */
const cargosDaEquipe = () => [...["dona", "admin", "atendente", "financeiro"].map((k) => estado.cargos?.[k]), ...cargosEquipeExtras(guild, estado.cargos).map((r) => r.id)].filter(Boolean);
const linhaLink = (rotulo, url) => url ? `[${rotulo}](${url})` : rotulo;

// ---------------------------------------------------------------- respostas prontas (/resposta)
// {cliente} vira a menção da cliente do ticket.
const RESPOSTAS_PRONTAS = [
  { id: "aguarde", nome: "⏳ Recebido, já estou vendo", texto: "Recebido, {cliente}! 💝 Já estou vendo aqui e te respondo em instantes." },
  { id: "foto", nome: "📸 Mandar foto/print", texto: "Consegue me mandar uma **foto ou print** do produto (ou da revista com o código)? Assim eu confiro certinho pra você. 📸" },
  { id: "estoque", nome: "🛍️ Tem na pronta-entrega", texto: "Tem sim! 🛍️ Esse está na **pronta-entrega**. Quer que eu já separe pra você?" },
  { id: "encomenda", nome: "📦 É por encomenda", texto: "Esse eu peço pra você na próxima **encomenda**. 📦 Assim que chegar eu te aviso aqui e combinamos a entrega." },
  { id: "pix", nome: "💸 Mandar comprovante do Pix", texto: "Assim que fizer o **Pix**, é só mandar o comprovante aqui no ticket que eu já dou baixa. 💸" },
  { id: "chegou", nome: "🎉 Seu pedido chegou", texto: "Oba, {cliente}! 🎉 **Seu pedido chegou!** Vamos combinar o melhor dia e horário para a entrega?" },
  { id: "entrega", nome: "🚚 Combinar entrega", texto: "Qual o melhor **dia, horário e endereço** para a entrega? 🚚" },
  { id: "consorcio", nome: "💳 Como funciona o consórcio", texto: "No **consórcio** você paga uma parcela por mês e, ao quitar, resgata o valor do prêmio em produtos. 💳 Os grupos e as vagas ficam em italoinfotec.com.br/karen/consorcio/ — quer que eu te coloque na lista do próximo grupo?" },
  { id: "troca", nome: "🔁 Troca/defeito", texto: "Sinto muito pelo problema! 🔁 Me manda uma **foto do produto e da embalagem** e me conta o que aconteceu, que eu resolvo a troca com você." },
  { id: "encerrar", nome: "🔒 Resolvido? Pode fechar", texto: "Prontinho, {cliente}! 💝 Se estiver tudo certo, pode fechar o ticket no botão 🔒 **Fechar ticket** — e depois me conta como foi nas estrelinhas ⭐." },
  { id: "aindaai", nome: "👀 Ainda está aí?", texto: "{cliente}, ainda está por aqui? 💝 Se precisar de mais alguma coisa é só responder." },
];

// ---------------------------------------------------------------- comandos
const comandos = [
  new SlashCommandBuilder().setName("consorcio").setDescription("Consórcio da Karen")
    .addSubcommand((s) => s.setName("resumo").setDescription("Resumo dos grupos ou de um grupo")
      .addStringOption((o) => o.setName("grupo").setDescription("Grupo").setAutocomplete(true)))
    .addSubcommand((s) => s.setName("atrasados").setDescription("Quem está com parcela atrasada")
      .addStringOption((o) => o.setName("grupo").setDescription("Grupo").setAutocomplete(true)))
    .addSubcommand((s) => s.setName("pagou").setDescription("Dar baixa numa parcela")
      .addStringOption((o) => o.setName("grupo").setDescription("Grupo").setAutocomplete(true).setRequired(true))
      .addStringOption((o) => o.setName("membro").setDescription("Membro").setAutocomplete(true).setRequired(true))
      .addStringOption((o) => o.setName("mes").setDescription("Mês (em branco = a parcela mais antiga em aberto)").setAutocomplete(true)))
    .addSubcommand((s) => s.setName("desfazer").setDescription("Desmarcar uma parcela paga por engano")
      .addStringOption((o) => o.setName("grupo").setDescription("Grupo").setAutocomplete(true).setRequired(true))
      .addStringOption((o) => o.setName("membro").setDescription("Membro").setAutocomplete(true).setRequired(true))
      .addStringOption((o) => o.setName("mes").setDescription("Mês pago").setAutocomplete(true).setRequired(true)))
    .addSubcommand((s) => s.setName("membro").setDescription("Situação de um membro")
      .addStringOption((o) => o.setName("grupo").setDescription("Grupo").setAutocomplete(true).setRequired(true))
      .addStringOption((o) => o.setName("membro").setDescription("Membro").setAutocomplete(true).setRequired(true)))
    .addSubcommand((s) => s.setName("links").setDescription("Links de renovação e do banco de reserva"))
    .addSubcommand((s) => s.setName("atualizar").setDescription("Atualiza agora os tópicos dos grupos e as cobranças com o painel"))
    .addSubcommand((s) => s.setName("novo-grupo").setDescription("Cria um grupo novo (abre um formulário)"))
    .addSubcommand((s) => s.setName("adicionar").setDescription("Coloca uma pessoa num grupo (do banco de reserva, da renovação ou digitando)")
      .addStringOption((o) => o.setName("grupo").setDescription("Grupo").setAutocomplete(true).setRequired(true))
      .addStringOption((o) => o.setName("interessado").setDescription("Quem respondeu a renovação ou o banco de reserva").setAutocomplete(true))
      .addStringOption((o) => o.setName("nome").setDescription("Nome (se não for da lista)"))
      .addStringOption((o) => o.setName("whatsapp").setDescription("WhatsApp com DDD (se não for da lista)"))),
  new SlashCommandBuilder().setName("cliente").setDescription("Ficha da cliente: consórcios e crediário do Revendi")
    .addStringOption((o) => o.setName("quem").setDescription("Nome ou WhatsApp").setAutocomplete(true).setRequired(true)),
  new SlashCommandBuilder().setName("revendi").setDescription("Dados do Revendi")
    .addSubcommand((s) => s.setName("vendas").setDescription("Vendas de um período")
      .addStringOption((o) => o.setName("periodo").setDescription("Período").setRequired(true).addChoices(
        { name: "hoje", value: "0" }, { name: "últimos 7 dias", value: "7" }, { name: "últimos 30 dias", value: "30" }, { name: "este mês", value: "mes" })))
    .addSubcommand((s) => s.setName("entregas").setDescription("Vendas ainda não entregues"))
    .addSubcommand((s) => s.setName("estoque").setDescription("Vencendo, esgotados e parados"))
    .addSubcommand((s) => s.setName("aniversarios").setDescription("Aniversariantes dos próximos 30 dias"))
    .addSubcommand((s) => s.setName("sumidas").setDescription("Clientes sem comprar há 60+ dias"))
    .addSubcommand((s) => s.setName("posicao").setDescription("Posição da empresa: vendas, compras, lucro, caixa, a receber e a pagar")
      .addStringOption((o) => o.setName("periodo").setDescription("Período (em branco = mês e ano)").addChoices(
        { name: "este mês", value: "mes" }, { name: "mês passado", value: "anterior" }, { name: "este ano", value: "ano" }, { name: "desde o começo", value: "tudo" })))
    .addSubcommand((s) => s.setName("analise").setDescription("Lucro provável, caixa dos próximos meses, riscos e o que fazer"))
    .addSubcommand((s) => s.setName("consorcio").setDescription("Confere as cotas do Revendi com os grupos do consórcio"))
    .addSubcommand((s) => s.setName("sincronizar").setDescription("Lê o Revendi agora (em vez de esperar 30 min)"))
    .addSubcommand((s) => s.setName("meta").setDescription("Define a meta de vendas do mês (aparece no painel 🌸 hoje)")
      .addNumberOption((o) => o.setName("valor").setDescription("Meta em R$ (0 = sem meta)").setRequired(true).setMinValue(0))),
  new SlashCommandBuilder().setName("produto").setDescription("Catálogo das marcas: foto, preço sugerido e se tem no estoque")
    .addStringOption((o) => o.setName("busca").setDescription("Código da revista ou nome").setAutocomplete(true).setRequired(true)),
  new SlashCommandBuilder().setName("anunciar").setDescription("Posta um anúncio em ✨ novidades (promoção, lançamento, aviso)")
    .addStringOption((o) => o.setName("titulo").setDescription("Título").setRequired(true).setMaxLength(200))
    .addStringOption((o) => o.setName("mensagem").setDescription("Texto (use \\n para pular linha)").setRequired(true).setMaxLength(1500))
    .addAttachmentOption((o) => o.setName("imagem").setDescription("Imagem do anúncio (opcional)"))
    .addBooleanOption((o) => o.setName("avisar_clientes").setDescription("Marcar as clientes (notificação)?")),
  new SlashCommandBuilder().setName("loja").setDescription("Loja do site")
    .addSubcommand((s) => s.setName("pedidos").setDescription("Pedidos da loja dos últimos 7 dias")),
  new SlashCommandBuilder().setName("servidor").setDescription("Organização do servidor")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName("montar").setDescription("APAGA os canais e cargos atuais e cria o servidor da Karen"))
    .addSubcommand((s) => s.setName("clientes").setDescription("Mostrar ou esconder a Área das Clientes")
      .addStringOption((o) => o.setName("acao").setDescription("abrir ou fechar").setRequired(true).addChoices({ name: "abrir", value: "abrir" }, { name: "fechar", value: "fechar" })))
    .addSubcommand((s) => s.setName("acesso").setDescription("Define quem vê/entra num canal ou call criado à mão")
      .addChannelOption((o) => o.setName("canal").setDescription("Canal ou call").setRequired(true))
      .addStringOption((o) => o.setName("para").setDescription("Quem acessa").setRequired(true).addChoices(
        { name: "só a equipe (Karen e Admin)", value: "equipe" }, { name: "clientes e consorciadas", value: "clientes" },
        { name: "só consorciadas", value: "consorciadas" }, { name: "qualquer pessoa do servidor", value: "publico" })))
    .addSubcommand((s) => s.setName("trocar-pc").setDescription("Passa o bot para o outro PC (trabalho ↔ casa) na hora"))
    .addSubcommand((s) => s.setName("mapa").setDescription("Mostra cada canal e call e quem consegue ver (todos, clientes, só equipe)"))
    .addSubcommand((s) => s.setName("vincular").setDescription("Liga uma pessoa do Discord ao WhatsApp dela (para /minhas-parcelas)")
      .addUserOption((o) => o.setName("pessoa").setDescription("Pessoa").setRequired(true))
      .addStringOption((o) => o.setName("whatsapp").setDescription("WhatsApp com DDD").setRequired(true))),
  new SlashCommandBuilder().setName("resposta").setDescription("Envia uma resposta pronta no ticket")
    .addStringOption((o) => o.setName("texto").setDescription("Qual resposta").setRequired(true)
      .addChoices(...RESPOSTAS_PRONTAS.map((r) => ({ name: r.nome, value: r.id })))),
  new SlashCommandBuilder().setName("convite").setDescription("Link para convidar alguém para o Discord da Karen"),
  new SlashCommandBuilder().setName("minhas-parcelas").setDescription("Ver as minhas parcelas do consórcio (só você vê)"),
  new SlashCommandBuilder().setName("ajuda").setDescription("O que o bot da Karen faz"),
].map((c) => c.toJSON());

async function registrarComandos() {
  const rest = new REST({ version: "10" }).setToken(TOKEN);
  await rest.put(Routes.applicationGuildCommands(client.user.id, GUILD_ID), { body: comandos });
  log(`${comandos.length} comandos registrados`);
}

// ---------------------------------------------------------------- respostas de renovação e reservas
let renovacoes = new Map(), reservas = [], respostasLidas = 0;
const renovaDoLead = (l) => (String(l.detalhe || "").match(/\[ref:renova-(sim|talvez|nao)\]/) || [])[1] || "";
const grupoDoLead = (l) => (String(l.detalhe || "").match(/\[grupo:([^\]]+)\]/) || [])[1] || "";
async function carregarRespostas(forcar = false) {
  if (!forcar && Date.now() - respostasLidas < 30 * 60000) return;
  const [ren, res] = await Promise.all([db.leadsPorOrigem("consorcio-renovacao"), db.leadsPorOrigem("consorcio-reserva")]);
  respostasLidas = Date.now();
  const mapa = new Map();
  ren.sort((a, b) => String(a.criadoEm).localeCompare(String(b.criadoEm))).forEach((l) => {
    const t = C.chaveTel(l.whatsapp);
    if (!t) return;
    const info = { renova: renovaDoLead(l), grupo: grupoDoLead(l), criadoEm: l.criadoEm, nome: l.nome, whatsapp: l.whatsapp };
    mapa.set(t + "|" + info.grupo, info); mapa.set(t, info);
  });
  renovacoes = mapa;
  reservas = res.sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm)));
}
function renovacaoDe(g, m) {
  const t = C.chaveTel(m.whatsapp);
  return t ? renovacoes.get(t + "|" + g.codigo) || renovacoes.get(t) || null : null;
}
const ICONE_RENOVA = { sim: "🔁 renova", talvez: "🤔 talvez", nao: "❌ não renova" };
/** Quem respondeu "sim/talvez" ou entrou no banco de reserva e ainda não está num grupo em formação. */
function interessados() {
  const emFormacao = new Set([...grupos.values()].filter((g) => C.situacao(g) === "formando").flatMap((g) => (g.membros || []).map((m) => C.chaveTel(m.whatsapp))));
  const vistos = new Set(), out = [];
  const add = (nome, whatsapp, tipo) => { const t = C.chaveTel(whatsapp); if (!t || vistos.has(t) || emFormacao.has(t)) return; vistos.add(t); out.push({ nome, whatsapp, tipo, tel: t }); };
  [...renovacoes.entries()].filter(([k]) => !k.includes("|")).map(([, v]) => v).filter((v) => v.renova === "sim").forEach((v) => add(v.nome, v.whatsapp, "renova"));
  [...renovacoes.entries()].filter(([k]) => !k.includes("|")).map(([, v]) => v).filter((v) => v.renova === "talvez").forEach((v) => add(v.nome, v.whatsapp, "talvez"));
  reservas.forEach((l) => add(l.nome, l.whatsapp, "reserva R$ " + ((String(l.detalhe).match(/\[valor:([^\]]+)\]/) || [])[1] || "?")));
  return out;
}
// Crediário do Revendi (ti/base/crediario), lido a cada 5 min. Vazio enquanto a integração não liga.
let crediario = [], crediarioLido = 0, crediarioCompleto = 0, vendasPorDia = {};
let sinalVendas = "", sinalPainel = "";
async function carregarCrediario(forcar = false) {
  if (!forcar && Date.now() - crediarioLido < 5 * 60000) return;
  // Cada parcela lida conta na cota diária do Firebase (50 mil leituras no plano grátis). Só relê tudo quando a
  // sincronização gravou algo novo (sinal em revendiVendas/revendiPainel) ou a cada 2 h, por garantia.
  const daqui = pegarParcelas();
  if (daqui) { crediario = daqui; crediarioCompleto = Date.now(); }
  const v = await db.obter("botKaren", "revendiVendas"), novoV = v?.atualizadoEm || "";
  if (v?.dias) { try { vendasPorDia = JSON.parse(v.dias); } catch {} }
  const novoP = (await db.obterCampos("botKaren", "revendiPainel", ["atualizadoEm"]))?.atualizadoEm || "";
  if (!daqui && (forcar || !crediarioCompleto || novoV !== sinalVendas || novoP !== sinalPainel || Date.now() - crediarioCompleto > 2 * 3600e3)) {
    crediario = await db.listar("crediario"); crediarioCompleto = Date.now();
  }
  sinalVendas = novoV;
  if (novoP !== sinalPainel || !temPainel()) try {
    const p = await db.obter("botKaren", "revendiPainel"), d = abrirPainel(p);
    if (d) {
      const desde = PR.somarDias(CR.hojeISO(), -400), todas = d.vendas || [];
      posicaoRV = abrirPainel(await db.obter("botKaren", "revendiPosicao").catch(() => null)) || posicaoRV;
      grupoDaCota = new Map((posicaoRV?.cotas || []).map((c) => [c.venda, c.codigo])); clientesCota = Q.clientesDasCotas(todas);
      painelRV = { todas, vendas: todas.filter((v) => v.data >= desde), clientes: d.clientes || [], produtos: d.produtos || [], atualizadoEm: d.atualizadoEm || "" }; sinalPainel = novoP; }
  } catch (e) { log("painel do Revendi: " + e.message); }
  crediarioLido = Date.now();
}
// Retrato do Revendi (vendas, clientes, estoque) gravado pela sincronização. Vazio até a primeira leitura.
let posicaoRV = null, grupoDaCota = new Map(), clientesCota = new Set();
let painelRV = { todas: [], vendas: [], clientes: [], produtos: [], atualizadoEm: "" };
const temPainel = () => Boolean(painelRV.atualizadoEm);
const somarVendas = (filtro) => Object.entries(vendasPorDia).filter(([d]) => filtro(d)).reduce((t, [, v]) => ({ qtd: t.qtd + (v.qtd || 0), total: t.total + (v.total || 0) }), { qtd: 0, total: 0 });
const clientesCrediario = () => CR.porCliente(crediario);

async function publicarGrupos() {
  await db.definir("rastreio", "consorcio-grupos", { grupos: C.gruposPublicos([...grupos.values()]), atualizadoEm: new Date().toISOString() }).catch((e) => log("publicar grupos: " + e.message));
}

// ---------------------------------------------------------------- embeds do consórcio
function grupoPorCodigo(v) {
  const s = String(v || "").trim().toUpperCase();
  return grupos.get(v) || [...grupos.values()].find((g) => String(g.codigo).toUpperCase() === s) || null;
}
function embedGrupo(g) {
  const r = C.resumoGrupo(g);
  const sit = C.situacao(g);
  const membros = (g.membros || []).slice().sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR"));
  const linhas = membros.map((m) => {
    const x = C.resumoMembro(g, m);
    const ic = x.quitado ? "✅" : x.atrasadas.length ? "⚠️" : sit === "formando" ? "🕒" : "🟢";
    const rv = sit !== "formando" ? renovacaoDe(g, m) : null;
    const renova = sit === "formando" ? "" : rv ? ` · ${ICONE_RENOVA[rv.renova] || "respondeu"}` : " · ⏳ sem resposta";
    return `${ic} **${curto(m.nome, 40)}** \`${V.barra(x.pagas, x.total, 10)}\` ${x.pagas}/${x.total}` + (x.atrasadas.length ? ` · ${x.atrasadas.length} atrasada(s)` : "") +
      (m.resgatadoEm ? " · 🎁 resgatou" : x.quitado ? " · 🎁 falta resgatar" : "") + renova;
  });
  const e = new EmbedBuilder().setColor(sit === "andamento" ? (r.comAtraso.length ? VERMELHO : VERDE) : sit === "formando" ? AZUL : V.CORES.neutro)
    .setTitle(C.nomeGrupo(g)).setURL(C.URL_PAINEL)
    .setDescription(curto(linhas.join("\n") || "_Sem membros. Adicione pelo painel._", 4000))
    .addFields(
      { name: "Situação", value: C.ROTULO[sit], inline: true },
      { name: "Prêmio", value: C.brl(g.premio), inline: true },
      { name: "Vencimento", value: `dia ${g.vencimento || 10}`, inline: true },
      { name: "Membros", value: `${r.membros}${g.vagas ? " / " + g.vagas : ""}`, inline: true },
      { name: "Parcela atual", value: sit === "andamento" ? `${r.parcelaAtual} de ${g.parcelas}` : "—", inline: true },
      { name: "Arrecadado", value: `${C.brl(r.arrecadado)} de ${C.brl(r.previsto)}`, inline: true },
    )
    .setFooter({ text: `Atualizado ${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}` });
  if (sit === "andamento") e.addFields({ name: "Este mês", value: `${r.pagosNoMes} pagaram · ${r.faltamNoMes.length} faltam`, inline: true }, { name: "Em atraso", value: r.comAtraso.length ? `${r.comAtraso.length} · ${C.brl(r.emAtraso)}` : "ninguém 🎉", inline: true });
  if (sit !== "formando" && membros.length) {
    const cont = { sim: 0, talvez: 0, nao: 0, sem: 0 };
    membros.forEach((m) => { const rv = renovacaoDe(g, m); cont[rv ? (rv.renova || "sem") : "sem"]++; });
    e.addFields({ name: "Renovação", value: `🔁 ${cont.sim} · 🤔 ${cont.talvez} · ❌ ${cont.nao} · ⏳ ${cont.sem} sem resposta`, inline: false });
  }
  if (g.obs) e.addFields({ name: "Observações", value: curto(g.obs, 1000) });
  return e;
}
function menuMembros(prefixo, g, lista, placeholder, sufixo = "") {
  const opcoes = lista.slice(0, 25).map(({ m, descricao, ym }) => ({ label: curto(m.nome, 100), value: prefixo === "baixa" || prefixo.startsWith("comp:m") ? C.opcaoBaixa(m.id, ym) : m.id, description: curto(descricao, 100) }));
  if (!opcoes.length) return null;
  return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`${prefixo}:${g.id}${sufixo}`).setPlaceholder(placeholder).addOptions(opcoes));
}
function componentesGrupo(g) {
  const linhas = [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`g:atualizar:${g.id}`).setLabel("Atualizar").setEmoji("🔄").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setLabel("Abrir no painel").setStyle(ButtonStyle.Link).setURL(C.URL_PAINEL),
  )];
  if (C.situacao(g) !== "formando") {
    const abertos = (g.membros || []).map((m) => ({ m, x: C.resumoMembro(g, m) })).filter(({ x }) => x.abertas.length)
      .sort((a, b) => b.x.atrasadas.length - a.x.atrasadas.length || String(a.m.nome).localeCompare(String(b.m.nome), "pt-BR"))
      .map(({ m, x }) => ({ m, ym: x.atrasadas[0] || x.abertas[0], descricao: `Próxima: ${C.rotuloMes(x.atrasadas[0] || x.abertas[0], true)}${x.atrasadas.length ? " · " + x.atrasadas.length + " atrasada(s)" : ""}` }));
    const menu = menuMembros("baixa", g, abertos, "✅ Dar baixa na parcela de…");
    if (menu) linhas.push(menu);
  }
  return linhas;
}

async function atualizarTopico(g) {
  const forum = await canal("grupos");
  if (!forum) return;
  if (forum.type !== ChannelType.GuildForum) return atualizarMensagemGrupo(forum, g);
  const nome = curto(`${g.codigo} · ${C.brl(g.valorParcela)} · ${g.inicio ? C.rotuloMes(g.inicio) + " a " + C.rotuloMes(C.fimDo(g)) : "a definir"}`, 100);
  const conteudo = { embeds: [embedGrupo(g)], components: componentesGrupo(g) };
  let thread = null;
  const id = estado.threads[g.id];
  if (id) { try { thread = await client.channels.fetch(id); } catch (e) { if (e.code !== 10003) throw e; } } // só recria se foi apagado mesmo
  if (!thread) {
    thread = await forum.threads.create({ name: nome, autoArchiveDuration: 10080, message: conteudo });
    estado.threads[g.id] = thread.id; salvar();
    return;
  }
  if (thread.archived) await thread.setArchived(false).catch(() => {});
  if (thread.name !== nome) await thread.setName(nome).catch(() => {});
  const inicial = await thread.fetchStarterMessage().catch(() => null);
  if (inicial) await inicial.edit(conteudo);
  else await thread.send(conteudo);
}

/** Servidor sem fórum: uma mensagem fixa por grupo no canal #grupos, editada a cada mudança. */
async function atualizarMensagemGrupo(c, g) {
  const conteudo = { embeds: [embedGrupo(g)], components: componentesGrupo(g) };
  const id = String(estado.threads[g.id] || "");
  const msg = id.startsWith("msg:") ? await c.messages.fetch(id.slice(4)).catch(() => null) : null;
  if (msg) { await msg.edit(conteudo); return; }
  const nova = await c.send(conteudo);
  estado.threads[g.id] = "msg:" + nova.id; salvar();
  await nova.pin().catch(() => {});
}

// ---------------------------------------------------------------- leitura do painel
const ORIGENS = {
  "consorcio-renovacao": "renovacoes", "consorcio-reserva": "reservas",
  "black-friday-pedido": "pedidos", "sacola-misteriosa": "sacola", "black-friday": "roleta",
};
function campo(detalhe, rotulo) {
  const m = String(detalhe || "").match(new RegExp(rotulo + ":\\s*([^|\\[]+)"));
  return m ? m[1].trim() : "";
}
function mensagemLead(l) {
  const destino = ORIGENS[l.origem];
  const tel = C.fone(l.whatsapp);
  const quando = new Date(l.criadoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const e = new EmbedBuilder().setColor(COR).setFooter({ text: quando });
  const botoes = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`lead:wa:${l.id}`).setLabel("Responder no WhatsApp").setEmoji("📲").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`lead:ok:${l.id}`).setLabel("Marcar respondida").setEmoji("✅").setStyle(ButtonStyle.Secondary),
  );
  if (destino === "renovacoes") {
    const renova = (String(l.detalhe).match(/\[ref:renova-(sim|talvez|nao)\]/) || [])[1] || "";
    const nota = Number((String(l.detalhe).match(/\[nota:(\d)\]/) || [])[1]) || 0;
    e.setColor(renova === "sim" ? VERDE : renova === "talvez" ? AMARELO : V.CORES.neutro)
      .setTitle(`🔁 ${l.nome} respondeu a renovação`)
      .setDescription([
        `**Grupo:** ${campo(l.detalhe, "Grupo") || "—"}`,
        `**Nota:** ${nota ? "★".repeat(nota) + "☆".repeat(5 - nota) : "—"}`,
        `**Renova?** ${renova === "sim" ? "✅ Sim" : renova === "talvez" ? "🤔 Talvez" : renova === "nao" ? "❌ Não" : "—"}`,
        campo(l.detalhe, "O que gosta") && `**O que gosta:** ${campo(l.detalhe, "O que gosta")}`,
        campo(l.detalhe, "Pode melhorar") && `**Pode melhorar:** ${campo(l.detalhe, "Pode melhorar")}`,
        campo(l.detalhe, "Sugestões") && `**Sugestões:** ${campo(l.detalhe, "Sugestões")}`,
        `**WhatsApp:** ${tel}`,
      ].filter(Boolean).join("\n"));
  } else if (destino === "reservas") {
    e.setTitle(`📝 ${l.nome} entrou no banco de reserva`).setDescription(C.semMarcas(l.detalhe).split(" | ").map((t) => "• " + t).join("\n") + `\n**WhatsApp:** ${tel}`);
  } else if (destino === "pedidos") {
    e.setTitle(`🛒 Pedido na loja · ${l.equipamento || ""}`).setDescription(`**${l.nome}** · ${tel}\n${curto(C.semMarcas(l.detalhe), 1500)}\n\nConfirme o Pix no painel: Loja da Karen › Pedidos.`);
    botoes.addComponents(new ButtonBuilder().setLabel("Abrir pedidos").setStyle(ButtonStyle.Link).setURL("https://italoinfotec.com.br/sistema.html#/karen/pedidos"));
  } else if (destino === "sacola") {
    e.setTitle(`🎁 Sacola Misteriosa · ${l.nome}`).setDescription(`${curto(C.semMarcas(l.detalhe), 1500)}\n**WhatsApp:** ${tel}`);
  } else {
    e.setTitle(`🎡 Cupom da roleta · ${l.nome}`).setDescription(`${curto(C.semMarcas(l.detalhe), 600)}\n**WhatsApp:** ${tel}`);
  }
  return { destino, conteudo: { embeds: [e], components: [botoes] } };
}

let leadFalhas = { id: "", n: 0 };
async function verificarLeads() {
  // Na primeira vez, só o último dia (não inunda o Discord com a Black Friday inteira).
  const desde = estado.cursorLeads || new Date(Date.now() - 864e5).toISOString();
  const leads = await db.leadsDesde(desde);
  for (const l of leads) {
    if (ORIGENS[l.origem] && !l.discordEm) {
      const { destino, conteudo } = mensagemLead(l);
      const msg = await enviar(destino, conteudo);
      // O Discord falhou: não passa adiante, tenta de novo no próximo ciclo (até 5 vezes), para não perder pedido.
      if (!msg && await canal(destino) && (leadFalhas = leadFalhas.id === l.id ? { id: l.id, n: leadFalhas.n + 1 } : { id: l.id, n: 1 }).n < 5) break;
      if (msg) {
        await db.atualizar("leads", l.id, { discordEm: new Date().toISOString() }).catch((e) => log("não marquei o lead: " + e.message));
        if (["renovacoes", "reservas", "pedidos"].includes(destino)) await enviar("alertas", { content: `🔔 Novo em <#${msg.channelId}>: **${curto(l.nome, 60)}**` });
        if (destino === "renovacoes" || destino === "reservas") respostasLidas = 0;
        if (destino === "renovacoes") {
          const t = C.chaveTel(l.whatsapp);
          for (const g of grupos.values()) if ((g.membros || []).some((m) => C.chaveTel(m.whatsapp) === t)) delete estado.versoes[g.id];
        }
      }
    }
    estado.cursorLeads = l.criadoEm;
  }
  if (leads.length) salvar();
}

async function verificarGrupos() {
  const lista = await db.listar("consorcios");
  grupos = new Map(lista.map((g) => [g.id, g]));
  for (const g of lista) {
    // O dia entra na versão: passou do vencimento, o grupo mostra o atraso mesmo sem ninguém mexer no painel.
    const versao = g._atualizado + (C.situacao(g) === "andamento" ? "|" + C.agoraSP().data : "|" + C.situacao(g));
    if (estado.versoes[g.id] === versao) continue;
    const antes = estado.vistos[g.id];
    const agora = {};
    for (const m of g.membros || []) agora[m.id] = { pagos: Object.keys(m.pagos || {}).filter((k) => m.pagos[k]), resgate: m.resgatadoEm || "" };
    if (antes && g.atualizadoPor === "consolidado") {
      await enviar("pagamentos", { content: `📦 **${g.codigo}** (2025) consolidado: ${(g.membros || []).length} pessoa(s) com tudo pago e prêmio entregue.` });
    } else if (antes) {
      const linhas = [], origem = { "bot-discord": "", revendi: " _(pelo Revendi)_" }[g.atualizadoPor] ?? " _(pelo painel)_";
      for (const m of g.membros || []) {
        const a = antes[m.id] || { pagos: [], resgate: "" };
        const { novos, desfeitos } = C.mudancasDeBaixa(a.pagos, agora[m.id].pagos);
        if (desfeitos.length) linhas.push(`↩️ Baixa desfeita: **${m.nome}** · ${g.codigo} · ${desfeitos.map((ym) => C.rotuloMes(ym, true)).join(", ")}${origem}`);
        if (novos.length) {
          const x = C.resumoMembro(g, m);
          linhas.push(`✅ **${m.nome}** · ${g.codigo} · ${novos.map((ym) => C.rotuloMes(ym, true)).join(", ")} · ${x.pagas}/${x.total} pagas${origem}`);
        }
        if (agora[m.id].resgate && !a.resgate) {
          const dif = (m.resgateValor || 0) - (g.premio || 0);
          const e = new EmbedBuilder().setColor(COR).setTitle(`🎁 ${m.nome} resgatou o prêmio do ${g.codigo}`)
            .setDescription([`**Data:** ${C.dataBR(m.resgatadoEm)}`, `**Prêmio:** ${C.brl(g.premio)}`, m.resgateValor ? `**Produtos:** ${C.brl(m.resgateValor)}` : "",
              dif > 0 ? `**Diferença a cobrar:** ${C.brl(dif)}` : "", m.resgateObs ? `**Itens:** ${curto(m.resgateObs, 600)}` : "",
              "", "📝 **Lançar no Revendi:** venda para esta cliente com os itens acima, o valor do consórcio como desconto/zerado" + (dif > 0 ? ` e ${C.brl(dif)} a receber.` : ".")].filter((x) => x !== "").join("\n"));
          await enviar("resgates", { embeds: [e], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("rev:ok").setLabel("Lançado no Revendi").setEmoji("✅").setStyle(ButtonStyle.Success))] });
        }
      }
      // Muitas de uma vez (ex.: primeira leitura do Revendi) vão juntas, para não encher o canal.
      if (linhas.length > 5) {
        let bloco = `📥 **${g.codigo}: ${linhas.length} atualizações**`;
        for (const l of linhas) { if (bloco.length + l.length > 1900) { await enviar("pagamentos", { content: bloco }); bloco = l; } else bloco += "\n" + l; }
        await enviar("pagamentos", { content: bloco });
      } else for (const l of linhas) await enviar("pagamentos", { content: l });
    }
    estado.vistos[g.id] = agora;
    try { await atualizarTopico(g); estado.versoes[g.id] = versao; } catch (e) { log(`tópico do ${g.codigo}: ${e.message}`); }
    await atualizarCobranca(g);
    await atualizarLembrete(g);
  }
  for (const id of Object.keys(estado.threads)) {
    if (!grupos.has(id)) {
      const ref = String(estado.threads[id]);
      try {
        if (ref.startsWith("msg:")) { const c = await canal("grupos"); const m = await c?.messages.fetch(ref.slice(4)); await m?.delete(); }
        else { const t = await client.channels.fetch(ref); await t?.setArchived(true); }
      } catch {}
      delete estado.threads[id]; delete estado.versoes[id]; delete estado.vistos[id];
    }
  }
  salvar();
}

// ---------------------------------------------------------------- rotinas do dia
async function resumoDoDia() {
  const ativos = C.ordenarGrupos([...grupos.values()]).filter((g) => C.situacao(g) === "andamento");
  const formando = [...grupos.values()].filter((g) => C.situacao(g) === "formando");
  const hoje = C.agoraSP();
  const e = new EmbedBuilder().setColor(COR).setTitle(`📋 Resumo do dia · ${C.dataBR(hoje.data)}`);
  let recebido = 0, previsto = 0;
  for (const g of ativos) {
    const r = C.resumoGrupo(g);
    recebido += r.pagosNoMes * g.valorParcela; previsto += r.membros * g.valorParcela;
    const venc = Number(g.vencimento) || 10;
    e.addFields({ name: `${g.codigo} · parcela ${r.parcelaAtual}/${g.parcelas} · vence dia ${venc}`, value: curto(
      `\`${V.barra(r.pagosNoMes, r.membros, 10)}\` ${r.pagosNoMes}/${r.membros} pagaram ${C.rotuloMes(hoje.ym)}` + (r.comAtraso.length ? ` · ⚠️ ${r.comAtraso.length} em atraso (${C.brl(r.emAtraso)})` : " · sem atrasos") +
      (hoje.dia === venc ? "\n📅 **Vence hoje!**" : hoje.dia === venc - 1 ? "\n📅 Vence amanhã" : ""), 1000) });
  }
  if (!ativos.length) e.setDescription("Nenhum grupo em andamento. Cadastre os grupos no painel.");
  else e.setDescription(`💰 Recebido em ${C.rotuloMes(hoje.ym, true)}: **${C.brl(recebido)}** de ${C.brl(previsto)}`);
  const ontem = new Date(Date.parse(hoje.data + "T12:00:00Z") - 864e5).toISOString().slice(0, 10);
  const vOntem = somarVendas((d) => d === ontem), vMes = somarVendas((d) => d.startsWith(hoje.ym));
  if (Object.keys(vendasPorDia).length) e.addFields({ name: "🛍️ Vendas (Revendi)", value: `Ontem: **${vOntem.qtd}** · ${C.brl(vOntem.total)} · No mês: ${vMes.qtd} · ${C.brl(vMes.total)}` });
  if (crediario.length) {
    const r = CR.resumo(crediario);
    e.addFields({ name: "💳 Crediário (Revendi)", value: `Vence hoje: **${C.brl(r.hoje)}** (${r.qtdHoje}) · Em atraso: **${C.brl(r.atraso)}** (${r.clientesAtraso} cliente(s)) · Próximos 7 dias: ${C.brl(r.semana)} · A receber: ${C.brl(r.aReceber)}` });
  }
  if (temPainel()) {
    const extras = [];
    const aniv = PR.aniversariantes(painelRV.clientes, hoje.data, 0);
    if (aniv.length) extras.push(`🎂 **${aniv.length}** aniversariante(s) hoje: ${curto(aniv.map((c) => C.primeiroNome(c.nome)).join(", "), 200)}`);
    const ent = PR.entregasPendentes(painelRV.vendas, hoje.data);
    if (ent.length) extras.push(`🚚 **${ent.length}** entrega(s) pendente(s)` + (ent.some((v) => v.esperando > 3) ? " · ⚠️ alguma há mais de 3 dias" : ""));
    const est = PR.alertasEstoque(painelRV.produtos, painelRV.vendas, hoje.data, { diasValidade: 30 });
    if (est.vencendo.length) extras.push(`⏰ **${est.vencendo.length}** produto(s) vencendo em 30 dias`);
    if (est.esgotados.length) extras.push(`🛒 **${est.esgotados.length}** esgotado(s) que vendem`);
    if (extras.length) e.addFields({ name: "🛍️ Revendi hoje", value: curto(extras.join("\n"), 1024) });
  }
  const pendentes = [...grupos.values()].flatMap((g) => (g.membros || []).filter((m) => !m.resgatadoEm && C.resumoMembro(g, m).quitado).map((m) => `${m.nome} (${g.codigo})`));
  if (pendentes.length) e.addFields({ name: `🎁 Quitaram e ainda não resgataram (${pendentes.length})`, value: curto(pendentes.join(" · "), 1000) });
  const antigos = C.devedores([...grupos.values()].filter((g) => C.situacao(g) === "encerrado"));
  if (antigos.length) e.addFields({ name: `⚠️ Grupo encerrado com parcela em aberto (${antigos.length})`, value: curto(antigos.map(({ g, m, r }) => `${m.nome} (${g.codigo}) ${C.brl(r.atrasadas.length * g.valorParcela)}`).join(" · "), 1000) });
  if (formando.length) e.addFields({ name: "🟦 Próximo grupo", value: formando.map((g) => `${g.codigo}: ${(g.membros || []).length}${g.vagas ? "/" + g.vagas : ""} membros · começa ${C.rotuloMes(g.inicio, true)}`).join("\n") });
  try {
    const semana = await db.leadsDesde(new Date(Date.now() - 864e5).toISOString(), 300);
    const conta = (o) => semana.filter((l) => l.origem === o).length;
    const linhas = [["consorcio-renovacao", "🔁 renovações"], ["consorcio-reserva", "📝 reservas"], ["black-friday-pedido", "🛒 pedidos da loja"], ["sacola-misteriosa", "🎁 sacolas"]]
      .map(([o, t]) => conta(o) ? `${conta(o)} ${t}` : "").filter(Boolean);
    if (linhas.length) e.addFields({ name: "Últimas 24 horas", value: linhas.join(" · ") });
  } catch {}
  const files = [];
  if (temPainel()) {
    const ini = PR.somarDias(hoje.data, -14), fim = PR.somarDias(hoje.data, -1);
    const serie = PR.serieDiaria(painelRV.vendas, ini, fim);
    if (serie.some((v) => v > 0)) {
      const png = await G.desenhar(G.configDiario("Vendas dos últimos 14 dias", PR.diasDoPeriodo(ini, fim).map((x) => PR.rotuloDia(x)), serie, null, ["Vendas"]), { altura: 360, log });
      if (png) { files.push(new AttachmentBuilder(png, { name: "vendas-14d.png" })); e.setImage("attachment://vendas-14d.png"); }
    }
  }
  await enviar("resumo", { embeds: [e], files });
}

function conteudoCobranca(g) {
  const r = C.resumoGrupo(g);
  const hora = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
  if (!r.comAtraso.length) {
    return { content: "", embeds: [new EmbedBuilder().setColor(VERDE).setTitle(`🎉 ${g.codigo}: ninguém em atraso`).setDescription(`Todo mundo pagou até ${C.rotuloMes(C.mesAtual(), true)}.`).setFooter({ text: "Atualizado " + hora })], components: [] };
  }
  const lista = r.comAtraso.sort((a, b) => b.r.atrasadas.length - a.r.atrasadas.length).map(({ m, r: x }) => ({ m, ym: x.atrasadas[0], descricao: `${x.atrasadas.length} atrasada(s) · ${x.atrasadas.map((ym) => C.rotuloMes(ym)).join(", ")} · ${C.brl(x.atrasadas.length * g.valorParcela)}` }));
  const e = new EmbedBuilder().setColor(VERMELHO).setTitle(`📲 Cobranças do ${g.codigo} · vence dia ${g.vencimento || 10}`)
    .setDescription(curto(lista.map(({ m, descricao }) => `• **${m.nome}** · ${descricao}`).join("\n"), 4000))
    .setFooter({ text: `Atualiza sozinho quando alguém paga · ${hora}` });
  const comp = [menuMembros("cob", g, lista, "📲 Cobrar no WhatsApp…"), menuMembros("baixa", g, lista, "✅ Já pagou: dar baixa…")].filter(Boolean);
  return { content: "", embeds: [e], components: comp };
}
async function cobrancasDoMes(g) {
  const msg = await enviar("cobrancas", conteudoCobranca(g));
  if (msg) { estado.cobrancaMsg = estado.cobrancaMsg || {}; estado.cobrancaMsg[g.id] = msg.id; salvar(); }
}
/** Mantém a mensagem de cobrança do mês igual ao painel (some quem pagou). */
async function atualizarCobranca(g) {
  let id = estado.cobrancaMsg?.[g.id];
  const c = await canal("cobrancas");
  if (!id && c && estado.cobrancaMes?.[g.id] === C.mesAtual()) {
    // Mensagem postada pela versão anterior do bot: encontra e passa a atualizar.
    const ultimas = await c.messages.fetch({ limit: 50 }).catch(() => null);
    const antiga = ultimas && [...ultimas.values()].find((m) => m.author?.id === client.user.id &&
      (m.embeds?.[0]?.title?.includes(`Cobranças do ${g.codigo} `) || m.content?.includes(`**${g.codigo}**`)));
    if (antiga) { estado.cobrancaMsg = estado.cobrancaMsg || {}; estado.cobrancaMsg[g.id] = id = antiga.id; salvar(); }
  }
  if (!id) return;
  const msg = c && await c.messages.fetch(id).catch(() => null);
  if (!msg) { delete estado.cobrancaMsg[g.id]; return; }
  await msg.edit(conteudoCobranca(g)).catch((e) => log("cobrança do " + g.codigo + ": " + e.message));
}

function conteudoLembrete(g, ym) {
  const faltam = (g.membros || []).filter((m) => !m.pagos?.[ym]);
  if (!faltam.length) return { embeds: [new EmbedBuilder().setColor(VERDE).setTitle(`🎉 ${g.codigo}: todo mundo pagou ${C.rotuloMes(ym, true)}`)], components: [] };
  const lista = faltam.map((m) => ({ m, descricao: m.whatsapp ? C.fone(m.whatsapp) : "sem WhatsApp" }));
  const e = new EmbedBuilder().setColor(AMARELO).setTitle(`⏰ ${g.codigo}: parcela de ${C.rotuloMes(ym, true)} vence dia ${g.vencimento || 10}`)
    .setDescription(curto(`Ainda não pagaram (${faltam.length}):\n` + faltam.map((m) => `• ${m.nome}`).join("\n"), 4000))
    .setFooter({ text: "Escolha no menu para abrir o WhatsApp com o lembrete pronto." });
  return { embeds: [e], components: [menuMembros("lem", g, lista, "📲 Lembrar no WhatsApp…", ":" + ym)].filter(Boolean) };
}
async function lembreteVencimento(g, ym) {
  if (!(g.membros || []).some((m) => !m.pagos?.[ym])) return;
  const msg = await enviar("cobrancas", conteudoLembrete(g, ym));
  if (msg) { estado.lembreteMsg = { ...(estado.lembreteMsg || {}), [g.id]: { msg: msg.id, ym } }; salvar(); }
}
/** O lembrete já postado também acompanha as baixas: quem pagou sai da lista. */
async function atualizarLembrete(g) {
  let l = estado.lembreteMsg?.[g.id];
  const c = await canal("cobrancas");
  if (!c) return;
  if (!l && estado.lembreteMes?.[g.id] === C.mesAtual()) { // postado pela versão anterior do bot
    const ultimas = await c.messages.fetch({ limit: 50 }).catch(() => null);
    const antiga = ultimas && [...ultimas.values()].find((m) => m.author?.id === client.user.id && m.embeds?.[0]?.title?.startsWith(`⏰ ${g.codigo}: parcela de ${C.rotuloMes(C.mesAtual(), true)}`));
    if (antiga) { l = { msg: antiga.id, ym: C.mesAtual() }; estado.lembreteMsg = { ...(estado.lembreteMsg || {}), [g.id]: l }; }
  }
  if (!l) return;
  try { await c.messages.edit(l.msg, V.decorar(conteudoLembrete(g, l.ym))); }
  catch (e) { if (e.code === 10008) delete estado.lembreteMsg[g.id]; else log("lembrete do " + g.codigo + ": " + e.message); }
}

async function avisoFimDeGrupo(g, ultimo) {
  const membros = g.membros || [];
  const quitados = membros.filter((m) => C.resumoMembro(g, m).quitado).length;
  const semResgate = membros.filter((m) => !m.resgatadoEm);
  const semResposta = membros.filter((m) => !renovacaoDe(g, m));
  const cont = { sim: 0, talvez: 0, nao: 0 };
  membros.forEach((m) => { const r = renovacaoDe(g, m); if (r && cont[r.renova] !== undefined) cont[r.renova]++; });
  const e = new EmbedBuilder().setColor(AZUL).setTitle(`🏁 ${g.codigo} ${ultimo ? "está no último mês" : "termina no mês que vem"} (${C.rotuloMes(C.fimDo(g), true)})`)
    .setDescription([`**Quitados:** ${quitados}/${membros.length}`, `**Ainda não resgataram:** ${semResgate.length}` + (semResgate.length ? ` — ${curto(semResgate.map((m) => C.primeiroNome(m.nome)).join(", "), 700)}` : ""),
      `**Renovação:** 🔁 ${cont.sim} · 🤔 ${cont.talvez} · ❌ ${cont.nao} · ⏳ ${semResposta.length} sem resposta`,
      semResposta.length ? "\nUse o menu para mandar o link de renovação a quem ainda não respondeu." : "\nTodo mundo já respondeu a renovação. 🎉"].join("\n"));
  const comp = [menuMembros("ren", g, semResposta.filter((m) => m.whatsapp).map((m) => ({ m, descricao: C.fone(m.whatsapp) })), "🔁 Mandar renovação para…")].filter(Boolean);
  await enviar("cobrancas", { embeds: [e], components: comp });
}

async function relatorioMensal(ym) {
  const e = new EmbedBuilder().setColor(COR).setTitle(`📊 Relatório do consórcio · ${C.rotuloMes(ym, true)}`);
  let recebido = 0, previsto = 0;
  const linhas = [];
  for (const g of C.ordenarGrupos([...grupos.values()])) {
    if (!C.mesesDo(g).includes(ym)) continue;
    const membros = g.membros || [];
    const pagaram = membros.filter((m) => m.pagos?.[ym]).length;
    recebido += pagaram * g.valorParcela; previsto += membros.length * g.valorParcela;
    linhas.push(`**${g.codigo}** · ${pagaram}/${membros.length} pagaram · ${C.brl(pagaram * g.valorParcela)}`);
  }
  const atrasoAgora = [...grupos.values()].filter((g) => C.situacao(g) === "andamento").reduce((t, g) => t + C.resumoGrupo(g).emAtraso, 0);
  e.setDescription((linhas.join("\n") || "Nenhum grupo com parcela nesse mês.") + `\n\n💰 **Recebido:** ${C.brl(recebido)} de ${C.brl(previsto)}` +
    (previsto ? ` (${Math.round((recebido / previsto) * 100)}%)` : "") + `\n⚠️ **Em atraso hoje:** ${C.brl(atrasoAgora)}`);
  try {
    await carregarRespostas(true);
    const [ren, res] = await Promise.all([db.leadsPorOrigem("consorcio-renovacao"), db.leadsPorOrigem("consorcio-reserva")]);
    const doMes = (l) => String(new Date(l.criadoEm).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" })).startsWith(ym);
    const r = ren.filter(doMes), rs = res.filter(doMes);
    const notas = r.map((l) => Number((String(l.detalhe).match(/\[nota:(\d)\]/) || [])[1]) || 0).filter(Boolean);
    const conta = (v) => r.filter((l) => renovaDoLead(l) === v).length;
    if (r.length) e.addFields({ name: `🔁 Renovação (${r.length} respostas)`, value: `Sim ${conta("sim")} · Talvez ${conta("talvez")} · Não ${conta("nao")}` + (notas.length ? ` · nota média ${(notas.reduce((a, b) => a + b, 0) / notas.length).toFixed(1).replace(".", ",")}/5` : "") });
    const criticas = r.map((l) => (String(l.detalhe).match(/Pode melhorar:\s*([^|\[]+)/) || [])[1]).filter(Boolean).map((t) => "• " + curto(t.trim(), 180));
    if (criticas.length) e.addFields({ name: "💬 O que podemos melhorar", value: curto(criticas.join("\n"), 1000) });
    const sugestoes = r.map((l) => (String(l.detalhe).match(/Sugestões:\s*([^|\[]+)/) || [])[1]).filter(Boolean).map((t) => "• " + curto(t.trim(), 180));
    if (sugestoes.length) e.addFields({ name: "💡 Sugestões", value: curto(sugestoes.join("\n"), 1000) });
    if (rs.length) e.addFields({ name: "📝 Banco de reserva", value: `${rs.length} nova(s) reserva(s) no mês` });
  } catch (err) { log("relatório (respostas): " + err.message); }
  const vm = somarVendas((d) => d.startsWith(ym));
  if (vm.qtd) e.addFields({ name: "🛍️ Vendas no Revendi", value: `${vm.qtd} venda(s) · ${C.brl(vm.total)} · ticket médio ${C.brl(vm.total / vm.qtd)}` });
  if (crediario.length) {
    const doMes = crediario.filter((p) => String(p.vencimento).startsWith(ym));
    const pagas = doMes.filter((p) => p.pagoEm);
    const soma = (xs) => xs.reduce((t, p) => t + (Number(p.valor) || 0), 0);
    if (doMes.length) e.addFields({ name: "💳 Crediário do mês", value: `${pagas.length}/${doMes.length} parcelas pagas · ${C.brl(soma(pagas))} de ${C.brl(soma(doMes))}` });
  }
  const files = [];
  const gs = C.ordenarGrupos([...grupos.values()]).filter((g) => C.mesesDo(g).includes(ym) && (g.membros || []).length);
  if (gs.length) {
    const { cfg, extra } = G.configRanking(`Consórcio · % que pagou ${C.rotuloMes(ym)}`, gs.map((g) => g.codigo),
      gs.map((g) => Math.round(((g.membros || []).filter((m) => m.pagos?.[ym]).length / g.membros.length) * 100)), "pct");
    const png = await G.desenhar(cfg, { altura: 120 + gs.length * 46, extra, log });
    if (png) { files.push(new AttachmentBuilder(png, { name: "consorcio.png" })); e.setImage("attachment://consorcio.png"); }
  }
  const resgates = [...grupos.values()].flatMap((g) => (g.membros || []).filter((m) => String(m.resgatadoEm || "").startsWith(ym)).map((m) => `${m.nome} (${g.codigo})`));
  if (resgates.length) e.addFields({ name: `🎁 Resgates no mês (${resgates.length})`, value: curto(resgates.join(" · "), 1000) });
  await enviar("resumo", { embeds: [e], files });
}

async function backupSemanal() {
  // estado: vínculos e sets das clientes, tickets abertos, avaliações, metas, avisos e ids de canais e cargos.
  const dados = { geradoEm: new Date().toISOString(), estado, grupos: [...grupos.values()].map(({ _atualizado, ...g }) => g) };
  const arquivo = new AttachmentBuilder(Buffer.from(JSON.stringify(dados, null, 2), "utf8"), { name: `karen-bot-backup-${C.agoraSP().data}.json` });
  await enviar("logs", { content: `💾 Backup semanal: ${dados.grupos.length} grupos do consórcio, ${Object.keys(estado.sets || {}).length} clientes ligadas ao WhatsApp, tickets abertos e configurações. ⚠️ Tem dados de clientes: não repasse.`, files: [arquivo] });
}

/** Post das 9h. Com `editar`, refaz o post de hoje se alguém pagou (ou mudou) depois dele. */
async function cobrancasCrediario(editar = false) {
  const clientes = clientesCrediario().filter((c) => c.abertas.some((p) => CR.venceHoje(p) || CR.atrasada(p)))
    .sort((a, b) => b.emAtraso - a.emAtraso);
  const post = estado.crediarioPost;
  if (editar ? post?.data !== CR.hojeISO() : !clientes.length) return;
  const linhas = clientes.map((c) => {
    const hoje = c.abertas.filter(CR.venceHoje), atr = c.atrasadas;
    return `• **${c.cliente}** · ` + [atr.length ? `⚠️ ${atr.length} atrasada(s) ${C.brl(c.emAtraso)}` : "", hoje.length ? `📅 vence hoje ${C.brl(hoje.reduce((t, p) => t + p.valor, 0))}` : ""].filter(Boolean).join(" · ");
  });
  const opcoes = clientes.filter((c) => c.whatsapp).slice(0, 25).map((c) => ({ label: curto(c.cliente, 100), value: curto(C.chaveTel(c.whatsapp), 100), description: curto(`Em aberto ${C.brl(c.devendo)}`, 100) }));
  const e = new EmbedBuilder().setColor(ROXO).setTitle(`💳 Crediário de hoje · ${C.dataBR(CR.hojeISO())}`).setDescription(curto(linhas.join("\n"), 4000) || "✅ Tudo em dia: ninguém vence hoje nem está em atraso.")
    .setFooter({ text: "Dados do Revendi (só leitura). Dê baixa no Revendi; aqui atualiza na próxima sincronização." });
  const comp = opcoes.length ? [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId("crd").setPlaceholder("📲 Cobrar no WhatsApp…").addOptions(opcoes))] : [];
  const marca = createHash("sha1").update(linhas.join("\n")).digest("hex");
  if (editar && post.marca === marca) return;
  const files = [];
  const hoje = CR.hojeISO(), semanas = Array.from({ length: 8 }, (_, n) => PR.somarDias(hoje, n * 7));
  const porSemana = semanas.map((ini) => { const fim = PR.somarDias(ini, 6); return Math.round(crediario.filter((p) => CR.aberta(p) && p.vencimento >= ini && p.vencimento <= fim).reduce((t, p) => t + (Number(p.valor) || 0), 0) * 100) / 100; });
  const atraso = CR.resumo(crediario).atraso;
  if (porSemana.some((v) => v > 0) || atraso > 0) {
    const png = await G.desenhar(G.configDiario("Crediário a receber", ["Em atraso", ...semanas.map((x, n) => n === 0 ? "esta semana" : "sem. " + PR.rotuloDia(x, false))],
      [atraso, ...porSemana], null, ["A receber"]), { altura: 380, log });
    if (png) { files.push(new AttachmentBuilder(png, { name: "crediario.png" })); e.setImage("attachment://crediario.png"); }
  }
  const chave = estado.canais?.crediario ? "crediario" : "cobrancas";
  if (editar) {
    const c = await canal(chave);
    if (!c) return;
    try { await c.messages.edit(post.msg, V.decorar({ embeds: [e], components: comp, files, attachments: [] })); }
    catch (err) { if (err.code !== 10008) throw err; estado.crediarioPost = null; salvar(); return; } // post apagado
    post.marca = marca; salvar();
    return;
  }
  const msg = await enviar(chave, { embeds: [e], components: comp, files });
  if (msg) { estado.crediarioPost = { msg: msg.id, data: hoje, marca }; salvar(); }
}

// ---------------------------------------------------------------- Revendi no Discord
const ROSA_RV = V.CORES.venda;
const menuZap = (id, placeholder, itens) => itens.length
  ? [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).addOptions(itens.slice(0, 25)))] : [];
const linhaItem = (it) => `${it.brinde ? "🎁" : V.emojiMarca(it.marca) || "•"} ${it.qtd}× ${curto(it.nome, 55)}${it.marca ? ` · ${curto(it.marca, 20)}` : ""}${it.brinde ? " (brinde)" : ` · ${C.brl(it.preco * it.qtd)}`}`;

function rotuloVenda(v) {
  const t = Q.tipoVenda(v, clientesCota), g = grupoDaCota.get(v.id);
  return t === "cota" ? `🤝 Consórcio${g ? " " + g : ""} ·` : t === "resgate" ? "🎁 Resgate do consórcio ·" : t === "propria" ? "🏠 Uso próprio/brinde ·" : "🛍️";
}
function embedVenda(v) {
  const sit = PR.situacaoPagamento(v);
  const itens = v.itens?.length ? v.itens.map(linhaItem).join("\n") : `${v.qtdItens || "?"} item(ns)`;
  const e = new EmbedBuilder().setColor(sit === "pago" ? VERDE : sit === "parcial" ? AMARELO : ROSA_RV)
    .setTitle(`${rotuloVenda(v)} ${curto(v.cliente, 60)} · ${C.brl(v.valor)}`)
    .setDescription(curto(itens, 3500) + (v.obs ? `\n\n📝 ${curto(v.obs, 200)}` : ""))
    .addFields(
      { name: "Pagamento", value: PR.ROTULO_PAG[sit] + (sit !== "pago" ? ` · falta ${C.brl(v.valor - v.pago)}` : ""), inline: true },
      { name: "Lucro", value: C.brl(v.lucro) + (v.valor ? ` (${Math.round((v.lucro / v.valor) * 100)}%)` : ""), inline: true },
      { name: "Entrega", value: v.entrega === "PENDING" ? "🚚 A entregar" : "✅ Entregue", inline: true })
    .setFooter({ text: `Venda ${v.id} no Revendi · ${C.dataBR(v.data)}` + (v.desconto ? ` · desconto ${C.brl(v.desconto)}` : "") });
  const foto = v.itens?.find((it) => /^https:\/\//.test(it.foto || ""))?.foto;
  if (foto) e.setThumbnail(foto);
  return e;
}

let vendasFalhas = 0;
/** #vendas: posta cada venda nova. Na primeira vez só marca as que já existiam (não inunda o canal). */
async function postarVendasNovas() {
  if (!temPainel() || !estado.canais?.rvVendas) return;
  const vistas = new Set(estado.rvVendasVistas || []);
  // O limite precisa ser maior que as vendas do retrato (400 dias); com 600, vendas antigas voltariam como novas.
  const guardar = () => { estado.rvVendasVistas = [...vistas].slice(-5000); salvar(); };
  if (!estado.rvVendasIniciado) {
    estado.rvVendasIniciado = new Date().toISOString();
    painelRV.vendas.forEach((v) => vistas.add(v.id)); guardar();
    const ult = painelRV.vendas.slice(0, 3).reverse();
    for (const v of ult) await enviar("rvVendas", { content: "↩️ Últimas vendas antes de ligar o canal:", embeds: [embedVenda(v)] });
    return;
  }
  const novas = painelRV.vendas.filter((v) => !vistas.has(v.id)).reverse();
  if (!novas.length) return;
  for (const v of novas.slice(-15)) {
    const zap = v.whatsapp ? [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`rvw:ag:${v.id}`).setLabel("Agradecer no WhatsApp").setEmoji("💝").setStyle(ButtonStyle.Secondary))] : [];
    const e = embedVenda(v), msg = await enviar("rvVendas", { embeds: [e], components: zap });
    if (msg) (estado.rvCartoes = estado.rvCartoes || {})[v.id] = [msg.id, assinatura(e)];
    else if (++vendasFalhas < 5) return; // o Discord falhou: tenta de novo no próximo ciclo (até 5 vezes)
    vendasFalhas = 0; vistas.add(v.id); guardar();
  }
  novas.forEach((v) => vistas.add(v.id)); guardar();
}

/** #vendas: cartão já postado acompanha o Revendi (pagou, pagou em parte, entregou, mudou o valor). */
async function atualizarVendasPostadas() {
  const c = await canal("rvVendas");
  if (!c) return;
  if (!estado.rvCartoesLidos) { // primeira vez: acha os cartões que já estavam no canal
    estado.rvCartoes = { ...(await lerCartoesPostados(c, client.user.id)), ...(estado.rvCartoes || {}) };
    estado.rvCartoesLidos = true; salvar();
    log(`vendas: ${Object.keys(estado.rvCartoes).length} cartão(ões) já postado(s) encontrados`);
  }
  const n = await atualizarCartoes({ canal: c, cartoes: estado.rvCartoes || {}, vendas: painelRV.vendas, log,
    montar: (v) => V.decorar({ embeds: [embedVenda(v)] }) });
  const apagadas = await marcarApagadas({ canal: c, cartoes: estado.rvCartoes || {}, vendas: painelRV.vendas, leitura: painelRV.atualizadoEm, log,
    montar: (msg) => ({ embeds: [EmbedBuilder.from(msg.embeds[0]).setColor(V.CORES.neutro).setTitle(curto(`❌ Apagada no Revendi · ${msg.embeds[0]?.title || ""}`, 250))], components: [] }) });
  if (n || apagadas) salvar();
  if (n) log(`vendas: ${n} cartão(ões) atualizado(s)`);
}

/** Mensagem fixa num canal, editada quando o conteúdo muda (painéis de entregas e estoque). */
async function painelFixo(chave, conteudo, vaga = "", fixar = false) {
  delete conteudo.semCabecalho;
  V.decorar(conteudo);
  const c = await canal(chave);
  const chaveCanal = chave; chave = chave + vaga;
  if (!c) return;
  estado.rvFixos = estado.rvFixos || {};
  const marca = createHash("sha1").update(JSON.stringify(conteudo).replace(/Atualizado [^"·]+/g, "")).digest("hex");
  const atual = estado.rvFixos[chave];
  void chaveCanal;
  if (atual?.marca === marca) return;
  let msg = null;
  if (atual?.msg) {
    try { msg = await c.messages.fetch(atual.msg); }
    catch (e) { if (e.code !== 10008) { log(`painel ${chave}: ${e.message}`); return; } } // só cria outro se foi apagado mesmo
  }
  try {
    if (msg) await msg.edit(conteudo); else { msg = await c.send(conteudo); if (fixar) await msg.pin().catch(() => {}); }
    estado.rvFixos[chave] = { msg: msg.id, marca }; salvar();
  } catch (e) { log(`painel ${chave}: ${e.message}`); }
}

function conteudoEntregas() {
  const hoje = CR.hojeISO();
  const lista = PR.entregasPendentes(painelRV.vendas, hoje);
  const e = new EmbedBuilder().setColor(lista.some((v) => v.esperando > 3) ? VERMELHO : lista.length ? AMARELO : VERDE)
    .setTitle(`🚚 Entregas pendentes (${lista.length})`)
    .setDescription(lista.length ? curto(lista.map((v) => `${v.esperando > 3 ? "🔴" : v.esperando > 1 ? "🟡" : "🟢"} **${curto(v.cliente, 40)}** · ${C.brl(v.valor)} · vendida ${C.dataBR(v.data)}` +
      ` · ${v.esperando === 0 ? "hoje" : v.esperando + " dia(s)"}` + (v.itens?.length ? `\n  ${curto(v.itens.map((it) => `${it.qtd}× ${it.nome}`).join(", "), 180)}` : "")).join("\n"), 4000)
      : "Tudo entregue! 🎉")
    .setFooter({ text: "Marque como entregue no Revendi; este painel se atualiza sozinho · 🟢 até 1 dia · 🟡 2-3 dias · 🔴 mais de 3" });
  const op = lista.filter((v) => v.whatsapp).map((v) => ({ label: curto(v.cliente, 100), value: v.id, description: curto(`${C.brl(v.valor)} · ${v.esperando} dia(s) esperando`, 100) }));
  return { embeds: [e], components: menuZap("rvw:en", "📲 Combinar entrega no WhatsApp…", op) };
}
async function painelEntregas() { await painelFixo("rvEntregas", conteudoEntregas()); }

function conteudoEstoque() {
  const a = PR.alertasEstoque(painelRV.produtos, painelRV.vendas, CR.hojeISO());
  const e = new EmbedBuilder().setColor(a.vencendo.some((p) => p.faltam <= 15) ? VERMELHO : COR).setTitle("📦 Estoque")
    .setDescription(`**${a.totalProdutos}** produtos · **${a.totalUnidades}** unidades · valor de venda ${C.brl(a.valorEstoque)}`);
  if (a.vencendo.length) e.addFields({ name: `⏰ Vencendo nos próximos 60 dias (${a.vencendo.length})`, value: curto(a.vencendo.map((p) =>
    `${p.faltam < 0 ? "⛔ venceu" : p.faltam <= 15 ? "🔴" : p.faltam <= 30 ? "🟡" : "🟢"} ${curto(p.nome, 50)}${p.marca ? " · " + p.marca : ""} · ${p.unidades} un · ${C.dataBR(p.validade)}` +
    (p.faltam >= 0 ? ` (${p.faltam} dias)` : "")).join("\n"), 1024) });
  else e.addFields({ name: "⏰ Vencendo nos próximos 60 dias", value: "Nada vencendo. ✅" });
  if (a.esgotados.length) e.addFields({ name: `🛒 Esgotados que vendem (repor) (${a.esgotados.length})`, value: curto(a.esgotados.map((p) =>
    `${V.emojiMarca(p.marca) || "•"} ${curto(p.nome, 50)}${p.codigo ? " · cód. " + p.codigo : ""} · ${p.vendidos} vendido(s) em 90 dias`).join("\n"), 1024) });
  if (a.parados.length) e.addFields({ name: `💤 Parados há mais de 90 dias (${a.parados.length} · ${C.brl(a.valorParado)})`, value: curto(a.parados.slice(0, 12).map((p) =>
    `${V.emojiMarca(p.marca) || "•"} ${curto(p.nome, 50)} · ${p.unidades} un · ${C.brl(p.valorParado)}`).join("\n") +
    (a.parados.length > 12 ? `\n… e mais ${a.parados.length - 12}` : "") + "\n💡 Boa hora para promoção, kit ou brinde.", 1024) });
  e.setFooter({ text: `Atualizado ${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} · dados do Revendi` });
  return { embeds: [e] };
}
async function painelEstoque() { await painelFixo("rvEstoque", conteudoEstoque()); }

async function aniversariosDoDia(segunda) {
  const hoje = CR.hojeISO();
  const doDia = PR.aniversariantes(painelRV.clientes, hoje, 0);
  const hist = new Map(PR.historicoClientes(painelRV.vendas).map((h) => [h.chave, h]));
  const extra = (c) => { const h = hist.get(C.chaveTel(c.whatsapp) || c.nome.toLowerCase()); return h ? ` · ${h.compras} compra(s), ${C.brl(h.total)}` : ""; };
  if (doDia.length) {
    const e = new EmbedBuilder().setColor(ROSA_RV).setTitle(`🎂 Aniversariantes de hoje · ${C.dataBR(hoje)}`)
      .setDescription(doDia.map((c) => `🎉 **${c.nome}**${c.whatsapp ? " · " + C.fone(c.whatsapp) : " · sem WhatsApp"}${extra(c)}`).join("\n"));
    const op = doDia.filter((c) => c.whatsapp).map((c) => ({ label: curto(c.nome, 100), value: c.id }));
    await enviar("rvAniversarios", { embeds: [e], components: menuZap("rvw:an", "🎂 Mandar parabéns no WhatsApp…", op) });
  }
  if (segunda) {
    const semana = PR.aniversariantes(painelRV.clientes, hoje, 6).filter((c) => c.emDias > 0);
    const e = new EmbedBuilder().setColor(ROSA_RV).setTitle("📅 Aniversários desta semana")
      .setDescription(semana.length ? semana.map((c) => `• ${C.dataBR(c.data).slice(0, 5)} · **${c.nome}**${extra(c)}`).join("\n") : "Ninguém faz aniversário nos próximos 6 dias.")
      .setFooter({ text: "No dia, o parabéns aparece aqui com o WhatsApp pronto." });
    await enviar("rvAniversarios", { embeds: [e] });
  }
}

async function reativacaoSemanal() {
  const lista = PR.paraReativar(painelRV.vendas, CR.hojeISO(), 60).slice(0, 25);
  const e = new EmbedBuilder().setColor(COR).setTitle(`💌 Clientes sumidas · ${lista.length} para chamar de volta`)
    .setDescription(lista.length ? curto(lista.map((h) => `• **${curto(h.cliente, 40)}** · ${h.semComprar} dias sem comprar · ${h.compras} compra(s), ${C.brl(h.total)}` +
      (h.marcaFavorita ? ` · gosta de ${h.marcaFavorita}` : "")).join("\n"), 4000) : "Todas as clientes compraram nos últimos 60 dias. 🎉")
    .setFooter({ text: "Ordenadas por quanto já compraram no último ano · a mensagem cita a marca favorita dela" });
  const op = lista.map((h) => ({ label: curto(h.cliente, 100), value: curto(h.chave, 100), description: curto(`${h.semComprar} dias · ${C.brl(h.total)}`, 100) }));
  await enviar("rvReativar", { embeds: [e], components: menuZap("rvw:re", "📲 Chamar no WhatsApp…", op) });
}

const MEDALHA = ["🥇", "🥈", "🥉"];
function embedDesempenho(titulo, d, ant) {
  const e = new EmbedBuilder().setColor(COR).setTitle(titulo)
    .setDescription(`**${d.qtd}** venda(s) · **${C.brl(d.total)}** (${PR.variacao(d.total, ant.total)})\n` +
      `💰 Lucro ${C.brl(d.lucro)} · margem ${d.margem}% (${PR.variacao(d.lucro, ant.lucro)})\n` +
      `🧾 Ticket médio ${C.brl(d.ticket)} (${PR.variacao(d.ticket, ant.ticket)}) · recebido ${C.brl(d.recebido)}\n` +
      `👥 ${d.topClientes.length} cliente(s), ${d.clientesNovas} nova(s)`);
  if (d.topProdutos.length) e.addFields({ name: "🏆 Mais vendidos", value: curto(d.topProdutos.slice(0, 5).map((p, n) => `${MEDALHA[n] || n + 1 + "."} ${V.emojiMarca(p.marca)} ${curto(p.nome, 50)} · ${p.qtd} un · ${C.brl(p.total)}`).join("\n"), 1024) });
  if (d.topClientes.length) e.addFields({ name: "💖 Clientes que mais compraram", value: curto(d.topClientes.slice(0, 5).map((c, n) => `${MEDALHA[n] || n + 1 + "."} ${curto(c.cliente, 40)} · ${C.brl(c.total)}`).join("\n"), 1024), inline: true });
  if (d.avaliacao) e.addFields({ name: "⭐ Atendimento", value: `${"⭐".repeat(Math.round(d.avaliacao.media))} **${String(d.avaliacao.media).replace(".", ",")}** de 5 · ${d.avaliacao.n} avaliação(ões)`, inline: false });
  if (d.topMarcas.length) e.addFields({ name: "🏷️ Marcas", value: curto(d.topMarcas.slice(0, 5).map((m) => `• ${m.marca} · ${C.brl(m.total)}`).join("\n"), 1024), inline: true });
  return e.setFooter({ text: `Comparação com o período anterior de mesmo tamanho · dados do Revendi` });
}
/** Desempenho com gráficos: barras por dia (período × anterior) e ranking dos mais vendidos. */
async function relatorioDesempenho(titulo, ini, fim, iniAnt, fimAnt) {
  const d = PR.desempenho(painelRV.vendas, ini, fim), ant = PR.desempenho(painelRV.vendas, iniAnt, fimAnt);
  d.avaliacao = mediaAvaliacoes(ini, fim);
  const e = embedDesempenho(titulo, d, ant);
  const dias = PR.diasDoPeriodo(ini, fim), longo = dias.length > 10;
  const files = [], embeds = [e];
  const png = await G.desenhar(G.configDiario("Vendas por dia", dias.map((x) => longo ? x.slice(8, 10) : PR.rotuloDia(x)),
    PR.serieDiaria(painelRV.vendas, ini, fim), PR.serieDiaria(painelRV.vendas, iniAnt, fimAnt).slice(0, dias.length),
    [longo ? "Este período" : "Esta semana", longo ? "Período anterior" : "Semana anterior"]), { log });
  if (png) { files.push(new AttachmentBuilder(png, { name: "vendas.png" })); e.setImage("attachment://vendas.png"); }
  const top = d.topProdutos.slice(0, 8);
  if (top.length >= 2) {
    const { cfg, extra } = G.configRanking("Mais vendidos (unidades)", top.map((p) => G.rotulo(p.nome)), top.map((p) => p.qtd), "un");
    const png2 = await G.desenhar(cfg, { altura: 120 + top.length * 42, extra, log });
    if (png2) { files.push(new AttachmentBuilder(png2, { name: "produtos.png" })); embeds.push(new EmbedBuilder().setColor(COR).setImage("attachment://produtos.png")); }
  }
  return { embeds, files };
}
// ---------------------------------------------------------------- 📊 posição da empresa (compras, vendas, lucro, caixa)
const semDado = "não consegui ler";
function camposResultado(titulo, x) {
  return { name: titulo, inline: false, value: curto([
    `🛍️ Vendas de produtos: **${C.brl(x.vendas.total)}** (${x.vendas.qtd}) · custo ${C.brl(x.vendas.custo)} · lucro **${C.brl(x.vendas.lucro)}**`,
    `🤝 Consórcio: recebido ${C.brl(x.cotas.recebido)}` + (x.cotas.qtd ? ` · ${x.cotas.qtd} cota(s) nova(s), ${C.brl(x.cotas.total)}` : ""),
    x.resgates.qtd ? `🎁 Resgates: ${x.resgates.qtd} · ${C.brl(x.resgates.usado)} em prêmio + ${C.brl(x.resgates.diferenca)} de diferença paga · custo ${C.brl(x.resgates.custo)}${x.resgates.semCusto ? " (estimado em parte)" : ""} · lucro ${C.brl(x.resgates.lucro)}` : "",
    x.proprias.qtd ? `🏠 Uso próprio/brindes: custo ${C.brl(x.proprias.custo)}` : "",
    `💰 **Lucro real: ${C.brl(x.lucroReal)}** · no Revendi aparece ${C.brl(x.lucroRevendi)}`,
    `📥 Compras: ${x.compras ? `**${C.brl(x.compras.total)}** (${x.compras.qtd})` : semDado}`,
    `🏦 Entrou ${C.brl(x.entrou)} · saiu ${x.saiu === null ? semDado : C.brl(x.saiu) + ` · saldo **${C.brl(x.entrou - x.saiu)}**`}` + (x.outrasDespesas ? ` (despesas fora compras: ${C.brl(x.outrasDespesas)})` : ""),
  ].filter(Boolean).join("\n"), 1024) };
}
/** 📊 Resumo simples: lucro, caixa, o que falta receber e pagar, próximo mês. Os detalhes ficam no botão. */
function conteudoPosicao(periodo) {
  const hoje = CR.hojeISO(), ym = hoje.slice(0, 7), e = new EmbedBuilder().setColor(COR).setTitle("📊 Como está a empresa");
  if (!posicaoRV || !temPainel()) return { embeds: [e.setDescription("Ainda não li os dados do Revendi. Use `/revendi sincronizar`.")] };
  const res = (ini, fim) => Q.resultado(painelRV.todas, posicaoRV, ini, fim, clientesCota, painelRV.produtos);
  const [titulo, ini, fim] = periodo || [C.rotuloMes(ym, true), ym + "-01", hoje], x = res(ini, fim), ano = res(hoje.slice(0, 4) + "-01-01", hoje);
  const a = Q.analise(painelRV.todas, posicaoRV, painelRV.produtos, hoje, clientesCota), s = Q.situacaoAtual(painelRV.todas, posicaoRV, painelRV.produtos, hoje, clientesCota);
  const sinal = (v) => (v < 0 ? "🔴" : "🟢"), lucrou = (v) => (v < 0 ? "Prejuízo" : "Lucro");
  e.setColor(x.lucroReal < 0 ? VERMELHO : VERDE)
    .setDescription(`${sinal(x.lucroReal)} **${titulo}: ${lucrou(x.lucroReal).toLowerCase()} de ${C.brl(Math.abs(x.lucroReal))}**` + (periodo ? "" : `\n${sinal(ano.lucroReal)} ${hoje.slice(0, 4)} até agora: ${lucrou(ano.lucroReal).toLowerCase()} de ${C.brl(Math.abs(ano.lucroReal))}`))
    .addFields({ name: `🛒 Gastos · ${titulo}`, value: embedGastos(x) });
  if (!periodo && s.pagar) {
    const c = Q.cobertura(a, s);
    e.addFields({ name: "💳 A receita paga a dívida?", value: `Dívida: **${C.brl(c.divida)}**${s.pagar.vencido ? ` · ⚠️ ${C.brl(s.pagar.vencido)} em atraso` : " · nada em atraso"}\nReceita certa: **${C.brl(c.receita)}** (consórcio ${C.brl(s.receberCotas.total)} + vendas ${C.brl(s.receber.total)})\n` +
      (c.falta <= 0 ? `🟢 **Paga tudo e sobram ${C.brl(-c.falta)}.**` : c.mesesDeVenda && c.mesesDeVenda <= c.prazo ? `🟢 **Paga.** Faltam ${C.brl(c.falta)}, e as vendas novas cobrem (média de ${C.brl(a.ritmo)} por mês).` : `🔴 **Não paga.** Faltam ${C.brl(c.falta)}, mais do que as vendas novas costumam trazer até lá.`) },
      { name: "📅 Mês a mês", value: curto(c.linhas.map((m) => `${{ sobra: "🟢", vendas: "🟡", falta: "🔴" }[m.situacao]} **${m.atual ? "Até o fim de " + C.rotuloMes(m.ym) : C.rotuloMes(m.ym, true)}**: dívida ${C.brl(m.divida)} · receita ${C.brl(m.receita)} · ` +
        (m.sobra >= 0 ? `sobra ${C.brl(m.sobra)}` : `falta ${C.brl(-m.sobra)}` + (m.situacao === "vendas" ? " (vendas novas cobrem)" : ""))).join("\n") || "Nenhum boleto em aberto.", 1024) });
    if (s.receber.vencido + s.receberCotas.vencido) e.addFields({ name: "⚠️ Cobrar", value: `${C.brl(s.receber.vencido + s.receberCotas.vencido)} de clientes em atraso. Já está na receita acima.` });
  } else if (!periodo) e.addFields({ name: "💳 Dívida", value: "Não consegui ler as contas a pagar no Revendi." });
  const b = (id, label, emoji) => new ButtonBuilder().setCustomId("cen:" + id).setLabel(label).setEmoji(emoji).setStyle(ButtonStyle.Secondary);
  return { embeds: [e.setFooter({ text: "Receita certa = o que já foi vendido e falta receber · compras novas viram boleto novo" })], components: [new ActionRowBuilder().addComponents(b("analise", "O que fazer", "🧠"), b("detalhes", "Ver detalhes", "🔍"))] };
}
/** Controle de gastos: compras do período contra o que entrou no mesmo período. */
function embedGastos(x) {
  if (!x.compras) return "Não consegui ler as compras no Revendi.";
  const dif = Math.round((x.entrou - x.compras.total) * 100) / 100;
  return `Comprou **${C.brl(x.compras.total)}** e recebeu **${C.brl(x.entrou)}**\n` + (dif >= 0 ? `🟢 Gastou dentro do que entrou (${C.brl(dif)} a menos)` : `🟡 Comprou ${C.brl(-dif)} a mais do que entrou`) +
    (x.saiu === null ? "" : `\nBoletos pagos: ${C.brl(x.saiu)}`);
}
function conteudoDetalhes(periodos) {
  const hoje = CR.hojeISO(), ym = hoje.slice(0, 7);
  const e = new EmbedBuilder().setColor(COR).setTitle(`🔍 Detalhes da posição · ${C.dataBR(hoje)}`);
  if (!posicaoRV || !temPainel()) return { embeds: [e.setDescription("Ainda não li os dados do Revendi. Use `/revendi sincronizar`.")] };
  periodos = periodos || [[C.rotuloMes(ym, true), ym + "-01", hoje], [`Ano de ${hoje.slice(0, 4)}`, hoje.slice(0, 4) + "-01-01", hoje]];
  for (const [t, ini, fim] of periodos) e.addFields(camposResultado("📅 " + t, Q.resultado(painelRV.todas, posicaoRV, ini, fim, clientesCota, painelRV.produtos)));
  const s = Q.situacaoAtual(painelRV.todas, posicaoRV, painelRV.produtos, hoje, clientesCota), venc = (x) => (x.vencido ? ` · ⚠️ vencido ${C.brl(x.vencido)}` : "");
  e.addFields({ name: "📌 Hoje", value: [
    `💳 A receber de vendas: **${C.brl(s.receber.total)}**${venc(s.receber)}`,
    `🤝 A receber do consórcio: **${C.brl(s.receberCotas.total)}**${venc(s.receberCotas)}`,
    `🧾 A pagar: ${s.pagar ? `**${C.brl(s.pagar.total)}**${venc(s.pagar)}` : semDado}`,
    `🎁 Prêmios já pagos e não retirados: **${C.brl(s.premios)}**`,
    `📦 Estoque: ${s.unidades} un · custo ${s.estoqueCusto === null ? semDado : `**${C.brl(s.estoqueCusto)}**`} · venda ${C.brl(s.estoqueVenda)}`,
  ].filter(Boolean).join("\n") });
  return { embeds: [e.setFooter({ text: "Lucro real: a cota do consórcio só vira lucro quando o prêmio é retirado, descontado o custo dos produtos" })] };
}
/** 🧠 Leitura do negócio: o que os números querem dizer e o que fazer. */
function embedAnalise() {
  const e = new EmbedBuilder().setColor(COR).setTitle("🧠 Análise do negócio");
  if (!posicaoRV || !temPainel()) return e.setDescription("Ainda não li os dados do Revendi. Use `/revendi sincronizar`.");
  const h0 = CR.hojeISO(), a = Q.analise(painelRV.todas, posicaoRV, painelRV.produtos, h0, clientesCota), s0 = Q.situacaoAtual(painelRV.todas, posicaoRV, painelRV.produtos, h0, clientesCota), r0 = Q.resultado(painelRV.todas, posicaoRV, h0.slice(0, 7) + "-01", h0, clientesCota, painelRV.produtos);
  Object.assign(a, { cobertura: s0.pagar ? Q.cobertura(a, s0) : null, comprasMes: r0.compras?.total || 0, entrouMes: r0.entrou });
  const mes = (x) => C.rotuloMes(x);
  e.setDescription([
    a.lucro === null ? "Lucro provável: não consegui ler as compras ou o estoque." : `💰 **Lucro provável desde o começo: ${C.brl(a.lucro)}** (margem ${a.margemReal}%). O Revendi mostra ${C.brl(a.lucroRevendi)} porque não desconta os prêmios.`,
    `🤝 ${a.parteConsorcio}% do dinheiro recebido vem do consórcio` + (a.ultimaCota ? `; a última parcela já contratada é de ${C.rotuloMes(a.ultimaCota, true)}.` : "."),
    `🎁 Prêmios contratados e não retirados: ${C.brl(a.premiosPendentes)}, uns ${C.brl(a.custoPendente)} em produtos.`,
  ].filter(Boolean).join("\n"));
  if (a.meses) {
    const prox = a.meses[1];
    if (prox.consorcio) e.addFields({ name: `🤝 O consórcio se paga? (${mes(prox.ym)})`, value: `Entram ${C.brl(prox.consorcio)} e o prêmio custa ${C.brl(prox.premios)}: ${prox.consorcio >= prox.premios ? "✅ sobram" : "⚠️ faltam"} **${C.brl(Math.abs(prox.consorcio - prox.premios))}**.\nVendas: média de ${C.brl(a.ritmo)} por mês, sobram ${C.brl(a.sobraVendas)}.` });
  }
  if (a.proximos.length) {
    const g = [...new Set(a.proximos.map((p) => p.codigo))].map((cod) => { const l = a.proximos.filter((p) => p.codigo === cod); return `**${cod}** (${l.map((p) => mes(p.ym)).join(", ")}): ${l[0].faltam.map((n) => C.primeiroNome(n)).join(", ")}`; });
    e.addFields({ name: "🎁 Ainda vão ser contempladas (1 por mês em cada grupo)", value: curto(g.join("\n"), 1024) });
  }
  const limite = C.somarMes(C.mesAtual(), 3);
  const fazer = [
    a.pagarVencido ? `Pagar ${C.brl(a.pagarVencido)} vencidos com fornecedores.` : "",
    a.vencido ? `Cobrar ${C.brl(a.vencido)} de ${a.atrasados} parcela(s) vencida(s).` : "",
    a.ultimaCota && a.ultimaCota <= limite ? `Abrir um grupo novo: o consórcio para de entrar depois de ${C.rotuloMes(a.ultimaCota, true)}.` : "",
    a.cobertura && a.cobertura.falta > 0 ? `Vender pelo menos ${C.brl(a.cobertura.falta)} além do que já está vendido, para pagar toda a dívida.` : "",
    a.comprasMes > a.entrouMes ? `Segurar as compras: no mês foram ${C.brl(a.comprasMes)}, e entraram ${C.brl(a.entrouMes)}.` : "",
    a.proximos.length ? `Pedir já a lista de desejos (3 a 5 opções) de quem falta ser contemplada, para o produto chegar a tempo.` : "",
    a.risco ? `Cobrar ${C.brl(a.risco)} de quem já foi contemplada e atrasou a parcela.` : "",
    a.qtd3 && a.margem3 < 25 ? `Subir a margem das vendas avulsas: ${a.margem3}% nos últimos 3 meses (mínimo sugerido: 25%).` : "",
    a.abaixoCusto.length ? `Vendido abaixo do custo: ${curto(a.abaixoCusto.map((v) => `${C.primeiroNome(v.cliente)} ${C.dataBR(v.data).slice(0, 5)}`).join(", "), 200)}.` : "",
    a.custoEstranho.length ? `Conferir o custo cadastrado: ${curto(a.custoEstranho.map((p) => p.nome).join(", "), 200)}.` : "",
  ].filter(Boolean);
  e.addFields({ name: "✅ O que fazer", value: curto(fazer.map((x, n) => `${n + 1}. ${x}`).join("\n") || "Nada urgente.", 1024) });
  return e.setFooter({ text: "2025 encerrado · custo zerado nas retiradas é trocado pelo custo verdadeiro do produto ou pela média" });
}
function periodoPosicao(p) {
  const hoje = CR.hojeISO(), ym = hoje.slice(0, 7), ant = C.somarMes(ym, -1);
  return { mes: [[C.rotuloMes(ym, true), ym + "-01", hoje]], anterior: [[C.rotuloMes(ant, true), ant + "-01", PR.somarDias(ym + "-01", -1)]],
    ano: [[`Ano de ${hoje.slice(0, 4)}`, hoje.slice(0, 4) + "-01-01", hoje]], tudo: [["Desde o começo", "2000-01-01", hoje]] }[p];
}
/** Confere o consórcio do Revendi com os grupos do painel. */
function embedConferir() {
  const e = new EmbedBuilder().setTitle("🔎 Consórcio: Revendi × grupos");
  if (!posicaoRV || !temPainel()) return e.setColor(AMARELO).setDescription("Ainda não li os dados do Revendi. Use `/revendi sincronizar`.");
  const x = Q.conferencia(painelRV.todas, posicaoRV, [...grupos.values()]), grupo = Object.entries(x.porGrupo).sort().map(([g, n]) => `**${g}** ${n}`).join(" · ");
  // Só aparece o que precisa de ação.
  const partes = [["Cota sem grupo: coloque a pessoa no grupo", x.semGrupo.map((c) => `${c.cliente} · ${C.brl(c.valor)} · ${c.pagas}/${c.total} pagas`)],
    ["No grupo, mas sem a cota no Revendi", x.semVenda.map((m) => `${m.nome} (${m.codigo})`)],
    ["Paga aqui e em aberto no Revendi", x.divergentes.map((m) => `${m.nome} · ${m.codigo} · ${C.rotuloMes(m.ym, true)}`)]].filter(([, l]) => l.length);
  e.setColor(partes.length ? AMARELO : VERDE).setDescription((partes.length ? "" : "✅ **Tudo certo.** Nada para resolver.\n") + `Cotas ligadas: ${grupo || "nenhuma"}`);
  for (const [nome, l] of partes) e.addFields({ name: nome, value: curto(l.map((t) => "• " + t).join("\n"), 1024) });
  return e;
}
async function desempenhoSemanal() {
  const hoje = CR.hojeISO(), fim = PR.somarDias(hoje, -1), ini = PR.somarDias(hoje, -7);
  await enviar("rvDesempenho", await relatorioDesempenho(`📈 Semana ${C.dataBR(ini).slice(0, 5)} a ${C.dataBR(fim).slice(0, 5)}`, ini, fim, PR.somarDias(ini, -7), PR.somarDias(ini, -1)));
}
async function desempenhoMensal(ym) {
  const ini = ym + "-01", fim = PR.somarDias(C.somarMes(ym, 1) + "-01", -1), ymA = C.somarMes(ym, -1);
  await enviar("rvDesempenho", await relatorioDesempenho(`📊 ${C.rotuloMes(ym, true)} no Revendi`, ini, fim, ymA + "-01", PR.somarDias(ini, -1)));
  await enviar("rvDesempenho", conteudoPosicao([C.rotuloMes(ym, true), ini, fim]));
}

async function rotinasRevendi(h) {
  if (!temPainel() || !estado.canais?.rvVendas) return;
  await postarVendasNovas().catch((e) => log("vendas: " + e.message));
  await atualizarVendasPostadas().catch((e) => log("vendas (atualizar): " + e.message));
  if (estado.rvPainelVisto !== painelRV.atualizadoEm) {
    estado.rvPainelVisto = painelRV.atualizadoEm;
    await painelEntregas().catch((e) => log("entregas: " + e.message));
    await painelEstoque().catch((e) => log("estoque: " + e.message));
    if (posicaoRV) await painelFixo("rvDesempenho", conteudoPosicao(), ":posicao", true).catch((e) => log("posição: " + e.message));
  }
  if (h.hora < 8 || h.hora >= 21) return;
  if (estado.rvAniv !== h.data) { estado.rvAniv = h.data; salvar(); await aniversariosDoDia(h.diaSemana === 1 || !estado.rvAnivSemana).catch((e) => log("aniversários: " + e.message)); estado.rvAnivSemana = true; }
  if (h.hora >= 9 && (h.diaSemana === 1 || !estado.rvDesSemana) && estado.rvDesSemana !== h.data) { estado.rvDesSemana = h.data; salvar(); await desempenhoSemanal().catch((e) => log("desempenho: " + e.message)); }
  if (h.hora >= 9 && h.dia === 1 && estado.rvDesMes !== h.ym) { estado.rvDesMes = h.ym; salvar(); await desempenhoMensal(C.somarMes(h.ym, -1)).catch((e) => log("desempenho do mês: " + e.message)); }
  if (h.hora >= 10 && (h.diaSemana === 1 || !estado.rvReativar) && estado.rvReativar !== h.data) { estado.rvReativar = h.data; salvar(); await reativacaoSemanal().catch((e) => log("reativar: " + e.message)); }
}

// ---------------------------------------------------------------- limpeza automática dos canais
// Dias que cada canal guarda as mensagens do bot. Canais que não estão aqui (vendas, pagamentos, resgates,
// desempenho, grupos, renovações, pedidos…) guardam tudo: são histórico. Mensagens fixadas e os painéis
// fixos nunca são apagados. Mudar no .env: LIMPEZA_<CANAL>=dias (ex.: LIMPEZA_CREDIARIO=5) ou LIMPEZA=nao.
const RETENCAO = { crediario: 3, rvAniversarios: 7, rvReativar: 8, resumo: 15, alertas: 7, logs: 10, cobrancas: 40, comprovantes: 40, comandos: 1 };
const LIMPEZA_LIGADA = String(process.env.LIMPEZA || "").toLowerCase() !== "nao";
const diasDe = (chave) => { const v = process.env["LIMPEZA_" + chave.replace(/^rv/, "").toUpperCase()]; return v !== undefined && v !== "" ? Number(v) : RETENCAO[chave]; };
async function limparCanal(chave, dias) {
  const c = await canal(chave);
  if (!c?.messages || !(dias > 0)) return 0;
  const corte = Date.now() - dias * 864e5, limite14 = Date.now() - 13.5 * 864e5;
  const protegidas = new Set([estado.central?.msg, ...Object.values(estado.rvFixos || {}).map((x) => x.msg)].filter(Boolean));
  const recentes = [], antigas = [];
  let antes;
  for (let pagina = 0; pagina < 10; pagina++) {
    const lote = await c.messages.fetch({ limit: 100, ...(antes ? { before: antes } : {}) }).catch(() => null);
    if (!lote?.size) break;
    for (const m of lote.values()) {
      if (m.pinned || protegidas.has(m.id) || m.createdTimestamp > corte) continue;
      if (m.author?.id !== client.user.id && chave !== "comandos") continue;
      if (m.embeds?.[0]?.title?.startsWith("📊") || (chave === "logs" && m.attachments?.size)) continue; // relatórios do mês e backups ficam
      (m.createdTimestamp > limite14 ? recentes : antigas).push(m);
    }
    antes = lote.last().id;
    if (lote.size < 100) break;
  }
  let n = 0;
  for (let i = 0; i < recentes.length; i += 100) { try { const r = await c.bulkDelete(recentes.slice(i, i + 100), true); n += r.size; } catch (e) { log(`limpeza ${chave}: ${e.message}`); } }
  for (const m of antigas.slice(0, 40)) { try { await m.delete(); n++; await new Promise((ok) => setTimeout(ok, 1200)); } catch {} }
  return n;
}
async function limpezaDiaria(h) {
  if (!LIMPEZA_LIGADA || estado.limpezaDia === h.data) return;
  estado.limpezaDia = h.data; salvar();
  const feitos = [];
  for (const chave of Object.keys(RETENCAO)) { const n = await limparCanal(chave, diasDe(chave)).catch(() => 0); if (n) feitos.push(`${chave} ${n}`); }
  if (feitos.length) log("🧹 limpeza: " + feitos.join(", "));
}

function embedAniv30() {
  const l = PR.aniversariantes(painelRV.clientes, CR.hojeISO(), 30);
  return new EmbedBuilder().setColor(ROSA_RV).setTitle("🎂 Aniversários · próximos 30 dias")
    .setDescription(l.length ? curto(l.map((c) => `• ${C.dataBR(c.data).slice(0, 5)}${c.emDias === 0 ? " (hoje!)" : ""} · **${c.nome}**`).join("\n"), 4000) : "Ninguém nos próximos 30 dias (ou as clientes estão sem data de aniversário no Revendi).");
}
function embedCrediario() {
  const r = CR.resumo(crediario);
  const atr = clientesCrediario().filter((c) => c.atrasadas.length).sort((a, b) => b.emAtraso - a.emAtraso).slice(0, 15);
  return new EmbedBuilder().setColor(r.atraso ? VERMELHO : ROXO).setTitle("💳 Crediário")
    .setDescription(`A receber: **${C.brl(r.aReceber)}** · vence hoje ${C.brl(r.hoje)} · próximos 7 dias ${C.brl(r.semana)}\n⚠️ Em atraso: **${C.brl(r.atraso)}** (${r.clientesAtraso} cliente(s))`)
    .addFields({ name: "Quem está em atraso", value: atr.length ? curto(atr.map((c) => `• **${curto(c.cliente, 40)}** · ${c.atrasadas.length} parcela(s) · ${C.brl(c.emAtraso)}`).join("\n"), 1024) : "Ninguém. 🎉" })
    .setFooter({ text: "Para cobrar: /cliente ou o menu do post das 9h em #crediario" });
}

// ---------------------------------------------------------------- painel 🌸 hoje (ao vivo) e status do bot
const metaDoMes = (ym) => Number(estado.metas?.[ym] ?? process.env.META_VENDAS_MES ?? 0) || 0;
function conteudoHoje() {
  const h = C.agoraSP(), hoje = h.data, ini = h.ym + "-01";
  const e = new EmbedBuilder().setColor(COR).setTitle(`🌸 Hoje · ${PR.rotuloDia(hoje)}`);
  if (temPainel()) {
    const dHoje = PR.desempenho(painelRV.vendas, hoje, hoje), dMes = PR.desempenho(painelRV.vendas, ini, hoje), meta = metaDoMes(h.ym);
    const diasMes = new Date(h.ano, h.mes, 0).getDate();
    const linhasMes = [`**${C.brl(dMes.total)}** em ${dMes.qtd} venda(s) · lucro ${C.brl(dMes.lucro)}`];
    if (meta) {
      const esperado = meta * (h.dia / diasMes), falta = Math.max(0, meta - dMes.total), porDia = falta / Math.max(1, diasMes - h.dia + 1);
      linhasMes.push(`🎯 \`${V.barra(dMes.total, meta, 12)}\` **${V.pct(dMes.total, meta)}%** de ${C.brl(meta)}`,
        dMes.total >= meta ? "🏆 Meta batida!" : `${dMes.total >= esperado ? "✅ No ritmo" : "⚠️ Abaixo do ritmo"} · faltam ${C.brl(falta)} (≈ ${C.brl(porDia)}/dia)`);
    } else linhasMes.push("🎯 Sem meta: use `/revendi meta`");
    e.addFields({ name: "🛍️ Vendas de hoje", value: dHoje.qtd ? `**${dHoje.qtd}** · ${C.brl(dHoje.total)} · lucro ${C.brl(dHoje.lucro)}` : "Nenhuma ainda", inline: true },
      { name: `📅 ${C.rotuloMes(h.ym, true)}`, value: linhasMes.join("\n"), inline: true });
    const ent = PR.entregasPendentes(painelRV.vendas, hoje), aniv = PR.aniversariantes(painelRV.clientes, hoje, 0);
    const est = PR.alertasEstoque(painelRV.produtos, painelRV.vendas, hoje, { diasValidade: 30 });
    e.addFields(
      { name: "🚚 Entregas", value: ent.length ? `**${ent.length}** pendente(s)` + (ent.some((v) => v.esperando > 3) ? " · 🔴 atrasada" : "") : "✅ Tudo entregue", inline: true },
      { name: "🎂 Aniversários", value: aniv.length ? curto(aniv.map((c) => C.primeiroNome(c.nome)).join(", "), 200) : "Ninguém hoje", inline: true },
      { name: "📦 Estoque", value: [est.vencendo.length ? `⏰ ${est.vencendo.length} vencendo` : "", est.esgotados.length ? `🛒 ${est.esgotados.length} p/ repor` : ""].filter(Boolean).join(" · ") || "✅ Em dia", inline: true });
  }
  if (crediario.length) {
    const r = CR.resumo(crediario);
    e.addFields({ name: "💳 Crediário", value: `Hoje ${C.brl(r.hoje)} · ⚠️ atraso ${C.brl(r.atraso)} (${r.clientesAtraso})\n7 dias ${C.brl(r.semana)} · a receber ${C.brl(r.aReceber)}`, inline: false });
  }
  const ativos = C.ordenarGrupos([...grupos.values()]).filter((g) => C.situacao(g) === "andamento");
  if (ativos.length) e.addFields({ name: `🤝 Consórcio · ${C.rotuloMes(h.ym, true)}`, value: curto(ativos.map((g) => { const r = C.resumoGrupo(g);
    return `**${g.codigo}** \`${V.barra(r.pagosNoMes, r.membros, 10)}\` ${r.pagosNoMes}/${r.membros}` + (r.comAtraso.length ? ` · ⚠️ ${r.comAtraso.length}` : " · ✅"); }).join("\n"), 1024) });
  if (!temPainel() && !crediario.length && !ativos.length) e.setDescription("Aguardando a primeira leitura do Revendi e do painel.");
  e.setFooter({ text: `Atualizado ${new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })} · atualiza sozinho` });
  return { embeds: [e] };
}
async function painelHoje() { if (estado.canais?.hoje) await painelFixo("hoje", conteudoHoje()); }

let statusAtual = "";
function atualizarStatus() {
  if (!client.user) return;
  const hoje = CR.hojeISO();
  const partes = [];
  if (temPainel()) {
    const d = PR.desempenho(painelRV.vendas, hoje, hoje), ent = PR.entregasPendentes(painelRV.vendas, hoje).length;
    partes.push(d.qtd ? `🛍️ ${d.qtd} venda(s) hoje · ${C.brl(d.total)}` : "🛍️ Sem vendas hoje ainda");
    if (ent) partes.push(`🚚 ${ent} entrega(s)`);
  } else partes.push("💝 Karen Martins Cosméticos");
  const texto = curto(partes.join(" · "), 120);
  if (texto === statusAtual) return;
  statusAtual = texto;
  try { client.user.setPresence({ status: "online", activities: [{ name: texto, state: texto, type: ActivityType.Custom }] }); } catch {}
}

// ---------------------------------------------------------------- área das clientes: boas-vindas e mapa
async function gravarMapa() {
  const mapa = await mapaServidor(guild, estado);
  try { fs.writeFileSync(path.join(PASTA, "servidor-mapa.json"), JSON.stringify({ geradoEm: new Date().toISOString(), clientesAbertos: Boolean(estado.clientesAbertos), mapa }, null, 2)); } catch {}
  return mapa;
}
function conteudoBoasVindas() {
  const e = new EmbedBuilder().setColor(COR).setTitle("Bem-vinda à Karen Martins Cosméticos! 💝")
    .setDescription("Aqui você acompanha as **novidades**, fala direto com a Karen e, se estiver no **consórcio**, vê as suas parcelas.\n\n" +
      "👉 Toque em **🌸 Entrar** e peça seu **set** com nome e WhatsApp. A equipe confere e libera o seu acesso; se estiver no consórcio, ganha a tag do seu grupo.")
    .addFields({ name: "💎 Pontos e níveis", value: "Cada R$ 1 em compras vira 1 ponto. Suba de nível: 🥉 Bronze · 🥈 Prata · 🥇 Ouro. Toque em **Meus pontos**." },
      { name: "O que você vai encontrar", value: "✨ **novidades**: lançamentos e promoções\n🎫 **abrir-ticket**: fale com a Karen em particular\n⏳ **Aguardando atendimento**: entre na call e espere, a Karen te chama\n💳 **meu-consorcio**: suas parcelas (para consorciadas)" })
    .setThumbnail(V.LOGO_URL).setFooter({ text: "O Boticário · Eudora · Quem Disse, Berenice? · O.U.i · Consórcio" });
  return { embeds: [e], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("cli:entrar").setLabel("Entrar · pedir set").setEmoji("🌸").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId("cli:pontos").setLabel("Meus pontos").setEmoji("💎").setStyle(ButtonStyle.Secondary))] };
}

// ---------------------------------------------------------------- fila de atendimento por voz
// Cliente entra em ⏳ Aguardando → aviso em #alertas marcando Karen/Admin, com botões para puxar para 🎧 Atendimento 1/2.
const avisosEspera = new Map(); // userId → mensagem do aviso
// Enquanto a cliente espera, repete o aviso para a equipe a cada 2 min (até 1 h), só no horário de atendimento.
const AVISO_ESPERA = Math.max(30, Number(process.env.AVISO_ESPERA_SEGUNDOS || 120)) * 1000;
const lembretesEspera = new Map(); // userId → { timer, msg, desde }
function pararLembreteEspera(userId) {
  const l = lembretesEspera.get(userId);
  if (!l) return;
  clearInterval(l.timer); l.msg?.delete().catch(() => {});
  lembretesEspera.delete(userId);
}
function iniciarLembreteEspera(membro) {
  pararLembreteEspera(membro.id);
  const l = { desde: Date.now(), msg: null, timer: null };
  l.timer = setInterval(async () => {
    if (membro.voice?.channelId !== estado.canais?.callespera || Date.now() - l.desde > 3600e3) return pararLembreteEspera(membro.id);
    if (!noExpediente()) return;
    const c = await canal("alertas");
    l.msg?.delete().catch(() => {});
    const mencoes = cargosDaEquipe();
    const seg = Math.round((Date.now() - l.desde) / 1000), tempo = seg >= 60 ? `${Math.floor(seg / 60)} min ${seg % 60}s` : `${seg}s`;
    l.msg = await c?.send({ content: `🔔 @here ${mencoes.map((id) => `<@&${id}>`).join(" ")} — **${membro.displayName}** está esperando na call há **${tempo}**! Alguém puxa? 🎧`,
      allowedMentions: { parse: ["everyone"], roles: mencoes } }).catch(() => null);
  }, AVISO_ESPERA);
  lembretesEspera.set(membro.id, l);
}
// Parcelas e atrasos ficam atrás deste botão: só Karen, Admin e Financeiro abrem.
const botaoFicha = (userId) => new ButtonBuilder().setCustomId(`ficha:${userId}`).setLabel("Situação financeira").setEmoji("💳").setStyle(ButtonStyle.Secondary);
const CALLS_ATEND = ["callatend1", "callatend2", "callatend3"];
const ehCallAtend = (id) => id && CALLS_ATEND.some((k) => estado.canais?.[k] === id);
/** Libera só para essa cliente a call de atendimento (as outras clientes continuam sem ver) e move ela. */
async function puxarCliente(membro, destino, quem) {
  await destino.permissionOverwrites.edit(membro.id, { ViewChannel: true, Connect: true, Speak: true, UseVAD: true, Stream: true, SendMessages: true, ReadMessageHistory: true }, { reason: "Atendimento" });
  await membro.voice.setChannel(destino, `Atendimento puxado por ${quem}`);
}
/** Tira a liberação quando a cliente sai da call de atendimento. */
async function tirarLiberacao(canalId, userId) {
  const ch = guild.channels.cache.get(canalId);
  if (ch?.permissionOverwrites?.cache?.has(userId)) await ch.permissionOverwrites.delete(userId, "Fim do atendimento").catch(() => {});
}
const ehDaEquipe = (m) => m?.permissions?.has(PermissionFlagsBits.Administrator) || ["dona", "admin", "atendente", "financeiro"].some((k) => estado.cargos?.[k] && m?.roles?.cache?.has(estado.cargos[k])) || m?.roles?.cache?.some((r) => RE_EQUIPE.test(r.name) && !r.managed);
async function entrouNaEspera(membro) {
  const c = await canal("alertas");
  if (!c) return;
  const tel = estado.vinculos?.[membro.id], chave = tel ? C.chaveTel(tel) : "";
  const cons = chave ? [...new Set([...grupos.values()].filter((g) => (g.membros || []).some((m) => C.chaveTel(m.whatsapp) === chave)).map((g) => g.codigo))] : [];
  const linhas = [`${membro} está na call **⏳ Aguardando atendimento**.`];
  if (tel) linhas.push(`📱 ${C.fone(tel)}`);
  if (cons.length) linhas.push(`💳 Consórcio: ${cons.join(", ")}`);
  const linha = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`atd:minha:${membro.id}`).setLabel("Puxar para a minha call").setEmoji("🎧").setStyle(ButtonStyle.Success));
  for (const k of CALLS_ATEND) {
    const ch = guild.channels.cache.get(estado.canais?.[k]);
    if (!ch) continue;
    const ocupada = ch.members?.some((m) => !ehDaEquipe(m));
    linha.addComponents(new ButtonBuilder().setCustomId(`atd:puxar:${membro.id}:${k}`).setLabel(curto(ch.name.replace(/^[^\p{L}\p{N}]+/u, ""), 30) + (ocupada ? " (ocupada)" : "")).setStyle(ocupada ? ButtonStyle.Secondary : ButtonStyle.Primary));
  }
  if (tel) linha.addComponents(botaoFicha(membro.id));
  const mencoes = cargosDaEquipe();
  const msg = await c.send(V.decorar({ content: "@here " + mencoes.map((id) => `<@&${id}>`).join(" "), allowedMentions: { parse: ["everyone"], roles: mencoes },
    embeds: [new EmbedBuilder().setColor(AMARELO).setTitle(`🔔 ${curto(membro.displayName, 60)} aguardando atendimento`).setDescription(linhas.join("\n")).setFooter({ text: "Toque para puxar para a call de atendimento" }).setTimestamp()],
    components: [linha] })).catch((e) => { log("aviso de espera: " + e.message); return null; });
  if (msg) avisosEspera.set(membro.id, msg);
  iniciarLembreteEspera(membro);
}
async function fecharAviso(userId, texto) {
  pararLembreteEspera(userId);
  const msg = avisosEspera.get(userId);
  if (!msg) return;
  avisosEspera.delete(userId);
  const e = EmbedBuilder.from(msg.embeds[0]).setColor(texto.startsWith("✅") ? VERDE : V.CORES.neutro).setFooter({ text: texto });
  await msg.edit({ content: "", embeds: [e], components: [] }).catch(() => {});
}
// Calls dos tickets: somem 90 s depois de ficarem vazias.
const limpezaCalls = new Map();
const ticketDaCall = (callId) => Object.values(estado.tickets || {}).find((t) => t.callId === callId);
function agendarLimpezaCall(callId, espera = 90000) {
  clearTimeout(limpezaCalls.get(callId));
  limpezaCalls.set(callId, setTimeout(async () => {
    limpezaCalls.delete(callId);
    const ch = guild?.channels.cache.get(callId);
    if (ch && ch.members.size) return;
    await ch?.delete("Call do ticket vazia").catch(() => {});
    const t = ticketDaCall(callId); if (t) { t.callId = ""; salvar(); }
  }, espera));
}
client.on(Events.VoiceStateUpdate, (antes, depois) => {
  if (antes.channelId === depois.channelId) return;
  if (antes.channelId && ticketDaCall(antes.channelId) && !antes.channel?.members.size) agendarLimpezaCall(antes.channelId);
  if (depois.channelId && limpezaCalls.has(depois.channelId)) { clearTimeout(limpezaCalls.get(depois.channelId)); limpezaCalls.delete(depois.channelId); }
});
client.on(Events.VoiceStateUpdate, async (antes, depois) => {
  try {
    const espera = estado.canais?.callespera;
    if (!espera || !depois.member || depois.member.user.bot) return;
    if (depois.channelId === espera && antes.channelId !== espera && !ehDaEquipe(depois.member)) await entrouNaEspera(depois.member);
    if (ehCallAtend(antes.channelId) && antes.channelId !== depois.channelId && !ehDaEquipe(depois.member)) await tirarLiberacao(antes.channelId, depois.member.id);
    if (antes.channelId === espera && depois.channelId !== espera) {
      const destino = depois.channel;
      await fecharAviso(depois.member.id, destino ? `✅ Em atendimento em ${destino.name}` : "Saiu da espera sem ser atendida");
    }
  } catch (e) { log("call de espera: " + e.message); }
});

// ---------------------------------------------------------------- área das clientes: vitrine, novidades, como funciona
const SITE = "https://italoinfotec.com.br/karen";
const botLink = (rot, url, emoji) => new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel(rot).setEmoji(emoji);
function conteudoComoFunciona() {
  const e = new EmbedBuilder().setColor(COR).setTitle("💝 Como funciona").setThumbnail(V.LOGO_URL)
    .setDescription("Perfumes e cosméticos de **O Boticário, Eudora, Quem Disse, Berenice? e O.U.i**, com entrega combinada pelo WhatsApp.")
    .addFields(
      { name: "🛍️ Comprar", value: "Veja o que tem em **🛍️ pronta-entrega** e toque em **🛒 Quero este**, ou abra um **🎫 ticket** para encomendar qualquer produto das revistas." },
      { name: "💰 Pagar", value: "Pix ou crediário combinado com a Karen. Mandou o Pix? É só enviar o comprovante no seu ticket." },
      { name: "🚚 Receber", value: "A entrega é combinada direto com você pelo WhatsApp ou pelo ticket." },
      { name: "🤝 Consórcio", value: "Uma parcelinha por mês e, no fim, você **resgata o valor em produtos** das marcas que ama. Passou do valor? Paga só a diferença. Vagas em **Reservar vaga** 👇" },
      { name: "🎧 Falar por voz", value: "Entre na call **Aguardando** e espere: alguém da equipe te chama para o atendimento." })
    .setFooter({ text: "Karen Martins Cosméticos" });
  return { embeds: [e], components: [new ActionRowBuilder().addComponents(
    botLink("Loja do site", SITE + "/", "🛒"), botLink("Reservar vaga no consórcio", SITE + "/consorcio/", "🤝"),
    botLink("Sacola misteriosa", SITE + "/sacola-misteriosa/", "🎁"), botLink("Meus pedidos", SITE + "/pedidos/", "📦"))] };
}
/** Vitrine numa mensagem só: um bloco por marca (lista com preço e código, foto de um produto da marca)
 *  e menus "Quero este" (25 produtos por menu). */
const ORDEM_MARCAS = ["boticário", "eudora", "quem disse", "o.u.i", "oui", "natura", "avon"];
const NAO_VITRINE = /sacola|embalagem|demonstrador|amostra|brinde|caixa presente vazia/i;
const MINUSC = new Set(["de", "da", "do", "das", "dos", "e", "com", "para", "em", "ml", "g", "kg"]);
/** "ERVA DOCE SAB BARRA" → "Erva Doce Sab Barra" (só quando o nome inteiro vem em maiúsculas). */
const nomeBonito = (t) => { const s0 = String(t || "").trim(), letras = s0.replace(/[^A-Za-zÀ-ú]/g, "");
  if (letras.length < 4 || letras.replace(/[^A-ZÀ-Ú]/g, "").length / letras.length < 0.8) return s0;
  return s0.toLowerCase().split(/\s+/).map((w, n) => (n && MINUSC.has(w)) || /\d/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)).join(" "); };
const posMarca = (m) => { const k = String(m || "").toLowerCase(); const n = ORDEM_MARCAS.findIndex((x) => k.includes(x)); return n < 0 ? 99 : n; };
function conteudoVitrine() {
  const itens = painelRV.produtos.filter((p) => p.unidades > 0 && p.preco > 0 && !NAO_VITRINE.test(p.nome)).map((p) => ({ ...p, nome: nomeBonito(p.nome) }))
    .sort((a, b) => posMarca(a.marca) - posMarca(b.marca) || a.marca.localeCompare(b.marca) || a.nome.localeCompare(b.nome)).slice(0, 75);
  const capa = new EmbedBuilder().setColor(COR).setTitle(`🛍️ Pronta entrega · ${itens.length} produto(s)`)
    .setDescription(itens.length ? "Tudo aqui está no estoque da Karen para entrega rápida.\nEscolha no menu **🛒 Quero este** lá embaixo e a gente abre seu pedido. 💝\nProcura algo que esgotou? Use **🔔 Me avise quando chegar**." : "Tudo esgotado no momento! Abra um 🎫 ticket para encomendar das revistas.")
    .setFooter({ text: "Atualiza sozinho com o estoque · preços podem mudar" });
  const marcas = new Map();
  for (const p of itens) { const k = p.marca || "Outras marcas"; if (!marcas.has(k)) marcas.set(k, []); marcas.get(k).push(p); }
  const embeds = [capa];
  for (const [marca, ps] of marcas) {
    if (embeds.length >= 10) break;
    const linhas = ps.map((p) => `• ${curto(p.nome, 52)} · **${C.brl(p.preco)}**`);
    const e = new EmbedBuilder().setColor(ROSA_RV).setTitle(`${V.emojiMarca(marca) || "🛍️"} ${marca} · ${ps.length}`).setDescription(curto(linhas.join("\n"), 4000));
    const foto = ps.find((p) => /^https:/.test(p.foto || ""))?.foto;
    if (foto) e.setThumbnail(foto);
    embeds.push(e);
  }
  const rows = [];
  for (let n = 0; n < itens.length && rows.length < 3; n += 25) {
    const lote = itens.slice(n, n + 25);
    rows.push(...menuZap(`vit:quero:${n}`, `🛒 Quero este… (${n + 1} a ${n + lote.length})`, lote.map((p) => ({ label: curto(p.nome, 100), value: p.id, description: curto(`${C.brl(p.preco)} · ${p.marca}${p.codigo ? " · cód. " + p.codigo : ""}`, 100) }))));
  }
  const esp = opcoesAvisar();
  if (esp.length && rows.length < 5) rows.push(...menuZap("vit:avisar", "🔔 Esgotou? Me avise quando chegar…", esp));
  // limite de 6000 caracteres por mensagem: corta blocos do fim se passar
  while (embeds.length > 1 && embeds.reduce((t, e) => t + JSON.stringify(e.toJSON()).length, 0) > 5600) embeds.pop();
  return { embeds, components: rows, semCabecalho: false };
}
async function atualizarVitrine() {
  if (!estado.canais?.vitrine || !temPainel()) return;
  await painelFixo("vitrine", conteudoVitrine(), ":v2");
  // apaga as mensagens da vitrine antiga (capa + páginas)
  for (const vaga of [":capa", ":p0", ":p1", ":p2", ":p3", ":p4"]) {
    if (!estado.rvFixos?.["vitrine" + vaga]) continue;
    const c = await canal("vitrine"); const id = estado.rvFixos["vitrine" + vaga].msg;
    await c?.messages.fetch(id).then((m) => m.delete()).catch(() => {});
    delete estado.rvFixos["vitrine" + vaga]; salvar();
  }
  // faxina: qualquer outra mensagem do bot no canal (sobras da vitrine antiga) sai
  const atual = estado.rvFixos?.["vitrine:v2"]?.msg, c = await canal("vitrine");
  const lote = atual && c ? await c.messages.fetch({ limit: 100 }).catch(() => null) : null;
  for (const m of lote?.values() || []) if (m.author?.id === client.user.id && m.id !== atual) await m.delete().catch(() => {});
}
/** ✨ novidades: avisa quando um produto chega ou volta ao estoque (compara com a leitura anterior). */
async function postarChegadas() {
  if (!estado.canais?.novidades || !temPainel()) return;
  const agora = Object.fromEntries(painelRV.produtos.map((p) => [p.id, p.unidades]));
  if (!estado.estoqueVisto) { estado.estoqueVisto = agora; salvar(); return; }
  const chegaram = painelRV.produtos.filter((p) => p.unidades > 0 && p.preco > 0 && !NAO_VITRINE.test(p.nome) && !(estado.estoqueVisto[p.id] > 0)).map((p) => ({ ...p, nome: nomeBonito(p.nome) }));
  estado.estoqueVisto = agora; salvar();
  for (const p of chegaram) await avisarQuemEsperava(p).catch((e) => log("aviso de chegada: " + e.message));
  if (!chegaram.length) return;
  const embeds = chegaram.slice(0, 10).map((p) => {
    const e = new EmbedBuilder().setColor(ROSA_RV).setTitle(`✨ Chegou: ${curto(p.nome, 200)}`)
      .setDescription(`${V.emojiMarca(p.marca)} ${p.marca || ""}${p.codigo ? ` · cód. ${p.codigo}` : ""}\n**${C.brl(p.preco)}**` + (p.descricao ? `\n\n${curto(p.descricao, 250)}` : ""));
    if (/^https:/.test(p.foto || "")) chegaram.length <= 3 ? e.setImage(p.foto) : e.setThumbnail(p.foto);
    return e;
  });
  const op = chegaram.slice(0, 25).map((p) => ({ label: curto(p.nome, 100), value: p.id, description: curto(C.brl(p.preco), 100) }));
  await enviar("novidades", { content: chegaram.length > 1 ? `✨ **${chegaram.length} novidades chegaram no estoque!**` : "", embeds, components: menuZap("vit:quero", "🛒 Quero este…", op) });
}
const prontosParaVitrine = () => painelRV.produtos.filter((p) => p.unidades > 0 && p.preco > 0 && !NAO_VITRINE.test(p.nome)).map((p) => ({ ...p, nome: nomeBonito(p.nome) }));
function cartaoProduto(p, grande) {
  const e = new EmbedBuilder().setColor(ROSA_RV).setTitle(curto(p.nome, 200))
    .setDescription(`${V.emojiMarca(p.marca) || "🛍️"} ${p.marca || ""}${p.codigo ? ` · cód. ${p.codigo}` : ""}\n**${C.brl(p.preco)}**` + (p.descricao ? `\n\n${curto(p.descricao, 220)}` : ""));
  if (/^https:/.test(p.foto || "")) grande ? e.setImage(p.foto) : e.setThumbnail(p.foto);
  return e;
}
async function postarDestaques(titulo, lista) {
  if (!lista.length) return;
  const op = lista.map((p) => ({ label: curto(p.nome, 100), value: p.id, description: curto(`${C.brl(p.preco)} · ${p.marca}`, 100) }));
  await enviar("novidades", { embeds: [new EmbedBuilder().setColor(COR).setTitle(titulo).setDescription("Pronta entrega no estoque da Karen. Gostou? Escolha em **🛒 Quero este** 💝"),
    ...lista.map((p) => cartaoProduto(p, false))], components: menuZap("vit:quero", "🛒 Quero este…", op) });
}
/** Primeiro post do canal (os cadastrados mais recentes) e 💎 Destaques da semana toda segunda (alternando). */
async function rotinaNovidades(h) {
  if (!estado.canais?.novidades || !temPainel()) return;
  const comFoto = prontosParaVitrine().filter((p) => /^https:/.test(p.foto || ""));
  if (!estado.novidadesIniciadas) {
    estado.novidadesIniciadas = true; salvar();
    const recentes = [...comFoto].sort((a, b) => Number(b.id) - Number(a.id)).slice(0, 6);
    await postarDestaques("✨ Novidades da Karen", recentes);
    return;
  }
  if (h.diaSemana === 1 && h.hora >= 11 && estado.destaquesSemana !== h.data) {
    estado.destaquesSemana = h.data;
    const vistos = new Set(estado.destaquesVistos || []);
    let pool = comFoto.filter((p) => !vistos.has(p.id));
    if (pool.length < 4) { vistos.clear(); pool = comFoto; }
    const escolha = pool.sort(() => Math.random() - 0.5).slice(0, 4);
    escolha.forEach((p) => vistos.add(p.id));
    estado.destaquesVistos = [...vistos]; salvar();
    await postarDestaques("💎 Destaques da semana", escolha);
  }
}

function conteudoMeuConsorcio() {
  return { embeds: [new EmbedBuilder().setColor(AMARELO).setTitle("💳 Meu consórcio")
    .setDescription("Toque em **Ver minhas parcelas** para ver as pagas, as que faltam e o valor para resgate. **Só você vê a resposta.**\nDúvida ou comprovante? Abra um 🎫 ticket em **Consórcio**.")],
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("cli:parcelas").setLabel("Ver minhas parcelas").setEmoji("💳").setStyle(ButtonStyle.Success))] };
}

// ---------------------------------------------------------------- guias fixados (para que serve cada canal da equipe)
const GUIA_VERSAO = 3;
const GUIAS = {
  hoje: ["🌸 Painel do dia", "Uma mensagem que se atualiza sozinha: vendas de hoje e do mês, **meta** (`/revendi meta`), crediário, consórcio, entregas, aniversários e estoque. Não precisa fazer nada aqui, é só olhar."],
  resumo: ["📋 Resumo do dia", "**8h**: resumo com consórcio, crediário, vendas e o gráfico dos últimos 14 dias.\n**Dia 1**: relatório do mês do consórcio (com gráfico de quem pagou).\nMensagens com mais de 15 dias são apagadas sozinhas (os relatórios do mês ficam)."],
  alertas: ["🔔 Alertas · o que pede ação", "Aqui chega o que precisa de alguém:\n• 🔔 **cliente aguardando na call**: toque em **Puxar** (ou entre num Atendimento e use *Puxar para a minha call*)\n• 🎫 **ticket aberto**, com a ficha da cliente (💳 *Situação financeira*: só Karen, Admin e Financeiro)\n• 🌸 **pedido de set** para conferir (Aprovar / Corrigir WhatsApp / Recusar)\n• 🔔 novo formulário do site\nMensagens com mais de 7 dias somem sozinhas."],
  rvVendas: ["💰 Vendas do Revendi", "Cada venda lançada no Revendi aparece aqui (em até 30 min) e o cartão se atualiza quando ela paga ou recebe o pedido: cliente, itens com foto, valor, pagamento, lucro e entrega. Botão **Agradecer no WhatsApp** abre a mensagem pronta. Fica tudo guardado."],
  crediario: ["💳 Crediário", "**9h**: quem vence hoje e quem está atrasado, com gráfico do que entra nas próximas semanas e menu para **cobrar no WhatsApp** (abre a mensagem pronta). Dar baixa é no Revendi. Guarda 3 dias."],
  rvEntregas: ["🚚 Entregas", "Painel fixo com as vendas **não entregues** no Revendi e há quantos dias esperam (🟢 até 1 dia · 🟡 2-3 · 🔴 +3). Menu para combinar a entrega no WhatsApp. Marcou como entregue no Revendi? Some daqui sozinho."],
  rvEstoque: ["📦 Estoque", "Painel fixo: produtos **vencendo** em 60 dias, **esgotados que vendem** (repor) e **parados** há 90 dias (ideia de promoção/kit). Atualiza com o Revendi."],
  rvAniversarios: ["🎂 Aniversários", "**8h**: aniversariantes do dia com **parabéns pronto no WhatsApp**. **Segunda**: os da semana. Guarda 7 dias."],
  rvReativar: ["💌 Clientes sumidas", "**Segunda 10h**: quem comprou e está há 60+ dias sem comprar, ordenadas por quanto já gastou. O menu abre uma mensagem no WhatsApp citando a marca favorita dela."],
  rvDesempenho: ["📈 Desempenho", "**Segunda 9h**: a semana em números com gráficos (vendas por dia, mais vendidos, 🥇 clientes e marcas) comparada com a anterior. **Dia 1**: o mês. Também nos botões Semana/Mês da 🎛️ central."],
  grupos: ["📁 Grupos do consórcio", "Um post fixado por grupo com cada membro e a barra de parcelas. Botões para dar baixa, cobrar e ver detalhes. Criar grupo: `/consorcio novo`."],
  comprovantes: ["🧾 Comprovantes", "**Cole aqui o print do Pix** do consórcio: o bot pergunta de quem é, dá baixa na parcela e prepara o recibo para mandar no WhatsApp. Guarda 40 dias."],
  cobrancas: ["📲 Cobranças do consórcio", "Lembretes de quem está com parcela do consórcio em aberto, com o WhatsApp pronto. Guarda 40 dias."],
  pagamentos: ["✅ Pagamentos do consórcio", "Cada baixa (pelo bot ou pelo painel) aparece aqui. O **painel fixado** mostra o mês: quem já pagou e quem falta em cada grupo."],
  resgates: ["🎁 Resgates", "Quem **quitou** o consórcio aparece aqui para lançar o resgate no Revendi (botão *Lançado no Revendi*). O **painel fixado** lista quem quitou e ainda não resgatou."],
  renovacoes: ["🔁 Renovações (site)", "Respostas do formulário de renovação do consórcio no site (vai renovar? sim/talvez/não, nota). Botões: responder no WhatsApp e marcar respondida."],
  reservas: ["📝 Banco de reserva (site)", "Quem pediu vaga no consórcio pelo site. Use **Responder no WhatsApp** e, quando abrir grupo, `/consorcio adicionar` (a pessoa aparece na lista)."],
  pedidos: ["🛒 Pedidos da loja (site)", "Pedidos da loja do site (italoinfotec.com.br/karen) com itens e Pix. Confirme o Pix e combine a entrega. Resumo: `/loja pedidos`."],
  sacola: ["🎁 Sacola misteriosa (site)", "Pedidos da Sacola Misteriosa feitos no site, com as preferências da cliente."],
  roleta: ["🎡 Roleta (site)", "Quem girou a roleta no site e o desconto que ganhou."],
  comandos: ["🎛️ Central", "Toque nos botões da mensagem fixada: a resposta aparece **só para você**. O que for digitado aqui some em 1 minuto."],
  logs: ["🧾 Logs do bot", "Registro técnico do que o bot fez e eventuais erros, e o backup semanal. Guarda 10 dias (backups ficam)."],
  ticketsFechados: ["🗂️ Tickets fechados", "Cada ticket fechado vem aqui com a conversa inteira em **.txt**, e depois a ⭐ nota que a cliente deu (1 a 5). A média aparece no 📈 desempenho. Os abertos ficam como canais nesta categoria."],
};
async function guiasFixados() {
  estado.guias = estado.guias || {};
  for (const [chave, [titulo, texto]] of Object.entries(GUIAS)) {
    const c = await canal(chave);
    if (!c) continue;
    const reg = estado.guias[chave];
    if (reg?.v === GUIA_VERSAO && reg.msg) continue;
    const conteudo = V.decorar({ embeds: [new EmbedBuilder().setColor(V.CORES.neutro).setTitle(`📌 ${titulo}`).setDescription(texto).setFooter({ text: "Guia deste canal" })] });
    let msg = reg?.msg ? await c.messages.fetch(reg.msg).catch(() => null) : null;
    try {
      if (msg) await msg.edit(conteudo); else { msg = await c.send(conteudo); await msg.pin().catch(() => {}); }
      estado.guias[chave] = { msg: msg.id, v: GUIA_VERSAO }; salvar();
    } catch (e) { log(`guia ${chave}: ${e.message}`); }
  }
}

// ---------------------------------------------------------------- painéis do consórcio: pagamentos do mês e resgates pendentes
function conteudoPagamentosMes() {
  const ym = C.agoraSP().ym;
  const ativos = C.ordenarGrupos([...grupos.values()]).filter((g) => C.situacao(g) === "andamento");
  const e = new EmbedBuilder().setColor(VERDE).setTitle(`📅 Pagamentos de ${C.rotuloMes(ym, true)}`);
  if (!ativos.length) return { embeds: [e.setDescription("Nenhum grupo em andamento.")] };
  for (const g of ativos.slice(0, 20)) {
    const ms = g.membros || [], pagos = ms.filter((m) => m.pagos?.[ym]), faltam = ms.filter((m) => !m.pagos?.[ym]);
    e.addFields({ name: `${g.codigo} · ${C.brl(g.valorParcela)} · vence dia ${g.vencimento || 10}`,
      value: curto(`\`${V.barra(pagos.length, ms.length, 12)}\` **${pagos.length}/${ms.length}** · ${C.brl(pagos.length * g.valorParcela)} recebido\n` +
        (faltam.length ? `Faltam: ${faltam.map((m) => C.primeiroNome(m.nome)).join(", ")}` : "✅ Todo mundo pagou!"), 1024) });
  }
  return { embeds: [e.setFooter({ text: "Atualiza sozinho a cada baixa" })] };
}
function conteudoResgatesPendentes() {
  const lista = C.ordenarGrupos([...grupos.values()]).flatMap((g) => (g.membros || []).filter((m) => !m.resgatadoEm && C.resumoMembro(g, m).quitado).map((m) => ({ g, m })));
  const e = new EmbedBuilder().setColor(AMARELO).setTitle(`🎁 Quitados aguardando resgate (${lista.length})`)
    .setDescription(lista.length ? curto(lista.map(({ g, m }) => `• **${curto(m.nome, 40)}** · ${g.codigo} · resgate de ${C.brl(g.premio)}` + (m.whatsapp ? ` · ${C.fone(m.whatsapp)}` : "")).join("\n"), 4000) : "Ninguém aguardando resgate. ✅")
    .setFooter({ text: "Lançou o resgate no Revendi? Marque no painel do consórcio e some daqui" });
  return { embeds: [e] };
}

// ---------------------------------------------------------------- 💎 pontos e níveis (para a cliente)
function embedPontos(userId) {
  const set = estado.sets?.[userId];
  if (!set) return null;
  const n = S.nivel(gastoNoAno(set.tel));
  const prox = n.proximo;
  const e = new EmbedBuilder().setColor(n.atual?.cor || COR).setTitle(`💎 Seus pontos · ${n.atual ? `${n.atual.emoji} ${n.atual.nome}` : "começando"}`)
    .setDescription(`Você tem **${n.pontos.toLocaleString("pt-BR")} pontos** (R$ 1 em compras nos últimos 12 meses = 1 ponto).\n` +
      (prox ? `\`${V.barra(n.pontos - (n.atual?.min || 0), prox.min - (n.atual?.min || 0), 12)}\` faltam **${n.faltam.toLocaleString("pt-BR")}** para ${prox.emoji} **${prox.nome}**` : "🏆 Você está no nível mais alto! Obrigada pelo carinho 💝"))
    .addFields({ name: "Níveis", value: S.NIVEIS.map((x) => `${x.emoji} **${x.nome}** · a partir de ${x.min.toLocaleString("pt-BR")} pontos`).join("\n") })
    .setFooter({ text: "Os pontos contam as compras registradas pela Karen" });
  return e;
}

// ---------------------------------------------------------------- 💳 lembrete de parcela por mensagem (DM), 2 dias antes
async function lembretesDeParcela(h) {
  if (h.hora < 9 || h.hora >= 20 || estado.lembretesDia === h.data) return;
  estado.lembretesDia = h.data;
  estado.lembretes = estado.lembretes || {};
  let n = 0, chavePix = null; // a chave é lida do painel só se houver lembrete para mandar
  for (const [userId, set] of Object.entries(estado.sets || {})) {
    if (estado.semLembrete?.[userId]) continue;
    const k = C.chaveTel(set.tel);
    for (const g of grupos.values()) {
      const ym = C.parcelaVencendoEm(g, h.data);
      const m = ym && (g.membros || []).find((x) => C.chaveTel(x.whatsapp) === k);
      if (!m || m.pagos?.[ym]) continue;
      const venc = S.diaVencimento(ym, g.vencimento);
      const chave = `${userId}:${g.codigo}:${ym}`;
      if (estado.lembretes[chave]) continue;
      const user = await client.users.fetch(userId).catch(() => null);
      if (!user) continue;
      chavePix ??= await db.obter("meta", "config").then((c) => c || {}).catch((e) => { log("chave Pix não lida: " + e.message); return {}; });
      const pix = C.pixDaParcela(chavePix, g, ym);
      const ok = await user.send(V.decorar({ embeds: [new EmbedBuilder().setColor(AMARELO).setTitle(`💳 Lembrete do consórcio ${g.codigo}`)
        .setDescription(`Oi, ${C.primeiroNome(m.nome)}! 💝 Sua parcela de **${C.rotuloMes(ym, true)}** (**${C.brl(g.valorParcela)}**) vence **${C.dataBR(venc)}**.${pix ? `\n\n💠 **Pague com Pix:** copie o código da próxima mensagem e cole no app do banco, em *Pix copia e cola*. O valor já vai certo.${chavePix.sacolasPixNome ? ` Confira se aparece **${chavePix.sacolasPixNome}**.` : ""}` : ""}\n\nJá pagou? Envie o comprovante num 🎫 ticket em *Consórcio* no servidor da Karen.`)
        .setFooter({ text: "Lembrete automático" })],
        components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("lem:off").setLabel("Não quero lembretes").setStyle(ButtonStyle.Secondary))] })).then(() => true).catch(() => false);
      // O código vai sozinho: no celular é só segurar na mensagem e copiar.
      if (ok && pix) await user.send({ content: pix }).catch((e) => log("Pix não enviado: " + e.message));
      estado.lembretes[chave] = ok ? "enviado" : "dm-fechada"; n += ok ? 1 : 0;
    }
  }
  salvar();
  if (n) log(`💳 ${n} lembrete(s) de parcela enviado(s) por mensagem`);
}

// ---------------------------------------------------------------- 🌸 pós-venda: ~60 dias depois da compra, por DM
// Só para quem tem set (WhatsApp ligado). Uma mensagem por compra; respeita o "Não quero lembretes".
async function posVenda(h) {
  if (h.hora < 10 || h.hora >= 19 || estado.posVendaDia === h.data || !painelRV.vendas?.length) return;
  estado.posVendaDia = h.data;
  estado.posVenda = estado.posVenda || {};
  let n = 0;
  for (const [userId, set] of Object.entries(estado.sets || {})) {
    if (estado.semLembrete?.[userId] || !set?.tel) continue;
    const k = C.chaveTel(set.tel);
    const compras = painelRV.vendas.filter((v) => C.chaveTel(v.whatsapp) === k).sort((a, b) => String(b.data).localeCompare(String(a.data)));
    const ultima = compras[0];
    if (!ultima) continue;
    const dias = Math.round((Date.parse(h.data) - Date.parse(String(ultima.data).slice(0, 10))) / 864e5);
    const chave = `${userId}:${String(ultima.data).slice(0, 10)}`;
    if (dias < 58 || dias > 70 || estado.posVenda[chave]) continue;
    const itens = (ultima.itens || []).filter((it) => !it.brinde).map((it) => nomeBonito(it.nome)).filter(Boolean);
    const produto = itens[0] ? (itens.length > 1 ? `${itens[0]} e mais ${itens.length - 1}` : itens[0]) : "seus produtos";
    const user = await client.users.fetch(userId).catch(() => null);
    if (!user) continue;
    const ok = await user.send(V.decorar({ embeds: [new EmbedBuilder().setColor(ROSA_RV).setTitle("🌸 Já está acabando?")
      .setDescription(`Oi, ${C.primeiroNome(set.nome || "")}! 💝 Faz uns 2 meses que você levou **${produto}**.\n\nSe estiver acabando, é só pedir que a Karen separa pra você — ou dá uma olhada no que tem na **🛍️ pronta-entrega**.`)
      .setFooter({ text: "Lembrete automático" })],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Ver a pronta-entrega").setEmoji("🛍️").setURL(`https://discord.com/channels/${guild.id}/${estado.canais?.vitrine || estado.canais?.boasvindas}`),
        new ButtonBuilder().setCustomId("lem:off").setLabel("Não quero lembretes").setStyle(ButtonStyle.Secondary))] })).then(() => true).catch(() => false);
    estado.posVenda[chave] = ok ? "enviado" : "dm-fechada"; n += ok ? 1 : 0;
  }
  salvar();
  if (n) log(`🌸 ${n} lembrete(s) de pós-venda enviado(s) por mensagem`);
}

// ---------------------------------------------------------------- ⭐ avaliação do atendimento (depois do ticket)
async function pedirAvaliacao(t) {
  const user = await client.users.fetch(t.user).catch(() => null);
  if (!user) return;
  estado.avaliar = { ...(estado.avaliar || {}), [t.num]: { user: t.user, atendente: t.assumido || "", tipo: t.tipo } }; salvar();
  const linha = new ActionRowBuilder().addComponents(...[1, 2, 3, 4, 5].map((n) =>
    new ButtonBuilder().setCustomId(`tk:nota:${t.num}:${n}`).setLabel(String(n)).setEmoji("⭐").setStyle(n >= 4 ? ButtonStyle.Success : ButtonStyle.Secondary)));
  await user.send(V.decorar({ embeds: [new EmbedBuilder().setColor(ROSA_RV).setTitle("⭐ Como foi seu atendimento?")
    .setDescription(`Seu ticket **${t.num}** foi fechado. Dá uma nota de 1 a 5? Leva 1 segundo e ajuda muito a Karen 💝`)], components: [linha] })).catch(() => {});
}
function mediaAvaliacoes(ini, fim) {
  const l = (estado.avaliacoes || []).filter((a) => a.em.slice(0, 10) >= ini && a.em.slice(0, 10) <= fim);
  return l.length ? { media: Math.round((l.reduce((t, a) => t + a.nota, 0) / l.length) * 10) / 10, n: l.length } : null;
}

// ---------------------------------------------------------------- 🔔 me avise quando chegar
function opcoesAvisar() {
  const vendidos = new Map();
  for (const v of painelRV.vendas) for (const it of v.itens || []) vendidos.set(it.produtoId, (vendidos.get(it.produtoId) || 0) + it.qtd);
  return painelRV.produtos.filter((p) => p.unidades <= 0 && p.preco > 0 && !NAO_VITRINE.test(p.nome) && vendidos.has(p.id))
    .sort((a, b) => (vendidos.get(b.id) || 0) - (vendidos.get(a.id) || 0)).slice(0, 25)
    .map((p) => ({ label: curto(nomeBonito(p.nome), 100), value: p.id, description: curto(`${p.marca || ""} · esgotado`, 100) }));
}
async function avisarQuemEsperava(p) {
  const fila = estado.avisarChegada?.[p.id] || [];
  if (!fila.length) return;
  delete estado.avisarChegada[p.id]; salvar();
  for (const userId of fila) {
    const user = await client.users.fetch(userId).catch(() => null);
    await user?.send(V.decorar({ content: "🔔 Chegou o que você estava esperando! 💝", embeds: [cartaoProduto(p, true)],
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`vitq:${p.id}`).setLabel("Quero este").setEmoji("🛒").setStyle(ButtonStyle.Success))] })).catch(() => {});
  }
  log(`🔔 ${fila.length} cliente(s) avisada(s) da chegada de ${p.nome}`);
}

// ---------------------------------------------------------------- tickets
const TIPOS_TICKET = {
  pedido: { emoji: "🛍️", nome: "Pedido / encomenda" },
  consorcio: { emoji: "💳", nome: "Consórcio" },
  pagamento: { emoji: "💰", nome: "Pagamento / crediário" },
  troca: { emoji: "🔁", nome: "Troca / defeito" },
  outro: { emoji: "❓", nome: "Outro assunto" },
};
const slug = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 20);
function conteudoAbrirTicket() {
  const e = new EmbedBuilder().setColor(COR).setTitle("🎫 Fale com a Karen em particular")
    .setDescription("Escolha o assunto: abre um canal **só seu com a equipe**, ninguém mais vê.\n" +
      "Respondemos assim que possível (seg. a sáb.). Se preferir falar por voz, entre na call **Aguardando**.")
    .setFooter({ text: "Um ticket sem mensagens por 3 dias é fechado sozinho" });
  const b = (k) => new ButtonBuilder().setCustomId(`tk:abrir:${k}`).setLabel(TIPOS_TICKET[k].nome).setEmoji(TIPOS_TICKET[k].emoji).setStyle(k === "pedido" ? ButtonStyle.Primary : ButtonStyle.Secondary);
  return { embeds: [e], components: [new ActionRowBuilder().addComponents(...Object.keys(TIPOS_TICKET).map(b))] };
}
const ticketsAbertosDe = (userId) => Object.entries(estado.tickets || {}).filter(([id, t]) => t.user === userId && guild.channels.cache.get(id));
async function abrirTicket(i, tipo, texto) {
  const tp = TIPOS_TICKET[tipo] || TIPOS_TICKET.outro;
  const abertos = ticketsAbertosDe(i.user.id);
  if (abertos.length >= 2) return i.editReply(`Você já tem ticket aberto: <#${abertos[0][0]}>. Continue por lá 💝`);
  const cat = (await canal("ticketsFechados"))?.parent;
  if (!cat) return i.editReply("Os tickets ainda estão sendo preparados. Tente de novo em instantes.");
  const membro = await guild.members.fetch(i.user.id);
  estado.ticketSeq = (estado.ticketSeq || 0) + 1;
  const num = String(estado.ticketSeq).padStart(4, "0");
  const nome = estado.sets?.[i.user.id]?.nome || membro.displayName.replace(/^\[[^\]]*\]\s*-\s*/, "");
  const perms = permissoes(guild, "equipe", Object.fromEntries(Object.entries(estado.cargos || {}).map(([k, id]) => [k, guild.roles.cache.get(id)])), false);
  perms.push({ id: i.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AddReactions] });
  const ch = await guild.channels.create({ name: `${tp.emoji}・${num}-${slug(nome) || "cliente"}`, parent: cat.id, topic: `Ticket ${num} · ${tp.nome} · ${nome}`, permissionOverwrites: perms });
  estado.tickets = { ...(estado.tickets || {}), [ch.id]: { user: i.user.id, tipo, num, nome, abertoEm: new Date().toISOString(), ultimo: Date.now(), assumido: "" } }; salvar();
  const acoes = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`tk:assumir:${ch.id}`).setLabel("Assumir").setEmoji("✋").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`tk:call:${ch.id}`).setLabel("Abrir call").setEmoji("🔊").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`tk:fechar:${ch.id}`).setLabel("Fechar ticket").setEmoji("🔒").setStyle(ButtonStyle.Danger));
  await ch.send(V.decorar({ content: `${membro} 💝`, embeds: [new EmbedBuilder().setColor(ROSA_RV).setTitle(`${tp.emoji} Ticket ${num} · ${tp.nome}`)
    .setDescription((texto ? `**${nome}** escreveu:\n> ${curto(texto, 1500).replace(/\n/g, "\n> ")}\n\n` : "") + "Obrigada por chamar! Alguém da equipe já vai te responder por aqui. Pode mandar fotos e prints. 🌸")
    .setFooter({ text: "Só você e a equipe da Karen veem este canal" })], components: [acoes] }));
  // ficha para a equipe (no #alertas, a cliente não vê)
  const set = estado.sets?.[i.user.id], tel = set?.tel || estado.vinculos?.[i.user.id];
  const linhas = [`${membro} abriu <#${ch.id}> · **${tp.nome}**`];
  if (tel) {
    linhas.push(`📱 ${C.fone(tel)}`);
    const h = PR.historicoClientes(painelRV.vendas).find((x) => C.chaveTel(x.whatsapp) === C.chaveTel(tel));
    if (h) linhas.push(`🛍️ ${h.compras} compra(s) no ano · ${C.brl(h.total)} · última ${C.dataBR(h.ultima)}`);
    if (set?.grupos?.length) linhas.push(`💳 Consórcio: ${set.grupos.join(", ")}`);
    const nv = S.nivel(gastoNoAno(tel)); if (nv.atual) linhas.push(`${nv.atual.emoji} Nível ${nv.atual.nome} · ${nv.pontos} pontos`);
  } else linhas.push("❔ Sem set (WhatsApp não ligado)");
  const mencoes = cargosDaEquipe();
  await enviar("alertas", { content: mencoes.map((id) => `<@&${id}>`).join(" "), allowedMentions: { roles: mencoes },
    embeds: [new EmbedBuilder().setColor(ROSA_RV).setTitle(`🎫 Ticket ${num} aberto`).setDescription(linhas.join("\n"))], components: tel ? [new ActionRowBuilder().addComponents(botaoFicha(i.user.id))] : [] });
  // Confirmação para a cliente (na tela e no privado)
  const confirma = new EmbedBuilder().setColor(VERDE).setTitle(`✅ Ticket ${num} aberto!`)
    .setDescription([`Recebemos sua mensagem sobre **${tp.nome}**. 💝`, "",
      "👩‍💼 **Em breve alguém da equipe da Karen vai te responder** por lá.",
      "🔔 Você será marcada quando respondermos — fique de olho nas notificações.",
      "📸 Enquanto isso, já pode mandar fotos e prints no ticket.",
      "🔊 Prefere conversar por voz? Toque em **Abrir call** dentro do ticket."].join("\n"));
  const irTicket = new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(`Ir para o ticket ${num}`).setEmoji("🎫").setURL(`https://discord.com/channels/${guild.id}/${ch.id}`));
  i.user.send(V.decorar({ embeds: [confirma], components: [irTicket] })).catch(() => {});
  return i.editReply({ content: "", embeds: [confirma], components: [irTicket] });
}
async function fecharTicket(chId, quem, motivo = "") {
  const t = estado.tickets?.[chId], ch = guild.channels.cache.get(chId);
  if (!t || !ch) { if (t) { delete estado.tickets[chId]; salvar(); } return; }
  const msgs = [];
  let antes;
  for (let n = 0; n < 10; n++) {
    const lote = await ch.messages.fetch({ limit: 100, ...(antes ? { before: antes } : {}) }).catch(() => null);
    if (!lote?.size) break;
    msgs.push(...lote.values()); antes = lote.last().id;
    if (lote.size < 100) break;
  }
  const html = CV.htmlConversa(msgs.reverse(), { ...t, tipoNome: TIPOS_TICKET[t.tipo]?.nome || t.tipo }, guild, quem, motivo);
  const zip = CV.zipar(`ticket-${t.num}.html`, html);
  const arquivo = () => [new AttachmentBuilder(zip, { name: `ticket-${t.num}.zip` })];
  await enviar("ticketsFechados", { embeds: [new EmbedBuilder().setColor(V.CORES.neutro).setTitle(`🗂️ Ticket ${t.num} · ${t.nome}`)
    .setDescription(`${TIPOS_TICKET[t.tipo]?.emoji || ""} ${TIPOS_TICKET[t.tipo]?.nome || t.tipo} · <@${t.user}>\nFechado por ${quem}${motivo ? ` (${motivo})` : ""}` + (t.assumido ? ` · atendido por ${t.assumido}` : "") +
      "\n📄 Baixe o .zip e abra o arquivo de dentro no navegador.")],
    files: arquivo() });
  if (t.callId) await guild.channels.cache.get(t.callId)?.delete("Ticket fechado").catch(() => {});
  const cliente = await client.users.fetch(t.user).catch(() => null);
  await cliente?.send({ content: `📄 **Cópia da conversa do seu ticket ${t.num}** — baixe, abra o .zip e toque no arquivo de dentro para ver no navegador, com as fotos. 💝`, files: arquivo() }).catch(() => {});
  delete estado.tickets[chId]; salvar();
  if (!/3 dias sem mensagens/.test(motivo)) await pedirAvaliacao(t).catch(() => {});
  await ch.delete(`Ticket fechado por ${quem}`).catch((e) => log("fechar ticket: " + e.message));
}
// Horário em que a equipe é cobrada por tickets sem resposta (HORARIO_ATENDIMENTO=8-20, seg. a sáb.).
const [H_INI, H_FIM] = String(process.env.HORARIO_ATENDIMENTO || "8-20").split("-").map(Number);
function noExpediente(h = C.agoraSP()) { return h.diaSemana !== 0 && h.hora >= H_INI && h.hora < H_FIM; }
async function cobrarResposta(id, t) {
  if (t.respondidoEm || t.assumido) return;
  const h = C.agoraSP();
  if (!noExpediente(h)) return;
  const inicioExpediente = Date.now() - ((h.hora - H_INI) * 60 + h.minuto) * 60000;
  const idade = Date.now() - Math.max(Date.parse(t.abertoEm), inicioExpediente);
  const nivel = idade > 60 * 60000 && !t.cobrado60 ? 60 : idade > 15 * 60000 && !t.cobrado15 ? 15 : 0;
  if (!nivel) return;
  t.cobrado15 = true; if (nivel === 60) t.cobrado60 = true; salvar();
  const mencoes = cargosDaEquipe();
  await enviar("alertas", { content: mencoes.map((x) => `<@&${x}>`).join(" "), allowedMentions: { roles: mencoes },
    embeds: [new EmbedBuilder().setColor(nivel === 60 ? VERMELHO : AMARELO)
      .setTitle(nivel === 60 ? `🚨 Ticket ${t.num} sem resposta há mais de 1 hora!` : `⏰ Ticket ${t.num} esperando resposta há 15 min`)
      .setDescription(`${TIPOS_TICKET[t.tipo]?.emoji || ""} ${TIPOS_TICKET[t.tipo]?.nome || t.tipo} · <@${t.user}> (${t.nome})\nAlguém assume? ✋`)],
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(`Ir para o ticket ${t.num}`).setURL(`https://discord.com/channels/${guild.id}/${id}`))] });
  log(`⏰ ticket ${t.num} sem resposta (${nivel} min)`);
}
async function revisarTickets() {
  for (const [id, t] of Object.entries(estado.tickets || {})) {
    if (!guild.channels.cache.get(id)) { delete estado.tickets[id]; salvar(); continue; }
    await cobrarResposta(id, t).catch((e) => log("cobrança de resposta: " + e.message));
    const parado = Date.now() - (t.ultimo || Date.parse(t.abertoEm));
    if (parado > 72 * 3600e3) await fecharTicket(id, "bot", "3 dias sem mensagens");
    else if (parado > 48 * 3600e3 && !t.avisado) {
      t.avisado = true; salvar();
      await guild.channels.cache.get(id).send(`<@${t.user}> Ainda precisa de ajuda? 💝 Se ninguém escrever aqui, este ticket fecha sozinho amanhã.`).catch(() => {});
    }
  }
}

// ---------------------------------------------------------------- central de botões (#comandos)
function conteudoCentral() {
  const e = new EmbedBuilder().setColor(COR).setTitle("💝 Central da Karen")
    .setDescription("Toque num botão: a resposta aparece **só para você** e some sozinha, sem encher o canal.\n" +
      "Para buscar um produto: `/produto` · uma cliente: `/cliente` · dar baixa no consórcio: `/consorcio pagou`.")
    .addFields(
      { name: "🛍️ Revendi", value: "Vendas de hoje e da semana, estoque, entregas, crediário, aniversários e clientes sumidas.", inline: true },
      { name: "🤝 Consórcio", value: "Resumo dos grupos e quem está em atraso.", inline: true })
    .setFooter({ text: temPainel() ? `Revendi lido em ${new Date(painelRV.atualizadoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}` : "Revendi ainda não lido" });
  const b = (id, label, emoji, estilo = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId("cen:" + id).setLabel(label).setEmoji(emoji).setStyle(estilo);
  return { embeds: [e], components: [
    new ActionRowBuilder().addComponents(b("hoje", "Vendas de hoje", "🛍️", ButtonStyle.Primary), b("semana", "Semana", "📈"), b("mes", "Mês", "📊"), b("crediario", "Crediário", "💳")),
    new ActionRowBuilder().addComponents(b("estoque", "Estoque", "📦"), b("entregas", "Entregas", "🚚"), b("aniv", "Aniversários", "🎂"), b("sumidas", "Sumidas", "💌")),
    new ActionRowBuilder().addComponents(b("grupos", "Consórcio", "🤝"), b("atrasados", "Atrasados", "⚠️"), b("posicao", "Posição da empresa", "📊", ButtonStyle.Primary), b("sync", "Atualizar Revendi", "🔄", ButtonStyle.Success)),
  ] };
}
async function centralFixa() {
  const c = await canal("comandos");
  if (!c) return;
  estado.central = estado.central || {};
  let msg = null;
  if (estado.central.msg) { try { msg = await c.messages.fetch(estado.central.msg); } catch {} }
  const conteudo = V.decorar(conteudoCentral());
  try {
    if (msg) await msg.edit(conteudo);
    else { msg = await c.send(conteudo); await msg.pin().catch(() => {}); estado.central.msg = msg.id; salvar(); }
  } catch (e) { log("central: " + e.message); }
}

async function rotinas() {
  const h = C.agoraSP();
  await limpezaDiaria(h).catch((e) => log("limpeza: " + e.message));
  if (estado.canais?.boasvindas) await painelFixo("boasvindas", conteudoBoasVindas()).catch(() => {});
  await guiasFixados().catch((e) => log("guias: " + e.message));
  await lembretesDeParcela(h).catch((e) => log("lembretes: " + e.message));
  await posVenda(h).catch((e) => log("pós-venda: " + e.message));
  if (estado.canais?.pagamentos) await painelFixo("pagamentos", conteudoPagamentosMes(), "", true).catch(() => {});
  if (estado.canais?.resgates) await painelFixo("resgates", conteudoResgatesPendentes(), "", true).catch(() => {});
  if (estado.canais?.abrirticket) await painelFixo("abrirticket", conteudoAbrirTicket()).catch(() => {});
  if (estado.canais?.comofunciona) await painelFixo("comofunciona", conteudoComoFunciona()).catch(() => {});
  if (estado.canais?.meuconsorcio) await painelFixo("meuconsorcio", conteudoMeuConsorcio()).catch(() => {});
  if (estado.vitrineVista !== painelRV.atualizadoEm) { estado.vitrineVista = painelRV.atualizadoEm; await atualizarVitrine().catch((e) => log("vitrine: " + e.message)); await postarChegadas().catch((e) => log("novidades: " + e.message)); }
  await rotinaNovidades(h).catch((e) => log("destaques: " + e.message));
  await revisarTickets().catch((e) => log("tickets: " + e.message));
  const meiaHora = h.data + h.hora + (C.agoraSP().minuto >= 30 ? "b" : "a");
  if (estado.setsRevisados !== meiaHora) { estado.setsRevisados = meiaHora; await revisarSets().catch((e) => log("sets: " + e.message)); }
  if (estado.mapaHora !== h.data + h.hora) { estado.mapaHora = h.data + h.hora; await gravarMapa().catch((e) => log("mapa: " + e.message)); }
  if (!estado.central?.msg || estado.central.lido !== painelRV.atualizadoEm) { await centralFixa(); if (estado.central) { estado.central.lido = painelRV.atualizadoEm; } }
  await rotinasRevendi(h);
  await painelHoje().catch((e) => log("painel hoje: " + e.message));
  atualizarStatus();
  if (h.hora >= 8 && h.hora < 21 && estado.resumoDia !== h.data) {
    estado.resumoDia = h.data; salvar();
    await resumoDoDia().catch((e) => log("resumo: " + e.message));
  }
  if (h.hora >= 9 && h.hora < 21) {
    if (h.dia === 1 && estado.relatorioMes !== h.ym) {
      estado.relatorioMes = h.ym; salvar();
      await relatorioMensal(C.somarMes(h.ym, -1)).catch((e) => log("relatório: " + e.message));
    }
    if (crediario.length && estado.crediarioDia !== h.data) {
      estado.crediarioDia = h.data; salvar();
      await cobrancasCrediario().catch((e) => log("crediário: " + e.message));
    }
    else await cobrancasCrediario(true).catch((e) => log("crediário (atualizar): " + e.message));
    if (h.diaSemana === 0 && estado.backupData !== h.data) {
      estado.backupData = h.data; salvar();
      await backupSemanal().catch((e) => log("backup: " + e.message));
    }
    for (const g of grupos.values()) {
      const recente = g.criadoEm && Date.now() - Date.parse(g.criadoEm) < 6 * 3600e3;
      const vencendo = C.parcelaVencendoEm(g, h.data);
      estado.lembreteMes = estado.lembreteMes || {}; estado.fimAviso = estado.fimAviso || {};
      if (vencendo && estado.lembreteMes[g.id] !== vencendo && !recente) {
        estado.lembreteMes[g.id] = vencendo; salvar();
        await lembreteVencimento(g, vencendo).catch((e) => log("lembrete: " + e.message));
      }
      if (C.situacao(g) !== "andamento") continue;
      const fim = C.fimDo(g);
      if ((h.ym === fim || h.ym === C.somarMes(fim, -1)) && estado.fimAviso[g.id] !== h.ym) {
        estado.fimAviso[g.id] = h.ym; salvar();
        await carregarRespostas(true).catch(() => {});
        await avisoFimDeGrupo(g, h.ym === fim).catch((e) => log("fim de grupo: " + e.message));
      }
      const venc = Number(g.vencimento) || 10;
      const novo = g.criadoEm && Date.now() - Date.parse(g.criadoEm) < 6 * 3600e3;
      if (h.dia > venc && estado.cobrancaMes[g.id] !== h.ym && !novo) {
        estado.cobrancaMes[g.id] = h.ym; salvar();
        await cobrancasDoMes(g).catch((e) => log("cobranças: " + e.message));
      }
    }
  }
}

/** Um ciclo por vez: dois juntos postavam a mesma venda duas vezes. `esperar`: roda de novo depois do que está em andamento. */
let cicloAtual = null;
async function ciclo(esperar = false) {
  if (cicloAtual && !esperar) return;
  while (cicloAtual) await cicloAtual;
  cicloAtual = umCiclo().finally(() => { cicloAtual = null; });
  return cicloAtual;
}
let gruposLidos = false;
async function umCiclo() {
  if (!guild || !db.firestoreConfigurado()) return;
  try {
    await carregarRespostas().catch((e) => log("respostas: " + e.message));
    if (await sincronizarRevendi((t) => (t.startsWith("⚠️") || t.includes("voltou") ? avisarLog(t) : log(t)))) crediarioLido = 0;
    await carregarCrediario().catch((e) => log("crediário: " + e.message));
    // Uma parte com erro não segura as outras (ex.: consórcio fora do ar não para as vendas).
    let erro = null;
    await verificarGrupos().then(() => { gruposLidos = true; }, (e) => { erro = e; });
    await verificarLeads().catch((e) => { erro = erro || e; });
    if (gruposLidos) await rotinas();
    if (erro) throw erro;
    ultimoCiclo = new Date().toISOString(); ultimoErro = "";
    // Sinal de vida para o painel (a cada ~10 min).
    if (!ciclo.sinal || Date.now() - ciclo.sinal > 9 * 60000) {
      ciclo.sinal = Date.now();
      await db.definir("botKaren", "status", { vistoEm: ultimoCiclo, discord: client.isReady(), servidorMontado: Boolean(estado.canais?.grupos), grupos: grupos.size, pc: PC, revendi: revendiAtivo() }).catch(() => {});
    }
  } catch (e) {
    if (ultimoErro !== e.message) await avisarLog("⚠️ Erro ao ler o painel: " + e.message);
    ultimoErro = e.message;
  }
}

/** /revendi sincronizar: espera o ciclo em andamento e lê o Revendi na hora. */
async function sincronizarAgora() {
  while (cicloAtual) await cicloAtual;
  forcarSincronizacao(); await ciclo(true);
}

// ---------------------------------------------------------------- baixa de parcela
async function darBaixa(grupoId, membroId, ym, desfazer = false) {
  let resultado = null;
  const g = await db.alterarConsorcio(grupoId, (membros, atual) => {
    const m = membros.find((x) => x.id === membroId);
    if (!m) throw new Error("membro não encontrado");
    const meses = C.mesesDo(atual);
    m.pagos = m.pagos || {};
    let alvo = ym;
    if (!alvo) alvo = C.resumoMembro(atual, m).atrasadas[0] || meses.find((x) => !m.pagos[x]);
    if (!alvo || !meses.includes(alvo)) throw new Error("não há parcela em aberto para esse membro");
    if (desfazer) { if (!m.pagos[alvo]) throw new Error("essa parcela não estava paga"); delete m.pagos[alvo]; }
    else { if (m.pagos[alvo]) throw new Error(`a parcela de ${C.rotuloMes(alvo, true)} já estava paga`); m.pagos[alvo] = C.agoraSP().data; }
    resultado = { nome: m.nome, ym: alvo };
    return membros;
  });
  grupos.set(g.id, g);
  const m = (g.membros || []).find((x) => x.id === membroId);
  return { g, m, ...resultado };
}

// ---------------------------------------------------------------- interações
async function autocompletar(i) {
  const foco = i.options.getFocused(true);
  const texto = String(foco.value || "").toLowerCase();
  let opcoes = [];
  // As sugestões trazem nomes de clientes e parcelas em aberto: só a equipe pode ver (o Discord as pede antes do comando).
  if (!(foco.name === "busca" ? ehAtendente(i) : ehFinanceiro(i))) return i.respond([]).catch(() => {});
  if (foco.name === "busca") {
    let lista = [];
    try { if (texto.length >= 2) lista = await buscarCatalogo(foco.value, 25); } catch {}
    return i.respond(lista.map((p) => ({ name: curto(`${p.codigo} · ${p.nome} · ${p.marca}`, 100), value: curto(p.codigo || p.nome, 100) }))).catch(() => {});
  }
  if (foco.name === "quem") {
    const vistos = new Set();
    const lista = [];
    for (const g of grupos.values()) for (const m of g.membros || []) { const k = C.chaveTel(m.whatsapp) || m.nome; if (!vistos.has(k)) { vistos.add(k); lista.push({ name: curto(`${m.nome} · consórcio`, 100), value: curto(k, 100) }); } }
    for (const c of clientesCrediario()) { const k = C.chaveTel(c.whatsapp) || c.cliente; if (!vistos.has(k)) { vistos.add(k); lista.push({ name: curto(`${c.cliente} · crediário`, 100), value: curto(k, 100) }); } }
    for (const c of painelRV.clientes) { const k = C.chaveTel(c.whatsapp) || c.nome; if (!vistos.has(k)) { vistos.add(k); lista.push({ name: curto(`${c.nome} · Revendi`, 100), value: curto(k, 100) }); } }
    opcoes = lista.filter((o) => o.name.toLowerCase().includes(texto) || o.value.includes(texto.replace(/\D/g, "") || "§"));
  } else if (foco.name === "grupo") {
    opcoes = C.ordenarGrupos([...grupos.values()]).map((g) => ({ name: curto(`${g.codigo} · ${C.brl(g.valorParcela)} · ${C.ROTULO[C.situacao(g)]}`, 100), value: g.id }));
  } else {
    const g = grupoPorCodigo(i.options.getString("grupo"));
    if (foco.name === "interessado") opcoes = interessados().map((p) => ({ name: curto(`${p.nome} · ${p.tipo}`, 100), value: p.tel }));
    if (g && foco.name === "membro") opcoes = (g.membros || []).map((m) => ({ name: curto(m.nome, 100), value: m.id }));
    if (g && foco.name === "mes") {
      const m = (g.membros || []).find((x) => x.id === i.options.getString("membro"));
      const meses = C.mesesDo(g);
      const lista = i.options.getSubcommand() === "desfazer" ? meses.filter((x) => m?.pagos?.[x]) : meses.filter((x) => !m?.pagos?.[x]);
      opcoes = lista.map((x) => ({ name: C.rotuloMes(x, true), value: x }));
    }
  }
  await i.respond(opcoes.filter((o) => o.name.toLowerCase().includes(texto)).slice(0, 25)).catch(() => {});
}

function embedMembro(g, m) {
  const x = C.resumoMembro(g, m);
  const grade = C.mesesDo(g).map((ym) => `${m.pagos?.[ym] ? "✅" : x.atrasadas.includes(ym) ? "⚠️" : "▫️"} ${C.rotuloMes(ym)}`).join("  ");
  return new EmbedBuilder().setColor(x.atrasadas.length ? VERMELHO : VERDE).setTitle(`${m.nome} · ${g.codigo}`)
    .setDescription(`${grade}\n\n**${x.pagas} de ${x.total}** pagas` + (x.atrasadas.length ? ` · ⚠️ ${x.atrasadas.length} atrasada(s): ${C.brl(x.atrasadas.length * g.valorParcela)}` : "") +
      `\nPrêmio: ${C.brl(g.premio)}` + (m.resgatadoEm ? ` · 🎁 resgatou em ${C.dataBR(m.resgatadoEm)}` : "") + (m.whatsapp ? `\nWhatsApp: ${C.fone(m.whatsapp)}` : ""));
}

// /servidor montar apaga tudo: só roda em servidor ainda não montado, ou com PERMITIR_MONTAR=sim no .env do PC.
const servidorProtegido = () => String(process.env.PERMITIR_MONTAR || "").toLowerCase() !== "sim" &&
  (Boolean(estado.canais?.grupos) || guild.roles.cache.some((r) => r.name === "👑 Karen"));
const MSG_PROTEGIDO = "🔒 O servidor já está montado e este comando apagaria **todos** os canais e cargos, então ele está bloqueado. Canais novos são criados sozinhos.\nPara montar do zero mesmo assim: `PERMITIR_MONTAR=sim` no .env do PC (atalho Editar variaveis) e Reiniciar.";
async function comando(i) {
  const nome = i.commandName;
  if (nome === "ajuda") {
    return i.reply({ ...EFEMERA, content: [
      "**Bot da Karen** 💝 — tudo o que ele faz vem do painel (italoinfotec.com.br/sistema.html) e volta para ele.",
      "• **#grupos**: um tópico por grupo, atualizado sozinho. Menu para dar baixa na parcela.",
      "• **#cobrancas**: no dia seguinte ao vencimento, quem falta pagar, com cobrança pronta no WhatsApp.",
      "• **#renovacoes / #banco-de-reserva**: respostas dos formulários do site na hora.",
      "• **#pedidos-da-loja / #sacola-misteriosa / #roleta**: o que chega pela loja do site.",
      "• **#comprovantes**: cole o print do Pix e escolha de quem é — o bot dá baixa e prepara o recibo.",
      "• **#resumo-do-dia**: todo dia às 8h; no dia 1, o relatório do mês anterior.",
      "• Lembrete 2 dias antes do vencimento, aviso de fim de grupo, lançamento do resgate no Revendi e backup aos domingos.",
      "• **🛍️ REVENDI**: #vendas (cada venda nova), #crediario (9h), #entregas e #estoque (painéis que se atualizam), #aniversarios (8h), #clientes-sumidas (segunda), #desempenho (segunda e dia 1).",
      "Novidades: `/anunciar` (promoção/aviso com imagem). Catálogo: `/produto <código ou nome>` (foto, preço sugerido e estoque). Revendi: `/revendi vendas`, `/revendi entregas`, `/revendi estoque`, `/revendi aniversarios`, `/revendi sumidas`, `/revendi sincronizar`, `/cliente`.",
      "Comandos: `/consorcio resumo`, `/consorcio atrasados`, `/consorcio pagou`, `/consorcio desfazer`, `/consorcio membro`, `/consorcio novo-grupo`, `/consorcio adicionar`, `/consorcio links`, `/consorcio atualizar`, `/loja pedidos`.",
    ].join("\n") });
  }
  if (nome === "minhas-parcelas") {
    const tel = C.soNumeros(estado.vinculos?.[i.user.id]);
    if (!tel) return i.reply({ ...EFEMERA, content: "Seu Discord ainda não está ligado ao seu WhatsApp. Peça para a Karen fazer isso. 💝" });
    const meus = [...grupos.values()].flatMap((g) => (g.membros || []).filter((m) => C.soNumeros(m.whatsapp).endsWith(tel.slice(-11))).map((m) => ({ g, m })));
    if (!meus.length) return i.reply({ ...EFEMERA, content: "Não encontrei consórcio no seu número. Fale com a Karen. 💝" });
    return i.reply({ ...EFEMERA, embeds: meus.slice(0, 10).map(({ g, m }) => embedMembro(g, m)) });
  }
  if (nome === "convite") {
    if (!estado.convite) await garantirConvite().catch(() => {});
    return i.reply({ ...EFEMERA, content: estado.convite ? `💌 Convite do Discord da Karen: **${urlConvite()}**\nPelo site: **italoinfotec.com.br/karen/discord**` : "O convite ainda não foi criado. Tente de novo em instantes." });
  }
  if (nome === "resposta") {
    const m = await guild.members.fetch(i.user.id).catch(() => null);
    if (!ehDaEquipe(m) && !ehEquipe(i)) return i.reply({ ...EFEMERA, content: "Só a equipe usa respostas prontas." });
    const r = RESPOSTAS_PRONTAS.find((x) => x.id === i.options.getString("texto"));
    const t = estado.tickets?.[i.channelId];
    if (t && !t.respondidoEm && t.user !== i.user.id) { t.respondidoEm = Date.now(); salvar(); }
    return i.reply(V.decorar({ embeds: [new EmbedBuilder().setColor(ROSA_RV).setAuthor({ name: m?.displayName || i.user.username, iconURL: i.user.displayAvatarURL() })
      .setDescription(r.texto.replace(/\{cliente\}/g, t ? `<@${t.user}>` : ""))], allowedMentions: { users: t ? [t.user] : [] } }));
  }
  const subcomando = i.options.getSubcommand(false);
  const nivel = nome === "servidor" || nome === "anunciar" || subcomando === "novo-grupo" ? "lideranca"
    : nome === "produto" || nome === "loja" || (nome === "revendi" && ["entregas", "estoque", "aniversarios", "sumidas"].includes(subcomando)) ? "atendente" : "financeiro";
  if (nivel === "lideranca" && !ehEquipe(i)) return i.reply({ ...EFEMERA, content: "Esse comando é só para a Karen e Admin." });
  if (nivel === "financeiro" && !ehFinanceiro(i)) return i.reply({ ...EFEMERA, content: "Esse comando é só para a Karen, Admin e 💰 Financeiro." });
  if (nivel === "atendente" && !ehAtendente(i)) return i.reply({ ...EFEMERA, content: "Esse comando é só para a equipe da Karen." });

  if (nome === "servidor") {
    const sub = i.options.getSubcommand();
    if (sub === "trocar-pc") {
      await i.deferReply(EFEMERA);
      const r = await passarParaOutroPC(i.user.username);
      return i.editReply(r);
    }
    if (sub === "montar") {
      if (servidorProtegido()) return i.reply({ ...EFEMERA, content: MSG_PROTEGIDO });
      const linha = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("srv:montar").setLabel("Sim, apagar tudo e montar").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId("srv:cancelar").setLabel("Cancelar").setStyle(ButtonStyle.Secondary));
      return i.reply({ ...EFEMERA, content: "⚠️ Isso **apaga todos os canais e cargos** deste servidor e cria a estrutura da Karen. Não dá para desfazer. Continuar?", components: [linha] });
    }
    if (sub === "clientes") {
      const abrir = i.options.getString("acao") === "abrir";
      await i.deferReply(EFEMERA);
      await alternarAreaClientes(guild, estado, abrir);
      estado.clientesAbertos = abrir; salvar();
      return i.editReply(abrir ? "🌸 Área das Clientes visível para quem tiver o cargo Cliente ou Consorciada." : "🔒 Área das Clientes escondida.");
    }
    if (sub === "acesso") {
      const ch = guild.channels.cache.get(i.options.getChannel("canal").id);
      const para = i.options.getString("para");
      if (!ch || ch.isThread?.()) return i.reply({ ...EFEMERA, content: "Escolha um canal, call ou categoria." });
      if (Object.values(estado.canais || {}).includes(ch.id)) return i.reply({ ...EFEMERA, content: "Esse canal é do bot e já tem o acesso certo. Use isso para canais e calls criados à mão." });
      const cargos = Object.fromEntries(Object.entries(estado.cargos || {}).map(([k, id]) => [k, guild.roles.cache.get(id)]));
      const voz = ch.isVoiceBased?.();
      const acesso = para === "clientes" ? (voz ? "voz" : "conversa") : para === "consorciadas" ? "consorciadas" : "publico";
      const perms = permissoes(guild, para === "equipe" ? "equipe" : "clientes", cargos, true, { acesso });
      if (para === "publico" && voz) perms[0] = { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak] };
      if (para === "consorciadas" && voz) perms[perms.length - 1] = { id: cargos.consorciada.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak, PermissionFlagsBits.Stream, PermissionFlagsBits.UseVAD] };
      await ch.permissionOverwrites.set(perms);
      estado.acessos = { ...(estado.acessos || {}), [ch.id]: para }; salvar();
      const rot = { equipe: "🔒 só a equipe", clientes: "🌸 clientes e consorciadas", consorciadas: "💳 só consorciadas", publico: "🌍 qualquer pessoa" }[para];
      await gravarMapa().catch(() => {});
      return i.reply({ ...EFEMERA, content: `${voz ? "🔊" : "#"} **${ch.name}** agora: ${rot}.` + (para !== "equipe" && !estado.clientesAbertos ? "\n⚠️ A área das clientes está fechada: use `/servidor clientes abrir` quando quiser receber clientes." : "") });
    }
    if (sub === "mapa") {
      await i.deferReply(EFEMERA);
      const mapa = await gravarMapa();
      const ic = (q) => q.startsWith("todos") ? "🌍" : q.startsWith("clientes") ? "🌸" : q.startsWith("só consorciadas") ? "💳" : "🔒";
      const embeds = mapa.slice(0, 10).map((b) => new EmbedBuilder().setColor(COR).setTitle(curto(b.categoria, 250))
        .setDescription(curto(b.canais.map((c) => `${ic(c.quemVe)} ${c.tipo === "call" ? "🔊" : "#"} ${c.nome} · ${c.quemVe}${c.doBot ? "" : " · *criado à mão*"}`).join("\n") || "(vazia)", 4000)));
      embeds[0]?.setFooter({ text: "🌍 qualquer pessoa · 🌸 clientes · 💳 consorciadas · 🔒 só equipe (Karen/Admin)" });
      return i.editReply({ embeds });
    }
    if (sub === "vincular") {
      const u = i.options.getUser("pessoa");
      const tel = C.soNumeros(i.options.getString("whatsapp"));
      if (tel.length < 10) return i.reply({ ...EFEMERA, content: "WhatsApp inválido." });
      const rv = S.acharNoRevendi(painelRV.clientes, tel, "");
      await i.deferReply(EFEMERA);
      const r = await aprovarSet(u.id, rv?.nome || estado.sets?.[u.id]?.nome || u.username, tel, i.user.username);
      return i.editReply(`Ligado: ${u} ↔ ${C.fone(tel)} → **${r?.nick || "-"}**` + (rv ? ` (Revendi: ${rv.nome})` : " (não está no Revendi)") + (r?.cods?.length ? ` · grupos ${r.cods.join(", ")}` : "") + ". Pode usar /minhas-parcelas.");
    }
  }

  if (nome === "cliente") {
    const q = String(i.options.getString("quem") || "").trim();
    const tel = C.chaveTel(q);
    const bate = (nomeX, w) => (tel.length >= 8 && C.chaveTel(w) === tel) || String(nomeX || "").toLowerCase() === q.toLowerCase();
    const consorcios = [...grupos.values()].flatMap((g) => (g.membros || []).filter((m) => bate(m.nome, m.whatsapp)).map((m) => ({ g, m })));
    const cred = clientesCrediario().find((c) => bate(c.cliente, c.whatsapp));
    const rvCli = painelRV.clientes.find((c) => bate(c.nome, c.whatsapp));
    const rvHist = PR.historicoClientes(painelRV.vendas).find((h) => bate(h.cliente, h.whatsapp));
    if (!consorcios.length && !cred && !rvCli && !rvHist) return i.reply({ ...EFEMERA, content: "Não encontrei essa cliente no consórcio, no crediário nem no Revendi." });
    const embeds = [];
    if (rvCli || rvHist) {
      const nomeC = rvCli?.nome || rvHist.cliente;
      const ultimas = painelRV.vendas.filter((v) => bate(v.cliente, v.whatsapp)).slice(0, 5);
      const e = new EmbedBuilder().setColor(ROSA_RV).setTitle(`🛍️ ${nomeC} · Revendi`).setDescription([
        rvHist ? `**${rvHist.compras}** compra(s) no último ano · **${C.brl(rvHist.total)}** · última em ${C.dataBR(rvHist.ultima)} (${PR.diasEntre(rvHist.ultima, CR.hojeISO())} dias)` : "Sem compras no último ano.",
        rvHist?.marcaFavorita ? `💖 Marca favorita: ${rvHist.marcaFavorita}` : "",
        rvCli?.aniversario ? `🎂 Aniversário: ${rvCli.aniversario.slice(3)}/${rvCli.aniversario.slice(0, 2)}` : "",
        rvCli?.etiquetas?.length ? `🏷️ ${rvCli.etiquetas.join(" · ")}` : "",
        (rvCli?.whatsapp || rvHist?.whatsapp) ? `📱 ${C.fone(rvCli?.whatsapp || rvHist?.whatsapp)}` : "",
      ].filter(Boolean).join("\n"));
      if (ultimas.length) e.addFields({ name: "Últimas compras", value: curto(ultimas.map((v) => `• ${C.dataBR(v.data)} · ${C.brl(v.valor)} · ${PR.ROTULO_PAG[PR.situacaoPagamento(v)]}` +
        (v.itens?.length ? ` · ${curto(v.itens.map((it) => it.nome).join(", "), 90)}` : "")).join("\n"), 1024) });
      embeds.push(e);
    }
    embeds.push(...consorcios.slice(0, 7).map(({ g, m }) => embedMembro(g, m)));
    if (cred) embeds.push(new EmbedBuilder().setColor(cred.atrasadas.length ? VERMELHO : ROXO).setTitle(`💳 ${cred.cliente} · crediário (Revendi)`)
      .setDescription(cred.abertas.length ? curto(cred.abertas.map((p) => `${CR.atrasada(p) ? "⚠️" : CR.venceHoje(p) ? "📅" : "▫️"} ${C.dataBR(p.vencimento)} · ${p.numero}/${p.total} · ${C.brl(p.valor)}${p.venda ? " · venda " + p.venda : ""}`).join("\n"), 4000) + `\n\n**Em aberto:** ${C.brl(cred.devendo)}` + (cred.emAtraso ? ` · **em atraso:** ${C.brl(cred.emAtraso)}` : "")
        : "Nada em aberto no crediário. 🎉"));
    const zap = (cred?.whatsapp || consorcios[0]?.m.whatsapp || rvCli?.whatsapp);
    const comp = cred?.abertas.length && zap ? [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`crdc:${curto(C.chaveTel(zap), 60)}`).setLabel("Cobrar crediário").setEmoji("📲").setStyle(ButtonStyle.Primary))] : [];
    return i.reply({ ...EFEMERA, embeds: embeds.slice(0, 10), components: comp });
  }
  if (nome === "anunciar") {
    const img = i.options.getAttachment("imagem");
    const avisar = i.options.getBoolean("avisar_clientes");
    const e = new EmbedBuilder().setColor(ROSA_RV).setTitle(i.options.getString("titulo"))
      .setDescription(i.options.getString("mensagem").replace(/\\n/g, "\n") + "\n\nGostou? Abra um 🎫 ticket ou veja a 🛍️ pronta-entrega 💝");
    await i.deferReply(EFEMERA);
    const files = [];
    if (img && /^image\//.test(img.contentType || "")) {
      try {
        const buf = Buffer.from(await (await fetch(img.url, { signal: AbortSignal.timeout(20000) })).arrayBuffer());
        const ext = (img.name.match(/\.(png|jpe?g|gif|webp)$/i)?.[1] || "png").toLowerCase();
        files.push(new AttachmentBuilder(buf, { name: "anuncio." + ext })); e.setImage("attachment://anuncio." + ext);
      } catch (err) { log("imagem do anúncio: " + err.message); }
    }
    const cargos = [estado.cargos?.cliente, estado.cargos?.consorciada, ...Object.values(estado.cargosGrupo || {})].filter(Boolean);
    const msg = await enviar("novidades", { content: avisar ? [estado.cargos?.cliente, estado.cargos?.consorciada].filter(Boolean).map((id) => `<@&${id}>`).join(" ") : "", allowedMentions: { roles: avisar ? cargos : [] }, embeds: [e], files });
    return i.editReply(msg ? `✅ Anúncio postado em <#${estado.canais?.novidades}>.` : "⚠️ Não consegui postar.");
  }
  if (nome === "produto") {
    await i.deferReply(EFEMERA);
    let lista;
    try { lista = await buscarCatalogo(i.options.getString("busca"), 5); }
    catch (e) { return i.editReply("⚠️ Não consegui consultar o catálogo: " + e.message); }
    if (!lista.length) return i.editReply("Nada encontrado no catálogo de O Boticário, Eudora, Quem Disse Berenice e O.U.i.");
    const embeds = lista.slice(0, lista[0].codigo === C.soNumeros(i.options.getString("busca")) ? 1 : 5).map((p, n) => {
      const est = painelRV.produtos.find((x) => (p.codigo && x.codigo === p.codigo) || x.nome.toLowerCase() === p.nome.toLowerCase());
      const e = new EmbedBuilder().setColor(ROSA_RV).setTitle(curto(p.nome, 250))
        .addFields({ name: "Código", value: p.codigo || "—", inline: true }, { name: "Marca", value: p.marca || "—", inline: true },
          { name: "Preço sugerido", value: p.preco ? C.brl(p.preco) : "—", inline: true },
          { name: "No estoque da Karen", value: est ? (est.unidades > 0 ? `✅ ${est.unidades} un · ${C.brl(est.preco)}` + (est.validade ? ` · validade ${C.dataBR(est.validade)}` : "") : "❌ esgotado") : "Não cadastrado" });
      if (p.descricao && n === 0) e.setDescription(curto(p.descricao, 600));
      if (/^https:\/\//.test(p.foto)) n === 0 ? e.setImage(p.foto) : e.setThumbnail(p.fotoPequena);
      return e;
    });
    return i.editReply({ embeds });
  }
  if (nome === "revendi") {
    const sub = i.options.getSubcommand();
    if (sub === "meta") {
      const v = Math.round(i.options.getNumber("valor") * 100) / 100, ym = C.mesAtual();
      estado.metas = { ...(estado.metas || {}), [ym]: v }; salvar();
      await painelHoje().catch(() => {});
      return i.reply({ ...EFEMERA, content: v ? `🎯 Meta de ${C.rotuloMes(ym, true)}: **${C.brl(v)}**. Acompanhe em <#${estado.canais?.hoje}>.` : "Meta do mês removida." });
    }
    if (sub === "sincronizar") {
      if (!revendiAtivo()) return i.reply({ ...EFEMERA, content: "Este PC não tem o login do Revendi (REVENDI_EMAIL/SENHA no .env). Se o outro PC tiver, ele lê sozinho a cada 30 min." });
      await i.deferReply(EFEMERA);
      await sincronizarAgora();
      const st = estadoRevendi();
      return i.editReply(st.ultimoErro ? `⚠️ ${st.ultimoErro}` : `✅ Revendi lido agora: ${painelRV.vendas.length} vendas, ${painelRV.clientes.length} clientes, ${painelRV.produtos.length} produtos, ${crediario.length} parcelas.`);
    }
    if (!temPainel()) return i.reply({ ...EFEMERA, content: "Ainda não li o Revendi. Confira REVENDI_ATIVO no .env do PC e use /revendi sincronizar." });
    const hoje = CR.hojeISO();
    if (sub === "vendas") {
      const p = i.options.getString("periodo");
      const ini = p === "mes" ? hoje.slice(0, 8) + "01" : PR.somarDias(hoje, -Math.max(0, Number(p) - 1));
      await i.deferReply(EFEMERA);
      const dias = PR.diasEntre(ini, hoje) + 1;
      const rel = await relatorioDesempenho(`🛍️ Vendas ${p === "0" ? "de hoje" : p === "mes" ? "do mês" : `dos últimos ${p} dias`}`, ini, hoje, PR.somarDias(ini, -dias), PR.somarDias(ini, -1));
      const e = rel.embeds[0];
      const lista = painelRV.vendas.filter((v) => v.data >= ini && v.data <= hoje).slice(0, 15);
      if (lista.length) e.addFields({ name: "Vendas", value: curto(lista.map((v) => `• ${C.dataBR(v.data).slice(0, 5)} · ${curto(v.cliente, 30)} · ${C.brl(v.valor)} · ${PR.ROTULO_PAG[PR.situacaoPagamento(v)]}`).join("\n"), 1024) });
      return i.editReply(rel);
    }
    if (sub === "posicao") return i.reply({ ...EFEMERA, ...V.decorar(conteudoPosicao(periodoPosicao(i.options.getString("periodo"))?.[0])) });
    if (sub === "analise") return i.reply({ ...EFEMERA, ...V.decorar({ embeds: [embedAnalise()] }) });
    if (sub === "consorcio") return i.reply({ ...EFEMERA, embeds: [embedConferir()] });
    if (sub === "entregas") { await i.deferReply(EFEMERA); await painelEntregas(); return i.editReply({ content: `Painel atualizado em <#${estado.canais?.rvEntregas}>.` }); }
    if (sub === "estoque") { estado.rvFixos = { ...(estado.rvFixos || {}), rvEstoque: { ...(estado.rvFixos?.rvEstoque || {}), marca: "" } }; await i.deferReply(EFEMERA); await painelEstoque(); return i.editReply({ content: `Painel atualizado em <#${estado.canais?.rvEstoque}>.` }); }
    if (sub === "aniversarios") return i.reply({ ...EFEMERA, embeds: [embedAniv30()] });
    if (sub === "sumidas") { await i.deferReply(EFEMERA); await reativacaoSemanal(); return i.editReply(`Lista enviada em <#${estado.canais?.rvReativar}>.`); }
  }
  if (nome === "loja") {
    await i.deferReply(EFEMERA);
    const leads = (await db.leadsDesde(new Date(Date.now() - 7 * 864e5).toISOString(), 300)).filter((l) => l.origem === "black-friday-pedido");
    if (!leads.length) return i.editReply("Nenhum pedido na loja nos últimos 7 dias.");
    const linhas = leads.reverse().slice(0, 25).map((l) => `• ${l.pagoEm ? "✅" : l.canceladoEm ? "❌" : "⏳"} **${curto(l.nome, 40)}** · ${l.equipamento || ""} · ${curto((C.semMarcas(l.detalhe).match(/Total no Pix ([^.]+)/) || [])[1] || "", 20)}`);
    return i.editReply({ embeds: [new EmbedBuilder().setColor(COR).setTitle("🛒 Pedidos da loja · 7 dias").setDescription(linhas.join("\n")).setFooter({ text: "✅ pago · ⏳ aguardando Pix · ❌ cancelado" })] });
  }

  // /consorcio
  const sub = i.options.getSubcommand();
  if (sub === "novo-grupo") {
    const proximo = "G" + (Math.max(0, ...[...grupos.values()].map((x) => Number(String(x.codigo).replace(/\D/g, "")) || 0)) + 1);
    const p = C.somarMes(C.mesAtual(), 1).split("-");
    const campo = (id, rotulo, valor, dica) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(id).setLabel(rotulo).setStyle(TextInputStyle.Short).setRequired(true).setValue(valor).setPlaceholder(dica));
    const modal = new ModalBuilder().setCustomId("ng").setTitle("Novo grupo do consórcio").addComponents(
      campo("codigo", "Código do grupo", proximo, "G6"), campo("valor", "Mensalidade (R$)", "50,00", "50,00"),
      campo("parcelas", "Número de parcelas", "10", "10"), campo("inicio", "Mês de início (MM/AAAA)", `${p[1]}/${p[0]}`, "01/2027"),
      campo("vencimento", "Dia do vencimento", "10", "10"));
    return i.showModal(modal);
  }
  if (sub === "adicionar") {
    await i.deferReply(EFEMERA);
    const alvo = grupoPorCodigo(i.options.getString("grupo"));
    if (!alvo) return i.editReply("Grupo não encontrado.");
    const tel = i.options.getString("interessado");
    const p = tel ? interessados().find((x) => x.tel === tel) : null;
    const nome = String(i.options.getString("nome") || p?.nome || "").trim();
    let whats = C.soNumeros(i.options.getString("whatsapp") || p?.whatsapp || "");
    if (whats.length === 10 || whats.length === 11) whats = "55" + whats;
    if (nome.length < 2) return i.editReply("Escolha alguém da lista ou informe o nome.");
    if (whats && !/^55\d{10,11}$/.test(whats)) return i.editReply("WhatsApp inválido. Use DDD + número.");
    const g = await db.alterarConsorcio(alvo.id, (membros) => {
      if (whats && membros.some((m) => C.chaveTel(m.whatsapp) === C.chaveTel(whats))) throw new Error(`${nome} já está no ${alvo.codigo}`);
      membros.push({ id: "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), nome, whatsapp: whats, obs: p ? "Veio do " + (p.tipo.startsWith("reserva") ? "banco de reserva" : "formulário de renovação") : "", pagos: {}, entrouEm: C.agoraSP().data });
      return membros;
    });
    grupos.set(g.id, g);
    await publicarGrupos();
    return i.editReply(`✅ **${nome}** entrou no **${g.codigo}** (${(g.membros || []).length}${g.vagas ? "/" + g.vagas : ""} membros).`);
  }
  if (sub === "atualizar") {
    await i.deferReply(EFEMERA);
    estado.versoes = {};
    await verificarGrupos();
    return i.editReply(`🔄 Atualizei ${grupos.size} grupo(s) e as cobranças com o que está no painel agora.`);
  }
  if (sub === "links") {
    const ativos = C.ordenarGrupos([...grupos.values()]).filter((g) => C.situacao(g) !== "formando");
    return i.reply({ ...EFEMERA, content: "**Renovação** (cada link já abre com o grupo):\n" + ativos.map((g) => `• ${g.codigo}: <${C.URL_RENOVACAO}?g=${g.codigo}>`).join("\n") + `\n\n**Banco de reserva:** <${C.URL_RESERVA}>` });
  }
  const g = i.options.getString("grupo") ? grupoPorCodigo(i.options.getString("grupo")) : null;
  if (i.options.getString("grupo") && !g) return i.reply({ ...EFEMERA, content: "Grupo não encontrado." });
  if (sub === "resumo") {
    const lista = g ? [g] : C.ordenarGrupos([...grupos.values()]).filter((x) => C.situacao(x) !== "encerrado");
    if (!lista.length) return i.reply({ ...EFEMERA, content: "Nenhum grupo cadastrado no painel." });
    return i.reply({ ...EFEMERA, embeds: lista.slice(0, 10).map(embedGrupo) });
  }
  if (sub === "atrasados") {
    const linhas = C.devedores(g ? [g] : [...grupos.values()]).map(({ g: x, m, r }) => `• **${x.codigo}**${C.situacao(x) === "encerrado" ? " (encerrado)" : ""} · ${m.nome} · ${r.atrasadas.map((ym) => C.rotuloMes(ym)).join(", ")} · ${C.brl(r.atrasadas.length * x.valorParcela)}`);
    return i.reply({ ...EFEMERA, content: linhas.length ? curto("**Parcelas atrasadas**\n" + linhas.join("\n"), 1990) : "🎉 Ninguém em atraso." });
  }
  const m = g && (g.membros || []).find((x) => x.id === i.options.getString("membro") || String(x.nome).toLowerCase() === String(i.options.getString("membro")).toLowerCase());
  if (!m) return i.reply({ ...EFEMERA, content: "Membro não encontrado nesse grupo." });
  if (sub === "membro") {
    const extra = m.whatsapp ? [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`m:cob:${g.id}:${m.id}`).setLabel("Cobrar").setEmoji("📲").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`m:ren:${g.id}:${m.id}`).setLabel("Renovação").setEmoji("🔁").setStyle(ButtonStyle.Secondary))] : [];
    return i.reply({ ...EFEMERA, embeds: [embedMembro(g, m)], components: extra });
  }
  if (sub === "pagou" || sub === "desfazer") {
    await i.deferReply(EFEMERA);
    const r = await darBaixa(g.id, m.id, i.options.getString("mes") || "", sub === "desfazer");
    return i.editReply(respostaBaixa(r, sub === "desfazer"));
  }
}

function respostaBaixa(r, desfazer) {
  const x = C.resumoMembro(r.g, r.m);
  const recibo = !desfazer && r.m.whatsapp ? C.linkWhats(r.m.whatsapp, C.mensagemRecibo(r.g, r.m, r.ym)) : "";
  return { content: desfazer ? `↩️ Desmarquei ${C.rotuloMes(r.ym, true)} de **${r.nome}** (${r.g.codigo}). Agora ${x.pagas}/${x.total}.`
    : `✅ Baixa: **${r.nome}** · ${r.g.codigo} · ${C.rotuloMes(r.ym, true)}. Agora ${x.pagas}/${x.total} pagas.` + (recibo ? `\n${linhaLink("📲 Mandar recibo no WhatsApp", recibo)}` : "") };
}

// ---------------------------------------------------------------- set das clientes: cargos por grupo e apelido
const ymAgora = () => C.agoraSP().ym;
/** Cargo de cada grupo em vigência (cria se faltar; apaga o dos grupos que terminaram). */
async function cargosDosGrupos() {
  estado.cargosGrupo = estado.cargosGrupo || {};
  const vigentes = new Set(C.ordenarGrupos([...grupos.values()]).filter((g) => C.situacao(g) !== "encerrado").map((g) => String(g.codigo).toUpperCase()));
  for (const cod of vigentes) {
    if (estado.cargosGrupo[cod] && guild.roles.cache.get(estado.cargosGrupo[cod])) continue;
    const r = guild.roles.cache.find((x) => x.name === `💳 ${cod}`) ||
      await guild.roles.create({ name: `💳 ${cod}`, colors: { primaryColor: V.CORES.atencao }, hoist: true, mentionable: false, reason: "Grupo do consórcio" }).catch((e) => { log(`cargo ${cod}: ${e.message}`); return null; });
    if (r) { estado.cargosGrupo[cod] = r.id; log(`cargo do grupo criado: ${r.name}`); }
  }
  for (const [cod, id] of Object.entries(estado.cargosGrupo)) {
    if (vigentes.has(cod)) continue;
    await guild.roles.cache.get(id)?.delete("Grupo do consórcio terminou").catch(() => {});
    delete estado.cargosGrupo[cod]; log(`cargo do grupo removido (terminou): ${cod}`);
  }
  salvar();
}
/** Grupos em vigência da pessoa: painel do consórcio + etiquetas do Revendi. */
function gruposDaPessoa(tel) {
  const rv = S.acharNoRevendi(painelRV.clientes, tel, "");
  const cods = new Set([...S.gruposDoTelefone([...grupos.values()], tel), ...S.gruposDasEtiquetas(rv?.etiquetas, ymAgora())]);
  return [...cods].filter((c) => estado.cargosGrupo?.[c]).sort((a, b) => (Number(a.replace(/\D/g, "")) || 0) - (Number(b.replace(/\D/g, "")) || 0));
}
/** Acerta cargos (Cliente, Consorciada, G1, G3…) e apelido "[G3] - Nome" / "[CLIENTE] - Nome" de quem tem set. */
async function aplicarSet(userId) {
  const set = estado.sets?.[userId];
  if (!set) return null;
  const membro = await guild.members.fetch(userId).catch(() => null);
  if (!membro) return null;
  const cods = gruposDaPessoa(set.tel);
  const nv = temPainel() ? S.nivel(gastoNoAno(set.tel)).atual : null;
  const querer = new Set([estado.cargos?.cliente, ...(cods.length ? [estado.cargos?.consorciada] : []), ...cods.map((c) => estado.cargosGrupo[c]),
    ...(nv ? [estado.cargosNivel?.[nv.chave]] : [])].filter(Boolean));
  const gerenciados = new Set([estado.cargos?.consorciada, ...Object.values(estado.cargosGrupo || {}), ...(temPainel() ? Object.values(estado.cargosNivel || {}) : [])].filter(Boolean));
  const add = [...querer].filter((id) => !membro.roles.cache.has(id));
  const tirar = [...gerenciados].filter((id) => !querer.has(id) && membro.roles.cache.has(id));
  if (add.length) await membro.roles.add(add, "Set da cliente").catch((e) => log(`cargos de ${membro.user.tag}: ${e.message}`));
  if (tirar.length) await membro.roles.remove(tirar, "Grupo terminou / saiu do grupo").catch(() => {});
  const nick = S.apelido(cods, set.nome);
  if (membro.manageable && membro.nickname !== nick) await membro.setNickname(nick, "Set da cliente").catch(() => {});
  if (cods.join() !== (set.grupos || []).join()) { set.grupos = cods; salvar(); }
  return { membro, cods, nick };
}
/** Cargos 🥉 Bronze / 🥈 Prata / 🥇 Ouro (criados uma vez). */
async function cargosDosNiveis() {
  estado.cargosNivel = estado.cargosNivel || {};
  for (const n of S.NIVEIS) {
    if (estado.cargosNivel[n.chave] && guild.roles.cache.get(estado.cargosNivel[n.chave])) continue;
    const nomeCargo = `${n.emoji} ${n.nome}`;
    const r = guild.roles.cache.find((x) => x.name === nomeCargo) ||
      await guild.roles.create({ name: nomeCargo, colors: { primaryColor: n.cor }, hoist: false, mentionable: false, reason: "Níveis das clientes" }).catch((e) => { log(`cargo ${nomeCargo}: ${e.message}`); return null; });
    if (r) estado.cargosNivel[n.chave] = r.id;
  }
  salvar();
}
/** Total comprado no Revendi nos últimos 12 meses por esse WhatsApp. */
function gastoNoAno(tel) {
  const k = C.chaveTel(tel), desde = PR.somarDias(CR.hojeISO(), -365);
  return painelRV.vendas.filter((v) => v.data >= desde && C.chaveTel(v.whatsapp) === k).reduce((t, v) => t + v.valor, 0);
}
async function revisarSets() {
  await cargosDosGrupos().catch((e) => log("cargos dos grupos: " + e.message));
  await cargosDosNiveis().catch((e) => log("cargos dos níveis: " + e.message));
  for (const [id, tel] of Object.entries(estado.vinculos || {})) {
    if (estado.sets?.[id]) continue;
    const rv = S.acharNoRevendi(painelRV.clientes, tel, "");
    if (rv || S.gruposDoTelefone([...grupos.values()], tel).length) {
      const m = await guild.members.fetch(id).catch(() => null);
      if (m) estado.sets = { ...(estado.sets || {}), [id]: { nome: rv?.nome || m.displayName.replace(/^\[[^\]]*\]\s*-\s*/, ""), tel, em: new Date().toISOString(), por: "migração" } };
    }
  }
  for (const id of Object.keys(estado.sets || {})) await aplicarSet(id).catch((e) => log("set: " + e.message));
}
/** Aprova o set (automático quando bate com o Revendi/consórcio, ou pela equipe). */
async function aprovarSet(userId, nome, tel, por) {
  estado.sets = { ...(estado.sets || {}), [userId]: { nome, tel, em: new Date().toISOString(), por } };
  estado.vinculos[userId] = tel; delete estado.pedidosSet?.[userId]; salvar();
  await cargosDosGrupos().catch(() => {});
  return aplicarSet(userId);
}

async function entradaCliente(i) {
  const nomeDigitado = String(i.fields.getTextInputValue("nome") || "").replace(/\s+/g, " ").trim().slice(0, 60);
  const tel = C.soNumeros(i.fields.getTextInputValue("whats") || "");
  if (tel.length < 10) return i.reply({ ...EFEMERA, content: "Confira o WhatsApp com DDD (ex.: 33 99999-9999) e toque em 🌸 Entrar de novo." });
  await i.deferReply(EFEMERA);
  // Já aprovada com esse mesmo WhatsApp: só refaz cargos e apelido (ex.: saiu e voltou ao servidor).
  const jaTem = estado.sets?.[i.user.id];
  if (jaTem && C.chaveTel(jaTem.tel) === C.chaveTel(tel)) {
    const r = await aplicarSet(i.user.id);
    return i.editReply(`Seu acesso já está liberado: **${r?.nick || jaTem.nome}**. 💝`);
  }
  // Saber o WhatsApp de alguém não prova que é a pessoa: a equipe confirma sempre o primeiro acesso.
  // A resposta é a mesma achando ou não o número, para ninguém descobrir quem é cliente.
  const rv = S.acharNoRevendi(painelRV.clientes, tel, nomeDigitado);
  const cods = S.gruposDoTelefone([...grupos.values()], tel);
  estado.pedidosSet = { ...(estado.pedidosSet || {}), [i.user.id]: { nome: rv?.nome || nomeDigitado, digitado: nomeDigitado, tel, em: new Date().toISOString() } }; salvar();
  // O WhatsApp vai no botão: um pedido novo com outro número não pega carona na aprovação deste.
  const botoes = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`set:ok:${i.user.id}:${tel}`).setLabel("Aprovar como cliente").setEmoji("✅").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`set:tel:${i.user.id}`).setLabel("Corrigir WhatsApp e aprovar").setEmoji("📱").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`set:nao:${i.user.id}:${tel}`).setLabel("Recusar").setStyle(ButtonStyle.Danger));
  const mencoes = [estado.cargos?.dona, estado.cargos?.admin].filter(Boolean);
  const achei = [rv ? `🛍️ Revendi: **${rv.nome}**` : "", cods.length ? `💳 Consórcio: ${cods.join(", ")}` : ""].filter(Boolean);
  await enviar("alertas", { content: mencoes.map((id) => `<@&${id}>`).join(" "), allowedMentions: { roles: mencoes },
    embeds: [new EmbedBuilder().setColor(AMARELO).setTitle("🌸 Pedido de set para conferir")
      .setDescription(`<@${i.user.id}> diz ser **${nomeDigitado}** · 📱 ${C.fone(tel)}\n` +
        (achei.length ? achei.join("\n") + `\n\n⚠️ Confirme que é ela mesma (${linhaLink("chamar no WhatsApp", C.linkWhats(tel, `Oi, ${C.primeiroNome(rv?.nome || nomeDigitado)}! Aqui é a Karen 💝 Foi você que pediu para entrar no nosso Discord?`))}) antes de aprovar: ela passa a ver as parcelas e os pontos desse número.`
          : "❓ Não achei esse WhatsApp no Revendi nem no consórcio."))
      .setFooter({ text: "Se for cliente com outro número, use Corrigir WhatsApp" })], components: [botoes] });
  return i.editReply(`Recebemos seu pedido, ${C.primeiroNome(nomeDigitado)}! 💝 A equipe da Karen vai conferir e liberar seu acesso em breve. Você recebe uma mensagem aqui no Discord quando estiver pronto.`);
}
/** Avisa a cliente, no privado, que a equipe liberou o acesso. */
async function avisarSetAprovado(userId, r) {
  if (!r) return; // já saiu do servidor
  const user = await client.users.fetch(userId).catch(() => null);
  await user?.send(`Prontinho! 💝 Seu acesso ao Discord da Karen foi liberado: **${r.nick}**.\nAgora você vê a 🌸 Área das Clientes.` +
    (r.cods.length ? `\nVocê está no consórcio (${r.cods.join(", ")}). Use **/minhas-parcelas** no servidor para ver sua situação (só você vê).` : "")).catch(() => {});
}

async function modalEnviado(i) {
  if (i.customId === "cli:entrar") return entradaCliente(i);
  if (i.customId.startsWith("tk:abrir:")) { await i.deferReply(EFEMERA); return abrirTicket(i, i.customId.split(":")[2], String(i.fields.getTextInputValue("texto") || "").trim()); }
  if (i.customId.startsWith("set:tel:")) {
    if (!ehEquipe(i)) return i.reply({ ...EFEMERA, content: "Só a equipe pode aprovar." });
    const userId = i.customId.split(":")[2], tel = C.soNumeros(i.fields.getTextInputValue("whats"));
    if (tel.length < 10) return i.reply({ ...EFEMERA, content: "WhatsApp inválido." });
    const rv = S.acharNoRevendi(painelRV.clientes, tel, "");
    const nome = String(i.fields.getTextInputValue("nome") || "").trim() || rv?.nome || estado.pedidosSet?.[userId]?.nome || "Cliente";
    const r = await aprovarSet(userId, rv?.nome && !String(i.fields.getTextInputValue("nome") || "").trim() ? rv.nome : nome, tel, i.user.username);
    await avisarSetAprovado(userId, r);
    if (i.message) await i.message.edit({ content: "", embeds: [EmbedBuilder.from(i.message.embeds[0]).setColor(VERDE).setFooter({ text: `✅ Aprovado por ${i.user.username}: ${r?.nick || nome}` })], components: [] }).catch(() => {});
    return i.reply({ ...EFEMERA, content: `✅ Set aprovado: **${r?.nick || nome}**` + (rv ? ` (Revendi: ${rv.nome})` : " (não está no Revendi)") + (r?.cods?.length ? ` · grupos ${r.cods.join(", ")}` : "") });
  }
  if (!ehEquipe(i)) return i.reply({ ...EFEMERA, content: "Só a equipe da Karen pode criar grupos." });
  if (i.customId !== "ng") return;
  const v = (id) => String(i.fields.getTextInputValue(id) || "").trim();
  const codigo = v("codigo").toUpperCase().replace(/\s+/g, "");
  const valor = Number(v("valor").replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
  const parcelas = Number(v("parcelas"));
  const [mm, aaaa] = v("inicio").split(/[\/\-]/).map((x) => x.trim());
  const inicio = aaaa && mm ? `${aaaa.length === 2 ? "20" + aaaa : aaaa}-${String(mm).padStart(2, "0")}` : "";
  const vencimento = Math.min(28, Math.max(1, Number(v("vencimento")) || 10));
  if (!/^[A-Z0-9-]{1,10}$/.test(codigo)) return i.reply({ ...EFEMERA, content: "Código inválido (use algo como G6)." });
  if (!(valor > 0) || !(parcelas > 0 && parcelas <= 36) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(inicio)) return i.reply({ ...EFEMERA, content: "Confira a mensalidade, as parcelas (1 a 36) e o início (MM/AAAA)." });
  if ([...grupos.values()].some((g) => String(g.codigo).toUpperCase() === codigo)) return i.reply({ ...EFEMERA, content: `Já existe um grupo ${codigo}.` });
  await i.deferReply(EFEMERA);
  const agora = new Date().toISOString();
  const g = await db.criar("consorcios", { codigo, valorParcela: valor, parcelas, inicio, vencimento, vagas: 0, premio: Math.round(valor * parcelas * 100) / 100, obs: "", membros: [], criadoEm: agora, criadoPor: "bot-discord" });
  grupos.set(g.id, g);
  await publicarGrupos();
  await i.editReply(`✅ Grupo **${codigo}** criado: ${C.brl(valor)} × ${parcelas}, de ${C.rotuloMes(inicio, true)} a ${C.rotuloMes(C.fimDo(g), true)}, prêmio ${C.brl(g.premio)}.\nAgora use \`/consorcio adicionar\` para colocar as pessoas (o banco de reserva e quem disse "sim" aparecem na lista). Vagas e observações dá para ajustar no painel.`);
  await atualizarTopico(g).catch(() => {});
}

async function componente(i) {
  const [tipo, acao, a, b] = i.customId.split(":");
  if (tipo === "srv") {
    if (!i.memberPermissions?.has(PermissionFlagsBits.Administrator)) return i.reply({ ...EFEMERA, content: "Só o dono do servidor pode montar." });
    if (acao === "cancelar") return i.update({ content: "Cancelado. Nada foi apagado.", components: [] });
    if (servidorProtegido()) return i.update({ content: MSG_PROTEGIDO, components: [] });
    await i.update({ content: "⏳ Montando o servidor… isso leva um ou dois minutos.", components: [] });
    const r = await montarServidor(guild, log);
    estado.canais = r.canais; estado.cargos = r.cargos; estado.threads = {}; estado.versoes = {}; estado.clientesAbertos = false; salvar();
    try { const membro = await guild.members.fetch(i.user.id); await membro.roles.add(r.cargos.admin); } catch {}
    await enviar("comandos", { embeds: [new EmbedBuilder().setColor(COR).setTitle("💝 Servidor da Karen pronto").setDescription(
      "• Dê o cargo **👑 Karen** para a Karen (Configurações do servidor › Membros).\n• Os grupos aparecem em **#grupos** em até 2 minutos.\n• Respostas do site, pedidos da loja e cobranças chegam sozinhos.\n• `/ajuda` mostra os comandos." +
      (r.preservados.length ? `\n\nMantive em 🔒 SISTEMA: ${r.preservados.join(", ")}` : ""))] });
    estado.versoes = {}; await ciclo(true);
    return;
  }
  if (tipo === "cli" && acao === "pontos") {
    const e = embedPontos(i.user.id);
    return i.reply({ ...EFEMERA, ...(e ? { embeds: [e] } : { content: "Peça seu set primeiro (botão 🌸 Entrar) para eu achar suas compras 💝" }) });
  }
  if (tipo === "lem" && acao === "off") {
    estado.semLembrete = { ...(estado.semLembrete || {}), [i.user.id]: true }; salvar();
    return i.update({ components: [] }).then(() => i.followUp({ content: "Combinado, não mando mais lembretes. 💝 Se quiser voltar, é só pedir num ticket." }));
  }
  if (tipo === "tk" && acao === "nota") {
    const pend = estado.avaliar?.[a];
    if (!pend || pend.user !== i.user.id) return i.update({ components: [] });
    const nota = Math.min(5, Math.max(1, Number(b) || 0));
    estado.avaliacoes = [...(estado.avaliacoes || []), { num: a, nota, em: new Date().toISOString(), atendente: pend.atendente, tipo: pend.tipo }].slice(-500);
    delete estado.avaliar[a]; salvar();
    await enviar("ticketsFechados", { embeds: [new EmbedBuilder().setColor(nota >= 4 ? VERDE : nota === 3 ? AMARELO : VERMELHO)
      .setTitle(`${"⭐".repeat(nota)} Ticket ${a} avaliado: ${nota}/5`).setDescription(pend.atendente ? `Atendido por ${pend.atendente}` : "Sem atendente marcado")] });
    return i.update({ content: `Obrigada pela nota ${"⭐".repeat(nota)}! 💝`, embeds: [], components: [] });
  }
  if (tipo === "vit" && acao === "avisar") {
    const pid = i.values?.[0], p = painelRV.produtos.find((x) => x.id === pid);
    if (!p) return i.reply({ ...EFEMERA, content: "Não achei esse produto." });
    const fila = new Set(estado.avisarChegada?.[pid] || []); fila.add(i.user.id);
    estado.avisarChegada = { ...(estado.avisarChegada || {}), [pid]: [...fila] }; salvar();
    return i.reply({ ...EFEMERA, content: `🔔 Combinado! Te mando uma mensagem aqui no Discord quando **${nomeBonito(p.nome)}** chegar. 💝\n(Deixe as mensagens diretas do servidor ligadas.)` });
  }
  if (tipo.startsWith("vitq")) {
    const p = painelRV.produtos.find((x) => x.id === i.customId.split(":")[1]);
    await i.deferReply(EFEMERA);
    if (!p) return i.editReply("Esse produto saiu do estoque. Abra um 🎫 ticket no servidor que a Karen te ajuda!");
    return abrirTicket(i, "pedido", `Quero: ${nomeBonito(p.nome)}${p.marca ? " (" + p.marca + ")" : ""}${p.codigo ? " · cód. " + p.codigo : ""} · ${C.brl(p.preco)}`);
  }
  if (tipo === "vit" && acao === "quero") {
    const p = painelRV.produtos.find((x) => x.id === i.values?.[0]);
    await i.deferReply(EFEMERA);
    if (!p) return i.editReply("Esse produto saiu do estoque. Abra um 🎫 ticket que a Karen te ajuda!");
    return abrirTicket(i, "pedido", `Quero: ${p.nome}${p.marca ? " (" + p.marca + ")" : ""}${p.codigo ? " · cód. " + p.codigo : ""} · ${C.brl(p.preco)}`);
  }
  if (tipo === "cli" && acao === "parcelas") {
    const tel = C.soNumeros(estado.vinculos?.[i.user.id]);
    if (!tel) return i.reply({ ...EFEMERA, content: "Ainda não liguei seu WhatsApp. Peça seu set em 👋 boas-vindas ou abra um 🎫 ticket. 💝" });
    const k = C.chaveTel(tel);
    const meus = [...grupos.values()].flatMap((g) => (g.membros || []).filter((m) => C.chaveTel(m.whatsapp) === k).map((m) => ({ g, m })));
    if (!meus.length) return i.reply({ ...EFEMERA, content: "Não encontrei você em nenhum grupo do consórcio. Se acha que é engano, abra um 🎫 ticket em Consórcio." });
    return i.reply({ ...EFEMERA, embeds: meus.slice(0, 5).map(({ g, m }) => { const x = C.resumoMembro(g, m);
      return new EmbedBuilder().setColor(x.atrasadas.length ? VERMELHO : x.quitado ? VERDE : AMARELO).setTitle(`💳 ${g.codigo} · ${C.brl(g.valorParcela)}/mês`)
        .setDescription(`\`${V.barra(x.pagas, x.total, 12)}\` **${x.pagas}/${x.total}** pagas\n` + (x.atrasadas.length ? `⚠️ Em aberto: ${x.atrasadas.map((ym) => C.rotuloMes(ym)).join(", ")}\n` : "") +
          (x.quitado ? `🎁 **Quitado!** Pode resgatar ${C.brl(g.premio)} em produtos.` : `Resgate de **${C.brl(g.premio)}** em produtos ao final (${C.rotuloMes(C.fimDo(g), true)}).`)); }) });
  }
  if (tipo === "tk" && acao === "abrir") {
    return i.showModal(new ModalBuilder().setCustomId(`tk:abrir:${a}`).setTitle(`${TIPOS_TICKET[a]?.emoji || "🎫"} ${TIPOS_TICKET[a]?.nome || "Ticket"}`).addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("texto").setLabel("Conte rapidinho o que você precisa").setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(1000))));
  }
  if (tipo === "tk" && acao === "fechar") {
    const t = estado.tickets?.[a];
    if (!t) return i.reply({ ...EFEMERA, content: "Esse ticket já foi fechado." });
    const m = await guild.members.fetch(i.user.id).catch(() => null);
    if (t.user !== i.user.id && !ehDaEquipe(m) && !ehEquipe(i)) return i.reply({ ...EFEMERA, content: "Só quem abriu ou a equipe pode fechar." });
    if (b !== "sim") return i.reply({ ...EFEMERA, content: "Fechar o ticket? A conversa fica guardada no histórico da equipe.",
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`tk:fechar:${a}:sim`).setLabel("Sim, fechar").setStyle(ButtonStyle.Danger))] });
    await i.update({ content: "🔒 Fechando o ticket em 5 segundos…", components: [] });
    await guild.channels.cache.get(a)?.send("🔒 Ticket fechado. Obrigada pelo contato! 💝").catch(() => {});
    setTimeout(() => fecharTicket(a, m?.displayName || i.user.username).catch((e) => log("fechar ticket: " + e.message)), 5000);
    return;
  }
  if (tipo === "tk" && acao === "call") {
    const t = estado.tickets?.[a], ch = guild.channels.cache.get(a);
    if (!t || !ch) return i.reply({ ...EFEMERA, content: "Esse ticket já foi fechado." });
    const m = await guild.members.fetch(i.user.id).catch(() => null);
    if (t.user !== i.user.id && !ehDaEquipe(m) && !ehEquipe(i)) return i.reply({ ...EFEMERA, content: "Só quem abriu ou a equipe pode abrir a call." });
    if (t.callId && guild.channels.cache.get(t.callId)) return i.reply({ ...EFEMERA, content: `🔊 A call deste ticket já está aberta: <#${t.callId}>` });
    await i.deferReply();
    const voz = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak, PermissionFlagsBits.Stream, PermissionFlagsBits.UseVAD, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory];
    const perms = ch.permissionOverwrites.cache.map((o) => ({ id: o.id, type: o.type, allow: o.id === guild.roles.everyone.id ? [] : [...new Set([...o.allow.toArray(), "Connect", "Speak", "Stream", "UseVAD"])], deny: o.id === guild.roles.everyone.id ? [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect] : o.deny.toArray() }));
    if (!perms.some((o) => o.id === t.user)) perms.push({ id: t.user, allow: voz });
    const call = await guild.channels.create({ name: `🔊 Ticket ${t.num}`, type: ChannelType.GuildVoice, parent: ch.parentId, permissionOverwrites: perms });
    t.callId = call.id; salvar();
    agendarLimpezaCall(call.id, 5 * 60000);
    const quem = i.user.id === t.user ? "a equipe já foi avisada" : `<@${t.user}>, entra lá`;
    return i.editReply({ content: `🔊 **Call do ticket criada:** <#${call.id}> — ${quem}! 💝\n*Ela some sozinha quando ficar vazia.*`, allowedMentions: { users: [t.user] } });
  }
  if (tipo === "tk" && acao === "assumir") {
    const m = await guild.members.fetch(i.user.id).catch(() => null);
    if (!ehDaEquipe(m) && !ehEquipe(i)) return i.reply({ ...EFEMERA, content: "Só a equipe pode assumir." });
    const t = estado.tickets?.[a];
    if (!t) return i.reply({ ...EFEMERA, content: "Esse ticket já foi fechado." });
    t.assumido = m?.displayName || i.user.username; t.respondidoEm = t.respondidoEm || Date.now(); salvar();
    await i.reply({ content: `✋ **${t.assumido}** assumiu este ticket e vai te atender, <@${t.user}>! 💝` });
    return;
  }
  if (tipo === "cli" && acao === "entrar") {
    const modal = new ModalBuilder().setCustomId("cli:entrar").setTitle("Pedir set · Karen Cosméticos 🌸").addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("nome").setLabel("Seu nome completo").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(60)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("whats").setLabel("Seu WhatsApp com DDD (o mesmo da Karen)").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20).setPlaceholder("(33) 99999-9999")));
    return i.showModal(modal);
  }
  // atd: calls · rvw: mensagens de WhatsApp · lead: formulários e pedidos do site · set: libera acesso de cliente
  if (["atd", "rvw", "lead"].includes(tipo)) { if (!ehAtendente(i)) return i.reply({ ...EFEMERA, content: "Só a equipe da Karen pode usar isso." }); }
  else if (tipo === "set") { if (!ehEquipe(i)) return i.reply({ ...EFEMERA, content: "Só a Karen e Admin aprovam o acesso de clientes." }); }
  else if (!ehFinanceiro(i)) return i.reply({ ...EFEMERA, content: "Só a Karen, Admin e 💰 Financeiro podem usar isso." });

  if (tipo === "ficha") {
    const tel = estado.sets?.[acao]?.tel || estado.vinculos?.[acao], k = tel ? C.chaveTel(tel) : "";
    if (!k) return i.reply({ ...EFEMERA, content: "Essa pessoa ainda não tem o WhatsApp ligado." });
    const cr = clientesCrediario().find((x) => C.chaveTel(x.whatsapp) === k);
    const meus = [...grupos.values()].flatMap((g) => (g.membros || []).filter((m) => C.chaveTel(m.whatsapp) === k).map((m) => embedMembro(g, m)));
    return i.reply({ ...EFEMERA, content: `💳 **Crediário:** ${cr?.abertas?.length ? `${C.brl(cr.devendo)} em aberto` + (cr.atrasadas.length ? ` · ⚠️ ${cr.atrasadas.length} parcela(s) em atraso (${C.brl(cr.emAtraso)})` : " · nada em atraso") : "nada em aberto"}` + (meus.length ? "" : "\n🤝 **Consórcio:** não está em nenhum grupo"), embeds: meus.slice(0, 10) });
  }

  if (tipo === "crd" || tipo === "crdc") {
    const k = tipo === "crd" ? i.values?.[0] : acao;
    const c = clientesCrediario().find((x) => C.chaveTel(x.whatsapp) === k);
    if (!c?.whatsapp) return i.reply({ ...EFEMERA, content: "Cliente sem WhatsApp no Revendi." });
    const lista = c.atrasadas.length ? c.atrasadas : c.abertas.slice(0, 1);
    return i.reply({ ...EFEMERA, content: linhaLink("📲 Abrir WhatsApp de " + c.cliente, C.linkWhats(c.whatsapp, CR.mensagemCrediario(c, lista))) });
  }
  if (tipo === "atd" && (acao === "puxar" || acao === "minha")) {
    const membro = await guild.members.fetch(a).catch(() => null);
    const eu0 = await guild.members.fetch(i.user.id).catch(() => null);
    let destino = guild.channels.cache.get(estado.canais?.[b]);
    if (acao === "minha") {
      if (!ehCallAtend(eu0?.voice?.channelId)) return i.reply({ ...EFEMERA, content: "Entre primeiro numa call de atendimento (01, 02 ou 03) e toque de novo. Ou use os botões com o número da call." });
      destino = eu0.voice.channel;
    }
    if (destino && destino.members?.some((m) => !ehDaEquipe(m) && m.id !== a)) return i.reply({ ...EFEMERA, content: `**${destino.name}** já tem uma cliente em atendimento. Escolha outra call.` });
    if (!membro?.voice?.channelId) { await fecharAviso(a, "Saiu da espera sem ser atendida"); return i.reply({ ...EFEMERA, content: "Ela já saiu da call de espera." }); }
    if (!destino) return i.reply({ ...EFEMERA, content: "Call de atendimento não encontrada." });
    await puxarCliente(membro, destino, i.user.tag);
    await fecharAviso(a, `✅ Em atendimento em ${destino.name} com ${eu0?.displayName || i.user.username}`);
    const eu = eu0;
    const euJa = eu?.voice?.channelId === destino.id;
    return i.reply({ ...EFEMERA, content: `🎧 ${membro.displayName} foi para **${destino.name}**.` + (euJa ? "" : eu?.voice?.channelId ? " Entre lá também." : ` Entre em <#${destino.id}> para atender.`) });
  }
  if (tipo === "set") {
    const p = estado.pedidosSet?.[a];
    if (acao === "tel") {
      return i.showModal(new ModalBuilder().setCustomId(`set:tel:${a}`).setTitle("Aprovar set com outro WhatsApp").addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("whats").setLabel("WhatsApp cadastrado no Revendi/consórcio").setStyle(TextInputStyle.Short).setRequired(true).setValue(p?.tel || "")),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("nome").setLabel("Nome (vazio = nome do Revendi)").setStyle(TextInputStyle.Short).setRequired(false).setValue(p?.digitado || p?.nome || ""))));
    }
    if (!p) return i.update({ components: [] });
    if (b && b !== p.tel) return i.reply({ ...EFEMERA, content: "Essa pessoa fez um pedido mais novo com outro WhatsApp. Use a mensagem mais recente." });
    if (acao === "nao") {
      delete estado.pedidosSet[a]; salvar();
      return i.update({ embeds: [EmbedBuilder.from(i.message.embeds[0]).setColor(V.CORES.neutro).setFooter({ text: `Recusado por ${i.user.username}` })], components: [] });
    }
    const r = await aprovarSet(a, p.nome, p.tel, i.user.username);
    await avisarSetAprovado(a, r);
    return i.update({ content: "", embeds: [EmbedBuilder.from(i.message.embeds[0]).setColor(VERDE).setFooter({ text: `✅ Aprovado por ${i.user.username}: ${r?.nick || p.nome}` })], components: [] });
  }
  if (tipo === "cen") {
    const precisaRV = ["hoje", "semana", "mes", "estoque", "entregas", "aniv", "sumidas"].includes(acao);
    if (precisaRV && !temPainel()) return i.reply({ ...EFEMERA, content: "Ainda não li o Revendi. Toque em 🔄 Atualizar Revendi." });
    const hoje = CR.hojeISO();
    if (["hoje", "semana", "mes"].includes(acao)) {
      await i.deferReply(EFEMERA);
      const ini = acao === "hoje" ? hoje : acao === "semana" ? PR.somarDias(hoje, -6) : hoje.slice(0, 8) + "01";
      const dias = PR.diasEntre(ini, hoje) + 1;
      const rel = await relatorioDesempenho(acao === "hoje" ? "🛍️ Vendas de hoje" : acao === "semana" ? "📈 Últimos 7 dias" : "📊 Este mês", ini, hoje, PR.somarDias(ini, -dias), PR.somarDias(ini, -1));
      const lista = painelRV.vendas.filter((v) => v.data >= ini && v.data <= hoje).slice(0, 15);
      if (lista.length) rel.embeds[0].addFields({ name: "Vendas", value: curto(lista.map((v) => `• ${C.dataBR(v.data).slice(0, 5)} · ${curto(v.cliente, 30)} · ${C.brl(v.valor)} · ${PR.ROTULO_PAG[PR.situacaoPagamento(v)]}`).join("\n"), 1024) });
      return i.editReply(rel);
    }
    if (acao === "estoque") return i.reply({ ...EFEMERA, ...conteudoEstoque() });
    if (acao === "entregas") return i.reply({ ...EFEMERA, ...conteudoEntregas() });
    if (acao === "aniv") return i.reply({ ...EFEMERA, embeds: [embedAniv30()] });
    if (acao === "posicao") return i.reply({ ...EFEMERA, ...V.decorar(conteudoPosicao()) });
    if (acao === "analise") return i.reply({ ...EFEMERA, ...V.decorar({ embeds: [embedAnalise()] }) });
    if (acao === "detalhes") return i.reply({ ...EFEMERA, ...V.decorar(conteudoDetalhes()) });
    if (acao === "crediario") return i.reply({ ...EFEMERA, embeds: [embedCrediario()] });
    if (acao === "sumidas") {
      const l = PR.paraReativar(painelRV.vendas, hoje, 60).slice(0, 25);
      return i.reply({ ...EFEMERA, embeds: [new EmbedBuilder().setColor(COR).setTitle(`💌 ${l.length} clientes sem comprar há 60+ dias`)
        .setDescription(l.length ? curto(l.map((h) => `• **${curto(h.cliente, 40)}** · ${h.semComprar} dias · ${C.brl(h.total)}`).join("\n"), 4000) : "Ninguém. 🎉")],
        components: menuZap("rvw:re", "📲 Chamar no WhatsApp…", l.map((h) => ({ label: curto(h.cliente, 100), value: curto(h.chave, 100), description: curto(`${h.semComprar} dias · ${C.brl(h.total)}`, 100) }))) });
    }
    if (acao === "grupos" || acao === "atrasados") {
      const ativos = C.ordenarGrupos([...grupos.values()]).filter((g) => C.situacao(g) !== "encerrado");
      if (acao === "grupos" && !ativos.length) return i.reply({ ...EFEMERA, content: "Nenhum grupo ativo no painel." });
      if (acao === "grupos") return i.reply({ ...EFEMERA, embeds: ativos.slice(0, 10).map((g) => embedGrupo(g)) });
      const linhas = C.devedores([...grupos.values()])
        .map(({ g, m, r: x }) => `• **${curto(m.nome, 40)}** · ${g.codigo}${C.situacao(g) === "encerrado" ? " (encerrado)" : ""} · ${x.atrasadas.length} parcela(s) · ${C.brl(x.atrasadas.length * g.valorParcela)}`);
      return i.reply({ ...EFEMERA, embeds: [new EmbedBuilder().setColor(linhas.length ? VERMELHO : VERDE).setTitle("⚠️ Consórcio em atraso").setDescription(linhas.length ? curto(linhas.join("\n"), 4000) : "Ninguém em atraso. 🎉")] });
    }
    if (acao === "sync") {
      if (!revendiAtivo()) return i.reply({ ...EFEMERA, content: "Este PC não tem o login do Revendi. O outro PC lê sozinho a cada 30 min." });
      await i.deferReply(EFEMERA);
      await sincronizarAgora();
      const st = estadoRevendi();
      return i.editReply(st.ultimoErro ? `⚠️ ${st.ultimoErro}` : `✅ Revendi lido agora: ${painelRV.vendas.length} vendas, ${painelRV.clientes.length} clientes, ${painelRV.produtos.length} produtos.`);
    }
  }
  if (tipo === "rvw") {
    const id = acao === "ag" ? a : i.values?.[0];
    let alvo = null, texto = "";
    if (acao === "ag" || acao === "en") { const v = painelRV.vendas.find((x) => x.id === id); if (v) { alvo = { nome: v.cliente, whatsapp: v.whatsapp }; texto = acao === "ag" ? PR.msgAgradecer(v) : PR.msgEntrega(v); } }
    if (acao === "an") { const c = painelRV.clientes.find((x) => x.id === id); if (c) { alvo = c; texto = PR.msgAniversario(c); } }
    if (acao === "re") { const h = PR.paraReativar(painelRV.vendas, CR.hojeISO(), 60).find((x) => x.chave === id); if (h) { alvo = { nome: h.cliente, whatsapp: h.whatsapp }; texto = PR.msgReativar(h); } }
    if (!alvo?.whatsapp) return i.reply({ ...EFEMERA, content: "Cliente sem WhatsApp no Revendi (ou o registro mudou)." });
    return i.reply({ ...EFEMERA, content: linhaLink("📲 Abrir WhatsApp de " + alvo.nome, C.linkWhats(alvo.whatsapp, texto)) });
  }
  if (tipo === "rev") {
    const e = EmbedBuilder.from(i.message.embeds[0]).setFooter({ text: `✅ Lançado no Revendi por ${i.user.username} · ${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}` });
    return i.update({ embeds: [e], components: [] });
  }
  if (tipo === "lem" || tipo === "ren") {
    const g = grupos.get(acao); const m = g?.membros?.find((x) => x.id === i.values?.[0]);
    if (!m?.whatsapp) return i.reply({ ...EFEMERA, content: "Esse membro está sem WhatsApp no painel." });
    const texto = tipo === "lem" ? C.mensagemLembrete(g, m, a || C.mesAtual()) : C.mensagemRenovacao(g, m);
    return i.reply({ ...EFEMERA, content: linhaLink("📲 Abrir WhatsApp de " + m.nome, C.linkWhats(m.whatsapp, texto)) });
  }
  if (tipo === "comp") {
    if (acao === "g") {
      const g = grupos.get(i.values?.[0]);
      if (!g) return i.update({ content: "Grupo não encontrado.", components: [] });
      const lista = (g.membros || []).map((m) => ({ m, x: C.resumoMembro(g, m) })).filter(({ x }) => x.abertas.length)
        .sort((a2, b2) => b2.x.atrasadas.length - a2.x.atrasadas.length || String(a2.m.nome).localeCompare(String(b2.m.nome), "pt-BR"))
        .map(({ m, x }) => ({ m, ym: x.atrasadas[0] || x.abertas[0], descricao: `Vai dar baixa em ${C.rotuloMes(x.atrasadas[0] || x.abertas[0], true)}` }));
      const menu = menuMembros(`comp:m:${a}`, g, lista, `De quem é? (${g.codigo})`);
      return i.update({ content: menu ? `Grupo **${g.codigo}**. De quem é o comprovante?` : `Ninguém do ${g.codigo} tem parcela em aberto.`, components: menu ? [menu] : [] });
    }
    if (acao === "m") {
      // customId: comp:m:<mensagem>:<grupo>
      const [, , msgId, grupoId] = i.customId.split(":");
      await i.deferUpdate();
      const op = C.lerOpcaoBaixa(i.values?.[0]), r = await darBaixa(grupoId, op.membroId, op.ym);
      const resp = respostaBaixa(r, false);
      await i.editReply({ content: resp.content, components: [] });
      const c = await canal("comprovantes");
      const original = c && await c.messages.fetch(msgId).catch(() => null);
      await original?.react("✅").catch(() => {});
      await atualizarTopico(r.g).catch(() => {});
      return;
    }
  }
  if (tipo === "g" && acao === "atualizar") {
    await i.deferUpdate();
    const g = await db.obter("consorcios", a);
    if (g) { grupos.set(g.id, g); await atualizarTopico(g); delete estado.versoes[g.id]; salvar(); }
    return;
  }
  if (tipo === "baixa" || tipo === "cob") {
    const grupoId = acao, membroId = i.values?.[0];
    if (tipo === "cob") {
      const g = grupos.get(grupoId); const m = g?.membros?.find((x) => x.id === membroId);
      if (!m?.whatsapp) return i.reply({ ...EFEMERA, content: "Esse membro está sem WhatsApp no painel." });
      return i.reply({ ...EFEMERA, content: `${linhaLink("📲 Abrir WhatsApp de " + m.nome, C.linkWhats(m.whatsapp, C.mensagemCobranca(g, m, C.resumoMembro(g, m).atrasadas)))}` });
    }
    await i.deferReply(EFEMERA);
    const op = C.lerOpcaoBaixa(membroId), r = await darBaixa(grupoId, op.membroId, op.ym);
    await i.editReply(respostaBaixa(r, false));
    await atualizarTopico(r.g).catch(() => {});
    return;
  }
  if (tipo === "m") {
    const g = grupos.get(a); const m = g?.membros?.find((x) => x.id === b);
    if (!m) return i.reply({ ...EFEMERA, content: "Membro não encontrado." });
    const texto = acao === "cob" ? C.mensagemCobranca(g, m, C.resumoMembro(g, m).atrasadas.length ? C.resumoMembro(g, m).atrasadas : [C.resumoMembro(g, m).abertas[0]].filter(Boolean)) : C.mensagemRenovacao(g, m);
    return i.reply({ ...EFEMERA, content: linhaLink("📲 Abrir WhatsApp de " + m.nome, C.linkWhats(m.whatsapp, texto)) });
  }
  if (tipo === "lead") {
    const l = await db.obter("leads", a);
    if (!l) return i.reply({ ...EFEMERA, content: "Esse registro não existe mais no painel." });
    if (acao === "wa") {
      const p = C.primeiroNome(l.nome);
      const renova = (String(l.detalhe).match(/\[ref:renova-(sim|talvez|nao)\]/) || [])[1];
      const texto = l.origem === "consorcio-renovacao"
        ? (renova === "sim" ? `Olá, ${p}! Aqui é a Karen 💝 Obrigada pelo seu retorno! Sua vaga no próximo grupo está garantida, com prioridade. Vou te passar os detalhes:`
          : renova === "talvez" ? `Olá, ${p}! Aqui é a Karen 💝 Obrigada pelo seu retorno! Vou te explicar com calma como vai ser o próximo grupo, sem compromisso:`
            : `Olá, ${p}! Aqui é a Karen 💝 Obrigada pelo carinho e pela sinceridade! Você continua sendo cliente querida. Quando quiser voltar, é só me chamar.`)
        : l.origem === "consorcio-reserva" ? `Olá, ${p}! Aqui é a Karen 💝 Recebi sua reserva para o consórcio, muito obrigada pela confiança! Vou te passar como vai funcionar o próximo grupo:`
          : `Olá, ${p}! Aqui é a Karen Cosméticos 💝 Recebi seu pedido pelo site. Vamos confirmar?`;
      return i.reply({ ...EFEMERA, content: linhaLink("📲 Abrir WhatsApp de " + l.nome, C.linkWhats(l.whatsapp, texto)) });
    }
    if (acao === "ok") {
      await db.atualizar("leads", l.id, { status: "Em contato", atualizadoEm: new Date().toISOString(), atualizadoPor: "bot-discord" });
      const e = EmbedBuilder.from(i.message.embeds[0]).setFooter({ text: `${i.message.embeds[0]?.footer?.text || ""} · ✅ respondida por ${i.user.username}` });
      return i.update({ embeds: [e], components: [] });
    }
  }
}

client.on(Events.InteractionCreate, async (i) => {
  try {
    if (i.isAutocomplete()) return await autocompletar(i);
    if (i.isChatInputCommand()) return await comando(i);
    if (i.isButton() || i.isStringSelectMenu()) return await componente(i);
    if (i.isModalSubmit()) return await modalEnviado(i);
  } catch (e) {
    log("interação: " + (e.stack || e.message));
    const msg = { content: "⚠️ " + e.message };
    try { if (i.deferred || i.replied) await i.editReply(msg); else await i.reply({ ...EFEMERA, ...msg }); } catch {}
  }
});

// #comprovantes: a cada print colado, o bot pergunta de quem é e dá baixa.
client.on(Events.MessageCreate, async (msg) => {
  const tk = estado.tickets?.[msg.channelId];
  if (tk && !msg.author?.bot) {
    tk.ultimo = Date.now(); tk.avisado = false;
    if (!tk.respondidoEm && msg.author.id !== tk.user && ehDaEquipe(msg.member)) { tk.respondidoEm = Date.now(); salvar(); }
  }
  if (LIMPEZA_LIGADA && !msg.author?.bot && estado.canais?.comandos && msg.channelId === estado.canais.comandos && !msg.pinned) {
    setTimeout(() => msg.delete().catch(() => {}), 60000);
    return;
  }
  try {
    if (msg.author?.bot || !estado.canais?.comprovantes || msg.channelId !== estado.canais.comprovantes) return;
    const ativos = C.ordenarGrupos([...grupos.values()]).filter((g) => C.situacao(g) === "andamento" && (g.membros || []).some((m) => C.resumoMembro(g, m).abertas.length));
    if (!ativos.length) return void msg.reply("Não há grupo com parcela em aberto.").catch(() => {});
    const menu = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`comp:g:${msg.id}`).setPlaceholder("De qual grupo é este comprovante?")
      .addOptions(ativos.slice(0, 25).map((g) => ({ label: `${g.codigo} · ${C.brl(g.valorParcela)}`, value: g.id, description: curto(`${C.resumoGrupo(g).faltamNoMes.length} faltam pagar ${C.rotuloMes(C.mesAtual())}`, 100) }))));
    await msg.reply({ content: "🧾 Comprovante recebido! De qual grupo é?", components: [menu] });
  } catch (e) { log("comprovante: " + e.message); }
});

client.once(Events.ClientReady, async () => {
  log(`conectado como ${client.user.tag}`);
  guild = await client.guilds.fetch(GUILD_ID);
  await guild.channels.fetch();
  await registrarComandos().catch((e) => log("registrar comandos: " + e.message));
  if (!estado.canais?.grupos) log("servidor ainda não montado: use /servidor montar no Discord");
  else {
    const novos = await completarCanais(guild, estado, log).catch((e) => { log("canais novos: " + e.message); return {}; });
    if (Object.keys(novos).length) { estado.canais = { ...estado.canais, ...novos }; salvar(); }
    if (estado.acessosEquipe !== 1) {
      try {
        estado.cargos = { ...estado.cargos, ...await completarCargos(guild, estado, log) };
        const falhas = await aplicarAcessosEquipe(guild, estado, Object.keys(estado.tickets || {}), log);
        if (falhas) await avisarLog(`⚠️ Não consegui ajustar o acesso de ${falhas} canal(is). Tento de novo quando o bot reiniciar.`);
        else {
          estado.acessosEquipe = 1;
          const antigos = cargosEquipeExtras(guild, estado.cargos);
          await enviar("logs", { content: "🔐 Cargos **💼 Atendente** (tickets, pedidos, entregas, estoque) e **💰 Financeiro** (também vendas, crediário e consórcio) prontos: dê às pessoas da equipe." +
            (antigos.length ? `\n⚠️ Estes cargos criados à mão agora valem como Atendente e **não veem mais o financeiro**: ${antigos.map((r) => `**${r.name}**`).join(", ")}.` : "") });
        }
        salvar();
      } catch (e) { log("acessos da equipe: " + e.message); }
    }
    await V.aplicarIdentidade(client, guild, estado, salvar, log).catch((e) => log("identidade visual: " + e.message));
    if (estado.canais?.faleconosco) {
      await guild.channels.cache.get(estado.canais.faleconosco)?.delete("Substituído pelos tickets").catch(() => {});
      delete estado.canais.faleconosco; salvar(); log("canal removido: fale-com-a-karen (agora é pelos tickets)");
    }
    for (const k of CALLS_ATEND) {
      const ch = guild.channels.cache.get(estado.canais?.[k]);
      for (const ow of ch?.permissionOverwrites?.cache?.values() || []) if (ow.type === 1 && !ch.members.has(ow.id)) await ch.permissionOverwrites.delete(ow.id).catch(() => {});
    }
    if (estado.permClientes !== 4 && estado.cargos?.cliente) {
      await alternarAreaClientes(guild, estado, Boolean(estado.clientesAbertos)).then(() => { estado.permClientes = 4; salvar(); }).catch((e) => log("permissões da área das clientes: " + e.message));
    }
    if (estado.ordemCategorias !== 4) {
      try {
        const cats = ESTRUTURA.map((b) => guild.channels.cache.get(estado.canais?.[(b.canais.find((c) => !c.adotar) || b.canais[0]).chave])?.parent).filter(Boolean);
        await guild.channels.setPositions(cats.map((c, n) => ({ channel: c.id, position: n })));
        for (const b of ESTRUTURA) for (const c of b.canais) {
          const ch = guild.channels.cache.get(estado.canais?.[c.chave]);
          if (ch && !c.adotar && (ch.name !== c.nome || (ch.topic !== undefined && ch.topic !== c.topico))) await ch.edit({ name: c.nome, topic: c.topico }).catch((e) => log(`renomear ${c.nome}: ${e.message}`));
        }
        const pos = [];
        for (const b of ESTRUTURA) b.canais.forEach((c, n) => { const ch = !c.adotar && guild.channels.cache.get(estado.canais?.[c.chave]); if (ch) pos.push({ channel: ch.id, position: n }); });
        await guild.channels.setPositions(pos).catch((e) => log("ordem dos canais: " + e.message));
        estado.ordemCategorias = 4; salvar();
      } catch (e) { log("ordem das categorias: " + e.message); }
    }
  }
  // Sem esperar: o Discord pode demorar entre um envio e outro.
  instalarMidia(client.guilds.cache.get(GUILD_ID), estado.midia).then((r) => {
    if (r.feitos.length !== (estado.midia || []).length) { estado.midia = r.feitos; salvar(); }
    if (r.novos.length || r.erros.length || r.semVaga.length) log(`figurinhas e sons: ${r.novos.length} novos · sem vaga: ${r.semVaga.join(", ") || "nenhum"} ${r.erros.join(" · ")}`);
  }).catch((e) => log("figurinhas e sons: " + e.message));
  if (estado.canais?.boasvindas) await garantirConvite().catch((e) => log("convite: " + e.message));
  await garantirWebhookMonitor().catch((e) => log("webhook do monitor: " + e.message));
  for (const t of Object.values(estado.tickets || {})) if (t.callId) { if (guild.channels.cache.get(t.callId)) agendarLimpezaCall(t.callId); else t.callId = ""; }
  await ciclo();
  setInterval(() => ciclo(), INTERVALO);
  // Monitor externo (ex.: healthchecks.io): se este sinal parar de chegar, ele avisa. Só o PC principal chega aqui.
  if (/^https:\/\//.test(process.env.MONITOR_URL || "")) {
    const sinal = () => client.isReady() && fetch(process.env.MONITOR_URL, { signal: AbortSignal.timeout(15000) }).then((r) => { if (!r.ok) log("monitor externo: " + r.status); }).catch((e) => log("monitor externo: " + e.message));
    sinal(); setInterval(sinal, 60000);
    log("monitor externo ligado");
  }
});

// ---------------------------------------------------------------- convite permanente + widget (página italoinfotec.com.br/karen/discord)
async function garantirConvite() {
  const boas = guild.channels.cache.get(estado.canais.boasvindas);
  if (!boas) return;
  let inv = estado.convite ? await client.fetchInvite(estado.convite).catch(() => null) : null;
  if (!inv) { inv = await boas.createInvite({ maxAge: 0, maxUses: 0, unique: true, reason: "Convite permanente da Karen" }); estado.convite = inv.code; salvar(); log("convite permanente criado: discord.gg/" + inv.code); }
  if (!estado.widgetLigado) {
    await guild.setWidgetSettings({ enabled: true, channel: boas }).then(() => { estado.widgetLigado = true; salvar(); log("widget do servidor ligado (a página do site pega o convite)"); })
      .catch((e) => log("widget: " + e.message));
  }
  if (estado.canais?.convite) await painelFixo("convite", conteudoConvite());
}
// Webhook em #alertas: o monitor do GitHub avisa por ele mesmo com os dois PCs desligados.
async function garantirWebhookMonitor() {
  const c = await canal("alertas");
  if (!c || estado.webhookMonitor === c.id) return;
  const ws = await c.fetchWebhooks().catch(() => null);
  const wh = ws?.find((w) => w.name === "Monitor do bot" && w.token) || await c.createWebhook({ name: "Monitor do bot", reason: "Alerta quando o bot cair" });
  await db.definir("botKaren", "monitor", { webhook: wh.url });
  estado.webhookMonitor = c.id; salvar();
  log("alerta de bot fora do ar ligado (#alertas)");
}
const urlConvite = () => (estado.convite ? `https://discord.gg/${estado.convite}` : "");
function conteudoConvite() {
  return { embeds: [new EmbedBuilder().setColor(COR).setTitle("💌 Convide suas amigas!")
    .setDescription(["Conhece alguém que ama perfumes e cosméticos? Manda o convite! 🌸", "", `**${urlConvite()}**`, "", "Ou pelo site: **italoinfotec.com.br/karen/discord**"].join("\n"))],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Abrir convite").setEmoji("🔗").setURL(urlConvite() || SITE),
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Loja da Karen").setEmoji("🛍️").setURL(SITE + "/"))] };
}

// Status para o atalho "Status" do PC.
http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: true, papel, pc: PC, revendi: estadoRevendi(), crediario: crediario.length, discordReady: client.isReady(), firebase: db.firestoreConfigurado(), servidorMontado: Boolean(estado.canais?.grupos), grupos: grupos.size, ultimoCiclo, ultimoErro }));
}).listen(PORTA, "127.0.0.1", () => log(`status em http://127.0.0.1:${PORTA}/health`));

// ---------------------------------------------------------------- revezamento entre PCs (regras em revezamento.js)
const revezamento = criarRevezamento({ db, pc: PC, prioridade: PRIORIDADE, idPC: "pc-" + slug(PC),
  // O outro PC começa do estado mais novo (sem esperar os 5 s da cópia automática).
  antesDeEntregar: async () => estado._salvoEm && copiarEstado().catch((e) => log("cópia do estado falhou: " + e.message)) });
/** /servidor trocar-pc: entrega o bot para o outro PC que estiver ligado de reserva. */
async function passarParaOutroPC(quem) {
  const alvo = await revezamento.passarParaOutro();
  if (!alvo) return "⚠️ Nenhum outro PC está ligado de reserva agora (o bot precisa estar instalado e o PC ligado).";
  setTimeout(() => { client.destroy(); process.exit(0); }, 3000);
  await avisarLog(`🔁 ${quem} passou o bot de **${PC}** para **${alvo}** (troca manual; fica lá até o próximo /servidor trocar-pc ou até aquele PC parar).`).catch(() => {});
  return `🔁 Passando o bot para **${alvo}**. Em uns 30 segundos ele volta a responder de lá.`;
}

async function iniciar() {
  if (!db.firestoreConfigurado()) { papel = "principal"; await carregarEstado(); return client.login(TOKEN); }
  let aviso = "", ultimoSinal = 0;
  for (;;) {
    let r;
    try { r = await revezamento.assumir(); } catch (e) { r = { ok: false, dono: "?", erro: e.message }; }
    if (r.ok) break;
    papel = "reserva";
    if (Date.now() - ultimoSinal >= SINAL_RESERVA) { ultimoSinal = Date.now(); await revezamento.sinal(papel).catch(() => {}); }
    // Se o PC principal não tem o login do Revendi e este tem, a leitura do Revendi roda daqui
    // (só grava no Firebase; o principal posta no Discord).
    if (revendiAtivo()) {
      try {
        const st = await db.obter("botKaren", "status");
        if (!st?.revendi) await sincronizarRevendi((t) => log("reserva · " + t));
      } catch (e) { log("reserva · Revendi: " + e.message); }
    }
    const msg = r.erro ? `reserva: sem acesso ao Firebase (${r.erro}); tentando de novo` : `reserva: o PC "${r.dono}" está com o bot; assumo se ele ficar ${LIDER_EXPIRA / 1000} s sem sinal`;
    if (msg !== aviso) { log(msg); aviso = msg; }
    await new Promise((ok) => setTimeout(ok, BATIDA_RESERVA));
  }
  papel = "principal";
  log(`principal: este PC (${PC}) está com o bot (prioridade ${PRIORIDADE}${revezamento.fixo() ? ", troca manual" : ""})`);
  // Se outro PC assumiu ou pediu o bot (o preferido voltou), sai e volta como reserva.
  // Falha do Firebase (cota, internet) não derruba: continua principal e tenta de novo na próxima batida.
  let renovando = false;
  setInterval(async () => {
    if (renovando) return;
    renovando = true;
    try {
      const r = await revezamento.assumir();
      if (!r.ok) {
        log(r.entregou ? `entregando o bot para "${r.dono}" (PC preferido voltou); este volta para a reserva` : `o PC "${r.dono}" assumiu o bot; este volta para a reserva`);
        if (r.entregou) await avisarLog(`🔁 O PC **${r.dono}** voltou e pegou o bot de volta (${PC} fica de reserva).`).catch(() => {});
        client.destroy(); process.exit(0);
      }
    } catch (e) { log("revezamento (continuo principal): " + e.message); }
    finally { renovando = false; }
  }, BATIDA_PRINCIPAL);
  await carregarEstado();
  return client.login(TOKEN);
}
iniciar();
