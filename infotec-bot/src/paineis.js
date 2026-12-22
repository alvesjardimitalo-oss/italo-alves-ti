// Mensagens fixas que o /setup publica (e atualiza) nos canais.
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
} = require('discord.js');
const C = require('./config');
const { embed, linkWhats } = require('./util');

const btnLink = (label, url, emoji) => {
  const b = new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setURL(url);
  if (emoji) b.setEmoji(emoji);
  return b;
};

function linhaContatos() {
  return new ActionRowBuilder().addComponents(
    btnLink('Site', C.site, '🌐'),
    btnLink('WhatsApp', linkWhats('Olá! Vim pelo Discord da Ítalo InfoTec.'), '💬'),
    ...C.instagram.map((ig) => btnLink(ig.usuario, ig.url, '📸')),
  );
}

function boasVindas() {
  return {
    embeds: [embed(C.cores.escura)
      .setTitle(`👋 Bem-vindo(a) à ${C.marca}!`)
      .setDescription([
        `**${C.slogan}.**`,
        '',
        '💻 Assistência técnica presencial em **Frei Inocêncio/MG e região**',
        '🌎 Suporte remoto para **todo o Brasil**',
        '🕐 Atendimento **24 horas**',
        '',
        '**Por onde começar?**',
        '🎫 Abra um ticket no canal **🎫・abrir-ticket**',
        '🩺 Faça um diagnóstico rápido em **🩺・diagnostico-rapido**',
        '🔎 Consulte sua ordem de serviço em **🔎・acompanhar-os**',
        '🔊 Quer falar por voz? Entre na call **🕐 Aguardando Atendimento** que a equipe te puxa.',
      ].join('\n'))],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('rl:novidades').setStyle(ButtonStyle.Secondary).setEmoji('🔔').setLabel('Receber novidades e promoções'),
      ),
      linhaContatos(),
    ],
  };
}

function regras() {
  return {
    embeds: [embed(C.cores.principal)
      .setTitle('📜 Regras do servidor')
      .setDescription(C.regras.map((r, n) => `**${n + 1}.** ${r}`).join('\n\n'))],
  };
}

function links() {
  return {
    embeds: [embed(C.cores.principal)
      .setTitle('🌐 Site e contatos')
      .addFields(
        { name: '🌐 Site', value: C.site, inline: true },
        { name: '💬 WhatsApp', value: C.whatsappTexto, inline: true },
        { name: '🕐 Horário', value: '24 horas', inline: true },
        { name: '📸 Instagram', value: C.instagram.map((i) => i.usuario).join(' • '), inline: true },
        { name: '📍 Cidade', value: C.cidade, inline: true },
        { name: '🔎 Acompanhar OS', value: C.paginaOS, inline: false },
      )],
    components: [linhaContatos()],
  };
}

function vitrine(s) {
  return {
    embeds: [embed(C.cores.principal)
      .setTitle(`${s.emoji} ${s.nome}`)
      .setDescription(`${s.descricao}\n\n${(s.itens || []).map((x) => `✅ ${x}`).join('\n')}\n\n💰 *O orçamento é apresentado antes de qualquer serviço.*`)],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`tk:servico:${s.id}`).setStyle(ButtonStyle.Primary).setEmoji('🎫').setLabel('Abrir ticket deste serviço'),
      btnLink('Ver no site', C.site, '🌐'),
    )],
  };
}

function ferramentas() {
  return {
    embeds: [embed(C.cores.roxo)
      .setTitle('🧰 Ferramentas gratuitas')
      .setDescription(`${C.ferramentas.join('\n')}\n\nTudo grátis, direto no site.`)],
    components: [new ActionRowBuilder().addComponents(btnLink('Abrir ferramentas no site', C.site, '🧰'))],
  };
}

function painelTicket() {
  const menu = new StringSelectMenuBuilder()
    .setCustomId('tk:abrir')
    .setPlaceholder('📋 Escolha o assunto do atendimento...')
    .addOptions(C.servicos.map((s) => ({ label: s.nome.slice(0, 100), description: s.curto.slice(0, 100), value: s.id, emoji: s.emoji })));
  return {
    embeds: [embed(C.cores.principal)
      .setTitle('🎫 Central de Atendimento')
      .setDescription([
        'Precisa de ajuda? **Escolha o assunto no menu abaixo**, responda umas perguntinhas e um canal privado só seu será criado com a nossa equipe.',
        '',
        '⚡ Atendimento **24 horas**',
        '📸 No ticket você pode mandar **fotos e prints** do problema',
        '🔊 Se preferir, dá pra **abrir uma call** direto pelo ticket',
        '💰 Orçamento **antes** de qualquer serviço',
      ].join('\n'))],
    components: [new ActionRowBuilder().addComponents(menu)],
  };
}

function painelDiagnostico() {
  const menu = new StringSelectMenuBuilder()
    .setCustomId('dg:sintoma')
    .setPlaceholder('🩺 O que está acontecendo com seu computador?')
    .addOptions(C.sintomas.map((s) => ({ label: s.nome, value: s.id, emoji: s.emoji })));
  return {
    embeds: [embed(C.cores.ok)
      .setTitle('🩺 Diagnóstico rápido')
      .setDescription('Escolha o sintoma e receba **orientações iniciais** na hora (só você vê a resposta).\n\n⚠️ *São dicas iniciais — só uma avaliação técnica confirma o defeito.*')],
    components: [new ActionRowBuilder().addComponents(menu)],
  };
}

function painelOS() {
  return {
    embeds: [embed(C.cores.principal)
      .setTitle('🔎 Acompanhar ordem de serviço')
      .setDescription([
        'Clique em **Consultar OS** e informe o **código** (está no comprovante de entrada, ex: OS000123) e o **telefone** cadastrado.',
        'A resposta aparece só para você.',
        '',
        '🔔 Depois é só tocar em **Receber avisos desta OS aqui** que eu te aviso no privado a cada mudança: orçamento pronto, em manutenção, pronto para retirada...',
      ].join('\n'))],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('os:consultar').setStyle(ButtonStyle.Primary).setEmoji('🔎').setLabel('Consultar OS'),
      btnLink('Acompanhar no site', C.paginaOS, '🌐'),
    )],
  };
}

function avisoAguardando() {
  return {
    embeds: [embed(C.cores.alerta)
      .setTitle('🕐 Sala de espera')
      .setDescription('Entrou aqui? **A equipe já foi avisada automaticamente.**\nAguarde um instante que um técnico vai te puxar para uma call de atendimento.\n\nSe preferir texto, abra um ticket em **🎫・abrir-ticket**.')],
  };
}

function convite(url) {
  return {
    embeds: [embed(C.cores.principal)
      .setTitle('🔗 Convide clientes e amigos')
      .setDescription([
        'Conhece alguém com problema no computador, precisando de um site ou de um sistema? Manda o link! 💙',
        '',
        `**${url}**`,
        '',
        `Ou pelo site: **${C.site.replace(/\/$/, '')}/discord**`,
      ].join('\n'))],
    components: [new ActionRowBuilder().addComponents(
      btnLink('Abrir convite', url, '🔗'),
      btnLink('Página no site', `${C.site.replace(/\/$/, '')}/discord/`, '🌐'),
      btnLink('WhatsApp', linkWhats('Olá! Vim pelo Discord da Ítalo InfoTec.'), '💬'),
    )],
  };
}

module.exports = {
  convite, boasVindas, regras, links, vitrine, ferramentas, painelTicket, painelDiagnostico, painelOS, avisoAguardando, btnLink };
