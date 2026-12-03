// Testes das funções de cálculo. Rodar com:  node --test tests/
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../calc.js");
const DATA = require("../data/idaf_infracoes.json");

const REGRAS = DATA.meta.regras_transversais;
const especie = (nome) => DATA.tabela_especies_anexo_ii.itens.find((i) => i.especie === nome);
const gta = (id) => DATA.tabela_gta_anexo_iii.itens.find((i) => i.id === id);

test("R$: arredondamento meio para cima no centavo", () => {
  // 3 ovinos x 0,5 URF = 1,5 URF x 124,47 = 186,705 -> R$ 186,71
  assert.equal(C.urfParaCentavos(1.5, 124.47), 18671);
  // 15 x 0,1 = 1,5 URF -> mesmo caso
  assert.equal(C.urfParaCentavos(15 * 0.1, 124.47), 18671);
  assert.equal(C.urfParaCentavos(0.047, 124.47), 585); // 5,85009 -> 5,85
  assert.equal(C.urfParaCentavos(1, 124.47), 12447);
  assert.equal(C.urfParaCentavos(0, 124.47), 0);
});

test("R$: nenhum erro de centavo em quantidades 1..2000 com valores comuns", () => {
  const valores = [2.5, 0.5, 0.1, 0.047, 0.039, 0.016, 0.2, 0.05, 0.02, 0.008];
  for (const v of valores) {
    const vInt = Math.round(v * 10000);
    for (let q = 1; q <= 2000; q++) {
      const urf = C.calculaPorUnidade(q, v);
      // referência em BigInt: q * vInt * 12447 / 10000, meio para cima
      const prod = BigInt(q) * BigInt(vInt) * 12447n;
      const esperado = Number((prod + 5000n) / 10000n);
      assert.equal(C.urfParaCentavos(urf, 124.47), esperado, `q=${q} v=${v}`);
    }
  }
});

test("Por cabeça: soma entre espécies com multiplicador", () => {
  const r = C.calculaPorCabeca([
    { item: especie("Bovina"), quantidade: 3 },
    { item: especie("Ovino"), quantidade: 3 },
  ], 2);
  assert.equal(r.rawTotal, 3 * 2.5 * 2 + 3 * 0.5 * 2);
  assert.equal(r.linhas.length, 2);
});

test("Aves 1 dia: parcela fixa entra uma vez por espécie no auto", () => {
  const aves = especie("Aves 1 dia");
  const r = C.calculaPorCabeca([
    { item: aves, quantidade: 100 },
    { item: aves, quantidade: 50 },
  ], 1);
  // 150 x 0,008 = 1,2 + 0,047 (uma vez) = 1,247
  assert.equal(r.rawTotal, 1.247);
  assert.equal(r.linhas.filter((l) => l.fixo).length, 1);
});

test("Aves 1 dia + Ovos férteis: uma parcela fixa para cada espécie", () => {
  const r = C.calculaPorCabeca([
    { item: especie("Aves 1 dia"), quantidade: 10 },
    { item: especie("Ovos férteis"), quantidade: 10 },
  ], 1);
  assert.equal(r.rawTotal, 0.08 + 0.08 + 0.047 + 0.047);
});

test("Aves 1 dia com quantidade 0: sem parcela fixa", () => {
  const r = C.calculaPorCabeca([{ item: especie("Aves 1 dia"), quantidade: 0 }], 1);
  assert.equal(r.rawTotal, 0);
});

test("Aves 1 dia: parcela fixa segue a flag urf_fixo_aplica_multiplicador", () => {
  const aves = especie("Aves 1 dia");
  const com = C.calculaPorCabeca([{ item: aves, quantidade: 10 }], 4);
  assert.equal(com.rawTotal, (0.08 + 0.047) * 4);
  const sem = C.calculaPorCabeca([{ item: Object.assign({}, aves, { urf_fixo_aplica_multiplicador: false }), quantidade: 10 }], 4);
  assert.equal(sem.rawTotal, 0.32 + 0.047);
});

test("Demais espécies: valor definido aplicado uma vez", () => {
  const r = C.calculaPorCabeca([{ item: especie("Demais espécies"), quantidade: 99, manualUrf: 3 }], 2);
  assert.equal(r.rawTotal, 6);
});

test("Regras transversais: piso e reincidência", () => {
  assert.deepEqual(C.aplicaRegrasTransversais(0.01, false, REGRAS), { total: 0.047, pisoAplicado: true });
  assert.deepEqual(C.aplicaRegrasTransversais(0, false, REGRAS), { total: 0, pisoAplicado: false });
  assert.deepEqual(C.aplicaRegrasTransversais(3, true, REGRAS), { total: 6, pisoAplicado: false });
  // reincidência primeiro, depois piso: 0,02 x 2 = 0,04 < 0,047
  assert.deepEqual(C.aplicaRegrasTransversais(0.02, true, REGRAS), { total: 0.047, pisoAplicado: true });
});

test("Advertência: só abaixo do limite e nunca com reincidência", () => {
  const adv = REGRAS.advertencia;
  assert.equal(C.advertenciaPossivel(9.999, false, adv), true);
  assert.equal(C.advertenciaPossivel(10, false, adv), false);
  assert.equal(C.advertenciaPossivel(0, false, adv), false);
  assert.equal(C.advertenciaPossivel(5, true, adv), false);
});

test("tx_IX: folha adicional a partir da segunda", () => {
  const it = DATA.taxas_emolumentos.itens.find((i) => i.id === "tx_IX");
  assert.equal(C.calculaTaxaFolhas(it, 1), 0.047);
  assert.equal(C.calculaTaxaFolhas(it, 3), 0.047 + 2 * 0.0077);
});

test("GTA: alevinos por milheiro ou fração", () => {
  const it = gta("gta_peixes_alevinos");
  assert.equal(C.calculaGta(it, 0).total, 0);
  assert.equal(C.calculaGta(it, 1).total, 0.05);
  assert.equal(C.calculaGta(it, 3000).total, 0.05);
  assert.equal(C.calculaGta(it, 3001).total, 0.07);
  assert.equal(C.calculaGta(it, 5000).total, 0.09);
});

test("GTA: grupos de 250 e toneladas com fração", () => {
  assert.equal(C.calculaGta(gta("gta_aves1dia"), 250).total, 0.06);
  assert.equal(C.calculaGta(gta("gta_aves1dia"), 251).total, 0.12);
  assert.equal(C.calculaGta(gta("gta_peixes_pescado"), 1.2).total, 0.2);
  assert.equal(C.calculaGta(gta("gta_bovideos"), 3).total, 0.117);
});
