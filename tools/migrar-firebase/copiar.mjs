// Copia do projeto high-os para o projeto próprio tudo que é da Ítalo InfoTec e da Karen:
// a área ti/ (sistema e sites) e as coleções dos bots do Discord (ex.: discord_infotec...).
// Regra: copia TODAS as coleções da raiz, menos as do High OS (users, hos, highos).
// Antes de copiar, "conferir" mostra a lista para você revisar.
//
//   node copiar.mjs conferir   → só conta os documentos na origem (não grava nada)
//   node copiar.mjs copiar     → copia as coleções listadas para o destino (não apaga nada na origem)
//   node copiar.mjs comparar   → confere documento a documento se o destino ficou igual à origem
//   node copiar.mjs faltantes  → copia só o que ainda não existe no destino (pedidos que chegaram
//                                durante a troca), sem tocar no que já foi alterado no projeto novo
//
// Chaves de serviço (Firebase Console › Configurações do projeto › Contas de serviço › Gerar nova chave privada):
//   origem.json  → projeto high-os
//   destino.json → projeto novo
// As duas ficam nesta pasta e estão no .gitignore. Apague-as depois da migração.
import { readFileSync, existsSync } from 'node:fs';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const modo = process.argv[2] || 'conferir';
if (!['conferir', 'copiar', 'comparar', 'faltantes'].includes(modo)) {
  console.error('Use: node copiar.mjs conferir | copiar | comparar | faltantes');
  process.exit(1);
}

const chave = (nome) => {
  const arquivo = new URL('./' + nome, import.meta.url);
  if (!existsSync(arquivo)) { console.error(`Falta o arquivo ${nome} nesta pasta (veja MIGRAR-FIREBASE.md).`); process.exit(1); }
  return JSON.parse(readFileSync(arquivo, 'utf8'));
};

const chaveOrigem = chave('origem.json');
const origem = getFirestore(initializeApp({ credential: cert(chaveOrigem) }, 'origem'));
let destino = null;
if (modo !== 'conferir') {
  const chaveDestino = chave('destino.json');
  if (chaveDestino.project_id === chaveOrigem.project_id) {
    console.error('origem.json e destino.json são do MESMO projeto. Nada foi feito.');
    process.exit(1);
  }
  destino = getFirestore(initializeApp({ credential: cert(chaveDestino) }, 'destino'));
  console.log(`Origem: ${chaveOrigem.project_id}  →  Destino: ${chaveDestino.project_id}`);
} else {
  console.log(`Origem: ${chaveOrigem.project_id}`);
}

/** Percorre as coleções inteiras: documentos e subcoleções, inclusive documentos "vazios" que só têm subcoleções. */
async function* percorrer(colecoes) {
  for (const col of colecoes) {
    const refs = await col.listDocuments();
    for (const ref of refs) {
      const snap = await ref.get();
      yield { ref, snap };
      yield* percorrer(await ref.listCollections());
    }
  }
}

// Coleções da raiz que pertencem ao High OS (painel do Ilegal) e ficam no projeto high-os.
const DO_HIGH_OS = new Set(['users', 'hos', 'highos']);
const todasRaiz = (await origem.listCollections()).map((c) => c.id).sort();
const colecoes = todasRaiz.filter((id) => !DO_HIGH_OS.has(id));
console.log('Ficam no High OS: ' + (todasRaiz.filter((id) => DO_HIGH_OS.has(id)).join(', ') || '(nenhuma)'));
console.log('Serão copiadas:   ' + (colecoes.join(', ') || '(nenhuma)'));
if (!colecoes.includes('ti')) { console.error('A coleção ti não foi encontrada na origem. Confira se origem.json é do projeto high-os.'); process.exit(1); }
const contagem = {};
let total = 0, gravados = 0, diferentes = 0, faltando = 0;
let lote = destino ? destino.batch() : null, noLote = 0;

const igual = (a, b) => JSON.stringify(ordenar(a)) === JSON.stringify(ordenar(b));
function ordenar(v) {
  if (v && typeof v.toMillis === 'function') return { _t: v.toMillis() };
  if (v && typeof v.path === 'string' && typeof v.firestore === 'object') return { _ref: v.path };
  if (Array.isArray(v)) return v.map(ordenar);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, ordenar(v[k])]));
  return v;
}
/** Referências a documentos (DocumentReference) precisam apontar para o projeto novo. */
function trocarRefs(v) {
  if (v && typeof v.path === 'string' && typeof v.firestore === 'object') return destino.doc(v.path);
  if (Array.isArray(v)) return v.map(trocarRefs);
  if (v && typeof v === 'object' && v.constructor === Object) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trocarRefs(x)]));
  return v;
}

for await (const { ref, snap } of percorrer(colecoes.map((id) => origem.collection(id)))) {
  if (!snap.exists) continue; // documento só com subcoleções: as subcoleções são copiadas mesmo assim
  const raizDoc = ref.path.split('/')[0];
  contagem[raizDoc] = (contagem[raizDoc] || 0) + 1;
  total++;
  if (modo === 'copiar') {
    lote.set(destino.doc(ref.path), trocarRefs(snap.data()));
    noLote++; gravados++;
    if (noLote >= 400) { await lote.commit(); lote = destino.batch(); noLote = 0; process.stdout.write(`\r${gravados} documentos copiados…`); }
  } else if (modo === 'faltantes') {
    if (!(await destino.doc(ref.path).get()).exists) {
      lote.set(destino.doc(ref.path), trocarRefs(snap.data())); noLote++; gravados++;
      console.log('COPIADO', ref.path);
      if (noLote >= 400) { await lote.commit(); lote = destino.batch(); noLote = 0; }
    }
  } else if (modo === 'comparar') {
    const outro = await destino.doc(ref.path).get();
    if (!outro.exists) { faltando++; console.log('FALTA  ', ref.path); }
    else if (!igual(snap.data(), outro.data())) { diferentes++; console.log('DIFERE ', ref.path); }
  }
}
if ((modo === 'copiar' || modo === 'faltantes') && noLote) await lote.commit();

console.log('');
if (modo === 'conferir') console.log(`${total} documentos a copiar: ` + Object.entries(contagem).map(([c, n]) => `${c} ${n}`).join(' · '));
if (modo === 'copiar') console.log(`Pronto: ${gravados} documentos copiados. Rode "node copiar.mjs comparar" para conferir.`);
if (modo === 'faltantes') console.log(`${gravados} documento(s) que faltavam foram copiados.`);
if (modo === 'comparar') {
  console.log(`${total} documentos conferidos · ${faltando} faltando · ${diferentes} diferentes.`);
  if (faltando || diferentes) process.exit(2);
  console.log('Destino igual à origem.');
}
