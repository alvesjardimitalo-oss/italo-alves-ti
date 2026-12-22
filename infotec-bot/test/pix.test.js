const test = require('node:test');
const assert = require('node:assert/strict');
const { banco, usarBanco, servidor, texto } = require('./apoio');
usarBanco(banco().pc());
const { pixPayload, crc16 } = require('../src/pix');
const S = require('../src/sistema');
const os = require('../src/os');

const montar = (status = 'Pendente') => {
  const b = banco(); usarBanco(b.pc()); const s = servidor();
  b.docs.set('ti/base/meta/config', { pixChave: 'pix@exemplo.com', pixNome: 'Ítalo Alves', pixCidade: 'Frei Inocêncio' });
  b.docs.set('ti/base/os/a', { codigo: 'OS000001', status: 'Aguardando aprovação' });
  b.docs.set('ti/base/orcamentos/o', { numero: 7, osId: 'a', status, total: 250.5, itens: [] });
  b.docs.set('discord_infotec_vinculos/a', { userId: 'u', confirmado: true });
  const seguidas = [];
  const i = { user: { id: 'u', tag: 'u' }, client: s.client, customId: 'orc:aprovar:o', deferUpdate: async () => {}, editReply: async () => {}, followUp: async (m) => { seguidas.push(m); } };
  return { b, s, i, seguidas };
};

test('código igual ao do sistema e com CRC válido', async () => {
  const sis = await import('../../assets/js/pix.js'); const kar = await import('../../karen-bot/src/pix.js');
  for (const d of [{ chave: '+5533999990000', nome: 'José Ção', cidade: 'Frei Inocêncio', valor: 1234.5, txid: 'G3-2026-12' }, { chave: 'a@b.com', nome: '', cidade: '', valor: 0.1 }]) {
    const c = pixPayload(d);
    assert.equal(c, sis.pixPayload(d)); assert.equal(c, kar.pixPayload(d));
    assert.equal(c.slice(-4), crc16(c.slice(0, -4)));
  }
  assert.equal(crc16('123456789'), '29B1');
});

test('aprovou: recebe o Pix do saldo, com o código sozinho na mensagem', async () => {
  const { b, i, seguidas } = montar(); b.docs.set('ti/base/pagamentos/p', { orcamentoId: 'o', valor: 50.5 });
  await os.decidir(i, 'aprovar', 'o');
  assert.equal(seguidas.length, 3); assert.match(texto(seguidas[1]), /200,00/); assert.match(seguidas[2].content, /^000201.*5406200\.00.*6304[0-9A-F]{4}$/);
});

test('recusou, sem chave ou já pago: não manda Pix, e a aprovação vale', async () => {
  let t = montar(); await os.decidir(t.i, 'recusar', 'o'); assert.equal(t.seguidas.length, 1);
  t = montar(); t.b.docs.set('ti/base/meta/config', {}); await os.decidir(t.i, 'aprovar', 'o');
  assert.equal(t.seguidas.length, 1); assert.equal(t.b.docs.get('ti/base/orcamentos/o').status, 'Aprovado');
  t = montar('Aprovado'); t.b.docs.set('ti/base/pagamentos/p', { orcamentoId: 'o', valor: 250.5 });
  assert.equal(await S.pixDoOrcamento({ id: 'o', numero: 7, total: 250.5 }), null);
});

test('OS pronta com saldo: Pix no privado, só para conta confirmada', async () => {
  const { s } = montar('Aprovado'); const ordem = { id: 'a', codigo: 'OS000001', status: 'Pronto para retirada' };
  await os.avisarMudanca(s.client, ordem, { userId: 'u', confirmado: true }); assert.equal(s.em('dm-u').length, 3);
  await os.avisarMudanca(s.client, ordem, { userId: 'x' }); assert.equal(s.em('dm-x').length, 1);
});
