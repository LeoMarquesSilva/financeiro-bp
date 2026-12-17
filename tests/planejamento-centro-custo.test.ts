import test from 'node:test'
import assert from 'node:assert/strict'
import { AREAS_PLANEJAMENTO, AREA_KEYS_2027, soma, zeros12 } from '../src/features/planejamento/utils/areasPlanejamento.ts'
import { mePorAreaPlanejamento, montarBaseRealizada, projetarAno } from '../src/features/planejamento/utils/planejamentoBase.ts'
import type { FolhaBonus } from '../src/features/planejamento/utils/planejamentoBonus.ts'
import { linhasCaixaAno } from '../src/features/planejamento/utils/planejamentoCaixa.ts'
import { premissasPadrao, simular } from '../src/features/planejamento/utils/planejamentoCalc.ts'
import {
  centrosRealizados,
  centrosSimulados,
  composicaoLinha,
  notasCentroCusto,
  temCentroCusto,
  type NoCentro,
} from '../src/features/planejamento/utils/planejamentoCentroCusto.ts'
import { linhaDoPagamento, montarTitulosCusto, type PlanPagamentoRow } from '../src/features/planejamento/utils/planejamentoTitulos.ts'
import type { PlanMargemRow } from '../src/features/planejamento/types.ts'

const PESSOAS = ['8.1.01', '8.1.02', '8.2.', '8.5.']
const FECHADOS = Array.from({ length: 11 }, (_, i) => i + 1)

const pg = (mes: number, departamento: string, conta_numero: string, plano_contas: string, valor: number, grupo_conta = 'DESPESAS', descricao = ''): PlanPagamentoRow => ({
  mes, departamento, conta_numero, plano_contas, grupo_conta, descricao, valor,
})

/** Títulos de um mês; `mes` varia os valores para a conta não fechar por acaso. */
function titulosDoMes(mes: number): PlanPagamentoRow[] {
  return [
    pg(mes, 'Cível', '8.1.01.000', 'HONORÁRIOS', 30_000 + mes * 10),
    pg(mes, 'Cível', '5.6.02.000', 'CUSTAS', 1_000 + mes),
    pg(mes, 'Cível', '4.1.01.000', 'COMISSÕES', 2_000, 'COMISSÕES SOBRE VENDAS'),
    pg(mes, 'Trabalhista', '8.1.02.000', 'SALÁRIOS', 20_000),
    ...(mes === 1 ? [pg(1, 'Trabalhista', '8.2.01.000', 'BÔNUS', 5_000)] : []),
    pg(mes, 'Operações Legais', '8.1.02.000', 'SALÁRIOS', 15_000 + mes),
    pg(mes, 'Facilities', '5.14.03.000', 'IMPOSTOS E TAXAS', 9_000 + mes * 7, 'IMPOSTOS, TAXAS E SEGUROS'),
    pg(mes, 'Facilities', '8.5.04.000', 'EVENTOS', 4_000),
    ...(mes >= 9 ? [pg(mes, 'Facilities', '8.5.04.000', 'EVENTOS', 56_000, 'DESPESAS', 'Festa 10 anos do escritório')] : []),
    pg(mes, 'T.I.', '9.1.01.000', 'SISTEMAS', 7_000),
    pg(mes, 'Sócio Fundador', '8.1.03.000', 'PRÓ-LABORE', 50_000),
    pg(mes, 'Conta Corrente Clientes', '5.6.02.000', 'CUSTAS JUDICIAIS', 500 + mes),
    pg(mes, 'Sócio Fundador', '2.4.01.000', 'LUCROS', 40_000 + mes * 100, ''),
    pg(mes, 'Facilities', '6.1.01.000', 'COMPUTADORES', mes % 3 === 0 ? 900 : 0, 'INVESTIMENTOS'),
    pg(mes, 'Conta Corrente Clientes', '7.1.01.000', 'REPASSES', 99_999, 'OUTRAS RECEITAS OPERACIONAIS'),
    pg(mes, 'Facilities', '7.2.01.000', 'TRANSFERÊNCIA ENTRE CONTAS', 88_888, 'INVESTIMENTOS'),
  ]
}

/** Base montada dos mesmos títulos, como o banco faz. `extraPessoas` = folha que o banco pôs na área e o título não mostra. */
function cenario(ano: number, extraPessoas = 0) {
  const meses = ano === 2025 ? [...FECHADOS, 12] : FECHADOS
  // Dezembro tem títulos, mas não está fechado em 2026: não pode entrar na composição.
  const titulos = Array.from({ length: 12 }, (_, i) => titulosDoMes(i + 1)).flat()
  const margem: PlanMargemRow[] = []
  const opex = []
  const caixa = []
  const comissoes = []
  for (const mes of meses) {
    const doMes = titulos.filter((t) => t.mes === mes)
    const total = (f: (t: PlanPagamentoRow) => boolean) => soma(doMes.filter(f).map((t) => t.valor))
    const linha = (t: PlanPagamentoRow) => linhaDoPagamento(t, PESSOAS)
    let areas = 0
    for (const a of AREAS_PLANEJAMENTO) {
      const pessoas = total((t) => t.departamento === a.departamento && linha(t) === 'pessoas') + (a.key === 'civel' ? extraPessoas : 0)
      const demais = total((t) => t.departamento === a.departamento && (linha(t) === 'demais' || linha(t) === 'comissoes'))
      areas += pessoas + demais
      margem.push({
        area_key: a.key, mes, receita_bruta: a.key === 'civel' ? 200_000 + mes : a.key === 'trabalhista' ? 90_000 : 0, base_nf: 0, aliquota: 16, aliquota_herdada: false,
        impostos: 0, desp_pessoas: pessoas, desp_demais: demais, desp_operacionais: pessoas + demais, pct_controladoria: 50, origem_controladoria: 'legal_ops',
        desp_controladoria: a.key === 'civel' || a.key === 'trabalhista' ? 7_500 : 0, pessoas_reclassificadas: 0,
      })
    }
    const controladoria = total((t) => linha(t) === 'controladoria')
    const estrutura = total((t) => linha(t) === 'estrutura') - extraPessoas
    const outros = total((t) => linha(t) === 'socios')
    opex.push({ mes, areas, controladoria, estrutura, outros, total: 0, pessoas_reclassificadas: 0, pessoas_sem_match: 0 })
    caixa.push({
      ano, mes, receita: 290_000 + mes, opex: areas + controladoria + estrutura + outros + total((t) => linha(t) === 'impostos'),
      distribuicao: total((t) => linha(t) === 'distribuicao'), investimentos: total((t) => linha(t) === 'investimentos'), financeiro: 0, deducoes: 0, repasses: 0, transferencias: 0, compensacao: total((t) => t.departamento === 'Conta Corrente Clientes'),
    })
    comissoes.push({ ano, mes, departamento: 'Cível', valor: 2_000 })
  }
  const real = montarBaseRealizada(ano, margem, opex, caixa, comissoes)
  const base = ano === 2025 ? real : projetarAno(real, 11, mePorAreaPlanejamento({ civel: { 12: 250_000 }, trabalhista: { 12: 70_000 } }, real, FECHADOS))
  if (ano === 2026) base.titulos = montarTitulosCusto(titulos, 11, PESSOAS)
  return { base, titulos }
}

const perto = (a: number | null, b: number | null, msg: string) => {
  if (a == null || b == null) assert.equal(a, b, msg)
  else assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} ≠ ${b}`)
}
const total = (nos: NoCentro[], ano: 'atual' | 'anterior') => soma(nos.map((x) => x[ano] ?? 0))

function confereSoma(linhas: ReturnType<typeof linhasCaixaAno>, abrir: (key: (typeof linhas)[number]['key']) => NoCentro[]) {
  for (const l of linhas.filter((x) => temCentroCusto(x.key))) {
    const nos = abrir(l.key)
    for (const ano of ['atual', 'anterior'] as const) {
      perto(total(nos, ano), l[ano] ?? 0, `${l.key} ${ano}`)
      for (const c of nos) if (c.filhos.length > 0) perto(total(c.filhos, ano), c[ano] ?? 0, `${l.key} › ${c.rotulo} ${ano}`)
    }
  }
}

test('classificação: mesmas regras do banco; repasses e transferências ficam fora do DRE', () => {
  const de = (...a: Parameters<typeof pg>) => linhaDoPagamento(pg(...a), PESSOAS)
  assert.equal(de(1, 'Sócio Fundador', '2.4.01.000', 'X', 1, ''), 'distribuicao')
  assert.equal(de(1, 'Facilities', '1.1.02.000', 'X', 1, 'SAÍDAS - EMPRÉSTIMOS APL.  E DEVOLUÇÕES'), 'financeiro')
  assert.equal(de(1, 'Facilities', '1.1.02.000', 'TRANSFERÊNCIA ENTRE CONTAS', 1, 'SAÍDAS - EMPRÉSTIMOS APL. E DEVOLUÇÕES'), null)
  assert.equal(de(1, 'Cível', '7.1.01.000', 'X', 1, 'OUTRAS RECEITAS OPERACIONAIS'), null)
  assert.equal(de(1, 'Cível', '5.1.01.000', 'X', 1, 'DESPESAS', 'Folha 05/2025'), 'pessoas')
  assert.equal(de(1, 'R.H.', '8.1.02.000', 'X', 1), 'estrutura')
  assert.equal(de(1, 'BP', '5.1.01.000', 'X', 1), 'socios')
  assert.equal(de(1, 'Conta Corrente Clientes', '5.6.02.000', 'X', 1), null, 'conta de compensação')
})

test('2026: os centros somam a linha, sem os títulos do mês que ainda não fechou', () => {
  const { base, titulos } = cenario(2026)
  const c = centrosRealizados(base, titulos, PESSOAS)
  confereSoma(linhasCaixaAno(base.caixa, base.caixa), (k) => composicaoLinha(k, c, c))
  const indiretas = composicaoLinha('indiretas', c, c)
  assert.deepEqual(indiretas.map((x) => x.rotulo), ['Sócio Fundador', 'Facilities', 'T.I.'])
  // Dezembro repete novembro: 8 × 4 mil + 3 × 60 mil + 60 mil.
  perto(indiretas[1].filhos[0].atual, 272_000, 'eventos')
  assert.equal(indiretas[1].filhos[0].rotulo, '8.5.04 EVENTOS')
})

test('2025: a folha reclassificada aparece como ajuste e a soma continua fechando', () => {
  const { base, titulos } = cenario(2025, 1_000)
  const c = centrosRealizados(base, titulos, PESSOAS)
  confereSoma(linhasCaixaAno(base.caixa, base.caixa), (k) => composicaoLinha(k, c, c))
  const civel = composicaoLinha('pessoas', c, c).find((x) => x.rotulo === 'Cível')
  perto(civel?.filhos.find((f) => f.rotulo === 'Folha reclassificada pela pessoa')?.atual ?? null, 12_000, 'entra na área')
  const estrutura = composicaoLinha('estrutura', c, c)
  assert.equal(estrutura.at(-1)?.rotulo, 'Folha reclassificada pela pessoa')
  perto(estrutura.at(-1)?.atual ?? null, -12_000, 'sai da estrutura')
})

test('2027: os centros somam a linha do cenário, com a projeção por conta e bônus e contratações em linha própria', () => {
  const { base: semFolha, titulos } = cenario(2026)
  const vazio = () => ({ colaboradores: 0, socios: 0, pago: zeros12() })
  const blocos = Object.fromEntries([...AREAS_PLANEJAMENTO.map((a) => a.key), 'operacoes_legais', 'estrutura'].map((k) => [k, vazio()])) as FolhaBonus['blocos']
  blocos.trabalhista = { colaboradores: 20_000, socios: 0, pago: zeros12().map((_, i) => (i === 0 ? 5_000 : 0)) }
  blocos.estrutura = { colaboradores: 8_000, socios: 0, pago: zeros12() }
  const base = { ...semFolha, folha: { mes: 11, blocos } }
  const c26 = centrosRealizados(base, titulos, PESSOAS, ['10 anos'])
  for (const bonusPorAno of [null, 2]) {
    const p = premissasPadrao({ aliquotaPct: 6.49, inadimplenciaMetaPct: 10 })
    Object.assign(p.escritorio, { crescimentoReceitaPct: 22, bonusPorAno, reajustePct: 5, mesReajuste: 4, variacaoEstruturaPct: 10, variacaoDistribuicaoPct: -10 })
    p.areas.civel.contratacoes = [{ descricao: 'a', qtd: 2, custoMensal: 4_000, mesInicio: 7 }] as never
    const r = simular(base, p)
    const c27 = centrosSimulados(c26, r)
    confereSoma(linhasCaixaAno(r.escritorio.caixa, base.caixa), (k) => composicaoLinha(k, c27, c26))
    const pessoas = composicaoLinha('pessoas', c27, c26)
    const filho = (area: string, rotulo: RegExp) => pessoas.find((x) => x.rotulo === area)?.filhos.find((f) => rotulo.test(f.rotulo))
    perto(filho('Cível', /Contratações/)?.atual ?? null, 48_000, 'contratações')
    perto(filho('Trabalhista', /Bônus 2027/)?.atual ?? null, r.areas.trabalhista.bonus.ano, 'bônus 2027')
    assert.ok((filho('Trabalhista', /^8\.2\.01/)?.atual ?? null) == null, 'o bônus pago em 2026 não entra na projeção por conta')
    // Eventos: 4 mil por mês com 5% de inflação e 10% de ajuste; a festa aparece só em 2026.
    const facilities = composicaoLinha('estrutura', c27, c26).find((x) => x.rotulo === 'Facilities')!.filhos
    perto(facilities.find((x) => x.rotulo === '8.5.04 EVENTOS')?.atual ?? null, 4_000 * 12 * 1.05 * 1.1, 'eventos')
    const festa = facilities.find((x) => x.rotulo.includes('não se repete'))
    assert.equal(festa?.atual, null)
    perto(festa?.anterior ?? null, 4 * 56_000, 'festa em 2026, com dezembro repetindo novembro')
  }
  assert.ok(AREA_KEYS_2027.length > 0)
})

test('subtotais e IRPJ/CSLL não abrem por centro de custo, mas explicam por quê', () => {
  for (const k of ['receita_liquida', 'margem', 'resultado_operacional', 'resultado', 'fluxo_caixa_livre', 'geracao_caixa_liquida', 'irpj', 'csll'] as const) {
    assert.equal(temCentroCusto(k), false, k)
    assert.ok(notasCentroCusto(k, true)[0].length > 0, k)
  }
  assert.ok(notasCentroCusto('socios', true).some((n) => n.includes('Conta Corrente Clientes')))
})
