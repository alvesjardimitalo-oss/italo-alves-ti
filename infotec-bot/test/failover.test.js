const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const { banco } = require('./apoio');
const Failover = require('../src/failover');

// Dois PCs, relógio do servidor controlado e relógio do Windows de cada um com desvio próprio.
function cenario(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  let agora = 1e12; let desvio = 0;
  t.mock.method(performance, 'now', () => agora - 1e12 + 1e6);
  t.mock.method(Date, 'now', () => agora + desvio);
  const b = banco(() => agora);
  const pcs = [];
  const pc = (nome, prioridade, desvioWindows = 0) => {
    const db = b.pc();
    const o = { nome, db, on: false, travou: 0, desvio: desvioWindows };
    t.mock.method(os, 'hostname', () => nome);
    o.f = new Failover(db, {
      nome, prioridade, aoAssumir: async () => { o.on = true; }, aoLiberar: async () => { o.on = false; }, aoTravar: () => { o.travou++; },
    });
    pcs.push(o);
    return o;
  };
  const girar = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); };
  const rodar = async (segundos, ligados = pcs) => {
    let juntos = 0; let nenhum = 0;
    for (let s = 0; s < segundos; s += 5) {
      agora += 5000;
      for (const o of ligados) { desvio = o.desvio; o.f.tique(); await girar(); desvio = 0; }
      t.mock.timers.tick(5000); await girar();
      const n = pcs.filter((o) => o.on).length;
      if (n > 1) juntos += 5; if (!n) nenhum += 5;
    }
    return { juntos, nenhum };
  };
  return { b, pc, rodar };
}

test('com um PC 2 min adiantado, o do trabalho fica com o bot', async (t) => {
  const { pc, rodar } = cenario(t);
  const trab = pc('trab', 1); const casa = pc('casa', 2, 120_000);
  await rodar(10, [trab]);
  assert.deepEqual(await rodar(3600), { juntos: 0, nenhum: 0 });
  assert.equal(trab.on, true); assert.equal(casa.on, false);
});

test('o preferido volta e recebe o bot, sem os dois ligados juntos', async (t) => {
  const { pc, rodar } = cenario(t);
  const trab = pc('trab', 1, -90_000); const casa = pc('casa', 2, 60_000);
  await rodar(60, [casa]); assert.equal(casa.on, true);
  const r = await rodar(180);
  assert.equal(trab.on, true); assert.equal(casa.on, false);
  assert.equal(r.juntos, 0); assert.ok(r.nenhum <= 30, `ficou ${r.nenhum}s sem bot`);
});

test('Firebase travado no principal: ele sai do Discord antes de o outro assumir', async (t) => {
  const { pc, rodar } = cenario(t);
  const trab = pc('trab', 1); const casa = pc('casa', 2);
  await rodar(60);
  trab.db.travado = true;
  const r = await rodar(400);
  assert.equal(r.juntos, 0); assert.ok(r.nenhum <= 50, `ficou ${r.nenhum}s sem bot`);
  assert.equal(casa.on, true); assert.equal(trab.on, false);
  assert.ok(trab.travou >= 1, 'pede para reiniciar depois de 5 min');
});

test('PC desligado de repente: o outro assume em até 2 min', async (t) => {
  const { pc, rodar } = cenario(t);
  const trab = pc('trab', 1); const casa = pc('casa', 2);
  await rodar(60); trab.on = false;
  const r = await rodar(300, [casa]);
  assert.equal(casa.on, true); assert.ok(r.nenhum <= 120);
});

test('falha ao ligar no Discord devolve a chave e desliga o que ficou aberto', async (t) => {
  const { b, pc, rodar } = cenario(t);
  const trab = pc('trab', 1); const casa = pc('casa', 2);
  trab.f.aoAssumir = async () => { trab.on = true; throw new Error('token errado'); };
  const r = await rodar(120);
  assert.equal(trab.on, false); assert.equal(casa.on, true); assert.equal(r.juntos, 0);
  assert.equal(b.docs.get('discord_infotec/lider').nome, 'casa');
});

test('assumir neste PC: tira do preferido e não devolve', async (t) => {
  const { pc, rodar } = cenario(t);
  const trab = pc('trab', 1); const casa = pc('casa', 2);
  await rodar(60); casa.f.forcar();
  const r = await rodar(600);
  assert.equal(casa.on, true); assert.equal(trab.on, false); assert.equal(r.juntos, 0);
});

test('gravações por dia cabem na cota', async (t) => {
  const { b, pc, rodar } = cenario(t);
  pc('trab', 1); pc('casa', 2);
  let n = 0; const set = b.docs.set.bind(b.docs); b.docs.set = (...a) => { n++; return set(...a); };
  await rodar(3600);
  assert.ok(n * 24 < 5000, `${n * 24} por dia`);
});
