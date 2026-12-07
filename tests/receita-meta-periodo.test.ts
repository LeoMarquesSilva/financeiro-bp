import test from 'node:test'
import assert from 'node:assert/strict'
import { aplicarMetaRebalanceada, metaDoPeriodo } from '../src/features/receita/utils/receitaMes.ts'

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
