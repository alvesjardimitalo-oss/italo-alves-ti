# 🤖 Bot Discord — Ítalo InfoTec

Bot do servidor de atendimento da **Ítalo InfoTec** (italoinfotec.com.br). Ele roda em **dois PCs ao mesmo tempo**: o do trabalho é o principal e o de casa fica de reserva. Se o ativo cair, o outro assume em até 2 minutos.

---

## ✨ O que ele faz

| Função | Como funciona |
|---|---|
| **/setup monta o servidor** | Cria cargos, categorias, canais, calls e todos os painéis. Pode rodar de novo sem duplicar nada. |
| **Tickets por serviço** | Menu com os serviços do site (manutenção, sistemas, sites, automações, planos para empresas, OS, outro). Cada um tem um formulário próprio e cria um canal privado numerado (#0001...). |
| **Botões no ticket** | ✋ Assumir, 🔊 Abrir call privada do ticket, 💬 WhatsApp, 🔒 Fechar |
| **Transcrição** | Ao fechar, gera um .zip com toda a conversa e **as fotos e arquivos dentro**, enviado para 📁 logs e para o privado do cliente. Se a cópia falhar, o ticket continua aberto e nada é apagado |
| **Avaliação ⭐** | O cliente recebe 1 a 5 estrelas no privado, com comentário opcional, que aparece em ⭐・avaliacoes **sem o usuário do Discord** |
| **Fila nas calls** | O cliente entra em 🕐 *Aguardando Atendimento* (não fala nem escreve). A equipe é avisada em 🔔・fila-de-atendimento com botões **Puxar para Atendimento 01/02/03**. O bot move o cliente (e o técnico, se ele estiver em call). As calls de atendimento ficam escondidas dos clientes. |
| **Call do ticket** | Uma call privada só daquele ticket, apagada sozinha quando fica vazia |
| **🩺 Diagnóstico rápido** | Os 8 sintomas do site (lento, superaquecendo, sem imagem, não carrega, tela quebrada, Wi-Fi, tela azul, impressora) com dicas na hora e botão para abrir ticket |
| **🔎 Consulta de OS** | Botão e comando `/os` com **código + telefone** (igual ao acompanhar.html). Mostra status, datas, recado e orçamento. |
| **🔔 Avisos de OS no privado** | Depois de consultar, o cliente toca em *Receber avisos desta OS aqui*. A cada mudança de status no sistema (orçamento pronto, em manutenção, pronto para retirada...) ele recebe no privado e no ticket. |
| **📋 Orçamento no Discord** | Crie o orçamento no sistema e use `/orcamento codigo:OS000123` dentro do ticket. Você vê uma **prévia só sua** (cliente, equipamento e valor) e confirma o envio. O cliente toca em ✅ Aprovar ou ❌ Recusar e isso **grava no sistema** (orçamento + status da OS + página de acompanhamento). Quando a OS vai para *Aguardando aprovação*, o orçamento chega sozinho no privado de quem está vinculado. |
| **💠 Pix do orçamento** | Ao aprovar, e de novo quando a OS fica pronta com saldo, o cliente recebe o Pix copia e cola com o valor que falta. Usa a chave de *Configurações › PIX* do sistema. O bot não vê se o dinheiro caiu: a baixa é no sistema |
| **🎉 Figurinhas e sons** | 5 figurinhas e 8 sons para as calls, da pasta `midia/`, adicionados sozinhos uma vez. O que for apagado no Discord não volta |
| **🔐 Conta confirmada** | Quem liga a OS só com código + telefone recebe os avisos, mas **só aprova orçamento depois que a equipe confirma** a conta, num botão em 🔔・fila-de-atendimento. O `/orcamento` já confirma. Depois de 5 consultas erradas, a pessoa espera 15 min |
| **🌐 Pedidos do site** | Tudo que chega pelo "Fale comigo"/Alvesinho (ti/base/leads) aparece em 🌐・pedidos-do-site, com botões *Responder no WhatsApp*, *Marcar em contato* e *Virou cliente* — que atualizam *Pedidos do site* no sistema. Pedidos da loja da Karen ficam de fora. Os que chegaram com o bot desligado vêm numa lista quando ele volta. |
| **⏰ Cobrança de resposta** | Ticket sem resposta da equipe em 15 min → aviso na fila. Em 1 hora → alerta vermelho. |
| **💬 Respostas prontas** | `/resposta` com textos prontos (pedir modelo, AnyDesk, pode trazer, backup, pronto para retirada, garantia...). Edite em `src/config.js`. |
| **📊 Relatório semanal** | Segunda às 8h (ou no primeiro dia da semana em que o bot ligar) em 📊・relatorios: tickets, 1ª resposta média, nota, pedidos do site, OS em aberto e prontas para retirada. `/relatorio` gera na hora. |
| **📦 Lembrete de retirada** | OS em *Pronto para retirada* há 3, 7 e 15 dias: o cliente ligado à OS recebe no privado, e a equipe recebe em 🔔・fila-de-atendimento a lista com o WhatsApp de cada um |
| **🛡️ Fim da garantia** | Até 7 dias antes da data da nota de serviço, avisa o cliente ligado à OS e a equipe |
| **💾 Backup semanal** | Tickets, avaliações, OS ligadas e configurações, num arquivo em 📁・logs-tickets. As OS e os clientes ficam no backup do sistema |
| **🧹 Lembrete de preventiva** | 6 meses depois de um ticket de manutenção, o cliente recebe no privado o convite para limpeza e pasta térmica. |
| **Inatividade** | Ticket parado por 24h recebe um aviso; sem resposta em mais 24h, fecha sozinho. **Não fecha** se a última mensagem foi do cliente (cobra a equipe) nem com a OS ainda em aberto |
| **🔗 Convite** | O `/setup` cria um convite permanente, publica em 🔗・convite e liga o widget do servidor — a página **italoinfotec.com.br/discord** pega o link sozinha. `/convite` mostra o link. |
| **Extras** | Boas-vindas com cargo automático, botão 🔔 Novidades, `/anunciar`, `/estatisticas`, `/fila`, `/status`, `/ticket adicionar/remover/renomear/fechar` |

---

## 🔁 Como funciona o revezamento entre os dois PCs

```
PC do Trabalho (prioridade 1)  ─┐
                                ├──►  "chave" no Firestore (projeto high-os)
PC de Casa    (prioridade 2)  ─┘      só quem tem a chave liga o bot no Discord
```

- Quem está com a chave renova a cada 30 s. A chave vale 100 s.
- Se o PC ativo desligar, travar ou perder a internet, a chave vence e o outro assume em até 2 minutos. Sem conseguir renovar, o bot sai do Discord **antes** de a chave vencer, então nada é respondido em dobro.
- Quando o PC do trabalho volta, ele pede a chave; o de casa sai do Discord e entrega.
- As horas vêm do servidor do Firebase: relógio do Windows adiantado não atrapalha.
- Só um bot abre por PC (porta 3110).
- Tickets, contador, avaliações e IDs dos canais ficam no Firestore, então quem assume continua de onde o outro parou.
- O comando `/status` (só equipe) mostra 🟢 o PC ativo, 🟡 o reserva pronto e 🔴 os offline.
- **Assumir neste PC** (atalho) traz o bot para o PC em que você está, até usar **Reiniciar** nele.

---

## 🚀 Instalação passo a passo

### 1. Criar o bot no Discord (uma vez só)
1. Acesse https://discord.com/developers/applications › **New Application** › nome: *Ítalo InfoTec*.
2. Aba **Bot** › **Reset Token** › copie o token.
3. Ainda em **Bot**, ligue os *Privileged Gateway Intents* **Server Members** e **Message Content**.
4. Aba **OAuth2 › URL Generator**: marque `bot` e `applications.commands`, e em permissões marque **Administrator**. Abra o link gerado e adicione o bot ao servidor novo da Ítalo InfoTec.
5. No Discord: Configurações › Avançado › **Modo desenvolvedor**. Depois clique com o botão direito no servidor › **Copiar ID** (é o `GUILD_ID`).

### 2. Chave do Firebase (uma vez só)
Firebase Console › projeto **high-os** › ⚙️ Configurações do projeto › **Contas de serviço** › **Gerar nova chave privada**. Renomeie o arquivo para `firebase-chave.json` e deixe na pasta antiga do bot ou em `%LOCALAPPDATA%\InfotecBot`, **nos dois PCs**.

> 🔐 Esse arquivo dá acesso total ao Firebase: não envie a ninguém nem suba para o GitHub (o `.gitignore` já bloqueia).

### 3. Em cada PC
Abra o **Terminal (Administrador)** e cole:

```powershell
irm https://raw.githubusercontent.com/alvesjardimitalo-oss/italo-alves-ti/main/infotec-bot/windows/instalar-infotec-bot.ps1 | iex
```

Ele instala o que faltar, copia o `.env` e a chave da pasta antiga `bot-italoinfotec`, fecha o bot antigo e liga o novo junto com o Windows, mesmo sem ninguém entrar. Só pergunta se o PC é o do **trabalho** (preferido) ou o de **casa** (reserva).

No PC que ainda não tem a pasta antiga, copie-a do outro por pendrive para a Área de Trabalho antes de instalar. Ela tem o token e a chave: apague a cópia do pendrive e, com os dois PCs funcionando, a pasta antiga também.

Os atalhos ficam em **Bot InfoTec**, na Área de Trabalho: Status, Ver log, Reiniciar, Parar, Atualizar, Assumir neste PC e Editar variaveis. O PC não pode suspender: Configurações › Sistema › Energia › Suspender › **Nunca**.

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

Textos, serviços, perguntas dos formulários, sintomas, regras e tempos ficam em **`src/config.js`**. Depois de publicar a mudança no GitHub, use **Atualizar** nos dois PCs e rode `/setup` para atualizar os painéis.

---

## 🔗 Integração com o sistema (sistema.html)
O bot usa os mesmos dados do sistema no Firestore (`ti/base/os`, `orcamentos`, `leads`, `rastreio`). **Não é preciso mudar nada no site.**
Fluxo recomendado de uma OS: registre a entrada no sistema → no ticket do cliente, `/orcamento codigo:OS000123` (vincula a OS ao cliente e manda o orçamento) → o cliente aprova pelo Discord → os avisos de status chegam sozinhos até a retirada.

---

## 🛠️ Problemas comuns
- **"Used disallowed intents"** → ligue os 2 intents do passo 1.3.
- **Comandos não aparecem** → confira o `GUILD_ID` e reinicie o Discord (Ctrl+R).
- **Bot não move o cliente** → o cargo do bot precisa estar **acima** dos outros em Configurações › Cargos.
- **Os dois PCs dizem "reserva"** → veja o log: depois de falhar ao entrar no Discord, o PC espera alguns minutos para tentar de novo.
