// /setup — monta (ou atualiza) o servidor inteiro. Pode rodar quantas
// vezes quiser: o que já existe é reaproveitado, nada é duplicado.
const { ChannelType, PermissionFlagsBits: P } = require('discord.js');
const C = require('./config');
const store = require('./store');
const paineis = require('./paineis');
const { log } = require('./util');

function estrutura() {
  const vitrines = C.servicos.filter((s) => s.canal).map((s) => ({ key: `srv_${s.id}`, nome: s.canal, perm: 'leitura', painel: () => paineis.vitrine(s) }));
  return [
    { key: 'catInicio', nome: '📌 INÍCIO', perm: 'leitura', canais: [
      { key: 'boasVindas', nome: '👋・boas-vindas', perm: 'leitura', painel: paineis.boasVindas },
      { key: 'regras', nome: '📜・regras', perm: 'leitura', painel: paineis.regras },
      { key: 'avisos', nome: '📢・avisos', perm: 'leitura' },
      { key: 'links', nome: '🌐・site-e-contatos', perm: 'leitura', painel: paineis.links },
      { key: 'convite', nome: '🔗・convite', perm: 'leitura' },
    ] },
    { key: 'catServicos', nome: '🛠️ SERVIÇOS', perm: 'leitura', canais: [
      ...vitrines,
      { key: 'ferramentas', nome: '🧰・ferramentas-gratis', perm: 'leitura', painel: paineis.ferramentas },
    ] },
    { key: 'catAtendimento', nome: '🎫 ATENDIMENTO', perm: 'leitura', canais: [
      { key: 'abrirTicket', nome: '🎫・abrir-ticket', perm: 'leitura', painel: paineis.painelTicket },
      { key: 'diagnostico', nome: '🩺・diagnostico-rapido', perm: 'leitura', painel: paineis.painelDiagnostico },
      { key: 'acompanharOs', nome: '🔎・acompanhar-os', perm: 'leitura', painel: paineis.painelOS },
      { key: 'avaliacoes', nome: '⭐・avaliacoes', perm: 'leitura' },
      { key: 'duvidas', nome: '💬・duvidas-gerais', perm: 'chat' },
    ] },
    { key: 'catCalls', nome: '🔊 CALLS DE ATENDIMENTO', perm: 'leitura', canais: [
      { key: 'aguardando', nome: '🕐 Aguardando Atendimento', tipo: 'voz', perm: 'aguardando', painel: paineis.avisoAguardando },
      { key: 'atendimento1', nome: '🎧 Atendimento 01', tipo: 'voz', perm: 'atendimento' },
      { key: 'atendimento2', nome: '🎧 Atendimento 02', tipo: 'voz', perm: 'atendimento' },
      { key: 'atendimento3', nome: '🎧 Atendimento 03', tipo: 'voz', perm: 'atendimento' },
    ] },
    { key: 'catTickets', nome: '🎟️ TICKETS ABERTOS', perm: 'privado', canais: [] },
    { key: 'catEquipe', nome: '🔒 EQUIPE', perm: 'privado', canais: [
      { key: 'equipeChat', nome: '💬・equipe', perm: 'privado' },
      { key: 'fila', nome: '🔔・fila-de-atendimento', perm: 'privado' },
      { key: 'pedidosSite', nome: '🌐・pedidos-do-site', perm: 'privado' },
      { key: 'relatorios', nome: '📊・relatorios', perm: 'privado' },
      { key: 'logs', nome: '📁・logs-tickets', perm: 'privado' },
      { key: 'statusBot', nome: '🤖・status-do-bot', perm: 'privado' },
      { key: 'equipeVoz', nome: '🔊 Sala da Equipe', tipo: 'voz', perm: 'privado' },
    ] },
  ];
}

function presets(guild, cfg, botId) {
  const todos = guild.roles.everyone.id;
  const eq = cfg.ids.cargoEquipe;
  const bot = { id: botId, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.EmbedLinks, P.AttachFiles, P.ManageChannels, P.ManageMessages, P.ManageRoles, P.Connect, P.Speak, P.MoveMembers] };
  return {
    leitura: [
      { id: todos, allow: [P.ViewChannel, P.ReadMessageHistory, P.AddReactions], deny: [P.SendMessages, P.CreatePublicThreads, P.CreatePrivateThreads] },
      { id: eq, allow: [P.SendMessages] },
      bot,
    ],
    chat: [
      { id: todos, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles] },
      bot,
    ],
    privado: [
      { id: todos, deny: [P.ViewChannel] },
      { id: eq, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.Connect, P.Speak] },
      bot,
    ],
    // Cliente vê e entra, mas não fala nem escreve
    aguardando: [
      { id: todos, allow: [P.ViewChannel, P.Connect], deny: [P.Speak, P.SendMessages, P.Stream] },
      { id: eq, allow: [P.Speak, P.SendMessages, P.MoveMembers, P.MuteMembers] },
      bot,
    ],
    // Cliente não vê — só entra quando a equipe puxa
    atendimento: [
      { id: todos, deny: [P.ViewChannel, P.Connect] },
      { id: eq, allow: [P.ViewChannel, P.Connect, P.Speak, P.Stream, P.SendMessages, P.MoveMembers, P.MuteMembers] },
      bot,
    ],
  };
}

async function garantirCargo(guild, cfg, key, def, permissoes = []) {
  let r = cfg.ids[key] && guild.roles.cache.get(cfg.ids[key]);
  if (!r) r = guild.roles.cache.find((x) => x.name === def.nome);
  if (!r) {
    r = await guild.roles.create({ name: def.nome, color: def.cor, hoist: true, mentionable: false, permissions: permissoes, reason: 'Setup Ítalo InfoTec' });
  }
  cfg.ids[key] = r.id;
  return r;
}

// Uma vez por servidor: só o bot (Administrador) marca os cargos; antes, qualquer cliente podia chamar toda a equipe.
async function ajustarCargos(guild) {
  const cfg = await store.getConfig();
  if (cfg.cargosAjustados || !guild.members.me?.permissions.has(P.MentionEveryone)) return;
  await guild.roles.fetch();
  for (const k of ['cargoEquipe', 'cargoCliente', 'cargoNovidades']) {
    const r = guild.roles.cache.get(cfg.ids[k]);
    if (r?.mentionable) await r.setMentionable(false, 'Só o bot marca este cargo');
  }
  await store.salvarConfig({ ...cfg, cargosAjustados: true });
}

async function garantirCanal(guild, cfg, def, parentId, overwrites) {
  const type = def.tipo === 'cat' ? ChannelType.GuildCategory : def.tipo === 'voz' ? ChannelType.GuildVoice : ChannelType.GuildText;
  let ch = cfg.ids[def.key] && guild.channels.cache.get(cfg.ids[def.key]);
  if (!ch) ch = guild.channels.cache.find((c) => c.name === def.nome && c.type === type);
  if (!ch) {
    ch = await guild.channels.create({ name: def.nome, type, parent: parentId || undefined, permissionOverwrites: overwrites, reason: 'Setup Ítalo InfoTec' });
  } else {
    if (parentId && ch.parentId !== parentId) await ch.setParent(parentId, { lockPermissions: false });
    await ch.permissionOverwrites.set(overwrites);
  }
  cfg.ids[def.key] = ch.id;
  return ch;
}

async function publicar(canal, cfg, chave, payload) {
  const idMsg = cfg.mensagens[chave];
  if (idMsg) {
    const m = await canal.messages.fetch(idMsg).catch(() => null);
    if (m) { await m.edit(payload); return m; }
  }
  const m = await canal.send(payload);
  cfg.mensagens[chave] = m.id;
  return m;
}

async function montarServidor(guild) {
  const cfg = await store.getConfig(true);
  await guild.roles.fetch();
  await guild.channels.fetch();
  const relatorio = [];

  await garantirCargo(guild, cfg, 'cargoEquipe', C.cargos.equipe, [P.MoveMembers, P.MuteMembers, P.ManageMessages, P.ManageNicknames]);
  await garantirCargo(guild, cfg, 'cargoCliente', C.cargos.cliente);
  await garantirCargo(guild, cfg, 'cargoNovidades', C.cargos.novidades);
  relatorio.push('✅ Cargos: Equipe Técnica, Cliente, Novidades');

  const pre = presets(guild, cfg, guild.client.user.id);
  for (const cat of estrutura()) {
    const categoria = await garantirCanal(guild, cfg, { ...cat, tipo: 'cat' }, null, pre[cat.perm]);
    for (const def of cat.canais) {
      const ch = await garantirCanal(guild, cfg, def, categoria.id, pre[def.perm]);
      if (def.painel) await publicar(ch, cfg, def.key, def.painel());
    }
    relatorio.push(`✅ ${cat.nome} (${cat.canais.length} canais)`);
  }

  // Convite permanente (para o canal 🎫・abrir-ticket) + widget usado pela página italoinfotec.com.br/discord
  const abrir = guild.channels.cache.get(cfg.ids.abrirTicket);
  let inv = cfg.conviteCodigo ? await guild.client.fetchInvite(cfg.conviteCodigo).catch(() => null) : null;
  if (!inv && abrir) inv = await abrir.createInvite({ maxAge: 0, maxUses: 0, unique: true, reason: 'Convite permanente Ítalo InfoTec' });
  if (inv) {
    cfg.conviteCodigo = inv.code;
    const url = `https://discord.gg/${inv.code}`;
    await publicar(guild.channels.cache.get(cfg.ids.convite), cfg, 'convite', paineis.convite(url));
    relatorio.push(`🔗 Convite permanente: ${url}`);
  }
  if (abrir) {
    await guild.setWidgetSettings({ enabled: true, channel: abrir }).then(() => relatorio.push('🌐 Widget ligado (a página do site já pega o convite sozinha)'))
      .catch((e) => relatorio.push(`⚠️ Não consegui ligar o widget: ${e.message}`));
  }

  // Webhook do canal 🤖 status-do-bot: o monitor do GitHub avisa por ele mesmo com os dois PCs desligados
  const st = guild.channels.cache.get(cfg.ids.statusBot);
  if (st) {
    const ws = await st.fetchWebhooks().catch(() => null);
    let wh = ws?.find((w) => w.name === 'Monitor do bot' && w.token);
    if (!wh) wh = await st.createWebhook({ name: 'Monitor do bot', reason: 'Alerta quando o bot cair' }).catch(() => null);
    if (wh) { await store.getDb().collection(store.RAIZ).doc('monitor').set({ webhook: wh.url }, { merge: true }); relatorio.push('🚨 Alerta de bot fora do ar ligado (webhook em 🤖 status-do-bot)'); }
  }

  await store.salvarConfig(cfg);
  log('Setup concluído.');
  return relatorio;
}

module.exports = { montarServidor, ajustarCargos };
