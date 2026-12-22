// Acesso aos dados do sistema da assistência (sistema.html), que ficam no
// mesmo Firestore do projeto high-os, em ti/base/{os, orcamentos, clientes, leads, rastreio}.
const crypto = require('crypto');
const store = require('./store');
const { pixPayload } = require('./pix');

const col = (nome) => store.getDb().collection('ti').doc('base').collection(nome);

const STATUS_OS_ABERTO = ['Recebido', 'Em análise', 'Aguardando aprovação', 'Em manutenção', 'Aguardando peça', 'Pronto para retirada'];
const ORIGENS_LOJA = new Set(['sacola-misteriosa', 'black-friday', 'black-friday-pedido', 'consorcio-renovacao', 'consorcio-reserva']);
const ehDaLoja = (l) => ORIGENS_LOJA.has(l.origem) || l.servico === 'Sacola Misteriosa';

// Aceita "OS000123", "os 123", "123" → "OS000123" (mesmo formato do sistema)
function normalizarCodigo(c) {
  const t = String(c || '').toUpperCase().replace(/\s+/g, '');
  const n = t.replace(/^OS/, '');
  if (/^\d+$/.test(n)) return `OS${n.padStart(6, '0')}`;
  return t;
}
const ultimos8 = (t) => String(t || '').replace(/\D/g, '').slice(-8);
function idRastreio(codigo, telefone) {
  const tel = ultimos8(telefone);
  const cod = normalizarCodigo(codigo);
  if (!cod || tel.length < 8) return '';
  return crypto.createHash('sha256').update(`${cod}:${tel}`).digest('hex');
}

async function rastreio(codigo, telefone) {
  const id = idRastreio(codigo, telefone);
  if (!id) return null;
  const s = await col('rastreio').doc(id).get();
  return s.exists ? { id, ...s.data() } : null;
}

async function osPorCodigo(codigo) {
  const q = await col('os').where('codigo', '==', normalizarCodigo(codigo)).limit(1).get();
  return q.empty ? null : { id: q.docs[0].id, ...q.docs[0].data() };
}
async function osPorId(id) {
  const s = await col('os').doc(id).get();
  return s.exists ? { id: s.id, ...s.data() } : null;
}
async function orcamentosDaOS(osId) {
  const q = await col('orcamentos').where('osId', '==', osId).get();
  return q.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.numero || 0) - (a.numero || 0));
}
async function orcamento(id) {
  const s = await col('orcamentos').doc(id).get();
  return s.exists ? { id: s.id, ...s.data() } : null;
}

// Pix do saldo do orçamento, com a chave cadastrada em Configurações do sistema (igual ao da página de acompanhamento).
async function pixDoOrcamento(orc) {
  const [pagos, cfg] = await Promise.all([
    col('pagamentos').where('orcamentoId', '==', orc.id).get(),
    col('meta').doc('config').get(),
  ]);
  const pago = pagos.docs.reduce((s, d) => s + (Number(d.data().valor) || 0), 0);
  const saldo = Math.max(0, Math.round(((Number(orc.total) || 0) - pago) * 100) / 100);
  const c = cfg.data() || {};
  if (!saldo || !c.pixChave) return null;
  const nome = c.pixNome || 'ITALO ALVES';
  return { saldo, nome, codigo: pixPayload({ chave: c.pixChave, nome, cidade: c.pixCidade || 'FREI INOCENCIO', valor: saldo, txid: `ORC${orc.numero}` }) };
}

// Aprova/recusa um orçamento pelo Discord, com as mesmas regras do sistema:
// aprovado → OS vai para "Em manutenção" (se ainda estava nas etapas iniciais).
async function decidirOrcamento(orcId, decisao, quem) {
  const db = store.getDb();
  const agora = new Date().toISOString();
  return db.runTransaction(async (tx) => {
    const refOrc = col('orcamentos').doc(orcId);
    const so = await tx.get(refOrc);
    if (!so.exists) throw new Error('Orçamento não encontrado.');
    const orc = so.data();
    if (orc.status !== 'Pendente') return { jaDecidido: orc.status, orc };
    const refOs = orc.osId ? col('os').doc(orc.osId) : null;
    const sos = refOs ? await tx.get(refOs) : null;
    const os = sos?.exists ? sos.data() : null;
    const refRast = os?.rastreioId ? col('rastreio').doc(os.rastreioId) : null;
    const sr = refRast ? await tx.get(refRast) : null;

    const carimbo = { atualizadoEm: agora, atualizadoPor: `discord:${quem}` };
    tx.update(refOrc, { status: decisao, decididoPeloDiscordEm: agora, ...carimbo });
    let novoStatusOs = null;
    if (os && decisao === 'Aprovado' && ['Recebido', 'Em análise', 'Aguardando aprovação'].includes(os.status)) {
      novoStatusOs = 'Em manutenção';
      tx.update(refOs, { status: novoStatusOs, ...carimbo });
    }
    if (sr?.exists) {
      const r = sr.data();
      tx.update(refRast, {
        ...(novoStatusOs ? { status: novoStatusOs } : {}),
        ...(r.orcamento && r.orcamento.numero === orc.numero ? { 'orcamento.status': decisao } : {}),
        atualizadoEm: agora,
      });
    }
    return { orc: { ...orc, status: decisao }, os, novoStatusOs };
  });
}

async function leadsDesde(ms) {
  const q = await col('leads').where('criadoEm', '>=', new Date(ms)).get();
  return q.docs.map((d) => ({ id: d.id, ...d.data() })).filter((l) => !ehDaLoja(l));
}

async function marcarLead(id, status) {
  await col('leads').doc(id).update({ status, atualizadoEm: new Date().toISOString(), atualizadoPor: 'discord' });
}

async function osAbertas() {
  const q = await col('os').where('status', 'in', STATUS_OS_ABERTO).get();
  return q.docs.map((d) => ({ id: d.id, ...d.data() }));
}

module.exports = {
  col, normalizarCodigo, ultimos8, idRastreio, rastreio, osPorCodigo, osPorId, orcamentosDaOS, orcamento,
  pixDoOrcamento, decidirOrcamento, leadsDesde, marcarLead, osAbertas, ehDaLoja, STATUS_OS_ABERTO,
};
