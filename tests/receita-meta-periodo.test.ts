import test from 'node:test'
import assert from 'node:assert/strict'
import { aplicarMetaRebalanceada, metaDoPeriodo, metaDoPeriodoDaSerie } from '../src/features/receita/utils/receitaMes.ts'

// Números reais de 2026 (SIOE, 07/12/2026): meta de R$ 1.428.571,43 por mês de jun a dez.
const BASE = 1428571.43
const RECEBIDO: Record<number, number> = {
  6: 1185771.77,
  7: 1143906.98,
  8: 923353.79,
  9: 1288952.08,
  10: 1368851.53,
  11: 1343106.62,
  12: 213454.99,
}
const REF = new Date(2026, 11, 7) // dezembro aberto; jun–nov fechados

function linhas() {
  const rows = Array.from({ length: 12 }, (_, i) => {
    const mes = i + 1
    const meta = mes >= 6 ? BASE : 0
    return { mes, meta, metaBase: meta, recebido: RECEBIDO[mes] ?? 0 }
  })
  return aplicarMetaRebalanceada(rows, BASE * 7, 2026, REF)
}

const centavos = (v: number) => Math.round(v * 100) / 100

test('somar as metas ajustadas de jun–dez conta a falta duas vezes (o erro antigo)', () => {
  const soma = linhas().reduce((s, r) => s + r.meta, 0)
  assert.equal(centavos(soma), 12728393.22)
})

test('jun–dez fecha na meta de R$ 10 mi', () => {
  const meta = metaDoPeriodo(linhas(), [6, 7, 8, 9, 10, 11, 12], 2026, REF)
  assert.equal(centavos(meta), 10000000.01)
})

test('jun–nov soma só as metas base', () => {
  const meta = metaDoPeriodo(linhas(), [6, 7, 8, 9, 10, 11], 2026, REF)
  assert.equal(centavos(meta), centavos(BASE * 6))
})

test('um mês sozinho continua com a meta ajustada do mês', () => {
  const rows = linhas()
  for (const mes of [6, 7, 10, 11, 12]) {
    const ajustada = rows.find((r) => r.mes === mes)!.meta
    assert.equal(centavos(metaDoPeriodo(rows, [mes], 2026, REF)), centavos(ajustada))
  }
})

test('out+nov = metas ajustadas menos a falta de outubro empurrada para novembro', () => {
  const rows = linhas()
  const out = rows.find((r) => r.mes === 10)!.meta
  const nov = rows.find((r) => r.mes === 11)!.meta
  const faltaOutParaNov = (out - RECEBIDO[10]) / 2 // out empurra a falta para nov e dez
  const meta = metaDoPeriodo(rows, [10, 11], 2026, REF)
  assert.equal(centavos(meta), centavos(out + nov - faltaOutParaNov))
})

test('mês acima da meta não reduz o período', () => {
  const rows = [
    { mes: 6, meta: 100, metaBase: 100, recebido: 150 },
    { mes: 7, meta: 100, metaBase: 100, recebido: 0 },
  ]
  assert.equal(metaDoPeriodo(rows, [6, 7], 2026, REF), 200)
  assert.equal(metaDoPeriodo(rows, [7], 2026, REF), 100)
})

test('painel de Metas, jun–nov do escritório: meta de R$ 8,57 mi e 84,63% (era 72,67%)', () => {
  const rows = linhas()
  const serie = rows.filter((r) => r.mes >= 6 && r.mes <= 11).map((r) => ({ mes: r.mes, meta: r.meta }))
  const somaAntiga = serie.reduce((s, m) => s + m.meta, 0)
  assert.equal(centavos(somaAntiga), 9982335.98)
  const meta = metaDoPeriodoDaSerie(serie, rows, 2026, REF)
  assert.equal(centavos(meta), centavos(BASE * 6))
  const recebido = [6, 7, 8, 9, 10, 11].reduce((s, m) => s + RECEBIDO[m], 0)
  assert.equal(Math.round((recebido / meta) * 10000) / 100, 84.63)
})

test('área: meta do período = meta do escritório × fatia da área', () => {
  const rows = linhas()
  const fatia = 0.4685 // Insolvência
  const serie = rows.filter((r) => r.mes >= 6 && r.mes <= 11).map((r) => ({ mes: r.mes, meta: r.meta * fatia }))
  const meta = metaDoPeriodoDaSerie(serie, rows, 2026, REF)
  assert.equal(centavos(meta), centavos(BASE * 6 * fatia))
})

test('série de um mês só continua com a meta ajustada do mês', () => {
  const rows = linhas()
  const nov = rows.find((r) => r.mes === 11)!
  assert.equal(centavos(metaDoPeriodoDaSerie([{ mes: 11, meta: nov.meta }], rows, 2026, REF)), centavos(nov.meta))
})

test('jun–dez (Gestão à Vista) fecha na meta do ano', () => {
  const rows = linhas()
  const serie = rows.filter((r) => r.mes >= 6).map((r) => ({ mes: r.mes, meta: r.meta }))
  assert.equal(centavos(metaDoPeriodoDaSerie(serie, rows, 2026, REF)), 10000000.01)
})
