// Lembretes diários (9h às 19h) e backup semanal:
//  • equipamento pronto há 3, 7 e 15 dias sem retirada
//  • garantia terminando em até 7 dias (data da nota de serviço)
// Cliente ligado à OS no Discord recebe no privado; a equipe recebe a lista
// com o WhatsApp de cada um. Cada aviso sai uma vez só.
const zlib = require('zlib');
const { AttachmentBuilder } = require('discord.js');
const C = require('./config');
const store = require('./store');
const S = require('./sistema');
const { embed, log, zapCliente } = require('./util');

const DIA = 24 * 3600_000;
const ETAPAS = [3, 7, 15];
const feitos = () => store.col('lembretes'); // doc = osId ou nota-<id>
const iso = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dataBR = (s) => s.split('-').reverse().join('/');
const limpo = (s) => String(s || '').replace(/[[\]()*_`<>|~\n]/g, ' ').trim().slice(0, 60);
const primeiro = (nome) => limpo(nome).split(' ')[0];

async function noPrivado(client, osId, payload) {
  const v = osId ? (await store.col('vinculos').doc(osId).get()).data() : null;
  if (!v?.userId) return false;
  const u = await client.users.fetch(v.userId).catch(() => null);
  return u ? u.send(payload).then(() => true).catch(() => false) : false;
}

async function paraEquipe(guild, titulo, linhas) {
  if (!linhas.length) return;
  const cfg = await store.getConfig();
  const canal = guild.channels.cache.get(cfg.ids.fila);
  if (!canal) throw new Error('canal da fila não encontrado (rode /setup)');
  for (let i = 0; i < linhas.length; i += 8) {
    await canal.send({ embeds: [embed(C.cores.alerta).setTitle(titulo).setDescription(linhas.slice(i, i + 8).join('\n').slice(0, 4096))] });
  }
}
const linha = (cod, nome, detalhe, avisado, tel, texto) => {
  const zap = zapCliente(tel, texto);
  return `• **${cod}** ${limpo(nome) || '—'} · ${detalhe}${avisado ? ' · ✅ avisado no Discord' : ''}${zap ? ` · [WhatsApp](${zap})` : ''}`;
};

async function retirada(client, guild) {
  const q = await S.col('os').where('status', '==', 'Pronto para retirada').get();
  const linhas = [];
  for (const d of q.docs) {
    const os = d.data();
    const ref = feitos().doc(d.id);
    const f = (await ref.get()).data() || {};
    // O sistema não guarda quando ficou pronto: vale a última alteração na primeira vez que o bot vê a OS assim.
    const prontoEm = f.prontoEm || Date.parse(os.atualizadoEm || '') || Date.now();
    if (!f.prontoEm) await ref.set({ prontoEm }, { merge: true });
    const dias = Math.floor((Date.now() - prontoEm) / DIA);
    const etapa = ETAPAS.filter((n) => n <= dias).pop();
    if (!etapa || etapa <= (f.retirada || 0)) continue;
    await ref.set({ retirada: etapa }, { merge: true });
    const equip = limpo([os.equipamento, os.marca, os.modelo].filter(Boolean).join(' ')) || 'equipamento';
    // Parada há mais de 60 dias costuma ser OS que ninguém deu baixa: só a equipe é avisada.
    const avisado = dias <= 60 && await noPrivado(client, d.id, {
      embeds: [embed(C.cores.ok).setTitle(`📦 ${os.codigo} está pronta para retirada`)
        .setDescription(`Seu **${equip}** está pronto há ${dias} dias e esperando por você. 🙂\nCombine o melhor horário pelo WhatsApp ${C.whatsappTexto}.`)],
    });
    linhas.push(linha(os.codigo, os.clienteNome, `${equip} · pronta há **${dias} dias**`, avisado, os.clienteTelefone,
      `Olá, ${primeiro(os.clienteNome)}! Aqui é da ${C.marca}. Seu equipamento (${os.codigo}) está pronto. Qual o melhor horário para retirar?`));
  }
  // Saiu de "pronto" (entregue ou voltou para a bancada): se ficar pronto de novo, a contagem recomeça.
  const prontas = new Set(q.docs.map((d) => d.id));
  const contando = await feitos().where('prontoEm', '>', 0).get();
  for (const d of contando.docs) if (!prontas.has(d.id)) await feitos().doc(d.id).delete();
  await paraEquipe(guild, '📦 Prontas esperando retirada', linhas);
  return linhas.length;
}

async function garantia(client, guild) {
  const q = await S.col('notas').where('garantiaAte', '>=', iso(Date.now())).where('garantiaAte', '<=', iso(Date.now() + 7 * DIA)).get();
  const linhas = [];
  for (const d of q.docs) {
    const n = d.data();
    if (n.cancelada) continue;
    const ref = feitos().doc(`nota-${d.id}`);
    if ((await ref.get()).exists) continue;
    await ref.set({ garantia: Date.now() });
    const osId = n.osId || (n.orcamentoId ? (await S.orcamento(n.orcamentoId))?.osId : null);
    const os = osId ? await S.osPorId(osId) : null;
    const ate = dataBR(n.garantiaAte);
    const avisado = await noPrivado(client, osId, {
      embeds: [embed(C.cores.principal).setTitle('🛡️ Sua garantia está terminando')
        .setDescription(`A garantia do serviço da **${os?.codigo || `nota ${n.numero}`}** vale até **${ate}**.\nEstá tudo funcionando bem? Se notar qualquer problema, abra um ticket ou chame no WhatsApp ${C.whatsappTexto} antes dessa data.`)],
    });
    linhas.push(linha(os?.codigo || `Nota ${n.numero}`, os?.clienteNome || n.clienteNome || n.cliente?.nome, `até **${ate}**`, avisado, os?.clienteTelefone || n.clienteTelefone || n.cliente?.telefone,
      `Olá! Aqui é da ${C.marca}. A garantia do seu serviço vale até ${ate}. Está tudo funcionando bem?`));
  }
  await paraEquipe(guild, '🛡️ Garantias terminando', linhas);
  return linhas.length;
}

async function diario(client, guild) {
  const h = new Date().getHours();
  if (h < 9 || h >= 19) return;
  const cfg = await store.getConfig();
  if (!guild.channels.cache.get(cfg.ids.fila)) throw new Error('canal da fila não encontrado (rode /setup)');
  const erros = [];
  for (const f of [retirada, garantia]) await f(client, guild).catch((e) => erros.push(e.message));
  if (erros.length) throw new Error(erros.join(' · '));
}

// ---------- Backup semanal ----------
const COLECOES = ['tickets', 'avaliacoes', 'vinculos', 'preventiva', 'lembretes'];
const PARTE = 9 * 1024 * 1024;

async function backup(guild, semana) {
  const cfg = await store.getConfig(true);
  if (cfg.backupSemana === semana) return false;
  const canal = guild.channels.cache.get(cfg.ids.logs);
  if (!canal) throw new Error('canal de logs não encontrado (rode /setup)');
  const dados = { geradoEm: new Date().toISOString(), config: cfg };
  for (const c of COLECOES) dados[c] = Object.fromEntries((await store.col(c).get()).docs.map((d) => [d.id, d.data()]));
  const gz = zlib.gzipSync(JSON.stringify(dados));
  const total = Math.ceil(gz.length / PARTE);
  for (let i = 0; i < total; i++) {
    await canal.send({
      content: i ? undefined : `💾 **Backup semanal**: ${Object.keys(dados.tickets).length} tickets, ${Object.keys(dados.avaliacoes).length} avaliações, ${Object.keys(dados.vinculos).length} OS ligadas e configurações. ⚠️ Tem dados de clientes: não repasse.`,
      files: [new AttachmentBuilder(gz.subarray(i * PARTE, (i + 1) * PARTE), { name: `infotec-backup-${iso(Date.now())}.json.gz${total > 1 ? `.${String(i + 1).padStart(3, '0')}` : ''}` })],
    });
  }
  await store.salvarConfig({ ...cfg, backupSemana: semana });
  log('Backup semanal enviado.');
  return true;
}

module.exports = { diario, retirada, garantia, backup };
