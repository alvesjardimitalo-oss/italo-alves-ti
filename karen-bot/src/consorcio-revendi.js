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
  const temCota = clientesComCota.has(chaveCliente(v));
  if (simbolico(v)) return temCota ? "resgate" : "propria";
  // Cliente do consórcio que levou produtos e pagou só a diferença, sem nada na observação: o valor fica bem abaixo do
  // custo, ou o custo de todos os produtos foi zerado de propósito.
  // Jeito da Karen: cota de 350, compra de 430 → custo tudo zero, um item com o preço da diferença (80) e o resto a R$ 0,00.
  const semPreco = (v.itens || []).filter((it) => !it.brinde && !(it.preco > 0)).length;
  if (temCota && semPreco && v.itens.some((it) => it.preco > 0)) return "resgate";
  if (temCota && v.itens?.length && (v.lucro < -0.3 * v.valor || (v.lucro > v.valor - 0.01 && v.itens.every((it) => !(it.custo > 0))))) return "resgate";
  return "normal";
}
export const chaveCliente = (x) => C.chaveTel(x.whatsapp) || sem(x.cliente || x.nome);
/** Clientes com cota. Também anota em cada venda delas o valor da cota mais recente até a data (`cotaCliente`). */
export function clientesDasCotas(vendas) {
  const por = new Map();
  for (const v of vendas.filter(ehCota).sort((a, b) => a.data.localeCompare(b.data))) { const k = chaveCliente(v); if (!por.has(k)) por.set(k, []); por.get(k).push(v); }
  for (const v of vendas) { const l = por.get(chaveCliente(v)); if (l && !ehCota(v)) v.cotaCliente = (l.filter((c) => c.data <= v.data).at(-1) || l[0]).valor; }
  return new Set(por.keys());
}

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
  if (escrito) return escrito;
  if (v.cotaCliente && v.itens?.some((it) => it.custo === 0) && v.valor <= 1) return v.cotaCliente; // tudo zerado e nada escrito: prêmio inteiro
  if (v.valor > 1 && v.cotaCliente) return v.cotaCliente; // pagou diferença: usou a cota inteira
  const pelo = Math.max(0, r2((v.valor - v.lucro) / RAZAO_PADRAO - v.valor));
  return v.cotaCliente ? Math.min(v.cotaCliente, pelo) : pelo;
}
const RAZAO_PADRAO = 0.81; // custo dos produtos ÷ valor do prêmio, medido em 21 retiradas completas (23/12/2026)
const custoCompleto = (v) => Boolean(v.itens?.length) && v.itens.every((it) => it.custo > 0);
/** Quanto custa, em média, cada R$ 1 de prêmio (só retiradas com o custo de todos os produtos). */
export function razaoCusto(resgates) {
  const l = resgates.filter(custoCompleto), v = soma(l, (x) => premioUsado(x) + x.valor);
  return l.length >= 5 && v > 0 ? Math.min(1, soma(l, (x) => x.valor - x.lucro) / v) : RAZAO_PADRAO;
}
/** Custo de cada produto visto nas outras vendas e no estoque (mediana). Na retirada do prêmio a Karen zera o custo
 *  de propósito, para o Revendi não mostrar prejuízo; aqui ele volta ao valor verdadeiro. */
export function custosConhecidos(vendas, produtos = []) {
  const m = new Map(), por = (id, c) => { if (c > 0) { if (!m.has(id)) m.set(id, []); m.get(id).push(c); } };
  for (const v of vendas) for (const it of v.itens || []) por(it.produtoId, it.custo);
  for (const p of produtos) if (!(p.preco > 0 && p.custo > p.preco * 1.2)) por(p.id, p.custo);
  return new Map([...m].map(([id, l]) => [id, l.sort((a, b) => a - b)[Math.floor((l.length - 1) / 2)]]));
}
/** Custo de verdade da venda: { custo, estimado }. Item zerado: custo conhecido do produto; sem ele, a média. */
export function custoReal(v, custos, razao) {
  const lancado = r2(v.valor - v.lucro), zerados = (v.itens || []).filter((it) => it.custo === 0 && !RE_CREDITO.test(sem(it.nome)));
  if (ehCota(v) || (v.itens?.length && !zerados.length)) return { custo: lancado, estimado: false };
  const achado = r2(lancado + soma(zerados, (it) => (custos.get(it.produtoId) || 0) * it.qtd));
  if (zerados.length && zerados.every((it) => custos.get(it.produtoId))) return { custo: achado, estimado: true };
  return { custo: Math.max(achado, r2((premioUsado(v) + v.valor) * razao)), estimado: true };
}
// ---------------------------------------------------------------- 2025 encerrado
/** Tudo de 2025 foi consolidado (Ítalo, 23/12/2026): cotas vendidas até lá estão pagas e com o prêmio entregue. */
export const INICIO_ABERTO = "2026-01-01";
/** Baixa dos grupos de 2025 (altera `membros`): meses pagos e prêmio entregue. Uma vez por pessoa. Devolve se mudou. */
export function consolidar(g, membros, hoje) {
  if (!g.inicio || `${g.inicio}-01` >= INICIO_ABERTO || C.situacao(g) !== "encerrado") return false;
  let mudou = false;
  for (const m of membros) {
    if (m.consolidado) continue;
    m.pagos = m.pagos || {};
    for (const ym of C.mesesDo(g)) if (!m.pagos[ym]) m.pagos[ym] = `${ym}-${String(Math.min(28, Number(g.vencimento) || 10)).padStart(2, "0")}`;
    if (!m.resgatadoEm) Object.assign(m, { resgatadoEm: hoje, resgateValor: Number(g.premio) || 0, resgateObs: "Consolidado de 2025 (data real da entrega não registrada)" });
    m.consolidado = true; mudou = true;
  }
  return mudou;
}
/** Prêmios por pessoa: `aberto` = cotas de 2026 em diante ainda não retiradas; `devido` = a parte disso que ela já pagou;
 *  `antigo` = prêmio de 2025 entregue sem lançamento no Revendi (o custo não está em lugar nenhum). */
export function premios(vendas, recebimentos, clientes = clientesDasCotas(vendas)) {
  const pessoas = new Map(), de = (v) => { const k = chaveCliente(v); if (!pessoas.has(k)) pessoas.set(k, { novas: [], velhas: 0, res: [] }); return pessoas.get(k); };
  for (const v of vendas) { const t = tipoVenda(v, clientes); if (t === "cota") { const p = de(v); if (v.data >= INICIO_ABERTO) p.novas.push(v); else p.velhas += v.valor; } else if (t === "resgate") de(v).res.push(v); }
  const pago = new Map(); for (const r of recebimentos || []) if (r.pago) pago.set(r.venda, (pago.get(r.venda) || 0) + r.valor);
  let aberto = 0, devido = 0, antigo = 0;
  for (const p of pessoas.values()) {
    const desde = p.novas.map((v) => v.data).sort()[0] || "9999";
    const novo = soma(p.res.filter((v) => v.data > desde), premioUsado), velho = soma(p.res.filter((v) => v.data <= desde), premioUsado);
    aberto += Math.max(0, soma(p.novas, (v) => v.valor) - novo); devido += Math.max(0, soma(p.novas, (v) => pago.get(v.id)) - novo); antigo += Math.max(0, p.velhas - velho);
  }
  return { aberto: r2(aberto), devido: r2(devido), antigo: r2(antigo) };
}

/** Resultado de um período. `d` = { recebimentos, despesas, compras } (despesas/compras null = o Revendi não deixou ler). */
export function resultado(vendas, d, inicio, fim, clientes = clientesDasCotas(vendas), produtos = []) {
  const no = (x) => Boolean(x) && x >= inicio && x <= fim;
  const vs = vendas.filter((v) => no(v.data)).map((v) => ({ v, t: tipoVenda(v, clientes) }));
  const de = (t) => vs.filter((x) => x.t === t).map((x) => x.v);
  const normais = de("normal"), cotas = de("cota"), resgates = de("resgate"), proprias = de("propria");
  const idsCota = new Set(vendas.filter(ehCota).map((v) => v.id));
  const razao = razaoCusto(vendas.filter((v) => tipoVenda(v, clientes) === "resgate"));
  const custos = custosConhecidos(vendas, produtos), real = (v) => custoReal(v, custos, razao), custo = (l) => soma(l, (v) => real(v).custo);
  const custoRes = custo(resgates), semCusto = resgates.filter((v) => real(v).estimado).length;
  const usado = soma(resgates, premioUsado), pagos = (d.recebimentos || []).filter((r) => no(r.pago));
  const lucroVendas = r2(soma(normais, (v) => v.valor) - custo(normais)), lucroConsorcio = r2(usado + soma(resgates, (v) => v.valor) - custoRes);
  const saidas = d.despesas?.filter((x) => no(x.pago));
  return {
    vendas: { qtd: normais.length, total: soma(normais, (v) => v.valor), custo: custo(normais), lucro: lucroVendas },
    cotas: { qtd: cotas.length, total: soma(cotas, (v) => v.valor), recebido: soma(pagos.filter((r) => idsCota.has(r.venda)), (r) => r.valor) },
    resgates: { qtd: resgates.length, usado, diferenca: soma(resgates, (v) => v.valor), custo: custoRes, lucro: lucroConsorcio, semCusto },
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
  const estoqueVenda = soma(produtos.filter((p) => p.unidades > 0), (p) => p.unidades * (p.preco || 0));
  const estoqueCusto = d.estoqueCusto ?? null, devido = premios(vendas, d.recebimentos, clientes).devido;
  return { receber, receberCotas, pagar, premios: devido, estoqueCusto, estoqueVenda, unidades: produtos.reduce((t, p) => t + Math.max(0, p.unidades), 0),
    liquido: pagar && estoqueCusto !== null ? r2(receber.total + estoqueCusto - pagar.total - devido) : null };
}

/** Sorteio: cada grupo contempla uma pessoa por mês. Quem ainda não foi e em que mês o prêmio deve sair.
 *  `ligacoes` = [{ venda, codigo }] (cotas já ligadas aos grupos). Contemplada = tem retirada depois da cota. */
export function proximosPremios(vendas, recebimentos, ligacoes, hoje, clientes = clientesDasCotas(vendas)) {
  const codigo = new Map((ligacoes || []).filter((l) => l.codigo).map((l) => [l.venda, l.codigo])), fim = new Map(), grupos = new Map();
  for (const r of recebimentos || []) if (codigo.has(r.venda)) { const g = codigo.get(r.venda), m = r.venc.slice(0, 7); if (m > (fim.get(g) || "")) fim.set(g, m); }
  const cotas = vendas.filter((v) => ehCota(v) && v.data >= INICIO_ABERTO && codigo.has(v.id)), feitas = new Set();
  // Cada retirada ocupa a cota da pessoa com o valor mais próximo (quem tem duas cotas é contemplada em cada uma).
  for (const r of vendas.filter((v) => tipoVenda(v, clientes) === "resgate").sort((a, b) => a.data.localeCompare(b.data))) {
    const c = cotas.filter((x) => !feitas.has(x.id) && x.data < r.data && chaveCliente(x) === chaveCliente(r)).sort((a, b) => Math.abs(a.valor - premioUsado(r)) - Math.abs(b.valor - premioUsado(r)))[0];
    if (c) feitas.add(c.id);
  }
  for (const c of cotas) if (!feitas.has(c.id)) { const g = codigo.get(c.id); if (!grupos.has(g)) grupos.set(g, []); grupos.get(g).push(c); }
  const ym = hoje.slice(0, 7), out = [];
  for (const [g, faltam] of grupos) {
    const ultimo = fim.get(g) || ym;
    // De trás para a frente: a última sai no último mês; o que não couber nos meses que restam já devia ter saído.
    faltam.map((_, n) => C.somarMes(ultimo, -n)).forEach((m) => out.push({ ym: m < ym ? ym : m, codigo: g, valor: faltam[0].valor }));
    out.filter((x) => x.codigo === g).forEach((x) => { x.faltam = faltam.map((c) => c.cliente); });
  }
  return out.sort((a, b) => a.ym.localeCompare(b.ym) || a.codigo.localeCompare(b.codigo));
}

/** Análise do negócio: lucro provável, caixa dos próximos meses, risco do consórcio e o que pede atenção.
 *  Lucro provável = tudo o que foi vendido − o que saiu do estoque (compras − estoque) − custo dos prêmios ainda não retirados. */
export function analise(vendas, d, produtos, hoje, clientes = clientesDasCotas(vendas)) {
  const tipos = vendas.map((v) => ({ v, t: tipoVenda(v, clientes) })), de = (t) => tipos.filter((x) => x.t === t).map((x) => x.v);
  const cotas = de("cota"), resgates = de("resgate"), normais = de("normal"), idsCota = new Set(cotas.map((v) => v.id));
  const razao = razaoCusto(resgates), { aberto: pendente, antigo } = premios(vendas, d.recebimentos, clientes);
  const vendido = soma(vendas, (v) => v.valor);
  const saiu = d.compras && d.estoqueCusto !== null && d.estoqueCusto !== undefined ? r2(soma(d.compras, (c) => c.total) - d.estoqueCusto) : null;
  const lucro = saiu === null ? null : r2(vendido - saiu - (pendente + antigo) * razao);
  const abertos = (d.recebimentos || []).filter((r) => !r.pago), pagar = (d.despesas || []).filter((x) => !x.pago);
  const recebido = (d.recebimentos || []).filter((r) => r.pago), ym = hoje.slice(0, 7);
  const meses = Array.from({ length: 5 }, (_, n) => C.somarMes(ym, n)).map((m, n) => {
    const no = (x) => (n === 0 ? x.venc.slice(0, 7) <= m : x.venc.slice(0, 7) === m);
    const consorcio = soma(abertos.filter((r) => idsCota.has(r.venda) && no(r)), (r) => r.valor), avulsas = soma(abertos.filter((r) => !idsCota.has(r.venda) && no(r)), (r) => r.valor);
    const sai = soma(pagar.filter(no), (x) => x.valor);
    return { ym: m, consorcio, avulsas, sai, saldo: r2(consorcio + avulsas - sai) };
  });
  // Contemplada que atrasou parcela: já levou o prêmio e parou de pagar.
  const retirou = (c) => resgates.some((v) => chaveCliente(v) === chaveCliente(c) && v.data >= c.data);
  const cotaDe = new Map(cotas.map((c) => [c.id, c])), risco = soma(abertos.filter((r) => r.venc < hoje && cotaDe.has(r.venda) && retirou(cotaDe.get(r.venda))), (r) => r.valor);
  const proximos = proximosPremios(vendas, d.recebimentos, d.cotas, hoje, clientes);
  // As compras são uma só (consórcio + vendas), então a previsão também conta as vendas dos próximos meses, no ritmo dos
  // últimos 6: entra o valor da venda e sai o custo do produto. No mês atual não soma, para não contar duas vezes.
  const inicio6 = C.somarMes(ym, -5) + "-01", custos = custosConhecidos(vendas, produtos), ult6 = normais.filter((v) => v.data >= inicio6);
  const ritmo = r2(soma(ult6, (v) => v.valor) / 6), sobraVendas = r2((soma(ult6, (v) => v.valor) - soma(ult6, (v) => custoReal(v, custos, razao).custo)) / 6);
  meses.forEach((m, n) => {
    m.premios = r2(soma(proximos.filter((p) => p.ym === m.ym), (p) => p.valor) * razao); m.vendas = n ? sobraVendas : 0;
    m.saldo = r2(m.saldo - m.premios + m.vendas);
  });
  const ultimaCota = abertos.filter((r) => idsCota.has(r.venda)).map((r) => r.venc.slice(0, 7)).sort().at(-1) || "";
  const mes3 = C.somarMes(ym, -2) + "-01", rec = normais.filter((v) => v.data >= mes3), margem = (l) => { const t = soma(l, (v) => v.valor); return t ? Math.round((soma(l, (v) => v.lucro) / t) * 100) : 0; };
  const totRec = soma(recebido, (r) => r.valor);
  return { razao, vendido, lucro, margemReal: lucro === null || !vendido ? 0 : Math.round((lucro / vendido) * 100), lucroRevendi: soma(vendas, (v) => v.lucro), premiosPendentes: pendente, custoPendente: r2(pendente * razao),
    parteConsorcio: totRec ? Math.round((soma(recebido.filter((r) => idsCota.has(r.venda)), (r) => r.valor) / totRec) * 100) : 0,
    caixaEsperado: d.despesas ? r2(soma(recebido.filter((r) => r.pago >= INICIO_ABERTO), (r) => r.valor) - soma(d.despesas.filter((x) => x.pago >= INICIO_ABERTO), (x) => x.valor)) : null,
    meses: d.despesas ? meses : null, ritmo, sobraVendas, faltaMeses: Math.max(0, -Math.min(0, ...meses.map((_, n) => r2(soma(meses.slice(0, n + 1), (x) => x.saldo))))), proximos, risco, ultimaCota, margem3: margem(rec), qtd3: rec.length,
    atrasados: abertos.filter((r) => r.valor > 0 && r.venc < hoje).length, vencido: soma(abertos.filter((r) => r.venc < hoje), (r) => r.valor), pagarVencido: soma(pagar.filter((x) => x.venc < hoje), (x) => x.valor),
    abaixoCusto: rec.filter((v) => v.lucro < -0.01), antigo,
    custoEstranho: produtos.filter((p) => p.unidades > 0 && p.preco > 0 && p.custo > p.preco * 1.2) };
}

/** Conferência Revendi × grupos: só o que está em aberto (2026 em diante) e precisa de alguém. 2025 está encerrado. */
export function conferencia(vendas, d, grupos) {
  const data = new Map(vendas.map((v) => [v.id, v.data])), cotas = (d?.cotas || []).filter((c) => (data.get(c.venda) || "") >= INICIO_ABERTO);
  const ligados = new Set(cotas.filter((c) => c.codigo).map((c) => c.codigo + "|" + c.membroId)), porGrupo = {};
  for (const c of cotas) if (c.codigo) porGrupo[c.codigo] = (porGrupo[c.codigo] || 0) + 1;
  return { porGrupo, semGrupo: cotas.filter((c) => !c.codigo),
    semVenda: grupos.filter((g) => C.situacao(g) === "andamento").flatMap((g) => (g.membros || []).filter((m) => !ligados.has(g.codigo + "|" + m.id)).map((m) => ({ nome: m.nome, codigo: g.codigo }))),
    divergentes: (d?.conferir || []).filter((x) => x.ym >= INICIO_ABERTO.slice(0, 7)) };
}

/** A receita que já está certa (parcelas do consórcio + vendas a receber) paga a dívida em aberto? No total e mês a mês.
 *  Situação do mês: "sobra", "vendas" (falta, mas a média de vendas novas cobre) ou "falta". */
export function cobertura(a, s) {
  const divida = s.pagar.total, receita = r2(s.receber.total + s.receberCotas.total), falta = r2(divida - receita);
  const linhas = (a.meses || []).map((m, n) => {
    const rec = r2(m.consorcio + m.avulsas), sobra = r2(rec - m.sai);
    return { ym: m.ym, atual: n === 0, divida: m.sai, receita: rec, sobra, situacao: sobra >= 0 ? "sobra" : n && sobra + a.ritmo >= 0 ? "vendas" : "falta" };
  }).filter((m) => m.divida || m.receita);
  // Meses que ainda vêm com boleto: é o prazo que as vendas novas têm para completar.
  const prazo = linhas.filter((m) => !m.atual && m.divida).length;
  return { divida, receita, falta, prazo, mesesDeVenda: falta > 0 && a.ritmo > 0 ? Math.ceil(falta / a.ritmo) : 0, linhas };
}
