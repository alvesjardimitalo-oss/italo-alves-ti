# Migrar a Ítalo InfoTec e a Karen para um projeto Firebase próprio

Hoje o sistema, os sites (repositório `high-os-dev`) e os bots usam o projeto **high-os**, o mesmo do painel do Ilegal. Os dados do sistema e dos sites ficam em `ti/...`; os bots do Discord também gravam coleções próprias na raiz (ex.: `discord_infotec`, `discord_infotec_avaliacoes...`). Com um projeto só deles:

- se alguém lotar os formulários públicos (pedidos, vagas, métricas), a cota gratuita que acaba é a deste projeto, e o High OS continua no ar;
- dá para ligar o App Check obrigatório sem quebrar o High OS;
- as regras de um projeto não podem apagar as do outro por engano.

Nada aqui muda sozinho. Os sites continuam no high-os até o passo 6.

## 1. Criar o projeto (Console, ~10 min)

1. https://console.firebase.google.com › **Adicionar projeto**. Sugestão de nome: `italo-infotec`. Google Analytics: pode desligar.
2. **Firestore Database › Criar banco de dados**, modo produção, local `southamerica-east1` (São Paulo).
3. **Authentication › Primeiros passos › Google › Ativar**.
4. **Authentication › Configurações › Domínios autorizados**: adicione `italoinfotec.com.br`, `www.italoinfotec.com.br` e `alvesjardimitalo-oss.github.io`.
5. **Configurações do projeto › Seus apps › Web (`</>`)**: registre o app "Ítalo InfoTec" e copie o bloco `firebaseConfig`.
6. **Firestore › Regras**: cole o arquivo inteiro `firebase/firestore-projeto-proprio.rules` e publique.

## 2. Chaves de serviço (para copiar os dados)

Em cada projeto: **Configurações do projeto › Contas de serviço › Gerar nova chave privada**.

- chave do **high-os** → salve como `tools/migrar-firebase/origem.json`
- chave do **projeto novo** → salve como `tools/migrar-firebase/destino.json`

As duas estão no `.gitignore` e nunca vão para o GitHub. Apague-as no fim.

## 3. Conferir e copiar (no PC, pasta `tools/migrar-firebase`)

Faça num horário calmo e não use o sistema durante a cópia.

```
npm install
npm run conferir     (lista as coleções e conta os documentos — não grava nada)
npm run copiar       (copia para o projeto novo — não apaga nada no high-os)
npm run comparar     (confere documento a documento; tem que terminar em "Destino igual à origem")
```

O script copia **todas as coleções da raiz, menos as do High OS** (`users`, `hos`, `highos`). No `conferir`, confira as linhas "Ficam no High OS" e "Serão copiadas": se aparecer alguma coleção nova do High OS na lista de cópia, avise antes de copiar.

## 4. App Check do projeto novo (opcional, pode ficar para depois)

Crie uma chave reCAPTCHA Enterprise no projeto novo para `italoinfotec.com.br`, `www.italoinfotec.com.br` e `alvesjardimitalo-oss.github.io` (o sistema agora abre por esse endereço). Registre em **App Check**. A chave atual em `assets/js/config.js` é do high-os e não serve no projeto novo: até criar a nova, deixe `APP_CHECK_SITE_KEY = ''`.

## 5. Bots e GitHub

- **Bot da Karen** e **bot da Ítalo InfoTec** (nos dois PCs): no `.env`, troque `FIREBASE_SERVICE_ACCOUNT_JSON` pela chave do projeto novo e coloque `FIREBASE_PROJECT_ID=<id do projeto novo>`. Reinicie.
- **Secret `FIREBASE_SERVICE_ACCOUNT`** no GitHub (repositórios `italo-alves-ti` e `high-os-dev`): troque pelo conteúdo da chave do projeto novo. É o que o monitor dos bots e as avaliações do Discord usam.

## 6. Trocar a configuração dos sites e do sistema (no mesmo dia)

Em **`assets/js/config.js`**, troque o `FIREBASE_CONFIG` pelo bloco copiado no passo 1.5, **nos dois repositórios**: `italo-alves-ti` (sistema) e `high-os-dev` (sites). Publique os dois.

Depois rode de novo, no PC:

```
npm run faltantes    (copia pedidos/vagas que chegaram no high-os durante a troca)
```

Teste: login no sistema, um pedido pelo "Fale comigo", acompanhar uma OS, a loja e a roleta da Karen, e o bot respondendo no Discord.

## 7. Limpar o high-os (só depois de uma semana funcionando)

1. No repositório `high-os`, tire o bloco `/ti` do `firestore.rules` e publique as regras no projeto high-os.
2. Apague no Firestore do high-os as coleções que foram copiadas (`ti` e as dos bots, como `discord_infotec...`), conferindo a lista que o `conferir` mostrou.
3. Apague `origem.json` e `destino.json` do PC e revogue a chave de origem em *Contas de serviço*.
