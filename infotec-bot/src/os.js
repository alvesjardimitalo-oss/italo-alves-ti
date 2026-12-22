// =============================================================
//  ORDENS DE SERVIÇO — integração com o sistema (sistema.html)
//   • Consulta com código + telefone (igual ao acompanhar.html)
//   • Botão "Receber avisos aqui" → vincula a OS ao Discord do cliente
//   • Aviso automático no privado quando o status da OS muda
//   • Orçamento com botões Aprovar / Recusar (grava no sistema)
//   • Código + telefone só dá para VER e receber avisos: aprovar orçamento
//     exige a equipe ter confirmado que a conta do Discord é do cliente
// =============================================================
const {
  ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags, ButtonBuilder, ButtonStyle,
} = require('discord.js');
const C = require('./config');
const store = require('./store');
const S = require('./sistema');
const {
  embed, responder, ehEquipe, log, linkWhats, zapCliente,
} = require('./util');

const vinculos = () => store.col('vinculos'); // doc = osId → { userId, codigo, ultimoStatus, ticketId, confirmado }
const dinheiro = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = (iso) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('pt-BR') : '—');

const MENSAGENS = {
  Recebido: { emoji: '📥', cor: C.cores.principal, texto: 'Recebemos o seu equipamento e ele já está na fila de análise.' },
  'Em análise': { emoji: '🔍', cor: C.cores.principal, texto: 'Seu equipamento está **em análise**. Logo te passamos o diagnóstico.' },
  'Aguardando aprovação': { emoji: '📋', cor: C.cores.alerta, texto: 'O **orçamento está pronto** e aguarda a sua aprovação.' },
  'Em manutenção': { emoji: '🛠️', cor: C.cores.principal, texto: 'Mãos à obra! Seu equipamento está **em manutenção**.' },
  'Aguardando peça': { emoji: '📦', cor: C.cores.alerta, texto: 'Estamos **aguardando a chegada de uma peça**. Avisamos assim que chegar.' },
  'Pronto para retirada': { emoji: '🎉', cor: C.cores.ok, texto: 'Seu equipamento está **pronto para retirada**! Atendimento 24h — combine o melhor horário pelo WhatsApp.' },
  Entregue: { emoji: '✅', cor: C.cores.ok, texto: 'Equipamento **entregue**. Obrigado pela confiança! Qualquer coisa, é só abrir um ticket.' },
  'Sem conserto': { emoji: '⚠️', cor: C.cores.erro, texto: 'Infelizmente o equipamento **não tem conserto viável**. Fale com a gente para combinar a retirada.' },
};

function embedOS(r) {
  const e = embed(C.cores.principal)
    .setTitle(`🔎 ${r.codigo} — ${r.equipamento || 'Equipamento'}`)
    .addFields(
      { name: 'Status', value: `**${r.status || '—'}**`, inline: true },
      { name: 'Entrada', value: dataBR(r.entrada), inline: true },
      { name: 'Saída', value: r.saida ? dataBR(r.saida) : '—', inline: true },
    );
  if (r.orcamento) e.addFields({ name: 'Orçamento', value: `#${r.orcamento.numero} • ${r.orcamento.status} • ${dinheiro(r.orcamento.total)}`, inline: false });
  if (r.recado) e.addFields({ name: '📝 Recado da assistência', value: String(r.recado).slice(0, 1024) });
  if (r.atualizadoEm) e.setFooter({ text: `Atualizado em ${new Date(r.atualizadoEm).toLocaleString('pt-BR')} • ${C.marca}` });
  return e;
}

// ---------------- Consulta ----------------
function modalConsulta() {
  const m = new ModalBuilder().setCustomId('os:modal').setTitle('🔎 Consultar OS');
  m.addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('codigo').setLabel('Código da OS')
      .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20).setPlaceholder('Ex: OS000123 ou 123')),
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('telefone').setLabel('Seu telefone (com DDD)')
      .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20).setPlaceholder('(33) 9 0000-0000')),
  );
  return m;
}

// O código da OS é sequencial: sem limite, dava para testar um por um com o telefone de alguém.
const erros = new Map(); // userId → horários das consultas sem resultado
const MAX_ERROS = 5; const JANELA_ERROS = 15 * 60_000;
function bloqueado(userId) {
  const l = (erros.get(userId) || []).filter((t) => Date.now() - t < JANELA_ERROS);
  if (l.length) erros.set(userId, l); else erros.delete(userId);
  return l.length >= MAX_ERROS;
}

async function consultar(i, codigo, telefone) {
  if (bloqueado(i.user.id)) return responder(i, '⏳ Muitas tentativas sem resultado. Espere 15 minutos ou abra um ticket em 🎫・abrir-ticket.');
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  let r;
  try { r = await S.rastreio(codigo, telefone); } catch (e) {
    log('Consulta de OS:', e.message);
    return i.editReply('⚠️ O sistema não respondeu agora. Tente de novo em alguns minutos.');
  }
  if (!r) {
    erros.set(i.user.id, [...(erros.get(i.user.id) || []), Date.now()]);
    if (bloqueado(i.user.id)) log(`Consulta de OS: ${i.user.tag} errou ${MAX_ERROS} vezes seguidas e ficou bloqueado por 15 min.`);
    return i.editReply({
      content: '🔎 Não encontrei essa OS. Confira o **código** (está no comprovante de entrada) e o **telefone** cadastrado.',
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Acompanhar no site').setURL(C.paginaOS))],
    });
  }
  // O botão carrega o ID público (hash) — só quem acertou código + telefone consegue vincular
  return i.editReply({
    embeds: [embedOS(r)],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`os:avisar:${r.id.slice(0, 64)}`).setStyle(ButtonStyle.Success).setEmoji('🔔').setLabel('Receber avisos desta OS aqui'),
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Ver no site').setURL(`${C.paginaOS}?os=${encodeURIComponent(r.codigo)}`),
    )],
  });
}

const lerVinculo = async (osId) => (await vinculos().doc(osId).get()).data() || null;

async function vincular(os, userId, extra = {}) {
  const v = { userId, codigo: os.codigo, ultimoStatus: os.status || null, criadoEm: Date.now(), ticketId: null, confirmado: false, ...extra };
  await vinculos().doc(os.id).set(v);
  cacheVinculos.set(os.id, v);
}

const canalFila = async (client) => {
  const cfg = await store.getConfig();
  return { cfg, canal: client.guilds.cache.get(process.env.GUILD_ID)?.channels.cache.get(cfg.ids.fila) };
};

// Pede para a equipe conferir se a conta do Discord é mesmo do cliente da OS.
async function pedirConfirmacao(client, os, userId, motivo) {
  const { cfg, canal } = await canalFila(client);
  await canal?.send({
    content: `<@&${cfg.ids.cargoEquipe}>`,
    embeds: [embed(C.cores.alerta)
      .setTitle(`🔗 ${os.codigo}: esta conta é do cliente?`)
      .setDescription(`<@${userId}> ${motivo}\n\n**Cliente no sistema:** ${os.clienteNome || '—'}\nConfirme com o cliente (WhatsApp ou ticket) antes de liberar. Sem isso, a conta não aprova orçamento.`)],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`vin:ok:${os.id}:${userId}`).setStyle(ButtonStyle.Success).setEmoji('✅').setLabel('É o cliente'),
      new ButtonBuilder().setCustomId(`vin:nao:${os.id}:${userId}`).setStyle(ButtonStyle.Danger).setEmoji('🚫').setLabel('Não é'),
    )],
    allowedMentions: { roles: [cfg.ids.cargoEquipe] },
  });
}

async function ativarAvisos(i, idRast) {
  await i.deferUpdate();
  const dizer = (content) => i.followUp({ content, flags: MessageFlags.Ephemeral });
  const q = await S.col('os').where('rastreioId', '==', idRast).limit(1).get();
  if (q.empty) return dizer('Não consegui localizar essa OS no sistema.');
  const os = { id: q.docs[0].id, ...q.docs[0].data() };
  const atual = await lerVinculo(os.id);
  if (atual && atual.userId !== i.user.id) {
    await pedirConfirmacao(i.client, os, i.user.id, `quer receber os avisos, mas a OS **já está ligada a <@${atual.userId}>**. Confirmar passa a OS para a conta nova.`);
    return dizer(`🔒 A ${os.codigo} já está ligada a outra conta. A equipe foi avisada e vai conferir com você.`);
  }
  if (!atual) {
    await vincular(os, i.user.id);
    await pedirConfirmacao(i.client, os, i.user.id, 'ligou esta OS à conta dele(a) com o código e o telefone.');
    log(`OS ${os.codigo} vinculada a ${i.user.tag}`);
  }
  const chegou = await i.user.send(`🔔 Avisos da **${os.codigo}** ligados! Toda mudança de status chega aqui.`).then(() => true).catch(() => false);
  return dizer(chegou
    ? `🔔 Pronto! Vou te avisar **no privado** sempre que a ${os.codigo} mudar de status.`
    : `⚠️ A ${os.codigo} foi ligada, mas **seu privado está fechado** e os avisos não vão chegar. No nome do servidor, abra *Configurações de privacidade* e ligue **Mensagens diretas**.`);
}

async function decidirVinculo(i, acao, osId, userId) {
  if (!ehEquipe(i.member, await store.getConfig())) return responder(i, '❌ Só a equipe.');
  await i.deferUpdate();
  const os = await S.osPorId(osId);
  if (!os) return i.followUp({ content: '❌ OS não encontrada.', flags: MessageFlags.Ephemeral });
  const atual = await lerVinculo(osId);
  if (acao === 'ok') {
    await vincular(os, userId, { confirmado: true, confirmadoPor: i.user.id, ticketId: atual?.userId === userId ? atual.ticketId || null : null });
    const u = await i.client.users.fetch(userId).catch(() => null);
    await u?.send(`✅ A equipe confirmou sua conta na **${os.codigo}**. Você já pode aprovar orçamentos por aqui.`).catch(() => {});
  } else if (atual?.userId === userId) {
    await vinculos().doc(osId).delete();
    cacheVinculos.delete(osId);
  }
  return i.editReply({
    content: '', components: [],
    embeds: [embed(acao === 'ok' ? C.cores.ok : C.cores.erro).setDescription(acao === 'ok'
      ? `✅ ${i.user} confirmou <@${userId}> como cliente da **${os.codigo}**.`
      : `🚫 ${i.user} recusou <@${userId}> na **${os.codigo}**.`)],
  });
}

// ---------------- Orçamento ----------------
function embedOrcamento(orc) {
  const itens = (orc.itens || []).map((it) => `• ${it.qtd}x ${it.descricao} — **${dinheiro((Number(it.qtd) || 0) * (Number(it.valor) || 0))}**`).join('\n') || '—';
  const e = embed(C.cores.alerta)
    .setTitle(`📋 Orçamento #${orc.numero} — ${orc.osCodigo || ''}`)
    .setDescription(`**${orc.equipamentoDesc || 'Equipamento'}**\n\n${itens}`.slice(0, 4000))
    .addFields(
      ...(Number(orc.desconto) ? [{ name: 'Desconto', value: `- ${dinheiro(orc.desconto)}`, inline: true }] : []),
      { name: 'Total', value: `**${dinheiro(orc.total)}**`, inline: true },
      { name: 'Validade', value: orc.validadeDias ? `${orc.validadeDias} dias` : '—', inline: true },
      { name: 'Status', value: orc.status, inline: true },
    );
  if (orc.obs) e.addFields({ name: 'Observações', value: String(orc.obs).slice(0, 1024) });
  return e;
}
function botoesOrcamento(orcId, desativar = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`orc:aprovar:${orcId}`).setStyle(ButtonStyle.Success).setEmoji('✅').setLabel('Aprovar orçamento').setDisabled(desativar),
    new ButtonBuilder().setCustomId(`orc:recusar:${orcId}`).setStyle(ButtonStyle.Danger).setEmoji('❌').setLabel('Recusar').setDisabled(desativar),
    new ButtonBuilder().setStyle(ButtonStyle.Link).setEmoji('💬').setLabel('Dúvida? WhatsApp').setURL(linkWhats(`Olá! Tenho uma dúvida sobre o orçamento #${orcId.slice(0, 6)}.`)),
  );
}

// /orcamento codigo:<OS> — a equipe confere numa prévia só dela antes de o cliente ver qualquer coisa
async function cmdOrcamento(i) {
  const cfg = await store.getConfig();
  if (!ehEquipe(i.member, cfg)) return responder(i, '❌ Só a equipe.');
  const t = await store.tickets.get(i.channelId);
  if (!t || t.status !== 'aberto') return responder(i, '❌ Use dentro de um ticket aberto.');
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const os = await S.osPorCodigo(i.options.getString('codigo'));
  if (!os) return i.editReply('❌ OS não encontrada no sistema. Confira o código (ex: OS000123).');
  const orc = await orcamentoAtual(os.id);
  const atual = await lerVinculo(os.id);
  const tel = S.ultimos8(os.clienteTelefone); const telTicket = S.ultimos8(t.respostas?.whatsapp);
  const alertas = [
    telTicket && tel && telTicket !== tel ? '⚠️ O WhatsApp informado no ticket é **diferente** do cadastrado nesta OS.' : '',
    atual && atual.userId !== t.autorId ? `⚠️ Esta OS está ligada a **outra conta**: <@${atual.userId}>.` : '',
    orc ? '' : '⚠️ Esta OS ainda não tem orçamento. Dá para ligar os avisos agora e enviar o orçamento depois.',
  ].filter(Boolean);
  return i.editReply({
    content: [
      '**Confira antes de enviar** (só você vê):',
      `• OS: **${os.codigo}** — ${[os.equipamento, os.marca, os.modelo].filter(Boolean).join(' ') || '—'}`,
      `• Cliente no sistema: **${os.clienteNome || '—'}**${tel ? ` (final ${tel.slice(-4)})` : ''}`,
      `• Vai para: <@${t.autorId}> (${t.autorTag || ''})`,
      ...alertas,
    ].join('\n'),
    embeds: orc ? [embedOrcamento(orc)] : [],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`orc:enviar:${os.id}`).setStyle(alertas.length && orc ? ButtonStyle.Danger : ButtonStyle.Success)
        .setLabel(orc ? 'É este cliente, enviar' : 'É este cliente, ligar avisos'),
      new ButtonBuilder().setCustomId('orc:cancelar').setStyle(ButtonStyle.Secondary).setLabel('Cancelar'),
    )],
  });
}

const orcamentoAtual = async (osId) => {
  const orcs = await S.orcamentosDaOS(osId);
  return orcs.find((o) => o.status === 'Pendente') || orcs[0] || null;
};

async function enviarOrcamento(i, osId) {
  if (!ehEquipe(i.member, await store.getConfig())) return responder(i, '❌ Só a equipe.');
  const t = await store.tickets.get(i.channelId);
  if (!t || t.status !== 'aberto') return responder(i, '❌ Este ticket não está mais aberto.');
  await i.deferUpdate();
  const os = await S.osPorId(osId);
  if (!os) return i.editReply({ content: '❌ OS não encontrada.', embeds: [], components: [] });
  const orc = await orcamentoAtual(os.id);
  await vincular(os, t.autorId, { ticketId: i.channelId, confirmado: true, confirmadoPor: i.user.id });
  await store.tickets.set(i.channelId, { osId: os.id, osCodigo: os.codigo, ultimaEquipeEm: Date.now() });
  const pendente = orc?.status === 'Pendente';
  await i.channel.send(orc ? {
    content: pendente
      ? `<@${t.autorId}>, seu orçamento está pronto! Confira e toque em **Aprovar** ou **Recusar**. 👇`
      : `🔗 ${os.codigo} ligada a este ticket. O último orçamento está **${orc.status}**.`,
    embeds: [embedOrcamento(orc)],
    components: pendente ? [botoesOrcamento(orc.id)] : [],
    allowedMentions: { users: [t.autorId] },
  } : { content: `🔗 ${os.codigo} ligada a este ticket. <@${t.autorId}>, você vai receber aqui e no privado os avisos de cada etapa.`, allowedMentions: { users: [t.autorId] } });
  return i.editReply({ content: `✅ ${orc ? 'Enviado' : 'Avisos ligados'} (${os.codigo}).`, embeds: [], components: [] });
}

// O código vai sozinho na 2ª mensagem: no celular é só segurar nela e copiar.
async function enviarPix(enviar, orc, frase) {
  const pix = await S.pixDoOrcamento(orc);
  if (!pix) return false;
  await enviar({ embeds: [embed(C.cores.ok).setTitle(`💠 Pix do orçamento #${orc.numero} · ${dinheiro(pix.saldo)}`)
    .setDescription(`${frase}\n\nCopie o código da mensagem abaixo e cole no app do seu banco, em **Pix copia e cola**. Confira se aparece **${pix.nome}** antes de pagar.\nDepois mande o comprovante no ticket ou no WhatsApp ${C.whatsappTexto}: a baixa é feita pela equipe.`)] });
  await enviar({ content: pix.codigo });
  return true;
}

async function decidir(i, acao, orcId) {
  const orc = await S.orcamento(orcId);
  if (!orc) return responder(i, '❌ Orçamento não encontrado.');
  const v = orc.osId ? await lerVinculo(orc.osId) : null;
  if (v?.userId !== i.user.id) return responder(i, '❌ Só o cliente dono do orçamento pode aprovar ou recusar.');
  // Na versão antiga, só o /orcamento (equipe) gravava o ticket: vale se o ticket for mesmo desta pessoa.
  const pelaEquipe = v.confirmado || (v.ticketId && (await store.tickets.get(v.ticketId))?.autorId === i.user.id);
  if (!pelaEquipe) {
    await i.deferReply({ flags: i.guild ? MessageFlags.Ephemeral : undefined });
    const os = await S.osPorId(orc.osId);
    if (os && Date.now() - (v.pedidoEm || 0) > 3600_000) {
      await pedirConfirmacao(i.client, os, i.user.id, `quer **${acao === 'aprovar' ? 'aprovar' : 'recusar'}** o orçamento #${orc.numero}.`);
      await vinculos().doc(orc.osId).set({ pedidoEm: Date.now() }, { merge: true });
    }
    return i.editReply('🔒 Por segurança, a equipe precisa confirmar que esta conta é sua antes de você decidir o orçamento. Já avisei e você recebe uma mensagem aqui quando estiver liberado. Depois é só tocar no botão de novo.');
  }

  const decisao = acao === 'aprovar' ? 'Aprovado' : 'Recusado';
  await i.deferUpdate();
  const r = await S.decidirOrcamento(orcId, decisao, i.user.tag);
  if (r.jaDecidido) {
    await i.editReply({ components: [botoesOrcamento(orcId, true)] });
    return i.followUp({ content: `Esse orçamento já estava **${r.jaDecidido}**.`, flags: i.guild ? MessageFlags.Ephemeral : undefined });
  }
  await i.editReply({ embeds: [embedOrcamento(r.orc)], components: [] });
  await i.followUp({
    content: decisao === 'Aprovado'
      ? '✅ **Orçamento aprovado!** Já avisamos a equipe e o serviço vai começar. Você recebe os próximos avisos por aqui. 🛠️'
      : '❌ Orçamento recusado. A equipe vai entrar em contato para combinar a retirada do equipamento.',
  });
  if (decisao === 'Aprovado') {
    await enviarPix((m) => i.followUp(m), { ...r.orc, id: orcId }, 'Se quiser adiantar o pagamento, use este Pix com o valor certo.')
      .catch((e) => log(`Pix do orçamento #${orc.numero} não enviado: ${e.message}`));
  }
  if (r.novoStatusOs && orc.osId && cacheVinculos.has(orc.osId)) {
    cacheVinculos.get(orc.osId).ultimoStatus = r.novoStatusOs;
    await vinculos().doc(orc.osId).set({ ultimoStatus: r.novoStatusOs }, { merge: true });
  }

  const cfg = await store.getConfig();
  const guild = i.client.guilds.cache.get(process.env.GUILD_ID);
  guild?.channels.cache.get(cfg.ids.fila)?.send({
    content: `<@&${cfg.ids.cargoEquipe}>`,
    embeds: [embed(decisao === 'Aprovado' ? C.cores.ok : C.cores.erro)
      .setDescription(`${decisao === 'Aprovado' ? '✅' : '❌'} **${i.user.tag}** ${decisao === 'Aprovado' ? 'APROVOU' : 'RECUSOU'} o orçamento **#${orc.numero}** (${orc.osCodigo || ''} • ${dinheiro(orc.total)}) pelo Discord.${r.novoStatusOs ? `\nA OS foi para **${r.novoStatusOs}** no sistema.` : ''}`)],
    allowedMentions: { roles: [cfg.ids.cargoEquipe] },
  }).catch(() => {});
  log(`Orçamento #${orc.numero} ${decisao} por ${i.user.tag}`);
  return null;
}

// ---------------- Avisos automáticos de status ----------------
const cacheVinculos = new Map();
let cancelar = null;

async function avisarMudanca(client, os, v) {
  const msg = MENSAGENS[os.status] || { emoji: 'ℹ️', cor: C.cores.principal, texto: `Status atualizado para **${os.status}**.` };
  const e = embed(msg.cor)
    .setTitle(`${msg.emoji} ${os.codigo} — ${os.status}`)
    .setDescription(`${[os.equipamento, os.marca, os.modelo].filter(Boolean).join(' ')}\n\n${msg.texto}`);
  if (os.recado) e.addFields({ name: '📝 Recado da assistência', value: String(os.recado).slice(0, 1024) });
  const linhas = [];
  let orcPendente = null;
  if (os.status === 'Aguardando aprovação') {
    orcPendente = (await S.orcamentosDaOS(os.id)).find((o) => o.status === 'Pendente');
    if (orcPendente) linhas.push(botoesOrcamento(orcPendente.id));
  }
  linhas.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Acompanhar no site').setURL(`${C.paginaOS}?os=${encodeURIComponent(os.codigo)}`),
    new ButtonBuilder().setStyle(ButtonStyle.Link).setEmoji('💬').setLabel('WhatsApp').setURL(linkWhats(`Olá! Sobre a minha ${os.codigo}.`)),
  ));
  const payload = { embeds: orcPendente ? [e, embedOrcamento(orcPendente)] : [e], components: linhas };

  const u = await client.users.fetch(v.userId).catch(() => null);
  let chegou = u ? await u.send(payload).then(() => true).catch(() => false) : false;
  if (chegou && os.status === 'Pronto para retirada' && (v.confirmado || v.ticketId)) {
    for (const o of (await S.orcamentosDaOS(os.id).catch(() => [])).filter((x) => x.status === 'Aprovado')) {
      await enviarPix((m) => u.send(m), o, 'Seu equipamento está pronto! Se preferir, já pode pagar por aqui.')
        .catch((e) => log(`Pix do orçamento #${o.numero} não enviado: ${e.message}`));
    }
  }
  // Se a OS está ligada a um ticket ainda aberto, avisa lá também
  if (v.ticketId) {
    const t = await store.tickets.get(v.ticketId).catch(() => null);
    if (t?.status === 'aberto') {
      const ch = client.channels.cache.get(v.ticketId);
      if (ch) chegou = await ch.send({ content: `<@${v.userId}>`, ...payload, allowedMentions: { users: [v.userId] } }).then(() => true).catch(() => chegou);
    }
  }
  if (!chegou) {
    const { canal } = await canalFila(client);
    const zap = zapCliente(os.clienteTelefone, `Olá! Aqui é da ${C.marca}. A sua ${os.codigo} mudou para: ${os.status}.`);
    await canal?.send({
      embeds: [embed(C.cores.alerta).setDescription(`📵 Não consegui avisar <@${v.userId}> que a **${os.codigo}** está em **${os.status}** (privado fechado). Avise pelo WhatsApp.`)],
      components: zap ? [new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setEmoji('💬').setLabel('Avisar no WhatsApp').setURL(zap))] : [],
    }).catch(() => {});
  }
  log(`Aviso de OS: ${os.codigo} → ${os.status}`);
}

async function iniciarAvisos(client) {
  pararAvisos();
  cacheVinculos.clear();
  const snap = await vinculos().get();
  snap.docs.forEach((d) => cacheVinculos.set(d.id, d.data()));

  cancelar = store.escutar(() => S.col('os'), (s) => {
    s.docChanges().forEach(async (ch) => {
      if (ch.type === 'removed') return;
      const v = cacheVinculos.get(ch.doc.id);
      if (!v) return;
      const os = { id: ch.doc.id, ...ch.doc.data() };
      if (!os.status || os.status === v.ultimoStatus) return;
      v.ultimoStatus = os.status; // marca antes, para não avisar duas vezes
      try {
        await vinculos().doc(os.id).set({ ultimoStatus: os.status, avisadoEm: Date.now() }, { merge: true });
        await avisarMudanca(client, os, v);
      } catch (e) { log('Erro aviso OS:', e.message); }
    });
  }, 'Avisos de OS');
}
function pararAvisos() { if (cancelar) { cancelar(); cancelar = null; } }

// ---------------- Roteador ----------------
async function interacao(i) {
  const [pref, acao, a, b] = i.customId.split(':');
  if (pref === 'vin') return decidirVinculo(i, acao, a, b);
  if (pref === 'orc' && acao === 'enviar') return enviarOrcamento(i, a);
  if (pref === 'orc' && acao === 'cancelar') return i.update({ content: 'Cancelado. O cliente não viu nada.', embeds: [], components: [] });
  if (pref === 'orc') return decidir(i, acao, a);
  if (acao === 'consultar') return i.showModal(modalConsulta());
  if (acao === 'modal' && i.isModalSubmit()) return consultar(i, i.fields.getTextInputValue('codigo'), i.fields.getTextInputValue('telefone'));
  if (acao === 'avisar') return ativarAvisos(i, a);
  return null;
}

module.exports = {
  interacao, consultar, modalConsulta, cmdOrcamento, iniciarAvisos, pararAvisos, embedOrcamento, decidir, avisarMudanca,
};
