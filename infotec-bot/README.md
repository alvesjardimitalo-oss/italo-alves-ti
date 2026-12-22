# 🤖 Bot Discord — Ítalo InfoTec

Bot do servidor de atendimento da **Ítalo InfoTec** (italoinfotec.com.br). Ele roda em **dois PCs ao mesmo tempo**: o do trabalho é o principal e o de casa fica de reserva. Se o ativo cair, o outro assume em até ~30 segundos.

---

## ✨ O que ele faz

| Função | Como funciona |
|---|---|
| **/setup monta o servidor** | Cria cargos, categorias, canais, calls e todos os painéis. Pode rodar de novo sem duplicar nada. |
| **Tickets por serviço** | Menu com os serviços do site (manutenção, sistemas, sites, automações, planos para empresas, OS, outro). Cada um tem um formulário próprio e cria um canal privado numerado (#0001...). |
| **Botões no ticket** | ✋ Assumir, 🔊 Abrir call privada do ticket, 💬 WhatsApp, 🔒 Fechar |
| **Transcrição** | Ao fechar, gera um HTML com toda a conversa (fotos incluídas), enviado para 📁 logs e para o privado do cliente |
| **Avaliação ⭐** | O cliente recebe 1 a 5 estrelas no privado, com comentário opcional, que aparece em ⭐・avaliacoes |
| **Fila nas calls** | O cliente entra em 🕐 *Aguardando Atendimento* (não fala nem escreve). A equipe é avisada em 🔔・fila-de-atendimento com botões **Puxar para Atendimento 01/02/03**. O bot move o cliente (e o técnico, se ele estiver em call). As calls de atendimento ficam escondidas dos clientes. |
| **Call do ticket** | Uma call privada só daquele ticket, apagada sozinha quando fica vazia |
| **🩺 Diagnóstico rápido** | Os 8 sintomas do site (lento, superaquecendo, sem imagem, não carrega, tela quebrada, Wi-Fi, tela azul, impressora) com dicas na hora e botão para abrir ticket |
| **🔎 Consulta de OS** | Botão e comando `/os` com **código + telefone** (igual ao acompanhar.html). Mostra status, datas, recado e orçamento. |
| **🔔 Avisos de OS no privado** | Depois de consultar, o cliente toca em *Receber avisos desta OS aqui*. A cada mudança de status no sistema (orçamento pronto, em manutenção, pronto para retirada...) ele recebe no privado e no ticket. |
| **📋 Orçamento no Discord** | Crie o orçamento no sistema e use `/orcamento codigo:OS000123` dentro do ticket. O cliente toca em ✅ Aprovar ou ❌ Recusar e isso **grava no sistema** (orçamento + status da OS + página de acompanhamento). Quando a OS vai para *Aguardando aprovação*, o orçamento chega sozinho no privado de quem está vinculado. |
| **🌐 Pedidos do site** | Tudo que chega pelo "Fale comigo"/Alvesinho (ti/base/leads) aparece em 🌐・pedidos-do-site, com botões *Responder no WhatsApp*, *Marcar em contato* e *Virou cliente* — que atualizam *Pedidos do site* no sistema. Pedidos da loja da Karen ficam de fora. |
| **⏰ Cobrança de resposta** | Ticket sem resposta da equipe em 15 min → aviso na fila. Em 1 hora → alerta vermelho. |
| **💬 Respostas prontas** | `/resposta` com textos prontos (pedir modelo, AnyDesk, pode trazer, backup, pronto para retirada, garantia...). Edite em `src/config.js`. |
| **📊 Relatório semanal** | Toda segunda às 8h em 📊・relatorios: tickets, 1ª resposta média, nota, pedidos do site, OS em aberto e prontas para retirada. `/relatorio` gera na hora. |
| **🧹 Lembrete de preventiva** | 6 meses depois de um ticket de manutenção, o cliente recebe no privado o convite para limpeza e pasta térmica. |
| **Inatividade** | Ticket parado por 24h recebe um aviso; sem resposta em mais 24h, fecha sozinho |
| **Pedidos do site** | Se o site gravar em `discord_infotec_pedidos`, a equipe é avisada na hora em 🌐・pedidos-do-site, com botão para responder no WhatsApp |
| **🔗 Convite** | O `/setup` cria um convite permanente, publica em 🔗・convite e liga o widget do servidor — a página **italoinfotec.com.br/discord** pega o link sozinha. `/convite` mostra o link. |
| **Extras** | Boas-vindas com cargo automático, botão 🔔 Novidades, `/anunciar`, `/estatisticas`, `/fila`, `/status`, `/ticket adicionar/remover/renomear/fechar` |

---

## 🔁 Como funciona o failover entre os dois PCs

```
PC do Trabalho (prioridade 1)  ─┐
                                ├──►  "chave" no Firestore (projeto high-os)
PC de Casa    (prioridade 2)  ─┘      só quem tem a chave liga o bot no Discord
```

- Quem está com a chave renova a cada 10 s. A chave vale 30 s.
- Se o PC ativo desligar, travar ou perder a internet, a chave vence e o outro PC assume. O canal 🤖・status-do-bot avisa: *"⚠️ PC do Trabalho parou de responder — PC de Casa assumiu"*.
- Quando o PC do trabalho volta, ele pede a chave de volta e o de casa entrega. Os dois **nunca** ficam ligados juntos, então nada é respondido em dobro.
- Tickets, contador, avaliações e IDs dos canais ficam no Firestore, então quem assume continua de onde o outro parou.
- O comando `/status` mostra 🟢 o PC ativo, 🟡 o reserva pronto e 🔴 os offline.

> ⏰ Deixe o relógio do Windows sincronizado automaticamente nos dois PCs (Configurações › Hora › *Definir hora automaticamente*).

---

## 🚀 Instalação passo a passo

### 1. Criar o bot no Discord (uma vez só)
1. Acesse https://discord.com/developers/applications › **New Application** › nome: *Ítalo InfoTec*.
2. Aba **Bot** › **Reset Token** › copie o token.
3. Ainda em **Bot**, ligue os *Privileged Gateway Intents* **Server Members** e **Message Content**.
4. Aba **OAuth2 › URL Generator**: marque `bot` e `applications.commands`, e em permissões marque **Administrator**. Abra o link gerado e adicione o bot ao servidor novo da Ítalo InfoTec.
5. No Discord: Configurações › Avançado › **Modo desenvolvedor**. Depois clique com o botão direito no servidor › **Copiar ID** (é o `GUILD_ID`).

### 2. Chave do Firebase (uma vez só)
Firebase Console › projeto **high-os** › ⚙️ Configurações do projeto › **Contas de serviço** › **Gerar nova chave privada**. Renomeie o arquivo para `firebase-chave.json` e coloque na pasta do bot **nos dois PCs**.

> 🔐 Esse arquivo dá acesso total ao Firebase: não envie a ninguém nem suba para o GitHub (o `.gitignore` já bloqueia).

### 3. Em cada PC
1. Instale o **Node.js LTS** (https://nodejs.org).
2. Copie a pasta do bot e rode **`instalar.bat`**.
3. Abra o arquivo `.env` e preencha:

| | PC do Trabalho | PC de Casa (DESKTOP-A2OOR0C) |
|---|---|---|
| `BOT_TOKEN` | mesmo token | mesmo token |
| `GUILD_ID` | mesmo ID | mesmo ID |
| `INSTANCIA_NOME` | `PC do Trabalho` | `PC de Casa` |
| `PRIORIDADE` | `1` | `2` |

4. Rode **`iniciar.bat`** para testar. Se der certo, rode **`iniciar-com-windows.bat`** para o bot ligar sozinho, escondido, toda vez que o PC iniciar (logs em `logs\bot.log`).

### 4. Montar o servidor
No Discord, digite **`/setup`**. Depois dê o cargo **🛠️ Equipe Técnica** para quem atende.

---

## 🗂️ Estrutura criada

```
📌 INÍCIO        👋 boas-vindas · 📜 regras · 📢 avisos · 🌐 site-e-contatos · 🔗 convite
🛠️ SERVIÇOS      💻 manutencao-e-suporte · 🧩 sistemas-personalizados · 🌍 sites-e-paginas · ⚙️ automacoes · 🧰 ferramentas-gratis
🎫 ATENDIMENTO   🎫 abrir-ticket · 🩺 diagnostico-rapido · 🔎 acompanhar-os · ⭐ avaliacoes · 💬 duvidas-gerais
🔊 CALLS         🕐 Aguardando Atendimento · 🎧 Atendimento 01 · 02 · 03
🎟️ TICKETS       (canais e calls dos tickets são criados aqui)
🔒 EQUIPE        💬 equipe · 🔔 fila-de-atendimento · 🌐 pedidos-do-site · 📊 relatorios · 📁 logs-tickets · 🤖 status-do-bot · 🔊 Sala da Equipe
```

Textos, serviços, perguntas dos formulários, sintomas, regras e tempos ficam em **`src/config.js`**. Depois de editar, reinicie o bot e rode `/setup` para atualizar os painéis.

---

## 🔗 Integração com o sistema (sistema.html)
O bot usa os mesmos dados do sistema no Firestore (`ti/base/os`, `orcamentos`, `leads`, `rastreio`). **Não é preciso mudar nada no site.**
Fluxo recomendado de uma OS: registre a entrada no sistema → no ticket do cliente, `/orcamento codigo:OS000123` (vincula a OS ao cliente e manda o orçamento) → o cliente aprova pelo Discord → os avisos de status chegam sozinhos até a retirada.

---

## 🛠️ Problemas comuns
- **"Used disallowed intents"** → ligue os 2 intents do passo 1.3.
- **Comandos não aparecem** → confira o `GUILD_ID` e reinicie o Discord (Ctrl+R).
- **Bot não move o cliente** → o cargo do bot precisa estar **acima** dos outros em Configurações › Cargos.
- **Os dois PCs dizem "reserva"** → confira se o `firebase-chave.json` é o mesmo nos dois e se há internet.
