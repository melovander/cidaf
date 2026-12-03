/*
 * CIDAF - funções puras de cálculo (sem acesso ao DOM).
 *
 * Toda a aritmética é feita em INTEIROS para evitar erros de ponto flutuante:
 *  - valores em URF são guardados em décimos de milésimo (1 URF = 10000 unidades);
 *  - valores em reais são guardados em centavos.
 * Regra de arredondamento para R$: meio para cima, no centavo
 * (ex.: 186,705 -> R$ 186,71).
 *
 * Este arquivo é carregado no navegador (expõe window.CidafCalc) e também
 * pelos testes em Node (module.exports).
 */
(function (root) {
  "use strict";

  const ESCALA = 10000; // 1 URF = 10000 décimos de milésimo

  /* Converte um valor em URF (número) para inteiro em décimos de milésimo. */
  function urfParaInt(urf) {
    return Math.round((Number(urf) || 0) * ESCALA);
  }

  /* Converte inteiro em décimos de milésimo de volta para número em URF. */
  function intParaUrf(n) {
    return n / ESCALA;
  }

  /* Converte valor em URF para centavos de real, arredondando meio para cima. */
  function urfParaCentavos(urf, valorUrfReais) {
    const urfInt = urfParaInt(urf);
    const valorCentavos = Math.round((Number(valorUrfReais) || 0) * 100);
    const produto = urfInt * valorCentavos; // centavos * ESCALA, exato
    return Math.floor((produto + ESCALA / 2) / ESCALA);
  }

  /* qtd (inteiro ou decimal com até 4 casas) x valor unitário em URF -> inteiro */
  function multiplicaUrf(qtd, urfUnit) {
    return Math.round(Number(qtd) * urfParaInt(urfUnit));
  }

  /* ---------------- Multas por cabeça (Anexo II) ---------------- */

  /*
   * linhas: [{ item, quantidade, manualUrf }]
   *   item = entrada de tabela_especies_anexo_ii.itens
   * multiplicador: 1, 2 ou 4 (art. 228, §3º/§4º/§5º)
   *
   * Parcela fixa "por auto" (Aves 1 dia / Ovos férteis): entra UMA vez por
   * espécie no auto, e só se houver quantidade > 0 daquela espécie.
   * Se item.urf_fixo_aplica_multiplicador === false, a parcela fixa não é
   * multiplicada pelo §4º/§5º.
   *
   * Retorna { linhas: [{label, quantidade, urfUnit, multiplicador, subtotal, fixo}], rawTotal }
   */
  function calculaPorCabeca(linhas, multiplicador) {
    const out = [];
    let totalInt = 0;
    const fixosPorEspecie = new Map();

    linhas.forEach((ln) => {
      const item = ln.item;
      let unit;
      if (item.urf !== undefined) unit = item.urf;
      else if (item.urf_variavel !== undefined) unit = item.urf_variavel;
      else unit = ln.manualUrf || 0; // valor definido por ato normativo (validado antes)

      // "Demais espécies": o valor definido é aplicado uma vez (não por cabeça)
      const qtd = item.urf_min !== undefined && item.urf === undefined && item.urf_variavel === undefined
        ? 1
        : ln.quantidade;

      const subInt = multiplicaUrf(qtd, unit) * multiplicador;
      totalInt += subInt;
      out.push({
        label: item.especie,
        quantidade: qtd,
        unidade: item.urf_min !== undefined && item.urf === undefined && item.urf_variavel === undefined ? "valor definido" : item.forma,
        urfUnit: unit,
        multiplicador,
        subtotal: intParaUrf(subInt),
        fixo: false,
      });

      if (item.urf_fixo_por_auto !== undefined && ln.quantidade > 0 && !fixosPorEspecie.has(item.especie)) {
        fixosPorEspecie.set(item.especie, item);
      }
    });

    fixosPorEspecie.forEach((item) => {
      const multFixo = item.urf_fixo_aplica_multiplicador === false ? 1 : multiplicador;
      const fixoInt = urfParaInt(item.urf_fixo_por_auto) * multFixo;
      totalInt += fixoInt;
      out.push({
        label: `${item.especie} — parcela fixa por auto`,
        quantidade: 1,
        unidade: "auto",
        urfUnit: item.urf_fixo_por_auto,
        multiplicador: multFixo,
        subtotal: intParaUrf(fixoInt),
        fixo: true,
      });
    });

    return { linhas: out, rawTotal: intParaUrf(totalInt) };
  }

  /* ---------------- Declaração de rebanho / valor fixo ---------------- */

  function calculaPorUnidade(quantidade, urfUnit) {
    return intParaUrf(multiplicaUrf(quantidade, urfUnit));
  }

  /* ---------------- Regras transversais ---------------- */

  /* Reincidência multiplica o total; depois aplica o piso (art. 228, §2º). */
  function aplicaRegrasTransversais(rawTotal, reincidencia, regras) {
    let totalInt = urfParaInt(rawTotal);
    if (reincidencia) totalInt *= regras.reincidencia.multiplicador;
    const pisoInt = urfParaInt(regras.piso_multa_urf.valor);
    let pisoAplicado = false;
    if (totalInt > 0 && totalInt < pisoInt) {
      totalInt = pisoInt;
      pisoAplicado = true;
    }
    return { total: intParaUrf(totalInt), pisoAplicado };
  }

  /* Advertência só é possível para infrator primário: nunca com reincidência. */
  function advertenciaPossivel(total, reincidencia, advertencia) {
    if (reincidencia) return false;
    return total > 0 && urfParaInt(total) < urfParaInt(advertencia.limite_urf);
  }

  /* ---------------- Taxas ---------------- */

  /* tx_IX: valor da primeira folha + adicional a partir da segunda */
  function calculaTaxaFolhas(item, folhas) {
    const extras = Math.max(0, folhas - 1);
    return intParaUrf(urfParaInt(item.urf) + extras * urfParaInt(item.urf_folha_adicional));
  }

  /* ---------------- GTA (Anexo III) ---------------- */

  function getAlevinosFaixa(item) {
    const base = item.regra_faixa.find((f) => f.ate_milheiros !== undefined);
    const adicional = item.regra_faixa.find((f) => f.acima_milheiros !== undefined);
    return { base, adicional };
  }

  /* Retorna { total, unidadesCobradas, tipo } */
  function calculaGta(item, qtd) {
    if (item.regra_faixa) {
      if (!(qtd > 0)) return { total: 0, unidadesCobradas: 0, tipo: "milheiro" };
      const { base, adicional } = getAlevinosFaixa(item);
      const milheiros = Math.ceil(qtd / 1000);
      let totalInt = urfParaInt(base.urf);
      if (milheiros > base.ate_milheiros) {
        totalInt += (milheiros - base.ate_milheiros) * urfParaInt(adicional.urf_por_milheiro_ou_fracao_adicional);
      }
      return { total: intParaUrf(totalInt), unidadesCobradas: milheiros, tipo: "milheiro" };
    }
    if (item.id === "gta_peixes_pescado") {
      const toneladas = Math.ceil(qtd);
      return { total: intParaUrf(toneladas * urfParaInt(item.urf)), unidadesCobradas: toneladas, tipo: "tonelada" };
    }
    if (item.tamanho_grupo) {
      const grupos = Math.ceil(qtd / item.tamanho_grupo);
      return { total: intParaUrf(grupos * urfParaInt(item.urf)), unidadesCobradas: grupos, tipo: "grupo" };
    }
    return { total: intParaUrf(multiplicaUrf(qtd, item.urf)), unidadesCobradas: qtd, tipo: "unidade" };
  }

  const api = {
    urfParaInt,
    intParaUrf,
    urfParaCentavos,
    calculaPorCabeca,
    calculaPorUnidade,
    aplicaRegrasTransversais,
    advertenciaPossivel,
    calculaTaxaFolhas,
    getAlevinosFaixa,
    calculaGta,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CidafCalc = api;
})(typeof self !== "undefined" ? self : this);
