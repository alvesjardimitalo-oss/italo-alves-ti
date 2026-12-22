const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { instalarMidia, FIGURINHAS, SONS, PASTA } = require('../src/midia');

const falso = (limite = 99) => {
  const g = { stickers: [], soundboardSounds: [] };
  const m = (k) => ({ fetch: async () => new Map(g[k].map((x, i) => [i, x])), create: async (x) => { if (g[k].length >= limite) throw Object.assign(new Error('cheio'), { code: 30039 }); g[k].push(x); } });
  return { g, guild: { stickers: m('stickers'), soundboardSounds: m('soundboardSounds') } };
};

test('figurinhas e sons: arquivos existem e cabem no limite do Discord', () => {
  assert.equal(FIGURINHAS.length, 5); assert.equal(SONS.length, 8);
  for (const [id, n] of FIGURINHAS) { const b = fs.readFileSync(`${PASTA}/figurinhas/${id}.png`); assert.ok(b.length <= 512e3 && b.readUInt32BE(16) === 320 && b.readUInt32BE(20) === 320); assert.ok(n.length <= 30); }
  for (const [id, n] of SONS) { assert.ok(fs.statSync(`${PASTA}/sons/${id}.mp3`).size <= 512e3); assert.ok(n.length >= 2 && n.length <= 32); }
});

test('entra uma vez, não repõe o que foi apagado e respeita a falta de vaga', async () => {
  const a = falso(); let r = await instalarMidia(a.guild); assert.equal(r.novos.length, 13);
  a.g.stickers.pop(); r = await instalarMidia(a.guild, r.feitos); assert.equal(r.novos.length, 0); assert.equal(a.g.stickers.length, 4);
  const c = falso(3); r = await instalarMidia(c.guild); assert.equal(r.novos.length, 6); assert.equal(r.semVaga.length, 7);
});
