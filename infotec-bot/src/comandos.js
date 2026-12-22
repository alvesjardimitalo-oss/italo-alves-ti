const {
  SlashCommandBuilder, PermissionFlagsBits: P, MessageFlags, ModalBuilder, TextInputBuilder,
  TextInputStyle, ActionRowBuilder,
} = require('discord.js');
const C = require('./config');
const store = require('./store');
const { montarServidor } = require('./setup');
const tickets = require('./tickets');
const calls = require('./calls');
const osmod = require('./os');
const rotinas = require('./rotinas');
const {
  embed, ehEquipe, responder, unix,
} = require('./util');

const definicoes = [
  new SlashCommandBuilder().setName('setup').setDescription('Monta/atualiza todo o servidor da Ítalo InfoTec')
    .setDefaultMemberPermissions(P.Administrator),
  new SlashCommandBuilder().setName('status').setDescription('Mostra qual PC está rodando o bot e o estado do sistema')
    .setDefaultMemberPermissions(P.ManageMessages),
  new SlashCommandBuilder().setName('os').setDescription('Consultar uma ordem de serviço e receber avisos dela')
    .addStringOption((o) => o.setName('codigo').setDescription('Código da OS (ex: OS000123)').setRequired(true))
    .addStringOption((o) => o.setName('telefone').setDescription('Telefone cadastrado, com DDD').setRequired(true)),
  new SlashCommandBuilder().setName('orcamento').setDescription('Enviar o orçamento de uma OS para o cliente aprovar (use no ticket)')
    .setDefaultMemberPermissions(P.ManageMessages)
    .addStringOption((o) => o.setName('codigo').setDescription('Código da OS (ex: OS000123)').setRequired(true)),
  new SlashCommandBuilder().setName('resposta').setDescription('Enviar uma resposta pronta no ticket')
    .setDefaultMemberPermissions(P.ManageMessages)
    .addStringOption((o) => o.setName('texto').setDescription('Qual resposta').setRequired(true)
      .addChoices(...C.respostas.map((r) => ({ name: r.nome.slice(0, 100), value: r.id })))),
  new SlashCommandBuilder().setName('convite').setDescription('Pegar o link de convite do servidor'),
  new SlashCommandBuilder().setName('relatorio').setDescription('Gerar agora o relatório da semana')
    .setDefaultMemberPermissions(P.ManageMessages),
  new SlashCommandBuilder().setName('fila').setDescription('Ver quem está aguardando atendimento na call')
    .setDefaultMemberPermissions(P.MoveMembers),
  new SlashCommandBuilder().setName('estatisticas').setDescription('Números dos atendimentos')
    .setDefaultMemberPermissions(P.ManageMessages),
  new SlashCommandBuilder().setName('anunciar').setDescription('Publicar um anúncio em 📢 avisos')
    .setDefaultMemberPermissions(P.ManageMessages),
  new SlashCommandBuilder().setName('ticket').setDescription('Gerenciar o ticket atual')
    .setDefaultMemberPermissions(P.ManageMessages)
    .addSubcommand((s) => s.setName('adicionar').setDescription('Adicionar alguém ao ticket')
      .addUserOption((o) => o.setName('usuario').setDescription('Quem adicionar').setRequired(true)))
    .addSubcommand((s) => s.setName('remover').setDescription('Remover alguém do ticket')
      .addUserOption((o) => o.setName('usuario').setDescription('Quem remover').setRequired(true)))
    .addSubcommand((s) => s.setName('renomear').setDescription('Renomear o canal do ticket')
      .addStringOption((o) => o.setName('nome').setDescription('Novo nome').setRequired(true)))
    .addSubcommand((s) => s.setName('fechar').setDescription('Fechar o ticket com um motivo')
      .addStringOption((o) => o.setName('motivo').setDescription('Motivo').setRequired(false))),
].map((c) => c.toJSON());

const fmtTempo = (ms) => {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400); const h = Math.floor((s % 86400) / 3600); const m = Math.floor((s % 3600) / 60);
  return `${d ? `${d}d ` : ''}${h}h ${m}min`;
};

async function cmdStatus(i, ctx) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const sit = await ctx.failover.situacao();
  const linhas = sit.instancias
    .sort((a, b) => (a.prioridade || 9) - (b.prioridade || 9))
    .map((x) => {
      const icone = x.ativo ? '🟢' : x.vivo ? '🟡' : '🔴';
      const papel = x.ativo ? 'ATIVO' : x.vivo ? 'reserva pronta' : 'offline';
      return `${icone} **${x.nome}** (${x.host}) — ${papel}${x.prioridade === 1 ? ' • principal' : ''}${x.vivo ? '' : x.ultimoSinal ? ` • último sinal <t:${unix(x.ultimoSinal)}:R>` : ''}`;
    });
  const abertos = await store.tickets.contar('aberto').catch(() => '?');
  return i.editReply({
    embeds: [embed(C.cores.principal)
      .setTitle('🤖 Status do bot')
      .setDescription(linhas.join('\n') || 'Sem instâncias registradas.')
      .addFields(
        { name: 'Rodando neste momento', value: `${ctx.failover.nome}`, inline: true },
        { name: 'Ativo desde', value: sit.lider?.desde ? `<t:${unix(sit.lider.desde)}:R>` : '—', inline: true },
        { name: 'Ping', value: `${ctx.client.ws.ping} ms`, inline: true },
        { name: 'Online há', value: fmtTempo(ctx.client.uptime || 0), inline: true },
        { name: 'Tickets abertos', value: String(abertos), inline: true },
        { name: 'Fila na call', value: String(calls.listaFila().length), inline: true },
      )],
  });
}

async function cmdEstatisticas(i) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const ini = new Date(); ini.setDate(1); ini.setHours(0, 0, 0, 0);
  const [doMes, abertos, fechados, avs] = await Promise.all([
    store.tickets.desde(ini.getTime()), store.tickets.contar('aberto'), store.tickets.contar('fechado'), store.avaliacoes.todas(),
  ]);
  const porServico = {};
  for (const t of doMes) porServico[t.servicoNome || '—'] = (porServico[t.servicoNome || '—'] || 0) + 1;
  const media = avs.length ? (avs.reduce((s, a) => s + a.nota, 0) / avs.length).toFixed(2) : '—';
  const respostas = doMes.filter((t) => t.assumidoEm).map((t) => t.assumidoEm - t.criadoEm);
  const tempoMedio = respostas.length ? Math.round(respostas.reduce((a, b) => a + b, 0) / respostas.length / 60000) : null;
  return i.editReply({
    embeds: [embed(C.cores.roxo)
      .setTitle('📊 Estatísticas de atendimento')
      .addFields(
        { name: 'Tickets no mês', value: String(doMes.length), inline: true },
        { name: 'Abertos agora', value: String(abertos), inline: true },
        { name: 'Fechados (total)', value: String(fechados), inline: true },
        { name: 'Nota média', value: `${media} ⭐ (${avs.length} avaliações)`, inline: true },
        { name: 'Tempo médio até assumir', value: tempoMedio == null ? '—' : `${tempoMedio} min`, inline: true },
        { name: 'Por serviço (mês)', value: Object.entries(porServico).sort((a, b) => b[1] - a[1]).map(([k, v]) => `• ${k}: **${v}**`).join('\n') || '—' },
      )],
  });
}

async function cmdTicket(i) {
  const cfg = await store.getConfig();
  if (!ehEquipe(i.member, cfg)) return responder(i, '❌ Só a equipe.');
  const t = await store.tickets.get(i.channelId);
  if (!t || t.status !== 'aberto') return responder(i, '❌ Use este comando dentro de um ticket aberto.');
  const sub = i.options.getSubcommand();
  if (sub === 'adicionar') {
    const u = i.options.getUser('usuario');
    await i.channel.permissionOverwrites.edit(u.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true });
    return i.reply({ content: `➕ ${u} foi adicionado ao ticket.` });
  }
  if (sub === 'remover') {
    const u = i.options.getUser('usuario');
    if (u.id === t.autorId) return responder(i, '❌ Não dá para remover o dono do ticket.');
    await i.channel.permissionOverwrites.delete(u.id);
    return i.reply({ content: `➖ ${u} foi removido do ticket.` });
  }
  if (sub === 'renomear') {
    const nome = i.options.getString('nome');
    await i.channel.setName(`🎫・${t.numero}-${nome}`.slice(0, 100));
    return responder(i, '✏️ Renomeado. (O Discord limita a 2 renomeações a cada 10 min.)');
  }
  if (sub === 'fechar') {
    await i.reply({ content: '🔒 Fechando...' });
    return tickets.fecharTicket(i.guild, i.channel, i.user, i.options.getString('motivo') || 'Atendimento finalizado');
  }
  return null;
}

function modalAnuncio() {
  const m = new ModalBuilder().setCustomId('an:modal').setTitle('📢 Novo anúncio');
  const campo = (id, label, longo, obrig, ph) => new ActionRowBuilder().addComponents(new TextInputBuilder()
    .setCustomId(id).setLabel(label).setStyle(longo ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(obrig).setPlaceholder(ph));
  m.addComponents(
    campo('titulo', 'Título', false, true, 'Ex: Promoção de limpeza + pasta térmica'),
    campo('texto', 'Mensagem', true, true, 'Texto do anúncio'),
    campo('imagem', 'Link de imagem (opcional)', false, false, 'https://...'),
    campo('marcar', 'Marcar quem pediu novidades? (sim/não)', false, false, 'sim'),
  );
  return m;
}

async function enviarAnuncio(i) {
  const cfg = await store.getConfig();
  if (!ehEquipe(i.member, cfg)) return responder(i, '❌ Só a equipe.');
  const titulo = i.fields.getTextInputValue('titulo');
  const texto = i.fields.getTextInputValue('texto');
  const imagem = i.fields.getTextInputValue('imagem')?.trim();
  const marcar = /^s/i.test(i.fields.getTextInputValue('marcar') || '');
  const e = embed(C.cores.alerta).setTitle(`📢 ${titulo}`.slice(0, 256)).setDescription(texto);
  if (/^https?:\/\//.test(imagem || '')) e.setImage(imagem);
  const canal = i.guild.channels.cache.get(cfg.ids.avisos);
  if (!canal) return responder(i, '❌ Canal de avisos não encontrado. Rode /setup.');
  await canal.send({
    content: marcar ? `<@&${cfg.ids.cargoNovidades}>` : undefined,
    embeds: [e],
    allowedMentions: { roles: marcar ? [cfg.ids.cargoNovidades] : [] },
  });
  return responder(i, `✅ Anúncio publicado em ${canal}.`);
}

async function cmdResposta(i) {
  const cfg = await store.getConfig();
  if (!ehEquipe(i.member, cfg)) return responder(i, '❌ Só a equipe.');
  const r = C.respostas.find((x) => x.id === i.options.getString('texto'));
  if (!r) return responder(i, 'Resposta não encontrada.');
  const t = await store.tickets.get(i.channelId).catch(() => null);
  const texto = r.texto
    .replace(/\{cliente\}/g, t ? `<@${t.autorId}>` : '')
    .replace(/\{numero\}/g, t ? `#${t.numero}` : '')
    .replace(/\{whatsapp\}/g, C.whatsappTexto)
    .replace(/\{site\}/g, C.site);
  if (t?.status === 'aberto') { rotinas.marcarRespondido(i.channelId); await store.tickets.set(i.channelId, { ultimaEquipeEm: Date.now() }); }
  if (t?.status === 'aberto' && !t.primeiraRespostaEm && t.autorId !== i.user.id) {
    await store.tickets.set(i.channelId, { primeiraRespostaEm: Date.now(), primeiraRespostaPor: i.user.id });
  }
  return i.reply({
    embeds: [embed(C.cores.principal).setAuthor({ name: `${i.member.displayName} • ${C.marca}`, iconURL: i.user.displayAvatarURL() }).setDescription(texto)],
    allowedMentions: { users: t ? [t.autorId] : [] },
  });
}

// A permissão padrão pode ser afrouxada no Discord; quem decide é sempre o cargo.
const SO_EQUIPE = new Set(['status', 'orcamento', 'resposta', 'relatorio', 'fila', 'estatisticas', 'anunciar', 'ticket']);

async function executar(i, ctx) {
  if (SO_EQUIPE.has(i.commandName) && !ehEquipe(i.member, await store.getConfig())) return responder(i, '❌ Só a equipe.');
  if (i.commandName === 'setup' && !i.member?.permissions?.has?.(P.Administrator)) return responder(i, '❌ Só administradores.');
  switch (i.commandName) {
    case 'setup': {
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const rel = await montarServidor(i.guild);
      await calls.sincronizar(i.guild);
      return i.editReply(`🛠️ **Servidor pronto!**\n${rel.join('\n')}\n\nDica: dê o cargo **${C.cargos.equipe.nome}** para quem atende.`);
    }
    case 'status': return cmdStatus(i, ctx);
    case 'os': return osmod.consultar(i, i.options.getString('codigo'), i.options.getString('telefone'));
    case 'orcamento': return osmod.cmdOrcamento(i);
    case 'resposta': return cmdResposta(i);
    case 'convite': {
      const cfg = await store.getConfig();
      if (!cfg.conviteCodigo) return responder(i, 'Ainda não tem convite — peça para um admin rodar **/setup**.');
      return responder(i, `🔗 Convite do servidor: **https://discord.gg/${cfg.conviteCodigo}**\nPelo site: **${C.site.replace(/\/$/, '')}/discord**`);
    }
    case 'relatorio': {
      const cfg = await store.getConfig();
      if (!ehEquipe(i.member, cfg)) return responder(i, '❌ Só a equipe.');
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      await rotinas.gerarRelatorio(i.guild, { forcar: true });
      return i.editReply(`📊 Relatório enviado em <#${cfg.ids.relatorios || cfg.ids.equipeChat}>.`);
    }
    case 'fila': {
      const l = calls.listaFila();
      return responder(i, l.length ? `🕐 **Fila na call:**\n${l.join('\n')}` : '✅ Ninguém aguardando na call agora.');
    }
    case 'estatisticas': return cmdEstatisticas(i);
    case 'anunciar': {
      const cfg = await store.getConfig();
      if (!ehEquipe(i.member, cfg)) return responder(i, '❌ Só a equipe.');
      return i.showModal(modalAnuncio());
    }
    case 'ticket': return cmdTicket(i);
    default: return null;
  }
}

module.exports = { definicoes, executar, enviarAnuncio };
