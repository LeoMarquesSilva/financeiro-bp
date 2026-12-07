import test from 'node:test'
import assert from 'node:assert/strict'
import './support/registerSrcAlias.ts'

const { agruparClientesInativos } = await import(
  '../src/features/eficiencia/utils/apresentacaoClientesInativos.ts'
)

const linha = (data_saida: string | null, grupo_cliente: string | null, categoria = 'Cliente inativo') => ({
  data_saida,
  grupo_cliente,
  categoria,
})

test('conta cada grupo uma vez, no mês da primeira saída do ano', () => {
  const r = agruparClientesInativos(
    [
      linha('2026-10-20', 'Grupo Le Blog'),
      linha('2026-12-02', 'Grupo Le Blog'),
      linha('2026-12-02', 'grupo le blog'),
      linha('2026-12-02', 'Grupo Alfa'),
    ],
    2026,
  )
  assert.equal(r.total, 2)
  assert.deepEqual(r.mensal[9], { mes: 10, mesLabel: r.mensal[9]!.mesLabel, qtd: 1, grupos: ['Le Blog'] })
  assert.deepEqual(r.mensal[11]!.grupos, ['Alfa'])
  assert.deepEqual(
    r.mensalAtivo.map((m: { mes: number }) => m.mes),
    [10, 12],
  )
})

test('ignora outro ano, sem data, sem grupo e outra categoria', () => {
  const r = agruparClientesInativos(
    [
      linha('2025-12-31', 'Grupo Antigo'),
      linha(null, 'Grupo Sem Data'),
      linha('2026-05-10', null),
      linha('2026-05-10', 'Grupo Outro', 'Prospect'),
      linha('2026-05-10', 'Grupo Vale', ''),
    ],
    2026,
  )
  assert.equal(r.total, 1)
  assert.deepEqual(r.mensal[4]!.grupos, ['Vale'])
})

test('saída em 2025 não tira o grupo de 2026 (conta a 1ª saída dentro do ano)', () => {
  const r = agruparClientesInativos(
    [linha('2025-03-01', 'Grupo Beta'), linha('2026-08-15', 'Grupo Beta')],
    2026,
  )
  assert.equal(r.total, 1)
  assert.equal(r.mensal[7]!.qtd, 1)
})
