// Liga/desliga o bot no Discord. Quem chama é o failover:
// só o PC que está com a "chave" fica conectado.
const {
  Client, GatewayIntentBits, Partials, Events, ActivityType,
} = require('discord.js');
const C = require('./config');
const store = require('./store');
const comandos = require('./comandos');
const tickets = require('./tickets');
const calls = require('./calls');
const diagnostico = require('./diagnostico');
const osmod = require('./os');
const pedidosSite = require('./pedidosSite');
const rotinas = require('./rotinas');
const {
  embed, log, responder, unix, ehEquipe,
} = require('./util');

let client = null;
let timers = [];

async function postarStatus(guild, texto, cor) {
  const cfg = await store.getConfig();
  guild?.channels.cache.get(cfg.ids.statusBot)?.send({ embeds: [embed(cor).setDescription(texto)] }).catch(() => {});
}

function registrarEventos(c, ctx) {
  c.on(Events.InteractionCreate, async (i) => {
    try {
      if (i.isChatInputCommand()) return await comandos.executar(i, ctx);
      const id = i.customId || '';
      if (id.startsWith('tk:')) return await tickets.interacao(i, ctx);
      if (id.startsWith('call:')) return await calls.interacao(i, ctx);
      if (id.startsWith('dg:')) return await diagnostico.interacao(i, ctx);
      if (id.startsWith('os:') || id.startsWith('orc:')) return await osmod.interacao(i, ctx);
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

async function ligar(anterior, failover) {
  if (client) return;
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
  const ctx = { client: c, failover };
  registrarEventos(c, ctx);

  const pronto = new Promise((res, rej) => {
    c.once(Events.ClientReady, res);
    setTimeout(() => rej(new Error('Tempo esgotado conectando no Discord')), 60_000);
  });
  pronto.catch(() => {});
  try {
    await c.login(process.env.BOT_TOKEN);
    await pronto;
  } catch (e) {
    await c.destroy().catch(() => {});
    throw e;
  }
  client = c;
  log(`Conectado como ${c.user.tag}`);

  const guild = await c.guilds.fetch(process.env.GUILD_ID).catch(() => null);
  if (!guild) { log('⚠️ GUILD_ID inválido ou bot não está no servidor.'); return; }
  await guild.channels.fetch();
  await guild.commands.set(comandos.definicoes);

  // Presença rotativa
  let n = 0;
  const presenca = () => c.user.setPresence({ activities: [{ name: C.presencas[n++ % C.presencas.length], type: ActivityType.Watching }], status: 'online' });
  presenca();
  timers.push(setInterval(presenca, 5 * 60_000));

  // Estado e rotinas
  await calls.sincronizar(guild).catch((e) => log('Sync calls:', e.message));
  pedidosSite.iniciar(guild);
  await osmod.iniciarAvisos(c).catch((e) => log('Avisos de OS:', e.message));
  timers.push(...rotinas.iniciar(c, guild));
  timers.push(setInterval(() => tickets.verificarInatividade(guild).catch((e) => log('Inatividade:', e.message)), 30 * 60_000));
  setTimeout(() => tickets.verificarInatividade(guild).catch(() => {}), 60_000);

  // Aviso no canal de status
  let motivo = 'Bot iniciado.';
  if (anterior?.cedidoPara === failover.id) motivo = `O **${failover.nome}** voltou e reassumiu o bot (era o principal).`;
  else if (anterior?.holder && anterior.holder !== failover.id) motivo = `⚠️ O **${anterior.nome || anterior.holder}** parou de responder — **${failover.nome}** assumiu automaticamente.`;
  else if (anterior?.cedidoPor && anterior.cedidoPor !== failover.id) motivo = `O outro PC foi desligado — **${failover.nome}** assumiu.`;
  await postarStatus(guild, `🟢 **Online no ${failover.nome}** (${failover.host}) • <t:${unix()}:f>\n${motivo}`, C.cores.ok);
}

async function desligar(motivo) {
  if (!client) return;
  const c = client;
  client = null;
  timers.forEach(clearInterval);
  timers = [];
  pedidosSite.parar();
  osmod.pararAvisos();
  try {
    const guild = c.guilds.cache.get(process.env.GUILD_ID);
    await postarStatus(guild, `🔁 Este PC está saindo do controle do bot (${motivo}).`, C.cores.alerta);
  } catch { /* ok */ }
  await c.destroy();
  log('Desconectado do Discord.');
}

module.exports = { ligar, desligar };
