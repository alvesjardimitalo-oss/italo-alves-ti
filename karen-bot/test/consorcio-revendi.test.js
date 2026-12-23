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
  assert.deepEqual(x.resgates, { qtd: 1, usado: 328.56, custo: 239.23, lucro: 89.33, diferenca: 0, semCusto: 0 });
  assert.equal(x.cotas.recebido, 50); assert.equal(x.lucroReal, 81.81); assert.equal(x.lucroRevendi, -246.75);
  assert.equal(x.compras.total, 180); assert.equal(x.saiu, 100); assert.equal(x.entrou, 50);
  const s = Q.situacaoAtual(vendas, d, [{ unidades: 2, preco: 10 }], "2026-12-23");
  assert.deepEqual(s.receber, { total: 149.9, vencido: 149.9 }); assert.equal(s.receberCotas.total, 50); assert.equal(s.premios, 121.44);
  assert.equal(s.liquido, 948.46);
  assert.equal(Q.resultado(vendas, { ...d, despesas: null, compras: null }, "2026-01-01", "2026-12-31").saiu, null);
});

test("prêmio usado em resgate antigo sem desconto lançado", () => {
  assert.equal(Q.premioUsado({ valor: 11.81, lucro: -295.63, desconto: 0, obs: "Valor da compra 361,81 desconto do consórcio 350,00 restante 11,81", itens: [{ qtd: 1, preco: 11.81 }] }), 350);
  assert.equal(Q.premioUsado({ valor: 0, lucro: -227.34, desconto: 0, obs: "", itens: [{ qtd: 2, preco: 0 }] }), 280.67); // estimado pelo custo
});

test("formas reais de lançar a retirada do prêmio", () => {
  const clientes = new Set([ANA.slice(-11)]), base = { whatsapp: ANA, cliente: "Ana", lucro: 0, desconto: 0, itens: [{ nome: "Kit", qtd: 1, preco: 0, custo: 0 }] };
  const casos = [["Desconto 500 reais consórcio", 0, 500], ["Valor da compra 564,60 descontou 350 consórcio restante 214,60", 214.6, 350], ["Valor da compra 495,50 pago com consórcio", 0, 495.5],
    ["consorcio 500,00 de credito valor a pagar 5,70 valor total da operação 505,70", 5.7, 500], ["Crédito de 350,00 referente a pagamento de 10 cotas do consócio", 193.89, 350], ["Valor da venda 158,80, desconto crédito do consórcio 122,21 restante", 36.6, 122.2]];
  for (const [obs, valor, usado] of casos) { const v = { ...base, obs, valor, itens: [{ nome: "Kit", qtd: 1, preco: valor, custo: 0 }] }; assert.equal(Q.tipoVenda(v, clientes), "resgate", obs); assert.equal(Q.premioUsado(v), usado, obs); }
  assert.equal(Q.tipoVenda({ ...base, obs: "", valor: 0.02 }, clientes), "resgate"); // simbólico
  assert.equal(Q.tipoVenda({ ...base, obs: "", valor: 0.01, itens: [{ nome: "Batom", qtd: 1, preco: 20 }, { nome: "Credito Consorcio", qtd: 1, preco: 122.21 }] }, new Set()), "resgate"); // não é cota
  assert.equal(Q.tipoVenda({ ...base, obs: "Campanha sacola misteriosa", valor: 90 }, clientes), "normal");
});

test("análise: lucro provável, caixa por mês e risco de quem já retirou", () => {
  const resgate = { id: "9", data: "2026-07-01", cliente: "Ana", whatsapp: ANA, valor: 0, lucro: -400, desconto: 500, obs: "consórcio", itens: [{ nome: "Kit", qtd: 1, preco: 500, custo: 400 }] };
  const vendas = [cota("1", "Ana", ANA), cota("2", "Bia", BIA), resgate];
  const d = { recebimentos: [...parcelas("1", 50, meses("2026-04", 10), 9), ...parcelas("2", 50, meses("2026-04", 10), 9)], despesas: [{ valor: 300, venc: "2027-02-05", pago: "" }, { valor: 200, venc: "2026-12-01", pago: "2026-12-01" }], compras: [{ data: "2026-05-01", total: 500 }], estoqueCusto: 100 };
  const a = Q.analise(vendas, d, [{ nome: "Batom", unidades: 1, preco: 23.9, custo: 103.9 }], "2026-12-23");
  assert.equal(a.lucro, 195); // 1000 vendidos − 400 que saíram − 500 × 0,81
  assert.equal(a.premiosPendentes, 500); assert.equal(a.risco, 0); // paga em dia assert.equal(a.caixaEsperado, 700); assert.equal(a.ultimaCota, "2027-01");
  assert.deepEqual(a.meses.map((m) => m.saldo), [0, 100, -300, 0, 0]); assert.equal(a.custoEstranho.length, 1);
});

test("custo zerado de propósito na retirada volta ao custo do produto; sem histórico, vai pela média", () => {
  const venda = { id: "1", data: "2026-10-01", cliente: "Bia", whatsapp: BIA, valor: 100, lucro: 30, desconto: 0, obs: "", itens: [{ produtoId: "7", nome: "Batom", qtd: 1, preco: 100, custo: 70 }] };
  const ret = (itens) => ({ id: "2", data: "2026-10-02", cliente: "Ana", whatsapp: ANA, valor: 0, lucro: 0, desconto: 0, obs: "Valor da compra 200,00 pago com consórcio", itens });
  const custos = Q.custosConhecidos([venda], [{ id: "8", preco: 23.9, custo: 103.9 }]);
  assert.equal(custos.has("8"), false); // custo cadastrado errado não vale
  assert.deepEqual(Q.custoReal(ret([{ produtoId: "7", nome: "Batom", qtd: 2, preco: 0, custo: 0 }]), custos, 0.8), { custo: 140, estimado: true });
  assert.deepEqual(Q.custoReal(ret([{ produtoId: "9", nome: "Outro", qtd: 2, preco: 0, custo: 0 }]), custos, 0.8), { custo: 160, estimado: true });
});

test("cliente do consórcio que pagou só a diferença, sem observação, é retirada; compra comum dela não é", () => {
  const clientes = new Set([ANA.slice(-11)]), v = (valor, custo, x = {}) => ({ cliente: "Ana", whatsapp: ANA, valor, lucro: valor - custo, desconto: 0, obs: "", itens: [{ nome: "Kit", qtd: 1, preco: valor, custo }], ...x });
  assert.equal(Q.tipoVenda(v(74.8, 307.11), clientes), "resgate"); assert.equal(Q.premioUsado(v(74.8, 307.11)), 304.35);
  assert.equal(Q.tipoVenda(v(58.6, 0), clientes), "resgate");
  assert.equal(Q.tipoVenda(v(114.9, 76.4), clientes), "normal"); assert.equal(Q.tipoVenda(v(60, 72.66), clientes), "normal"); // promoção com pouco prejuízo
  assert.equal(Q.tipoVenda({ ...v(74.8, 307.11), whatsapp: BIA, cliente: "Bia" }, clientes), "normal");
});

test("2025 consolidado: baixa uma vez, sem mexer em 2026, e não conta como prêmio a entregar", () => {
  const g = { ...grupo("v", "G1", 35, "2025-07", [["m1", "Ana", ANA, { "2025-07": "2025-07-01" }], ["m2", "Bia", BIA]]), premio: 350 };
  g.membros[1].resgatadoEm = "2026-04-11";
  assert.equal(Q.consolidar(g, g.membros, "2026-12-23"), true);
  assert.equal(Object.keys(g.membros[0].pagos).length, 10); assert.equal(g.membros[0].pagos["2025-07"], "2025-07-01"); assert.equal(g.membros[0].resgatadoEm, "2026-12-23"); assert.equal(g.membros[1].resgatadoEm, "2026-04-11");
  assert.equal(Q.consolidar(g, g.membros, "2026-12-24"), false);
  const n = g3(); assert.equal(Q.consolidar(n, n.membros, "2026-12-23"), false); assert.equal(n.membros[0].resgatadoEm, undefined);
  const velha = { ...cota("1", "Ana", ANA, 350), data: "2025-07-01" }, nova = cota("2", "Ana", ANA), ret = { id: "3", data: "2026-07-01", cliente: "Ana", whatsapp: ANA, valor: 0, lucro: -100, desconto: 120, obs: "consórcio", itens: [{ nome: "Kit", qtd: 1, preco: 120, custo: 100 }] };
  assert.deepEqual(Q.premios([velha, nova, ret], parcelas("2", 50, meses("2026-04", 10), 9)), { aberto: 380, devido: 330, antigo: 350 });
});

test("cota de 350, compra de 430: custo zerado, um item com a diferença e o resto a zero", () => {
  const c = { ...cota("1", "Ana", ANA, 350), data: "2026-05-01" };
  const ret = { id: "2", data: "2026-09-10", cliente: "Ana", whatsapp: ANA, valor: 80, lucro: 80, desconto: 0, obs: "", itens: [{ produtoId: "a", nome: "Perfume", qtd: 1, preco: 80, custo: 0 }, { produtoId: "b", nome: "Creme", qtd: 1, preco: 0, custo: 0 }] };
  const vendas = [c, ret], cl = Q.clientesDasCotas(vendas);
  assert.equal(Q.tipoVenda(ret, cl), "resgate"); assert.equal(Q.premioUsado(ret), 350);
  const x = Q.resultado(vendas, { recebimentos: [], despesas: null, compras: null }, "2026-09-01", "2026-09-30", cl);
  assert.deepEqual([x.resgates.usado, x.resgates.diferenca, x.resgates.custo, x.resgates.lucro, x.vendas.qtd], [350, 80, 348.3, 81.7, 0]); // 430 × 0,81
  const comum = { ...ret, id: "3", itens: [{ nome: "Kit", qtd: 1, preco: 80, custo: 60 }, { nome: "Amostra", qtd: 1, preco: 0, custo: 0, brinde: true }], lucro: 20 };
  assert.equal(Q.tipoVenda(comum, cl), "normal"); // brinde não é retirada
});

test("sorteio: uma por mês em cada grupo; quem falta e quando o prêmio pesa no caixa", () => {
  const pessoas = ["5533999990011", "5533999990012", "5533999990013", "5533999990014"];
  const cotas = pessoas.map((t, i) => ({ ...cota(String(i + 1), "P" + i, t), data: "2026-10-01" }));
  const ret = { id: "9", data: "2026-10-20", cliente: "P0", whatsapp: pessoas[0], valor: 0.02, lucro: 0.02, desconto: 0, obs: "", itens: [{ nome: "Kit", qtd: 1, preco: 0.02, custo: 0 }] };
  const vendas = [...cotas, ret], rec = cotas.flatMap((c) => parcelas(c.id, 50, meses("2026-10", 4), 3)), lig = cotas.map((c) => ({ venda: c.id, codigo: "G8" }));
  const p = Q.proximosPremios(vendas, rec, lig, "2026-12-23");
  assert.deepEqual(p.map((x) => x.ym), ["2026-12", "2026-12", "2027-01"]); // a de novembro atrasou: entra no mês atual
  assert.deepEqual(p[0].faltam, ["P1", "P2", "P3"]); assert.equal(Q.premioUsado(ret), 500);
  const a = Q.analise(vendas, { recebimentos: rec, despesas: [], compras: [], estoqueCusto: 0, cotas: lig }, [], "2026-12-23");
  assert.deepEqual(a.meses.slice(0, 2).map((m) => [m.premios, m.saldo]), [[810, -810], [405, -205]]);
});

test("previsão soma as vendas do ritmo atual nos próximos meses (não no atual)", () => {
  const venda = (id, data) => ({ id, data, cliente: "Zoe", whatsapp: "5533999990077", valor: 600, lucro: 150, desconto: 0, obs: "", itens: [{ produtoId: "p", nome: "Perfume", qtd: 1, preco: 600, custo: 450 }] });
  const a = Q.analise([venda("1", "2026-08-10"), venda("2", "2026-12-10"), venda("3", "2026-01-10")], { recebimentos: [], despesas: [{ valor: 90, venc: "2026-12-30", pago: "" }, { valor: 100, venc: "2027-01-10", pago: "" }], compras: [], estoqueCusto: 0, cotas: [] }, [], "2026-12-23");
  assert.equal(a.ritmo, 200); assert.equal(a.sobraVendas, 50); // 2 vendas em 6 meses; janeiro fica fora
  assert.deepEqual(a.meses.map((m) => m.saldo), [-90, -50, 50, 50, 50]); assert.equal(a.faltaMeses, 140);
});

test("conferência mostra só o que está em aberto: 2025 e o que o bot resolve sozinho ficam de fora", () => {
  const kit = (custo) => [{ nome: "Kit", qtd: 1, preco: 0, custo }], velha = { ...cota("1", "Zoe", "5533999990099", 350), data: "2025-07-01" }, nova = cota("2", "Ana", ANA), outra = cota("3", "Bia", BIA);
  const ret = (id, tel, custo, data) => ({ id, data, cliente: id, whatsapp: tel, valor: 0, lucro: -custo, desconto: 0, obs: "", itens: kit(custo) });
  const vendas = [velha, nova, outra, ret("zoe", "5533999990099", 200, "2026-04-01"), ret("ana", ANA, 227.34, "2026-10-11"), ret("bia", BIA, 412.08, "2026-08-20")];
  const lig = [{ venda: "1", codigo: "" }, { venda: "2", codigo: "G3", membroId: "m1" }, { venda: "3", codigo: "G3", membroId: "m2" }];
  const x = Q.conferencia(vendas, { cotas: lig, conferir: [{ nome: "Zoe", codigo: "G1", ym: "2025-12" }] }, [{ ...g3(), inicio: "2026-04" }]);
  assert.deepEqual(x.porGrupo, { G3: 2 }); assert.deepEqual([x.semGrupo.length, x.divergentes.length], [0, 0]);
});

test("a receita paga a dívida? números de 23/12/2026", () => {
  const meses = [["2026-12", 0, 359.43, 139.9], ["2027-01", 1350, 717.3, 1930.09], ["2027-02", 850, 119.9, 1541.6], ["2027-03", 500, 0, 978.24], ["2027-04", 0, 0, 0]].map(([ym, consorcio, avulsas, sai]) => ({ ym, consorcio, avulsas, sai }));
  const s = { pagar: { total: 4589.83 }, receber: { total: 1196.63 }, receberCotas: { total: 2700 } }, c = Q.cobertura({ meses, ritmo: 850 }, s);
  assert.equal(c.falta, 693.2); assert.equal(c.mesesDeVenda, 1); assert.equal(c.prazo, 3);
  assert.deepEqual(c.linhas.map((m) => [m.sobra, m.situacao]), [[219.53, "sobra"], [137.21, "sobra"], [-571.7, "vendas"], [-478.24, "vendas"]]);
  assert.deepEqual(Q.cobertura({ meses, ritmo: 100 }, s).linhas.map((m) => m.situacao).slice(2), ["falta", "falta"]);
});
