// =============================================================
//  TICKETS — abrir, assumir, call do ticket, fechar, transcrição,
//  avaliação por estrelas e fechamento automático por inatividade.
// =============================================================
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle,
  ChannelType, PermissionFlagsBits: P, MessageFlags, AttachmentBuilder, SnowflakeUtil,
} = require('discord.js');
const C = require('./config');
const store = require('./store');
const calls = require('./calls');
const {
  embed, ehEquipe, slug, responder, linkWhats, unix, log, sleep,
} = require('./util');
const { gerarTranscricao, empacotar } = require('./transcricao');
const rotinas = require('./rotinas');
const S = require('./sistema');

const servico = (id) => C.servicos.find((s) => s.id === id);
const linkCanal = (gId, cId) => `https://discord.com/channels/${gId}/${cId}`;
const fechando = new Set();

function modalServico(s, preenchido = {}) {
  const m = new ModalBuilder().setCustomId(`tk:modal:${s.id}`).setTitle(`${s.emoji} ${s.nome}`.slice(0, 45));
  for (const p of s.perguntas.slice(0, 5)) {
    const t = new TextInputBuilder()
      .setCustomId(p.id)
      .setLabel(p.label.slice(0, 45))
      .setStyle(p.longo ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(!!p.obrigatorio)
      .setMaxLength(p.longo ? 1000 : 150);
    if (p.placeholder) t.setPlaceholder(p.placeholder.slice(0, 100));
    if (preenchido[p.id]) t.setValue(String(preenchido[p.id]).slice(0, p.longo ? 1000 : 150));
    m.addComponents(new ActionRowBuilder().addComponents(t));
  }
  return m;
}

function botoesTicket(t, assumidoPor) {
  const assumir = new ButtonBuilder().setCustomId('tk:assumir').setStyle(assumidoPor ? ButtonStyle.Success : ButtonStyle.Primary)
    .setEmoji('✋').setLabel(assumidoPor ? `Com ${assumidoPor}`.slice(0, 80) : 'Assumir').setDisabled(!!assumidoPor);
  return new ActionRowBuilder().addComponents(
    assumir,
    new ButtonBuilder().setCustomId('tk:call').setStyle(ButtonStyle.Secondary).setEmoji('🔊').setLabel('Abrir call'),
    new ButtonBuilder().setStyle(ButtonStyle.Link).setEmoji('💬').setLabel('WhatsApp')
      .setURL(linkWhats(`Olá! Sobre o meu ticket #${t.numero} no Discord da Ítalo InfoTec.`)),
    new ButtonBuilder().setCustomId('tk:fechar').setStyle(ButtonStyle.Danger).setEmoji('🔒').setLabel('Fechar'),
  );
}

// Abre o formulário (verifica limite antes)
async function abrirFormulario(i, s, preenchido) {
  if (!s) return responder(i, '❌ Serviço não encontrado.');
  const abertos = await store.tickets.abertosDe(i.user.id);
  if (abertos.length >= C.limiteTicketsAbertos) {
    return responder(i, `⚠️ Você já tem ${abertos.length} ticket(s) aberto(s): ${abertos.map((t) => `<#${t.id}>`).join(' ')}\nContinue por lá ou feche um deles antes de abrir outro.`);
  }
  return i.showModal(modalServico(s, preenchido));
}

async function criarTicket(i, s) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const cfg = await store.getConfig();
  if (!cfg.ids.catTickets) return i.editReply('❌ O servidor ainda não foi configurado. Peça para um admin usar **/setup**.');

  const respostas = {};
  for (const p of s.perguntas.slice(0, 5)) {
    try { respostas[p.id] = i.fields.getTextInputValue(p.id)?.trim() || ''; } catch { respostas[p.id] = ''; }
  }

  const n = await store.proximoNumero();
  const numero = String(n).padStart(4, '0');
  const eq = cfg.ids.cargoEquipe;
  const perm = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks];

  const canal = await i.guild.channels.create({
    name: `🎫・${numero}-${slug(i.member?.displayName || i.user.username)}`,
    type: ChannelType.GuildText,
    parent: cfg.ids.catTickets,
    topic: `Ticket #${numero} • ${s.nome} • ${i.user.tag} (${i.user.id})`,
    permissionOverwrites: [
      { id: i.guild.roles.everyone.id, deny: [P.ViewChannel] },
      { id: eq, allow: perm },
      { id: i.user.id, allow: perm },
      { id: i.client.user.id, allow: [...perm, P.ManageChannels, P.ManageMessages] },
    ],
  });

  const t = {
    numero, servicoId: s.id, servicoNome: s.nome,
    autorId: i.user.id, autorTag: i.user.tag, respostas,
    status: 'aberto', criadoEm: Date.now(), responsavelId: null, responsavelTag: null, callId: null,
  };
  await store.tickets.set(canal.id, t);

  const detalhes = embed(C.cores.principal)
    .setTitle(`${s.emoji} Ticket #${numero} — ${s.nome}`)
    .setDescription(`Aberto por ${i.user} • <t:${unix()}:f>`)
    .addFields(s.perguntas.filter((p) => respostas[p.id]).map((p) => ({ name: p.label, value: respostas[p.id].slice(0, 1024) })));

  const ola = embed(C.cores.escura)
    .setDescription([
      `Olá, ${i.user}! 👋 Seu ticket foi aberto e **a equipe já foi avisada**.`,
      '⏳ **Em breve um técnico vai te responder aqui mesmo.**',
      '',
      '📸 Se puder, mande **fotos ou prints** do problema aqui mesmo.',
      '🔊 Prefere falar por voz? Clique em **Abrir call**.',
      '💰 O orçamento é apresentado **antes** de qualquer serviço.',
    ].join('\n'));

  const msg = await canal.send({
    content: `${i.user} <@&${eq}>`,
    embeds: [ola, detalhes],
    components: [botoesTicket(t)],
    allowedMentions: { users: [i.user.id], roles: [eq] },
  });
  msg.pin().catch(() => {});
  await store.tickets.set(canal.id, { msgPrincipal: msg.id });

  // Avisa a equipe na fila
  const fila = i.guild.channels.cache.get(cfg.ids.fila);
  fila?.send({
    embeds: [embed(C.cores.alerta)
      .setTitle(`🆕 Novo ticket #${numero}`)
      .setDescription(`${s.emoji} **${s.nome}**\nCliente: ${i.user} (${i.user.tag})\nCanal: ${canal}`)
      .addFields(Object.entries(respostas).filter(([, v]) => v).slice(0, 3).map(([k, v]) => ({ name: k, value: v.slice(0, 200) })))],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Ir para o ticket').setURL(linkCanal(i.guild.id, canal.id)),
    )],
  }).catch(() => {});

  i.guild.channels.cache.get(cfg.ids.logs)?.send({
    embeds: [embed(C.cores.ok).setDescription(`🟢 **Ticket #${numero} aberto** por ${i.user} — ${s.nome} — ${canal}`)],
  }).catch(() => {});

  // Confirmação para o cliente (na tela e no privado)
  const confirma = embed(C.cores.ok)
    .setTitle(`✅ Ticket #${numero} aberto com sucesso!`)
    .setDescription([
      `Recebemos seu pedido de **${s.nome}**. 🙌`,
      '',
      '👨‍🔧 **Em breve alguém da nossa equipe vai entrar em contato** por lá.',
      '🔔 Você será marcado(a) quando respondermos — fique de olho nas notificações.',
      '📸 Enquanto isso, já pode mandar fotos, prints e mais detalhes no ticket.',
      '',
      `Atendimento **24 horas** • Se for urgente, chame no WhatsApp ${C.whatsappTexto}.`,
    ].join('\n'));
  const irTicket = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Link).setEmoji('🎫').setLabel(`Ir para o ticket #${numero}`).setURL(linkCanal(i.guild.id, canal.id)),
    new ButtonBuilder().setStyle(ButtonStyle.Link).setEmoji('💬').setLabel('WhatsApp')
      .setURL(linkWhats(`Olá! Abri o ticket #${numero} no Discord da Ítalo InfoTec.`)),
  );
  i.user.send({ embeds: [confirma], components: [irTicket] }).catch(() => {});

  log(`Ticket #${numero} aberto por ${i.user.tag}`);
  return i.editReply({ embeds: [confirma], components: [irTicket] });
}

async function assumir(i) {
  const cfg = await store.getConfig();
  if (!ehEquipe(i.member, cfg)) return responder(i, '❌ Só a equipe pode assumir tickets.');
  const t = await store.tickets.get(i.channelId);
  if (!t) return responder(i, '❌ Ticket não encontrado.');
  if (t.responsavelId) return responder(i, `Esse ticket já está com <@${t.responsavelId}>.`);
  await store.tickets.set(i.channelId, {
    responsavelId: i.user.id, responsavelTag: i.user.tag, assumidoEm: Date.now(),
    ...(t.primeiraRespostaEm ? {} : { primeiraRespostaEm: Date.now(), primeiraRespostaPor: i.user.id }),
  });
  rotinas.marcarRespondido(i.channelId);
  await i.update({ components: [botoesTicket(t, i.member.displayName)] });
  await i.channel.send({ embeds: [embed(C.cores.ok).setDescription(`✋ ${i.user} **assumiu seu atendimento** e vai te ajudar por aqui, <@${t.autorId}>!`)], allowedMentions: { users: [t.autorId] } });
}

async function abrirCall(i) {
  const cfg = await store.getConfig();
  const t = await store.tickets.get(i.channelId);
  if (!t) return responder(i, '❌ Ticket não encontrado.');
  if (i.user.id !== t.autorId && !ehEquipe(i.member, cfg)) return responder(i, '❌ Sem permissão.');

  if (t.callId && i.guild.channels.cache.get(t.callId)) return responder(i, `🔊 A call deste ticket já existe: <#${t.callId}>`);

  const perm = [P.ViewChannel, P.Connect, P.Speak, P.Stream, P.UseVAD, P.SendMessages];
  const voz = await i.guild.channels.create({
    name: `🔊 Ticket ${t.numero}`,
    type: ChannelType.GuildVoice,
    parent: cfg.ids.catTickets,
    permissionOverwrites: [
      { id: i.guild.roles.everyone.id, deny: [P.ViewChannel] },
      { id: cfg.ids.cargoEquipe, allow: [...perm, P.MoveMembers, P.MuteMembers] },
      { id: t.autorId, allow: perm },
      { id: i.client.user.id, allow: [...perm, P.ManageChannels, P.MoveMembers] },
    ],
  });
  await store.tickets.set(i.channelId, { callId: voz.id });
  calls.registrarCallTemp(voz.id);
  calls.agendarLimpeza(i.guild, voz.id, 5 * 60_000); // se ninguém entrar em 5 min, apaga

  const quem = i.user.id === t.autorId ? (t.responsavelId ? `<@${t.responsavelId}>` : `<@&${cfg.ids.cargoEquipe}>`) : `<@${t.autorId}>`;
  await i.reply({
    content: `🔊 **Call do ticket criada:** ${voz} — ${quem}, entra lá!\n*A call é apagada sozinha quando ficar vazia.*`,
    allowedMentions: { parse: ['users', 'roles'] },
  });
}

async function pedirFechamento(i) {
  const cfg = await store.getConfig();
  const t = await store.tickets.get(i.channelId);
  if (!t) return responder(i, '❌ Ticket não encontrado.');
  if (i.user.id !== t.autorId && !ehEquipe(i.member, cfg)) return responder(i, '❌ Sem permissão.');
  return responder(i, {
    content: '🔒 Tem certeza que deseja **fechar** este ticket? Uma cópia da conversa será enviada no seu privado.',
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('tk:fecharsim').setStyle(ButtonStyle.Danger).setLabel('Sim, fechar'),
      new ButtonBuilder().setCustomId('tk:fecharnao').setStyle(ButtonStyle.Secondary).setLabel('Cancelar'),
    )],
  });
}

function linhaEstrelas(ticketId) {
  return new ActionRowBuilder().addComponents([1, 2, 3, 4, 5].map((n) => new ButtonBuilder()
    .setCustomId(`tk:nota:${ticketId}:${n}`).setStyle(n >= 4 ? ButtonStyle.Success : ButtonStyle.Secondary).setLabel('⭐'.repeat(n))));
}

/** Fecha o ticket. Sem a cópia guardada em 📁 logs, o canal NÃO é apagado. */
async function fecharTicket(guild, canal, porUser, motivo = 'Atendimento finalizado') {
  if (fechando.has(canal.id)) return;
  fechando.add(canal.id);
  try {
    const cfg = await store.getConfig();
    const t = await store.tickets.get(canal.id);
    if (!t || t.status !== 'aberto') return;
    await store.tickets.set(canal.id, { status: 'fechando' });

    let copia; let partes;
    const resumo = () => {
      const duracaoMin = Math.round((Date.now() - t.criadoEm) / 60000);
      const e = embed(C.cores.principal)
        .setTitle(`📁 Ticket #${t.numero} fechado`)
        .addFields(
          { name: 'Serviço', value: t.servicoNome || '—', inline: true },
          { name: 'Cliente', value: `<@${t.autorId}>`, inline: true },
          { name: 'Responsável', value: t.responsavelId ? `<@${t.responsavelId}>` : '—', inline: true },
          { name: 'Fechado por', value: porUser ? `<@${porUser.id}>` : 'Sistema', inline: true },
          { name: 'Duração', value: duracaoMin >= 60 ? `${Math.floor(duracaoMin / 60)}h ${duracaoMin % 60}min` : `${duracaoMin} min`, inline: true },
          { name: 'Motivo', value: motivo.slice(0, 1024), inline: true },
        );
      if (copia.faltaram.length) e.addFields({ name: '⚠️ Anexos que não consegui guardar', value: copia.faltaram.join('\n').slice(0, 1024) });
      return e;
    };
    const mandar = async (destino, primeira) => {
      for (const [n, p] of partes.entries()) await destino.send({ ...(n ? {} : primeira), files: [new AttachmentBuilder(p.dados, { name: p.nome })] });
    };
    try {
      copia = await gerarTranscricao(canal, t);
      partes = empacotar(t.numero, copia);
      const logs = guild.channels.cache.get(cfg.ids.logs);
      if (!logs) throw new Error('canal de logs não encontrado (rode /setup)');
      await mandar(logs, { embeds: [resumo()] });
    } catch (e) {
      log(`Ticket #${t.numero}: não fechei porque a cópia falhou —`, e.message);
      await store.tickets.set(canal.id, { status: 'aberto' });
      await canal.send({ embeds: [embed(C.cores.alerta).setDescription('⚠️ Não consegui guardar a cópia desta conversa, então **o ticket continua aberto** e nada foi apagado. Tente fechar de novo em alguns minutos.')] }).catch(() => {});
      return;
    }

    await store.tickets.set(canal.id, {
      status: 'fechado', fechadoEm: Date.now(), fechadoPorId: porUser?.id || null, motivo, callId: null, apagarCanal: true,
    });
    log(`Ticket #${t.numero} fechado (${motivo})`);
    await canal.send({ embeds: [embed(C.cores.erro).setDescription(`🔒 Ticket fechado por ${porUser ? `<@${porUser.id}>` : 'sistema'} — ${motivo}.\nEste canal será apagado em 10 segundos.`)] }).catch(() => {});
    if (t.callId) guild.channels.cache.get(t.callId)?.delete().catch(() => {});

    // Privado do cliente: cópia + avaliação
    try {
      const u = await guild.client.users.fetch(t.autorId);
      await mandar(u, { content: `📄 **Cópia da conversa do ticket #${t.numero}** — baixe, extraia o .zip${partes.length > 1 ? ' (todos na mesma pasta)' : ''} e dê dois cliques no arquivo **ticket-${t.numero}** para ver a conversa no navegador, com as fotos.` });
      await u.send({
        embeds: [embed(C.cores.escura)
          .setTitle(`Obrigado por falar com a ${C.marca}! 💙`)
          .setDescription(`Seu ticket **#${t.numero}** (${t.servicoNome}) foi fechado.\n\n**Como foi o atendimento?** Toque nas estrelas 👇\n*A nota e o comentário aparecem no canal ⭐ avaliações, sem o seu nome.*`)],
        components: [linhaEstrelas(canal.id)],
      });
    } catch { /* cliente com privado fechado */ }

    await sleep(10_000);
    await apagarCanal(canal);
  } finally {
    fechando.delete(canal.id);
  }
}

async function apagarCanal(canal) {
  await canal.delete('Ticket fechado');
  await store.tickets.set(canal.id, { apagarCanal: false });
}

// O PC desligou no meio de um fechamento: termina o que ficou pela metade.
async function retomarFechamentos(guild) {
  for (const t of await store.tickets.com('status', 'fechando')) {
    if (fechando.has(t.id)) continue;
    await store.tickets.set(t.id, { status: 'aberto' });
    const canal = guild.channels.cache.get(t.id);
    if (canal) await fecharTicket(guild, canal, null, 'Fechamento retomado');
  }
  for (const t of await store.tickets.com('apagarCanal', true)) {
    if (fechando.has(t.id)) continue;
    const canal = guild.channels.cache.get(t.id);
    if (canal) await apagarCanal(canal).catch((e) => log(`Canal do ticket #${t.numero}:`, e.message));
    else await store.tickets.set(t.id, { apagarCanal: false });
  }
}

async function pedirComentario(i, ticketId, nota) {
  const ja = await store.avaliacoes.get(ticketId);
  if (ja) return i.reply({ content: 'Você já avaliou esse atendimento. Obrigado! 💙' });
  const m = new ModalBuilder().setCustomId(`tk:coment:${ticketId}:${nota}`).setTitle(`Sua nota: ${'⭐'.repeat(nota)}`);
  m.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
    .setCustomId('comentario').setLabel('Comentário (aparece em ⭐ avaliações)')
    .setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(500)
    .setPlaceholder('O que achou do atendimento?')));
  if (nota >= 4) {
    m.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
      .setCustomId('nomeSite').setLabel('Podemos mostrar no site? Seu primeiro nome')
      .setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(30)
      .setPlaceholder('Deixe em branco para NÃO aparecer no site')));
  }
  return i.showModal(m);
}

async function salvarAvaliacao(i, ctx, ticketId, nota) {
  const ja = await store.avaliacoes.get(ticketId);
  if (ja) return i.reply({ content: 'Você já avaliou esse atendimento. Obrigado! 💙' });
  const comentario = i.fields.getTextInputValue('comentario')?.trim() || '';
  let nomeSite = '';
  try { nomeSite = (i.fields.getTextInputValue('nomeSite') || '').trim().split(/\s+/)[0].slice(0, 30); } catch { /* nota < 4 */ }
  const t = await store.tickets.get(ticketId);
  await store.avaliacoes.set(ticketId, {
    nota, comentario, autorId: i.user.id, numero: t?.numero || null, servicoNome: t?.servicoNome || null,
    responsavelId: t?.responsavelId || null, criadoEm: Date.now(),
    // Vai para o site só com autorização (nome preenchido), nota 4+ e comentário
    publicarSite: Boolean(nomeSite && comentario && nota >= 4), nomeSite,
  });
  if (i.isFromMessage()) await i.update({ components: [] });
  else await i.deferReply();
  await i.followUp({ content: `Muito obrigado pela avaliação ${'⭐'.repeat(nota)}! Isso ajuda demais a ${C.marca} a melhorar. 💙${nomeSite && comentario ? '\n🌐 Seu comentário vai aparecer no nosso site. Obrigado!' : ''}` });
  if (nota >= 4 && C.googleAvaliacao) {
    await i.followUp({
      content: '🙏 Que bom que gostou! Pode deixar essa avaliação também no **Google**? Leva 30 segundos e ajuda muito outras pessoas a encontrarem a gente.',
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setEmoji('⭐').setLabel('Avaliar no Google').setURL(C.googleAvaliacao))],
    }).catch(() => {});
  }

  const guild = ctx.client.guilds.cache.get(process.env.GUILD_ID);
  const cfg = await store.getConfig();
  guild?.channels.cache.get(cfg.ids.avaliacoes)?.send({
    embeds: [embed(nota >= 4 ? C.cores.ok : nota === 3 ? C.cores.alerta : C.cores.erro)
      .setAuthor({ name: nomeSite || 'Cliente' })
      .setTitle(`${'⭐'.repeat(nota)}${'☆'.repeat(5 - nota)}`)
      .setDescription(comentario ? `“${comentario}”` : '*Sem comentário*')
      .addFields(
        { name: 'Serviço', value: t?.servicoNome || '—', inline: true },
        { name: 'Atendido por', value: t?.responsavelId ? `<@${t.responsavelId}>` : '—', inline: true },
      )],
  }).catch(() => {});
}

// ---------- Inatividade (roda a cada 30 min no PC ativo) ----------
async function verificarInatividade(guild) {
  await retomarFechamentos(guild);
  const cfg = await store.getConfig();
  const agora = Date.now();
  for (const t of await store.tickets.abertos()) {
    const canal = guild.channels.cache.get(t.id);
    if (!canal) { await store.tickets.set(t.id, { status: 'fechado', motivo: 'Canal apagado manualmente', fechadoEm: agora }); continue; }
    const ultimo = canal.lastMessageId ? SnowflakeUtil.timestampFrom(canal.lastMessageId) : t.criadoEm;
    const avisado = Boolean(t.avisoId && canal.lastMessageId === t.avisoId);
    if (agora - ultimo <= (avisado ? C.fechamentoAutoHoras : C.inatividadeHoras) * 3600_000) continue;

    // Equipamento ainda na bancada (ex.: esperando peça): o ticket fica aberto.
    if (t.osId && S.STATUS_OS_ABERTO.includes((await S.osPorId(t.osId))?.status)) continue;
    // Quem falou por último foi o cliente: a resposta é nossa. Cobra a equipe em vez de fechar.
    const humana = (await canal.messages.fetch({ limit: 50 })).find((m) => !m.author.bot);
    const daEquipe = Math.max(t.ultimaEquipeEm || 0, humana && humana.author.id !== t.autorId ? humana.createdTimestamp : 0);
    if (!daEquipe || (humana?.author.id === t.autorId && humana.createdTimestamp > daEquipe)) {
      if (agora - (t.cobradoEquipeEm || 0) < 24 * 3600_000) continue;
      await store.tickets.set(t.id, { cobradoEquipeEm: agora });
      await guild.channels.cache.get(cfg.ids.fila)?.send({
        content: `<@&${cfg.ids.cargoEquipe}>`,
        embeds: [embed(C.cores.erro).setDescription(`⏰ O ticket ${canal} (#${t.numero}) está há mais de ${C.inatividadeHoras}h **esperando resposta da equipe**.`)],
        allowedMentions: { roles: [cfg.ids.cargoEquipe] },
      }).catch(() => {});
      continue;
    }

    if (avisado) { await fecharTicket(guild, canal, null, 'Fechado por inatividade'); continue; }
    const m = await canal.send({
      content: `<@${t.autorId}>`,
      embeds: [embed(C.cores.alerta).setDescription(`⏰ Este ticket está sem mensagens há mais de ${C.inatividadeHoras}h.\nAinda precisa de ajuda? É só responder aqui. Se não houver resposta em ${C.fechamentoAutoHoras}h, ele será fechado automaticamente.`)],
      allowedMentions: { users: [t.autorId] },
    }).catch(() => null);
    if (m) await store.tickets.set(t.id, { avisoId: m.id });
  }
}

// ---------- Roteador ----------
async function interacao(i, ctx) {
  const [, acao, a, b] = i.customId.split(':');

  if (acao === 'abrir' && i.isStringSelectMenu()) return abrirFormulario(i, servico(i.values[0]));
  if (acao === 'servico') return abrirFormulario(i, servico(a));
  if (acao === 'sintoma') {
    const s = C.sintomas.find((x) => x.id === a);
    return abrirFormulario(i, servico('manutencao'), { problema: s ? `${s.nome}. ` : '' });
  }
  if (acao === 'modal' && i.isModalSubmit()) return criarTicket(i, servico(a));
  if (acao === 'assumir') return assumir(i);
  if (acao === 'call') return abrirCall(i);
  if (acao === 'fechar') return pedirFechamento(i);
  if (acao === 'fecharnao') return i.update({ content: 'Ok, o ticket continua aberto. 👍', components: [] });
  if (acao === 'fecharsim') {
    await i.update({ content: '🔒 Fechando...', components: [] });
    return fecharTicket(i.guild, i.channel, i.user);
  }
  if (acao === 'nota') return pedirComentario(i, a, Number(b));
  if (acao === 'coment' && i.isModalSubmit()) return salvarAvaliacao(i, ctx, a, Number(b));
  return null;
}

module.exports = { interacao, fecharTicket, verificarInatividade, abrirFormulario, servico };
