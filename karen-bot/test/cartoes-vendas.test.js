import { test } from "node:test";
import assert from "node:assert/strict";
import { assinatura, vendaDoCartao, lerCartoesPostados, atualizarCartoes } from "../src/cartoes-vendas.js";

const embed = (v) => ({ title: `🛍️ ${v.cliente}`, fields: [{ name: "Pagamento", value: v.pago ? "✅ Pago" : "⏳ A receber" }], footer: { text: `Venda ${v.id} no Revendi · 01/12/2026` } });
const montar = (v) => ({ embeds: [embed(v)] });
function canalFalso(msgs) {
  const edits = [];
  return { edits, messages: {
    fetch: async ({ before, limit }) => {
      const ini = before ? msgs.findIndex((m) => m.id === before) + 1 : 0, l = msgs.slice(ini, ini + limit), mapa = new Map(l.map((m) => [m.id, m]));
      mapa.last = () => l.at(-1); return mapa;
    },
    edit: async (id, c) => { if (id === "sumiu") throw Object.assign(new Error("Unknown Message"), { code: 10008 }); if (id === "erro") throw new Error("rede"); edits.push([id, c]); },
  } };
}

test("cartão antigo é achado (com mais de uma página) e atualiza quando a venda é paga, uma vez só", async () => {
  const msgs = Array.from({ length: 130 }, (_, i) => ({ id: "m" + i, author: { id: "bot" }, embeds: [embed({ id: String(i), cliente: "C" + i })] }));
  msgs.push({ id: "x", author: { id: "outro" }, embeds: [embed({ id: "999", cliente: "X" })] }, { id: "y", author: { id: "bot" }, embeds: [] });
  const canal = canalFalso(msgs), cartoes = await lerCartoesPostados(canal, "bot");
  assert.equal(Object.keys(cartoes).length, 130);
  const vendas = Array.from({ length: 130 }, (_, i) => ({ id: String(i), cliente: "C" + i, pago: i === 120 }));
  assert.equal(await atualizarCartoes({ canal, cartoes, vendas, montar }), 1);
  assert.equal(canal.edits[0][0], "m120"); assert.match(canal.edits[0][1].embeds[0].fields[0].value, /Pago/);
  assert.equal(await atualizarCartoes({ canal, cartoes, vendas, montar }), 0);
});

test("respeita o limite por ciclo; mensagem apagada sai da lista e erro não trava as outras", async () => {
  const canal = canalFalso([]), ids = ["sumiu", "erro", "a", "b", "c"];
  const cartoes = Object.fromEntries(ids.map((m) => ["v" + m, [m, "velha"]])), vendas = ids.map((m) => ({ id: "v" + m, cliente: m, pago: true }));
  assert.equal(await atualizarCartoes({ canal, cartoes, vendas, montar, limite: 3 }), 1);
  assert.ok(!cartoes.vsumiu && cartoes.verro[1] === "velha");
  assert.equal(await atualizarCartoes({ canal, cartoes, vendas, montar, limite: 3 }), 2);
});

test("rodapé e assinatura", () => {
  assert.equal(vendaDoCartao({ footer: { text: "outra coisa" } }), "");
  assert.notEqual(assinatura(embed({ id: 1, cliente: "A" })), assinatura(embed({ id: 1, cliente: "A", pago: true })));
});

test("venda apagada no Revendi: marca só na terceira leitura", async () => {
  const { marcarApagadas } = await import("../src/cartoes-vendas.js");
  const feitos = [], id = String((BigInt(Date.now() - 864e5) - 1420070400000n) << 22n);
  const canal = { messages: { fetch: async (m) => ({ id: m, edit: async () => feitos.push(m) }) } }, cartoes = { 1: [id, "a"], 2: ["5", "b"] };
  const rodar = (leitura) => marcarApagadas({ canal, cartoes, vendas: [{ id: "2" }], leitura, montar: () => ({}) });
  await rodar("t1"); await rodar("t1"); await rodar("t2"); assert.equal(feitos.length, 0);
  await rodar("t3"); assert.deepEqual(feitos, [id]); assert.deepEqual(Object.keys(cartoes), ["2"]);
});
