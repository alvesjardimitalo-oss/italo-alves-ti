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

async function gerarTranscricao(canal, ticket) {
  guildAtual = canal.guild;
  const msgs = (await buscarTodas(canal)).filter((m) => !m.system);
  const linhas = msgs.map((m) => {
    const anexos = [...m.attachments.values()].map((a) => (
      /\.(png|jpe?g|gif|webp)$/i.test(a.name || '')
        ? `<a href="${e(a.url)}" target="_blank"><img src="${e(a.url)}" alt="${e(a.name)}"></a>`
        : `<a class="anexo" href="${e(a.url)}" target="_blank">📎 ${e(a.name)}</a>`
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

  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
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
}

module.exports = { gerarTranscricao };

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

function zipar(nome, conteudo) {
  const dados = Buffer.from(conteudo, 'utf8');
  const comp = zlib.deflateRawSync(dados);
  const nomeBuf = Buffer.from(nome, 'utf8');
  const crc = crc32(dados);
  const d = new Date();
  const hora = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const data = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
  local.writeUInt16LE(8, 8); local.writeUInt16LE(hora, 10); local.writeUInt16LE(data, 12);
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(dados.length, 22);
  local.writeUInt16LE(nomeBuf.length, 26); local.writeUInt16LE(0, 28);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10); central.writeUInt16LE(hora, 12);
  central.writeUInt16LE(data, 14); central.writeUInt32LE(crc, 16); central.writeUInt32LE(comp.length, 20);
  central.writeUInt32LE(dados.length, 24); central.writeUInt16LE(nomeBuf.length, 28);
  central.writeUInt32LE(0, 42);

  const inicioCentral = local.length + nomeBuf.length + comp.length;
  const tamCentral = central.length + nomeBuf.length;
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(1, 8); fim.writeUInt16LE(1, 10);
  fim.writeUInt32LE(tamCentral, 12); fim.writeUInt32LE(inicioCentral, 16);

  return Buffer.concat([local, nomeBuf, comp, central, nomeBuf, fim]);
}

module.exports.zipar = zipar;
