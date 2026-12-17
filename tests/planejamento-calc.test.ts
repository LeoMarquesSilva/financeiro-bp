import test from 'node:test'
import assert from 'node:assert/strict'
import { AREA_KEYS_2027, rotuloMesesProjetados, soma } from '../src/features/planejamento/utils/areasPlanejamento.ts'
import {
  aplicarAjusteReceita,
  estimarImpostoPelaTaxa,
  mePorAreaPlanejamento,
  montarBaseRealizada,
  projetarAno,
  totaisArea,
} from '../src/features/planejamento/utils/planejamentoBase.ts'
import {
  desdobrarCrescimento,
  linhasMetasOficiais,
  normalizarPremissas,
  premissasPadrao,
  simular,
} from '../src/features/planejamento/utils/planejamentoCalc.ts'
import {
  linhasMetasOperacionais,
  metaEfetivaArea,
  valoresJuridico,
} from '../src/features/planejamento/utils/indicadoresOperacionais.ts'
import { bonusEmbutido2026, montarFolhaBonus, type LancamentoPessoa } from '../src/features/planejamento/utils/planejamentoBonus.ts'
import { carteiraMeta, type DadosCarteira } from '../src/features/planejamento/utils/planejamentoCarteira.ts'
import { linhasCaixaAno, linhasCaixaMensais, opexMensal, taxaImpostoPago, totalLinhaCaixa } from '../src/features/planejamento/utils/planejamentoCaixa.ts'
import { somarResultadoCaixa, type ReceitaComissaoRow } from '../src/features/receita/utils/receitaResultadoCaixa.ts'
import type { ReceitaResultadoCaixaMesRow } from '../src/features/receita/types/receita.types.ts'
import type { PlanMargemRow, PlanOpexBlocosRow } from '../src/features/planejamento/types.ts'

/** Sem inflação nem dissídio e com as saídas fora do OPEX iguais a 2026: deixa as contas dos testes diretas. */
const SEM_REAJUSTE = { reajustePct: 0, inflacaoPct: 0, reajusteIndiretasPct: 0, variacaoForaOpexPct: 0 }

function margemRow(area_key: string, mes: number, over: Partial<PlanMargemRow> = {}): PlanMargemRow {
  return {
    area_key,
    mes,
    receita_bruta: 100_000,
    base_nf: 50_000,
    aliquota: 16,
    aliquota_herdada: false,
    impostos: 8_000,
    desp_pessoas: 30_000,
    desp_demais: 10_000,
    desp_operacionais: 40_000,
    pct_controladoria: 10,
    origem_controladoria: 'legal_ops',
    desp_controladoria: 5_000,
    pessoas_reclassificadas: 0,
    ...over,
  }
}

function opexRow(mes: number): PlanOpexBlocosRow {
  return { mes, areas: 0, controladoria: 60_000, estrutura: 20_000, outros: 0, total: 0, pessoas_reclassificadas: 0, pessoas_sem_match: 0 }
}

function baseUmaArea(meses = 12, over: (m: number) => Partial<PlanMargemRow> = () => ({})) {
  const rows = Array.from({ length: meses }, (_, i) => margemRow('civel', i + 1, over(i + 1)))
  const opex = Array.from({ length: 12 }, (_, i) => opexRow(i + 1))
  return montarBaseRealizada(2026, rows, opex)
}

test('margem de contribuição = receita − imposto − pessoas − demais − Controladoria; % sobre a líquida', () => {
  const base = baseUmaArea()
  const t = totaisArea(base.areas.civel)
  assert.equal(t.receita, 1_200_000)
  assert.equal(t.margem, 12 * (100_000 - 8_000 - 30_000 - 10_000 - 5_000))
  assert.ok(Math.abs((t.margemPct ?? 0) - (t.margem / (t.receita - t.impostos)) * 100) < 1e-9)
})

test('projeção 2026: receita pela ME, imposto pela taxa efetiva, custos repetem o último mês fechado', () => {
  const base = baseUmaArea(10, (m) => (m === 10 ? { desp_pessoas: 33_000 } : {}))
  const me = mePorAreaPlanejamento({ civel: { 11: 120_000, 12: 90_000 } }, base, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  const p = projetarAno(base, 10, me)
  assert.equal(p.areas.civel.receita[10], 120_000)
  assert.equal(p.areas.civel.receita[11], 90_000)
  assert.ok(Math.abs(p.areas.civel.impostos[10] - 120_000 * 0.08) < 1e-6)
  assert.equal(p.areas.civel.pessoas[10], 33_000)
  assert.equal(p.areas.civel.pessoas[11], 33_000)
  assert.deepEqual(p.projetado.slice(9), [false, true, true])
})

test('ME de "outras" vai toda para Tributário: Distressed Deals está encerrada e não recebe ME', () => {
  const rows = [margemRow('add', 1, { receita_bruta: 300 }), margemRow('tributario', 1, { receita_bruta: 100 })]
  const base = montarBaseRealizada(2026, rows, [])
  const me = mePorAreaPlanejamento({ outras: { 11: 1000 } }, base, [1])
  assert.equal(me.add[11] ?? 0, 0)
  assert.equal(me.tributario[11], 1000)
})

test('imposto 2025 estimado pela taxa efetiva de 2026 da área', () => {
  const b26 = baseUmaArea()
  const b25 = montarBaseRealizada(2025, [margemRow('civel', 1, { receita_bruta: 50_000, impostos: 0 })], [])
  const est = estimarImpostoPelaTaxa(b25, b26, [1, 2, 3])
  assert.ok(est.impostoEstimado)
  assert.ok(Math.abs(est.areas.civel.impostos[0] - 50_000 * 0.08) < 1e-6)
  assert.equal(est.areas.civel.impostosNf[0], 0)
})

test('ajuste provisório da receita 2025 soma por área e no sem área, e o imposto estimado segue a receita ajustada', () => {
  const b26 = baseUmaArea()
  const b25 = montarBaseRealizada(
    2025,
    [margemRow('civel', 9, { receita_bruta: 50_000, impostos: 0 }), margemRow('sem_area', 9, { receita_bruta: 4_000 })],
    [],
  )
  const fonte = 'controle'
  const ajustada = aplicarAjusteReceita(b25, [
    { mes: 9, area_key: 'civel', valor: 195_700, fonte },
    { mes: 9, area_key: 'insolvencia', valor: -10_000, fonte },
    { mes: 9, area_key: 'sem_area', valor: -1_000, fonte },
  ])
  assert.equal(ajustada.areas.civel.receita[8], 245_700)
  assert.equal(ajustada.areas.insolvencia.receita[8], -10_000)
  assert.equal(ajustada.semArea[8], 3_000)
  assert.equal(ajustada.ajusteReceita?.total[8], 184_700)
  assert.equal(b25.areas.civel.receita[8], 50_000, 'não altera a base original')
  const est = estimarImpostoPelaTaxa(ajustada, b26, [1, 2, 3])
  assert.ok(Math.abs(est.areas.civel.impostos[8] - 245_700 * 0.08) < 1e-6)
  assert.ok(est.ajusteReceita, 'o ajuste continua marcado depois de estimar o imposto')
  assert.equal(aplicarAjusteReceita(b25, []).ajusteReceita, null)
})

test('simulador: crescimento, receita nova, sazonalidade, alíquota, reajuste e contratações', () => {
  const base = baseUmaArea(12, (m) => ({ receita_bruta: m === 12 ? 200_000 : 100_000 }))
  const pad = premissasPadrao({ aliquotaPct: 10, inadimplenciaMetaPct: 10 })
  const prem = normalizarPremissas(
    {
      escritorio: { ...SEM_REAJUSTE, aliquotaPct: 10, reajustePct: 5, mesReajuste: 7, inadimplenciaMetaPct: 10, distribuicao: 'sazonal' },
      areas: { civel: { crescimentoPct: 10, receitaNova: 130_000, contratacoes: 2, custoContratacao: 10_000, mesInicioContratacao: 4 } },
    },
    pad,
  )
  const r = simular(base, prem)
  const a = r.areas.civel
  const baseAno = 1_300_000
  assert.equal(a.receitaBaseAno, baseAno)
  assert.ok(Math.abs(a.receitaAno - (baseAno * 1.1 + 130_000)) < 1e-6)
  // Dezembro pesa 2/13 da receita 2026.
  assert.ok(Math.abs(a.receita[11] - a.receitaAno * (200_000 / baseAno)) < 1e-6)
  assert.ok(Math.abs(soma(a.receita) - a.receitaAno) < 1e-6)
  // A inadimplência desconta da receita projetada; o imposto incide só sobre o que entra.
  assert.ok(Math.abs(a.receitaBrutaAno - a.receitaAno * 0.9) < 1e-6)
  assert.ok(Math.abs(a.impostos[0] - a.receita[0] * 0.9 * 0.1) < 1e-6)
  assert.equal(a.pessoas[0], 30_000)
  assert.equal(a.pessoas[3], 30_000 + 20_000)
  assert.ok(Math.abs(a.pessoas[6] - (30_000 * 1.05 + 20_000)) < 1e-6)
  // A Controladoria vai inteira para as áreas ativas (aqui só o Cível tem rateio): a soma das margens é a margem do DRE.
  assert.equal(a.controladoria[0], 60_000)
  assert.ok(Math.abs(totalLinhaCaixa(r.escritorio.caixa, 'margem') - soma(AREA_KEYS_2027.map((k) => r.areas[k].margemAno))) < 1e-6)
  // EBITDA = margens − estrutura − sócios.
  const operacional = linhasCaixaMensais(r.escritorio.caixa).find((l) => l.key === 'resultado_operacional')?.valores[0] ?? 0
  assert.ok(Math.abs(operacional - (r.escritorio.margem[0] - 20_000)) < 1e-6)
})

/** Mês do resultado real: OPEX = blocos (40 mil das áreas + 60 mil + 20 mil + 120 mil de sócios) + 9 mil de impostos pagos. */
function caixaRow(mes: number, over: Partial<ReceitaResultadoCaixaMesRow> = {}): ReceitaResultadoCaixaMesRow {
  return {
    ano: 2026, mes, receita: 300_000, opex: 249_000, distribuicao: 30_000, investimentos: 2_000, financeiro: 500,
    deducoes: 100, repasses: 7_000, transferencias: 1_000, compensacao: 0, ...over,
  }
}

function baseComCaixa(meses = 12, over: (m: number) => Partial<ReceitaResultadoCaixaMesRow> = () => ({})) {
  const margem = Array.from({ length: meses }, (_, i) => margemRow('civel', i + 1, { receita_bruta: 300_000 }))
  const opex = Array.from({ length: 12 }, (_, i) => ({ ...opexRow(i + 1), outros: 120_000 }))
  const caixa = Array.from({ length: meses }, (_, i) => caixaRow(i + 1, over(i + 1)))
  // 3 mil de comissões por mês, lançadas nas despesas do Cível (1% da receita).
  const comissoes: ReceitaComissaoRow[] = Array.from({ length: meses }, (_, i) => ({ ano: 2026, mes: i + 1, departamento: 'Cível', valor: 3_000 }))
  return { base: montarBaseRealizada(2026, margem, opex, caixa, comissoes), caixa }
}

test('DRE: linhas na ordem das planilhas do DL, com os valores do resultado real; as despesas até o EBITDA somam o OPEX', () => {
  const { base, caixa } = baseComCaixa()
  const real = somarResultadoCaixa(caixa, 2026, 1, 12)
  const linhas = linhasCaixaAno(base.caixa, base.caixa)
  assert.deepEqual(
    linhas.map((l) => l.key),
    [
      'receita', 'impostos', 'comissoes', 'receita_liquida', 'operacionais', 'pessoas', 'demais', 'controladoria', 'margem', 'indiretas', 'estrutura',
      'socios', 'resultado_operacional', 'irpj', 'csll', 'resultado', 'financeiro', 'deducoes', 'investimentos', 'fluxo_caixa_livre', 'distribuicao',
      'geracao_caixa_liquida',
    ],
  )
  const v = (key: string) => linhas.find((l) => l.key === key)?.atual
  assert.equal(v('receita'), real.receita)
  assert.equal(v('impostos'), 12 * 9_000)
  assert.equal(v('comissoes'), 12 * 3_000)
  assert.equal(v('receita_liquida'), 12 * 288_000)
  assert.equal(v('demais'), 12 * 7_000, 'a comissão sai das demais despesas da área')
  assert.equal(v('margem'), 12 * (288_000 - 37_000 - 60_000))
  assert.equal(v('indiretas'), 12 * 140_000)
  assert.equal(v('resultado_operacional'), real.receita - real.opex)
  assert.equal(v('irpj'), null, 'no Simples, IRPJ e CSLL estão dentro do DAS')
  assert.equal(v('geracao_caixa_liquida'), real.receita - real.opex - real.financeiro - real.deducoes - real.investimentos - real.distribuicao)
  assert.equal(soma(opexMensal(base.caixa)), real.opex)
  assert.ok(Math.abs(taxaImpostoPago(base.caixa, [1, 2]) - 0.03) < 1e-12)
})

test('comissões fora das áreas saem do bloco em que foram lançadas e continuam no DRE', () => {
  const base = montarBaseRealizada(2026, [margemRow('civel', 1)], [opexRow(1)], [caixaRow(1)], [
    { ano: 2026, mes: 1, departamento: 'Facilities', valor: 2_000 },
    { ano: 2025, mes: 1, departamento: 'Facilities', valor: 9_999 },
  ])
  assert.equal(base.estrutura[0], 18_000)
  assert.equal(base.comissoesSemArea[0], 2_000)
  assert.equal(base.areas.civel.comissoes[0], 0)
  assert.equal(base.caixa.comissoes[0], 2_000)
})

test('resultado de caixa: mês projetado usa a ME, a taxa de imposto paga e a média das saídas fora do OPEX', () => {
  const { base } = baseComCaixa(10, (m) => (m === 10 ? { distribuicao: 130_000 } : {}))
  const p = projetarAno(base, 10, mePorAreaPlanejamento({ civel: { 11: 400_000, 12: 200_000 } }, base, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]))
  assert.equal(p.caixa.receita[9], 300_000)
  assert.equal(p.caixa.receita[10], 400_000)
  assert.ok(Math.abs(p.caixa.impostos[10] - 12_000) < 1e-6)
  assert.equal(p.caixa.comissoes[10], 3_000)
  assert.equal(p.caixa.socios[11], 120_000)
  assert.ok(Math.abs(p.caixa.distribuicao[10] - 40_000) < 1e-6)
  assert.ok(Math.abs(opexMensal(p.caixa)[10] - (40_000 + 60_000 + 20_000 + 120_000 + 12_000)) < 1e-6)
})

test('DRE 2027: inadimplência descontada antes dos impostos e comissões; IRPJ e CSLL depois do EBITDA; variações seguem as premissas', () => {
  const { base } = baseComCaixa()
  const prem = premissasPadrao({ aliquotaPct: 10, inadimplenciaMetaPct: 10 })
  Object.assign(prem.escritorio, SEM_REAJUSTE)
  const r0 = simular(base, prem).escritorio
  const linhas = linhasCaixaAno(r0.caixa, base.caixa)
  assert.deepEqual(linhas.slice(0, 6).map((l) => l.key), ['receita_projetada', 'inadimplencia', 'receita', 'impostos', 'comissoes', 'receita_liquida'])
  const v = (key: string) => (linhas.find((l) => l.key === key)?.atual ?? NaN) / 12
  const perto = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`)
  perto(v('receita_projetada'), 300_000)
  perto(v('inadimplencia'), 30_000)
  perto(v('receita'), 270_000)
  perto(v('impostos'), 27_000)
  perto(v('comissoes'), 2_700) // 1% de 2026 sobre o que entra
  perto(v('receita_liquida'), 240_300)
  perto(v('margem'), 240_300 - 37_000 - 60_000)
  const ebitda = 143_300 - 140_000
  perto(v('resultado_operacional'), ebitda)
  const irCs = 243_000 * 0.089 + 243_000 * 0.0326
  perto(v('resultado'), ebitda - irCs)
  perto(v('geracao_caixa_liquida'), ebitda - irCs - 2_600 - 30_000)
  perto(r0.resultadoOperacionalAno, 12 * ebitda)
  assert.equal(linhas.find((l) => l.key === 'inadimplencia')?.anterior, null, '2026 já é o recebido')

  Object.assign(prem.escritorio, { variacaoSociosPct: 10, variacaoEstruturaPct: 5, variacaoForaOpexPct: 100, variacaoDistribuicaoPct: -50, irpjPct: 0, csllPct: 0 })
  prem.areas.civel.comissaoPct = 0
  const r = simular(base, prem).escritorio
  perto(r.resultadoOperacionalAno, r0.resultadoOperacionalAno - 12 * (12_000 + 1_000) + 12 * 2_700)
  perto(totalLinhaCaixa(r.caixa, 'distribuicao'), 12 * 15_000)
  perto(r.geracaoCaixaAno, r.resultadoOperacionalAno - 12 * (5_200 + 15_000))
  // Cenário salvo antes destas premissas: usa o padrão da planilha de orçamento (sem saídas fora do OPEX) e as taxas iniciais de IRPJ e CSLL.
  const antigo = normalizarPremissas({ escritorio: { variacaoEstruturaPct: 5 } }, premissasPadrao({ aliquotaPct: 10, inadimplenciaMetaPct: 10 }))
  assert.deepEqual([antigo.escritorio.variacaoSociosPct, antigo.escritorio.variacaoForaOpexPct, antigo.escritorio.variacaoDistribuicaoPct], [0, -100, 0])
  assert.deepEqual([antigo.escritorio.irpjPct, antigo.escritorio.csllPct, antigo.areas.civel.comissaoPct], [8.9, 3.26, null])
})

test('alíquota: cenário gravado até a versão 2 abre com a padrão; da versão 3 em diante vale a gravada', () => {
  const pad = premissasPadrao({ aliquotaPct: 6.49, inadimplenciaMetaPct: 10 })
  assert.equal(normalizarPremissas({ versao: 2, escritorio: { aliquotaPct: 5.79 } }, pad).escritorio.aliquotaPct, 6.49)
  assert.equal(normalizarPremissas({ versao: 3, escritorio: { aliquotaPct: 7 } }, pad).escritorio.aliquotaPct, 7)
  assert.equal(normalizarPremissas({ versao: 3, escritorio: { aliquotaPct: 0 } }, pad).escritorio.aliquotaPct, 0)
})

test('rótulo dos meses projetados acompanha o último mês fechado', () => {
  assert.equal(rotuloMesesProjetados(10), 'nov–dez')
  assert.equal(rotuloMesesProjetados(11), 'dez')
  assert.equal(rotuloMesesProjetados(12), '')
})

test('distribuição linear divide a receita do ano em 12 partes iguais', () => {
  const base = baseUmaArea(12, (m) => ({ receita_bruta: m * 1000 }))
  const prem = premissasPadrao({ aliquotaPct: 0, inadimplenciaMetaPct: 0 })
  prem.escritorio.distribuicao = 'linear'
  const r = simular(base, prem)
  assert.ok(Math.abs(r.areas.civel.receita[0] - r.areas.civel.receita[11]) < 1e-6)
})

test('premissas salvas incompletas são completadas com o padrão', () => {
  const pad = premissasPadrao({ aliquotaPct: 6, inadimplenciaMetaPct: 10 })
  const p = normalizarPremissas({ areas: { civel: { crescimentoPct: '12' } }, operacionais: { sla_protocolo: { escritorio: 90, areas: { Cível: '' } } } }, pad)
  assert.equal(p.areas.civel.crescimentoPct, 12)
  assert.equal(p.areas.trabalhista.crescimentoPct, null, 'área sem % salvo fica no automático')
  assert.equal(p.escritorio.crescimentoReceitaPct, null, 'cenário antigo com % por área: sem meta do escritório')
  assert.equal(normalizarPremissas({}, pad).escritorio.crescimentoReceitaPct, 0)
  assert.equal(p.escritorio.aliquotaPct, 6)
  assert.equal(p.operacionais.sla_protocolo.escritorio, 90)
  assert.equal(p.operacionais.sla_protocolo.areas['Cível'], null)
})

test('metas oficiais: 12 meses × áreas ativas (sem Distressed Deals), e metas operacionais do escritório e por área', () => {
  const base = baseUmaArea()
  const r = simular(base, premissasPadrao({ aliquotaPct: 10, inadimplenciaMetaPct: 8 }))
  const linhas = linhasMetasOficiais(r, 8)
  assert.equal(linhas.length, 12 * AREA_KEYS_2027.length)
  assert.ok(!linhas.some((l) => l.area_key === 'add'))
  const ops = linhasMetasOperacionais({ sla_protocolo: { escritorio: 90, areas: { 'Cível': 92, Trabalhista: null } } })
  assert.deepEqual(
    ops.map((l) => [l.indicador, l.area_key, l.meta]),
    [
      ['sla_protocolo', null, 90],
      ['sla_protocolo', 'Cível', 92],
    ],
  )
  assert.equal(metaEfetivaArea({ escritorio: 90, areas: { 'Cível': 92 } }, 'Trabalhista'), 90)
  assert.equal(metaEfetivaArea({ escritorio: 90, areas: { 'Cível': 92 } }, 'Cível'), 92)
})

test('indicadores jurídicos: acumulado é a soma das razões, não a média dos meses', () => {
  const v = valoresJuridico({
    slaProtocolo: [
      { mes: 1, qtd_d1: 9, qtd_fatal: 1, qtd_total: 10, pct_eficiencia: 90, meta: 85 },
      { mes: 2, qtd_d1: 50, qtd_fatal: 50, qtd_total: 100, pct_eficiencia: 50, meta: 85 },
    ],
    eficienciaProtocolo: [],
    agendamento: [],
    slaVistagemRisco: [],
    slaVistagemComum: [],
    treinamentos: { minutos_lancados: 1680, pessoas_ativas: 2, meta_minutos: 1680, pct_atingimento: 100 },
    treinamentosMensal: [],
    turnover: null,
    gestaoPdiMensal: [],
  })
  assert.equal(v.sla_protocolo?.mensal[0], 90)
  assert.ok(Math.abs((v.sla_protocolo?.acumulado ?? 0) - (59 / 110) * 100) < 1e-9)
  assert.equal(v.desenvolvimento_equipe?.acumulado, 840)
  assert.equal(v.retencao?.acumulado, null)
})

test('área encerrada (Distressed Deals) não tem projeção em 2027; com meta de 0% as automáticas cobrem a receita dela', () => {
  const rows = [margemRow('add', 1, { receita_bruta: 50_000 }), margemRow('civel', 1, { receita_bruta: 100_000 })]
  const base = montarBaseRealizada(2026, rows, [])
  const p = premissasPadrao({ aliquotaPct: 10, inadimplenciaMetaPct: 10 })
  p.areas.add.crescimentoPct = 50
  p.areas.add.receitaNova = 1_000
  const r = simular(base, p)
  assert.equal(r.areas.add.receitaAno, 0)
  assert.equal(soma(r.areas.add.margem), 0)
  assert.equal(r.areas.add.receitaBaseAno, 50_000)
  assert.equal(r.escritorio.receitaBaseAno, 150_000)
  // Meta de 0%: o escritório mantém 150 mil, então o Cível (automático) cresce 50%.
  assert.ok(Math.abs(r.escritorio.receitaAno - 150_000) < 1e-6)
  assert.ok(Math.abs((r.areas.civel.crescimentoOrganicoPct ?? 0) - 50) < 1e-9)
  // Sem meta do escritório (cenário antigo), o total é a soma das áreas.
  p.escritorio.crescimentoReceitaPct = null
  assert.equal(simular(base, p).escritorio.receitaAno, 100_000)
})

test('desdobramento: automáticas crescem o mesmo % e fecham a meta; sem automática, mostra a diferença', () => {
  const rows = [
    margemRow('civel', 1, { receita_bruta: 100_000 }),
    margemRow('trabalhista', 1, { receita_bruta: 300_000 }),
    margemRow('insolvencia', 1, { receita_bruta: 600_000 }),
  ]
  const base = montarBaseRealizada(2026, rows, [])
  const p = premissasPadrao({ aliquotaPct: 10, inadimplenciaMetaPct: 10 })
  p.escritorio.crescimentoReceitaPct = 10
  p.areas.insolvencia.crescimentoPct = 20
  p.areas.civel.receitaNova = 10_000
  const d = desdobrarCrescimento(base, p)
  assert.equal(d.metaReceita, 1_100_000)
  // Insolvência fixa em 720 mil; Cível e Trabalhista (400 mil de base + 10 mil de receita nova) fecham 380 mil.
  assert.ok(Math.abs(d.crescimentoAutomaticoPct - ((380_000 - 10_000) / 400_000 - 1) * 100) < 1e-9)
  assert.deepEqual(d.areasAutomaticas.filter((k) => ['civel', 'trabalhista', 'insolvencia'].includes(k)), ['trabalhista', 'civel'])
  assert.ok(Math.abs(d.diferenca) < 1e-6)
  const r = simular(base, p)
  assert.ok(Math.abs(r.escritorio.receitaAno - 1_100_000) < 1e-6)
  assert.equal(r.areas.insolvencia.automatico, false)
  assert.equal(r.areas.civel.automatico, true)
  // Todas fixadas: a soma não fecha e a diferença aparece.
  for (const k of AREA_KEYS_2027) p.areas[k].crescimentoPct = 0
  const d2 = desdobrarCrescimento(base, p)
  assert.equal(d2.areasAutomaticas.length, 0)
  assert.ok(Math.abs(d2.diferenca - (1_010_000 - 1_100_000)) < 1e-6)
})

test('pessoas: várias contratações por área, reajuste e ajustes na equipe atual; ponte soma o custo 2027', () => {
  const base = baseUmaArea()
  const pad = premissasPadrao({ aliquotaPct: 10, inadimplenciaMetaPct: 10 })
  const p = normalizarPremissas(
    {
      escritorio: { reajustePct: 5, mesReajuste: 5 },
      areas: {
        civel: {
          variacaoPessoasPct: -10,
          contratacoes: [
            { descricao: 'Advogado pleno', qtd: 2, custoMensal: 9_000, mesInicio: 3 },
            { descricao: 'Estagiário', qtd: 1, custoMensal: 2_000, mesInicio: 8 },
          ],
        },
      },
    },
    pad,
  )
  const a = simular(base, p).areas.civel
  assert.equal(a.novasPessoas[1], 0)
  assert.equal(a.novasPessoas[2], 2)
  assert.equal(a.novasPessoas[11], 3)
  assert.equal(a.contratacoes[7], 20_000)
  assert.ok(Math.abs(a.pessoas[0] - 27_000) < 1e-9)
  assert.ok(Math.abs(a.pessoas[5] - (27_000 * 1.05 + 18_000)) < 1e-9)
  const ponte = a.pontePessoas
  assert.equal(ponte.base, 360_000)
  assert.ok(Math.abs(ponte.ajustes + 36_000) < 1e-9)
  assert.ok(Math.abs(ponte.reajuste - 27_000 * 0.05 * 8) < 1e-9)
  assert.equal(ponte.contratacoes, 18_000 * 10 + 2_000 * 5)
  assert.ok(Math.abs(ponte.base + ponte.ajustes + ponte.reajuste + ponte.contratacoes - soma(a.pessoas)) < 1e-6)
  // Formato antigo (uma contratação por área) vira uma linha da lista.
  const antigo = normalizarPremissas({ areas: { civel: { contratacoes: 2, custoContratacao: 10_000, mesInicioContratacao: 4 } } }, pad)
  assert.deepEqual(antigo.areas.civel.contratacoes, [{ descricao: '', qtd: 2, custoMensal: 10_000, mesInicio: 4 }])
})

test('cenários prontos: múltiplos do crescimento 25→26, áreas no automático e despesas da planilha; só o Acelerar soma equipe', async () => {
  const { historico25a26, modelosCenario } = await import('../src/features/planejamento/utils/planejamentoModelos.ts')
  const b25 = montarBaseRealizada(2025, [margemRow('civel', 1, { receita_bruta: 100_000, desp_pessoas: 40_000 })], [])
  const b26 = montarBaseRealizada(2026, [margemRow('civel', 1, { receita_bruta: 125_000, desp_pessoas: 44_000 })], [])
  const h = historico25a26(b25, b26)
  assert.ok(Math.abs((h.receitaPct ?? 0) - 25) < 1e-9)
  assert.ok(Math.abs((h.pessoasPct ?? 0) - 10) < 1e-9)
  assert.ok(Math.abs(h.proporcaoPessoas - 0.4) < 1e-9)
  const ms = modelosCenario(h, premissasPadrao({ aliquotaPct: 6, inadimplenciaMetaPct: 10 }), b26)
  assert.deepEqual(ms.map((m) => [m.id, m.crescimentoPct]), [['consolidar', 15], ['ritmo', 25], ['acelerar', 33]])
  const ritmo = ms[1]
  assert.equal(ritmo.nome, 'Manter o ritmo (+25%)')
  assert.equal(ritmo.premissas.escritorio.crescimentoReceitaPct, 25)
  assert.ok(AREA_KEYS_2027.every((k) => ritmo.premissas.areas[k].crescimentoPct === null))
  assert.deepEqual(
    [ritmo.premissas.escritorio.reajustePct, ritmo.premissas.escritorio.inflacaoPct, ritmo.premissas.escritorio.reajusteIndiretasPct],
    [5, 5, 6],
  )
  assert.deepEqual(ms.map((m) => [m.premissas.areas.civel.variacaoDemaisPct, m.premissas.escritorio.variacaoEstruturaPct]), [[0, 0], [0, 0], [5, 3]])
  // Acelerar: pessoas sobem 0,4 × 33% = 13,2%, e o reajuste já cobre 5%: faltam 7,8%, arredondados para 8%.
  assert.deepEqual(ms.map((m) => m.premissas.areas.civel.variacaoPessoasPct), [0, 0, 8])
  const r = simular(b26, ritmo.premissas)
  assert.ok(Math.abs(r.escritorio.receitaAno - 125_000 * 1.25) < 1e-6)
})

function baseDuasAreas() {
  const rows = [
    ...Array.from({ length: 12 }, (_, i) => margemRow('civel', i + 1)),
    ...Array.from({ length: 12 }, (_, i) => margemRow('trabalhista', i + 1, { receita_bruta: 300_000 })),
  ]
  const opex = Array.from({ length: 12 }, (_, i) => ({ ...opexRow(i + 1), outros: 12_000 }))
  return montarBaseRealizada(2026, rows, opex)
}

test('meta em R$: a área fica com o valor, as automáticas fecham a meta do escritório e o R$ não muda com a base', () => {
  const base = baseDuasAreas() // Cível 1,2 mi e Trabalhista 3,6 mi
  const p = premissasPadrao({ aliquotaPct: 10, inadimplenciaMetaPct: 10 })
  p.escritorio.metaReceita = 6_000_000
  p.escritorio.crescimentoReceitaPct = null
  p.areas.civel = { ...p.areas.civel, metaReceita: 1_900_000, receitaNova: 100_000 }
  const r = simular(base, p)
  assert.equal(r.desdobramento.metaReceita, 6_000_000)
  assert.equal(r.areas.civel.receitaAno, 1_900_000) // já com a receita nova
  assert.ok(Math.abs(soma(r.areas.civel.receita) - 1_900_000) < 1e-6)
  assert.ok(Math.abs((r.areas.civel.crescimentoOrganicoPct ?? 0) - 50) < 1e-9) // (1,9 mi − 100 mil) ÷ 1,2 mi
  assert.equal(r.areas.civel.metaEmReais, true)
  assert.equal(r.areas.civel.automatico, false)
  assert.ok(Math.abs(r.areas.trabalhista.receitaAno - 4_100_000) < 1e-6)
  assert.ok(Math.abs(r.desdobramento.diferenca) < 1e-6)

  const menor = montarBaseRealizada(2026, Array.from({ length: 12 }, (_, i) => margemRow('civel', i + 1, { receita_bruta: 50_000 })), [])
  assert.equal(simular(menor, p).areas.civel.receitaAno, 1_900_000)
})

test('meta em R$ vale no lugar do %, também em área sem receita em 2026; cenário antigo continua em %', () => {
  const base = baseDuasAreas()
  const padrao = premissasPadrao({ aliquotaPct: 10, inadimplenciaMetaPct: 10 })
  const p = structuredClone(padrao)
  p.escritorio.crescimentoReceitaPct = 50
  p.areas.civel = { ...p.areas.civel, crescimentoPct: 10, metaReceita: 1_500_000 }
  p.areas.contratos = { ...p.areas.contratos, metaReceita: 240_000 }
  const r = simular(base, p)
  assert.equal(r.areas.civel.receitaAno, 1_500_000)
  assert.equal(r.areas.contratos.receitaAno, 240_000)
  assert.ok(Math.abs(soma(r.areas.contratos.receita) - 240_000) < 1e-6)
  assert.ok(Math.abs(r.escritorio.receitaAno - 4_800_000 * 1.5) < 1e-6)

  const antigo = normalizarPremissas({ escritorio: { crescimentoReceitaPct: 22 }, areas: { civel: { crescimentoPct: 5 } } }, padrao)
  assert.equal(antigo.escritorio.metaReceita, null)
  assert.equal(antigo.areas.civel.metaReceita, null)
  assert.ok(Math.abs(simular(base, antigo).areas.civel.receitaAno - 1_260_000) < 1e-6)
  assert.equal(normalizarPremissas(p, padrao).areas.civel.metaReceita, 1_500_000)
})

test('carteira × meta: gap = (meta − carteira) depois da inadimplência − dinheiro novo; a folga de uma área não cobre a outra', () => {
  const base = baseDuasAreas()
  const p = premissasPadrao({ aliquotaPct: 10, inadimplenciaMetaPct: 10 })
  p.areas.civel.metaReceita = 1_900_000
  p.areas.trabalhista.metaReceita = 3_000_000
  const dados: DadosCarteira = {
    carteira: { civel: 1_000_000, trabalhista: 3_000_000 },
    carteiraSemArea: 0,
    dinheiroNovo: { civel: { recebido: 600_000, faturado: 700_000, receitas: 12 }, trabalhista: { recebido: 800_000, faturado: 900_000, receitas: 8 } },
    dinheiroNovoSemArea: 0,
    profissionais: { civel: 3, trabalhista: 9 },
  }
  const c = carteiraMeta(simular(base, p), p.escritorio, dados)
  const civel = c.areas.civel!
  assert.equal(civel.carteiraLiquida, 900_000)
  assert.equal(civel.metaEntra, 1_710_000)
  assert.equal(civel.faltaTrazer, 810_000)
  assert.equal(civel.gap, 210_000)
  assert.equal(c.areas.trabalhista!.gap, -800_000)
  assert.equal(c.escritorio.gap, -590_000)
  assert.equal(c.gapSemCompensar, 210_000)
  assert.deepEqual(c.areasComGap, ['civel'])
  assert.equal(c.escritorio.dinheiroNovo.receitas, 20)

  // Sem inadimplência é a conta da planilha: dinheiro novo necessário = meta − carteira.
  const semInad = carteiraMeta(simular(base, p), { ...p.escritorio, inadimplenciaMetaPct: 0 }, dados)
  assert.equal(semInad.areas.civel!.faltaTrazer, 900_000)
  assert.equal(semInad.areas.civel!.gap, 300_000)
})

test('receita de equilíbrio: custos + rateios ÷ (1 − impostos − IRPJ − CSLL); as áreas somam o escritório e zeram o resultado', () => {
  const base = baseDuasAreas()
  const p = premissasPadrao({ aliquotaPct: 10, inadimplenciaMetaPct: 10 })
  Object.assign(p.escritorio, SEM_REAJUSTE, { reajustePct: 5, variacaoEstruturaPct: 5, irpjPct: 8, csllPct: 2 })
  const dados: DadosCarteira = { carteira: {}, carteiraSemArea: 0, dinheiroNovo: {}, dinheiroNovoSemArea: 0, profissionais: { civel: 3, trabalhista: 9 } }
  const r = simular(base, p)
  const c = carteiraMeta(r, p.escritorio, dados)
  const civel = c.areas.civel!
  // Indiretas: estrutura de 240 mil + 5%; Cível tem 3 de 12 profissionais. A Controladoria já foi inteira para as áreas.
  assert.ok(Math.abs(civel.custos!.indiretas - 252_000 / 4) < 1e-6)
  assert.ok(Math.abs(civel.custos!.controladoria - 360_000) < 1e-6)
  // Pró-labore (144 mil) pela receita: Cível tem 1/4.
  assert.ok(Math.abs(civel.custos!.socios - 36_000) < 1e-6)
  assert.ok(Math.abs(civel.custos!.diretos - (30_000 * 1.05 + 10_000) * 12) < 1e-6)
  // 10% de impostos e, sobre os 90% que sobram, 8% de IRPJ e 2% de CSLL.
  assert.ok(Math.abs(civel.equilibrio! - civel.custos!.total / (0.9 * 0.9)) < 1e-6)
  const semIr = carteiraMeta(r, { ...p.escritorio, irpjPct: 0, csllPct: 0 }, dados)
  assert.ok(Math.abs(semIr.areas.civel!.equilibrio! - civel.custos!.total / 0.9) < 1e-6)
  const areas = soma(AREA_KEYS_2027.map((k) => c.areas[k]!.equilibrio ?? 0))
  assert.ok(Math.abs(areas - c.escritorio.equilibrio!) < 1e-6)

  const noEquilibrio = structuredClone(p)
  noEquilibrio.escritorio.metaReceita = c.escritorio.equilibrio! / 0.9 // o equilíbrio é no que entra; a meta é antes da inadimplência
  const zerado = simular(base, noEquilibrio).escritorio
  assert.ok(Math.abs(zerado.resultadoAno) < 1e-3)
  assert.ok(zerado.resultadoOperacionalAno > 0) // o EBITDA é o que paga IRPJ e CSLL

  // Sem o nº de profissionais não há rateio por área, mas o do escritório continua.
  const semPessoas = carteiraMeta(r, p.escritorio, { ...dados, profissionais: {} })
  assert.equal(semPessoas.areas.civel!.equilibrio, null)
  assert.ok(semPessoas.escritorio.equilibrio! > 0)
})

function folhaTeste() {
  const l = (departamento: string, fornecedor: string, conta_numero: string, mes_pagamento: number, valor_realizado: number): LancamentoPessoa => ({
    departamento, fornecedor, conta_numero, mes_pagamento, valor_realizado,
  })
  return montarFolhaBonus({
    lancamentos: [
      l('Cível', 'Ana Maria Teste', '8.1.01.000', 10, 9_000), // mês anterior não conta
      l('Cível', 'Ana Maria Teste', '8.1.01.000', 11, 10_000),
      l('Cível', 'João Gestor da Silva', '8.1.01.000', 11, 20_000),
      l('Cível', 'Joãozinho Outro', '8.1.02.000', 11, 5_000),
      l('Trabalhista', 'Antigo Gestor Souza', '8.1.01.000', 11, 7_000), // deixou de ser gestor em julho
      l('Tributário', 'Parceiro Externo', '8.1.01.000', 11, 4_000),
      l('Operações Legais', 'Operador Um', '8.1.01.000', 11, 12_000),
      l('Financeiro', 'Financeira Um', '8.1.02.000', 11, 3_000),
      l('Sócio Fundador', 'Sócio Fundador', '8.1.01.000', 11, 60_000), // pró-labore: fora
      l('Cível', 'Ana Maria Teste', '8.2.01.000', 1, 5_000),
      l('Operações Legais', 'Operador Um', '8.2.01.000', 1, 6_000),
      l('Cível', 'Ana Maria Teste', '8.1.01.000', 12, 99_000), // mês ainda aberto
    ],
    gestores: [
      { nome: 'João Gestor', mes_inicio: 1, mes_fim: 12 },
      { nome: 'Antigo Gestor', mes_inicio: 1, mes_fim: 7 },
    ],
    ultimoMesFechado: 11,
    areasSemEquipe: ['tributario'],
  })!
}

test('bônus: folha do último mês fechado, sócio de área pelo cadastro do DL, parceiro e pró-labore fora', () => {
  const f = folhaTeste()
  assert.equal(f.mes, 11)
  assert.equal(f.blocos.civel.colaboradores, 15_000)
  assert.equal(f.blocos.civel.socios, 20_000)
  assert.equal(f.blocos.trabalhista.colaboradores, 7_000)
  assert.equal(f.blocos.trabalhista.socios, 0)
  assert.equal(f.blocos.tributario.colaboradores, 0)
  assert.equal(f.blocos.operacoes_legais.colaboradores, 12_000)
  assert.equal(f.blocos.estrutura.colaboradores, 3_000)
  assert.equal(soma(f.blocos.civel.pago), 5_000)
  const emb = bonusEmbutido2026(f, ['civel', 'trabalhista', 'operacoes_legais', 'estrutura'])
  assert.equal(emb.pago, 11_000)
  assert.ok(Math.abs((emb.equivalente ?? 0) - 11_000 / 37_000) < 1e-9)
})

test('bônus: nº por ano troca o de 2026, sócios de área são opcionais e o total entra na área, Controladoria e indiretas', () => {
  const base = { ...baseUmaArea(), folha: folhaTeste() }
  const p = premissasPadrao({ aliquotaPct: 10, inadimplenciaMetaPct: 10 })
  Object.assign(p.escritorio, { variacaoControladoriaPct: 10, bonusPorAno: null, bonusSocioArea: false })
  const sem = simular(base, p)
  assert.equal(sem.escritorio.bonus, null)
  assert.ok(Math.abs(soma(sem.areas.civel.pessoas) - 30_000 * 12 * 1.05) < 1e-6) // como em 2026: só o reajuste
  assert.ok(Math.abs(sem.escritorio.bonusFora.controladoria - 6_000 * 1.05 * 1.1) < 1e-6)

  p.escritorio.bonusPorAno = 2
  const dois = simular(base, p)
  const civel = dois.areas.civel
  assert.ok(Math.abs(civel.bonus.ano - 15_000 * 2 * 1.05) < 1e-6)
  assert.ok(Math.abs(soma(civel.pessoas) - ((30_000 * 12 - 5_000) * 1.05 + civel.bonus.ano)) < 1e-6)
  const ponte = civel.pontePessoas
  assert.ok(Math.abs(ponte.base + ponte.projecao + ponte.ajustes + ponte.reajuste + ponte.contratacoes + ponte.bonus - soma(civel.pessoas)) < 1e-6)

  p.escritorio.bonusSocioArea = true
  const comSocio = simular(base, p)
  assert.ok(Math.abs(comSocio.areas.civel.bonus.ano - (15_000 * 2 + 20_000) * 1.05) < 1e-6)
  assert.ok(Math.abs(comSocio.escritorio.bonus!.socios - 21_000) < 1e-6)
  p.escritorio.bonusSocioAreaQtd = 2
  assert.ok(Math.abs(simular(base, p).escritorio.bonus!.socios - 42_000) < 1e-6)

  // Controladoria: (60 mil × 12 − 6 mil de bônus) e 2 bônus de 12 mil, com 5% de reajuste e 10% de ajuste; o rateio da área acompanha.
  const ctrl = soma(comSocio.escritorio.caixa.controladoria)
  assert.ok(Math.abs(ctrl - (720_000 - 6_000 + 24_000) * 1.05 * 1.1) < 1e-6)
  assert.ok(Math.abs(soma(comSocio.areas.civel.controladoria) - ctrl) < 1e-6)
  assert.ok(Math.abs(soma(comSocio.escritorio.caixa.estrutura) - (240_000 * 1.05 + 6_000 * 1.06)) < 1e-6)

  // Cenário salvo sem a premissa: 2 bônus e 1 para os sócios de área, como na planilha. "Como em 2026" salvo continua valendo.
  assert.equal(normalizarPremissas({ escritorio: { bonusPorAno: null } }, p).escritorio.bonusPorAno, null)
  const antigo = normalizarPremissas({ escritorio: { reajustePct: 5 } }, premissasPadrao({ aliquotaPct: 10, inadimplenciaMetaPct: 10 }))
  assert.deepEqual([antigo.escritorio.bonusPorAno, antigo.escritorio.bonusSocioArea, antigo.escritorio.bonusSocioAreaQtd], [2, true, 1])
})
