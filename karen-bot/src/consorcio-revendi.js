// Consórcio lançado no Revendi e posição da empresa (funções puras, sem rede).
//
// Como a Karen lança (conferido no Revendi em 23/12/2026):
//   • Cota: venda do produto "Cota Consórcio 50,00" (10 × 50,00), uma parcela por mês. O custo é zero, então o Revendi
//     conta o valor inteiro como lucro no dia da venda.
//   • Baixa: ao pagar, a parcela troca de forma (crediário → pix). Por isso a forma NÃO serve para achar parcela.
//   • Resgate: outra venda, com os produtos, o desconto do prêmio e "consórcio" na observação; o lucro sai negativo.
import * as C from "./consorcio.js";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const soma = (xs, f) => r2(xs.reduce((t, x) => t + (Number(f(x)) || 0), 0));
const sem = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const RE_COTA = /^cota\b/;                       // "Cota Consórcio 50,00"
const RE_CREDITO = /credito.*conso?r?cio/;      // item "Crédito Consórcio" usado em retiradas antigas
const RE_CONSORCIO = /consor?cio/;              // a observação às vezes vem "consócio"
const simbolico = (v) => v.valor <= 0.05;       // retirada lançada por R$ 0,00, 0,01 ou 0,02

/** A venda é uma cota do consórcio? Sem os itens lidos: lucro igual ao valor (só a cota tem custo zero). */
export function ehCota(v) {
  if (v.itens?.length) return v.itens.some((it) => RE_COTA.test(sem(it.nome)));
  return v.valor > 0 && Math.abs(v.lucro - v.valor) < 0.01;
}
/** "cota" | "resgate" | "propria" (saiu por R$ 0,00: uso próprio, brinde) | "normal" */
export function tipoVenda(v, clientesComCota = new Set()) {
  if (ehCota(v)) return "cota";
  if (RE_CONSORCIO.test(sem(v.obs)) || v.itens?.some((it) => RE_CREDITO.test(sem(it.nome)))) return "resgate";
  if (simbolico(v)) return clientesComCota.has(chaveCliente(v)) ? "resgate" : "propria";
  return "normal";
}
export const chaveCliente = (x) => C.chaveTel(x.whatsapp) || sem(x.cliente || x.nome);
export const clientesDasCotas = (vendas) => new Set(vendas.filter(ehCota).map(chaveCliente));

/** Mês do grupo de cada parcela: pelo vencimento; se não encaixar e a quantidade bater, pela ordem. */
function mesesDasParcelas(g, parcelas) {
  const meses = C.mesesDo(g), porData = parcelas.map((p) => String(p.vencimento).slice(0, 7));
  const encaixa = porData.filter((ym) => meses.includes(ym)).length;
  const certo = encaixa === parcelas.length && new Set(porData).size === porData.length;
  if (!certo && encaixa >= parcelas.length / 2 && parcelas.length === meses.length) return { encaixa, meses };
  return { encaixa, meses: porData.map((ym) => (meses.includes(ym) ? ym : "")) };
}

/** Liga cada cota do Revendi ao membro do grupo (WhatsApp ou nome igual, mesma mensalidade, meses que coincidem).
 *  recebimentos: [{ venda, valor, venc, pago }]. Devolve [{ venda, cliente, valor, grupoId, codigo, membroId, parcelas }]. */
export function lerCotas(vendas, recebimentos, grupos) {
  const porVenda = new Map();
  for (const r of recebimentos) { if (!porVenda.has(r.venda)) porVenda.set(r.venda, []); porVenda.get(r.venda).push(r); }
  const usados = new Set(), out = [];
  for (const v of vendas.filter(ehCota).sort((a, b) => a.data.localeCompare(b.data) || a.id.localeCompare(b.id))) {
    const parcelas = (porVenda.get(v.id) || []).map((r) => ({ vencimento: r.venc, valor: r.valor, pagoEm: r.pago })).sort((a, b) => a.vencimento.localeCompare(b.vencimento));
    const cota = { venda: v.id, cliente: v.cliente, whatsapp: v.whatsapp, valor: v.valor, grupoId: "", codigo: "", membroId: "", parcelas };
    out.push(cota);
    if (!parcelas.length) continue;
    const mensal = parcelas[0].valor, tel = C.chaveTel(v.whatsapp), nome = sem(v.cliente);
    let melhor = null;
    for (const g of grupos) {
      if (Math.abs((Number(g.valorParcela) || 0) - mensal) > 0.01) continue;
      const livre = (g.membros || []).filter((m) => !usados.has(g.id + "|" + m.id));
      const m = (tel && livre.find((x) => C.chaveTel(x.whatsapp) === tel)) || livre.find((x) => sem(x.nome) === nome);
      if (!m) continue;
      const x = mesesDasParcelas(g, parcelas);
      if (x.encaixa >= parcelas.length / 2 && (!melhor || x.encaixa > melhor.x.encaixa)) melhor = { g, m, x };
    }
    if (!melhor) continue;
    usados.add(melhor.g.id + "|" + melhor.m.id);
    Object.assign(cota, { grupoId: melhor.g.id, codigo: String(melhor.g.codigo), membroId: melhor.m.id });
    parcelas.forEach((p, i) => { p.ym = melhor.x.meses[i] || ""; });
  }
  return out;
}

/** Passa as baixas do Revendi para os membros (altera `membros`). Só desfaz o que veio do Revendi: baixa feita à mão
 *  no painel ou no Discord fica, e aparece em `conferir`. */
export function aplicarBaixas(membros, cotas) {
  let mudou = false;
  const conferir = [];
  for (const c of cotas) {
    const m = membros.find((x) => x.id === c.membroId);
    if (!m) continue;
    m.pagos = m.pagos || {};
    const doRevendi = new Set(m.revendi?.meses || []);
    for (const p of c.parcelas) {
      if (!p.ym) continue;
      if (p.pagoEm) {
        if (!m.pagos[p.ym]) { m.pagos[p.ym] = p.pagoEm; mudou = true; doRevendi.add(p.ym); }
      } else if (m.pagos[p.ym]) {
        if (doRevendi.has(p.ym)) { delete m.pagos[p.ym]; doRevendi.delete(p.ym); mudou = true; }
        else conferir.push({ nome: m.nome, codigo: c.codigo, ym: p.ym });
      }
    }
    const meses = [...doRevendi].filter((ym) => m.pagos[ym]).sort();
    if (mudou || m.revendi?.venda !== c.venda) {
      if (m.revendi?.venda !== c.venda || meses.join() !== (m.revendi?.meses || []).join()) { m.revendi = { venda: c.venda, meses }; mudou = true; }
    }
  }
  return { mudou, conferir };
}

/** Recebimentos que são crediário de verdade: tudo da venda se ela tem mais de uma parcela, parcela em aberto ou forma
 *  crediário/fiado, mais as que o bot já acompanhava (paga por Pix, ela muda de forma). Cotas ligadas a um grupo ficam fora. */
export function linhasDoCrediario(rows, { cotas = new Set(), conhecidas = new Set(), formas }) {
  const porVenda = new Map();
  for (const p of rows) { const k = String(p.sale_id); if (!porVenda.has(k)) porVenda.set(k, []); porVenda.get(k).push(p); }
  return [...porVenda].filter(([k, l]) => !cotas.has(k) && (l.length > 1 || l.some((p) => !p.paid || formas.has(p.payment_method) || conhecidas.has(String(p.id)))))
    .flatMap(([, l]) => l).filter((p) => Number(p.amount) > 0);
}

// ---------------------------------------------------------------- posição da empresa
const bruto = (v) => (v.itens?.length ? soma(v.itens, (it) => it.preco * it.qtd) : r2(v.valor + (v.desconto || 0)));
/** Quanto do prêmio foi usado no resgate (o que os produtos valiam menos o que ela pagou por fora). */
export function premioUsado(v) {
  const usado = Math.max(r2(bruto(v) - v.valor), v.desconto || 0);
  if (usado > 0.009) return usado;
  // Resgates sem o desconto lançado: o que a Karen escreveu na observação; sem isso, estima pelo custo dos produtos.
  const obs = sem(v.obs), N = "(?:r\\$\\s*)?(\\d+(?:\\.\\d{3})*(?:,\\d{1,2})?)", num = (m) => (m ? Number(m[1].replace(/\./g, "").replace(",", ".")) : 0);
  const compra = num(obs.match(new RegExp("valor da (?:compra|venda) " + N)));
  if (compra > v.valor) return r2(compra - v.valor);
  const escrito = num(obs.match(new RegExp("consor?cio (?:de )?" + N))) || num(obs.match(new RegExp(N + " (?:reais )?(?:(?:do|de) )?consor?cio"))) || num(obs.match(new RegExp("credito (?:de )?" + N)));
  return escrito || Math.max(0, r2(-v.lucro / RAZAO_PADRAO));
}
const RAZAO_PADRAO = 0.81; // custo dos produtos ÷ valor do prêmio, medido em 21 retiradas completas (23/12/2026)
const custoCompleto = (v) => Boolean(v.itens?.length) && v.itens.every((it) => it.custo > 0);
/** Quanto custa, em média, cada R$ 1 de prêmio (só retiradas com o custo de todos os produtos). */
export function razaoCusto(resgates) {
  const l = resgates.filter(custoCompleto), v = soma(l, (x) => premioUsado(x) + x.valor);
  return l.length >= 5 && v > 0 ? Math.min(1, soma(l, (x) => x.valor - x.lucro) / v) : RAZAO_PADRAO;
}
/** Custo da retirada; faltando o custo de algum produto, estima pela média. */
const custoResgate = (v, razao) => { const c = r2(v.valor - v.lucro); return custoCompleto(v) ? c : Math.max(c, r2((premioUsado(v) + v.valor) * razao)); };

/** Resultado de um período. `d` = { recebimentos, despesas, compras } (despesas/compras null = o Revendi não deixou ler). */
export function resultado(vendas, d, inicio, fim, clientes = clientesDasCotas(vendas)) {
  const no = (x) => Boolean(x) && x >= inicio && x <= fim;
  const vs = vendas.filter((v) => no(v.data)).map((v) => ({ v, t: tipoVenda(v, clientes) }));
  const de = (t) => vs.filter((x) => x.t === t).map((x) => x.v);
  const normais = de("normal"), cotas = de("cota"), resgates = de("resgate"), proprias = de("propria");
  const idsCota = new Set(vendas.filter(ehCota).map((v) => v.id));
  const custo = (l) => soma(l, (v) => v.valor - v.lucro);
  const razao = razaoCusto(vendas.filter((v) => tipoVenda(v, clientes) === "resgate"));
  const custoRes = soma(resgates, (v) => custoResgate(v, razao)), semCusto = resgates.filter((v) => !custoCompleto(v)).length;
  const usado = soma(resgates, premioUsado), pagos = (d.recebimentos || []).filter((r) => no(r.pago));
  const lucroVendas = soma(normais, (v) => v.lucro), lucroConsorcio = r2(usado + soma(resgates, (v) => v.valor) - custoRes);
  const saidas = d.despesas?.filter((x) => no(x.pago));
  return {
    vendas: { qtd: normais.length, total: soma(normais, (v) => v.valor), custo: custo(normais), lucro: lucroVendas },
    cotas: { qtd: cotas.length, total: soma(cotas, (v) => v.valor), recebido: soma(pagos.filter((r) => idsCota.has(r.venda)), (r) => r.valor) },
    resgates: { qtd: resgates.length, usado, custo: custoRes, lucro: lucroConsorcio, semCusto },
    proprias: { qtd: proprias.length, custo: custo(proprias) },
    lucroReal: r2(lucroVendas + lucroConsorcio - custo(proprias)),
    lucroRevendi: soma(vs, (x) => x.v.lucro),
    compras: d.compras ? { qtd: d.compras.filter((c) => no(c.data)).length, total: soma(d.compras.filter((c) => no(c.data)), (c) => c.total) } : null,
    entrou: soma(pagos, (r) => r.valor),
    saiu: saidas ? soma(saidas, (x) => x.valor) : null,
    outrasDespesas: saidas ? soma(saidas.filter((x) => !x.compra), (x) => x.valor) : null,
  };
}

/** Situação de hoje: a receber, a pagar, estoque e prêmios já pagos pelas consorciadas e ainda não retirados. */
export function situacaoAtual(vendas, d, produtos, hoje, clientes = clientesDasCotas(vendas)) {
  const idsCota = new Set(vendas.filter(ehCota).map((v) => v.id));
  const abertos = (d.recebimentos || []).filter((r) => !r.pago);
  const dividir = (l) => ({ total: soma(l, (r) => r.valor), vencido: soma(l.filter((r) => r.venc < hoje), (r) => r.valor) });
  const receber = dividir(abertos.filter((r) => !idsCota.has(r.venda))), receberCotas = dividir(abertos.filter((r) => idsCota.has(r.venda)));
  const pagar = d.despesas ? dividir(d.despesas.filter((x) => !x.pago)) : null;
  const pagoCotas = soma((d.recebimentos || []).filter((r) => r.pago && idsCota.has(r.venda)), (r) => r.valor);
  const retirado = soma(vendas.filter((v) => tipoVenda(v, clientes) === "resgate"), premioUsado);
  const estoqueVenda = soma(produtos.filter((p) => p.unidades > 0), (p) => p.unidades * (p.preco || 0));
  const estoqueCusto = d.estoqueCusto ?? null, premios = Math.max(0, r2(pagoCotas - retirado));
  return { receber, receberCotas, pagar, premios, estoqueCusto, estoqueVenda, unidades: produtos.reduce((t, p) => t + Math.max(0, p.unidades), 0),
    liquido: pagar && estoqueCusto !== null ? r2(receber.total + estoqueCusto - pagar.total - premios) : null };
}

/** Análise do negócio: lucro provável, caixa dos próximos meses, risco do consórcio e o que pede atenção.
 *  Lucro provável = tudo o que foi vendido − o que saiu do estoque (compras − estoque) − custo dos prêmios ainda não retirados. */
export function analise(vendas, d, produtos, hoje, clientes = clientesDasCotas(vendas)) {
  const tipos = vendas.map((v) => ({ v, t: tipoVenda(v, clientes) })), de = (t) => tipos.filter((x) => x.t === t).map((x) => x.v);
  const cotas = de("cota"), resgates = de("resgate"), normais = de("normal"), idsCota = new Set(cotas.map((v) => v.id));
  const razao = razaoCusto(resgates), pendente = Math.max(0, r2(soma(cotas, (v) => v.valor) - soma(resgates, premioUsado)));
  const vendido = soma(vendas, (v) => v.valor);
  const saiu = d.compras && d.estoqueCusto !== null && d.estoqueCusto !== undefined ? r2(soma(d.compras, (c) => c.total) - d.estoqueCusto) : null;
  const lucro = saiu === null ? null : r2(vendido - saiu - pendente * razao);
  const abertos = (d.recebimentos || []).filter((r) => !r.pago), pagar = (d.despesas || []).filter((x) => !x.pago);
  const recebido = (d.recebimentos || []).filter((r) => r.pago), ym = hoje.slice(0, 7);
  const meses = Array.from({ length: 5 }, (_, n) => C.somarMes(ym, n)).map((m, n) => {
    const no = (x) => (n === 0 ? x.venc.slice(0, 7) <= m : x.venc.slice(0, 7) === m);
    const consorcio = soma(abertos.filter((r) => idsCota.has(r.venda) && no(r)), (r) => r.valor), avulsas = soma(abertos.filter((r) => !idsCota.has(r.venda) && no(r)), (r) => r.valor);
    const sai = soma(pagar.filter(no), (x) => x.valor);
    return { ym: m, consorcio, avulsas, sai, saldo: r2(consorcio + avulsas - sai) };
  });
  // Quem já retirou nesta cota (retirada depois da venda da cota) e ainda tem parcela a pagar.
  const retirou = (c) => resgates.some((v) => chaveCliente(v) === chaveCliente(c) && v.data >= c.data);
  const cotaDe = new Map(cotas.map((c) => [c.id, c])), risco = soma(abertos.filter((r) => cotaDe.has(r.venda) && retirou(cotaDe.get(r.venda))), (r) => r.valor);
  const ultimaCota = abertos.filter((r) => idsCota.has(r.venda)).map((r) => r.venc.slice(0, 7)).sort().at(-1) || "";
  const mes3 = C.somarMes(ym, -2) + "-01", rec = normais.filter((v) => v.data >= mes3), margem = (l) => { const t = soma(l, (v) => v.valor); return t ? Math.round((soma(l, (v) => v.lucro) / t) * 100) : 0; };
  const totRec = soma(recebido, (r) => r.valor);
  return { razao, vendido, lucro, margemReal: lucro === null || !vendido ? 0 : Math.round((lucro / vendido) * 100), lucroRevendi: soma(vendas, (v) => v.lucro), premiosPendentes: pendente, custoPendente: r2(pendente * razao),
    parteConsorcio: totRec ? Math.round((soma(recebido.filter((r) => idsCota.has(r.venda)), (r) => r.valor) / totRec) * 100) : 0,
    caixaEsperado: d.despesas ? r2(totRec - soma(d.despesas.filter((x) => x.pago), (x) => x.valor)) : null,
    meses: d.despesas ? meses : null, risco, ultimaCota, margem3: margem(rec), qtd3: rec.length,
    atrasados: abertos.filter((r) => r.valor > 0 && r.venc < hoje).length, vencido: soma(abertos.filter((r) => r.venc < hoje), (r) => r.valor), pagarVencido: soma(pagar.filter((x) => x.venc < hoje), (x) => x.valor),
    abaixoCusto: rec.filter((v) => v.lucro < -0.01), semCusto: resgates.filter((v) => !custoCompleto(v)).length,
    custoEstranho: produtos.filter((p) => p.unidades > 0 && p.preco > 0 && p.custo > p.preco * 1.2) };
}
