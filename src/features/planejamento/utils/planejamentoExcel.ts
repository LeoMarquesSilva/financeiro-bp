/**
 * Planilha do Planejamento 2027 com fórmulas vivas: mudar uma premissa na aba "Premissas"
 * recalcula receita, margem, resultado e metas, igual ao simulador (planejamentoCalc.simular).
 * Cada fórmula leva também o resultado calculado pelo SIOE (aparece mesmo antes de recalcular).
 *
 * Sem imports com alias: a conferência das fórmulas roda em node.
 */
import type ExcelJS from 'exceljs'
import { AREAS_2027, AREAS_PLANEJAMENTO, MESES_ABREV, rotuloMesesProjetados, soma } from './areasPlanejamento.ts'
import { margemArea, type BaseAno, type BaseArea } from './planejamentoBase.ts'
import { DRE_LINHAS, type DreLinhaKey } from '../../receita/utils/receitaResultadoCaixa.ts'
import { CHAVES_DRE_PROJECAO, CHAVES_DRE_REALIZADO, linhasCaixaAno, linhasCaixaMensais } from './planejamentoCaixa.ts'
import { areaDefinida, type Premissas, type ResultadoSimulacao } from './planejamentoCalc.ts'
import { bonusBloco, type BlocoBonus } from './planejamentoBonus.ts'
import { REGRAS_DESPESA, despesasPorCentro, type RegraDespesa } from './planejamentoDespesas.ts'
import { contaCurta, type BlocoCusto } from './planejamentoTitulos.ts'
import { carteiraMeta, type DadosCarteira } from './planejamentoCarteira.ts'
import { INDICADORES, metaEfetivaArea, type IndicadorId, type ValorIndicador } from './indicadoresOperacionais.ts'
import type { ResumoInadimplencia } from './inadimplenciaResumo.ts'

const fmtMoeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export type PlanilhaInput = {
  geradoEm: Date
  cenarioNome: string
  oficial: boolean
  premissas: Premissas
  base2025: BaseAno
  base2026: BaseAno
  ultimoMesFechado: number
  resultado: ResultadoSimulacao
  indicadores: { v25: Partial<Record<IndicadorId, ValorIndicador>>; v26: Partial<Record<IndicadorId, ValorIndicador>> }
  /** Referência para a meta de inadimplência (só texto na aba Premissas). */
  inadimplencia?: { r26: ResumoInadimplencia; r25: ResumoInadimplencia } | null
  /** Carteira do VIOS, dinheiro novo e profissionais (sem isso a aba Carteira x Meta não sai). */
  carteira?: DadosCarteira | null
}

export const ABAS = {
  leia: 'Leia-me',
  premissas: 'Premissas',
  despesas: 'Despesas 2027',
  base26: 'Base 2026',
  base25: 'Base 2025',
  receita: 'Receita 2027',
  margem: 'Margem 2027',
  resumo: 'Resumo',
  carteira: 'Carteira x Meta 2027',
  bonus: 'Bônus 2027',
  operacionais: 'Metas Operacionais 2027',
} as const

const FMT_MOEDA = '"R$" #,##0.00;[Red]-"R$" #,##0.00'
const FMT_PCT_NUM = '0.00"%"'
const FMT_PCT = '0.0%'
const COR_TITULO = 'FF1E293B'
const COR_EDITAVEL = 'FFFEF3C7'
const COR_TOTAL = 'FFF1F5F9'

/** Índice da área nas abas de base (todas as áreas, inclusive encerradas). */
export const idxBase = (key: string) => AREAS_PLANEJAMENTO.findIndex((a) => a.key === key)

/** Linhas da base por área, na ordem do DRE. */
const BASE_LINHAS = ['Receita bruta', 'Impostos', 'Comissões', 'Pessoas', 'Demais despesas', 'Controladoria (rateio)'] as const
/** Posição de cada linha no bloco da área, na base. */
export const B = { receita: 0, impostos: 1, comissoes: 2, pessoas: 3, demais: 4, controladoria: 5 } as const
export const linhaBase = (iArea: number, j: number) => 5 + iArea * BASE_LINHAS.length + j
/** DRE do escritório nas abas de base: uma linha por chave, na ordem da tela. */
export const linhaBaseCaixa = (key: DreLinhaKey) => 5 + AREAS_PLANEJAMENTO.length * BASE_LINHAS.length + CHAVES_DRE_REALIZADO.indexOf(key)
const LINHA_BASE_PROJ = 5 + AREAS_PLANEJAMENTO.length * BASE_LINHAS.length + CHAVES_DRE_REALIZADO.length
/** Controladoria rateada nas áreas ativas: base da divisão de 2027. */
const LINHA_BASE_RATEIO = LINHA_BASE_PROJ + 2

/** Aba Premissas: nome definido → linha (coluna B). Todas editáveis. */
export const LINHAS_PREMISSAS_ESCRITORIO = [
  ['cresc_escritorio', 4],
  ['meta_escritorio_reais', 5],
  ['aliquota', 6],
  ['irpj_pct', 7],
  ['csll_pct', 8],
  ['inadimplencia', 9],
  ['reajuste', 10],
  ['mes_reajuste', 11],
  ['reajuste_indiretas', 12],
  ['inflacao', 13],
  ['var_controladoria', 14],
  ['var_estrutura', 15],
  ['var_socios', 16],
  ['var_distribuicao', 17],
  ['var_fora_opex', 18],
  ['distribuicao', 19],
] as const
const LINHAS_CALCULADAS = [
  ['receita_2026_total', 20],
  ['cresc_auto', 21],
  ['meta_escritorio', 22],
] as const
/** Aba Despesas: meses de 2026 da média (coluna C da linha 3). */
const REF_MESES_BASE = '$C$3'
/** Aba Bônus: nome definido → linha (coluna B). */
const NOMES_BONUS = { bonus_por_ano: 4, bonus_socio_area: 5, bonus_socio_area_qtd: 6 } as const
/** Todos os nomes definidos das abas Premissas e Bônus (para conferir a planilha fora do Excel). */
export const NOMES_PREMISSAS: Record<string, string> = Object.fromEntries([
  ...[...LINHAS_PREMISSAS_ESCRITORIO, ...LINHAS_CALCULADAS].map(([n, r]) => [n, `'Premissas'!$B$${r}`]),
  ...Object.entries(NOMES_BONUS).map(([n, r]) => [n, `'Bônus 2027'!$B$${r}`]),
  ['meses_base', `'Despesas 2027'!${REF_MESES_BASE}`],
])
const linhaNome = (nome: string) =>
  [...LINHAS_PREMISSAS_ESCRITORIO, ...LINHAS_CALCULADAS].find(([n]) => n === nome)?.[1] ?? 0
export const MODO_AUTO = 'Automático'
export const MODO_DEFINIDO = 'Definido em %'
export const MODO_REAIS = 'Definido em R$'
/** Aba Bônus: blocos com folha própria e onde cada um está. */
const BLOCOS_BONUS_2027: readonly { key: BlocoBonus; nome: string }[] = [
  ...AREAS_2027.map((a) => ({ key: a.key, nome: a.nome })),
  { key: 'operacoes_legais', nome: 'Controladoria (Operações Legais)' },
  { key: 'estrutura', nome: 'Despesas indiretas (estrutura)' },
]
const linhaBonus = (key: BlocoBonus) => 10 + BLOCOS_BONUS_2027.findIndex((b) => b.key === key)
/** Coluna do mês m do bônus pago em 2026: G..R. */
const cMesBonus = (m: number) => col(6 + m)
/** Colunas da tabela "Por área" da aba Premissas. */
export const COL_AREA = {
  modo: 'B',
  pct: 'C',
  reais: 'D',
  nova: 'E',
  base: 'F',
  usado: 'G',
  meta: 'H',
  pessoas: 'I',
  demais: 'J',
  comissao: 'K',
  apoio: 'L',
} as const

/** Premissas, Receita 2027 e Margem 2027: índice em AREAS_2027 (só áreas ativas). */
export const LINHA_PREMISSA_AREA = (iArea: number) => 27 + iArea
/** Linhas da tabela de contratações na aba Premissas (sobra espaço para a pessoa incluir mais). */
export function faixaContratacoes(p: Premissas): [number, number] {
  const ini = LINHA_PREMISSA_AREA(AREAS_PLANEJAMENTO.length) + 3
  const n = soma(AREAS_2027.map((a) => p.areas[a.key].contratacoes.length))
  return [ini, ini + Math.max(30, n + 10) - 1]
}
export const linhaReceita = (iArea: number) => 5 + iArea
const ENCERRADAS = AREAS_PLANEJAMENTO.filter((a) => a.encerrada)
const LINHA_RECEITA_TOTAL = 5 + AREAS_2027.length + ENCERRADAS.length

/** Posição de cada linha no bloco da aba Margem 2027, na ordem do DRE (a última linha do bloco fica em branco). */
export const M = {
  projetada: 0,
  inadimplencia: 1,
  bruta: 2,
  impostos: 3,
  comissoes: 4,
  liquida: 5,
  pessoas: 6,
  demais: 7,
  controladoria: 8,
  margem: 9,
} as const
const MARGEM_ROTULOS: Record<keyof typeof M, string> = {
  projetada: 'Receita projetada (meta)',
  inadimplencia: '(−) Inadimplência',
  bruta: '(=) Receita bruta',
  impostos: '(−) Impostos',
  comissoes: '(−) Comissões',
  liquida: '(=) Receita líquida',
  pessoas: '(−) Pessoas',
  demais: '(−) Demais despesas',
  controladoria: '(−) Controladoria',
  margem: '(=) Margem de contribuição',
}
const M_KEYS = Object.keys(M) as (keyof typeof M)[]
const MARGEM_BLOCO = M_KEYS.length + 1
export const linhaMargem = (iArea: number, j: number) => 5 + iArea * MARGEM_BLOCO + j
export const LINHA_ESC = 5 + AREAS_2027.length * MARGEM_BLOCO
/** DRE 2027 do escritório, abaixo do bloco da margem. */
export const linhaCaixa2027 = (key: DreLinhaKey) => LINHA_ESC + MARGEM_BLOCO + CHAVES_DRE_PROJECAO.indexOf(key)

/** Coluna (1 = A). */
export function col(n: number): string {
  let s = ''
  while (n > 0) {
    const r = (n - 1) % 26
    s = String.fromCharCode(65 + r) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

const q = (aba: string) => `'${aba}'`
/** Coluna do mês m (1–12) na Base e na Margem: C..N. */
const cMes = (m: number) => col(2 + m)
/** Coluna do mês m na aba Receita 2027: D..O. */
const cMesRec = (m: number) => col(3 + m)

function titulo(ws: ExcelJS.Worksheet, texto: string, sub?: string) {
  ws.getCell('A1').value = texto
  ws.getCell('A1').font = { bold: true, size: 14, color: { argb: COR_TITULO } }
  if (sub) {
    ws.getCell('A2').value = sub
    ws.getCell('A2').font = { italic: true, size: 9, color: { argb: 'FF64748B' } }
  }
}

function cabecalho(ws: ExcelJS.Worksheet, linha: number, valores: string[]) {
  const row = ws.getRow(linha)
  valores.forEach((v, i) => {
    const c = row.getCell(i + 1)
    c.value = v
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR_TITULO } }
    c.alignment = { horizontal: i < 2 ? 'left' : 'center', vertical: 'middle', wrapText: true }
  })
}

function formula(ws: ExcelJS.Worksheet, ref: string, f: string, result: number | string | null, fmt?: string) {
  const c = ws.getCell(ref)
  c.value = { formula: f, result: result ?? undefined } as ExcelJS.CellFormulaValue
  if (fmt) c.numFmt = fmt
}

function editavel(c: ExcelJS.Cell, valor: number | string | null, fmt?: string) {
  c.value = valor
  c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR_EDITAVEL } }
  c.border = { top: { style: 'thin', color: { argb: 'FFF59E0B' } }, bottom: { style: 'thin', color: { argb: 'FFF59E0B' } } }
  if (fmt) c.numFmt = fmt
}

function linhaTotal(ws: ExcelJS.Worksheet, linha: number, ate: number) {
  for (let c = 1; c <= ate; c++) {
    const cell = ws.getRow(linha).getCell(c)
    cell.font = { bold: true }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR_TOTAL } }
  }
}

/**
 * Fórmula das linhas do DRE que são soma ou subtotal (null = valor próprio da aba). Vem da definição do DRE:
 * vale para as abas de base e para a de 2027, muda só onde cada linha está.
 */
function formulaCaixa(key: DreLinhaKey, X: string, linha: (key: DreLinhaKey) => number): string | null {
  const conta = DRE_LINHAS.find((l) => l.key === key)?.conta
  return conta ? conta.map(([k, sinal], i) => `${i === 0 ? '' : sinal === '−' ? '-' : '+'}${X}${linha(k)}`).join('') : null
}

/** Aberturas recuadas, como na tela. */
const rotuloCaixa = (l: { label: string; tipo: string }) => (l.tipo === 'abertura' ? `      ${l.label}` : l.label)

const pctTxt = (v: number | null) => (v == null ? '—' : `${v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`)

/** Referência 2026 (e 2025) para a meta de inadimplência. */
export function textoReferenciaInadimplencia(input: Pick<PlanilhaInput, 'inadimplencia' | 'ultimoMesFechado'>): string | null {
  const i = input.inadimplencia
  if (!i || i.r26.meses.length === 0) return null
  const ate = (MESES_ABREV[Math.max(...i.r26.meses) - 1] ?? '').toLowerCase()
  return `Referência 2026 (jan–${ate}): média no fechamento do mês ${pctTxt(i.r26.mediaFechamentoPct)}; ainda em aberto hoje ${pctTxt(i.r26.emAbertoHojePct)}. 2025 ainda em aberto hoje: ${pctTxt(i.r25.emAbertoHojePct)}.`
}

function abaPremissas(wb: ExcelJS.Workbook, input: PlanilhaInput) {
  const p = input.premissas
  const ws = wb.addWorksheet(ABAS.premissas, { views: [{ state: 'frozen', ySplit: 2 }] })
  titulo(ws, 'Premissas do cenário', 'Células em amarelo são editáveis: mude e as outras abas recalculam. Percentuais em pontos (10 = 10%).')
  ws.getCell('A3').value = 'Escritório'
  ws.getCell('A3').font = { bold: true }
  const e = p.escritorio
  const d = input.resultado.desdobramento
  // Cenário sem meta do escritório: a planilha usa o crescimento que resulta da soma das áreas (dá o mesmo resultado).
  const metaEsc = d.metaReceita ?? input.resultado.escritorio.receitaAno
  const cresc = (e.metaReceita == null ? e.crescimentoReceitaPct : null) ?? (d.receitaBase > 0 ? (metaEsc / d.receitaBase - 1) * 100 : 0)
  const valores: Record<string, number | string | null> = {
    cresc_escritorio: cresc,
    meta_escritorio_reais: e.metaReceita,
    aliquota: e.aliquotaPct,
    irpj_pct: e.irpjPct,
    csll_pct: e.csllPct,
    reajuste: e.reajustePct,
    mes_reajuste: e.mesReajuste,
    reajuste_indiretas: e.reajusteIndiretasPct,
    inflacao: e.inflacaoPct,
    var_controladoria: e.variacaoControladoriaPct,
    var_estrutura: e.variacaoEstruturaPct,
    var_socios: e.variacaoSociosPct,
    var_distribuicao: e.variacaoDistribuicaoPct,
    var_fora_opex: e.variacaoForaOpexPct,
    inadimplencia: e.inadimplenciaMetaPct,
    distribuicao: e.distribuicao,
  }
  const rotulos: Record<string, [string, string | undefined]> = {
    cresc_escritorio: ['Meta de crescimento da receita do escritório (%) — sobre 2026 (realizado + ME)', FMT_PCT_NUM],
    meta_escritorio_reais: ['Meta de receita do escritório em R$ (preenchida, vale no lugar do %; vazia = usa o %)', FMT_MOEDA],
    aliquota: ['Alíquota de imposto 2027 sobre a receita bruta (%)', FMT_PCT_NUM],
    irpj_pct: ['IRPJ 2027 (% sobre receita bruta − impostos; entra depois do EBITDA)', FMT_PCT_NUM],
    csll_pct: ['CSLL 2027 (% sobre receita bruta − impostos; entra depois do EBITDA)', FMT_PCT_NUM],
    reajuste: ['Reajuste da folha das áreas e da Controladoria (%)', FMT_PCT_NUM],
    mes_reajuste: ['Mês do reajuste (1 a 12)', '0'],
    reajuste_indiretas: ['Reajuste da folha das despesas indiretas — dissídio (%)', FMT_PCT_NUM],
    inflacao: ['Inflação das despesas que não são folha (%)', FMT_PCT_NUM],
    var_controladoria: ['Ajuste da Controladoria (%) — sobre a aba Despesas 2027', FMT_PCT_NUM],
    var_estrutura: ['Ajuste das despesas indiretas — estrutura (%) — sobre a aba Despesas 2027', FMT_PCT_NUM],
    var_socios: ['Ajuste do pró-labore dos sócios e outros (%) — sobre a aba Despesas 2027', FMT_PCT_NUM],
    var_distribuicao: ['Variação da distribuição de lucros aos sócios (%)', FMT_PCT_NUM],
    var_fora_opex: ['Variação das demais saídas fora do OPEX (%) — movimentações, devoluções, CAPEX', FMT_PCT_NUM],
    inadimplencia: ['Inadimplência (%) — descontada da receita projetada', FMT_PCT_NUM],
    distribuicao: ['Distribuição mensal (sazonal ou linear)', undefined],
  }
  for (const [nome, r] of LINHAS_PREMISSAS_ESCRITORIO) {
    ws.getCell(`A${r}`).value = rotulos[nome][0]
    editavel(ws.getCell(`B${r}`), valores[nome], rotulos[nome][1])
    wb.definedNames.add(`${q(ABAS.premissas)}!$B$${r}`, nome)
  }
  ws.getCell(`B${linhaNome('distribuicao')}`).dataValidation = { type: 'list', allowBlank: false, formulae: ['"sazonal,linear"'] }
  const ref = textoReferenciaInadimplencia(input)
  if (ref) {
    const c = ws.getCell(`C${linhaNome('inadimplencia')}`)
    c.value = ref
    c.font = { italic: true, size: 9, color: { argb: 'FF64748B' } }
  }
  ws.getCell(`B${linhaNome('mes_reajuste')}`).dataValidation = { type: 'whole', operator: 'between', allowBlank: false, formulae: [1, 12] }

  // Desdobramento da meta: áreas no automático crescem o mesmo % e fecham a meta do escritório.
  const a0 = LINHA_PREMISSA_AREA(0)
  const a1 = LINHA_PREMISSA_AREA(AREAS_2027.length - 1)
  const rng = (L: string) => `$${L}$${a0}:$${L}$${a1}`
  const b26 = `${q(ABAS.base26)}!`
  const rTotal = linhaNome('receita_2026_total')
  const rAuto = linhaNome('cresc_auto')
  const rMeta = linhaNome('meta_escritorio')
  const C = COL_AREA
  ws.getCell(`A${rTotal}`).value = 'Receita 2026 do escritório (todas as áreas, inclusive encerradas)'
  formula(ws, `B${rTotal}`, AREAS_PLANEJAMENTO.map((_, i) => `${b26}O${linhaBase(i, B.receita)}`).join('+'), d.receitaBase, FMT_MOEDA)
  wb.definedNames.add(`${q(ABAS.premissas)}!$B$${rTotal}`, 'receita_2026_total')
  ws.getCell(`A${rAuto}`).value = 'Crescimento das áreas no automático (%) — calculado para fechar a meta'
  formula(
    ws,
    `B${rAuto}`,
    `IF(SUMIF(${rng(C.modo)},"${MODO_AUTO}",${rng(C.base)})<=0,0,MAX(-100,((meta_escritorio-SUM(${rng(C.apoio)})-SUMIF(${rng(C.modo)},"${MODO_AUTO}",${rng(C.nova)}))/SUMIF(${rng(C.modo)},"${MODO_AUTO}",${rng(C.base)})-1)*100))`,
    d.crescimentoAutomaticoPct,
    FMT_PCT_NUM,
  )
  wb.definedNames.add(`${q(ABAS.premissas)}!$B$${rAuto}`, 'cresc_auto')
  ws.getCell(`A${rMeta}`).value = 'Meta de receita 2027 do escritório'
  formula(ws, `B${rMeta}`, `IF(ISNUMBER(meta_escritorio_reais),meta_escritorio_reais,receita_2026_total*(1+cresc_escritorio/100))`, metaEsc, FMT_MOEDA)
  wb.definedNames.add(`${q(ABAS.premissas)}!$B$${rMeta}`, 'meta_escritorio')
  ws.getCell(`A${rMeta + 1}`).value = 'Soma das áreas − meta (0 = as áreas fecham a meta)'
  formula(ws, `B${rMeta + 1}`, `SUM(${rng(C.meta)})-meta_escritorio`, d.diferenca, FMT_MOEDA)

  const rArea = a0 - 2
  ws.getCell(`A${rArea}`).value = 'Por área'
  ws.getCell(`A${rArea}`).font = { bold: true }
  cabecalho(ws, a0 - 1, [
    'Área',
    'Meta: Automático, Definido em % ou Definido em R$',
    'Crescimento definido (%)',
    'Meta definida (R$/ano, já com a receita nova)',
    'Receita nova (R$/ano)',
    'Receita 2026',
    'Crescimento usado (%)',
    'Meta de receita 2027',
    'Ajustes na equipe atual (%)',
    'Ajuste demais despesas (%)',
    'Comissões (% da receita bruta)',
    '(apoio) meta das áreas definidas',
  ])
  AREAS_2027.forEach((a, i) => {
    const r = LINHA_PREMISSA_AREA(i)
    const pa = p.areas[a.key]
    const ra = input.resultado.areas[a.key]
    ws.getCell(`A${r}`).value = a.nome
    const c = (k: keyof typeof COL_AREA) => `${C[k]}${r}`
    editavel(ws.getCell(c('modo')), pa.metaReceita != null ? MODO_REAIS : pa.crescimentoPct != null ? MODO_DEFINIDO : MODO_AUTO)
    ws.getCell(c('modo')).dataValidation = { type: 'list', allowBlank: false, formulae: [`"${MODO_AUTO},${MODO_DEFINIDO},${MODO_REAIS}"`] }
    editavel(ws.getCell(c('pct')), pa.metaReceita == null ? pa.crescimentoPct : null, FMT_PCT_NUM)
    editavel(ws.getCell(c('reais')), pa.metaReceita, FMT_MOEDA)
    editavel(ws.getCell(c('nova')), pa.receitaNova, FMT_MOEDA)
    formula(ws, c('base'), `${b26}O${linhaBase(idxBase(a.key), B.receita)}`, ra.receitaBaseAno, FMT_MOEDA)
    formula(
      ws,
      c('usado'),
      `IF(${c('modo')}="${MODO_REAIS}",IF(${c('base')}=0,0,((${c('reais')}-${c('nova')})/${c('base')}-1)*100),IF(${c('modo')}="${MODO_DEFINIDO}",${c('pct')},cresc_auto))`,
      ra.crescimentoOrganicoPct ?? 0,
      FMT_PCT_NUM,
    )
    formula(ws, c('meta'), `IF(${c('modo')}="${MODO_REAIS}",${c('reais')},${c('base')}*(1+${c('usado')}/100)+${c('nova')})`, ra.receitaAno, FMT_MOEDA)
    editavel(ws.getCell(c('pessoas')), pa.variacaoPessoasPct, FMT_PCT_NUM)
    editavel(ws.getCell(c('demais')), pa.variacaoDemaisPct, FMT_PCT_NUM)
    // Sem % definido no cenário, é a taxa dos meses fechados de 2026.
    editavel(ws.getCell(c('comissao')), ra.comissaoPct, FMT_PCT_NUM)
    formula(
      ws,
      c('apoio'),
      `IF(${c('modo')}="${MODO_REAIS}",${c('reais')},IF(${c('modo')}="${MODO_DEFINIDO}",${c('base')}*(1+${c('pct')}/100)+${c('nova')},0))`,
      areaDefinida(pa) ? ra.receitaAno : 0,
      FMT_MOEDA,
    )
    ws.getCell(c('apoio')).font = { color: { argb: 'FF94A3B8' } }
  })
  ENCERRADAS.forEach((a, j) => {
    const r = LINHA_PREMISSA_AREA(AREAS_2027.length + j)
    ws.getCell(`A${r}`).value = a.nome
    ws.getCell(`B${r}`).value = 'Área encerrada: sem projeção em 2027'
    ws.getCell(`B${r}`).font = { italic: true, color: { argb: 'FF94A3B8' } }
    formula(ws, `${C.base}${r}`, `${b26}O${linhaBase(idxBase(a.key), B.receita)}`, input.resultado.areas[a.key].receitaBaseAno, FMT_MOEDA)
  })

  // Contratações 2027: uma linha por cargo; entram no custo de pessoas da área a partir do mês de início.
  const [c0, c1] = faixaContratacoes(p)
  ws.getCell(`A${c0 - 2}`).value = 'Contratações 2027 (custo mensal por pessoa com salário, encargos e benefícios, já no valor de 2027)'
  ws.getCell(`A${c0 - 2}`).font = { bold: true }
  cabecalho(ws, c0 - 1, ['Área', 'Cargo / descrição', 'Quantidade', 'Custo mensal por pessoa (R$)', 'Mês de início (1 a 12)', 'Custo mensal total (R$)'])
  const lista = AREAS_2027.flatMap((a) => p.areas[a.key].contratacoes.map((c) => ({ area: a.nome, c })))
  const nomesAreas = AREAS_2027.map((a) => a.nome).join(',')
  for (let r = c0; r <= c1; r++) {
    const item = lista[r - c0]
    editavel(ws.getCell(`A${r}`), item?.area ?? null)
    ws.getCell(`A${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${nomesAreas}"`] }
    editavel(ws.getCell(`B${r}`), item?.c.descricao || null)
    editavel(ws.getCell(`C${r}`), item?.c.qtd ?? null, '0')
    editavel(ws.getCell(`D${r}`), item?.c.custoMensal ?? null, FMT_MOEDA)
    editavel(ws.getCell(`E${r}`), item?.c.mesInicio ?? null, '0')
    ws.getCell(`E${r}`).dataValidation = { type: 'whole', operator: 'between', allowBlank: true, formulae: [1, 12] }
    formula(ws, `F${r}`, `C${r}*D${r}`, item ? item.c.qtd * item.c.custoMensal : 0, FMT_MOEDA)
  }
  ws.getColumn(1).width = 46
  for (let c = 2; c <= 12; c++) ws.getColumn(c).width = 20
}

/** Reajuste e ajuste em sequência, em %. */
const juntar = (a: number, b: number) => ((1 + a / 100) * (1 + b / 100) - 1) * 100
const juntarF = (a: string, b: string) => `((1+${a}/100)*(1+${b}/100)-1)*100`

/** Aba Despesas 2027: uma linha por centro de custo e conta, a partir da linha 5. */
const LINHA_DESPESA = 5
const REGRAS_LISTA = Object.keys(REGRAS_DESPESA) as RegraDespesa[]
const celRegra = (r: RegraDespesa) => `$AB$${LINHA_DESPESA + REGRAS_LISTA.indexOf(r)}`
/** Coluna do mês m de 2027 na aba Despesas: N..Y. */
const cMesDesp = (m: number) => col(13 + m)
const ultimaDespesa = (input: PlanilhaInput) => LINHA_DESPESA + input.resultado.despesas.linhas.length - 1

function blocoRotulo(bloco: BlocoCusto): string {
  if (bloco === 'controladoria') return 'Controladoria'
  if (bloco === 'estrutura') return 'Despesas indiretas (estrutura)'
  if (bloco === 'socios') return 'Pró-labore dos sócios e outros'
  const [area, tipo] = bloco.split('.')
  return `${AREAS_PLANEJAMENTO.find((a) => a.key === area)?.nome ?? area} - ${tipo === 'pessoas' ? 'Pessoas' : 'Demais despesas'}`
}

/** Despesas de um bloco no mês, somadas da aba Despesas 2027. */
const despesaF = (input: PlanilhaInput, bloco: BlocoCusto, m: number) => {
  const faixa = (L: string) => `${q(ABAS.despesas)}!$${L}$${LINHA_DESPESA}:$${L}$${ultimaDespesa(input)}`
  return `SUMIFS(${faixa(cMesDesp(m))},${faixa('D')},"${blocoRotulo(bloco)}")`
}

function abaDespesas(wb: ExcelJS.Workbook, input: PlanilhaInput) {
  const ws = wb.addWorksheet(ABAS.despesas, { views: [{ state: 'frozen', xSplit: 3, ySplit: 4 }] })
  const d = input.resultado.despesas
  const mesBase = (MESES_ABREV[d.mesBase - 1] ?? '').toLowerCase()
  titulo(
    ws,
    'Despesas 2027 por centro de custo e conta',
    d.porConta
      ? 'Regras da planilha de orçamento de 2027 sobre os títulos pagos no VIOS. Em amarelo, a regra de cada conta e o valor do ano (usado só em "Valor fixo no ano").'
      : 'Sem os títulos do VIOS: cada bloco repete 2026, mês a mês, com o reajuste.',
  )
  ws.getCell('A3').value = 'Meses de 2026 na média (janeiro até o mês-base)'
  ws.getCell('C3').value = d.mesBase
  wb.definedNames.add(`${q(ABAS.despesas)}!${REF_MESES_BASE}`, 'meses_base')
  cabecalho(ws, 4, [
    'Centro de custo', 'Conta', 'Nome da conta', 'Linha do DRE', `Pago jan–${mesBase}/26`, 'Não se repete em 2027', `Pago em ${mesBase}/26`, 'Regra de 2027',
    'Valor fixo no ano (R$)', 'Reajuste (%)', 'Mês do reajuste', 'Por mês, antes do reajuste (sem encargos)', 'Por mês, antes do reajuste', ...MESES_ABREV.map((m) => `${m}/27`), 'Total 2027',
  ])
  ws.getCell('AB4').value = 'Regras'
  ws.getCell('AB4').font = { bold: true }
  REGRAS_LISTA.forEach((r, i) => (ws.getCell(`AB${LINHA_DESPESA + i}`).value = REGRAS_DESPESA[r]))
  const fim = ultimaDespesa(input)
  const faixa = (L: string) => `$${L}$${LINHA_DESPESA}:$${L}$${fim}`
  const eh = (r: number, ...regras: RegraDespesa[]) => (regras.length === 1 ? `$H${r}=${celRegra(regras[0])}` : `OR(${regras.map((x) => `$H${r}=${celRegra(x)}`).join(',')})`)
  let r = LINHA_DESPESA
  for (const c of despesasPorCentro(d)) {
    for (const l of c.linhas) {
      const folha = l.conta.startsWith('8.1.')
      const reajuste = l.bloco === 'socios' ? '0' : l.bloco === 'estrutura' ? 'reajuste_indiretas' : 'reajuste'
      ws.getCell(`A${r}`).value = l.centro
      ws.getCell(`B${r}`).value = contaCurta(l.conta)
      ws.getCell(`C${r}`).value = l.nome
      ws.getCell(`D${r}`).value = blocoRotulo(l.bloco)
      for (const [L, v] of [['E', l.pago], ['F', l.fora], ['G', l.referencia]] as const) {
        ws.getCell(`${L}${r}`).value = v
        ws.getCell(`${L}${r}`).numFmt = FMT_MOEDA
      }
      if (d.porConta) {
        editavel(ws.getCell(`H${r}`), REGRAS_DESPESA[l.regra])
        ws.getCell(`H${r}`).dataValidation = { type: 'list', allowBlank: false, formulae: [`${celRegra(REGRAS_LISTA[0])}:${celRegra(REGRAS_LISTA[REGRAS_LISTA.length - 1])}`] }
        editavel(ws.getCell(`I${r}`), l.regra === 'valor' ? l.mensais[0] * 12 : null, FMT_MOEDA)
        formula(ws, `J${r}`, `IF(${eh(r, 'media', 'aluguel')},inflacao,IF(${eh(r, 'folha', 'encargo')},${reajuste},0))`, l.reajustePct, FMT_PCT_NUM)
        formula(ws, `K${r}`, `IF(${eh(r, 'aluguel')},7,IF(${eh(r, 'folha', 'encargo')},mes_reajuste,1))`, l.mesReajuste, '0')
        formula(
          ws,
          `L${r}`,
          `IF(${eh(r, 'media', 'media_sem')},(E${r}-F${r})/meses_base,IF(${eh(r, 'folha', 'repete', 'aluguel')},G${r},IF(${eh(r, 'valor')},I${r}/12,0)))`,
          l.regra === 'encargo' ? 0 : l.mensais[0],
          FMT_MOEDA,
        )
        // Encargo: mesma proporção de 2026 sobre a folha projetada do centro de custo.
        const folhaDo = (L: string) => `SUMIFS(${faixa(L)},${faixa('A')},$A${r},${faixa('Z')},"sim")`
        formula(ws, `M${r}`, `IF(${eh(r, 'encargo')},IF(${folhaDo('E')}>0,(E${r}-F${r})/${folhaDo('E')}*${folhaDo('L')},0),L${r})`, l.mensais[0], FMT_MOEDA)
      } else {
        ws.getCell(`H${r}`).value = 'Repete 2026'
        formula(ws, `J${r}`, l.reajustePct === 0 ? '0' : l.regra === 'folha' ? reajuste : 'inflacao', l.reajustePct, FMT_PCT_NUM)
        formula(ws, `K${r}`, l.regra === 'folha' ? 'mes_reajuste' : '1', l.mesReajuste, '0')
      }
      ws.getCell(`Z${r}`).value = folha ? 'sim' : ''
      for (let m = 1; m <= 12; m++) {
        const base = d.porConta ? `$M${r}` : `(${l.mensais[m - 1]})`
        formula(ws, `${cMesDesp(m)}${r}`, `${base}*IF(${m}>=$K${r},1+$J${r}/100,1)`, l.serie[m - 1], FMT_MOEDA)
      }
      formula(ws, `AA${r}`, `SUM(${cMesDesp(1)}${r}:${cMesDesp(12)}${r})`, soma(l.serie), FMT_MOEDA)
      r++
    }
  }
  ws.getCell(`A${r}`).value = 'Total (sem bônus, contratações e ajustes do cenário)'
  for (const L of ['E', 'F', 'G', ...MESES_ABREV.map((_, i) => cMesDesp(i + 1)), 'AA']) formula(ws, `${L}${r}`, `SUM(${L}${LINHA_DESPESA}:${L}${fim})`, null, FMT_MOEDA)
  linhaTotal(ws, r, 27)
  const notas = [
    `Não se repete em 2027: títulos de 2026 com estes textos na descrição: ${input.premissas.escritorio.naoRecorrentes.map((t) => `"${t}"`).join(', ') || 'nenhum'}.`,
    'O bônus (aba Bônus 2027), as comissões e os impostos têm premissa própria. A Conta Corrente Clientes é conta de compensação e não entra.',
  ]
  notas.forEach((txt, i) => {
    const cel = ws.getCell(`A${r + 2 + i}`)
    cel.value = txt
    cel.font = { italic: true, size: 9, color: { argb: 'FF64748B' } }
  })
  ws.getColumn(1).width = 30
  ws.getColumn(2).width = 10
  ws.getColumn(3).width = 38
  ws.getColumn(4).width = 32
  for (let c = 5; c <= 27; c++) ws.getColumn(c).width = c === 8 ? 32 : 15
  ws.getColumn(26).hidden = true
  ws.getColumn(28).width = 32
}

function abaBonus(wb: ExcelJS.Workbook, input: PlanilhaInput) {
  const ws = wb.addWorksheet(ABAS.bonus, { views: [{ state: 'frozen', xSplit: 1, ySplit: 9 }] })
  const e = input.premissas.escritorio
  const folha = input.resultado.folha
  const mesFolha = folha ? `${(MESES_ABREV[folha.mes - 1] ?? '').toLowerCase()}/26` : 'sem dados'
  titulo(
    ws,
    'Bônus 2027',
    'Bônus do ano = (folha dos colaboradores × nº de bônus + folha dos sócios de área × nº deles) × (1 + variação), dividido em 12 meses. 1 bônus = 1 folha mensal.',
  )
  const campos: [keyof typeof NOMES_BONUS, string, number | string | null, string | undefined][] = [
    ['bonus_por_ano', 'Nº de bônus por ano dos colaboradores (vazio = como em 2026, repete o que foi pago)', e.bonusPorAno, '0.0'],
    ['bonus_socio_area', 'Incluir os sócios de área (Sim ou Não)', e.bonusSocioArea ? 'Sim' : 'Não', undefined],
    ['bonus_socio_area_qtd', 'Nº de bônus por ano dos sócios de área', e.bonusSocioAreaQtd, '0.0'],
  ]
  for (const [nome, rotulo, valor, fmt] of campos) {
    const r = NOMES_BONUS[nome]
    ws.getCell(`A${r}`).value = rotulo
    editavel(ws.getCell(`B${r}`), valor, fmt)
    wb.definedNames.add(`${q(ABAS.bonus)}!$B$${r}`, nome)
  }
  ws.getCell(`B${NOMES_BONUS.bonus_socio_area}`).dataValidation = { type: 'list', allowBlank: false, formulae: ['"Sim,Não"'] }
  cabecalho(ws, 9, [
    'Área',
    `Folha mensal dos colaboradores (${mesFolha})`,
    `Folha mensal dos sócios de área (${mesFolha})`,
    'Variação aplicada (%)',
    'Bônus 2027 (ano)',
    'Bônus na base 2026',
    ...MESES_ABREV.map((m) => `${m}/26`),
  ])
  for (const { key, nome } of BLOCOS_BONUS_2027) {
    const r = linhaBonus(key)
    const f = folha?.blocos[key]
    const iArea = AREAS_2027.findIndex((a) => a.key === key)
    const variacao =
      key === 'operacoes_legais'
        ? { f: juntarF('reajuste', 'var_controladoria'), v: juntar(e.reajustePct, e.variacaoControladoriaPct) }
        : key === 'estrutura'
          ? { f: juntarF('reajuste_indiretas', 'var_estrutura'), v: juntar(e.reajusteIndiretasPct, e.variacaoEstruturaPct) }
          : {
              f: juntarF('reajuste', `${q(ABAS.premissas)}!$${COL_AREA.pessoas}$${LINHA_PREMISSA_AREA(iArea)}`),
              v: juntar(e.reajustePct, input.premissas.areas[AREAS_2027[iArea].key].variacaoPessoasPct),
            }
    ws.getCell(`A${r}`).value = nome
    editavel(ws.getCell(`B${r}`), f?.colaboradores ?? 0, FMT_MOEDA)
    editavel(ws.getCell(`C${r}`), f?.socios ?? 0, FMT_MOEDA)
    formula(ws, `D${r}`, variacao.f, variacao.v, FMT_PCT_NUM)
    formula(
      ws,
      `E${r}`,
      `IF(ISNUMBER(bonus_por_ano),(B${r}*bonus_por_ano+IF(bonus_socio_area="Sim",C${r}*bonus_socio_area_qtd,0)),F${r})*(1+D${r}/100)`,
      bonusBloco(folha, key, e, variacao.v).ano,
      FMT_MOEDA,
    )
    formula(ws, `F${r}`, `SUM(G${r}:R${r})`, soma(f?.pago ?? []), FMT_MOEDA)
    for (let m = 1; m <= 12; m++) {
      const c = ws.getCell(`${cMesBonus(m)}${r}`)
      c.value = f?.pago[m - 1] ?? 0
      c.numFmt = FMT_MOEDA
    }
  }
  const ini = linhaBonus(BLOCOS_BONUS_2027[0].key)
  const t = ini + BLOCOS_BONUS_2027.length
  ws.getCell(`A${t}`).value = 'Total'
  for (const L of ['B', 'C', 'E', 'F']) formula(ws, `${L}${t}`, `SUM(${L}${ini}:${L}${t - 1})`, null, FMT_MOEDA)
  linhaTotal(ws, t, 18)
  const notas = [
    'Folha: honorários de associados e salários pagos no mês, no VIOS. Sócio de área = gestor cadastrado no módulo DL.',
    'Com o nº de bônus vazio, 2027 repete o bônus pago em 2026 (colunas G a R) com a variação da linha.',
    'Centro de custo cuja folha não continua em 2027 fica fora da folha do bônus.',
    'Contratações novas não entram na conta: some o bônus no custo mensal delas, na aba Premissas.',
  ]
  notas.forEach((txt, i) => {
    const cel = ws.getCell(`A${t + 2 + i}`)
    cel.value = txt
    cel.font = { italic: true, size: 9, color: { argb: 'FF64748B' } }
  })
  ws.getColumn(1).width = 46
  for (let c = 2; c <= 18; c++) ws.getColumn(c).width = c <= 6 ? 20 : 13
}

/** 1/12 do bônus de 2027. */
const bonusMesF = (key: BlocoBonus) => `${q(ABAS.bonus)}!$E$${linhaBonus(key)}/12`

function abaBase(wb: ExcelJS.Workbook, nome: string, base: BaseAno, sub: string) {
  const ws = wb.addWorksheet(nome, { views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }] })
  titulo(ws, nome, sub)
  cabecalho(ws, 4, ['Área', 'Linha', ...MESES_ABREV, 'Total'])
  const escreve = (r: number, area: string, rotulo: string, valores: readonly (number | null)[]) => {
    ws.getCell(`A${r}`).value = area
    ws.getCell(`B${r}`).value = rotulo
    // Sem arredondar: a planilha recalcula igual ao simulador (o formato já mostra centavos).
    valores.forEach((v, i) => {
      const c = ws.getCell(`${cMes(i + 1)}${r}`)
      c.value = v
      c.numFmt = FMT_MOEDA
    })
    const numeros = valores.filter((v): v is number => v != null)
    if (numeros.length > 0) formula(ws, `O${r}`, `SUM(C${r}:N${r})`, soma(numeros), FMT_MOEDA)
    ws.getCell(`O${r}`).font = { bold: true }
  }
  AREAS_PLANEJAMENTO.forEach((a, i) => {
    const b: BaseArea = base.areas[a.key]
    const series = [b.receita, b.impostos, b.comissoes, b.pessoas, b.demais, b.controladoria]
    BASE_LINHAS.forEach((rot, j) => escreve(linhaBase(i, j), a.nome, rot, series[j]))
  })
  for (const l of linhasCaixaMensais(base.caixa)) {
    const r = linhaBaseCaixa(l.key)
    escreve(r, 'DRE do escritório', rotuloCaixa(l), l.valores)
    for (let m = 1; m <= 12; m++) {
      const X = cMes(m)
      const somaAreas = (j: number) => AREAS_PLANEJAMENTO.map((_, i) => `${X}${linhaBase(i, j)}`).join('+')
      const f = l.key === 'pessoas' ? somaAreas(B.pessoas) : l.key === 'demais' ? somaAreas(B.demais) : formulaCaixa(l.key, X, linhaBaseCaixa)
      if (f) formula(ws, `${X}${r}`, f, l.valores[m - 1], FMT_MOEDA)
    }
    if (l.tipo === 'resultado' || l.tipo === 'receita') linhaTotal(ws, r, 15)
  }
  ws.getCell(`A${LINHA_BASE_PROJ}`).value = 'Escritório'
  ws.getCell(`B${LINHA_BASE_PROJ}`).value = 'Mês projetado (ME / repete último mês fechado)'
  base.projetado.forEach((p, i) => {
    ws.getCell(`${cMes(i + 1)}${LINHA_BASE_PROJ}`).value = p ? 'sim' : ''
  })
  if (soma(base.semArea) > 0) {
    const r = LINHA_BASE_PROJ + 1
    escreve(r, 'Sem área', 'Receita sem área (não classificada)', base.semArea)
  }
  const ativas = AREAS_2027.map((a) => ({ i: idxBase(a.key), serie: base.areas[a.key].controladoria }))
  escreve(
    LINHA_BASE_RATEIO,
    'Escritório',
    'Controladoria rateada nas áreas ativas',
    MESES_ABREV.map((_, i) => soma(ativas.map((a) => a.serie[i]))),
  )
  for (let m = 1; m <= 12; m++) {
    const X = cMes(m)
    formula(ws, `${X}${LINHA_BASE_RATEIO}`, ativas.map((a) => `${X}${linhaBase(a.i, B.controladoria)}`).join('+'), soma(ativas.map((a) => a.serie[m - 1])), FMT_MOEDA)
  }
  ws.getColumn(1).width = 24
  ws.getColumn(2).width = 40
  for (let c = 3; c <= 15; c++) ws.getColumn(c).width = 15
}

function abaReceita(wb: ExcelJS.Workbook, input: PlanilhaInput) {
  const ws = wb.addWorksheet(ABAS.receita, { views: [{ state: 'frozen', xSplit: 3, ySplit: 4 }] })
  titulo(
    ws,
    'Meta de receita 2027',
    'Receita projetada, antes da inadimplência. Meta do ano = a da aba Premissas (em % ou em R$). Mês = meta do ano × peso do mês (sazonalidade 2026 da área ou 1/12).',
  )
  cabecalho(ws, 4, ['Área', 'Receita 2026', 'Meta 2027 (ano)', ...MESES_ABREV, 'Total', 'Crescimento'])
  const b26 = `${q(ABAS.base26)}!`
  AREAS_2027.forEach((a, i) => {
    const r = linhaReceita(i)
    const rb = linhaBase(idxBase(a.key), B.receita)
    const pr = LINHA_PREMISSA_AREA(i)
    const ra = input.resultado.areas[a.key]
    ws.getCell(`A${r}`).value = a.nome
    formula(ws, `B${r}`, `${b26}O${rb}`, ra.receitaBaseAno, FMT_MOEDA)
    formula(ws, `C${r}`, `${q(ABAS.premissas)}!$${COL_AREA.meta}$${pr}`, ra.receitaAno, FMT_MOEDA)
    for (let m = 1; m <= 12; m++) {
      formula(
        ws,
        `${cMesRec(m)}${r}`,
        `$C${r}*IF(distribuicao="linear",1/12,IF($B${r}=0,1/12,${b26}${cMes(m)}${rb}/$B${r}))`,
        ra.receita[m - 1],
        FMT_MOEDA,
      )
    }
    formula(ws, `P${r}`, `SUM(D${r}:O${r})`, ra.receitaAno, FMT_MOEDA)
    formula(ws, `Q${r}`, `IF(B${r}=0,"",P${r}/B${r}-1)`, ra.receitaBaseAno ? ra.receitaAno / ra.receitaBaseAno - 1 : '', FMT_PCT)
  })
  // Área encerrada: a receita 2026 entra na base do escritório; 2027 = 0.
  ENCERRADAS.forEach((a, j) => {
    const r = linhaReceita(AREAS_2027.length + j)
    ws.getCell(`A${r}`).value = `${a.nome} — sem projeção`
    ws.getCell(`A${r}`).font = { italic: true, color: { argb: 'FF94A3B8' } }
    formula(ws, `B${r}`, `${b26}O${linhaBase(idxBase(a.key), B.receita)}`, input.resultado.areas[a.key].receitaBaseAno, FMT_MOEDA)
    for (let c = 3; c <= 16; c++) {
      ws.getCell(`${col(c)}${r}`).value = 0
      ws.getCell(`${col(c)}${r}`).numFmt = FMT_MOEDA
    }
  })
  const t = LINHA_RECEITA_TOTAL
  ws.getCell(`A${t}`).value = 'Total'
  const esc = input.resultado.escritorio
  for (let c = 2; c <= 16; c++) {
    const L = col(c)
    const res = c === 2 ? esc.receitaBaseAno : c === 3 || c === 16 ? esc.receitaAno : esc.receita[c - 4]
    formula(ws, `${L}${t}`, `SUM(${L}5:${L}${t - 1})`, res, FMT_MOEDA)
  }
  formula(ws, `Q${t}`, `IF(B${t}=0,"",P${t}/B${t}-1)`, esc.receitaBaseAno ? esc.receitaAno / esc.receitaBaseAno - 1 : '', FMT_PCT)
  linhaTotal(ws, t, 17)
  ws.getColumn(1).width = 26
  for (let c = 2; c <= 17; c++) ws.getColumn(c).width = 15
}

function abaMargem(wb: ExcelJS.Workbook, input: PlanilhaInput) {
  const ws = wb.addWorksheet(ABAS.margem, { views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }] })
  titulo(
    ws,
    'Margem de contribuição e DRE 2027',
    'Na ordem das planilhas do DL: receita projetada − inadimplência = receita bruta; − impostos − comissões = receita líquida; − despesas operacionais − Controladoria = margem.',
  )
  cabecalho(ws, 4, ['Área', 'Linha', ...MESES_ABREV, 'Total', 'Margem % (da líquida)'])
  const b26 = `${q(ABAS.base26)}!`
  const prem = `${q(ABAS.premissas)}!`
  const [c0, c1] = faixaContratacoes(input.premissas)
  const contrat = (L: string) => `${prem}$${L}$${c0}:$${L}$${c1}`
  type ComMargem = Pick<
    PlanilhaInput['resultado']['escritorio'],
    'receita' | 'inadimplencia' | 'receitaBruta' | 'impostos' | 'comissoes' | 'pessoas' | 'demais' | 'controladoria' | 'margem'
  >
  const seriesDe = (x: ComMargem): Record<keyof typeof M, number[]> => ({
    projetada: x.receita,
    inadimplencia: x.inadimplencia,
    bruta: x.receitaBruta,
    impostos: x.impostos,
    comissoes: x.comissoes,
    liquida: x.receitaBruta.map((v, i) => v - x.impostos[i] - x.comissoes[i]),
    pessoas: x.pessoas,
    demais: x.demais,
    controladoria: x.controladoria,
    margem: x.margem,
  })
  const fechaBloco = (ini: number, area: string, series: Record<keyof typeof M, number[]>, margemPct: number | null) => {
    for (const k of M_KEYS) {
      const r = ini + M[k]
      ws.getCell(`A${r}`).value = area
      ws.getCell(`B${r}`).value = MARGEM_ROTULOS[k]
      formula(ws, `O${r}`, `SUM(C${r}:N${r})`, soma(series[k]), FMT_MOEDA)
      if (k === 'bruta' || k === 'liquida' || k === 'margem') linhaTotal(ws, r, 16)
    }
    const liquida = `O${ini + M.liquida}`
    formula(ws, `P${ini + M.margem}`, `IF(${liquida}=0,"",O${ini + M.margem}/${liquida})`, margemPct == null ? '' : margemPct / 100, FMT_PCT)
  }
  AREAS_2027.forEach((a, i) => {
    const ra = input.resultado.areas[a.key]
    const pr = LINHA_PREMISSA_AREA(i)
    const ib = idxBase(a.key)
    const ini = linhaMargem(i, 0)
    const series = seriesDe(ra)
    for (let m = 1; m <= 12; m++) {
      const X = cMes(m)
      const c = (k: keyof typeof M) => `${X}${ini + M[k]}`
      const ctrl = (L: string, linha: number) => `${b26}${L}${linha}`
      const ctrlArea = linhaBase(ib, B.controladoria)
      const f: Record<keyof typeof M, string> = {
        projetada: `${q(ABAS.receita)}!${cMesRec(m)}${linhaReceita(i)}`,
        inadimplencia: `${c('projetada')}*inadimplencia/100`,
        bruta: `${c('projetada')}-${c('inadimplencia')}`,
        impostos: `${c('bruta')}*aliquota/100`,
        comissoes: `${c('bruta')}*${prem}$${COL_AREA.comissao}$${pr}/100`,
        liquida: `${c('bruta')}-${c('impostos')}-${c('comissoes')}`,
        pessoas: `${despesaF(input, `${a.key}.pessoas`, m)}*(1+${prem}$${COL_AREA.pessoas}$${pr}/100)+SUMIFS(${contrat('F')},${contrat('A')},${prem}$A$${pr},${contrat('E')},"<="&${m})+${bonusMesF(a.key)}`,
        demais: `${despesaF(input, `${a.key}.demais`, m)}*(1+${prem}$${COL_AREA.demais}$${pr}/100)`,
        // Controladoria 2027 do escritório × parte da área no rateio de 2026 entre as áreas ativas (do mês ou, sem rateio no mês, do ano).
        controladoria: `${X}${linhaCaixa2027('controladoria')}*IF(${ctrl(X, LINHA_BASE_RATEIO)}>0,${ctrl(X, ctrlArea)}/${ctrl(X, LINHA_BASE_RATEIO)},IF(${ctrl('$O$', LINHA_BASE_RATEIO)}>0,${ctrl('$O$', ctrlArea)}/${ctrl('$O$', LINHA_BASE_RATEIO)},1/${AREAS_2027.length}))`,
        margem: `${c('liquida')}-${c('pessoas')}-${c('demais')}-${c('controladoria')}`,
      }
      for (const k of M_KEYS) formula(ws, c(k), f[k], series[k][m - 1], FMT_MOEDA)
    }
    fechaBloco(ini, a.nome, series, ra.margemPct)
  })
  const esc = input.resultado.escritorio
  const e0 = LINHA_ESC
  const seriesEsc = seriesDe(esc)
  for (const k of M_KEYS) {
    for (let m = 1; m <= 12; m++) {
      const X = cMes(m)
      formula(ws, `${X}${e0 + M[k]}`, AREAS_2027.map((_, i) => `${X}${linhaMargem(i, M[k])}`).join('+'), seriesEsc[k][m - 1], FMT_MOEDA)
    }
  }
  fechaBloco(e0, 'Escritório', seriesEsc, esc.margemPct)

  // DRE 2027: da receita às despesas das áreas vem do bloco acima; Controladoria, estrutura e sócios, da aba Despesas 2027; IRPJ e CSLL pelas premissas; o resto é 2026 × (1 + variação).
  const variacao: Partial<Record<DreLinhaKey, string>> = {
    controladoria: 'var_controladoria',
    estrutura: 'var_estrutura',
    socios: 'var_socios',
    investimentos: 'var_fora_opex',
    financeiro: 'var_fora_opex',
    deducoes: 'var_fora_opex',
    distribuicao: 'var_distribuicao',
  }
  const comBonus: Partial<Record<DreLinhaKey, BlocoBonus>> = { controladoria: 'operacoes_legais', estrutura: 'estrutura' }
  const doBloco: Partial<Record<DreLinhaKey, number>> = {
    receita_projetada: M.projetada,
    inadimplencia: M.inadimplencia,
    receita: M.bruta,
    impostos: M.impostos,
    comissoes: M.comissoes,
    pessoas: M.pessoas,
    demais: M.demais,
  }
  const impostoRenda: Partial<Record<DreLinhaKey, string>> = { irpj: 'irpj_pct', csll: 'csll_pct' }
  const formulaLinha = (key: DreLinhaKey, X: string, m: number): string => {
    const subtotal = formulaCaixa(key, X, linhaCaixa2027)
    if (subtotal) return subtotal
    const bloco = doBloco[key]
    if (bloco != null) return `${X}${e0 + bloco}`
    if (impostoRenda[key]) return `(${X}${linhaCaixa2027('receita')}-${X}${linhaCaixa2027('impostos')})*${impostoRenda[key]}/100`
    const projetada = key === 'controladoria' || key === 'estrutura' || key === 'socios'
    const base = projetada ? despesaF(input, key, m) : `${b26}${X}${linhaBaseCaixa(key)}`
    const bonus = comBonus[key]
    return `${base}*(1+${variacao[key]}/100)${bonus ? `+${bonusMesF(bonus)}` : ''}`
  }
  for (const l of linhasCaixaMensais(esc.caixa)) {
    const r = linhaCaixa2027(l.key)
    ws.getCell(`A${r}`).value = 'DRE do escritório'
    ws.getCell(`B${r}`).value = rotuloCaixa(l)
    for (let m = 1; m <= 12; m++) formula(ws, `${cMes(m)}${r}`, formulaLinha(l.key, cMes(m), m), l.valores[m - 1], FMT_MOEDA)
    formula(ws, `O${r}`, `SUM(C${r}:N${r})`, soma(l.valores.map((v) => v ?? 0)), FMT_MOEDA)
    if (l.tipo === 'resultado' || l.tipo === 'receita') linhaTotal(ws, r, 16)
  }
  ws.getColumn(1).width = 26
  ws.getColumn(2).width = 48
  for (let c = 3; c <= 16; c++) ws.getColumn(c).width = 15
}

function abaResumo(wb: ExcelJS.Workbook, input: PlanilhaInput) {
  const ws = wb.addWorksheet(ABAS.resumo, { views: [{ state: 'frozen', ySplit: 4 }] })
  titulo(ws, `Resumo — cenário “${input.cenarioNome}”${input.oficial ? ' (oficial)' : ''}`, '2026 = realizado + Melhor Estimativa/projeção. 2025 com imposto estimado e folha reclassificada pela pessoa.')
  cabecalho(ws, 4, [
    'Área',
    'Receita 2025',
    'Receita 2026',
    'Meta de receita 2027 (projetada)',
    'Receita bruta 2027 (depois da inadimplência)',
    'Cresc. 26/25',
    'Cresc. da meta 27/26',
    'Margem 2025',
    'Margem 2026',
    'Margem 2027',
    'Margem % 2027',
  ])
  const margemBase = (aba: string, i: number) =>
    BASE_LINHAS.map((_, j) => `${j === 0 ? '' : '-'}${q(aba)}!O${linhaBase(i, j)}`).join('')
  AREAS_PLANEJAMENTO.forEach((a, i) => {
    const r = 5 + i
    const ra = input.resultado.areas[a.key]
    const r25 = soma(input.base2025.areas[a.key].receita)
    const i27 = AREAS_2027.findIndex((x) => x.key === a.key)
    ws.getCell(`A${r}`).value = a.nome
    formula(ws, `B${r}`, `${q(ABAS.base25)}!O${linhaBase(i, B.receita)}`, r25, FMT_MOEDA)
    formula(ws, `C${r}`, `${q(ABAS.base26)}!O${linhaBase(i, B.receita)}`, ra.receitaBaseAno, FMT_MOEDA)
    formula(ws, `F${r}`, `IF(B${r}=0,"",C${r}/B${r}-1)`, r25 ? ra.receitaBaseAno / r25 - 1 : '', FMT_PCT)
    formula(ws, `H${r}`, margemBase(ABAS.base25, i), soma(margemArea(input.base2025.areas[a.key])), FMT_MOEDA)
    formula(ws, `I${r}`, margemBase(ABAS.base26, i), soma(margemArea(input.base2026.areas[a.key])), FMT_MOEDA)
    if (i27 < 0) {
      // Área encerrada: sem meta 2027.
      for (const L of ['D', 'E', 'J']) {
        ws.getCell(`${L}${r}`).value = 0
        ws.getCell(`${L}${r}`).numFmt = FMT_MOEDA
      }
      ws.getCell(`G${r}`).value = 'encerrada'
      ws.getCell(`K${r}`).value = 'encerrada'
      ws.getCell(`A${r}`).font = { italic: true, color: { argb: 'FF94A3B8' } }
      return
    }
    formula(ws, `D${r}`, `${q(ABAS.receita)}!P${linhaReceita(i27)}`, ra.receitaAno, FMT_MOEDA)
    formula(ws, `E${r}`, `${q(ABAS.margem)}!O${linhaMargem(i27, M.bruta)}`, ra.receitaBrutaAno, FMT_MOEDA)
    formula(ws, `G${r}`, `IF(C${r}=0,"",D${r}/C${r}-1)`, ra.receitaBaseAno ? ra.receitaAno / ra.receitaBaseAno - 1 : '', FMT_PCT)
    formula(ws, `J${r}`, `${q(ABAS.margem)}!O${linhaMargem(i27, M.margem)}`, ra.margemAno, FMT_MOEDA)
    formula(ws, `K${r}`, `${q(ABAS.margem)}!P${linhaMargem(i27, M.margem)}`, ra.margemPct == null ? '' : ra.margemPct / 100, FMT_PCT)
  })
  const t = 5 + AREAS_PLANEJAMENTO.length
  ws.getCell(`A${t}`).value = 'Total das áreas'
  for (const L of ['B', 'C', 'D', 'E', 'H', 'I', 'J']) formula(ws, `${L}${t}`, `SUM(${L}5:${L}${t - 1})`, null, FMT_MOEDA)
  formula(ws, `F${t}`, `IF(B${t}=0,"",C${t}/B${t}-1)`, null, FMT_PCT)
  formula(ws, `G${t}`, `IF(C${t}=0,"",D${t}/C${t}-1)`, null, FMT_PCT)
  const esc = input.resultado.escritorio
  formula(ws, `K${t}`, `${q(ABAS.margem)}!P${LINHA_ESC + M.margem}`, esc.margemPct == null ? '' : esc.margemPct / 100, FMT_PCT)
  linhaTotal(ws, t, 11)
  // DRE do escritório: mesmas linhas do resultado real, 2025 × 2026 × 2027. Linha que não existe no ano fica com "—".
  const rc = t + 2
  cabecalho(ws, rc, ['DRE do escritório (resultado de caixa)', '2025', '2026 (com projeção)', '2027', 'Var. 26/25', 'Var. 27/26'])
  const dre = linhasCaixaAno(esc.caixa, input.base2026.caixa)
  const dre25 = linhasCaixaAno(input.base2025.caixa, input.base2025.caixa)
  dre.forEach((l, i) => {
    const r = rc + 1 + i
    const v25 = dre25.find((x) => x.key === l.key)?.atual ?? null
    ws.getCell(`A${r}`).value = rotuloCaixa(l)
    const valor = (L: string, aba: string, linha: number, v: number | null) => {
      if (v == null) ws.getCell(`${L}${r}`).value = '—'
      else formula(ws, `${L}${r}`, `${q(aba)}!O${linha}`, v, FMT_MOEDA)
      ws.getCell(`${L}${r}`).alignment = { horizontal: 'right' }
    }
    valor('B', ABAS.base25, linhaBaseCaixa(l.key), v25)
    valor('C', ABAS.base26, linhaBaseCaixa(l.key), l.anterior)
    valor('D', ABAS.margem, linhaCaixa2027(l.key), l.atual)
    const variacao = (L: string, a: string, b: string, va: number | null, vb: number | null) => {
      if (va == null || vb == null) return
      formula(ws, `${L}${r}`, `IF(${b}${r}=0,"",(${a}${r}-${b}${r})/ABS(${b}${r}))`, vb ? (va - vb) / Math.abs(vb) : '', FMT_PCT)
    }
    variacao('E', 'C', 'B', l.anterior, v25)
    variacao('F', 'D', 'C', l.atual, l.anterior)
    if (l.tipo === 'resultado' || l.tipo === 'receita') linhaTotal(ws, r, 6)
  })
  const r1 = rc + 1 + dre.length + 1
  const semArea = soma(input.base2025.semArea)
  if (semArea > 0) {
    ws.getCell(`A${r1}`).value = 'Receita 2025 sem área (não classificada, fora das áreas)'
    ws.getCell(`B${r1}`).value = Math.round(semArea * 100) / 100
    ws.getCell(`B${r1}`).numFmt = FMT_MOEDA
  }
  ws.getColumn(1).width = 52
  for (let c = 2; c <= 11; c++) ws.getColumn(c).width = 17
}

/** Colunas da aba Carteira x Meta (linha 5 = primeira área). */
export const linhaCarteira = (iArea: number) => 5 + iArea

function abaCarteira(wb: ExcelJS.Workbook, input: PlanilhaInput, dados: DadosCarteira) {
  const ws = wb.addWorksheet(ABAS.carteira, { views: [{ state: 'frozen', xSplit: 1, ySplit: 4 }] })
  titulo(
    ws,
    'Carteira já lançada + dinheiro novo × meta 2027',
    'Gap = (meta − carteira) × (1 − inadimplência) − dinheiro novo recebido em 2026 (negativo = folga). Células em amarelo são editáveis: carteira do VIOS, dinheiro novo e profissionais.',
  )
  cabecalho(ws, 4, [
    'Área',
    'Receita 2026',
    'Carteira VIOS 2027',
    '(−) Inadimplência',
    'Carteira VIOS - Inadimplência',
    'Meta 2027 (projetada)',
    'Meta 2027 - Inadimplência',
    'Falta trazer',
    'Dinheiro novo 2026 (recebido)',
    'Gap (negativo = folga)',
    'Meta coberta',
    'Profissionais',
    'Pessoas e demais despesas',
    'Controladoria rateada',
    'Despesas indiretas (por profissionais)',
    'Pró-labore dos sócios (pela receita)',
    'Comissões (% da receita)',
    'Receita de equilíbrio',
    'Carteira + dinheiro novo − equilíbrio',
  ])
  const c = carteiraMeta(input.resultado, input.premissas.escritorio, dados)
  const mar = `${q(ABAS.margem)}!$O$`
  const t = linhaCarteira(AREAS_2027.length)
  const faixa = (L: string) => `$${L}$5:$${L}$${t - 1}`
  const escreve = (r: number, l: ReturnType<typeof carteiraMeta>['escritorio']) => {
    formula(ws, `D${r}`, `C${r}*inadimplencia/100`, l.inadimplencia, FMT_MOEDA)
    formula(ws, `E${r}`, `C${r}-D${r}`, l.carteiraLiquida, FMT_MOEDA)
    formula(ws, `G${r}`, `F${r}*(1-inadimplencia/100)`, l.metaEntra, FMT_MOEDA)
    formula(ws, `H${r}`, `G${r}-E${r}`, l.faltaTrazer, FMT_MOEDA)
    formula(ws, `J${r}`, `H${r}-I${r}`, l.gap, FMT_MOEDA)
    formula(ws, `K${r}`, `IF(G${r}=0,"",(E${r}+I${r})/G${r})`, l.coberturaPct == null ? '' : l.coberturaPct / 100, FMT_PCT)
    const liquido = `(1-(aliquota+Q${r}+(1-aliquota/100)*(irpj_pct+csll_pct))/100)`
    formula(ws, `R${r}`, `IF(OR(${liquido}<=0,$L$${t}=0),"",SUM(M${r}:P${r})/${liquido})`, l.equilibrio ?? '', FMT_MOEDA)
    formula(
      ws,
      `S${r}`,
      `IF(R${r}="","",E${r}+I${r}-R${r})`,
      l.equilibrio == null ? '' : l.carteiraLiquida + l.dinheiroNovo.recebido - l.equilibrio,
      FMT_MOEDA,
    )
  }
  AREAS_2027.forEach((a, i) => {
    const r = linhaCarteira(i)
    const l = c.areas[a.key]!
    ws.getCell(`A${r}`).value = a.nome
    formula(ws, `B${r}`, `${q(ABAS.receita)}!B${linhaReceita(i)}`, l.receita2026, FMT_MOEDA)
    editavel(ws.getCell(`C${r}`), l.carteira, FMT_MOEDA)
    formula(ws, `F${r}`, `${q(ABAS.receita)}!C${linhaReceita(i)}`, l.meta, FMT_MOEDA)
    editavel(ws.getCell(`I${r}`), l.dinheiroNovo.recebido, FMT_MOEDA)
    editavel(ws.getCell(`L${r}`), l.profissionais ?? 0, '0.0')
    formula(ws, `M${r}`, `${mar}${linhaMargem(i, M.pessoas)}+${mar}${linhaMargem(i, M.demais)}`, l.custos?.diretos ?? null, FMT_MOEDA)
    formula(ws, `N${r}`, `${mar}${linhaMargem(i, M.controladoria)}`, l.custos?.controladoria ?? null, FMT_MOEDA)
    formula(ws, `O${r}`, `IF($L$${t}=0,0,${mar}${linhaCaixa2027('estrutura')}*L${r}/$L$${t})`, l.custos?.indiretas ?? 0, FMT_MOEDA)
    formula(ws, `P${r}`, `IF($F$${t}=0,0,${mar}${linhaCaixa2027('socios')}*F${r}/$F$${t})`, l.custos?.socios ?? 0, FMT_MOEDA)
    formula(ws, `Q${r}`, `${q(ABAS.premissas)}!$${COL_AREA.comissao}$${LINHA_PREMISSA_AREA(i)}`, l.comissaoPct, FMT_PCT_NUM)
    escreve(r, l)
  })
  const e = c.escritorio
  ws.getCell(`A${t}`).value = 'Escritório'
  formula(ws, `B${t}`, `receita_2026_total`, e.receita2026, FMT_MOEDA)
  const totais: Record<string, number | null> = {
    C: e.carteira,
    F: e.meta,
    I: e.dinheiroNovo.recebido,
    L: e.profissionais ?? 0,
    M: e.custos?.diretos ?? null,
    N: e.custos?.controladoria ?? null,
    O: e.custos?.indiretas ?? null,
    P: e.custos?.socios ?? null,
  }
  for (const [L, v] of Object.entries(totais)) formula(ws, `${L}${t}`, `SUM(${faixa(L)})`, v, L === 'L' ? '0.0' : FMT_MOEDA)
  const bruta = `${mar}${LINHA_ESC + M.bruta}`
  formula(ws, `Q${t}`, `IF(${bruta}=0,0,${mar}${LINHA_ESC + M.comissoes}/${bruta}*100)`, e.comissaoPct, FMT_PCT_NUM)
  escreve(t, e)
  linhaTotal(ws, t, 19)
  ws.getCell(`A${t + 1}`).value = 'Soma dos gaps das áreas que não fecham (a folga de uma área não cobre a outra)'
  formula(ws, `J${t + 1}`, `SUMIF(${faixa('J')},">0")`, c.gapSemCompensar, FMT_MOEDA)
  const notas = [
    'Carteira VIOS 2027: títulos de honorários com vencimento em 2027 já lançados no VIOS na data em que a planilha foi gerada.',
    'Dinheiro novo 2026: recebido, o mesmo do gráfico "Dinheiro novo" da Receita (clientes novos no ano + séries parceladas novas de êxito/spot de clientes antigos, sem sucumbência).',
    'Receita de equilíbrio: receita recebida em que a área paga impostos, comissões, os próprios custos, a Controladoria, as despesas indiretas (por profissionais), o pró-labore dos sócios (pela receita), IRPJ e CSLL: resultado zero, como na planilha de hipóteses.',
    'A inadimplência é descontada da meta e da carteira; o dinheiro novo já é o recebido.',
    'A receita 2026 do escritório inclui as áreas encerradas.',
  ]
  notas.forEach((txt, i) => {
    const cel = ws.getCell(`A${t + 3 + i}`)
    cel.value = txt
    cel.font = { italic: true, size: 9, color: { argb: 'FF64748B' } }
  })
  ws.getColumn(1).width = 26
  for (let i = 2; i <= 19; i++) ws.getColumn(i).width = 18
}

function abaOperacionais(wb: ExcelJS.Workbook, input: PlanilhaInput) {
  const ws = wb.addWorksheet(ABAS.operacionais, { views: [{ state: 'frozen', ySplit: 4 }] })
  const mesF = (MESES_ABREV[input.ultimoMesFechado - 1] ?? '').toLowerCase()
  titulo(ws, 'Metas operacionais 2027', `2025 = ano inteiro; 2026 = jan–${mesF}. Meta 2027 em amarelo (editável). % em pontos; treinamento em minutos por pessoa; horas no período.`)
  cabecalho(ws, 4, ['Indicador', 'Grupo', 'Unidade', '2025', `2026 (jan–${mesF})`, 'Meta atual', 'Meta 2027 (escritório)', 'Falta vs. 2026', 'Variação da meta vs. 2026'])
  const linhaInd: Record<string, number> = {}
  INDICADORES.forEach((d, i) => {
    const r = 5 + i
    linhaInd[d.id] = r
    const v25 = input.indicadores.v25[d.id]?.acumulado ?? null
    const v26 = input.indicadores.v26[d.id]?.acumulado ?? null
    const meta = input.premissas.operacionais[d.id]?.escritorio ?? null
    ws.getCell(`A${r}`).value = d.nome
    ws.getCell(`B${r}`).value = d.grupo
    ws.getCell(`C${r}`).value = d.unidade
    ws.getCell(`D${r}`).value = v25 == null ? null : Math.round(v25 * 100) / 100
    ws.getCell(`E${r}`).value = v26 == null ? null : Math.round(v26 * 100) / 100
    ws.getCell(`F${r}`).value = d.metaAtual
    editavel(ws.getCell(`G${r}`), meta, '0.00')
    formula(ws, `H${r}`, `IF(OR(G${r}="",E${r}=""),"",G${r}-E${r})`, meta != null && v26 != null ? meta - v26 : '', '0.00')
    formula(ws, `I${r}`, `IF(OR(G${r}="",E${r}="",E${r}=0),"",G${r}/E${r}-1)`, meta != null && v26 ? meta / v26 - 1 : '', FMT_PCT)
    for (const L of ['D', 'E', 'F']) ws.getCell(`${L}${r}`).numFmt = '0.00'
  })
  const porArea = INDICADORES.filter((d) => d.porArea)
  const t2 = 5 + INDICADORES.length + 2
  ws.getCell(`A${t2}`).value = 'Metas próprias por área (vazio = usa a meta do escritório)'
  ws.getCell(`A${t2}`).font = { bold: true }
  cabecalho(ws, t2 + 1, ['Indicador', ...AREAS_2027.map((a) => a.nome)])
  const t3 = t2 + 2 + porArea.length + 2
  ws.getCell(`A${t3}`).value = 'Meta 2027 efetiva por área'
  ws.getCell(`A${t3}`).font = { bold: true }
  cabecalho(ws, t3 + 1, ['Indicador', ...AREAS_2027.map((a) => a.nome)])
  porArea.forEach((d, i) => {
    const r2 = t2 + 2 + i
    const r3 = t3 + 2 + i
    ws.getCell(`A${r2}`).value = d.nome
    ws.getCell(`A${r3}`).value = d.nome
    const p = input.premissas.operacionais[d.id]
    AREAS_2027.forEach((a, j) => {
      const L = col(2 + j)
      editavel(ws.getCell(`${L}${r2}`), p?.areas[a.key] ?? null, '0.00')
      const ef = metaEfetivaArea(p, a.key)
      formula(ws, `${L}${r3}`, `IF(${L}${r2}="",$G$${linhaInd[d.id]},${L}${r2})`, ef ?? '', '0.00')
    })
  })
  ws.getColumn(1).width = 44
  ws.getColumn(2).width = 18
  for (let c = 3; c <= 9; c++) ws.getColumn(c).width = 18
}

function abaLeia(wb: ExcelJS.Workbook, input: PlanilhaInput) {
  const ws = wb.addWorksheet(ABAS.leia)
  titulo(ws, 'Planejamento Estratégico 2027 — SIOE')
  const projetados = rotuloMesesProjetados(input.ultimoMesFechado)
  const linhas = [
    `Cenário: ${input.cenarioNome}${input.oficial ? ' (oficial)' : ''}`,
    `Gerado em: ${input.geradoEm.toLocaleString('pt-BR')}`,
    '',
    'Como usar: mude as células amarelas da aba "Premissas" (e as metas operacionais) — Receita 2027, Margem 2027 e Resumo recalculam.',
    '',
    'Abas:',
    '• Premissas — meta de crescimento do escritório e o desdobramento por área, impostos, IRPJ, CSLL, comissões, inadimplência, reajustes, inflação, ajustes, distribuição mensal e contratações.',
    '• Despesas 2027 — cada conta de cada centro de custo: o que foi pago em 2026, a regra da planilha de orçamento e 2027 mês a mês (fórmulas).',
    '• Bônus 2027 — nº de bônus por ano, com ou sem os sócios de área, e a folha mensal de cada área (fórmulas).',
    `• Base 2026 — realizado do SIOE até o último mês fechado + Melhor Estimativa (receita) e repetição do último mês fechado (custos)${projetados ? ` em ${projetados}` : ''}.`,
    '• Base 2025 — realizado de 2025 para comparação (imposto estimado pela taxa efetiva de 2026; folha de Facilities reclassificada pela pessoa).',
    ...(input.base2025.ajusteReceita
      ? [
          `• Receita 2025 provisória: total mensal do controle financeiro; inclui ${fmtMoeda(soma(input.base2025.ajusteReceita.total))} de ajuste (controle − VIOS) distribuído por área até o VIOS ser corrigido.`,
        ]
      : []),
    '• Receita 2027 — meta de receita por área e mês (fórmulas).',
    '• Margem 2027 — margem de contribuição por área e DRE do escritório (fórmulas).',
    '• Resumo — 2025 × 2026 × 2027 por área e DRE do escritório.',
    ...(input.carteira ? ['• Carteira x Meta 2027 — carteira já lançada no VIOS, dinheiro novo de 2026, gap até a meta e receita de equilíbrio por área (fórmulas).'] : []),
    '• Distressed Deals é área encerrada: aparece no histórico (2025/2026), sem projeção nem meta em 2027.',
    '• Metas Operacionais 2027 — indicadores 2025 × 2026 e metas do escritório e por área.',
    '',
    'Regras:',
    '• Receita: honorários recebidos (base caixa, sem juros), por área do VIOS; títulos de 2025 sem área seguem a classificação por cliente feita no SIOE.',
    '• Receita bruta de 2027 = receita projetada (meta) − inadimplência. A receita de 2025 e 2026 já é a recebida, por isso não tem desconto.',
    '• Margem de contribuição = receita bruta − impostos − comissões (= receita líquida) − pessoas − demais despesas da área − Controladoria (Operações Legais por % de horas da Ops). Margem % sobre a receita líquida, como no DL.',
    '• DRE do escritório: linhas na ordem das planilhas do DL, iguais às de Receita › Custos. EBITDA = margem − despesas indiretas (estrutura + pró-labore dos sócios e outros). Depois vêm IRPJ, CSLL, resultado, saídas de caixa fora do OPEX e distribuição de lucros.',
    '• IRPJ e CSLL: % sobre a receita bruta menos os impostos, só em 2027. Em 2025 e 2026 estão dentro do DAS (Simples), na linha de impostos e taxas.',
    '• Comissões: contas 4.1 do VIOS. Em 2027, % da receita bruta de cada área (começa na taxa dos meses fechados de 2026).',
    '• Controladoria 2027: total do escritório dividido entre as áreas ativas na proporção do rateio de 2026.',
    '• Despesas indiretas (estrutura) = Facilities, Financeiro, Marketing, RH, TI e Comercial.',
    '• Impostos: em 2025 e 2026 o DRE usa o que foi pago; a margem por área usa o imposto calculado sobre a receita. Em 2027 os dois usam a alíquota da premissa.',
    ...(input.base2025.ajusteReceita ? ['• A receita de 2025 no DRE é a do VIOS, sem o ajuste do controle financeiro.'] : []),
    '• Desdobramento da meta: área "Definido em %" usa o % dela e "Definido em R$" usa o valor do ano; as áreas "Automático" crescem todas o mesmo %, calculado para a soma das áreas bater a meta do escritório (o valor em R$, se preenchido, ou receita 2026 de todas as áreas × (1 + meta %)).',
    '• Despesas de 2027: média mensal de 2026 até o mês-base + inflação; folha do mês-base + reajuste; encargos na mesma proporção da folha; auxílio educacional fixo; aluguel reajustado em julho; custas sem reajuste; rescisões, férias e gastos pontuais não continuam.',
    '• Pessoas 2027 = contas de pessoal da área (aba Despesas 2027) × (1 + ajustes na equipe atual) + 1/12 do bônus de 2027 + Σ contratações (quantidade × custo mensal por pessoa) a partir do mês de início.',
    '• Conta Corrente Clientes é conta de compensação: não entra no DRE.',
  ]
  linhas.forEach((t, i) => {
    ws.getCell(`A${3 + i}`).value = t
  })
  ws.getColumn(1).width = 140
}

/** Monta todas as abas no workbook recebido. */
export function montarPlanilhaPlanejamento(wb: ExcelJS.Workbook, input: PlanilhaInput): void {
  wb.creator = 'SIOE'
  wb.created = input.geradoEm
  abaLeia(wb, input)
  abaPremissas(wb, input)
  abaDespesas(wb, input)
  abaBonus(wb, input)
  abaResumo(wb, input)
  if (input.carteira) abaCarteira(wb, input, input.carteira)
  abaReceita(wb, input)
  abaMargem(wb, input)
  abaBase(wb, ABAS.base26, input.base2026, `Valores do SIOE. Linha "Mês projetado" marca ${rotuloMesesProjetados(input.ultimoMesFechado) || 'os meses projetados'} (Melhor Estimativa / repetição do último mês fechado).`)
  abaBase(
    wb,
    ABAS.base25,
    input.base2025,
    `Valores do SIOE. Imposto estimado pela taxa efetiva de 2026 da área (o VIOS não tem número de NF em 2025).${
      input.base2025.ajusteReceita
        ? ` Receita provisória: inclui ${fmtMoeda(soma(input.base2025.ajusteReceita.total))} do controle financeiro que ainda não está no VIOS.`
        : ''
    }`,
  )
  abaOperacionais(wb, input)
  // Recalcula ao abrir no Excel.
  ;(wb as unknown as { calcProperties: { fullCalcOnLoad: boolean } }).calcProperties = { fullCalcOnLoad: true }
}
