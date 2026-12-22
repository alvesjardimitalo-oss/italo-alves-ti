// Revezamento entre PCs (trabalho e casa): só um bot fica ligado ao Discord; os outros esperam de reserva.
// Doc ti/base/botKaren/lider: { dono, vistoEm, prioridade, fixo, fixoPara, pedido, pedidoEm, reservadoPara, reservadoAte }.
// Cada PC de reserva manda sinal em botKaren/pc-<nome> (para saber quem está vivo).
//
// As horas vêm SEMPRE do relógio do servidor do Firebase (db.agora), nunca do relógio do Windows: com os PCs
// adiantados um em relação ao outro, a reserva achava que o principal tinha parado e tomava o bot dele.
export const LIDER_EXPIRA = 100000;   // sem sinal do principal por esse tempo, a reserva assume
export const BATIDA_PRINCIPAL = 30000; // o principal renova (1 gravação)
export const BATIDA_RESERVA = 15000;   // a reserva só lê
export const SINAL_RESERVA = 30000;    // a reserva avisa que está viva (1 gravação)
const VIVO = 100000, RESERVA_VAGA = 60000;

/** Outro PC gravou antes (versão mudou). Qualquer outra falha é passageira: cota, rede, Firebase fora. */
export const ehConflito = (e) => e?.status === 409 || e?.status === 412 || (e?.status === 400 && /FAILED_PRECONDITION/.test(e.message || ""));

export function criarRevezamento({ db, pc, prioridade, idPC, antesDeEntregar = async () => {} }) {
  let fixoAqui = false; // true quando este PC recebeu o bot por /servidor trocar-pc (o preferido não puxa de volta)
  const iso = (mais = 0) => new Date(db.agora() + mais).toISOString();
  const vivo = (quando) => Boolean(quando) && db.agora() - Date.parse(quando) < VIVO;

  async function tentar() {
    const atual = await db.obter("botKaren", "lider");
    const reservado = atual?.reservadoPara && atual.reservadoPara !== pc && db.agora() < Date.parse(atual.reservadoAte || 0);
    // Versão antiga do bot (sem "prioridade" no doc) renovava só a cada 1 min.
    const expira = atual && atual.prioridade === undefined ? 3 * 60000 : LIDER_EXPIRA;
    const livre = !atual || atual.dono === pc || !atual.dono || !atual.vistoEm || db.agora() - Date.parse(atual.vistoEm) > expira;
    if (!livre || reservado) {
      // Sou o PC preferido e o bot está num PC de prioridade menor (e não foi trocado à mão)? Peço de volta.
      if (atual && !reservado && !atual.fixo && prioridade < (atual.prioridade || 1) && (atual.pedido !== pc || !vivo(atual.pedidoEm)))
        await db.atualizar("botKaren", "lider", { pedido: pc, pedidoEm: iso() }, atual._atualizado).catch(() => {});
      return { ok: false, dono: atual?.dono || atual?.reservadoPara || "?", vistoEm: atual?.vistoEm };
    }
    // Sou o dono e alguém (vivo) pediu o bot: entrego, reservando a vaga para ele entrar.
    if (atual?.dono === pc && atual.pedido && atual.pedido !== pc && vivo(atual.pedidoEm)) {
      await antesDeEntregar();
      await db.atualizar("botKaren", "lider", { dono: "", vistoEm: "", pedido: "", reservadoPara: atual.pedido, reservadoAte: iso(RESERVA_VAGA) }, atual._atualizado);
      return { ok: false, dono: atual.pedido, entregou: true };
    }
    const novo = atual?.dono !== pc;
    const fixo = novo ? Boolean(atual?.reservadoPara === pc && atual?.fixoPara === pc) : fixoAqui || Boolean(atual.fixo);
    const campos = { dono: pc, vistoEm: iso(), prioridade, fixo, ...(novo ? { pedido: "", reservadoPara: "", fixoPara: "" } : {}) };
    if (atual) await db.atualizar("botKaren", "lider", campos, atual._atualizado);
    else await db.definir("botKaren", "lider", campos);
    fixoAqui = fixo;
    return { ok: true };
  }

  return {
    fixo: () => fixoAqui,
    /** Tenta ser o PC principal (ou continua sendo). Conflito: relê e decide de novo. Falha do Firebase: lança
     *  o erro, e quem chamou continua no papel em que está (o principal NÃO sai por causa disso). */
    async assumir() {
      for (let i = 0; ; i++) {
        try { return await tentar(); }
        catch (e) { if (!ehConflito(e) || i >= 3) throw e; }
      }
    },
    /** Este PC (de reserva) está vivo. */
    sinal: (papel) => db.definir("botKaren", idPC, { pc, papel, prioridade, vistoEm: iso() }),
    /** Entrega o bot para o outro PC ligado de reserva. Devolve o nome dele, ou null se não há nenhum. */
    async passarParaOutro() {
      const outros = (await db.listar("botKaren")).filter((d) => d.id.startsWith("pc-") && d.pc && d.pc !== pc && vivo(d.vistoEm));
      if (!outros.length) return null;
      const alvo = outros.sort((a, b) => (a.prioridade || 1) - (b.prioridade || 1))[0].pc;
      await antesDeEntregar();
      for (let i = 0; ; i++) {
        const atual = await db.obter("botKaren", "lider");
        if (atual?.dono !== pc) throw new Error("outro PC já está com o bot");
        try {
          await db.atualizar("botKaren", "lider", { dono: "", vistoEm: "", pedido: "", reservadoPara: alvo, fixoPara: alvo, reservadoAte: iso(RESERVA_VAGA) }, atual._atualizado);
          return alvo;
        } catch (e) { if (!ehConflito(e) || i >= 3) throw e; }
      }
    },
  };
}
