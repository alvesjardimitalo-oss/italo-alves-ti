const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { banco, usarBanco, servidor, texto } = require('./apoio');
usarBanco(banco().pc());
const L = require('../src/lembretes');

const DIA = 24 * 3600_000;
const iniciar = () => { const b = banco(); usarBanco(b.pc()); return { b, s: servidor() }; };
const data = (d) => { const x = new Date(Date.now() + d * DIA); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

test('retirada: avisa em 3, 7 e 15 dias, uma vez cada, e recomeça se voltar para a bancada', async (t) => {
  const { b, s } = iniciar(); let agora = Date.now(); t.mock.method(Date, 'now', () => agora);
  const os = { codigo: 'OS000001', status: 'Pronto para retirada', atualizadoEm: new Date(agora).toISOString(), clienteNome: 'Maria [x](y)', clienteTelefone: '33999990000', equipamento: 'Notebook' };
  b.docs.set('ti/base/os/a', os); b.docs.set('discord_infotec_vinculos/a', { userId: 'u' });
  const dias = [];
  for (let d = 0; d < 20; d++) { if (await L.retirada(s.client, s.guild)) dias.push(d); await L.retirada(s.client, s.guild); agora += DIA; }
  assert.deepEqual(dias, [3, 7, 15]);
  assert.equal(s.em('dm-u').length, 3); assert.equal(s.em('fila').length, 3);
  assert.match(texto(s.em('fila')[0]), /wa\.me\/5533999990000/); assert.doesNotMatch(texto(s.em('fila')[0]), /\[x\]\(y\)/);
  b.docs.set('ti/base/os/a', { ...os, status: 'Entregue' }); await L.retirada(s.client, s.guild);
  assert.equal(b.docs.has('discord_infotec_lembretes/a'), false);
});

test('garantia: só nota válida que termina em até 7 dias, uma vez', async () => {
  const { b, s } = iniciar();
  b.docs.set('ti/base/os/a', { codigo: 'OS000001', clienteNome: 'Maria', clienteTelefone: '33999990000' });
  b.docs.set('discord_infotec_vinculos/a', { userId: 'u' });
  const nota = (id, d, extra) => b.docs.set(`ti/base/notas/${id}`, { numero: 1, garantiaAte: data(d), osId: 'a', ...extra });
  nota('perto', 5); nota('longe', 30); nota('passou', -1); nota('cancelada', 3, { cancelada: true });
  nota('semos', 2, { osId: null, numero: 9 });
  assert.equal(await L.garantia(s.client, s.guild), 2); assert.equal(await L.garantia(s.client, s.guild), 0);
  assert.equal(s.em('dm-u').length, 1);
});

test('backup: um por semana, abre e tem os tickets', async () => {
  const { b, s } = iniciar(); b.docs.set('discord_infotec_tickets/t1', { numero: '0001' });
  assert.equal(await L.backup(s.guild, 'S1'), true); assert.equal(await L.backup(s.guild, 'S1'), false); assert.equal(await L.backup(s.guild, 'S2'), true);
  const j = JSON.parse(zlib.gunzipSync(s.em('logs')[0].files[0].attachment)); assert.equal(j.tickets.t1.numero, '0001');
});

test('retirada: OS esquecida há meses avisa só a equipe', async () => {
  const { b, s } = iniciar();
  b.docs.set('ti/base/os/a', { codigo: 'OS000001', status: 'Pronto para retirada', atualizadoEm: new Date(Date.now() - 200 * DIA).toISOString(), clienteNome: 'Maria', clienteTelefone: '33999990000' });
  b.docs.set('discord_infotec_vinculos/a', { userId: 'u' });
  assert.equal(await L.retirada(s.client, s.guild), 1);
  assert.equal(s.em('dm-u').length, 0); assert.equal(s.em('fila').length, 1);
});
