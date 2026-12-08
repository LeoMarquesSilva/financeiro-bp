import test from 'node:test'
import assert from 'node:assert/strict'
import './support/registerSrcAlias.ts'

const { buildApresentacaoBonus, periodoInadimplenciaBonus } = await import(
  '../src/features/eficiencia/utils/apresentacaoBonus.ts'
)
const { montarDashboardInadimplenciaPeriodo } = await import(
  '../src/features/receita/utils/receitaInadimplenciaCalc.ts'
)

test('período da inadimplência corta no último mês disponível', () => {
  assert.deepEqual(periodoInadimplenciaBonus(6, 12, 11), { mesInicio: 6, mesFim: 11 })
  assert.deepEqual(periodoInadimplenciaBonus(6, 11, 11), { mesInicio: 6, mesFim: 11 })
  assert.deepEqual(periodoInadimplenciaBonus(11, 6, 11), { mesInicio: 6, mesFim: 11 })
  assert.equal(periodoInadimplenciaBonus(12, 12, 11), null)
})

test('bônus usa o Resultado % do período na inadimplência, não o último mês', () => {
  const bonus = buildApresentacaoBonus(null, null, 2026, 6, 11, null, 13.32)
  const inad = bonus.indicadores.find((r: { id: string }) => r.id === 'inadimplencia')
  assert.equal(inad?.resultado, 13.32)
  assert.equal(inad?.bateu, false) // meta: no máximo 10%
  const semDado = buildApresentacaoBonus(null, null, 2026, 6, 11, null, null)
  assert.equal(semDado.indicadores.find((r: { id: string }) => r.id === 'inadimplencia')?.resultado, null)
})

test('Resultado % do período: saldo dos grupos ÷ previsto do período, com seleção salva', () => {
  const evolucao = [
    { mes: 6, mes_label: 'jun', valor: 100, previsto: 1000, pct: 10, congelado: true },
    { mes: 7, mes_label: 'jul', valor: 300, previsto: 1000, pct: 30, congelado: true },
  ]
  const data = {
    ano: 2026,
    mes_inicio: 6,
    mes_fim: 7,
    mes_max_disponivel: 11,
    periodo_label: '',
    valor_total_periodo: 260,
    pct_periodo: 13,
    top5: [],
    top5_total: 0,
    top5_pct: 0,
    evolucao,
    destaque_reducao_pct: null,
  }
  const gruposPeriodo = [
    { grupo_cliente: 'A', valor: 200, qtd_meses: 2, qtd_clientes: 1 },
    { grupo_cliente: 'B', valor: 66.4, qtd_meses: 1, qtd_clientes: 1 },
  ]
  const todos = montarDashboardInadimplenciaPeriodo(data as never, gruposPeriodo, {}, {}, null)
  assert.equal(todos.pct_periodo, 13.32) // 266,40 ÷ 2.000
  const soA = montarDashboardInadimplenciaPeriodo(data as never, gruposPeriodo, {}, {}, new Set(['A']))
  assert.equal(soA.pct_periodo, 10)
  assert.equal(soA.clientes_ajustado, true)
})
