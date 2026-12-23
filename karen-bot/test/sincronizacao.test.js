// Sincronização inteira com um Revendi e um Firestore de mentira (em memória).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { generateKeyPairSync } from "node:crypto";
process.env.KAREN_BOT_DATA = "/tmp/kb-test-sinc"; fs.rmSync("/tmp/kb-test-sinc", { recursive: true, force: true }); fs.mkdirSync("/tmp/kb-test-sinc", { recursive: true });
process.env.REVENDI_ATIVO = "sim"; process.env.REVENDI_EMAIL = "a@b.c"; process.env.REVENDI_SENHA = "s";
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: "x@y.z", private_key: privateKey });

const docs = new Map(); // "colecao/id" → fields
let recebimentos = [], vendas = [], comTotal = true, limiteServidor = 100;
const ok = (b) => ({ ok: true, status: 200, headers: new Headers(), json: async () => b, text: async () => JSON.stringify(b) });
globalThis.fetch = async (url, op = {}) => {
  const u = new URL(url), q = u.searchParams, p = u.pathname;
  if (u.host === "oauth2.googleapis.com") return ok({ access_token: "t", expires_in: 3600 });
  if (u.host === "firestore.googleapis.com") {
    const [col, id] = p.split("/ti/base/")[1].split("/").map(decodeURIComponent), k = col + "/" + id, d = (key) => ({ name: "x/" + key, fields: docs.get(key), updateTime: "1" });
    if (op.method === "PATCH") { const f = JSON.parse(op.body).fields; docs.set(k, { ...docs.get(k), ...f }); return ok(d(k)); }
    if (op.method === "DELETE") { docs.delete(k); return ok({}); }
    if (!id) return ok({ documents: [...docs.keys()].filter((x) => x.startsWith(col + "/")).map(d) });
    return docs.has(k) ? ok(d(k)) : { ...ok({}), ok: false, status: 404 };
  }
  if (p.endsWith("/auth/password")) return ok({ token: "T", refresh_token: { id: "R", expires_in: Date.now() / 1000 + 1e6 } });
  if (p.endsWith("/financial-v2/transactions")) {
    const l = recebimentos.filter((r) => r.expected_date >= q.get("dateFrom") && r.expected_date <= q.get("dateTo")), n = (q.get("page") - 1) * 100;
    return ok({ rows: l.slice(n, n + 100), ...(comTotal ? { totalRecords: l.length } : {}) });
  }
  if (p.endsWith("/sales-v2")) { const o = Number(q.get("offset")); return ok(vendas.slice(o, o + limiteServidor)); }
  if (p.includes("/sales-v2/")) return ok({ items: [] });
  if (p.endsWith("/purchases")) return ok({ rows: [{ id: 1, date: em(-3), total: 90 }], total: 1 });
  if (p.endsWith("/products/count")) return ok({ total_value: 77 });
  if (p.endsWith("/clients")) return ok([{ id: 1, name: "Ana" }]);
  if (p.endsWith("/v2/products")) return ok({ rows: [] });
  throw new Error("rota " + p);
};
const R = await import("../src/revendi.js"), db = await import("../src/firestore.js");
const { situacaoPagamento } = await import("../src/painel-revendi.js");
const em = (n) => new Date(Date.now() + n * 864e5).toISOString();
const parcela = (id, dias, x = {}) => ({ id, amount: 50, paid: false, expected_date: em(dias), payment_method: "fiado", sale_id: 900, sale: { client: { name: "Ana", phone: "33999990001" } }, ...x });
const avisos = [];
const sincronizar = async () => { R.forcarSincronizacao(); assert.equal(await R.sincronizarRevendi((t) => avisos.push(t)), true, R.estadoRevendi().ultimoErro); assert.equal(R.estadoRevendi().ultimoErro, ""); };
const painel = async () => R.abrirPainel(await db.obter("botKaren", "revendiPainel"));

test("quem paga com mais de 180 dias de atraso sai do crediário", async () => {
  docs.set("crediario/rv-1", { origem: { stringValue: "revendi" }, vencimento: { stringValue: em(-250).slice(0, 10) }, pagoEm: { stringValue: "" } });
  recebimentos = [parcela(1, -250, { paid: true, payment_date: em(-1) })];
  await sincronizar();
  assert.ok((await db.obter("crediario", "rv-1")).pagoEm);
  assert.ok(R.pegarParcelas().find((p) => p.id === "rv-1").pagoEm); assert.equal(R.pegarParcelas(), null);
});

test("lê todas as páginas mesmo sem totalRecords ou com páginas menores", async () => {
  comTotal = false; limiteServidor = 50;
  recebimentos = Array.from({ length: 230 }, (_, n) => parcela(1000 + n, 1 + (n % 90)));
  vendas = Array.from({ length: 130 }, (_, n) => ({ id: n + 1, date: em(-n), value: 10, paid_amount: 0, client: { name: "Ana" } }));
  await sincronizar();
  assert.equal([...docs.keys()].filter((k) => k.startsWith("crediario/rv-1") && k.length > 14).length, 230);
  assert.equal((await painel()).vendas.length, 130);
});

test("leitura incompleta não apaga o crediário; se persistir 3 vezes, apaga", async () => {
  const conta = () => [...docs.keys()].filter((k) => k.startsWith("crediario/")).length, antes = conta();
  recebimentos = recebimentos.slice(0, 5);
  await sincronizar(); assert.equal(conta(), antes);
  await sincronizar(); assert.equal(conta(), antes);
  await sincronizar(); assert.ok(conta() < 10);
});

test("venda conta como paga quando as parcelas foram baixadas no financeiro", async () => {
  vendas = [{ id: 900, date: em(-60), value: 100, paid_amount: 0, client: { name: "Ana" } }, { id: 901, date: em(-1), value: 80, paid_amount: 0, client: { name: "Bia" } }];
  recebimentos = [parcela(1, -30, { paid: true }), parcela(2, -1, { paid: false })];
  await sincronizar(); let v = (await painel()).vendas;
  assert.equal(situacaoPagamento(v.find((x) => x.id === "900")), "parcial"); assert.equal(situacaoPagamento(v.find((x) => x.id === "901")), "aberto");
  recebimentos[1].paid = true;
  await sincronizar(); v = (await painel()).vendas;
  assert.equal(situacaoPagamento(v.find((x) => x.id === "900")), "pago");
});

test("lista de vendas vazia mantém o retrato anterior e avisa", async () => {
  vendas = Array.from({ length: 20 }, (_, n) => ({ id: n + 1, date: em(-n), value: 10, client: {} })); await sincronizar();
  vendas = []; R.forcarSincronizacao(); await R.sincronizarRevendi((t) => avisos.push(t));
  assert.equal((await painel()).vendas.length, 20); assert.ok(avisos.some((t) => t.startsWith("⚠️") && t.includes("vendas vazia")));
});

test("retrato grande vai compactado e volta igual", () => {
  const p = { vendas: Array.from({ length: 5000 }, (_, i) => ({ id: String(i), cliente: "Conceição " + i, obs: "x".repeat(200) })) };
  const f = R.fecharPainel(p); assert.equal(f.json, ""); assert.ok(f.gz.length < 900000);
  assert.deepEqual(R.abrirPainel(f), p); assert.deepEqual(R.abrirPainel(R.fecharPainel({ a: 1 })), { a: 1 });
});

test("data sem hora não volta um dia", () => {
  assert.equal(R.converterVenda({ id: 1, date: "2026-12-23" }).data, "2026-12-23");
  assert.equal(R.converterVenda({ id: 1, date: "2026-12-23T00:00:00.000Z" }).data, "2026-12-23");
  assert.equal(R.converterVenda({ id: 1, date: "2026-12-24T01:30:00.000Z" }).data, "2026-12-23");
});

test("consórcio inteiro pela sincronização: baixa no grupo, fora do crediário, posição gravada", async () => {
  const hoje = new Date(), ym = (n) => { const d = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() + n, 10, 3)); return d; };
  const s = (v) => ({ stringValue: v }), i = (v) => ({ integerValue: String(v) });
  docs.set("consorcios/g", { codigo: s("G7"), valorParcela: i(50), parcelas: i(10), inicio: s(ym(-3).toISOString().slice(0, 7)),
    membros: { arrayValue: { values: [{ mapValue: { fields: { id: s("m1"), nome: s("Ana"), whatsapp: s("5533999990001"), pagos: { mapValue: { fields: {} } } } } }] } } });
  vendas = [{ id: 5000, date: em(-100), value: 500, profit: 500, paid_amount: 150, client: { name: "ANA", phone: "33999990001" } }];
  recebimentos = Array.from({ length: 10 }, (_, n) => ({ id: 9000 + n, amount: 50, sale_id: 5000, paid: n < 3, payment_method: n < 3 ? "pix" : "installment_credit", expected_date: ym(n - 3).toISOString(), payment_date: n < 3 ? em(-1) : null, sale: { client: { name: "ANA", phone: "33999990001" } } }));
  await sincronizar();
  const g = await db.obter("consorcios", "g");
  assert.equal(Object.keys(g.membros[0].pagos).length, 3); assert.equal(g.atualizadoPor, "revendi"); assert.equal(g.membros[0].revendi.venda, "5000");
  assert.equal(R.pegarParcelas().filter((p) => p.venda === "5000").length, 0);
  const pos = R.abrirPainel(await db.obter("botKaren", "revendiPosicao"));
  assert.equal(pos.cotas[0].codigo, "G7"); assert.equal(pos.compras[0].total, 90); assert.equal(pos.estoqueCusto, 77); assert.ok(Array.isArray(pos.despesas));
});
