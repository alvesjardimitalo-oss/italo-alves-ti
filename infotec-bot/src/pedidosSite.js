// Pedidos do "Fale comigo" / Alvesinho do site.
// O site já grava cada pedido em ti/base/leads (status "Novo"). O bot só escuta
// essa coleção e avisa a equipe em 🌐・pedidos-do-site — sem mexer no site.
// Pedidos da loja da Karen (sacola, Black Friday, consórcio) são ignorados.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const C = require('./config');
const store = require('./store');
const S = require('./sistema');
const { embed, log, ehEquipe, responder } = require('./util');

let cancelar = null;
const avisados = () => store.col('leads_avisados');
const JANELA_INICIAL = 24 * 3600_000; // na primeira vez, só avisa pedidos das últimas 24h

function zap(numero, nome) {
  const n = String(numero || '').replace(/\D/g, '');
  if (n.length < 10) return null;
  const txt = `Olá${nome ? `, ${String(nome).split(' ')[0]}` : ''}! Aqui é da ${C.marca}, recebi seu pedido pelo site. 😊`;
  return `https://wa.me/${n.startsWith('55') ? n : `55${n}`}?text=${encodeURIComponent(txt)}`;
}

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
  const cfg = await store.getConfig();
  const canal = guild.channels.cache.get(cfg.ids.pedidosSite);
  await canal?.send({
    content: `<@&${cfg.ids.cargoEquipe}> chegou pedido pelo site!`,
    embeds: [cartao(l, 'Novo')],
    components: [botoes(l, 'Novo')],
    allowedMentions: { roles: [cfg.ids.cargoEquipe] },
  }).catch(() => {});
  log(`Pedido do site avisado: ${l.nome}`);
}

function iniciar(guild) {
  parar();
  const inicio = Date.now();
  let primeira = true;
  cancelar = S.col('leads').where('status', '==', 'Novo').onSnapshot((snap) => {
    const eraPrimeira = primeira;
    primeira = false;
    snap.docChanges().forEach((m) => {
      if (m.type !== 'added') return;
      const l = { id: m.doc.id, ...m.doc.data() };
      if (S.ehDaLoja(l)) return;
      const criado = l.criadoEm?.toMillis ? l.criadoEm.toMillis() : Date.parse(l.criadoEm || '') || inicio;
      if (eraPrimeira && inicio - criado > JANELA_INICIAL) return; // não despeja pedidos antigos
      avisar(guild, l).catch((e) => log('Erro pedido do site:', e.message));
    });
  }, (e) => log('Pedidos do site: erro no listener —', e.message));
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
