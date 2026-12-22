const { EmbedBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');
const C = require('./config');

const INSTANCIA = process.env.INSTANCIA_NOME || 'PC';

function log(...args) {
  const h = new Date().toLocaleString('pt-BR');
  console.log(`[${h}] [${INSTANCIA}]`, ...args);
}

function embed(cor = C.cores.principal) {
  return new EmbedBuilder()
    .setColor(cor)
    .setFooter({ text: `${C.marca} • ${C.slogan}` })
    .setTimestamp();
}

function ehEquipe(member, cfg) {
  if (!member) return false;
  if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  const id = cfg?.ids?.cargoEquipe;
  return !!(id && member.roles?.cache?.has(id));
}

function slug(txt, max = 20) {
  return String(txt || 'cliente')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, max) || 'cliente';
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Desiste de esperar depois de `ms` (a chamada pode terminar depois; quem chamou não usa mais o resultado). */
function comPrazo(promessa, ms) {
  let t;
  return Promise.race([
    promessa,
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`sem resposta em ${ms / 1000} s`)), ms); }),
  ]).finally(() => clearTimeout(t));
}
const unix = (ms = Date.now()) => Math.floor(ms / 1000);

function linkWhats(texto) {
  return `https://wa.me/${C.whatsapp}?text=${encodeURIComponent(texto)}`;
}

/** Link para falar com o cliente no WhatsApp dele; null se o número não serve. */
function zapCliente(numero, texto) {
  const n = String(numero || '').replace(/\D/g, '');
  if (n.length < 10) return null;
  return `https://wa.me/${n.length > 11 && n.startsWith('55') ? n : `55${n}`}?text=${encodeURIComponent(texto)}`;
}

async function responder(i, payload) {
  const p = typeof payload === 'string' ? { content: payload } : payload;
  if (p.flags === undefined) p.flags = MessageFlags.Ephemeral;
  if (i.deferred || i.replied) return i.followUp(p);
  return i.reply(p);
}

function formatarValor(v) {
  if (v == null) return '—';
  if (typeof v?.toDate === 'function') return v.toDate().toLocaleString('pt-BR');
  if (v instanceof Date) return v.toLocaleString('pt-BR');
  if (typeof v === 'object') return JSON.stringify(v).slice(0, 200);
  return String(v).slice(0, 300);
}

module.exports = { log, embed, ehEquipe, slug, escapeHtml, sleep, unix, linkWhats, zapCliente, comPrazo, responder, formatarValor, INSTANCIA };
