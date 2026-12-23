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
const RE_COTA = /\bcota\b|consorcio/;

/** A venda é uma cota do consórcio? Sem os itens lidos: lucro igual ao valor (só a cota tem custo zero). */
export function ehCota(v) {
  if (v.itens?.length) return v.itens.some((it) => RE_COTA.test(sem(it.nome)));
  return v.valor > 0 && Math.abs(v.lucro - v.valor) < 0.01;
}
/** "cota" | "resgate" | "propria" (saiu por R$ 0,00: uso próprio, brinde) | "normal" */
export function tipoVenda(v, clientesComCota = new Set()) {
  if (ehCota(v)) return "cota";
  if (/consorcio/.test(sem(v.obs))) return "resgate";
  if (v.valor < 0.01) return clientesComCota.has(chaveCliente(v)) ? "resgate" : "propria";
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
  // Resgates antigos sem o desconto lançado: o valor escrito na observação; sem isso, ao menos o custo dos produtos.
  const m = sem(v.obs).match(/consorcio\s*(?:de\s*)?(?:r\$\s*)?(\d+(?:\.\d{3})*(?:,\d{2})?)/);
  return m ? r2(m[1].replace(/\./g, "").replace(",", ".")) : Math.max(0, r2(-v.lucro));
}

/** Resultado de um período. `d` = { recebimentos, despesas, compras } (despesas/compras null = o Revendi não deixou ler). */
export function resultado(vendas, d, inicio, fim, clientes = clientesDasCotas(vendas)) {
  const no = (x) => Boolean(x) && x >= inicio && x <= fim;
  const vs = vendas.filter((v) => no(v.data)).map((v) => ({ v, t: tipoVenda(v, clientes) }));
  const de = (t) => vs.filter((x) => x.t === t).map((x) => x.v);
  const normais = de("normal"), cotas = de("cota"), resgates = de("resgate"), proprias = de("propria");
  const idsCota = new Set(vendas.filter(ehCota).map((v) => v.id));
  const custo = (l) => soma(l, (v) => v.valor - v.lucro);
  const usado = soma(resgates, premioUsado), pagos = (d.recebimentos || []).filter((r) => no(r.pago));
  const lucroVendas = soma(normais, (v) => v.lucro), lucroConsorcio = r2(usado + soma(resgates, (v) => v.lucro));
  const saidas = d.despesas?.filter((x) => no(x.pago));
  return {
    vendas: { qtd: normais.length, total: soma(normais, (v) => v.valor), custo: custo(normais), lucro: lucroVendas },
    cotas: { qtd: cotas.length, total: soma(cotas, (v) => v.valor), recebido: soma(pagos.filter((r) => idsCota.has(r.venda)), (r) => r.valor) },
    resgates: { qtd: resgates.length, usado, custo: custo(resgates), lucro: lucroConsorcio },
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
