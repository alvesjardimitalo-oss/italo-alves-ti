// Figurinhas e sons do servidor (pasta midia/, feitos para a marca, sem direitos de terceiros).
// Cada item entra uma vez só: se a equipe apagar no Discord, o bot não põe de volta. Nunca apaga nada.
// Servidor sem impulso aceita 5 figurinhas e 8 sons; quando não há vaga, avisa e segue.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PASTA = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "midia");
export const FIGURINHAS = [
  ['amei', 'Eu amei!', '😍'],
  ['pix', 'Pix feito!', '💸'],
  ['chegou', 'Meu pedido chegou!', '📦'],
  ['quero', 'Eu quero!', '🛍️'],
  ['arrasou', 'Arrasou, mulher!', '💅'],
];
export const SONS = [
  ['boom', 'Boom', '💥'],
  ['corneta', 'Corneta', '📯'],
  ['trombone', 'Deu ruim', '🎺'],
  ['bateria', 'Ba dum tss', '🥁'],
  ['caixa', 'Caiu o Pix', '💰'],
  ['tada', 'Tcharam', '🎉'],
  ['grilo', 'Cri cri', '🦗'],
  ['brilho', 'Brilho', '✨'],
];

export async function instalarMidia(guild, feitos = []) {
  const r = { novos: [], semVaga: [], erros: [] };
  const lista = new Set(feitos);
  const grupo = async (tipo, itens, existentes, criar) => {
    const nomes = new Set([...existentes.values()].map((x) => x.name));
    for (const item of itens) {
      const [id, nome] = item;
      if (lista.has(`${tipo}:${id}`)) continue;
      try {
        if (!nomes.has(nome)) { await criar(item); r.novos.push(nome); }
        lista.add(`${tipo}:${id}`);
      } catch (e) {
        if ([30039, 30045].includes(e.code)) { r.semVaga.push(nome); continue; }
        r.erros.push(`${nome}: ${e.message}`);
      }
    }
  };
  if (FIGURINHAS.some(([id]) => !lista.has(`fig:${id}`))) {
    await grupo('fig', FIGURINHAS, await guild.stickers.fetch(), ([id, name, tags]) => guild.stickers.create({ file: path.join(PASTA, 'figurinhas', `${id}.png`), name, tags, description: name }));
  }
  if (SONS.some(([id]) => !lista.has(`som:${id}`))) {
    await grupo('som', SONS, await guild.soundboardSounds.fetch(), ([id, name, emojiName]) => guild.soundboardSounds.create({ file: fs.readFileSync(path.join(PASTA, 'sons', `${id}.mp3`)), contentType: 'audio/mpeg', name, emojiName, volume: 0.6 }));
  }
  return { ...r, feitos: [...lista] };
}
