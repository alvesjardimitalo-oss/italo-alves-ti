const test = require('node:test');
const assert = require('node:assert/strict');
const { SnowflakeUtil, PermissionFlagsBits } = require('discord.js');
const { banco, usarBanco, servidor, texto, botoes, Collection } = require('./apoio');
const { store } = usarBanco(banco().pc());
const calls = require('../src/calls');
const tickets = require('../src/tickets');
const osmod = require('../src/os');
const S = require('../src/sistema');
const pedidos = require('../src/pedidosSite');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const tmp = require('node:os').tmpdir();

const H = 3600_000;
const novoBanco = () => { const b = banco(); usarBanco(b.pc()); return b; };
const cargos = (equipe) => ({ permissions: { has: (p) => equipe && p === PermissionFlagsBits.Administrator }, roles: { cache: new Collection() } });

test('entrou e saiu rápido da call: ao voltar, a equipe é avisada de novo', async (t) => {
  novoBanco(); const { guild, em } = servidor();
  t.after(calls.parar);
  const m = { id: 'u', displayName: 'Ana', user: { tag: 'ana', bot: false }, voice: { channelId: 'ag' }, displayAvatarURL: () => 'https://x.y/a.png', toString: () => '<@u>', ...cargos(false) };
  const ev = (de, para) => { m.voice.channelId = para; return calls.voiceUpdate({ channelId: de, member: m, guild }, { channelId: para, member: m, guild }); };
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const entrada = ev(null, 'ag'); await ev('ag', null); await entrada;
  assert.equal(calls.listaFila().length, 0);
  const antes = em('fila').length;
  await ev(null, 'ag');
  assert.equal(em('fila').length, antes + 1); assert.equal(calls.listaFila().length, 1);
  await ev('ag', null); assert.equal(calls.listaFila().length, 0);
});

const autor = (id, bot = false) => ({ id, bot, username: id, displayAvatarURL: () => 'https://x.y/a.png' });
const msg = (n, a, quando, anexos = []) => ({ id: String(n), author: a, content: `oi ${n}`, embeds: [], createdAt: new Date(quando), createdTimestamp: quando, attachments: new Collection(anexos.map((x) => [x.id, x])) });
function canalTicket(s, id, mensagens, ultimo) {
  const ch = s.canal(id, { guild: s.guild, apagado: false, lastMessageId: String(SnowflakeUtil.generate({ timestamp: ultimo || Date.now() })) });
  ch.messages.fetch = async (o) => { if (ch.quebrado) throw new Error('Discord 500'); return typeof o === 'string' ? undefined : new Collection([...mensagens].reverse().map((m) => [m.id, m])); };
  ch.delete = async () => { ch.apagado = true; };
  s.guild.channels.cache.set(id, ch);
  return ch;
}
const ticket = (extra) => ({ numero: '0001', status: 'aberto', criadoEm: Date.now() - 80 * H, autorId: 'u', servicoNome: 'Manutenção', ...extra });
const semEspera = (t) => { const st = setTimeout; t.mock.method(global, 'setTimeout', (f, ms) => st(f, ms === 10_000 ? 0 : ms)); };

test('sem a cópia guardada, o canal não é apagado e o ticket continua aberto', async (t) => {
  novoBanco(); semEspera(t); const s = servidor();
  await store.tickets.set('t1', ticket());
  const ch = canalTicket(s, 't1', []); ch.quebrado = true;
  await tickets.fecharTicket(s.guild, ch, null, 'x');
  assert.equal(ch.apagado, false); assert.equal((await store.tickets.get('t1')).status, 'aberto');
  ch.quebrado = false; s.guild.channels.cache.get('logs').send = async () => { throw new Error('413'); };
  await tickets.fecharTicket(s.guild, ch, null, 'x');
  assert.equal(ch.apagado, false); assert.equal((await store.tickets.get('t1')).status, 'aberto');
});

test('a cópia leva as fotos dentro do zip', async (t) => {
  novoBanco(); semEspera(t); const s = servidor();
  await store.tickets.set('t1', ticket());
  const foto = Buffer.from('foto-de-teste');
  t.mock.method(global, 'fetch', async (u) => (u.includes('some') ? { ok: false, status: 404 } : { ok: true, arrayBuffer: async () => foto }));
  const ch = canalTicket(s, 't1', [msg(1, autor('u'), Date.now(), [{ id: 'a', name: 'tela quebrada.png', url: 'https://cdn/x.png', size: 13 }, { id: 'b', name: 'some.pdf', url: 'https://cdn/some.pdf', size: 5 }])]);
  await tickets.fecharTicket(s.guild, ch, { id: 'eq1' }, 'x');
  assert.equal(ch.apagado, true); assert.equal((await store.tickets.get('t1')).status, 'fechado');
  const [log] = s.em('logs');
  assert.match(texto(log), /some\.pdf/);
  const arq = path.join(tmp, `t-${process.pid}.zip`); fs.writeFileSync(arq, log.files[0].attachment);
  const saida = execFileSync('python3', ['-I', '-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(z.namelist());print(z.read(z.namelist()[1]));print("anexos/001-tela_quebrada.png" in z.read(z.namelist()[0]).decode())', arq], { encoding: 'utf8' });
  fs.unlinkSync(arq);
  assert.match(saida, /ticket-0001\.html.*anexos\/001-tela_quebrada\.png/); assert.match(saida, /foto-de-teste/); assert.match(saida, /True/);
  assert.equal(s.em('dm-u').length, 2);
});

test('PC desligou no meio do fechamento: termina ao voltar', async (t) => {
  novoBanco(); semEspera(t); const s = servidor();
  await store.tickets.set('t1', ticket({ status: 'fechando' })); await store.tickets.set('t2', ticket({ status: 'fechado', apagarCanal: true }));
  const a = canalTicket(s, 't1', []); const b = canalTicket(s, 't2', []);
  await tickets.verificarInatividade(s.guild);
  assert.deepEqual([a.apagado, b.apagado], [true, true]);
});

test('inatividade: cobra a equipe quando a resposta é dela, respeita OS aberta e só fecha se o cliente sumiu', async (t) => {
  const b = novoBanco(); semEspera(t); const s = servidor(); const velho = Date.now() - 50 * H;
  b.docs.set('ti/base/os/os1', { status: 'Aguardando peça' });
  await store.tickets.set('devemos', ticket()); const c1 = canalTicket(s, 'devemos', [msg(1, autor('eq1'), velho - H), msg(2, autor('u'), velho)], velho);
  await store.tickets.set('peca', ticket({ osId: 'os1' })); const c2 = canalTicket(s, 'peca', [msg(1, autor('eq1'), velho)], velho);
  await store.tickets.set('sumiu', ticket()); const c3 = canalTicket(s, 'sumiu', [msg(1, autor('u'), velho - H), msg(2, autor('eq1'), velho)], velho);
  await store.tickets.set('sumiu', { avisoId: c3.lastMessageId });
  await tickets.verificarInatividade(s.guild); await tickets.verificarInatividade(s.guild);
  assert.deepEqual([c1.apagado, c2.apagado, c3.apagado], [false, false, true]);
  assert.equal(s.em('fila').filter((m) => /esperando resposta da equipe/.test(texto(m))).length, 1);
  assert.equal(s.em('devemos').length + s.em('peca').length, 0);
});

test('avaliação pública não mostra o usuário do Discord', async () => {
  novoBanco(); const s = servidor(); store.avaliacoes.get = async () => null; store.avaliacoes.set = async () => {};
  s.guild.channels.cache.set('av', s.canal('av')); (await store.getConfig()).ids.avaliacoes = 'av';
  const i = { customId: 'tk:coment:t1:5', isModalSubmit: () => true, isStringSelectMenu: () => false, isFromMessage: () => false, deferReply: async () => {}, followUp: async () => {}, user: { id: 'u', username: 'segredo123', displayAvatarURL: () => 'https://x.y/z' }, fields: { getTextInputValue: (c) => (c === 'comentario' ? 'ótimo' : '') } };
  await tickets.interacao(i, { client: s.client });
  assert.match(texto(s.em('av')[0]), /Cliente/); assert.doesNotMatch(texto(s.em('av')[0]), /segredo123/);
});

// ---------- OS ----------
function interacao(s, userId, customId, equipe = false, canal = 't1') {
  const i = { customId, user: { id: userId, tag: userId, send: async () => {}, toString: () => `<@${userId}>` }, member: cargos(equipe), client: s.client, guild: s.guild, channelId: canal, channel: s.guild.channels.cache.get(canal), ditos: [], isModalSubmit: () => false, options: { getString: () => '1' } };
  const diz = async (p) => { i.deferred = true; i.ditos.push(typeof p === 'string' ? { content: p } : p); };
  return Object.assign(i, { reply: diz, followUp: diz, editReply: diz, update: diz, deferUpdate: async () => { i.deferred = true; }, deferReply: async () => { i.deferred = true; } });
}
function cenarioOS() {
  const b = novoBanco(); const s = servidor();
  const id = S.idRastreio('OS000001', '33999990000');
  b.docs.set('ti/base/os/os1', { codigo: 'OS000001', rastreioId: id, status: 'Aguardando aprovação', clienteNome: 'Maria', clienteTelefone: '33999990000', equipamento: 'Notebook' });
  b.docs.set(`ti/base/rastreio/${id}`, { codigo: 'OS000001', status: 'Aguardando aprovação' });
  b.docs.set('ti/base/orcamentos/o1', { osId: 'os1', osCodigo: 'OS000001', numero: 7, status: 'Pendente', total: 100, itens: [] });
  s.guild.channels.cache.set('t1', s.canal('t1'));
  return { b, s, id, orc: () => b.docs.get('ti/base/orcamentos/o1').status, vinc: () => b.docs.get('discord_infotec_vinculos/os1') };
}

test('código + telefone não bastam para aprovar: a equipe confirma antes', async () => {
  const { s, id, orc } = cenarioOS();
  await osmod.interacao(interacao(s, 'u', `os:avisar:${id}`));
  await osmod.interacao(interacao(s, 'u', 'orc:aprovar:o1'));
  assert.equal(orc(), 'Pendente');
  const conf = botoes(s.em('fila')[0])[0]; assert.equal(conf, 'vin:ok:os1:u');
  await osmod.interacao(interacao(s, 'u', conf)); await osmod.interacao(interacao(s, 'u', 'orc:aprovar:o1')); assert.equal(orc(), 'Pendente', 'cliente não confirma a si mesmo');
  await osmod.interacao(interacao(s, 'eq1', conf, true)); await osmod.interacao(interacao(s, 'u', 'orc:aprovar:o1'));
  assert.equal(orc(), 'Aprovado');
});

test('outra conta não toma uma OS já ligada', async () => {
  const { s, id, vinc, orc } = cenarioOS();
  await osmod.interacao(interacao(s, 'u', `os:avisar:${id}`));
  await osmod.interacao(interacao(s, 'intruso', `os:avisar:${id}`));
  assert.equal(vinc().userId, 'u');
  await osmod.interacao(interacao(s, 'intruso', 'orc:recusar:o1')); assert.equal(orc(), 'Pendente');
  assert.match(texto(s.em('fila').at(-1)), /já está ligada/);
});

test('/orcamento mostra prévia só para a equipe e só envia depois de confirmar', async () => {
  const { s, vinc, orc } = cenarioOS();
  await store.tickets.set('t1', ticket({ autorId: 'u', respostas: { whatsapp: '(33) 98888-7777' } }));
  const i = interacao(s, 'eq1', '', true); await osmod.cmdOrcamento(i);
  assert.match(i.ditos[0].content, /Maria/); assert.match(i.ditos[0].content, /diferente/);
  assert.equal(s.em('t1').length, 0); assert.equal(vinc(), undefined);
  await osmod.interacao(interacao(s, 'u', 'orc:enviar:os1')); assert.equal(s.em('t1').length, 0, 'cliente não envia');
  await osmod.interacao(interacao(s, 'eq1', 'orc:enviar:os1', true));
  assert.deepEqual(botoes(s.em('t1')[0]).slice(0, 2), ['orc:aprovar:o1', 'orc:recusar:o1']);
  await osmod.interacao(interacao(s, 'u', 'orc:aprovar:o1')); assert.equal(orc(), 'Aprovado');
});

test('consulta de OS bloqueia depois de 5 erros', async () => {
  const { s } = cenarioOS(); let i;
  for (let n = 0; n < 6; n++) { i = interacao(s, 'x', ''); await osmod.consultar(i, String(100 + n), '33999990000'); }
  assert.match(i.ditos[0].content, /Muitas tentativas/);
  i = interacao(s, 'y', ''); await osmod.consultar(i, '1', '33999990000'); assert.ok(i.ditos[0].embeds);
});

test('privado fechado: a equipe fica sabendo que o aviso não chegou', async (t) => {
  const { b, s } = cenarioOS(); let muda;
  t.mock.method(store, 'escutar', (_, f) => { muda = f; return () => {}; });
  b.docs.set('discord_infotec_vinculos/os1', { userId: 'u', codigo: 'OS000001', ultimoStatus: 'Em análise' });
  s.client.users.fetch = async () => ({ send: async () => { throw new Error('50007'); } });
  await osmod.iniciarAvisos(s.client);
  muda({ docChanges: () => [{ type: 'modified', doc: { id: 'os1', data: () => ({ ...b.docs.get('ti/base/os/os1'), status: 'Pronto para retirada' }) } }] });
  await new Promise((r) => { setTimeout(r, 20); });
  assert.match(texto(s.em('fila')[0]), /Não consegui avisar/); assert.match(botoes(s.em('fila')[0])[0], /wa\.me\/5533999990000/);
});

test('pedidos do site de quando o bot estava desligado chegam numa lista, uma vez só', async (t) => {
  novoBanco(); const s = servidor(); let muda;
  t.mock.method(store, 'escutar', (_, f) => { muda = f; return () => {}; });
  const lead = (id, h, extra) => ({ type: 'added', doc: { id, data: () => ({ nome: `N${id}`, whatsapp: '33999990000', status: 'Novo', criadoEm: new Date(Date.now() - h * H).toISOString(), ...extra }) } });
  const lote = [lead('novo', 2), ...Array.from({ length: 12 }, (_, n) => lead(`v${n}`, 100 + n)), lead('loja', 200, { origem: 'black-friday' })];
  const chega = async () => { pedidos.iniciar(s.guild); muda({ docChanges: () => lote }); await new Promise((r) => { setTimeout(r, 20); }); };
  await chega(); const tudo = s.em('ps').map(texto).join();
  assert.equal(s.em('ps').length, 3); assert.match(tudo, /Nv0/); assert.match(tudo, /Nv11/); assert.doesNotMatch(tudo, /Nloja/);
  await chega(); assert.equal(s.em('ps').length, 3);
});
