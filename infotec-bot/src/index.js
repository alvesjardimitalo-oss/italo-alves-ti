require('dotenv').config({ override: true });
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

const db = store.iniciar();
const failover = new Failover(db, {
  nome: process.env.INSTANCIA_NOME,
  prioridade: process.env.PRIORIDADE,
  aoAssumir: (anterior, fo) => bot.ligar(anterior, fo),
  aoLiberar: (motivo) => bot.desligar(motivo),
});

failover.iniciar().catch((e) => log('Erro ao iniciar failover:', e.message));

let saindo = false;
async function sair() {
  if (saindo) return;
  saindo = true;
  log('Encerrando — entregando o bot para o outro PC...');
  await failover.encerrar();
  process.exit(0);
}
process.on('SIGINT', sair);
process.on('SIGTERM', sair);
process.on('SIGHUP', sair); // janela do cmd fechada no Windows
process.on('unhandledRejection', (e) => log('Promessa rejeitada:', e?.message || e));
process.on('uncaughtException', (e) => log('Exceção:', e?.stack || e));
