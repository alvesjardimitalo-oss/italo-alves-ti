import { test } from "node:test";
import assert from "node:assert/strict";
import * as Q from "../src/consorcio-revendi.js";

// Formato conferido no Revendi (23/12/2026), com nomes trocados.
const cota = (id, cliente, tel, valor = 500, qtd = 10) => ({ id, data: "2026-03-05", cliente, whatsapp: tel, valor, lucro: valor, pago: 0, obs: "", itens: [{ nome: `Cota Consórcio ${valor / qtd},00`, qtd, preco: valor / qtd, custo: 0 }] });
const parcelas = (venda, valor, meses, pagas, dia = "10") => meses.map((ym, i) => ({ venda, valor, venc: `${ym}-${dia}`, pago: i < pagas ? `${ym}-02` : "" }));
const meses = (ini, n) => Array.from({ length: n }, (_, i) => { const [a, m] = ini.split("-").map(Number), t = a * 12 + m - 1 + i; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`; });
const grupo = (id, codigo, valorParcela, inicio, membros) => ({ id, codigo, valorParcela, parcelas: 10, inicio, membros: membros.map(([mid, nome, tel, pagos = {}]) => ({ id: mid, nome, whatsapp: tel, pagos })) });
const ANA = "5533999990001", BIA = "5533999990002";
const g3 = () => grupo("a", "G3", 50, "2026-04", [["m1", "Ana", ANA], ["m2", "Bia", BIA, { "2026-12": "2026-12-05" }]]);
const g5 = () => grupo("b", "G5", 50, "2026-06", [["m3", "Ana", ANA]]);
const g4 = () => grupo("c", "G4", 35, "2026-05", [["m4", "Ana", ANA]]);

test("cota vai para o grupo certo: mesma pessoa em dois grupos de R$ 50 e um de R$ 35", () => {
  const vendas = [cota("1", "ANA", ANA), cota("2", "Ana", ANA), cota("3", "Ana", ANA, 350), cota("4", "Zoe", "5533999990009")];
  const rec = [...parcelas("1", 50, meses("2026-04", 10), 9), ...parcelas("2", 50, meses("2026-06", 10), 7, "01"), ...parcelas("3", 35, meses("2026-05", 10), 8, "01"), ...parcelas("4", 50, meses("2026-06", 10), 1)];
  const c = Q.lerCotas(vendas, rec, [g5(), g4(), g3()]);
  assert.deepEqual(c.map((x) => x.codigo), ["G3", "G5", "G4", ""]);
  assert.equal(c[0].parcelas[8].ym, "2026-12");
});

test("baixa do Revendi marca o mês; desfeita lá sai daqui; baixa manual fica e vai para conferir", () => {
  const g = g3(), rec = (n) => [...parcelas("1", 50, meses("2026-04", 10), n), ...parcelas("2", 50, meses("2026-04", 10), 0)];
  const ler = (n) => Q.lerCotas([cota("1", "Ana", ANA), cota("2", "Bia", BIA)], rec(n), [g]);
  let r = Q.aplicarBaixas(g.membros, ler(9));
  assert.equal(r.mudou, true); assert.equal(Object.keys(g.membros[0].pagos).length, 9); assert.equal(g.membros[0].pagos["2026-12"], "2026-12-02");
  assert.deepEqual(r.conferir, [{ nome: "Bia", codigo: "G3", ym: "2026-12" }]); assert.ok(g.membros[1].pagos["2026-12"]);
  assert.equal(Q.aplicarBaixas(g.membros, ler(9)).mudou, false); // segunda leitura não regrava
  r = Q.aplicarBaixas(g.membros, ler(8)); assert.equal(r.mudou, true); assert.equal(g.membros[0].pagos["2026-12"], undefined);
});

test("crediário: parcela paga por Pix continua contando e Pix à vista não entra", () => {
  const p = (id, sale_id, paid, payment_method, amount = 50) => ({ id, sale_id, paid, payment_method, amount });
  const rows = [p(1, 7, true, "pix"), p(2, 7, false, "installment_credit"), p(3, 8, true, "pix"), p(4, 9, true, "pix"), p(5, 10, false, "pix"), p(6, 11, false, "pix"), p(7, 12, false, "pix", 0)];
  const ids = Q.linhasDoCrediario(rows, { cotas: new Set(["11"]), conhecidas: new Set(["4"]), formas: new Set(["installment_credit"]) }).map((x) => x.id);
  assert.deepEqual(ids, [1, 2, 4, 5]);
});

test("posição: cota não vira lucro na venda; o resgate dá o lucro real", () => {
  const resgate = { id: "9", data: "2026-12-20", cliente: "Ana", whatsapp: ANA, valor: 0, lucro: -239.23, desconto: 328.56, obs: "Desconto do consórcio 500,00 tem 171,44 de crédito", itens: [{ nome: "Kit", qtd: 1, preco: 328.56, custo: 239.23 }] };
  const normal = { id: "10", data: "2026-12-21", cliente: "Bia", whatsapp: BIA, valor: 149.9, lucro: 22.48, desconto: 0, obs: "", itens: [{ nome: "Batom", qtd: 1, preco: 149.9 }] };
  const proprio = { id: "11", data: "2026-12-22", cliente: "Dona", whatsapp: "", valor: 0, lucro: -30, desconto: 0, obs: "", itens: [{ nome: "Creme", qtd: 1, preco: 0 }] };
  const vendas = [cota("1", "Ana", ANA), resgate, normal, proprio];
  const d = { recebimentos: [...parcelas("1", 50, meses("2026-04", 10), 9), { venda: "10", valor: 149.9, venc: "2026-12-01", pago: "" }],
    despesas: [{ valor: 100, venc: "2026-12-05", pago: "2026-12-05", compra: true }, { valor: 80, venc: "2026-12-10", pago: "", compra: true }], compras: [{ data: "2026-12-04", total: 180 }], estoqueCusto: 1000 };
  const x = Q.resultado(vendas, d, "2026-12-01", "2026-12-31");
  assert.deepEqual(x.vendas, { qtd: 1, total: 149.9, custo: 127.42, lucro: 22.48 });
  assert.deepEqual(x.resgates, { qtd: 1, usado: 328.56, custo: 239.23, lucro: 89.33 });
  assert.equal(x.cotas.recebido, 50); assert.equal(x.lucroReal, 81.81); assert.equal(x.lucroRevendi, -246.75);
  assert.equal(x.compras.total, 180); assert.equal(x.saiu, 100); assert.equal(x.entrou, 50);
  const s = Q.situacaoAtual(vendas, d, [{ unidades: 2, preco: 10 }], "2026-12-23");
  assert.deepEqual(s.receber, { total: 149.9, vencido: 149.9 }); assert.equal(s.receberCotas.total, 50); assert.equal(s.premios, 121.44);
  assert.equal(s.liquido, 948.46);
  assert.equal(Q.resultado(vendas, { ...d, despesas: null, compras: null }, "2026-01-01", "2026-12-31").saiu, null);
});

test("prêmio usado em resgate antigo sem desconto lançado", () => {
  assert.equal(Q.premioUsado({ valor: 11.81, lucro: -295.63, desconto: 0, obs: "Valor da compra 361,81 desconto do consórcio 350,00 restante 11,81", itens: [{ qtd: 1, preco: 11.81 }] }), 350);
  assert.equal(Q.premioUsado({ valor: 0, lucro: -227.34, desconto: 0, obs: "", itens: [{ qtd: 2, preco: 0 }] }), 227.34);
});
