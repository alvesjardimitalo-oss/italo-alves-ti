// =============================================================
//  CONFIGURAÇÃO GERAL — Bot Discord Ítalo InfoTec
//  Tudo que é texto, cor, serviço e canal fica aqui.
// =============================================================

module.exports = {
  marca: 'Ítalo InfoTec',
  slogan: 'Tecnologia para você e seu negócio',
  site: 'https://italoinfotec.com.br',
  paginaOS: 'https://italoinfotec.com.br/acompanhar.html',
  // Link "Escrever avaliação" do Perfil da Empresa no Google (Google Meu Negócio).
  // Com ele preenchido, quem dá 4 ou 5 estrelas no Discord recebe o convite para avaliar no Google também.
  googleAvaliacao: '',
  cidade: 'Frei Inocêncio/MG',
  whatsapp: '5533998556503',
  whatsappTexto: '(33) 99855-6503',
  instagram: [
    { usuario: '@italoalvesgv', url: 'https://instagram.com/italoalvesgv' },
    { usuario: '@italoalvesti', url: 'https://instagram.com/italoalvesti' },
  ],

  cores: {
    principal: 0x2f7cf6,
    escura: 0x070b14,
    ok: 0x22c55e,
    alerta: 0xf59e0b,
    erro: 0xef4444,
    roxo: 0x8b5cf6,
  },

  // Limites e tempos
  limiteTicketsAbertos: 2,        // por cliente
  inatividadeHoras: 24,           // avisa o cliente depois disso sem mensagens
  fechamentoAutoHoras: 24,        // fecha se continuar sem resposta depois do aviso
  avisoEsperaSegundos: 120,       // repete o aviso de cliente esperando na call
  callTicketVaziaSegundos: 90,    // apaga a call do ticket depois de vazia

  cargos: {
    equipe: { nome: '🛠️ Equipe Técnica', cor: 0x2f7cf6 },
    cliente: { nome: '💻 Cliente', cor: 0x64748b },
    novidades: { nome: '🔔 Novidades', cor: 0xf59e0b },
  },

  // ---------------------------------------------------------
  //  Serviços (mesmos do site). "canal: true" cria um canal
  //  de vitrine em SERVIÇOS. As perguntas viram o formulário
  //  do ticket (máx. 5 por serviço — limite do Discord).
  // ---------------------------------------------------------
  servicos: [
    {
      id: 'manutencao',
      emoji: '💻',
      nome: 'Manutenção e suporte técnico',
      curto: 'Diagnóstico, reparo, limpeza, upgrades e suporte remoto',
      canal: '💻・manutencao-e-suporte',
      descricao:
        'Diagnóstico, reparo, limpeza, upgrades e suporte remoto para computadores e notebooks.\n' +
        'Atendimento **presencial em Frei Inocêncio/MG e região** e **remoto para todo o Brasil**.',
      itens: [
        'Diagnóstico completo do equipamento',
        'Limpeza interna, pasta térmica e thermal pads',
        'Troca e upgrade de SSD/NVMe e memória',
        'Formatação e instalação do Windows 11',
        'Instalação e configuração de programas',
        'Suporte remoto para todo o Brasil',
      ],
      perguntas: [
        { id: 'equipamento', label: 'Qual é o equipamento?', placeholder: 'Ex: Notebook Dell G3, PC gamer, all-in-one...', longo: false, obrigatorio: true },
        { id: 'problema', label: 'O que está acontecendo?', placeholder: 'Descreva o problema, quando começou, se aparece alguma mensagem...', longo: true, obrigatorio: true },
        { id: 'modalidade', label: 'Presencial ou remoto?', placeholder: 'Presencial (Frei Inocêncio e região) ou remoto', longo: false, obrigatorio: false },
        { id: 'whatsapp', label: 'WhatsApp para contato (opcional)', placeholder: '(33) 9 0000-0000', longo: false, obrigatorio: false },
      ],
    },
    {
      id: 'sistemas',
      emoji: '🧩',
      nome: 'Sistemas personalizados',
      curto: 'Gestão, cadastros, painéis, relatórios e agendamentos',
      canal: '🧩・sistemas-personalizados',
      descricao: 'Sistemas sob medida para o seu negócio: gestão, cadastros, painéis, relatórios, agendamentos e processos.',
      itens: ['Controle de clientes, estoque e vendas', 'Painéis e relatórios gerenciais', 'Agendamentos e ordens de serviço', 'Acesso pelo navegador e celular'],
      perguntas: [
        { id: 'tipo', label: 'Que tipo de sistema você precisa?', placeholder: 'Ex: gestão, cadastro de clientes, agendamento...', longo: false, obrigatorio: true },
        { id: 'descricao', label: 'Conte como funciona hoje', placeholder: 'Como você faz hoje, o que quer melhorar, quem vai usar...', longo: true, obrigatorio: true },
        { id: 'prazo', label: 'Tem prazo ou orçamento em mente?', placeholder: 'Opcional', longo: false, obrigatorio: false },
        { id: 'whatsapp', label: 'WhatsApp para contato (opcional)', placeholder: '(33) 9 0000-0000', longo: false, obrigatorio: false },
      ],
    },
    {
      id: 'sites',
      emoji: '🌍',
      nome: 'Sites e páginas profissionais',
      curto: 'Sites, portfólios, vitrines digitais e landing pages',
      canal: '🌍・sites-e-paginas',
      descricao: 'Sites para empresas, portfólios, vitrines digitais, landing pages e páginas de divulgação.',
      itens: ['Site institucional para empresas', 'Portfólio e vitrine de produtos', 'Landing page para campanhas', 'Botão de WhatsApp e integração com Instagram'],
      perguntas: [
        { id: 'tipo', label: 'Que tipo de site?', placeholder: 'Ex: site da empresa, portfólio, landing page...', longo: false, obrigatorio: true },
        { id: 'descricao', label: 'Fale do seu negócio e do objetivo', placeholder: 'O que você vende/faz e o que o site precisa ter', longo: true, obrigatorio: true },
        { id: 'referencia', label: 'Algum site de referência?', placeholder: 'Opcional — cole um link de que você gosta', longo: false, obrigatorio: false },
        { id: 'whatsapp', label: 'WhatsApp para contato (opcional)', placeholder: '(33) 9 0000-0000', longo: false, obrigatorio: false },
      ],
    },
    {
      id: 'automacoes',
      emoji: '⚙️',
      nome: 'Automações e integrações',
      curto: 'Formulários, notificações, relatórios e menos tarefa repetida',
      canal: '⚙️・automacoes',
      descricao: 'Formulários, notificações, relatórios automáticos e ferramentas que reduzem tarefas repetitivas.',
      itens: ['Formulários que caem direto numa planilha ou sistema', 'Avisos automáticos por WhatsApp/e-mail', 'Relatórios gerados sozinhos', 'Integração entre ferramentas'],
      perguntas: [
        { id: 'descricao', label: 'O que você quer automatizar?', placeholder: 'Qual tarefa repetitiva toma seu tempo hoje?', longo: true, obrigatorio: true },
        { id: 'ferramentas', label: 'Quais ferramentas usa hoje?', placeholder: 'Ex: planilha, WhatsApp, Google Forms...', longo: false, obrigatorio: false },
        { id: 'whatsapp', label: 'WhatsApp para contato (opcional)', placeholder: '(33) 9 0000-0000', longo: false, obrigatorio: false },
      ],
    },
    {
      id: 'planos',
      emoji: '🏢',
      nome: 'Planos de suporte para empresas',
      curto: 'Suporte contínuo para os computadores da sua empresa',
      descricao: 'Planos mensais de suporte e manutenção preventiva para empresas.',
      perguntas: [
        { id: 'empresa', label: 'Nome da empresa', placeholder: 'Empresa / ramo', longo: false, obrigatorio: true },
        { id: 'quantidade', label: 'Quantos computadores?', placeholder: 'Ex: 5 PCs e 1 impressora', longo: false, obrigatorio: true },
        { id: 'necessidade', label: 'O que você precisa?', placeholder: 'Suporte, preventiva, rede, backup...', longo: true, obrigatorio: true },
        { id: 'whatsapp', label: 'WhatsApp para contato (opcional)', placeholder: '(33) 9 0000-0000', longo: false, obrigatorio: false },
      ],
    },
    {
      id: 'os',
      emoji: '🔎',
      nome: 'Dúvida sobre minha OS',
      curto: 'Acompanhar ou tirar dúvida de uma ordem de serviço',
      descricao: 'Dúvidas sobre uma ordem de serviço já aberta.',
      perguntas: [
        { id: 'numero', label: 'Número da OS', placeholder: 'Ex: 0123', longo: false, obrigatorio: true },
        { id: 'duvida', label: 'Qual é a sua dúvida?', placeholder: 'Prazo, valor, retirada...', longo: true, obrigatorio: true },
      ],
    },
    {
      id: 'outro',
      emoji: '💬',
      nome: 'Outro assunto / orçamento',
      curto: 'Qualquer outra coisa — a gente te ajuda',
      descricao: 'Outros assuntos e pedidos de orçamento.',
      perguntas: [
        { id: 'assunto', label: 'Assunto', placeholder: 'Resumo em poucas palavras', longo: false, obrigatorio: true },
        { id: 'descricao', label: 'Conte mais', placeholder: 'Detalhes do que você precisa', longo: true, obrigatorio: true },
        { id: 'whatsapp', label: 'WhatsApp para contato (opcional)', placeholder: '(33) 9 0000-0000', longo: false, obrigatorio: false },
      ],
    },
  ],

  ferramentas: [
    '🖥️ **Análise do PC** — veja como está o seu computador',
    '📶 **Teste de internet** — confira a velocidade da conexão',
    '🩺 **Check-up do computador** — lista rápida de verificação',
    '🚀 **Simulador de upgrade** — descubra o que vale a pena trocar',
  ],

  // ---------------------------------------------------------
  //  Guia de sintomas (mesmos do site) — canal 🩺 diagnóstico
  // ---------------------------------------------------------
  sintomas: [
    {
      id: 'lento', emoji: '🐢', nome: 'Computador lento',
      dicas: [
        'Reinicie o computador (não só desligar a tela) e veja se melhora.',
        'Abra o Gerenciador de Tarefas (Ctrl+Shift+Esc) e veja o que está usando CPU, memória ou disco em 100%.',
        'Desative programas que abrem junto com o Windows (aba Inicializar).',
        'Se ainda usa HD comum, a troca por SSD costuma ser o upgrade que mais faz diferença.',
      ],
    },
    {
      id: 'quente', emoji: '🔥', nome: 'Notebook superaquecendo',
      dicas: [
        'Use o notebook em superfície dura e lisa — cama e almofada tampam a ventilação.',
        'Veja se a ventoinha está fazendo barulho alto ou se o ar sai fraco.',
        'Desligamentos sozinhos durante jogos ou tarefas pesadas costumam ser excesso de calor.',
        'Limpeza interna com troca de pasta térmica normalmente resolve — não abra se não tiver experiência.',
      ],
    },
    {
      id: 'semimagem', emoji: '🖥️', nome: 'Liga mas não dá imagem',
      dicas: [
        'Confira se o cabo do monitor está firme e na saída certa (placa de vídeo, se tiver).',
        'Teste outro cabo ou outra entrada do monitor (HDMI / DisplayPort).',
        'Em notebook, tente uma tela externa: se aparecer imagem, o problema pode ser a tela ou o cabo flat.',
        'Bipes ou luzes piscando ao ligar ajudam no diagnóstico — anote o padrão.',
      ],
    },
    {
      id: 'naocarrega', emoji: '🔌', nome: 'Não carrega',
      dicas: [
        'Teste outra tomada e confira se a luz do carregador acende.',
        'Veja se o conector está frouxo, torto ou com mau contato.',
        'Se o carregador esquenta e o notebook não carrega, pode ser a fonte ou o conector interno.',
        'Bateria estufada é perigosa: pare de usar e traga para avaliação.',
      ],
      alerta: 'Bateria estufada pode pegar fogo — não continue usando.',
    },
    {
      id: 'tela', emoji: '💥', nome: 'Tela quebrada',
      dicas: [
        'Evite pressionar a tela para não aumentar a trinca.',
        'Ligue numa tela externa para fazer backup dos seus arquivos.',
        'Anote o modelo exato do notebook (etiqueta embaixo) para o orçamento da tela.',
      ],
    },
    {
      id: 'wifi', emoji: '📶', nome: 'Wi-Fi caindo',
      dicas: [
        'Reinicie o roteador e o computador.',
        'Veja se outros aparelhos também perdem conexão — se sim, o problema é a internet/roteador.',
        'Atualize o driver da placa de rede pelo site do fabricante.',
        'Desative a economia de energia da placa de rede no Gerenciador de Dispositivos.',
      ],
    },
    {
      id: 'telaazul', emoji: '🟦', nome: 'Tela azul',
      dicas: [
        'Anote ou fotografe o código que aparece (ex: MEMORY_MANAGEMENT).',
        'Lembre o que mudou antes: atualização, programa novo ou peça nova.',
        'Tela azul repetida pode ser memória, SSD/HD ou driver — vale um diagnóstico.',
        'Faça backup dos arquivos importantes o quanto antes.',
      ],
    },
    {
      id: 'impressora', emoji: '🖨️', nome: 'Impressora',
      dicas: [
        'Desligue e ligue a impressora e confira cabo/Wi-Fi.',
        'Limpe a fila de impressão (Configurações › Impressoras).',
        'Reinstale o driver pelo site do fabricante.',
        'Manchas e falhas na impressão costumam ser cabeça de impressão ou cartucho.',
      ],
    },
  ],

  regras: [
    '🤝 **Respeito sempre.** Sem ofensas, preconceito ou spam.',
    '🎫 **Atendimento é pelo ticket.** Abra em 🎫・abrir-ticket — assim nada se perde.',
    '🔐 **Não poste senhas nem documentos em canais públicos.** Dados pessoais só dentro do seu ticket.',
    '📸 **Mande prints e fotos** do problema no ticket — ajuda muito no diagnóstico.',
    '💰 **Orçamento antes de qualquer serviço.** Nada é feito sem a sua aprovação.',
    '🤖 **O diagnóstico rápido é orientação inicial.** Só a avaliação técnica confirma o defeito.',
  ],

  // Respostas prontas do /resposta. {cliente} {numero} {whatsapp} {site} são trocados sozinhos.
  respostas: [
    { id: 'aguarde', nome: '⏳ Recebido, já estou vendo', texto: 'Recebido, {cliente}! Já estou verificando e te respondo em instantes. ⏳' },
    { id: 'modelo', nome: '🏷️ Pedir modelo e foto', texto: 'Para eu te ajudar melhor, me manda o **modelo exato** do equipamento (fica numa etiqueta embaixo do notebook ou atrás do gabinete) e, se puder, uma **foto da tela ou do erro**. 📸' },
    { id: 'remoto', nome: '🖥️ Atendimento remoto (AnyDesk)', texto: 'Dá pra resolver **remotamente**! 🙌\n1. Baixe o AnyDesk: https://anydesk.com/pt\n2. Abra e me mande aqui o **número** que aparece na tela.\n3. Quando eu conectar, clique em **Aceitar**.' },
    { id: 'trazer', nome: '📍 Pode trazer o equipamento', texto: 'Pode trazer o equipamento quando for melhor pra você — atendimento **24h** em Frei Inocêncio/MG. Me chama no WhatsApp {whatsapp} antes de vir pra eu te passar o endereço. 🙂' },
    { id: 'backup', nome: '💾 Fazer backup antes', texto: 'Antes do serviço, recomendo fazer **backup** dos seus arquivos importantes (fotos, documentos, conversas). Se precisar, a gente faz isso pra você. 💾' },
    { id: 'orcamento', nome: '📋 Orçamento vai chegar aqui', texto: 'O diagnóstico está pronto e o **orçamento** vai chegar aqui no ticket com os botões para você aprovar ou recusar. Nada é feito sem a sua autorização. ✅' },
    { id: 'peca', nome: '📦 Aguardando peça', texto: 'A peça já foi encomendada. Assim que chegar eu te aviso e o serviço continua. 📦' },
    { id: 'pronto', nome: '🎉 Pronto para retirada', texto: 'Seu equipamento está **pronto para retirada**! 🎉 Combine o melhor horário pelo WhatsApp {whatsapp}.' },
    { id: 'garantia', nome: '🛡️ Garantia de 90 dias', texto: 'O serviço tem **garantia de 90 dias**. Qualquer coisa nesse período, é só abrir um ticket. 🛡️' },
    { id: 'encerrar', nome: '🔒 Resolvido? Pode fechar', texto: 'Conseguimos resolver tudo, {cliente}? Se sim, pode fechar o ticket no botão 🔒 **Fechar** — e depois me conta como foi nas estrelinhas ⭐. Obrigado!' },
    { id: 'semresposta', nome: '👀 Ainda está aí?', texto: '{cliente}, ainda está por aí? Se precisar de mais alguma coisa é só responder aqui. 😉' },
  ],

  presencas: [
    'Atendimento 24h • italoinfotec.com.br',
    'Abra seu ticket em 🎫 abrir-ticket',
    'Suporte remoto para todo o Brasil',
    'Ítalo InfoTec • Frei Inocêncio/MG',
  ],
};
