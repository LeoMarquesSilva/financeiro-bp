import test from 'node:test'
import assert from 'node:assert/strict'
import { soma } from '../src/features/planejamento/utils/areasPlanejamento.ts'
import { montarBaseRealizada, projetarAno, type BaseAno } from '../src/features/planejamento/utils/planejamentoBase.ts'
import { totalLinhaCaixa } from '../src/features/planejamento/utils/planejamentoCaixa.ts'
import { normalizarPremissas, premissasPadrao, simular, type Premissas } from '../src/features/planejamento/utils/planejamentoCalc.ts'
import { despesasPorCentro, lerRegrasDespesas, projetarDespesas, regraPlanilha } from '../src/features/planejamento/utils/planejamentoDespesas.ts'
import { limparTermos, montarTitulosCusto, naoRecorrentes, termoNaDescricao, type PlanPagamentoRow } from '../src/features/planejamento/utils/planejamentoTitulos.ts'

const PESSOAS = ['8.1.01', '8.1.02', '8.2.', '8.3.', '8.4.', '8.5.', '8.7.']
const pg = (mes: number, departamento: string, conta_numero: string, valor: number, descricao = ''): PlanPagamentoRow => ({
  mes, departamento, conta_numero: `${conta_numero}.000`, plano_contas: `Conta ${conta_numero}`, grupo_conta: 'DESPESAS', descricao, valor,
})
const todoMes = (departamento: string, conta: string, valor: (m: number) => number) =>
  Array.from({ length: 12 }, (_, i) => pg(i + 1, departamento, conta, valor(i + 1)))

function base(titulos: PlanPagamentoRow[], fechado = 11): BaseAno {
  const vazia = projetarAno(montarBaseRealizada(2026, [], []), fechado, {} as never)
  return { ...vazia, titulos: montarTitulosCusto(titulos, fechado, PESSOAS) }
}
const padrao = () => premissasPadrao({ aliquotaPct: 6.49, inadimplenciaMetaPct: 10 })
const linha = (titulos: PlanPagamentoRow[], id: string, e: Partial<Premissas['escritorio']> = {}) => {
  const l = projetarDespesas(base(titulos), { ...padrao().escritorio, ...e }).linhas.find((x) => x.id === id)
  assert.ok(l, id)
  return l
}
const perto = (a: number, b: number, msg = '') => assert.ok(Math.abs(a - b) < 0.005, `${msg} ${a} ≠ ${b}`)

test('regras da planilha: média com inflação, custas sem reajuste, folha de outubro e aluguel reajustado em julho', () => {
  const t = [
    ...todoMes('T.I.', '9.1.01', (m) => m * 100), // jan–out: 5.500
    ...todoMes('Cível', '5.6.02', () => 200),
    ...todoMes('Cível', '8.1.01', (m) => (m === 10 ? 20_000 : 18_000)),
    ...todoMes('Facilities', '8.1.02', (m) => (m >= 10 ? 5_000 : 4_000)),
    ...todoMes('Facilities', '5.13.01', () => 10_000),
  ]
  perto(soma(linha(t, 'T.I.|9.1.01').serie), (5_500 / 10) * 1.05 * 12, 'média + 5%')
  perto(soma(linha(t, 'Cível|5.6.02').serie), 200 * 12, 'custas')
  perto(soma(linha(t, 'Cível|8.1.01').serie), 20_000 * 1.05 * 12, 'folha das áreas')
  perto(soma(linha(t, 'Facilities|8.1.02').serie), 5_000 * 1.06 * 12, 'dissídio das indiretas')
  perto(soma(linha(t, 'Facilities|5.13.01').serie), 10_000 * 6 + 10_500 * 6, 'aluguel')
  // Mês-base depois do último mês fechado usa o último fechado.
  perto(soma(linha(t, 'T.I.|9.1.01', { mesBase: 12 }).serie), (6_600 / 11) * 1.05 * 12, 'limitado a novembro')
  perto(linha(t, 'Cível|8.1.01', { mesReajuste: 4 }).serie[2], 20_000, 'antes do mês do reajuste')
})

test('encargos seguem a proporção da folha; rescisões, férias e exceções não continuam; auxílio educacional é fixo', () => {
  const t = [
    ...todoMes('Cível', '8.1.01', (m) => (m === 10 ? 20_000 : 10_000)), // jan–out: 110 mil
    ...todoMes('Cível', '8.3.02', () => 1_100), // 10% da folha
    pg(5, 'Cível', '8.7.06', 30_000),
    pg(6, 'Cível', '8.2.04', 8_000),
    ...todoMes('Trabalhista', '8.4.06', () => 600),
    ...todoMes('Contratos', '8.4.06', () => 600),
  ]
  perto(soma(linha(t, 'Cível|8.3.02').serie), 20_000 * 0.1 * 1.05 * 12, 'INSS')
  for (const id of ['Cível|8.7.06', 'Cível|8.2.04', 'Trabalhista|8.4.06']) assert.equal(soma(linha(t, id).serie), 0, id)
  perto(soma(linha(t, 'Contratos|8.4.06').serie), 600 * 1.05 * 12)
  perto(soma(linha(t, 'Cível|8.4.05').serie), 12_000, 'verba mesmo sem gasto em 2026')
  perto(soma(linha(t, 'R.H.|8.4.05').serie), 3_000)
  assert.equal(regraPlanilha('Sócio Fundador', '5.6.02.000', true).regra, 'nao')
})

test('a festa de 10 anos fica em 2026 e não entra em 2027; conta de compensação não entra em nenhum', () => {
  const t = [
    ...todoMes('Facilities', '8.5.04', () => 1_000),
    pg(9, 'Facilities', '8.5.04', 67_000, 'FESTA 10 ANOS BP'),
    pg(10, 'Facilities', '8.5.04', 52_000, 'Festa 10  Anós BP'),
    ...todoMes('Conta Corrente Clientes', '5.6.02', () => 33_000),
  ]
  const l = linha(t, 'Facilities|8.5.04')
  assert.equal(l.pago, 129_000)
  assert.equal(l.fora, 119_000)
  perto(soma(l.serie), 1_000 * 1.05 * 12)
  const r = simular(base(t), padrao())
  perto(totalLinhaCaixa(r.escritorio.caixa, 'estrutura'), 1_000 * 1.05 * 12 + 4 * 3_000, 'eventos + auxílio das indiretas')
  assert.ok(!r.despesas.linhas.some((x) => x.centro === 'Conta Corrente Clientes'))
  // Sem o texto na premissa, volta para a média.
  perto(soma(linha(t, 'Facilities|8.5.04', { naoRecorrentes: [] }).serie), 12_900 * 1.05 * 12)
  assert.equal(naoRecorrentes(base(t).titulos!, ['10 anos']).length, 2)
})

test('textos da premissa: palavra inteira no começo, sem acento, sem repetidos nem curtos', () => {
  assert.equal(termoNaDescricao('Contrato de 110 anos', ['10 anos']), null)
  assert.equal(termoNaDescricao('MULTA REF. quebra de contrato', ['multa ref']), 'multa ref')
  assert.deepEqual(limparTermos([' 10  anos ', '10 ANOS', 'ab', '', 3]), ['10 anos'])
})

test('cenário: regra trocada, valor fixo e limpeza do que é inválido', () => {
  const t = todoMes('T.I.', '9.1.01', () => 1_000)
  const p = normalizarPremissas(
    { escritorio: { mesBase: 11, regrasDespesas: { 'T.I.|9.1.01': { regra: 'valor', valorAno: 24_000 }, x: { regra: 'inventada' }, y: null } } },
    padrao(),
  )
  assert.deepEqual(p.escritorio.regrasDespesas, { 'T.I.|9.1.01': { regra: 'valor', valorAno: 24_000 } })
  assert.equal(p.escritorio.mesBase, 11)
  const l = projetarDespesas(base(t), p.escritorio).linhas.find((x) => x.id === 'T.I.|9.1.01')!
  perto(soma(l.serie), 24_000)
  assert.deepEqual([l.alterada, l.planilha.regra], [true, 'media'])
  assert.deepEqual(lerRegrasDespesas({ a: { regra: 'valor', valorAno: 'abc' }, b: { regra: 'nao' } }), {
    a: { regra: 'valor', valorAno: null },
    b: { regra: 'nao', valorAno: null },
  })
  // Cenário salvo antes desta premissa abre com a da planilha.
  const antigo = normalizarPremissas({ escritorio: { reajustePct: 5 } }, padrao()).escritorio
  assert.deepEqual([antigo.mesBase, antigo.inflacaoPct, antigo.reajusteIndiretasPct, antigo.naoRecorrentes], [10, 5, 6, ['10 anos', 'multa ref']])
})

test('os blocos do DRE somam as contas, e os centros saem na ordem da planilha', () => {
  const t = [
    ...todoMes('Facilities', '5.13.01', () => 10_000),
    ...todoMes('Operações Legais', '8.1.01', () => 7_000),
    ...todoMes('Cível', '8.1.01', () => 5_000),
    ...todoMes('Cível', '5.8.01', () => 300),
    ...todoMes('Sócio Fundador', '8.1.03', () => 50_000),
  ]
  const r = simular(base(t), padrao())
  const bloco = (b: string) => soma(r.despesas.linhas.filter((l) => l.bloco === b).map((l) => soma(l.serie)))
  perto(soma(r.areas.civel.pessoas), bloco('civel.pessoas'))
  perto(soma(r.areas.civel.demais), bloco('civel.demais'))
  perto(totalLinhaCaixa(r.escritorio.caixa, 'controladoria'), bloco('controladoria'))
  perto(totalLinhaCaixa(r.escritorio.caixa, 'socios'), 600_000, 'pró-labore repete outubro')
  const centros = despesasPorCentro(r.despesas).map((c) => c.centro)
  assert.ok(centros.indexOf('Cível') < centros.indexOf('Operações Legais (Controladoria)'))
  assert.ok(centros.indexOf('Operações Legais (Controladoria)') < centros.indexOf('Facilities'))
  assert.equal(centros.at(-1), 'Sócio Fundador')
})

test('sem os títulos do VIOS, cada bloco repete 2026 com o reajuste', () => {
  const b = { ...base([]), titulos: null }
  b.outros = b.outros.map(() => 100_000)
  const d = projetarDespesas(b, padrao().escritorio)
  assert.equal(d.porConta, false)
  perto(soma(d.serie('socios')), 1_200_000)
})
