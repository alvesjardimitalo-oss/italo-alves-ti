// Armazenamento compartilhado entre os dois PCs (Firebase Firestore).
// Como os dois PCs leem e gravam no mesmo lugar, quando um cai o outro
// continua com os mesmos tickets, contadores e IDs de canais.
const path = require('path');
const fs = require('fs');
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { log } = require('./util');

const RAIZ = 'discord_infotec';
let db = null;
let cacheCfg = null;

function iniciar() {
  if (process.env.FIRESTORE_EMULATOR_HOST) initializeApp({ projectId: 'demo-teste' }); // testes
  else {
    const arq = path.resolve(__dirname, '..', process.env.FIREBASE_CHAVE || 'firebase-chave.json');
    initializeApp({ credential: cert(JSON.parse(fs.readFileSync(arq, 'utf8').replace(/^\uFEFF/, ''))) });
  }
  db = getFirestore();
  return db;
}

const getDb = () => db;
const col = (nome) => db.collection(`${RAIZ}_${nome}`);
const docCfg = () => db.collection(RAIZ).doc('config');

async function getConfig(forcar = false) {
  if (!cacheCfg || forcar) {
    const s = await docCfg().get();
    cacheCfg = s.exists ? s.data() : {};
    cacheCfg.ids = cacheCfg.ids || {};
    cacheCfg.mensagens = cacheCfg.mensagens || {};
  }
  return cacheCfg;
}

async function salvarConfig(cfg) {
  await docCfg().set(cfg, { merge: true });
  cacheCfg = cfg;
}

/** Escuta uma consulta e religa sozinha se a conexão cair (o onSnapshot para de vez depois de um erro). */
function escutar(consulta, aoMudar, nome) {
  let parar = null; let timer = null; let fim = false;
  const ligar = () => {
    parar = consulta().onSnapshot(aoMudar, (e) => {
      log(`${nome}: a escuta caiu (${e.message}); religando em 30 s.`);
      if (!fim) timer = setTimeout(ligar, 30_000);
    });
  };
  ligar();
  return () => { fim = true; clearTimeout(timer); parar?.(); };
}

async function proximoNumero() {
  const ref = db.collection(RAIZ).doc('contador');
  return db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const n = (s.exists ? s.data().tickets || 0 : 0) + 1;
    tx.set(ref, { tickets: n }, { merge: true });
    return n;
  });
}

// ---------- Tickets (id do documento = id do canal) ----------
const tickets = {
  ref: (id) => col('tickets').doc(id),
  async get(id) {
    const s = await col('tickets').doc(id).get();
    return s.exists ? { id: s.id, ...s.data() } : null;
  },
  set: (id, dados) => col('tickets').doc(id).set(dados, { merge: true }),
  async abertosDe(userId) {
    const q = await col('tickets').where('autorId', '==', userId).where('status', '==', 'aberto').get();
    return q.docs.map((d) => ({ id: d.id, ...d.data() }));
  },
  async abertos() {
    const q = await col('tickets').where('status', '==', 'aberto').get();
    return q.docs.map((d) => ({ id: d.id, ...d.data() }));
  },
  async com(campo, valor) {
    const q = await col('tickets').where(campo, '==', valor).get();
    return q.docs.map((d) => ({ id: d.id, ...d.data() }));
  },
  async porCall(callId) {
    const q = await col('tickets').where('callId', '==', callId).limit(1).get();
    return q.empty ? null : { id: q.docs[0].id, ...q.docs[0].data() };
  },
  async desde(ms) {
    const q = await col('tickets').where('criadoEm', '>=', ms).get();
    return q.docs.map((d) => ({ id: d.id, ...d.data() }));
  },
  async contar(status) {
    const r = await col('tickets').where('status', '==', status).count().get();
    return r.data().count;
  },
};

const avaliacoes = {
  async get(id) {
    const s = await col('avaliacoes').doc(id).get();
    return s.exists ? s.data() : null;
  },
  set: (id, dados) => col('avaliacoes').doc(id).set(dados),
  async todas() {
    const q = await col('avaliacoes').get();
    return q.docs.map((d) => d.data());
  },
};

module.exports = { iniciar, getDb, col, getConfig, salvarConfig, escutar, proximoNumero, tickets, avaliacoes, RAIZ };
