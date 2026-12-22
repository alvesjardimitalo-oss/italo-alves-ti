// Liga/desliga o bot no Discord. Quem chama é o failover:
// só o PC que está com a "chave" fica conectado.
const {
  Client, GatewayIntentBits, Partials, Events, ActivityType,
} = require('discord.js');
const C = require('./config');
const store = require('./store');
const comandos = require('./comandos');
const { ajustarCargos } = require('./setup');
const tickets = require('./tickets');
const calls = require('./calls');
const diagnostico = require('./diagnostico');
const osmod = require('./os');
const pedidosSite = require('./pedidosSite');
const rotinas = require('./rotinas');
const { instalarMidia } = require('./midia');
const {
  embed, log, responder, unix, ehEquipe, comPrazo,
} = require('./util');

let client = null;
let timers = []; // clearInterval também cancela setTimeout

async function postarStatus(guild, texto, cor) {
  const cfg = await store.getConfig();
  await guild?.channels.cache.get(cfg.ids.statusBot)?.send({ embeds: [embed(cor).setDescription(texto)] }).catch(() => {});
}

function registrarEventos(c, ctx) {
  c.on(Events.InteractionCreate, async (i) => {
    try {
      if (i.isChatInputCommand()) return await comandos.executar(i, ctx);
      const id = i.customId || '';
      if (id.startsWith('tk:')) return await tickets.interacao(i, ctx);
      if (id.startsWith('call:')) return await calls.interacao(i, ctx);
      if (id.startsWith('dg:')) return await diagnostico.interacao(i, ctx);
      if (id.startsWith('os:') || id.startsWith('orc:') || id.startsWith('vin:')) return await osmod.interacao(i, ctx);
      if (id.startsWith('lead:')) return await pedidosSite.interacao(i, ctx);
      if (id === 'an:modal') return await comandos.enviarAnuncio(i, ctx);
      if (id === 'rl:novidades') {
        const cfg = await store.getConfig();
        const r = cfg.ids.cargoNovidades;
        if (i.member.roles.cache.has(r)) { await i.member.roles.remove(r); return responder(i, '🔕 Você não vai mais receber as novidades.'); }
        await i.member.roles.add(r);
        return responder(i, '🔔 Pronto! Você vai ser avisado das novidades e promoções.');
      }
    } catch (e) {
      log('Erro na interação:', e);
      responder(i, '❌ Deu um erro aqui. Tenta de novo em instantes.').catch(() => {});
    }
    return null;
  });

  c.on(Events.MessageCreate, async (msg) => {
    if (msg.author.bot || !msg.guild) return;
    const cfg = await store.getConfig();
    if (msg.channel.parentId !== cfg.ids.catTickets) return;
    rotinas.registrarResposta(msg, cfg, ehEquipe(msg.member, cfg)).catch(() => {});
  });

  c.on(Events.VoiceStateUpdate, (a, d) => calls.voiceUpdate(a, d).catch((e) => log('Erro voz:', e.message)));

  c.on(Events.GuildMemberAdd, async (m) => {
    if (m.guild.id !== process.env.GUILD_ID || m.user.bot) return;
    const cfg = await store.getConfig();
    if (cfg.ids.cargoCliente) m.roles.add(cfg.ids.cargoCliente).catch(() => {});
    m.guild.channels.cache.get(cfg.ids.boasVindas)?.send({
      content: `${m}`,
      embeds: [embed(C.cores.escura)
        .setThumbnail(m.user.displayAvatarURL())
        .setDescription(`👋 Seja bem-vindo(a), **${m.displayName}**!\nPrecisa de ajuda com o computador, um sistema ou um site? Abra um ticket em <#${cfg.ids.abrirTicket}>.`)],
      allowedMentions: { users: [m.id] },
    }).catch(() => {});
  });

  c.on(Events.ChannelDelete, async (ch) => {
    const t = await store.tickets.get(ch.id).catch(() => null);
    if (t && t.status === 'aberto') await store.tickets.set(ch.id, { status: 'fechado', motivo: 'Canal apagado manualmente', fechadoEm: Date.now() });
  });

  c.on(Events.Error, (e) => log('Erro do cliente Discord:', e.message));
}

// `vale()` diz se este PC ainda tem a chave: a conexão pode demorar e ele perdê-la no meio.
async function ligar(anterior, failover, vale = () => true) {
  if (client) await desligar('religando', true);
  await store.getConfig(true);
  const c = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.DirectMessages,
    ],
    partials: [Partials.Channel],
  });
  if (!vale()) return;
  client = c; // desde já, para desligar() alcançar uma conexão ainda no meio
  registrarEventos(c, { client: c, failover });
  try {
    const pronto = new Promise((res) => { c.once(Events.ClientReady, res); });
    await comPrazo(c.login(process.env.BOT_TOKEN).then(() => pronto), 60_000);
    const guild = await c.guilds.fetch(process.env.GUILD_ID).catch((e) => { throw new Error(`não encontrei o servidor ${process.env.GUILD_ID} (${e.message})`); });
    if (client !== c) return;
    log(`Conectado como ${c.user.tag}`);
    await preparar(c, guild, anterior, failover);
  } catch (e) {
    if (client === c) await desligar('erro ao ligar', true); else await c.destroy().catch(() => {});
    throw e;
  }
}

// Uma etapa que falha não derruba as outras.
async function preparar(c, guild, anterior, failover) {
  const etapa = async (nome, fn) => {
    if (client !== c) return; // perdeu a chave no meio
    try { await fn(); } catch (e) { log(`${nome}:`, e.message); }
  };
  await etapa('Canais', () => guild.channels.fetch());
  await etapa('Comandos', () => guild.commands.set(comandos.definicoes));

  let n = 0;
  const presenca = () => c.user.setPresence({ activities: [{ name: C.presencas[n++ % C.presencas.length], type: ActivityType.Watching }], status: 'online' });
  await etapa('Presença', async () => { presenca(); timers.push(setInterval(presenca, 5 * 60_000)); });

  await etapa('Cargos', () => ajustarCargos(guild));
  await etapa('Calls', () => calls.sincronizar(guild));
  await etapa('Pedidos do site', async () => pedidosSite.iniciar(guild));
  await etapa('Avisos de OS', () => osmod.iniciarAvisos(c));
  await etapa('Rotinas', async () => {
    timers.push(...rotinas.iniciar(c, guild));
    const inatividade = () => tickets.verificarInatividade(guild).catch((e) => log('Inatividade:', e.message));
    timers.push(setInterval(inatividade, 30 * 60_000), setTimeout(inatividade, 60_000));
  });

  let motivo = 'Bot iniciado.';
  if (anterior?.reservadoPara === failover.id) motivo = `O **${failover.nome}** voltou e reassumiu o bot (era o preferido).`;
  else if (anterior?.holder && anterior.holder !== failover.id) motivo = `⚠️ O **${anterior.nome || anterior.holder}** parou de responder — **${failover.nome}** assumiu automaticamente.`;
  else if (anterior?.cedidoPor && anterior.cedidoPor !== failover.id) motivo = `O outro PC foi desligado — **${failover.nome}** assumiu.`;
  await etapa('Status', () => postarStatus(guild, `🟢 **Online no ${failover.nome}** • <t:${unix()}:f>\n${motivo}`, C.cores.ok));
  // Por último: o Discord pode fazer esperar entre um envio e outro.
  await etapa('Figurinhas e sons', async () => {
    const cfg = await store.getConfig();
    const r = await instalarMidia(guild, cfg.midia);
    if (client !== c) return;
    if (r.novos.length || r.erros.length || r.semVaga.length) log(`Figurinhas e sons: ${r.novos.length} novos, sem vaga: ${r.semVaga.join(', ') || 'nenhum'}`, r.erros.join(' · '));
    if (r.feitos.length !== (cfg.midia || []).length) await store.salvarConfig({ ...await store.getConfig(true), midia: r.feitos });
  });
}

/** `rapido`: sai do Discord na hora, sem despedida (a chave está para vencer ou já é de outro PC). */
async function desligar(motivo, rapido = false) {
  if (!client) return;
  const c = client;
  client = null;
  timers.forEach(clearInterval);
  timers = [];
  calls.parar();
  pedidosSite.parar();
  osmod.pararAvisos();
  if (!rapido && c.isReady()) {
    const guild = c.guilds.cache.get(process.env.GUILD_ID);
    await comPrazo(postarStatus(guild, `🔁 Este PC está saindo do controle do bot (${motivo}).`, C.cores.alerta), 4_000).catch(() => {});
  }
  await c.destroy();
  log('Desconectado do Discord.');
}

const pronto = () => Boolean(client?.isReady());

module.exports = { ligar, desligar, pronto };
