// Estrutura do servidor da Karen: cargos, categorias e canais.
// /servidor montar apaga TODOS os canais e cargos antigos (do High OS) e cria tudo do zero.
import { ChannelType, PermissionFlagsBits as P } from "discord.js";

export const CARGOS = [
  { chave: "dona", nome: "👑 Karen", cor: 0xab4c78, hoist: true },
  { chave: "admin", nome: "🛠️ Admin", cor: 0x612746, hoist: true },
  { chave: "atendente", nome: "💼 Atendente", cor: 0x3d8f8a, hoist: true },
  { chave: "financeiro", nome: "💰 Financeiro", cor: 0x3f7d4e, hoist: true },
  { chave: "consorciada", nome: "💳 Consorciada", cor: 0xd4a72c, hoist: false },
  { chave: "cliente", nome: "🌸 Cliente", cor: 0xf3a6c4, hoist: false },
];

// Karen e Admin veem tudo. `quem`: quais outros cargos da equipe veem o canal (sem `quem` = Atendente e Financeiro).
export const EQUIPE_TODA = ["atendente", "financeiro"];
// tipo: texto | forum | anuncio. area: equipe (só Karen/Admin) | clientes (oculta até abrir).
export const ESTRUTURA = [
  { categoria: "📊 PAINEL", area: "equipe", canais: [
    { chave: "hoje", quem: ["financeiro"], nome: "🌸・hoje", topico: "Painel ao vivo do dia: vendas, meta do mês, crediário, consórcio, entregas e aniversários. Atualiza sozinho." },
    { chave: "resumo", quem: ["financeiro"], nome: "📋・resumo-do-dia", topico: "Todo dia às 8h: parcelas do mês, atrasos, renovações e pedidos da loja." },
    { chave: "alertas", nome: "🔔・alertas", topico: "Avisos na hora: pedidos da loja, renovações, reservas e erros do bot." },
  ] },
  { categoria: "🛍️ REVENDI", area: "equipe", canais: [
    { chave: "rvVendas", quem: ["financeiro"], nome: "💰・vendas", topico: "Cada venda lançada no Revendi: cliente, itens, valor, lucro e entrega, com agradecimento pronto no WhatsApp." },
    { chave: "crediario", quem: ["financeiro"], nome: "💳・crediario", topico: "Todo dia às 9h: parcelas do crediário que vencem hoje e as atrasadas, com cobrança pronta no WhatsApp." },
    { chave: "rvEntregas", nome: "🚚・entregas", topico: "Painel sempre atualizado com as vendas ainda não entregues no Revendi e há quantos dias esperam." },
    { chave: "rvEstoque", nome: "📦・estoque", topico: "Painel do estoque: vencendo nos próximos 60 dias, esgotados que vendem e produtos parados." },
    { chave: "rvAniversarios", nome: "🎂・aniversarios", topico: "Aniversariantes do dia (8h) e da semana (segunda), com parabéns pronto no WhatsApp." },
    { chave: "rvReativar", nome: "💌・clientes-sumidas", topico: "Toda segunda: clientes sem comprar há mais de 60 dias, com mensagem pronta para chamar de volta." },
    { chave: "rvDesempenho", quem: ["financeiro"], nome: "📈・desempenho", topico: "Toda segunda: a semana em números (vendas, lucro, ticket, campeões). No dia 1: o mês." },
  ] },
  { categoria: "🤝 CONSÓRCIO", area: "equipe", canais: [
    { chave: "grupos", quem: ["financeiro"], nome: "📁・grupos", tipo: "forum", topico: "Um tópico por grupo, sempre atualizado com membros, parcelas e atrasos. Configure os grupos no painel." },
    { chave: "comprovantes", quem: ["financeiro"], nome: "🧾・comprovantes", topico: "Cole aqui o print do Pix: o bot pergunta de quem é e já dá baixa na parcela." },
    { chave: "cobrancas", quem: ["financeiro"], nome: "📲・cobrancas", topico: "Lembrete 2 dias antes do vencimento e cobranças no dia seguinte, com WhatsApp pronto e baixa." },
    { chave: "pagamentos", quem: ["financeiro"], nome: "✅・pagamentos", topico: "Registro de cada parcela marcada como paga (pelo painel ou pelo bot)." },
    { chave: "resgates", quem: ["financeiro"], nome: "🎁・resgates", topico: "Resgates de prêmio registrados." },
  ] },
  { categoria: "📥 FORMULÁRIOS DO SITE", area: "equipe", canais: [
    { chave: "renovacoes", quem: ["financeiro"], nome: "🔁・renovacoes", topico: "Respostas do formulário de renovação (nota, críticas, sugestões e se renova)." },
    { chave: "reservas", quem: ["financeiro"], nome: "📝・banco-de-reserva", topico: "Quem quer entrar no próximo grupo, pelo site." },
  ] },
  { categoria: "🛍️ LOJA DO SITE", area: "equipe", canais: [
    { chave: "pedidos", nome: "🛒・pedidos-da-loja", topico: "Pedidos feitos no carrinho da loja (Pix). Confirme o Pix no painel." },
    { chave: "sacola", nome: "🎁・sacola-misteriosa", topico: "Solicitações da Sacola Misteriosa." },
    { chave: "roleta", nome: "🎡・roleta", topico: "Cupons ganhos na roleta da Black Friday." },
  ] },
  { categoria: "🗂️ ADMIN", area: "equipe", canais: [
    { chave: "comandos", quem: ["financeiro"], nome: "🎛️・central", topico: "Central com botões (respostas só para você). Mensagens digitadas aqui somem em 1 minuto." },
    { chave: "logs", quem: [], nome: "🧾・logs-do-bot", topico: "O que o bot fez e eventuais erros." },
  ] },
  // acesso (área das clientes): publico = qualquer pessoa que entrar vê (só lê); clientes = Cliente e Consorciada leem;
  // conversa = Cliente e Consorciada escrevem; consorciadas = só Consorciada; voz = call que Cliente e Consorciada entram e falam.
  { categoria: "🌸 ÁREA DAS CLIENTES", area: "clientes", canais: [
    { chave: "boasvindas", nome: "👋・boas-vindas", acesso: "publico", topico: "Bem-vinda à Karen Martins Cosméticos! Toque em 🌸 Entrar para ver o restante." },
    { chave: "comofunciona", nome: "ℹ️・como-funciona", acesso: "publico", topico: "Como comprar, pagar e receber · consórcio · loja do site." },
    { chave: "vitrine", nome: "🛍️・pronta-entrega", acesso: "publico", topico: "O que a Karen tem agora para entrega rápida. Escolha em 🛒 Quero este e abrimos seu pedido." },
    { chave: "novidades", nome: "✨・novidades", acesso: "publico", topico: "Chegou no estoque, lançamentos e promoções." },
    { chave: "convite", nome: "💌・convide-amigas", acesso: "publico", topico: "Link para convidar amigas para o Discord da Karen." },
    { chave: "abrirticket", nome: "🎫・abrir-ticket", acesso: "clientes", topico: "Fale com a Karen em particular: pedidos, consórcio, pagamento, troca. Só você e a equipe veem o ticket." },
    { chave: "meuconsorcio", nome: "💳・meu-consorcio", acesso: "consorciadas", topico: "Use /minhas-parcelas para ver a sua situação (só você vê)." },
    { chave: "callespera", nome: "⏳ Aguardando atendimento", tipo: "voz", acesso: "espera", topico: "", adotar: ["aguard", "espera"] },
  ] },
  // Tickets: cada ticket vira um canal privado aqui (cliente + equipe). Fechados vão para o histórico.
  { categoria: "🎫 TICKETS", area: "equipe", canais: [
    { chave: "ticketsFechados", nome: "🗂️・tickets-fechados", topico: "Histórico: a conversa de cada ticket fechado (arquivo .zip com a conversa em HTML)." },
  ] },
  // Calls de atendimento: só a equipe vê. A cliente entra em ⏳ Aguardando e a equipe puxa ela para cá (botão no aviso).
  { categoria: "🎧 ATENDIMENTO", area: "equipe", canais: [
    // adotar: usa a call que já existe com esse pedaço no nome (não cria outra). opcional: só adota, nunca cria.
    { chave: "callatend1", nome: "🎧 Atendimento 01", tipo: "voz", topico: "", adotar: ["atendimento", "suporte"] },
    { chave: "callatend2", nome: "🎧 Atendimento 02", tipo: "voz", topico: "", adotar: ["atendimento", "suporte"], opcional: true },
    { chave: "callatend3", nome: "🎧 Atendimento 03", tipo: "voz", topico: "", adotar: ["atendimento", "suporte"], opcional: true },
    { chave: "callequipe", nome: "🗣️ Equipe", tipo: "voz", topico: "", adotar: ["equipe", "vendas", "reuni"], opcional: true },
    { chave: "callequipe2", nome: "🗣️ Equipe 2", tipo: "voz", topico: "", adotar: ["equipe", "vendas", "reuni"], opcional: true },
  ] },
];

const EQUIPE = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks, P.AddReactions, P.UseApplicationCommands,
  P.CreatePublicThreads, P.SendMessagesInThreads, P.ManageMessages, P.ManageThreads];
const LEITURA_CLIENTE = [P.ViewChannel, P.ReadMessageHistory, P.UseApplicationCommands];
const CONVERSA_CLIENTE = [...LEITURA_CLIENTE, P.SendMessages, P.AttachFiles, P.EmbedLinks, P.AddReactions];
const VOZ_CLIENTE = [P.ViewChannel, P.Connect, P.Speak, P.Stream, P.UseVAD, P.SendMessages, P.ReadMessageHistory];
const VOZ_EQUIPE = [P.Connect, P.Speak, P.Stream, P.UseVAD, P.MuteMembers, P.MoveMembers, P.DeafenMembers, P.PrioritySpeaker];

/** Cargos criados à mão que contam como Atendente (Equipe, Vendas, Vendedora, Suporte, Staff, Colaboradora…): nunca veem o financeiro. */
export const RE_EQUIPE = /equipe|vend|suporte|atend|staff|colab|moder|gerent/i;
export function cargosEquipeExtras(guild, cargos = {}) {
  const nossos = new Set(Object.values(cargos).filter(Boolean).map((r) => r.id || r));
  return [...(guild.roles?.cache?.values() || [])].filter((r) => !r.managed && r.id !== guild.roles.everyone.id && !nossos.has(r.id) && RE_EQUIPE.test(r.name));
}
/** Permissões de um canal. `canal` (opcional) traz o `acesso` dos canais da área das clientes. */
export function permissoes(guild, area, cargos, clientesAbertos, canal = null) {
  const lista = [
    { id: guild.roles.everyone.id, deny: [P.ViewChannel] },
    { id: guild.members.me.id, allow: [...EQUIPE, ...VOZ_EQUIPE, P.ManageChannels, P.ManageRoles] },
    { id: cargos.dona.id, allow: [...EQUIPE, ...VOZ_EQUIPE] },
    { id: cargos.admin.id, allow: [...EQUIPE, ...VOZ_EQUIPE] },
  ];
  const quem = canal?.quem || EQUIPE_TODA;
  for (const k of quem) if (cargos[k]) lista.push({ id: cargos[k].id, allow: [...EQUIPE, ...VOZ_EQUIPE] });
  if (quem.includes("atendente")) for (const r of cargosEquipeExtras(guild, cargos)) lista.push({ id: r.id, allow: [...EQUIPE, ...VOZ_EQUIPE] });
  if (area !== "clientes" || !clientesAbertos) return lista;
  const acesso = canal?.acesso || "clientes";
  const ambos = (allow, deny = []) => { lista.push({ id: cargos.cliente.id, allow, deny }, { id: cargos.consorciada.id, allow, deny }); };
  if (acesso === "publico") { lista[0] = { id: guild.roles.everyone.id, allow: [P.ViewChannel, P.ReadMessageHistory], deny: [P.SendMessages, P.AddReactions, P.CreatePublicThreads] }; ambos(LEITURA_CLIENTE, [P.SendMessages]); }
  else if (acesso === "conversa") ambos(CONVERSA_CLIENTE);
  else if (acesso === "voz") ambos(VOZ_CLIENTE);
  // espera: a cliente vê e entra, mas não fala, não escreve e não transmite (só aguarda ser puxada).
  else if (acesso === "espera") ambos([P.ViewChannel, P.Connect], [P.Speak, P.SendMessages, P.Stream, P.UseVAD, P.AddReactions, P.UseApplicationCommands, P.UseEmbeddedActivities, P.UseSoundboard]);
  else if (acesso === "consorciadas") lista.push({ id: cargos.consorciada.id, allow: LEITURA_CLIENTE, deny: [P.SendMessages] });
  else ambos(LEITURA_CLIENTE, [P.SendMessages]);
  return lista;
}
const tipoDiscord = (c) => c.tipo === "voz" ? ChannelType.GuildVoice : c.tipo === "forum" ? ChannelType.GuildForum : ChannelType.GuildText;
const opcoesCanal = (c, cat, perms) => ({ name: c.nome, type: tipoDiscord(c), parent: cat.id, ...(c.tipo === "voz" ? {} : { topic: c.topico }), permissionOverwrites: perms });

/** Acesso da categoria: só quem vê TODOS os canais dela (canal criado à mão ali dentro não vaza para os outros). */
const doBloco = (bloco) => bloco.area === "equipe" ? { quem: EQUIPE_TODA.filter((k) => bloco.canais.every((c) => (c.quem || EQUIPE_TODA).includes(k))) } : null;

/** Cria os cargos da equipe que faltam (versões novas). Devolve os ids novos. */
export async function completarCargos(guild, estado, log = () => {}) {
  await guild.roles.fetch();
  const novos = {};
  for (const c of CARGOS.filter((x) => EQUIPE_TODA.includes(x.chave))) {
    if (guild.roles.cache.get(estado.cargos?.[c.chave])) continue;
    const r = guild.roles.cache.find((x) => x.name === c.nome) ||
      await guild.roles.create({ name: c.nome, colors: { primaryColor: c.cor }, hoist: c.hoist, mentionable: false, reason: "Cargo da equipe" });
    novos[c.chave] = r.id; log("cargo da equipe: " + c.nome);
  }
  return novos;
}
/** Aplica o acesso de cada cargo aos canais da equipe e aos tickets abertos. Mantém liberações dadas à mão a
 *  pessoas ou a cargos que não são da equipe. Devolve quantos canais falharam. */
export async function aplicarAcessosEquipe(guild, estado, tickets = [], log = () => {}) {
  await guild.channels.fetch();
  const cargos = Object.fromEntries(Object.entries(estado.cargos || {}).map(([k, id]) => [k, guild.roles.cache.get(id)]));
  if (!cargos.dona || !cargos.admin) throw new Error("cargos não encontrados");
  const nossos = new Set([guild.roles.everyone.id, guild.members.me.id, ...Object.values(cargos).filter(Boolean).map((r) => r.id), ...cargosEquipeExtras(guild, cargos).map((r) => r.id)]);
  const alvos = new Map();
  for (const bloco of ESTRUTURA.filter((b) => b.area === "equipe")) {
    for (const c of bloco.canais) {
      const ch = guild.channels.cache.get(estado.canais?.[c.chave]);
      if (!ch) continue;
      if (ch.parent && ch.parent.name === bloco.categoria) alvos.set(ch.parent, doBloco(bloco));
      alvos.set(ch, c);
    }
  }
  for (const id of tickets) { const ch = guild.channels.cache.get(id); if (ch) alvos.set(ch, null); }
  let falhas = 0;
  for (const [ch, c] of alvos) {
    const manuais = [...ch.permissionOverwrites.cache.values()].filter((o) => !nossos.has(o.id)).map((o) => ({ id: o.id, type: o.type, allow: o.allow, deny: o.deny }));
    try { await ch.permissionOverwrites.set([...permissoes(guild, "equipe", cargos, false, c), ...manuais]); }
    catch (e) { falhas++; log(`acesso de ${ch.name}: ${e.message}`); }
  }
  return falhas;
}

/** Apaga canais e cargos antigos e cria a estrutura. Devolve { canais: {chave: id}, cargos: {chave: id}, preservados: [] }. */
export async function montarServidor(guild, log = () => {}) {
  await guild.channels.fetch();
  await guild.roles.fetch();
  const eu = guild.members.me;
  const preservados = [];

  // 1) Canais antigos: todos.
  const guardar = () => false;
  const canais = [...guild.channels.cache.values()];
  for (const c of canais.filter((c) => c.type !== ChannelType.GuildCategory)) {
    if (guardar(c)) { preservados.push(c.name); continue; }
    try { await c.delete("Reorganização: servidor da Karen Cosméticos"); } catch (e) { log("não apaguei o canal " + c.name + ": " + e.message); }
  }
  for (const c of canais.filter((c) => c.type === ChannelType.GuildCategory)) {
    const temGuardado = [...guild.channels.cache.values()].some((x) => x.parentId === c.id && guardar(x));
    if (temGuardado) continue;
    try { await c.delete("Reorganização"); } catch (e) { log("não apaguei a categoria " + c.name + ": " + e.message); }
  }

  // 2) Cargos antigos que o bot consegue apagar (abaixo dele, não gerenciados por integração).
  for (const r of [...guild.roles.cache.values()]) {
    if (r.id === guild.roles.everyone.id || r.managed || r.position >= eu.roles.highest.position) continue;
    try { await r.delete("Reorganização"); } catch (e) { log("não apaguei o cargo " + r.name + ": " + e.message); }
  }

  // 3) Cargos novos.
  const cargos = {};
  for (const c of CARGOS) {
    cargos[c.chave] = await guild.roles.create({ name: c.nome, colors: { primaryColor: c.cor }, hoist: c.hoist, mentionable: false, reason: "Servidor da Karen" });
  }

  // 4) Categorias e canais.
  const ids = {};
  for (const bloco of ESTRUTURA) {
    const cat = await guild.channels.create({ name: bloco.categoria, type: ChannelType.GuildCategory, permissionOverwrites: permissoes(guild, bloco.area, cargos, false, doBloco(bloco)) });
    for (const c of bloco.canais) {
      const tipo = tipoDiscord(c);
      const opcoes = opcoesCanal(c, cat, permissoes(guild, bloco.area, cargos, false, c));
      let canal;
      try { canal = await guild.channels.create(opcoes); }
      catch (e) {
        if (tipo !== ChannelType.GuildForum) throw e;
        log("fórum indisponível neste servidor, usando canal de texto: " + e.message);
        canal = await guild.channels.create({ ...opcoes, type: ChannelType.GuildText });
      }
      ids[c.chave] = canal.id;
    }
  }
  if (preservados.length) {
    const sistema = await guild.channels.create({ name: "🔒 SISTEMA (não mexer)", type: ChannelType.GuildCategory, permissionOverwrites: permissoes(guild, "equipe", cargos, false) });
    for (const c of guild.channels.cache.filter((x) => guardar(x)).values()) { try { await c.setParent(sistema.id, { lockPermissions: false }); } catch {} }
  }
  try { await guild.setName("Karen Martins Cosméticos"); } catch (e) { log("não renomeei o servidor: " + e.message); }

  return { canais: ids, cargos: Object.fromEntries(Object.entries(cargos).map(([k, r]) => [k, r.id])), preservados };
}

/** Mostra ou esconde a Área das Clientes para os cargos Cliente e Consorciada. */
export async function alternarAreaClientes(guild, estado, abrir) {
  const cargos = Object.fromEntries(Object.entries(estado.cargos || {}).map(([k, id]) => [k, guild.roles.cache.get(id)]));
  if (!cargos.cliente || !cargos.consorciada || !cargos.dona || !cargos.admin) throw new Error("cargos não encontrados; rode /servidor montar");
  const bloco = ESTRUTURA.find((b) => b.area === "clientes");
  const alvos = bloco.canais.map((c) => [c, guild.channels.cache.get(estado.canais?.[c.chave])]).filter(([, ch]) => ch);
  const cat = alvos[0]?.[1]?.parent;
  if (cat) await cat.permissionOverwrites.set(permissoes(guild, "clientes", cargos, abrir, { acesso: "clientes" }));
  for (const [c, ch] of alvos) await ch.permissionOverwrites.set(permissoes(guild, "clientes", cargos, abrir, c));
}

/** Cria os canais que faltam (versões novas do bot) sem mexer no resto. Devolve os ids novos. */
export async function completarCanais(guild, estado, log = () => {}) {
  await guild.channels.fetch();
  const cargos = Object.fromEntries(Object.entries(estado.cargos || {}).map(([k, id]) => [k, guild.roles.cache.get(id)]));
  if (!cargos.dona || !cargos.admin || !cargos.cliente || !cargos.consorciada) return {};
  const novos = {};
  const usados = new Set(Object.values(estado.canais || {}));
  const norm = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  for (const bloco of ESTRUTURA) {
    for (const c of bloco.canais) {
      if (estado.canais?.[c.chave] && guild.channels.cache.get(estado.canais[c.chave])) continue;
      if (c.adotar) {
        const achado = [...guild.channels.cache.values()].filter((x) => x.type === tipoDiscord(c) && !usados.has(x.id) && !novos[c.chave])
          .filter((x) => c.adotar.some((k) => norm(x.name).includes(k)) && !(c.chave !== "callespera" && /aguard|espera/.test(norm(x.name))))
          .sort((a, b) => a.position - b.position)[0];
        if (achado) {
          try { await achado.permissionOverwrites.set(permissoes(guild, bloco.area, cargos, bloco.area === "clientes" && estado.clientesAbertos, c)); } catch (e) { log("permissões de " + achado.name + ": " + e.message); }
          novos[c.chave] = achado.id; usados.add(achado.id);
          log(`call adotada: ${achado.name} (${bloco.area === "clientes" ? "clientes entram" : "só a equipe"})`);
          continue;
        }
        if (c.opcional) continue;
      }
      const irmao = bloco.canais.map((x) => guild.channels.cache.get(estado.canais?.[x.chave])).find(Boolean);
      let cat = irmao?.parent || guild.channels.cache.find((x) => x.type === ChannelType.GuildCategory && x.name === bloco.categoria);
      if (!cat) cat = await guild.channels.create({ name: bloco.categoria, type: ChannelType.GuildCategory, permissionOverwrites: permissoes(guild, bloco.area, cargos, estado.clientesAbertos, doBloco(bloco)) });
      try {
        const canal = await guild.channels.create(opcoesCanal(c, cat, permissoes(guild, bloco.area, cargos, bloco.area === "clientes" && estado.clientesAbertos, c)));
        novos[c.chave] = canal.id;
        log("canal novo criado: " + c.nome);
      } catch (e) { log("não criei o canal " + c.nome + ": " + e.message); }
    }
  }
  return novos;
}

/** Mapa do servidor: cada categoria/canal/call e quem consegue ver (todos, clientes, consorciadas, só equipe). */
export async function mapaServidor(guild, estado) {
  await guild.channels.fetch();
  const cargo = (k) => guild.roles.cache.get(estado.cargos?.[k]);
  const quem = (ch) => {
    const ve = (r) => r && ch.permissionsFor(r)?.has(P.ViewChannel);
    const fala = (r) => r && ch.permissionsFor(r)?.has(ch.isVoiceBased?.() ? P.Connect : P.SendMessages);
    if (ve(guild.roles.everyone)) return fala(guild.roles.everyone) ? "todos (entram/escrevem)" : "todos (só veem)";
    if (ve(cargo("cliente"))) return fala(cargo("cliente")) ? "clientes (entram/escrevem)" : "clientes (só veem)";
    if (ve(cargo("consorciada"))) return "só consorciadas";
    return "só equipe";
  };
  const gerenciados = new Set(Object.values(estado.canais || {}));
  const tipo = (ch) => ch.type === ChannelType.GuildVoice ? "call" : ch.type === ChannelType.GuildStageVoice ? "palco" : ch.type === ChannelType.GuildForum ? "fórum" : "texto";
  const todos = [...guild.channels.cache.values()].filter((c) => !c.isThread?.());
  const cats = todos.filter((c) => c.type === ChannelType.GuildCategory).sort((a, b) => a.position - b.position);
  const linha = (ch) => ({ id: ch.id, nome: ch.name, tipo: tipo(ch), quemVe: quem(ch), doBot: gerenciados.has(ch.id) });
  const out = [{ categoria: "(sem categoria)", canais: todos.filter((c) => !c.parentId && c.type !== ChannelType.GuildCategory).sort((a, b) => a.position - b.position).map(linha) }];
  for (const cat of cats) out.push({ categoria: cat.name, quemVe: quem(cat), canais: todos.filter((c) => c.parentId === cat.id).sort((a, b) => a.position - b.position).map(linha) });
  return out.filter((b) => b.canais.length || b.categoria !== "(sem categoria)");
}
