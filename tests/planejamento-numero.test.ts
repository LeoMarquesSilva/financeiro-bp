import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatarNumero, lerNumero } from '../src/features/planejamento/utils/numeroPtBr.ts'
import { ALIQUOTA_INICIAL_PCT } from '../src/features/planejamento/utils/planejamentoCalc.ts'

test('percentual: vírgula e ponto são decimais ("6.49" não vira 649)', () => {
  assert.equal(lerNumero('6,49', 2), 6.49)
  assert.equal(lerNumero('6.49', 2), 6.49)
  assert.equal(lerNumero(' 6.49 % ', 2), 6.49)
  assert.equal(lerNumero('-5.5', 2), -5.5)
  assert.equal(lerNumero('1.234,5', 2), 1234.5)
})

test('reais inteiros: ponto no formato de milhar continua milhar', () => {
  assert.equal(lerNumero('9.000', 0), 9000)
  assert.equal(lerNumero('R$ 1.250.000', 0), 1250000)
  assert.equal(lerNumero('9000.50', 0), 9000.5)
  assert.equal(lerNumero(formatarNumero(1234567, 0), 0), 1234567)
})

test('meta em R$ com centavos: mostra milhar e centavos, e "900.000" é novecentos mil', () => {
  assert.equal(formatarNumero(23_456_789.12, 2, true), '23.456.789,12')
  assert.equal(formatarNumero(900_000, 2, true), '900.000,00')
  for (const [t, v] of [['900.000', 900_000], ['12.345.678', 12_345_678], ['12345678', 12_345_678], ['R$ 12.345.678,50', 12_345_678.5]] as const) assert.equal(lerNumero(t, 0), v)
})

test('vazio e texto inválido não viram número', () => {
  for (const t of ['', '-', 'abc', '%']) assert.equal(lerNumero(t, 2), null)
})

test('alíquota inicial de 2027 = 6,49%', () => {
  assert.equal(ALIQUOTA_INICIAL_PCT, 6.49)
  assert.equal(formatarNumero(ALIQUOTA_INICIAL_PCT, 2), '6,49')
})
