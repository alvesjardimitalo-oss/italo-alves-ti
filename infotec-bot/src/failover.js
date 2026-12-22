// =============================================================
//  REVEZAMENTO entre os dois PCs (trabalho = principal, casa = reserva)
//
//  Uma "chave" no Firestore (discord_infotec/lider) diz quem liga o bot:
//   • quem tem a chave renova a cada 30 s; sem renovar, ela vence em 100 s
//     e o outro PC assume;
//   • quem não consegue renovar sai do Discord ANTES de a chave vencer,
//     mesmo com o Firebase travado (vigia separado, a cada 5 s);
//   • o PC preferido (prioridade menor) pede a chave de volta; o outro sai
//     do Discord primeiro e só depois entrega.
//
//  As horas vêm sempre do relógio do Firebase (readTime), nunca do Windows:
//  com um PC adiantado, a reserva achava que o principal tinha parado.
//  Gravações: ~2.900/dia no principal e ~1.400/dia na reserva (a cota grátis,
//  dividida com o sistema e o bot da Karen, é de 20.000/dia).
// =============================================================
const os = require('os');
const crypto = require('crypto');
const { log, slug, comPrazo } = require('./util');

const RAIZ = 'discord_infotec';
const VALIDADE = 100_000;
const MARGEM = 20_000; // sai do Discord este tempo antes de a chave vencer
const BATIDA_LIDER = 30_000;
const BATIDA_RESERVA = 15_000; // só lê
const SINAL_RESERVA = 60_000;
const VIVO = 150_000;
const PEDIDO_VALE = 60_000;
const VAGA = 45_000; // depois de entregar, a vaga fica guardada para quem pediu
const PRAZO = 15_000; // nenhuma chamada ao Firebase espera mais que isso
const SEM_FIREBASE = 5 * 60_000; // sem resposta por esse tempo → reinicia o programa (conexão nova)
const PAUSAS = [1, 5, 15]; // minutos sem disputar depois de falhar ao ligar

// Usa o maior dos dois relógios: o do sistema continua contando com o PC suspenso.
const marca = () => ({ d: Date.now(), p: performance.now() });
const passou = (m) => Math.max(Date.now() - m.d, performance.now() - m.p);

class Failover {
  constructor(db, { nome, prioridade, aoAssumir, aoLiberar, aoTravar = () => {} }) {
    this.db = db;
    this.nome = nome;
    this.prioridade = Number(prioridade) || 1;
    this.host = os.hostname();
    this.id = `${slug(nome, 30)}-${slug(this.host, 30)}`;
    this.aoAssumir = aoAssumir;
    this.aoLiberar = aoLiberar;
    this.aoTravar = aoTravar;
    this.lider = false;
    this.posse = null; // muda a cada vez que assume: resposta atrasada de uma posse antiga não vale
    this.ultimoOk = marca();
    this.ultimoFirebase = marca();
    this.ultimoErro = null;
    this.proximo = 0;
    this.proximoSinal = 0;
    this.desvio = 0;
    this.falhas = 0;
    this.pausaAte = 0;
    this.ref = db.collection(RAIZ).doc('lider');
    this.refInst = (id) => db.collection(`${RAIZ}_instancias`).doc(id);
  }

  /** Hora do servidor do Firebase. */
  agora() { return Date.now() + this.desvio; }

  hora(snap) {
    const t = snap.readTime.toMillis();
    this.desvio = t - Date.now();
    return t;
  }

  /** Este PC pede o bot e só devolve depois de reiniciado. */
  forcar() { this.prioridade = 0; this.pausaAte = 0; this.proximo = 0; }

  async iniciar() {
    log(`Revezamento iniciado — id ${this.id}, prioridade ${this.prioridade}`);
    await this.tique();
    this.timer = setInterval(() => this.tique(), 5_000);
  }

  async tique() {
    if (this.encerrando) return;
    await this.vigiar();
    if (this.ocupado || performance.now() < this.proximo) return;
    this.ocupado = true;
    this.proximo = performance.now() + (this.lider ? BATIDA_LIDER : BATIDA_RESERVA) - 1_000;
    try {
      if (this.lider) await this.renovar(); else await this.tentar();
      if (!this.lider && performance.now() >= this.proximoSinal) {
        this.proximoSinal = performance.now() + SINAL_RESERVA - 1_000;
        await this.sinal('reserva');
      }
      this.ultimoFirebase = marca();
      if (this.ultimoErro) log('Revezamento: o Firebase voltou a responder.');
      this.ultimoErro = null;
    } catch (e) {
      if (this.ultimoErro !== e.message) log('Revezamento: falha no Firebase —', e.message);
      this.ultimoErro = e.message;
      this.proximo = performance.now() + 5_000; // tenta de novo logo
    } finally {
      this.ocupado = false;
    }
  }

  // Não depende da resposta do Firebase: se ele travar, o bot sai do Discord mesmo assim.
  async vigiar() {
    if (this.lider && passou(this.ultimoOk) > VALIDADE - MARGEM) {
      log('Revezamento: não consigo renovar a chave; saindo do Discord para não ficar em dobro.');
      await this.rebaixar('sem conexão com o Firebase', true);
    }
    if (passou(this.ultimoFirebase) > SEM_FIREBASE) {
      this.ultimoFirebase = marca();
      log('Revezamento: 5 min sem o Firebase; reiniciando o programa.');
      this.aoTravar();
    }
  }

  sinal(papel) {
    return comPrazo(this.refInst(this.id).set({
      nome: this.nome, host: this.host, prioridade: this.prioridade, papel, ultimoSinal: this.agora(),
    }, { merge: true }), PRAZO);
  }

  async tentar() {
    if (performance.now() < this.pausaAte) return;
    const avaliar = (snap) => {
      const agora = this.hora(snap);
      const d = snap.exists ? snap.data() : null;
      const reservado = d?.reservadoPara && d.reservadoPara !== this.id && agora < (d.reservadoAte || 0);
      // A trava de porta garante um só bot por PC: chave com o meu id é de antes de eu reiniciar.
      const livre = !d || !d.holder || d.holder === this.id || !d.expiraEm || d.expiraEm < agora;
      const pedir = d?.holder && !livre && this.prioridade < (d.prioridade ?? 99)
        && !(d.pedido?.id === this.id && agora - d.pedido.em < PEDIDO_VALE / 2);
      return { agora, d, pode: livre && !reservado, pedir };
    };
    const olhada = avaliar(await comPrazo(this.ref.get(), PRAZO));
    if (!olhada.pode && !olhada.pedir) return;

    const inicio = marca();
    const posse = crypto.randomUUID();
    const r = await comPrazo(this.db.runTransaction(async (tx) => {
      const { agora, d, pode, pedir } = avaliar(await tx.get(this.ref));
      if (pode) {
        tx.set(this.ref, {
          holder: this.id, posse, nome: this.nome, host: this.host, prioridade: this.prioridade,
          vistoEm: agora, expiraEm: agora + VALIDADE, desde: agora,
        });
        return { ok: true, anterior: d };
      }
      if (pedir) tx.update(this.ref, { pedido: { id: this.id, em: agora } });
      return { ok: false };
    }), PRAZO);
    if (!r.ok || this.encerrando) return;

    this.lider = true;
    this.posse = posse;
    this.ultimoOk = inicio;
    this.proximo = performance.now() + BATIDA_LIDER - 1_000;
    log('Revezamento: este PC assumiu o bot.');
    this.sinal('ativo').catch(() => {});
    // Liga em paralelo: a chave continua sendo renovada enquanto o Discord conecta.
    const vale = () => this.lider && this.posse === posse;
    this.ligando = Promise.resolve().then(() => this.aoAssumir(r.anterior, this, vale))
      .then(() => { this.falhas = 0; })
      .catch((e) => this.falhouAoLigar(e, posse));
  }

  async falhouAoLigar(e, posse) {
    if (!this.lider || this.posse !== posse) return;
    const min = PAUSAS[Math.min(this.falhas++, PAUSAS.length - 1)];
    log('Revezamento: falhou ao ligar o bot —', e.message);
    log(`Revezamento: este PC fica ${min} min sem disputar o bot (confira o token e o servidor no .env).`);
    this.pausaAte = performance.now() + min * 60_000;
    await this.rebaixar('falha ao ligar', true);
    await this.liberar(posse);
  }

  async renovar() {
    const inicio = marca();
    const { posse } = this;
    const r = await comPrazo(this.db.runTransaction(async (tx) => {
      const snap = await tx.get(this.ref);
      const agora = this.hora(snap);
      const d = snap.exists ? snap.data() : null;
      if (!d || d.posse !== posse) return { perdeu: true };
      tx.update(this.ref, { vistoEm: agora, expiraEm: agora + VALIDADE, prioridade: this.prioridade });
      const p = d.pedido;
      return { pedido: p?.id && p.id !== this.id && agora - p.em < PEDIDO_VALE ? p.id : null };
    }), PRAZO);
    if (!this.lider || this.posse !== posse) return;
    if (r.perdeu) { await this.rebaixar('outro PC está com o bot', true); return; }
    this.ultimoOk = inicio;
    if (r.pedido) {
      await this.rebaixar('o PC preferido voltou');
      await this.liberar(posse, r.pedido);
    }
  }

  async rebaixar(motivo, rapido = false) {
    if (!this.lider) return;
    this.lider = false;
    log(`Revezamento: este PC voltou para reserva (${motivo}).`);
    try { await comPrazo(this.aoLiberar(motivo, rapido), 10_000); } catch (e) { log('Erro ao desligar o bot:', e.message); }
    this.proximoSinal = 0;
  }

  /** Devolve a chave (só se ainda for a desta posse). */
  async liberar(posse, reservarPara = null) {
    try {
      await comPrazo(this.db.runTransaction(async (tx) => {
        const s = await tx.get(this.ref);
        if (!s.exists || s.data().posse !== posse) return;
        tx.update(this.ref, {
          holder: null, posse: null, expiraEm: 0, pedido: null, cedidoPor: this.id,
          reservadoPara: reservarPara, reservadoAte: reservarPara ? this.hora(s) + VAGA : 0,
        });
      }), PRAZO);
    } catch (e) { log('Revezamento: não consegui devolver a chave (ela vence sozinha) —', e.message); }
  }

  // Desligamento limpo: entrega a chave na hora para o outro PC
  async encerrar() {
    this.encerrando = true;
    clearInterval(this.timer);
    const { posse, lider } = this;
    if (lider) { await this.rebaixar('PC sendo desligado'); await this.liberar(posse); }
    await this.refInst(this.id).set({ papel: 'offline', ultimoSinal: 0 }, { merge: true }).catch(() => {});
  }

  /** Para o /status: quem está com o bot e quais PCs estão vivos. */
  async situacao() {
    const [l, insts] = await comPrazo(Promise.all([this.ref.get(), this.db.collection(`${RAIZ}_instancias`).get()]), PRAZO);
    const agora = this.hora(l);
    const lider = l.exists ? l.data() : null;
    const ativo = lider?.expiraEm > agora ? lider.holder : null;
    return {
      lider,
      instancias: insts.docs.map((d) => ({ id: d.id, ...d.data() })).map((x) => ({
        ...x, ativo: x.id === ativo, vivo: x.id === ativo || agora - (x.ultimoSinal || 0) < VIVO,
      })),
    };
  }
}

module.exports = Failover;
