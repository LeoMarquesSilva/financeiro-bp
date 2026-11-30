import test from 'node:test'
import assert from 'node:assert/strict'
import { computeVistadoD1 } from '../scripts/sharepoint/transforms.mjs'

const brt = (iso: string) => new Date(`${iso}-03:00`)
const feriados = new Set(['2026-11-20'])

test('dia útil comum: prazo é 12h do próximo dia útil', () => {
  // Terça 03/11 → quarta 04/11 12h
  assert.equal(computeVistadoD1(brt('2026-11-03T10:35:00'), brt('2026-11-04T12:00:00'), feriados), 'Sim')
  assert.equal(computeVistadoD1(brt('2026-11-03T10:35:00'), brt('2026-11-04T20:12:00'), feriados), 'Não')
})

test('véspera de feriado: o feriado não conta como dia útil', () => {
  // Quinta 19/11 → (sexta 20/11 feriado) → segunda 23/11 12h
  assert.equal(computeVistadoD1(brt('2026-11-19T07:43:00'), brt('2026-11-23T11:59:00'), feriados), 'Sim')
  assert.equal(computeVistadoD1(brt('2026-11-19T07:43:00'), brt('2026-11-23T12:01:00'), feriados), 'Não')
})

test('disponibilizada no feriado: conta a partir do próximo dia útil', () => {
  // Sexta 20/11 (feriado) → contagem começa segunda 23/11 → prazo terça 24/11 12h
  assert.equal(computeVistadoD1(brt('2026-11-20T07:43:46'), brt('2026-11-23T12:05:36'), feriados), 'Sim')
  assert.equal(computeVistadoD1(brt('2026-11-20T07:43:46'), brt('2026-11-24T12:00:00'), feriados), 'Sim')
  assert.equal(computeVistadoD1(brt('2026-11-20T07:43:46'), brt('2026-11-24T12:01:00'), feriados), 'Não')
})

test('disponibilizada no sábado: conta a partir de segunda', () => {
  // Sábado 21/11 → segunda 23/11 → prazo terça 24/11 12h
  assert.equal(computeVistadoD1(brt('2026-11-21T09:00:00'), brt('2026-11-24T11:00:00'), feriados), 'Sim')
  assert.equal(computeVistadoD1(brt('2026-11-21T09:00:00'), brt('2026-11-24T13:00:00'), feriados), 'Não')
})

test('sem vistagem: null', () => {
  assert.equal(computeVistadoD1(brt('2026-11-20T07:43:46'), null, feriados), null)
})
