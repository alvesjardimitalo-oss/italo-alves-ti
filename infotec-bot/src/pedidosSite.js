// Pedidos do "Fale comigo" / Alvesinho do site.
// O site já grava cada pedido em ti/base/leads (status "Novo"). O bot só escuta
// essa coleção e avisa a equipe em 🌐・pedidos-do-site — sem mexer no site.
// Pedidos da loja da Karen (sacola, Black Friday, consórcio) são ignorados.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const C = require('./config');
const store = require('./store');
const S = require('./sistema');
const {
  embed, log, ehEquipe, responder, zapCliente, unix,
} = require('./util');

let cancelar = null;
const avisados = () => store.col('leads_avisados');
const JANELA = 24 * 3600_000; // mais velho que isso ao ligar: vai na lista de atrasados, não um por um

const zap = (numero, nome) => zapCliente(numero, `Olá${nome ? `, ${String(nome).split(' ')[0]}` : ''}! Aqui é da ${C.marca}, recebi seu pedido pelo site. 😊`);

function cartao(l, status) {
  const e = embed(status === 'Novo' ? C.cores.roxo : C.cores.ok)
    .setTitle('🌐 Novo pedido pelo site')
    .addFields(
      { name: 'Nome', value: String(l.nome || '—').slice(0, 100), inline: true },
      { name: 'WhatsApp', value: String(l.whatsapp || '—'), inline: true },
      { name: 'Cidade', value: String(l.cidade || '—').slice(0, 100), inline: true },
    );
  if (l.equipamento || l.problema) e.addFields({ name: 'Equipamento / problema', value: [l.equipamento, l.problema].filter(Boolean).join(' • ').slice(0, 300) });
  if (l.servico || l.atendimento) e.addFields({ name: 'Serviço', value: [l.servico, l.atendimento].filter(Boolean).join(' • ').slice(0, 200) });
  if (l.detalhe) e.addFields({ name: 'Detalhes', value: String(l.detalhe).replace(/\s*\[(ref|cupom|pedido):[^\]]*\]/g, '').slice(0, 1024) || '—' });
  const origem = [l.origem, l.utm, l.indicacao && `indicação: ${l.indicacao}`].filter(Boolean).join(' • ');
  if (origem) e.addFields({ name: 'Origem', value: origem.slice(0, 200) });
  e.addFields({ name: 'Situação', value: status === 'Novo' ? '🆕 Aguardando primeiro contato' : `✅ ${status}` });
  return e;
}

function botoes(l, status) {
  const r = new ActionRowBuilder();
  const link = zap(l.whatsapp, l.nome);
  if (link) r.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setEmoji('💬').setLabel('Responder no WhatsApp').setURL(link));
  r.addComponents(
    new ButtonBuilder().setCustomId(`lead:contato:${l.id}`).setStyle(ButtonStyle.Primary).setEmoji('📞').setLabel('Marcar em contato').setDisabled(status !== 'Novo'),
    new ButtonBuilder().setCustomId(`lead:cliente:${l.id}`).setStyle(ButtonStyle.Success).setEmoji('🤝').setLabel('Virou cliente').setDisabled(status === 'Virou cliente'),
  );
  return r;
}

async function avisar(guild, l) {
  const ok = await store.getDb().runTransaction(async (tx) => {
    const ref = avisados().doc(l.id);
    const s = await tx.get(ref);
    if (s.exists) return false;
    tx.set(ref, { em: Date.now() });
    return true;
  }).catch(() => false);
  if (!ok) return;
  try {
    const cfg = await store.getConfig();
    const canal = guild.channels.cache.get(cfg.ids.pedidosSite);
    if (!canal) throw new Error('canal de pedidos não encontrado (rode /setup)');
    await canal.send({
      content: `<@&${cfg.ids.cargoEquipe}> chegou pedido pelo site!`,
      embeds: [cartao(l, 'Novo')],
      components: [botoes(l, 'Novo')],
      allowedMentions: { roles: [cfg.ids.cargoEquipe] },
    });
    log(`Pedido do site avisado: ${l.id}`);
  } catch (e) {
    await avisados().doc(l.id).delete().catch(() => {}); // não chegou: avisa na próxima vez que ligar
    throw e;
  }
}

const limpo = (s) => String(s || '').replace(/[[\]()*_`<>|~\n]/g, ' ').trim().slice(0, 60);

// Pedidos que chegaram com o bot desligado há mais de 24 h: uma lista só, em vez de um cartão para cada.
async function avisarAtrasados(guild, lista) {
  if (!lista.length) return;
  const feitos = await store.getDb().getAll(...lista.map((l) => avisados().doc(l.id)));
  const faltam = lista.filter((_, n) => !feitos[n].exists).sort((a, b) => b.criado - a.criado);
  if (!faltam.length) return;
  const cfg = await store.getConfig();
  const canal = guild.channels.cache.get(cfg.ids.pedidosSite);
  if (!canal) throw new Error('canal de pedidos não encontrado (rode /setup)');
  for (let i = 0; i < faltam.length; i += 10) {
    const parte = faltam.slice(i, i + 10);
    await canal.send({
      content: i ? undefined : `<@&${cfg.ids.cargoEquipe}> estes pedidos chegaram com o bot desligado e continuam como **Novo** no sistema:`,
      embeds: [embed(C.cores.erro)
        .setTitle(`📥 Pedidos atrasados (${i + 1} a ${i + parte.length} de ${faltam.length})`)
        .setDescription(parte.map((l) => {
          const link = zapCliente(l.whatsapp, '');
          return `• <t:${unix(l.criado)}:d> **${limpo(l.nome) || '—'}** ${limpo(l.cidade)}${link ? ` · [WhatsApp](${link})` : ''}`;
        }).join('\n').slice(0, 4096))],
      allowedMentions: { roles: [cfg.ids.cargoEquipe] },
    });
    const lote = store.getDb().batch();
    parte.forEach((l) => lote.set(avisados().doc(l.id), { em: Date.now(), atrasado: true }));
    await lote.commit();
  }
  log(`Pedidos do site atrasados avisados: ${faltam.length}`);
}

function iniciar(guild) {
  parar();
  let primeira = true;
  cancelar = store.escutar(() => S.col('leads').where('status', '==', 'Novo'), (snap) => {
    const agora = Date.now();
    const novos = snap.docChanges().filter((m) => m.type === 'added').map((m) => {
      const l = { id: m.doc.id, ...m.doc.data() };
      return { ...l, criado: l.criadoEm?.toMillis ? l.criadoEm.toMillis() : Date.parse(l.criadoEm || '') || agora };
    }).filter((l) => !S.ehDaLoja(l));
    const velho = (l) => primeira && agora - l.criado > JANELA;
    const atrasados = novos.filter(velho);
    const recentes = novos.filter((l) => !velho(l));
    primeira = false;
    const erro = (e) => log('Pedidos do site:', e.message);
    avisarAtrasados(guild, atrasados).catch(erro);
    recentes.forEach((l) => avisar(guild, l).catch(erro));
  }, 'Pedidos do site');
}

function parar() { if (cancelar) { cancelar(); cancelar = null; } }

async function interacao(i) {
  const [, acao, id] = i.customId.split(':');
  const cfg = await store.getConfig();
  if (!ehEquipe(i.member, cfg)) return responder(i, '❌ Só a equipe.');
  const status = acao === 'cliente' ? 'Virou cliente' : 'Em contato';
  await S.marcarLead(id, status);
  const s = await S.col('leads').doc(id).get();
  const l = { id, ...s.data() };
  await i.update({ content: '', embeds: [cartao(l, status)], components: [botoes(l, status)] });
  return i.followUp({ content: `Marcado como **${status}** — já aparece assim em *Pedidos do site* no sistema.`, flags: MessageFlags.Ephemeral });
}

module.exports = { iniciar, parar, interacao };
