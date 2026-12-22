import test from "node:test";
import assert from "node:assert/strict";
import { criarRevezamento, BATIDA_PRINCIPAL, BATIDA_RESERVA, SINAL_RESERVA, LIDER_EXPIRA } from "../src/revezamento.js";
import { acertarRelogio, agora } from "../src/firestore.js";

// Firestore de mentira, com a mesma conferência de versão do real.
function mundo() {
  const w = { t: Date.parse("2026-12-21T13:00:00Z"), docs: new Map(), ver: 0, falha: null, gravacoes: 0, antesDeGravar: null };
  const grava = (id, f) => { w.gravacoes++; w.docs.set(id, { ...(w.docs.get(id) || {}), ...f, id, _atualizado: ++w.ver }); };
  w.db = {
    agora: () => w.t,
    obter: async (_, id) => (w.docs.has(id) ? { ...w.docs.get(id) } : null),
    listar: async () => [...w.docs.values()],
    definir: async (_, id, f) => { if (w.falha) throw w.falha; grava(id, f); },
    atualizar: async (_, id, f, v) => {
      if (w.falha) throw w.falha;
      const g = w.antesDeGravar; w.antesDeGravar = null; g?.();
      if (v !== w.docs.get(id)?._atualizado) throw Object.assign(new Error("FAILED_PRECONDITION"), { status: 400 });
      grava(id, f);
    },
  };
  w.outroGrava = (f) => grava("lider", f);
  return w;
}
function pc(w, nome, prioridade) {
  return { nome, papel: "desligado", prox: 0, sinal: 0, rev: criarRevezamento({ db: w.db, pc: nome, prioridade, idPC: "pc-" + nome }) };
}
const ligar = (w, p) => { p.papel = "reserva"; p.prox = w.t; p.sinal = 0; };
/** Roda os PCs como o index.js: principal que perde o bot volta como reserva; erro mantém o papel. */
async function rodar(w, pcs, segundos) {
  const tempo = {};
  for (let s = 0; s < segundos; s++) {
    for (const p of pcs) {
      if (p.papel === "desligado" || w.t < p.prox) continue;
      let r = null;
      try { r = await p.rev.assumir(); } catch {}
      if (r) p.papel = r.ok ? "principal" : "reserva";
      if (p.papel === "reserva" && w.t - p.sinal >= SINAL_RESERVA) { p.sinal = w.t; await p.rev.sinal("reserva").catch(() => {}); }
      p.prox = w.t + (p.papel === "principal" ? BATIDA_PRINCIPAL : BATIDA_RESERVA);
    }
    const q = pcs.filter((p) => p.papel === "principal").map((p) => p.nome).join("+") || "ninguém";
    tempo[q] = (tempo[q] || 0) + 1;
    w.t += 1000;
  }
  return tempo;
}
function dupla() {
  const w = mundo(), trabalho = pc(w, "trabalho", 1), casa = pc(w, "casa", 2);
  return { w, trabalho, casa, pcs: [trabalho, casa] };
}

test("os dois ligados: o preferido fica o dia todo e as gravações cabem na cota", async () => {
  const { w, trabalho, casa, pcs } = dupla();
  ligar(w, trabalho); ligar(w, casa);
  assert.deepEqual(await rodar(w, pcs, 3600), { trabalho: 3600 });
  assert.ok(w.gravacoes * 24 < 6000, `${w.gravacoes * 24} gravações por dia`);
});
test("principal desligado: a reserva assume em menos de 2 min; ele volta e pega o bot de volta", async () => {
  const { w, trabalho, casa, pcs } = dupla();
  ligar(w, trabalho); ligar(w, casa);
  await rodar(w, pcs, 300);
  trabalho.papel = "desligado";
  const t = await rodar(w, pcs, 600);
  assert.ok(t["ninguém"] <= LIDER_EXPIRA / 1000 + 15, JSON.stringify(t));
  assert.equal(casa.papel, "principal");
  ligar(w, trabalho);
  const v = await rodar(w, pcs, 120);
  assert.equal(trabalho.papel, "principal");
  assert.equal(v["trabalho+casa"] || v["casa+trabalho"], undefined);
});
test("Firebase recusa gravações por 10 min: o principal continua, sem ninguém tomar o lugar", async () => {
  const { w, trabalho, casa, pcs } = dupla();
  ligar(w, trabalho); ligar(w, casa);
  await rodar(w, pcs, 300);
  w.falha = Object.assign(new Error("cota"), { status: 429 });
  assert.deepEqual(await rodar(w, pcs, 600), { trabalho: 600 });
  w.falha = null;
  const depois = await rodar(w, pcs, 600);
  assert.equal(depois["ninguém"], undefined);
  assert.equal([trabalho, casa].filter((p) => p.papel === "principal").length, 1);
});
test("conflito de versão com o pedido do outro PC não derruba o principal por engano", async () => {
  const { w, casa } = dupla();
  assert.equal((await casa.rev.assumir()).ok, true);
  w.antesDeGravar = () => w.outroGrava({ observacao: "mexeram no doc" });
  assert.equal((await casa.rev.assumir()).ok, true);
});
test("conflito porque o outro PC assumiu: este sai", async () => {
  const { w, casa } = dupla();
  await casa.rev.assumir();
  w.antesDeGravar = () => w.outroGrava({ dono: "trabalho", vistoEm: new Date(w.t).toISOString() });
  assert.equal((await casa.rev.assumir()).ok, false);
});
test("trocar-pc: vai para o outro, fica lá e resiste a reinício", async () => {
  const { w, trabalho, casa, pcs } = dupla();
  ligar(w, trabalho); ligar(w, casa);
  await rodar(w, pcs, 60);
  assert.equal(await trabalho.rev.passarParaOutro(), "casa");
  trabalho.papel = "reserva"; trabalho.prox = w.t + 10000;
  await rodar(w, pcs, 600);
  assert.equal(casa.papel, "principal");
  casa.rev = pc(w, "casa", 2).rev; // o processo reiniciou
  await rodar(w, pcs, 600);
  assert.equal(casa.papel, "principal");
});
test("trocar-pc sem outro PC ligado não solta o bot", async () => {
  const { trabalho } = dupla();
  await trabalho.rev.assumir();
  assert.equal(await trabalho.rev.passarParaOutro(), null);
  assert.equal((await trabalho.rev.assumir()).ok, true);
});
test("relógio do Windows adiantado 2 min é corrigido pela hora do servidor", () => {
  const local = Date.now();
  acertarRelogio(new Date(local - 120000).toUTCString(), local, local);
  assert.ok(Math.abs(agora() - (Date.now() - 120000)) < 1500);
  acertarRelogio(null, local, local); // resposta sem Date: mantém
  assert.ok(Math.abs(agora() - (Date.now() - 120000)) < 1500);
  acertarRelogio(new Date(local).toUTCString(), local, local);
});
