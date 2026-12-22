// Firestore e Discord de mentira para os testes.
const { Collection } = require('discord.js');

process.env.GUILD_ID = '1';
process.env.INSTANCIA_NOME = 'teste';

/** Um banco dividido por vários "PCs"; pc.travado deixa as chamadas daquele PC penduradas. */
function banco(relogio = () => Date.now()) {
  const docs = new Map();
  const pc = () => {
    const p = { travado: false };
    const porta = () => (p.travado ? new Promise(() => {}) : Promise.resolve());
    const snap = (k) => { const v = structuredClone(docs.get(k)); return { id: k.split('/').pop(), exists: v !== undefined, data: () => v, readTime: { toMillis: relogio } }; };
    const gravar = (k, v, merge) => docs.set(k, structuredClone(merge ? { ...docs.get(k), ...v } : v));
    const ref = (k) => ({
      k, id: k.split('/').pop(),
      async get() { await porta(); return snap(k); },
      async set(v, o) { await porta(); gravar(k, v, o?.merge); },
      async update(v) { await porta(); gravar(k, v, true); },
      async delete() { await porta(); docs.delete(k); },
    });
    const consulta = (c, filtros = []) => ({
      where: (campo, op, v) => consulta(c, [...filtros, [campo, op, v]]),
      limit: () => consulta(c, filtros),
      async get() {
        await porta();
        const l = [...docs.keys()].filter((k) => k.startsWith(`${c}/`) && !k.slice(c.length + 1).includes('/')).map(snap)
          .filter((s) => filtros.every(([f, op, v]) => (op === '==' ? s.data()[f] === v : op === 'in' ? v.includes(s.data()[f]) : op === '>=' ? s.data()[f] >= v : op === '>' ? s.data()[f] > v : s.data()[f] <= v)));
        return { docs: l, empty: !l.length };
      },
    });
    const colecao = (c) => ({ ...consulta(c), doc: (i) => ({ ...ref(`${c}/${i}`), collection: (s) => colecao(`${c}/${i}/${s}`) }) });
    return Object.assign(p, {
      collection: colecao,
      async runTransaction(f) {
        await porta();
        return f({ get: (r) => r.get(), set: (r, v, o) => gravar(r.k, v, o?.merge), update: (r, v) => gravar(r.k, v, true) });
      },
      getAll: (...rs) => Promise.all(rs.map((r) => r.get())),
      batch: () => { const l = []; return { set: (r, v) => l.push([r.k, v]), commit: async () => l.forEach(([k, v]) => gravar(k, v)) }; },
    });
  };
  return { docs, pc };
}

/** Troca o banco do store pelo de mentira. */
function usarBanco(db) {
  const store = require('../src/store');
  store.getDb = () => db;
  store.col = (n) => db.collection(`discord_infotec_${n}`);
  const col = () => store.col('tickets');
  Object.assign(store.tickets, {
    get: async (id) => { const s = await col().doc(id).get(); return s.exists ? { id, ...s.data() } : null; },
    set: (id, d) => col().doc(id).set(d, { merge: true }),
    com: async (c, v) => (await col().where(c, '==', v).get()).docs.map((d) => ({ id: d.id, ...d.data() })),
    abertos: () => store.tickets.com('status', 'aberto'),
    abertosDe: async (u) => (await store.tickets.abertos()).filter((t) => t.autorId === u),
  });
  const cfg = { ids: { aguardando: 'ag', fila: 'fila', cargoEquipe: 'eq', logs: 'logs', pedidosSite: 'ps', catTickets: 'cat' }, mensagens: {} };
  store.getConfig = async () => cfg;
  store.avaliacoes.todas = async () => [];
  store.salvarConfig = async (c) => Object.assign(cfg, c);
  return { store, cfg };
}

function servidor() {
  const enviados = [];
  const canal = (id, extra = {}) => ({
    id, members: new Collection(), toString: () => `<#${id}>`,
    send: async (m) => { const msg = { id: `m${enviados.length}`, canal: id, ...m, edit: async (n) => { Object.assign(msg, n); }, delete: async () => {} }; enviados.push(msg); return msg; },
    messages: { fetch: async (o) => (typeof o === 'string' ? enviados.find((m) => m.id === o) : new Collection()), delete: async () => {} },
    ...extra,
  });
  const cache = new Collection(['fila', 'ag', 'logs', 'ps'].map((c) => [c, canal(c)]));
  const guild = { id: '1', channels: { cache }, roles: { cache: new Collection() }, members: { cache: new Collection() } };
  const client = { channels: { cache }, guilds: { cache: new Collection([['1', guild]]) }, users: { fetch: async (id) => canal(`dm-${id}`), cache: new Collection() } };
  guild.client = client;
  return { guild, client, canal, enviados, em: (id) => enviados.filter((m) => m.canal === id) };
}

const texto = (m) => JSON.stringify([m.content, (m.embeds || []).map((e) => e.toJSON?.() || e)]);
const botoes = (m) => (m.components || []).flatMap((l) => l.toJSON().components).map((b) => b.custom_id || b.url);

module.exports = { banco, usarBanco, servidor, texto, botoes, Collection };
