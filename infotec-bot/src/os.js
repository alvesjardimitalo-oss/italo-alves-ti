// =============================================================
//  ORDENS DE SERVIÇO — integração com o sistema (sistema.html)
//   • Consulta com código + telefone (igual ao acompanhar.html)
//   • Botão "Receber avisos aqui" → vincula a OS ao Discord do cliente
//   • Aviso automático no privado quando o status da OS muda
//   • Orçamento com botões Aprovar / Recusar (grava no sistema)
// =============================================================
const {
  ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags, ButtonBuilder, ButtonStyle,
} = require('discord.js');
const C = require('./config');
const store = require('./store');
const S = require('./sistema');
const {
  embed, responder, ehEquipe, log, linkWhats,
} = require('./util');

const vinculos = () => store.col('vinculos'); // doc = osId → { userId, codigo, ultimoStatus, ticketId }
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

async function consultar(i, codigo, telefone) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const r = await S.rastreio(codigo, telefone).catch(() => null);
  if (!r) {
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

async function vincular(osId, userId, codigo, extra = {}) {
  const os = await S.osPorId(osId);
  await vinculos().doc(osId).set({
    userId, codigo, ultimoStatus: os?.status || null, criadoEm: Date.now(), ...extra,
  }, { merge: true });
  cacheVinculos.set(osId, { userId, codigo, ultimoStatus: os?.status || null, ...extra });
}

async function ativarAvisos(i, idRast) {
  await i.deferUpdate();
  const q = await S.col('os').where('rastreioId', '==', idRast).limit(1).get();
  if (q.empty) return i.followUp({ content: 'Não consegui localizar essa OS no sistema.', flags: MessageFlags.Ephemeral });
  const os = { id: q.docs[0].id, ...q.docs[0].data() };
  await vincular(os.id, i.user.id, os.codigo);
  log(`OS ${os.codigo} vinculada a ${i.user.tag}`);
  return i.followUp({ content: `🔔 Pronto! Vou te avisar **no privado** sempre que a ${os.codigo} mudar de status.`, flags: MessageFlags.Ephemeral });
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

// /orcamento codigo:<OS> — usado pela equipe dentro do ticket
async function cmdOrcamento(i) {
  const cfg = await store.getConfig();
  if (!ehEquipe(i.member, cfg)) return responder(i, '❌ Só a equipe.');
  const t = await store.tickets.get(i.channelId);
  if (!t || t.status !== 'aberto') return responder(i, '❌ Use dentro de um ticket aberto.');
  await i.deferReply();
  const os = await S.osPorCodigo(i.options.getString('codigo'));
  if (!os) return i.editReply('❌ OS não encontrada no sistema. Confira o código (ex: OS000123).');
  await vincular(os.id, t.autorId, os.codigo, { ticketId: i.channelId });
  await store.tickets.set(i.channelId, { osId: os.id, osCodigo: os.codigo });
  const orcs = await S.orcamentosDaOS(os.id);
  const orc = orcs.find((o) => o.status === 'Pendente') || orcs[0];
  if (!orc) {
    return i.editReply({ content: `🔗 ${os.codigo} vinculada a este ticket — <@${t.autorId}> vai receber os avisos de status.\n⚠️ Essa OS ainda não tem orçamento. Crie no sistema e rode **/orcamento** de novo.`, allowedMentions: { users: [] } });
  }
  return i.editReply({
    content: orc.status === 'Pendente'
      ? `<@${t.autorId}>, seu orçamento está pronto! Confira e toque em **Aprovar** ou **Recusar**. 👇`
      : `🔗 ${os.codigo} vinculada. O último orçamento está **${orc.status}**.`,
    embeds: [embedOrcamento(orc)],
    components: orc.status === 'Pendente' ? [botoesOrcamento(orc.id)] : [],
    allowedMentions: { users: [t.autorId] },
  });
}

async function decidir(i, acao, orcId) {
  const orc = await S.orcamento(orcId);
  if (!orc) return responder(i, '❌ Orçamento não encontrado.');
  const v = orc.osId ? cacheVinculos.get(orc.osId) || (await vinculos().doc(orc.osId).get()).data() : null;
  let dono = v?.userId === i.user.id;
  if (!dono && i.guild) {
    const t = await store.tickets.get(i.channelId);
    dono = t?.autorId === i.user.id;
  }
  if (!dono) return responder(i, '❌ Só o cliente dono do orçamento pode aprovar ou recusar.');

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
  await u?.send(payload).catch(() => {});
  // Se a OS está ligada a um ticket ainda aberto, avisa lá também
  if (v.ticketId) {
    const t = await store.tickets.get(v.ticketId).catch(() => null);
    if (t?.status === 'aberto') {
      const ch = client.channels.cache.get(v.ticketId);
      await ch?.send({ content: `<@${v.userId}>`, ...payload, allowedMentions: { users: [v.userId] } }).catch(() => {});
    }
  }
  log(`Aviso de OS: ${os.codigo} → ${os.status}`);
}

async function iniciarAvisos(client) {
  pararAvisos();
  cacheVinculos.clear();
  const snap = await vinculos().get();
  snap.docs.forEach((d) => cacheVinculos.set(d.id, d.data()));

  cancelar = S.col('os').onSnapshot((s) => {
    s.docChanges().forEach(async (ch) => {
      if (ch.type === 'removed') return;
      const v = cacheVinculos.get(ch.doc.id);
      if (!v) return;
      const os = { id: ch.doc.id, ...ch.doc.data() };
      if (!os.status || os.status === v.ultimoStatus) return;
      v.ultimoStatus = os.status; // marca antes, para não avisar duas vezes
      await vinculos().doc(os.id).set({ ultimoStatus: os.status, avisadoEm: Date.now() }, { merge: true });
      await avisarMudanca(client, os, v).catch((e) => log('Erro aviso OS:', e.message));
    });
  }, (e) => log('Avisos de OS: erro no listener —', e.message));
}
function pararAvisos() { if (cancelar) { cancelar(); cancelar = null; } }

// ---------------- Roteador ----------------
async function interacao(i) {
  const [pref, acao, a] = i.customId.split(':');
  if (pref === 'orc') return decidir(i, acao, a);
  if (acao === 'consultar') return i.showModal(modalConsulta());
  if (acao === 'modal' && i.isModalSubmit()) return consultar(i, i.fields.getTextInputValue('codigo'), i.fields.getTextInputValue('telefone'));
  if (acao === 'avisar') return ativarAvisos(i, a);
  return null;
}

module.exports = {
  interacao, consultar, modalConsulta, cmdOrcamento, iniciarAvisos, pararAvisos, embedOrcamento,
};
