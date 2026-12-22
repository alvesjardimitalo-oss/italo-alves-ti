// Rotinas automáticas (rodam só no PC ativo):
//  • Cobrança de resposta: ticket sem resposta da equipe em 15 min / 1 h
//  • Relatório semanal: toda segunda às 8h no canal 📊・relatorios
//  • Lembrete de preventiva: 6 meses depois de uma manutenção
//  • Retirada, garantia e backup: lembretes.js
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const C = require('./config');
const store = require('./store');
const S = require('./sistema');
const lembretes = require('./lembretes');
const {
  embed, log, unix, linkWhats,
} = require('./util');

const MIN = 60_000;
const DIA = 24 * 60 * MIN;
const linkCanal = (gId, cId) => `https://discord.com/channels/${gId}/${cId}`;
const respondidos = new Set(); // tickets que já tiveram resposta da equipe (cache)

// ---------- Primeira resposta da equipe (chamado no messageCreate) ----------
async function registrarResposta(msg, cfg, ehEquipe) {
  if (respondidos.has(msg.channelId)) return;
  if (msg.channel.parentId !== cfg.ids.catTickets || !ehEquipe) return;
  const t = await store.tickets.get(msg.channelId);
  if (!t || t.status !== 'aberto') return;
  respondidos.add(msg.channelId);
  if (t.autorId === msg.author.id || t.primeiraRespostaEm) return;
  await store.tickets.set(msg.channelId, { primeiraRespostaEm: Date.now(), primeiraRespostaPor: msg.author.id });
}
const marcarRespondido = (id) => respondidos.add(id);

// ---------- Cobrança de resposta ----------
async function verificarSLA(guild) {
  const cfg = await store.getConfig();
  const fila = guild.channels.cache.get(cfg.ids.fila);
  const agora = Date.now();
  for (const t of await store.tickets.abertos()) {
    if (t.primeiraRespostaEm || t.responsavelId) continue;
    const idade = agora - t.criadoEm;
    let nivel = null;
    if (idade > 60 * MIN && !t.cobrado60) nivel = 60;
    else if (idade > 15 * MIN && !t.cobrado15) nivel = 15;
    if (!nivel) continue;
    await store.tickets.set(t.id, nivel === 60 ? { cobrado60: true, cobrado15: true } : { cobrado15: true });
    await fila?.send({
      content: `<@&${cfg.ids.cargoEquipe}>`,
      embeds: [embed(nivel === 60 ? C.cores.erro : C.cores.alerta)
        .setTitle(nivel === 60 ? '🚨 Ticket sem resposta há mais de 1 hora!' : '⏰ Ticket esperando resposta há 15 min')
        .setDescription(`**#${t.numero}** — ${t.servicoNome}\nCliente: <@${t.autorId}> • aberto <t:${unix(t.criadoEm)}:R>\n\nAlguém assume? ✋`)],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(`Ir para o ticket #${t.numero}`).setURL(linkCanal(guild.id, t.id)),
      )],
      allowedMentions: { roles: [cfg.ids.cargoEquipe] },
    }).catch(() => {});
    log(`Cobrança: ticket #${t.numero} sem resposta (${nivel} min)`);
  }
}

// ---------- Relatório semanal ----------
function chaveSemana(d = new Date()) {
  const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dia = x.getUTCDay() || 7;
  x.setUTCDate(x.getUTCDate() + 4 - dia);
  const ano = new Date(Date.UTC(x.getUTCFullYear(), 0, 1));
  return `${x.getUTCFullYear()}-S${Math.ceil(((x - ano) / DIA + 1) / 7)}`;
}

async function gerarRelatorio(guild, { forcar = false } = {}) {
  const agora = new Date();
  const cfg = await store.getConfig(true);
  const semana = chaveSemana(agora);
  if (!forcar) {
    if (agora.getHours() < 8) return false; // segunda às 8h ou, se o bot estava desligado, no primeiro dia da semana em que ligar
    if (cfg.relatorioSemana === semana) return false;
  }
  const desde = Date.now() - 7 * DIA;
  const [tks, avs, leads, osAb] = await Promise.all([
    store.tickets.desde(desde),
    store.avaliacoes.todas().then((l) => l.filter((a) => a.criadoEm >= desde)),
    S.leadsDesde(desde).catch(() => []),
    S.osAbertas().catch(() => []),
  ]);
  const porServico = {};
  tks.forEach((t) => { porServico[t.servicoNome] = (porServico[t.servicoNome] || 0) + 1; });
  const resp = tks.filter((t) => t.primeiraRespostaEm).map((t) => t.primeiraRespostaEm - t.criadoEm);
  const media = resp.length ? Math.round(resp.reduce((a, b) => a + b, 0) / resp.length / MIN) : null;
  const nota = avs.length ? (avs.reduce((s, a) => s + a.nota, 0) / avs.length).toFixed(1) : null;
  const porStatus = {};
  osAb.forEach((o) => { porStatus[o.status] = (porStatus[o.status] || 0) + 1; });
  const fmt = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `• ${k}: **${v}**`).join('\n') || '—';
  const prontas = osAb.filter((o) => o.status === 'Pronto para retirada');

  const e = embed(C.cores.roxo)
    .setTitle('📊 Relatório da semana — Ítalo InfoTec')
    .setDescription(`Últimos 7 dias (até ${agora.toLocaleDateString('pt-BR')})`)
    .addFields(
      { name: '🎫 Tickets abertos', value: String(tks.length), inline: true },
      { name: '✅ Fechados', value: String(tks.filter((t) => t.status === 'fechado').length), inline: true },
      { name: '⏱️ 1ª resposta (média)', value: media == null ? '—' : media >= 60 ? `${Math.floor(media / 60)}h ${media % 60}min` : `${media} min`, inline: true },
      { name: '⭐ Nota média', value: nota ? `${nota} (${avs.length} avaliações)` : 'sem avaliações', inline: true },
      { name: '🌐 Pedidos pelo site', value: String(leads.length), inline: true },
      { name: '🤝 Viraram cliente', value: String(leads.filter((l) => l.status === 'Virou cliente').length), inline: true },
      { name: 'Tickets por serviço', value: fmt(porServico) },
      { name: `🛠️ OS em aberto no sistema (${osAb.length})`, value: fmt(porStatus) },
    );
  if (prontas.length) e.addFields({ name: '🎉 Prontas esperando retirada', value: prontas.slice(0, 10).map((o) => `• ${o.codigo} — ${o.equipamento || ''} (${String(o.clienteNome || '').split(' ')[0]})`).join('\n') });
  const ruins = avs.filter((a) => a.nota <= 3 && a.comentario);
  if (ruins.length) e.addFields({ name: '⚠️ Pontos de atenção', value: ruins.slice(0, 5).map((a) => `• ${'⭐'.repeat(a.nota)} “${a.comentario.slice(0, 120)}”`).join('\n') });

  const canal = guild.channels.cache.get(cfg.ids.relatorios) || guild.channels.cache.get(cfg.ids.equipeChat);
  await canal?.send({ embeds: [e] });
  if (!forcar) await store.salvarConfig({ ...cfg, relatorioSemana: semana });
  log('Relatório semanal enviado.');
  return true;
}

// ---------- Lembrete de preventiva (6 meses) ----------
async function verificarPreventiva(client, guild) {
  const cfg = await store.getConfig();
  const limite = Date.now() - 180 * DIA;
  // Só a janela dos últimos 60 dias que completaram 6 meses, para não reler todos os tickets a cada 6 h
  const q = await store.col('tickets').where('fechadoEm', '>=', limite - 60 * DIA).where('fechadoEm', '<=', limite).get();
  const candidatos = q.docs.map((d) => ({ id: d.id, ...d.data() }))
    .filter((t) => t.status === 'fechado' && t.servicoId === 'manutencao' && !t.preventivaEnviada);
  for (const t of candidatos) {
    await store.tickets.set(t.id, { preventivaEnviada: Date.now() });
    const ref = store.col('preventiva').doc(t.autorId);
    const s = await ref.get();
    if (s.exists && Date.now() - s.data().em < 150 * DIA) continue; // no máx. 1 lembrete a cada ~5 meses
    await ref.set({ em: Date.now() });
    const equip = t.respostas?.equipamento ? ` (${t.respostas.equipamento})` : '';
    const u = await client.users.fetch(t.autorId).catch(() => null);
    await u?.send({
      embeds: [embed(C.cores.ok)
        .setTitle('🧹 Hora da manutenção preventiva!')
        .setDescription([
          `Oi! Já faz uns **6 meses** desde o último atendimento do seu equipamento${equip}.`,
          '',
          'Uma **limpeza interna com troca de pasta térmica** evita superaquecimento, travamentos e deixa o computador mais rápido e durável.',
          '',
          'Quer agendar? É só abrir um ticket ou chamar no WhatsApp. 😉',
        ].join('\n'))],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setEmoji('🎫').setLabel('Abrir ticket').setURL(linkCanal(guild.id, cfg.ids.abrirTicket)),
        new ButtonBuilder().setStyle(ButtonStyle.Link).setEmoji('💬').setLabel('Agendar no WhatsApp').setURL(linkWhats('Olá! Quero agendar uma manutenção preventiva.')),
      )],
    }).catch(() => {});
    log(`Lembrete de preventiva enviado para ${t.autorTag}`);
  }
}

function iniciar(client, guild) {
  const timers = [];
  const seguro = (fn, nome) => () => fn().catch((e) => log(`${nome}:`, e.message));
  timers.push(setInterval(seguro(() => verificarSLA(guild), 'Cobrança'), 5 * MIN));
  timers.push(setInterval(seguro(() => gerarRelatorio(guild), 'Relatório'), 15 * MIN));
  timers.push(setInterval(seguro(() => verificarPreventiva(client, guild), 'Preventiva'), 6 * 60 * MIN));
  const diario = seguro(() => lembretes.diario(client, guild), 'Lembretes');
  const backup = seguro(() => lembretes.backup(guild, chaveSemana()), 'Backup');
  timers.push(setInterval(diario, 60 * MIN), setInterval(backup, 6 * 60 * MIN), setTimeout(diario, 3 * MIN), setTimeout(backup, 4 * MIN));
  timers.push(setTimeout(seguro(() => verificarSLA(guild), 'Cobrança'), 30_000));
  timers.push(setTimeout(seguro(() => gerarRelatorio(guild), 'Relatório'), 60_000));
  timers.push(setTimeout(seguro(() => verificarPreventiva(client, guild), 'Preventiva'), 2 * MIN));
  return timers;
}

module.exports = { iniciar, registrarResposta, marcarRespondido, gerarRelatorio };
