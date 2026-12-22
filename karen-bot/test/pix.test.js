import test from "node:test";
import assert from "node:assert/strict";
import * as C from "../src/consorcio.js";
import { crc16 } from "../src/pix.js";

const cfg = { sacolasPixChave: "+5533999990000", sacolasPixNome: "Karen Martins", sacolasPixCidade: "Frei Inocêncio" };
test("Pix da parcela: valor, identificação e CRC", () => {
  const c = C.pixDaParcela(cfg, { codigo: "G3", valorParcela: 60 }, "2026-12");
  assert.match(c, /540560\.00/); assert.match(c, /0508G3202612/); assert.match(c, /5913KAREN MARTINS/);
  assert.equal(c.slice(-4), crc16(c.slice(0, -4)));
});
test("sem chave ou sem valor não tem Pix", () => {
  assert.equal(C.pixDaParcela({}, { codigo: "G3", valorParcela: 60 }, "2026-12"), null);
  assert.equal(C.pixDaParcela(cfg, { codigo: "G3", valorParcela: 0 }, "2026-12"), null);
});
