const path = require('path');
const http = require('http');

require('dotenv').config({ path: path.join(__dirname, '..', '.env'), override: true, quiet: true });
const store = require('./store');
const Failover = require('./failover');
const bot = require('./bot');
const { log } = require('./util');

for (const v of ['BOT_TOKEN', 'GUILD_ID', 'INSTANCIA_NOME', 'PRIORIDADE']) {
  if (!process.env[v]) { console.error(`❌ Falta ${v} no arquivo .env`); process.exit(1); }
}

// Confere o formato do token antes de tentar conectar
const tk = process.env.BOT_TOKEN.trim();
if (/^["']|["']$/.test(tk) || tk.split('.').length !== 3 || tk.length < 50) {
  console.error(`❌ BOT_TOKEN com formato errado (tamanho ${tk.length}, partes ${tk.split('.').length}).`);
  console.error('   O token certo tem uns 70 caracteres, 2 pontos no meio e fica SEM aspas.');
  console.error('   Confira se você editou o arquivo ".env" (e não o ".env.example").');
  process.exit(1);
}
process.env.BOT_TOKEN = tk;

const failover = new Failover(store.iniciar(), {
  nome: process.env.INSTANCIA_NOME,
  prioridade: process.env.PRIORIDADE,
  aoAssumir: bot.ligar,
  aoLiberar: bot.desligar,
  aoTravar: () => process.exit(3), // o executar.ps1 abre de novo
});

// Painel local (só neste PC). A porta também é a trava: um segundo bot aberto neste PC não consegue usá-la e sai.
const PORTA = Number(process.env.PORT) || 3110;
const servidor = http.createServer((req, res) => {
  const json = (codigo, o) => { res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(o)); };
  if (req.method === 'GET' && req.url === '/health') {
    return json(200, {
      ok: true, app: 'infotec-bot', pc: failover.nome, papel: failover.lider ? 'principal' : 'reserva',
      prioridade: failover.prioridade, discord: bot.pronto(), firebase: failover.ultimoErro || 'ok',
    });
  }
  // O cabeçalho próprio impede que uma página aberta no navegador chame isto.
  if (req.method === 'POST' && req.url === '/assumir' && req.headers['x-infotec-bot'] === '1') {
    failover.forcar();
    return json(200, { ok: true });
  }
  return json(404, { ok: false });
});
servidor.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `❌ O bot já está aberto neste PC (porta ${PORTA} em uso).` : `❌ Porta ${PORTA}: ${e.message}`);
  process.exit(10);
});
servidor.listen(PORTA, '127.0.0.1', () => {
  failover.iniciar().catch((e) => log('Erro ao iniciar o revezamento:', e.message));
});

let saindo = false;
async function sair() {
  if (saindo) return;
  saindo = true;
  log('Encerrando — entregando o bot para o outro PC...');
  setTimeout(() => process.exit(0), 8_000); // sem internet, não fica preso aqui
  await failover.encerrar();
  process.exit(0);
}
process.on('SIGINT', sair);
process.on('SIGTERM', sair);
process.on('SIGHUP', sair); // janela do cmd fechada no Windows
process.on('unhandledRejection', (e) => log('Promessa rejeitada:', e?.message || e));
process.on('uncaughtException', (e) => log('Exceção:', e?.stack || e));
