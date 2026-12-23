// Cartões de #vendas: mantém cada venda já postada igual ao Revendi (pagou, entregou, mudou o valor).
// `estado.rvCartoes` guarda { idDaVenda: [idDaMensagem, assinatura] }.
import { createHash } from "node:crypto";

/** Resumo do que importa no cartão (título, pagamento, lucro e entrega). Serve para embed novo ou já postado. */
export function assinatura(embed) {
  const d = embed?.data || embed || {};
  const texto = [d.title, ...(d.fields || []).map((f) => `${f.name}=${f.value}`)].map((s) => String(s || "").trim()).join("|");
  return createHash("sha1").update(texto).digest("hex").slice(0, 12);
}
/** Id da venda pelo rodapé do cartão ("Venda 123 no Revendi · …"), ou "". */
export const vendaDoCartao = (embed) => (String((embed?.data || embed)?.footer?.text || "").match(/^Venda (\S+) no Revendi/) || [])[1] || "";

/** Acha os cartões postados antes desta função existir. Devolve { idDaVenda: [msg, assinatura] }. */
export async function lerCartoesPostados(canal, botId, paginas = 20) {
  const out = {};
  let antes;
  for (let n = 0; n < paginas; n++) {
    const lote = await canal.messages.fetch({ limit: 100, ...(antes ? { before: antes } : {}) });
    for (const m of lote.values()) {
      const id = m.author?.id === botId ? vendaDoCartao(m.embeds?.[0]) : "";
      if (id && !out[id]) out[id] = [m.id, assinatura(m.embeds[0])];
    }
    if (lote.size < 100) break;
    antes = lote.last().id;
  }
  return out;
}

/** Venda que sumiu do Revendi em 3 leituras seguidas foi apagada: marca o cartão e para de acompanhar. */
let ultimaLeitura = "";
export async function marcarApagadas({ canal, cartoes, vendas, leitura, montar, log = () => {}, agora = Date.now() }) {
  if (!vendas.length || !leitura || leitura === ultimaLeitura) return 0;
  ultimaLeitura = leitura;
  const ids = new Set(vendas.map((v) => String(v.id)));
  let n = 0;
  for (const [id, c] of Object.entries(cartoes)) {
    if (ids.has(id)) { c.length = 2; continue; }
    c[2] = (c[2] || 0) + 1; n++;
    if (c[2] < 3) continue;
    const criada = Number(BigInt(c[0]) >> 22n) + 1420070400000; // data da mensagem, pelo id do Discord
    if (agora - criada > 380 * 864e5) { delete cartoes[id]; continue; } // só saiu do retrato de 400 dias
    try { const m = await canal.messages.fetch(c[0]); await m.edit(montar(m)); delete cartoes[id]; }
    catch (e) { if (e.code === 10008) delete cartoes[id]; else log(`cartão da venda ${id}: ${e.message}`); }
  }
  return n;
}

const falhas = new Map(); // venda → quando tentar de novo
/** Edita os cartões que mudaram (até `limite` por vez; o resto fica para o próximo ciclo). Devolve quantos editou. */
export async function atualizarCartoes({ canal, cartoes, vendas, montar, log = () => {}, limite = 10, agora = Date.now() }) {
  let editados = 0, tentativas = 0;
  for (const v of vendas) {
    const c = cartoes[v.id];
    if (!c || (falhas.get(v.id) || 0) > agora) continue;
    const conteudo = montar(v), nova = assinatura(conteudo.embeds[0]);
    if (nova === c[1]) continue;
    if (tentativas++ >= limite) break;
    try { await canal.messages.edit(c[0], conteudo); c[1] = nova; editados++; falhas.delete(v.id); }
    catch (e) {
      if (e.code === 10008) delete cartoes[v.id]; // mensagem apagada no Discord
      else { falhas.set(v.id, agora + 30 * 60000); log(`cartão da venda ${v.id}: ${e.message}`); }
    }
  }
  return editados;
}
