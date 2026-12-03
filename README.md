# Ítalo InfoTec · sistema da assistência técnica

Este repositório tem **só o sistema** (OS, orçamentos, notas, pagamentos, pedidos do site, consórcios e sacolas da Karen) e o código dos **bots do Discord**.

- **Endereço do sistema:** https://alvesjardimitalo-oss.github.io/italo-alves-ti/sistema.html. O link "área técnica" de italoinfotec.com.br leva para cá.
- **Sites públicos** (italoinfotec.com.br, loja e consórcio da Karen): repositório **`high-os-dev`**. Links que o sistema gera para o cliente (acompanhar OS, campanhas, indicação, loja) usam `SITE_URL` de `assets/js/config.js`.
- **Firebase:** projeto `high-os`, área `ti/...`. Para separar num projeto próprio, siga `MIGRAR-FIREBASE.md`.
- **Validação:** a ação **Validar sistema** roda em todo PR (sintaxe, conversões, login no iPhone, App Check, loja, regras).
- **App Check:** a chave reCAPTCHA atual foi registrada para `italoinfotec.com.br`. Antes de ligar o enforcement, inclua `alvesjardimitalo-oss.github.io` nos domínios da chave, porque o sistema agora abre por esse endereço.

Sistema web para a assistência técnica em informática. Controla:

- clientes;
- ordens de serviço (entrada de equipamento, status e laudo);
- orçamentos;
- notas de serviço (não fiscais);
- pagamentos parciais e recibos;
- catálogo de peças e serviços.

Imprime em **A4** e em **impressora térmica de bobina 80 mm**, com **QR Code PIX** válido no valor do saldo.

- **Hospedagem:** GitHub Pages (HTML, CSS e JS puros, sem build e sem Node).
- **Dados:** Firebase Firestore, no mesmo projeto `high-os`, separados em `ti/base/...`.
- **Login:** conta Google. Só os e-mails autorizados entram.

## Primeira configuração (uma vez só)

1. **Ativar o GitHub Pages:** no repositório, abra *Settings › Pages › Build and deployment*. Escolha *Deploy from a branch*, branch `main` e pasta `/ (root)`. O endereço fica `https://alvesjardimitalo-oss.github.io/italo-alves-ti/`.
2. **Liberar o acesso no Firestore:**
   - abra *Firebase Console › projeto high-os › Firestore Database › Regras*;
   - cole o arquivo inteiro `firestore.rules` do repositório **`high-os`** (ele já traz o bloco de [`firebase/regras-ti.rules`](firebase/regras-ti.rules));
   - clique em **Publicar**.
3. **Domínio autorizado:** em *Authentication › Settings › Authorized domains*, confira se `alvesjardimitalo-oss.github.io` está na lista. Ele já está lá por causa do High OS.
4. Entre no sistema, abra **Configurações** e preencha os dados da empresa e a **chave PIX**.


## Verificações antes de publicar

- Abra um pull request: a ação **Validar sistema** confere a sintaxe do JavaScript e os testes do sistema. O site tem a própria validação no repositório `high-os-dev`.
- Faça um pedido de teste no site (sem `?demo`) e confirme que apareceu em **Pedidos do site**; confira também a abertura da mensagem no WhatsApp.
- Faça login no sistema com o usuário autorizado e confira a recusa para contas não autorizadas. Confirme as regras publicadas no Firebase; o código do repositório sozinho não comprova a regra em produção.
- Teste acompanhamento de OS usando uma OS de teste, o código e o telefone correspondentes.
- Para reduzir spam automatizado, considere ativar Firebase App Check (reCAPTCHA Enterprise) no Console e acompanhar custos/limites de escrita. O anti-spam local não é uma garantia contra bots.
- A página pública não usa ferramenta de métricas de visitas por padrão. Para medir campanhas, configure o Search Console e, se usar Analytics, atualize a política de privacidade e as escolhas de consentimento conforme aplicável.

## Trazer os dados do sistema antigo (WAMP)

1. Copie `tools/exportar_para_firebase.php` para `C:\wamp64\www\italo_alves_ti\`.
2. Abra `http://localhost/italo_alves_ti/exportar_para_firebase.php`. Ele baixa um arquivo `.json`.
3. No sistema novo, abra **Configurações › Importar do sistema antigo** e escolha esse arquivo.
4. Apague o `.php` da pasta do WAMP.

Os números das OS, dos orçamentos e dos recibos continuam de onde pararam.

## Modo demonstração

Abra `…/italo-alves-ti/sistema.html?demo` para testar sem tocar nos dados reais. Nesse modo os dados ficam só no navegador.

## Impressora de bobina (80 mm)

Na janela de impressão:
- escolha a impressora térmica;
- papel **80 mm** (em algumas impressoras aparece como "Roll Paper 80 x 297 mm");
- margens **Nenhuma**;
- escala **100%**;
- desmarque **Cabeçalhos e rodapés**.

O Chrome guarda essas opções para as próximas impressões.

## Estrutura

```
sistema.html            sistema (login + telas)
imprimir.html           impressão A4 / 80 mm
assets/css/app.css      identidade visual (tema escuro e claro)
assets/css/imprimir.css layout dos documentos
assets/js/app.js        rotas, menu, busca global
assets/js/store.js      dados: Firestore ou demo (localStorage)
assets/js/negocio.js    regras (saldo, a receber, busca)
assets/js/views/        telas: painel, clientes, OS, orçamentos, notas, financeiro, catálogo, configurações
assets/js/imprimir.js   documentos: entrada, orçamento, nota de serviço, recibo
assets/js/pix.js        PIX copia e cola (padrão BCB, CRC16)
assets/vendor/qrcode.js gerador de QR Code (MIT, Kazuhiko Arase)
firebase/regras-ti.rules regras de acesso do Firestore
tools/exportar_para_firebase.php  exportação do sistema antigo
tools/migrar-firebase/  cópia de ti/ para um projeto Firebase próprio (MIGRAR-FIREBASE.md)
tools/bots/monitor.py   monitor dos bots (ação "Monitor dos bots do Discord")
karen-bot/              bot do Discord da Karen
```

## Dados no Firestore

```
ti/base/clientes/{id}
ti/base/catalogo/{id}
ti/base/os/{id}            numero, codigo (OS000123), status, defeito, laudo…
ti/base/orcamentos/{id}    itens[], desconto, total, status
ti/base/pagamentos/{id}    numero do recibo, valor, forma, data
ti/base/leads/{id}         pedidos do site (o público só consegue criar)
ti/base/notas/{id}         cópia congelada do orçamento e dos pagamentos, garantia
ti/base/meta/config        dados da empresa e PIX
ti/base/meta/contadores    numeração sequencial (os, orcamento, recibo, nota)
```

## Painel de conversões e métricas com consentimento

O painel está no **Sistema → Conversões do site** (`sistema.html#/conversoes`). Ele mostra:
- Pedidos e conversões de clientes (fonte: `ti/base/leads`, disponíveis independentemente do consentimento de métricas).
- Sessões monitoradas, chats abertos, sintomas, ferramentas e cliques em links do WhatsApp (fonte: `ti/base/metricasSite`, **somente quando o visitante permite a coleta**).
- Evolução por dia, canais de origem agregados, ferramentas, problemas e exportação CSV **sem contato ou dados pessoais**.

### Privacidade
O visitante pode clicar **Permitir** ou **Não permitir**. A preferência é salva no seu próprio navegador e pode ser alterada em **Preferências de métricas**, no rodapé. A coleta não registra nome, telefone, IP, conteúdo de conversa, URL de referência completa nem identificador permanente do visitante. Uma contagem é feita por tipo/categoria em cada sessão de navegador, portanto **não representa pessoas únicas nem visitas totais**. Um clique em WhatsApp não prova envio de mensagem. Em `?demo`, os eventos são gravados apenas no localStorage da demonstração e não no Firestore real.

### Etapa obrigatória para ativar coleta em produção
A nova regra de Firestore em `firebase/regras-ti.rules` deve ser **incorporada ao arquivo COMPLETO de regras do projeto high-os** e publicada no Firebase Console. Não copie apenas o fragmento isolado para substituir as regras existentes. A regra autoriza somente a criação de eventos com cinco campos validados e mantém a leitura restrita ao dono. No sistema publicado, antes da regra, os pedidos reais continuam visíveis no painel; as sessões poderão ficar zeradas.

O Firebase `high-os` é compartilhado. **Não ative enforcement geral do App Check** para o Firestore enquanto o High OS e os demais aplicativos não estiverem preparados. A API pública de métricas não possui limite de escrita imposto pelo Firestore Rules; monitore as cotas e eventuais abusos. Para alto tráfego, prefira mover a coleta para uma função server-side com App Check obrigatório e rate limiting.

Quando a regra for publicada, abra o site, permita métricas, converse com o Alvesinho e confira depois `sistema.html#/conversoes`. No modo demo, utilize `?demo` em ambas as páginas para verificar os eventos sem gravar no Firebase.

## Black Friday da Karen: roleta, carrinho e Pix

- Loja: `/karen/` (catálogo com categorias, busca, filtro por marca e ordenação, e carrinho). Página de cada produto: `/karen/produto/?p=<id>`. Acompanhar pedido: `/karen/pedidos/` (lista os pedidos feitos no aparelho; aceita `?p=<código>`). Ações: `/karen/roleta/` e `/karen/sacola-misteriosa/`. Endereços antigos em `/sacola-misteriosa/` redirecionam.
- **Painel:** a Loja da Karen é uma área separada do menu (Visão geral, Pedidos da loja, Produtos, Cupons e roleta, Sacola Misteriosa, Configurações da loja), em `#/karen/...`. Pedidos com origem `sacola-misteriosa`, `black-friday` e `black-friday-pedido` não aparecem em Pedidos do site, Conversões, Painel nem Divulgação da assistência técnica (`assets/js/loja-comum.js`).
- **Produtos:** cadastrados no painel (coleção `ti/base/produtos`): nome, marca, categoria, descrição, preço cheio, preço Black Friday (menor preço com cupom), estoque, foto, destaque e ordem. Ao salvar, o painel publica `rastreio/loja-catalogo` (sem custo nem dados internos) e as fotos enviadas em `rastreio/kfoto-<id>` (reduzidas no navegador para WebP). Na primeira abertura, os 7 perfumes de `assets/js/perfumes-bf.js` são importados; enquanto não houver catálogo publicado, a loja usa essa lista.
- **Etapas do pedido:** Pix confirmado → Separado → Saiu para entrega / pronto para retirada → Entregue. Cada mudança publica `rastreio/kpedido-<código>` (código, itens, total e datas; sem nome nem telefone), lido em “Meus pedidos”.
- **Cupom:** 1% a 10% (roleta), 1 por compra, aplicado no carrinho sobre o preço cheio. Com 10% o preço fica igual ao preço Black Friday da loja.
- **Compra:** cada frasco é uma **vaga numerada** em `ti/base/vagas-bf/{foto}-{n}` (sem dados pessoais). O carrinho grava as vagas num lote só; as regras do Firebase recusam vaga ocupada, então duas clientes nunca pegam o mesmo frasco (o carrinho tenta outra vaga ou avisa que esgotou). Depois registra o pedido em `leads` (origem `black-friday-pedido`) e mostra o Pix (copia e cola + QR) com **10 minutos** para pagar.
- **Cancelar:** no carrinho a cliente remove itens ou esvazia; na tela do Pix ela pode **cancelar o pedido** (libera as vagas com o segredo da trava — SHA-256 conferido pelas regras —, devolve os perfumes ao carrinho e mantém o cupom). No painel, *Cancelar* tira o pedido da lista, libera as vagas e a cliente vê "Pedido cancelado pela loja"; *Pix recebido* aparece para ela como "Pagamento confirmado!". Cancelados e vencidos ficam ocultos ("Mostrar cancelados e vencidos").
- **Sem pagamento em 10 min:** a vaga vence e pode ser reservada de novo (o frasco volta ao site sozinho), o pedido aparece como cancelado no painel e o cupom fica **perdido**.
- **Estoque no painel = total de frascos à venda.** Vendidos e reservados são descontados automaticamente; a Karen só aumenta o número quando chegar mais produto.
- **Painel › Sacolas Misteriosas:** chave Pix da Karen (configuração da promoção), estoque dos perfumes, pedidos com prazo ao vivo, aviso sonoro de compra nova e botões *Pix recebido* (marca os frascos como vendidos e o cupom como usado), *Cancelar* e *Desfazer*.
- **Regra do Firestore obrigatória:** o bloco `vagas-bf` de `firebase/regras-ti.rules` precisa estar publicado no Console (*Firestore Database › Regras*), junto com os demais blocos da TI, **antes** da regra final `match /{document=**}`. Sem ele, o carrinho mostra "Não foi possível reservar os perfumes" e nenhuma compra é registrada.
- **Consórcio — renovação:** página escondida `/karen/sacola-misteriosa/renovacao/` (noindex, fora do sitemap e dos menus; só pelo link). Grupo (G1 a G5; `?g=G4` já abre marcado), nota de 1 a 5, o que gosta, o que melhorar, sugestões e se renova (sim / talvez / não). Grupos em andamento veem texto de renovação antecipada ("seu consórcio continua normalmente"); G1 e G2 (encerrados), texto de agradecimento. Resposta vai para `leads` (origem `consorcio-renovacao`) e para o WhatsApp da Karen (5533999628147, fixo nos scripts).
- **Consórcio — banco de reserva:** página pública `/karen/consorcio/` (link no rodapé da loja) para quem quer entrar no próximo grupo: parcela desejada (R$ 25/35/50/outro), se já participou, cidade e quem indicou (`?ind=Nome` preenche). Vai para `leads` (origem `consorcio-reserva`) e para o WhatsApp da Karen. Sem cobrança.
- **Painel › Loja da Karen › Grupos do consórcio:** coleção `ti/base/consorcios` (um documento por grupo: código, mensalidade, nº de parcelas, mês de início, dia do vencimento, vagas, prêmio, observações e membros com `pagos` por mês e resgate). Situação automática pelas datas (Formando / Em andamento / Encerrado). Grade de mensalidades clicável (vermelho = vencida sem pagamento), *Todos em dia até o mês passado*, *Lembrar parcela* e *Renovação* no WhatsApp, registro do resgate com cálculo da diferença, *Adicionar quem renovou* e puxar interessados (renovação/reserva) ao adicionar membro. *Cadastrar G1 a G5* traz os grupos atuais com os membros das etiquetas do sistema antigo (G1 e G2 podem estar incompletos). Ao salvar, publica `rastreio/consorcio-grupos` (só código, valores e datas): o formulário de renovação monta a lista de grupos a partir dele e o banco de reserva mostra o próximo grupo em formação e as vagas restantes.
- **Painel › Loja da Karen › Respostas do consórcio:** links com mensagens prontas (renovação por grupo e convite com indicação), indicadores (respostas, quem renova, nota média, banco de reserva e total de vagas), lista de respostas e lista de reservas com *Marcar contatada* e *Entrou no grupo*.
- Limitação: a confirmação do Pix é manual (a Karen confere no banco). Se ela confirmar um Pix depois do prazo e o frasco já tiver sido reservado por outra cliente, o painel avisa.

## Bot do Discord da Karen (`karen-bot/`)

Bot que roda no PC (Windows 11) e leva o consórcio e os pedidos do site para o Discord da Karen, gravando de volta as baixas de parcela e as respostas. Lê e grava pelo Firestore (`ti/base/consorcios`, `ti/base/leads`, `ti/base/botKaren`) com a conta de serviço do projeto high-os, que fica só no `.env` do PC. Instalação e uso: [`karen-bot/LEIA-ME.md`](karen-bot/LEIA-ME.md). O painel mostra em Loja da Karen › Consórcio se o bot está ligado (`botKaren/status`). Vendas continuam no Revendi (sem API pública).
