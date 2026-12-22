// =============================================================
//  CALLS — fila da call "Aguardando Atendimento", botão para a
//  equipe puxar o cliente para Atendimento 01/02/03, e limpeza
//  automática das calls temporárias dos tickets.
// =============================================================
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
} = require('discord.js');
const C = require('./config');
const store = require('./store');
const {
  embed, ehEquipe, responder, unix, log,
} = require('./util');

const fila = new Map(); // userId -> { desde, msgId, timer, lembreteId }
const LEMBRETE_MS = C.avisoEsperaSegundos * 1000; // repete o aviso enquanto o cliente espera
const LEMBRETE_MAX = 60 * 60_000; // até 1 hora

// Equipe + liderança: cargo Equipe Técnica e cargos com Administrador (menos o do próprio bot)
function cargosParaAvisar(guild, cfg) {
  const ids = new Set([cfg.ids.cargoEquipe]);
  guild.roles.cache.filter((r) => !r.managed && r.id !== guild.id && r.permissions.has('Administrator')).forEach((r) => ids.add(r.id));
  return [...ids].filter(Boolean);
}

function iniciarLembretes(guild, member, cfg) {
  const ent = fila.get(member.id);
  if (!ent) return;
  ent.timer = setInterval(async () => {
    const e = fila.get(member.id);
    if (!e || member.voice?.channelId !== cfg.ids.aguardando || Date.now() - e.desde > LEMBRETE_MAX) { pararLembretes(member.id); return; }
    const canalFila = guild.channels.cache.get(cfg.ids.fila);
    if (e.lembreteId) canalFila?.messages.delete(e.lembreteId).catch(() => {});
    const cargos = cargosParaAvisar(guild, cfg);
    const seg = Math.round((Date.now() - e.desde) / 1000);
    const tempo = seg >= 60 ? `${Math.floor(seg / 60)} min ${seg % 60}s` : `${seg}s`;
    const m = await canalFila?.send({
      content: `🔔 ${cargos.map((id) => `<@&${id}>`).join(' ')} — **${member.displayName}** está esperando na call há **${tempo}**! Alguém puxa? 🎧`,
      allowedMentions: { roles: cargos },
    }).catch(() => null);
    e.lembreteId = m?.id || null;
  }, LEMBRETE_MS);
}
/** Este PC deixou de ser o principal: nenhum aviso pode continuar saindo daqui. */
function parar() {
  for (const e of fila.values()) clearInterval(e.timer);
  fila.clear();
  timersLimpeza.forEach(clearTimeout);
  timersLimpeza.clear();
  callsTemp.clear();
}
function pararLembretes(userId, guild, cfg) {
  const e = fila.get(userId);
  if (!e) return;
  clearInterval(e.timer);
  if (e.lembreteId && guild) guild.channels.cache.get(cfg?.ids.fila)?.messages.delete(e.lembreteId).catch(() => {});
  e.timer = null; e.lembreteId = null;
}
const callsTemp = new Set();
const timersLimpeza = new Map();

const idsAtendimento = (cfg) => [cfg.ids.atendimento1, cfg.ids.atendimento2, cfg.ids.atendimento3].filter(Boolean);

function registrarCallTemp(id) { callsTemp.add(id); }

function agendarLimpeza(guild, canalId, espera = C.callTicketVaziaSegundos * 1000) {
  clearTimeout(timersLimpeza.get(canalId));
  timersLimpeza.set(canalId, setTimeout(async () => {
    timersLimpeza.delete(canalId);
    const ch = guild.channels.cache.get(canalId);
    if (!ch) { callsTemp.delete(canalId); return; }
    if (ch.members.size > 0) return;
    await ch.delete('Call do ticket vazia').catch(() => {});
    callsTemp.delete(canalId);
    const t = await store.tickets.porCall(canalId).catch(() => null);
    if (t) await store.tickets.set(t.id, { callId: null });
  }, espera));
}

function botoesPuxar(guild, cfg, userId) {
  return new ActionRowBuilder().addComponents([1, 2, 3].map((n) => {
    const ch = guild.channels.cache.get(cfg.ids[`atendimento${n}`]);
    const ocup = ch?.members.size || 0;
    return new ButtonBuilder()
      .setCustomId(`call:puxar:${userId}:${n}`)
      .setStyle(ocup === 0 ? ButtonStyle.Success : ButtonStyle.Secondary)
      .setEmoji('🎧')
      .setLabel(`Atendimento 0${n}${ocup ? ` (${ocup} na call)` : ' (livre)'}`);
  }));
}

async function entrarFila(guild, member, cfg) {
  if (fila.has(member.id)) return;
  const ent = { desde: Date.now(), msgId: null };
  fila.set(member.id, ent); // antes de qualquer espera: se ele sair no meio, sairFila() encontra
  const pos = fila.size;
  const canalFila = guild.channels.cache.get(cfg.ids.fila);

  const abertos = await store.tickets.abertosDe(member.id).catch(() => []);
  const e = embed(C.cores.alerta)
    .setTitle('🕐 Cliente aguardando na call')
    .setThumbnail(member.displayAvatarURL())
    .setDescription(`${member} (${member.user.tag}) entrou em **🕐 Aguardando Atendimento**.`)
    .addFields(
      { name: 'Posição na fila', value: `${pos}º`, inline: true },
      { name: 'Entrou', value: `<t:${unix()}:R>`, inline: true },
      { name: 'Ticket aberto', value: abertos.length ? abertos.map((t) => `<#${t.id}>`).join(' ') : 'Nenhum', inline: true },
    );

  const cargos = cargosParaAvisar(guild, cfg);
  const msg = await canalFila?.send({
    content: `${cargos.map((id) => `<@&${id}>`).join(' ')} tem cliente esperando na call!`,
    embeds: [e],
    components: [botoesPuxar(guild, cfg, member.id)],
    allowedMentions: { roles: cargos },
  }).catch(() => null);
  if (fila.get(member.id) !== ent) { // saiu enquanto o aviso era montado
    await msg?.edit({ content: '', embeds: [embed(C.cores.erro).setDescription(`🚪 ${member} **entrou e saiu** da fila.`)], components: [] }).catch(() => {});
    return;
  }
  ent.msgId = msg?.id || null;
  iniciarLembretes(guild, member, cfg);

  // Mensagem no chat da própria call (some depois de 1 min)
  const ag = guild.channels.cache.get(cfg.ids.aguardando);
  ag?.send({
    content: `Oi, ${member}! 👋 A equipe já foi avisada. Você é o **${pos}º** da fila — aguarde que um técnico vai te puxar.`,
    allowedMentions: { users: [member.id] },
  }).then((m) => setTimeout(() => m.delete().catch(() => {}), 60_000)).catch(() => {});
  log(`Fila: ${member.user.tag} entrou (posição ${pos})`);
}

async function sairFila(guild, member, cfg) {
  const ent = fila.get(member.id);
  if (!ent) return;
  pararLembretes(member.id, guild, cfg);
  fila.delete(member.id);
  const min = Math.max(1, Math.round((Date.now() - ent.desde) / 60000));
  const canalFila = guild.channels.cache.get(cfg.ids.fila);
  const m = ent.msgId && await canalFila?.messages.fetch(ent.msgId).catch(() => null);
  if (m) {
    await m.edit({
      content: '',
      embeds: [embed(C.cores.erro).setDescription(`🚪 ${member} **saiu da fila** sem ser atendido (esperou ~${min} min).`)],
      components: [],
    }).catch(() => {});
  }
}

async function puxar(i, userId, n) {
  const cfg = await store.getConfig();
  if (!ehEquipe(i.member, cfg)) return responder(i, '❌ Só a equipe pode puxar clientes.');
  await i.deferUpdate();
  const guild = i.guild;
  const alvo = await guild.members.fetch(userId).catch(() => null);
  if (!alvo || alvo.voice.channelId !== cfg.ids.aguardando) {
    pararLembretes(userId, guild, cfg);
    fila.delete(userId);
    return i.editReply({ content: '', embeds: [embed(C.cores.erro).setDescription(`O cliente <@${userId}> não está mais na call de espera.`)], components: [] });
  }
  const destino = guild.channels.cache.get(cfg.ids[`atendimento${n}`]);
  if (!destino) return i.followUp({ content: '❌ Call de atendimento não encontrada. Rode /setup.', flags: MessageFlags.Ephemeral });

  const ent = fila.get(userId);
  pararLembretes(userId, guild, cfg);
  fila.delete(userId);
  // Libera a call só para esse cliente enquanto ele estiver nela
  await destino.permissionOverwrites.edit(alvo.id, { ViewChannel: true, Connect: true, Speak: true, Stream: true, UseVAD: true });
  await alvo.voice.setChannel(destino, `Puxado por ${i.user.tag}`);

  let aviso = '';
  if (i.member.voice.channelId && i.member.voice.channelId !== destino.id) {
    await i.member.voice.setChannel(destino).catch(() => {});
  } else if (!i.member.voice.channelId) {
    aviso = `👉 O cliente já está em ${destino}. Entre lá para atender!`;
  }

  const min = ent ? Math.max(1, Math.round((Date.now() - ent.desde) / 60000)) : null;
  await i.editReply({
    content: '',
    embeds: [embed(C.cores.ok).setDescription(`✅ ${alvo} foi atendido por ${i.user} em ${destino}${min ? ` (esperou ~${min} min)` : ''}.`)],
    components: [],
  });
  if (aviso) await i.followUp({ content: aviso, flags: MessageFlags.Ephemeral });
  log(`Fila: ${alvo.user.tag} puxado por ${i.user.tag} para Atendimento 0${n}`);
}

async function voiceUpdate(antes, depois) {
  if (antes.channelId === depois.channelId) return; // mute/desmute etc.
  const member = depois.member || antes.member;
  if (!member || member.user.bot) return;
  const guild = depois.guild || antes.guild;
  const cfg = await store.getConfig();
  const equipe = ehEquipe(member, cfg);

  if (depois.channelId === cfg.ids.aguardando && !equipe) await entrarFila(guild, member, cfg);
  if (antes.channelId === cfg.ids.aguardando && fila.has(member.id)) await sairFila(guild, member, cfg);

  // Saiu de uma call de atendimento → remove a liberação individual
  if (antes.channelId && idsAtendimento(cfg).includes(antes.channelId) && !equipe) {
    antes.channel?.permissionOverwrites.delete(member.id).catch(() => {});
  }
  // Call temporária de ticket ficou vazia → agenda remoção
  if (antes.channelId && callsTemp.has(antes.channelId) && antes.channel?.members.size === 0) {
    agendarLimpeza(guild, antes.channelId);
  }
  if (depois.channelId && timersLimpeza.has(depois.channelId)) {
    clearTimeout(timersLimpeza.get(depois.channelId));
    timersLimpeza.delete(depois.channelId);
  }
}

// Ao assumir o bot (inclusive após failover): reconstrói o estado
async function sincronizar(guild) {
  const cfg = await store.getConfig();
  for (const id of fila.keys()) pararLembretes(id, guild, cfg);
  fila.clear();
  callsTemp.clear();
  const abertos = await store.tickets.abertos().catch(() => []);
  for (const t of abertos) {
    if (!t.callId) continue;
    if (guild.channels.cache.get(t.callId)) { callsTemp.add(t.callId); agendarLimpeza(guild, t.callId); } else await store.tickets.set(t.id, { callId: null });
  }
  // Remove liberações antigas de clientes que não estão mais nas calls
  for (const id of idsAtendimento(cfg)) {
    const ch = guild.channels.cache.get(id);
    if (!ch) continue;
    for (const ow of ch.permissionOverwrites.cache.values()) {
      if (ow.type === 1 && ow.id !== guild.client.user.id && !ch.members.has(ow.id)) await ow.delete().catch(() => {});
    }
  }
  // Quem já está esperando entra na fila de novo
  const ag = guild.channels.cache.get(cfg.ids.aguardando);
  if (ag) for (const m of ag.members.values()) if (!m.user.bot && !ehEquipe(m, cfg)) await entrarFila(guild, m, cfg);
}

function listaFila() {
  return [...fila.entries()].map(([id, e], n) => `**${n + 1}º** <@${id}> — esperando desde <t:${unix(e.desde)}:R>`);
}

async function interacao(i) {
  const [, acao, a, b] = i.customId.split(':');
  if (acao === 'puxar') return puxar(i, a, b);
  return null;
}

module.exports = {
  voiceUpdate, interacao, sincronizar, parar, registrarCallTemp, agendarLimpeza, listaFila,
};
