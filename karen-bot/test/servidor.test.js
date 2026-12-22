import test from "node:test";
import assert from "node:assert/strict";
import { PermissionFlagsBits as P } from "discord.js";
import { permissoes, aplicarAcessosEquipe, completarCargos, ESTRUTURA } from "../src/servidor.js";

const cargo = (id, name) => ({ id, name, managed: false });
function servidor(comNovos = true) {
  const cargos = { dona: cargo("dona", "👑 Karen"), admin: cargo("admin", "🛠️ Admin"), consorciada: cargo("cons", "💳 Consorciada"), cliente: cargo("cli", "🌸 Cliente"),
    ...(comNovos ? { atendente: cargo("atd", "💼 Atendente"), financeiro: cargo("fin", "💰 Financeiro") } : {}) };
  const roles = new Map([...Object.values(cargos), cargo("todos", "@everyone"), cargo("vendas", "Vendas"), cargo("vip", "VIP")].map((r) => [r.id, r]));
  roles.find = (f) => [...roles.values()].find(f);
  let n = 0;
  const guild = { roles: { everyone: { id: "todos" }, cache: roles, fetch: async () => {}, create: async (o) => { const r = cargo("novo" + ++n, o.name); roles.set(r.id, r); return r; } },
    members: { me: { id: "bot" } }, channels: { cache: new Map(), fetch: async () => {} } };
  const estado = { cargos: Object.fromEntries(Object.entries(cargos).map(([k, r]) => [k, r.id])), canais: {} };
  return { guild, cargos, estado };
}
const canalDe = (chave) => ESTRUTURA.flatMap((b) => b.canais).find((c) => c.chave === chave);
const ve = (lista, id) => lista.some((o) => o.id === id && o.allow?.includes?.(P.ViewChannel));
const quemVe = (chave) => { const { guild, cargos } = servidor(); const l = permissoes(guild, "equipe", cargos, false, canalDe(chave)); return ["dona", "admin", "fin", "atd", "vendas", "cli"].filter((id) => ve(l, id)); };

test("financeiro: Atendente e cargos criados à mão não veem lucro, crediário nem consórcio", () => {
  for (const c of ["hoje", "resumo", "rvVendas", "crediario", "rvDesempenho", "grupos", "comprovantes", "cobrancas", "pagamentos", "resgates", "renovacoes", "reservas", "comandos"])
    assert.deepEqual(quemVe(c), ["dona", "admin", "fin"], c);
});
test("atendimento: toda a equipe vê; logs e backup só Karen e Admin", () => {
  for (const c of ["alertas", "rvEntregas", "rvEstoque", "pedidos", "ticketsFechados", "callatend1"]) assert.deepEqual(quemVe(c), ["dona", "admin", "fin", "atd", "vendas"], c);
  assert.deepEqual(quemVe("logs"), ["dona", "admin"]);
});
test("atualização: cria os cargos, tira o acesso antigo e mantém liberação dada à mão", async () => {
  const { guild, estado } = servidor(false);
  const bloco = ESTRUTURA.find((b) => b.canais.some((c) => c.chave === "crediario"));
  const ow = (id) => ({ id, type: 0, allow: [P.ViewChannel], deny: [] });
  const novo = (id, name, parent) => { const ch = { id, name, parent, permissionOverwrites: { cache: new Map([["vendas", ow("vendas")], ["vip", ow("vip")]]), set: async (l) => { ch.final = l; } } }; guild.channels.cache.set(id, ch); return ch; };
  const cat = novo("cat", bloco.categoria), ch = novo("c1", "crediario", cat), ticket = novo("t1", "ticket", null);
  estado.canais.crediario = "c1";
  estado.cargos = { ...estado.cargos, ...await completarCargos(guild, estado) };
  assert.ok(estado.cargos.atendente && estado.cargos.financeiro);
  assert.deepEqual(await completarCargos(guild, estado), {});
  assert.equal(await aplicarAcessosEquipe(guild, estado, ["t1"]), 0);
  for (const x of [ch, cat]) { assert.equal(ve(x.final, "vendas"), false); assert.equal(ve(x.final, estado.cargos.atendente), false); assert.equal(ve(x.final, estado.cargos.financeiro), true); assert.equal(ve(x.final, "vip"), true); }
  assert.equal(ve(ticket.final, estado.cargos.atendente), true);
  assert.equal(new Set(ch.final.map((o) => o.id)).size, ch.final.length);
});
