// Gera um HTML bonito com toda a conversa do ticket (enviado ao cliente e aos logs)
const C = require('./config');
const { escapeHtml: e } = require('./util');

async function buscarTodas(canal, max = 3000) {
  const todas = [];
  let antes;
  while (todas.length < max) {
    const lote = await canal.messages.fetch({ limit: 100, before: antes });
    if (!lote.size) break;
    todas.push(...lote.values());
    antes = lote.last().id;
    if (lote.size < 100) break;
  }
  return todas.reverse();
}

let guildAtual = null;
function resolver(txt) {
  const g = guildAtual;
  return String(txt ?? '')
    .replace(/<@!?(\d+)>/g, (_, id) => `@${g?.members.cache.get(id)?.displayName || g?.client.users.cache.get(id)?.username || 'usuário'}`)
    .replace(/<@&(\d+)>/g, (_, id) => `@${g?.roles.cache.get(id)?.name || 'cargo'}`)
    .replace(/<#(\d+)>/g, (_, id) => `#${g?.channels.cache.get(id)?.name || 'canal'}`)
    .replace(/<t:(\d+)(?::\w)?>/g, (_, n) => new Date(Number(n) * 1000).toLocaleString('pt-BR'));
}

function conteudo(txt) {
  return e(resolver(txt))
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\*(.+?)\*/g, '<i>$1</i>')
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank">$1</a>')
    .replace(/\n/g, '<br>');
}

const MAX_ARQUIVO = 9 * 1024 * 1024; // o Discord aceita até 10 MB por arquivo do bot
const ehFoto = (nome) => /\.(png|jpe?g|gif|webp)$/i.test(nome || '');

// Baixa as fotos e arquivos: o link do Discord expira e some junto com o canal.
async function baixarAnexos(msgs) {
  const salvos = new Map(); const faltaram = [];
  const lista = msgs.flatMap((m) => [...m.attachments.values()]);
  let n = 0;
  const um = async (a) => {
    const nome = `anexos/${String(++n).padStart(3, '0')}-${String(a.name || 'arquivo').replace(/[^\w.-]+/g, '_').slice(-60)}`;
    if (a.size > MAX_ARQUIVO) { faltaram.push(`${a.name} (grande demais)`); return; }
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      try {
        const r = await fetch(a.url, { signal: AbortSignal.timeout(30_000) });
        if (!r.ok) throw new Error(String(r.status));
        salvos.set(a.id, { nome, dados: Buffer.from(await r.arrayBuffer()) });
        return;
      } catch { /* tenta de novo */ }
    }
    faltaram.push(a.name || 'arquivo');
  };
  for (let i = 0; i < lista.length; i += 4) await Promise.all(lista.slice(i, i + 4).map(um));
  return { salvos, faltaram };
}

/** Devolve { html, anexos: [{ nome, dados }], faltaram: [nomes] }. */
async function gerarTranscricao(canal, ticket) {
  guildAtual = canal.guild;
  const msgs = (await buscarTodas(canal)).filter((m) => !m.system);
  const { salvos, faltaram } = await baixarAnexos(msgs);
  const link = (a) => e(salvos.get(a.id)?.nome || a.url);
  const linhas = msgs.map((m) => {
    const anexos = [...m.attachments.values()].map((a) => (
      ehFoto(a.name)
        ? `<a href="${link(a)}" target="_blank"><img src="${link(a)}" alt="${e(a.name)}"></a>`
        : `<a class="anexo" href="${link(a)}" target="_blank">📎 ${e(a.name)}</a>`
    )).join('');
    const embeds = m.embeds.map((em) => `
      <div class="embed">
        ${em.title ? `<div class="et">${e(resolver(em.title))}</div>` : ''}
        ${em.description ? `<div>${conteudo(em.description)}</div>` : ''}
        ${(em.fields || []).map((f) => `<div class="ef"><b>${e(resolver(f.name))}</b><br>${conteudo(f.value)}</div>`).join('')}
      </div>`).join('');
    return `
      <div class="msg ${m.author.bot ? 'bot' : ''}">
        <img class="av" src="${e(m.author.displayAvatarURL({ size: 64 }))}">
        <div class="corpo">
          <div class="topo"><span class="nome">${e(m.member?.displayName || m.author.username)}</span>
          ${m.author.bot ? '<span class="tag">BOT</span>' : ''}
          <span class="hora">${m.createdAt.toLocaleString('pt-BR')}</span></div>
          ${m.content ? `<div class="txt">${conteudo(m.content)}</div>` : ''}
          ${embeds}${anexos ? `<div class="anexos">${anexos}</div>` : ''}
        </div>
      </div>`;
  }).join('');

  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ticket #${e(ticket.numero)} — ${e(C.marca)}</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#070b14;color:#e5e7eb;font-family:Segoe UI,Roboto,Arial,sans-serif}
header{padding:24px;background:linear-gradient(135deg,#0f1a33,#070b14);border-bottom:1px solid #1e293b}
header h1{margin:0 0 6px;font-size:22px;color:#fff}header p{margin:2px 0;color:#94a3b8;font-size:14px}
main{max-width:900px;margin:0 auto;padding:16px}
.msg{display:flex;gap:12px;padding:10px 8px;border-radius:8px}.msg:hover{background:#0f172a}
.av{width:40px;height:40px;border-radius:50%}.corpo{flex:1;min-width:0}
.nome{font-weight:600;color:#fff}.hora{color:#64748b;font-size:12px;margin-left:8px}
.tag{background:#2f7cf6;color:#fff;font-size:10px;padding:1px 5px;border-radius:4px;margin-left:6px}
.txt{margin-top:2px;line-height:1.45;word-wrap:break-word}a{color:#60a5fa}
.embed{border-left:4px solid #2f7cf6;background:#0f172a;padding:10px 12px;border-radius:4px;margin-top:6px}
.et{font-weight:700;color:#fff;margin-bottom:4px}.ef{margin-top:6px}
.anexos img{max-width:320px;max-height:240px;border-radius:6px;margin-top:6px;display:block}
.anexo{display:inline-block;margin-top:6px}
footer{text-align:center;color:#475569;font-size:12px;padding:24px}
</style></head><body>
<header>
  <h1>🎫 Ticket #${e(ticket.numero)} — ${e(ticket.servicoNome || '')}</h1>
  <p>Cliente: ${e(ticket.autorTag || '')} • Responsável: ${e(ticket.responsavelTag || '—')}</p>
  <p>Aberto em ${new Date(ticket.criadoEm).toLocaleString('pt-BR')} • Fechado em ${new Date().toLocaleString('pt-BR')} • ${msgs.length} mensagens</p>
</header>
<main>${linhas}</main>
<footer>${e(C.marca)} • ${e(C.site)} • WhatsApp ${e(C.whatsappTexto)}</footer>
</body></html>`;
  return { html, anexos: [...salvos.values()], faltaram };
}

// ---------- ZIP simples (sem bibliotecas) ----------
// O Discord abre .html como texto na conversa; dentro de um .zip ele
// aparece só como arquivo para baixar.
const zlib = require('zlib');

const TABELA = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = TABELA[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** arquivos: [{ nome, dados: Buffer }] */
function zipar(arquivos) {
  const d = new Date();
  const hora = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const data = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const corpo = []; const indice = []; let pos = 0;
  for (const { nome, dados } of arquivos) {
    const nomeBuf = Buffer.from(nome, 'utf8');
    const comp = zlib.deflateRawSync(dados);
    const comum = Buffer.alloc(26); // igual no cabeçalho local e no índice
    comum.writeUInt16LE(20, 0); comum.writeUInt16LE(0x0800, 2); comum.writeUInt16LE(8, 4);
    comum.writeUInt16LE(hora, 6); comum.writeUInt16LE(data, 8); comum.writeUInt32LE(crc32(dados), 10);
    comum.writeUInt32LE(comp.length, 14); comum.writeUInt32LE(dados.length, 18); comum.writeUInt16LE(nomeBuf.length, 22);
    corpo.push(Buffer.from([0x50, 0x4b, 3, 4]), comum, nomeBuf, comp);
    const fimIndice = Buffer.alloc(14); fimIndice.writeUInt32LE(pos, 10);
    indice.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), comum, fimIndice, nomeBuf);
    pos += 30 + nomeBuf.length + comp.length;
  }
  const ind = Buffer.concat(indice);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(arquivos.length, 8); fim.writeUInt16LE(arquivos.length, 10);
  fim.writeUInt32LE(ind.length, 12); fim.writeUInt32LE(pos, 16);
  return Buffer.concat([...corpo, ind, fim]);
}

/** Conversa + anexos em um ou mais .zip que cabem no Discord. */
function empacotar(numero, { html, anexos }) {
  const partes = [[{ nome: `ticket-${numero}.html`, dados: Buffer.from(html, 'utf8') }]];
  let tam = 0;
  for (const a of anexos) {
    if (tam + a.dados.length > MAX_ARQUIVO - 512 * 1024 && partes.at(-1).length) { partes.push([]); tam = 0; }
    partes.at(-1).push(a); tam += a.dados.length;
  }
  return partes.map((p, i) => ({ nome: `ticket-${numero}${i ? `-parte${i + 1}` : ''}.zip`, dados: zipar(p) }));
}

module.exports = { gerarTranscricao, zipar, empacotar };
