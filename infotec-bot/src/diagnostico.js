const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const C = require('./config');
const { embed } = require('./util');

async function interacao(i) {
  if (i.customId !== 'dg:sintoma' || !i.isStringSelectMenu()) return null;
  const s = C.sintomas.find((x) => x.id === i.values[0]);
  if (!s) return i.reply({ content: 'Sintoma não encontrado.', flags: MessageFlags.Ephemeral });

  const e = embed(C.cores.ok)
    .setTitle(`${s.emoji} ${s.nome} — o que fazer agora`)
    .setDescription(s.dicas.map((d, n) => `**${n + 1}.** ${d}`).join('\n\n'));
  if (s.alerta) e.addFields({ name: '⚠️ Atenção', value: s.alerta });
  e.addFields({ name: 'Não resolveu?', value: 'Abra um ticket que a gente avalia pra você. Atendimento presencial na região ou remoto para todo o Brasil.' });

  return i.reply({
    embeds: [e],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`tk:sintoma:${s.id}`).setStyle(ButtonStyle.Primary).setEmoji('🎫').setLabel('Abrir ticket sobre isso'),
      new ButtonBuilder().setStyle(ButtonStyle.Link).setEmoji('🌐').setLabel('Guia completo no site').setURL(C.site),
    )],
    flags: MessageFlags.Ephemeral,
  });
}

module.exports = { interacao };
