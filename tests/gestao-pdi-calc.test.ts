import test from 'node:test'
import assert from 'node:assert/strict'
import './support/registerSrcAlias.ts'
import type { GestaoPdiElegivelRow } from '../src/features/eficiencia/types/eficiencia.types.ts'

const { avaliarGestaoPdi } = await import('../src/features/eficiencia/utils/gestaoPdiCalc.ts')

function linha(
  colaborador: string,
  mes: number,
  progresso: number | null,
  evidencias_execucao: string | null,
  one_a_one: number | null,
): GestaoPdiElegivelRow {
  return {
    ano: 2026,
    mes,
    area: 'Controladoria',
    colaborador,
    estrutura: null,
    progresso,
    evidencias_execucao,
    one_a_one,
  } as GestaoPdiElegivelRow
}

function statusDe(rows: GestaoPdiElegivelRow[], mes: number) {
  return avaliarGestaoPdi(rows).find((r) => r.mes === mes)?.status ?? null
}

test('PDI em 100% sem mudar o progresso é apto com evidência e 1:1', () => {
  const rows = [linha('Samuel', 10, 100, 'Sim', 1), linha('Samuel', 11, 100, 'Sim', 1)]
  assert.equal(statusDe(rows, 11), 'Apta')
})

test('PDI em 100% não exige o progresso do mês anterior', () => {
  const rows = [linha('Thayna', 10, null, '-', null), linha('Thayna', 11, 100, 'Sim', 1)]
  assert.equal(statusDe(rows, 11), 'Apta')
})

test('PDI em 100% sem 1:1 continua em desvio (com critério preenchido)', () => {
  const rows = [linha('Giovani', 10, 65, 'Sim', 1), linha('Giovani', 11, 100, 'Sim', 0)]
  const desvios = [{ ano: 2026, mes: 11, colaborador: 'Giovani', desvio_criterio_apuracao: '1. One a One' }]
  const r = avaliarGestaoPdi(rows, null, desvios as never).find((x) => x.mes === 11)
  assert.equal(r?.status, 'Desvio')
})

test('PDI em 100% sem evidência não é apto', () => {
  const rows = [linha('Ana', 10, 100, 'Sim', 1), linha('Ana', 11, 100, 'Não', 1)]
  assert.equal(statusDe(rows, 11), null)
})

test('abaixo de 100% sem mudar o progresso segue fora (sem critério de desvio)', () => {
  const rows = [linha('Lucas', 10, 63, 'Sim', 1), linha('Lucas', 11, 63, 'Sim', 1)]
  assert.equal(statusDe(rows, 11), null)
})
