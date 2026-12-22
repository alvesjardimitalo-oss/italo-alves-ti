// Armazenamento compartilhado entre os dois PCs (Firebase Firestore).
// Como os dois PCs leem e gravam no mesmo lugar, quando um cai o outro
// continua com os mesmos tickets, contadores e IDs de canais.
const path = require('path');
const admin = require('firebase-admin');

const RAIZ = 'discord_infotec';
let db = null;
let cacheCfg = null;

function iniciar() {
  const arq = path.resolve(process.env.FIREBASE_CHAVE || './firebase-chave.json');
  // eslint-disable-next-line import/no-dynamic-require, global-require
  const cred = require(arq);
  admin.initializeApp({ credential: admin.credential.cert(cred) });
  db = admin.firestore();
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

module.exports = { iniciar, getDb, col, getConfig, salvarConfig, proximoNumero, tickets, avaliacoes, RAIZ };
