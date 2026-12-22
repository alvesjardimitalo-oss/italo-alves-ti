// =============================================================
//  FAILOVER entre os dois PCs (trabalho = principal, casa = reserva)
//
//  Funciona como uma "chave" guardada no Firestore:
//   • Só quem está com a chave liga o bot no Discord.
//   • Quem está com a chave renova a cada 10 s (validade 30 s).
//   • Se o PC ativo desligar/perder internet, a chave vence e o
//     outro PC pega em até ~30 s.
//   • Quando o PC principal (prioridade menor) volta, ele pede a
//     chave de volta e o reserva entrega, sem os dois ficarem
//     ligados ao mesmo tempo.
// =============================================================
const os = require('os');
const { log, slug } = require('./util');
const { RAIZ } = require('./store');

const VALIDADE = 30_000;
const BATIDA = 10_000;
const SINAL_VIVO = 25_000; // instância conta como viva se mandou sinal nesse tempo

class Failover {
  constructor(db, { nome, prioridade, aoAssumir, aoLiberar }) {
    this.db = db;
    this.nome = nome;
    // "--assumir": prioridade máxima (0) — tira o bot do outro PC e não devolve até ser reiniciado normalmente
    this.assumir = process.argv.includes('--assumir');
    this.prioridade = this.assumir ? 0 : (Number(prioridade) || 1);
    this.id = `${slug(nome, 30)}-${slug(os.hostname(), 30)}`;
    this.host = os.hostname();
    this.aoAssumir = aoAssumir;
    this.aoLiberar = aoLiberar;
    this.lider = false;
    this.ultimoOk = 0;
    this.ocupado = false;
    this.pausaAte = 0; // depois de falhar ao ligar, não disputa a chave por um tempo
    this.ref = db.collection(RAIZ).doc('lider');
    this.refInst = (id) => db.collection(`${RAIZ}_instancias`).doc(id);
  }

  async iniciar() {
    log(`Failover iniciado — id ${this.id}, prioridade ${this.prioridade}`);
    await this.ciclo();
    this.timer = setInterval(() => this.ciclo(), BATIDA);
  }

  async ciclo() {
    if (this.ocupado) return;
    this.ocupado = true;
    try {
      await this.sinal();
      if (this.lider) await this.renovar();
      else await this.tentar();
    } catch (e) {
      log('Failover: erro no ciclo —', e.message);
      // Sem conseguir renovar por muito tempo → solta por segurança
      if (this.lider && Date.now() - this.ultimoOk > VALIDADE - 5_000) {
        log('Failover: sem renovar a chave há muito tempo, desligando o bot neste PC.');
        await this.rebaixar('sem conexão com o Firebase');
      }
    } finally {
      this.ocupado = false;
    }
  }

  sinal() {
    return this.refInst(this.id).set({
      nome: this.nome,
      host: this.host,
      prioridade: this.prioridade,
      papel: this.lider ? 'ativo' : 'reserva',
      ultimoSinal: Date.now(),
    }, { merge: true });
  }

  async tentar() {
    if (Date.now() < this.pausaAte) return;
    const r = await this.db.runTransaction(async (tx) => {
      const s = await tx.get(this.ref);
      const d = s.exists ? s.data() : null;
      const agora = Date.now();
      const livre = !d || !d.expiraEm || d.expiraEm < agora || d.holder === this.id;
      if (livre) {
        tx.set(this.ref, {
          holder: this.id, nome: this.nome, host: this.host, prioridade: this.prioridade,
          expiraEm: agora + VALIDADE, desde: agora, ceder: null,
        });
        return { ok: true, anterior: d };
      }
      // Modo "--assumir": toma a chave na hora (o outro PC percebe e desliga na próxima renovação)
      if (this.assumir) {
        tx.set(this.ref, {
          holder: this.id, nome: this.nome, host: this.host, prioridade: this.prioridade,
          expiraEm: agora + VALIDADE, desde: agora, ceder: null,
        });
        return { ok: true, anterior: d, tomou: true };
      }
      // Tenho prioridade maior que o ativo? Peço a chave de volta.
      if (this.prioridade < (d.prioridade ?? 99) && d.ceder !== this.id) {
        tx.update(this.ref, { ceder: this.id });
      }
      return { ok: false };
    });

    if (!r.ok) return;
    if (r.tomou) {
      // Dá tempo do outro PC notar (ele renova a cada 10 s) e sair do Discord antes de ligarmos
      log('Failover: chave tomada do outro PC — aguardando ele desconectar...');
      await new Promise((res) => setTimeout(res, BATIDA + 3_000));
      await this.ref.update({ expiraEm: Date.now() + VALIDADE });
    }
    this.lider = true;
    this.ultimoOk = Date.now();
    log('Failover: este PC assumiu o bot.');
    try {
      await this.aoAssumir(r.anterior, this);
    } catch (e) {
      log('Failover: falhou ao ligar o bot —', e.message);
      log('Failover: este PC fica 5 min sem disputar o bot (confira o token no .env).');
      this.pausaAte = Date.now() + 5 * 60_000;
      await this.liberar(0);
      this.lider = false;
    }
  }

  async renovar() {
    const r = await this.db.runTransaction(async (tx) => {
      const s = await tx.get(this.ref);
      const d = s.exists ? s.data() : null;
      const agora = Date.now();
      if (!d || d.holder !== this.id) return 'perdeu';
      if (d.ceder && d.ceder !== this.id) {
        const si = await tx.get(this.refInst(d.ceder));
        const vivo = si.exists && agora - (si.data().ultimoSinal || 0) < SINAL_VIVO;
        if (vivo) {
          // Libera com 3 s de folga para este PC desligar antes do outro ligar
          tx.set(this.ref, { holder: null, expiraEm: agora + 3_000, ceder: null, cedidoPara: d.ceder, cedidoPor: this.id });
          return 'cedeu';
        }
        tx.update(this.ref, { ceder: null, expiraEm: agora + VALIDADE });
        return 'ok';
      }
      tx.update(this.ref, { expiraEm: agora + VALIDADE });
      return 'ok';
    });

    if (r === 'ok') { this.ultimoOk = Date.now(); return; }
    await this.rebaixar(r === 'cedeu' ? 'o PC principal voltou' : 'outro PC está com o bot');
  }

  async rebaixar(motivo) {
    if (!this.lider) return;
    this.lider = false;
    log(`Failover: este PC voltou para reserva (${motivo}).`);
    try { await this.aoLiberar(motivo); } catch (e) { log('Erro ao desligar bot:', e.message); }
  }

  async liberar(folgaMs = 0) {
    try {
      await this.db.runTransaction(async (tx) => {
        const s = await tx.get(this.ref);
        if (s.exists && s.data().holder === this.id) {
          tx.set(this.ref, { holder: null, expiraEm: Date.now() + folgaMs, ceder: null, cedidoPor: this.id });
        }
      });
    } catch (e) { log('Failover: erro ao liberar —', e.message); }
  }

  // Desligamento limpo: entrega a chave na hora para o outro PC
  async encerrar() {
    clearInterval(this.timer);
    if (this.lider) {
      await this.rebaixar('PC sendo desligado');
      await this.liberar(2_000);
    }
    try { await this.refInst(this.id).set({ papel: 'offline', ultimoSinal: 0 }, { merge: true }); } catch { /* ok */ }
  }

  async situacao() {
    const [l, insts] = await Promise.all([
      this.ref.get(),
      this.db.collection(`${RAIZ}_instancias`).get(),
    ]);
    return {
      lider: l.exists ? l.data() : null,
      instancias: insts.docs.map((d) => ({ id: d.id, ...d.data() })),
    };
  }
}

module.exports = Failover;
