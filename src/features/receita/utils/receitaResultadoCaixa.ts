import type { ReceitaDreBlocosMesRow, ReceitaResultadoCaixaMesRow } from '../types/receita.types'

export type ResultadoCaixaTotais = Omit<ReceitaResultadoCaixaMesRow, 'ano' | 'mes'>

const ZERO: ResultadoCaixaTotais = {
  receita: 0,
  opex: 0,
  distribuicao: 0,
  investimentos: 0,
  financeiro: 0,
  deducoes: 0,
  repasses: 0,
  transferencias: 0,
  compensacao: 0,
}

/** Último mês com dado para o ano (mês corrente no ano atual, dezembro nos anteriores). */
export function mesAtualResultadoCaixa(ano: number, ref = new Date()): number {
  const y = ref.getFullYear()
  if (ano < y) return 12
  if (ano > y) return 1
  return ref.getMonth() + 1
}

export function somarResultadoCaixa(
  rows: readonly ReceitaResultadoCaixaMesRow[],
  ano: number,
  mesIni: number,
  mesFim: number,
): ResultadoCaixaTotais {
  const out = { ...ZERO }
  for (const r of rows) {
    if (r.ano !== ano || r.mes < mesIni || r.mes > mesFim) continue
    for (const k of Object.keys(out) as Array<keyof ResultadoCaixaTotais>) out[k] += r[k]
  }
  return out
}

/** Variação % sobre o módulo do ano anterior (funciona com resultado negativo). */
export function variacaoPct(atual: number, anterior: number): number | null {
  if (!Number.isFinite(anterior) || anterior === 0) return atual === 0 ? 0 : null
  return ((atual - anterior) / Math.abs(anterior)) * 100
}

/** Saídas fora do OPEX que entram no resultado, na ordem do DRE. */
export const SAIDAS_NAO_OPEX = [
  {
    key: 'financeiro',
    label: 'Movimentações financeiras',
    descricao: 'Adiantamentos e devoluções de adiantamentos de clientes',
  },
  {
    key: 'deducoes',
    label: 'Devoluções (deduções da receita)',
    descricao: 'Devoluções de honorários e despesas',
  },
  {
    key: 'investimentos',
    label: 'Investimentos (CAPEX)',
    descricao: 'Equipamentos, móveis, reformas e melhorias',
  },
  {
    key: 'distribuicao',
    label: 'Distribuição de lucros aos sócios',
    descricao: 'Distribuição de lucros, dividendos fixos e retiradas dos sócios',
  },
] as const satisfies ReadonlyArray<{
  key: keyof ResultadoCaixaTotais
  label: string
  descricao: string
}>

/** Saídas que não são gasto do escritório — mostradas, mas fora do DRE. */
export const SAIDAS_FORA_CALCULO = [
  {
    key: 'repasses',
    label: 'Repasses a terceiros',
    descricao: 'Repasse de outras receitas: a entrada correspondente não está na Receita Bruta',
  },
  {
    key: 'transferencias',
    label: 'Transferências entre contas',
    descricao: 'Movimento entre contas correntes do próprio escritório',
  },
  {
    key: 'compensacao',
    label: 'Conta corrente de clientes',
    descricao: 'Conta de compensação: custas e despesas pagas em nome de clientes. O reembolso também não está na Receita Bruta',
  },
] as const satisfies ReadonlyArray<{
  key: keyof ResultadoCaixaTotais
  label: string
  descricao: string
}>

/**
 * Valores que formam o DRE. `null`/ausente = a linha não se aplica ao período (aparece "—" ou some).
 *
 * - `receita_projetada` e `inadimplencia`: só em projeção. No realizado a receita já é o que entrou.
 * - `irpj` e `csll`: no Simples Nacional estão dentro do DAS, na linha de impostos.
 */
export type DreValores = {
  receita_projetada?: number | null
  inadimplencia?: number | null
  receita: number
  impostos: number
  comissoes: number
  /** Despesas das áreas jurídicas, sem as comissões. `pessoas` e `demais` são a abertura dela. */
  operacionais: number
  pessoas?: number | null
  demais?: number | null
  controladoria: number
  estrutura: number
  socios: number
  irpj?: number | null
  csll?: number | null
  financeiro: number
  deducoes: number
  investimentos: number
  distribuicao: number
}

export type DreLinhaKey =
  | keyof DreValores
  | 'receita_liquida'
  | 'margem'
  | 'indiretas'
  | 'resultado_operacional'
  | 'resultado'
  | 'fluxo_caixa_livre'
  | 'geracao_caixa_liquida'

export type DreTipo = 'receita' | 'saida' | 'abertura' | 'resultado'

type DreDefinicao = {
  key: DreLinhaKey
  label: string
  tipo: DreTipo
  /** Nome da margem quando `tipo === 'resultado'`. */
  margem?: string
  valor: (v: DreValores) => number | null
  /** Sem valor nos dois períodos, a linha não aparece. */
  opcional?: boolean
  /** Linhas que formam esta (subtotal ou abertura), com o sinal. */
  conta?: readonly (readonly [DreLinhaKey, '+' | '−'])[]
}

const receitaLiquida = (v: DreValores) => v.receita - v.impostos - v.comissoes
const margem = (v: DreValores) => receitaLiquida(v) - v.operacionais - v.controladoria
const operacional = (v: DreValores) => margem(v) - v.estrutura - v.socios
const resultado = (v: DreValores) => operacional(v) - (v.irpj ?? 0) - (v.csll ?? 0)
const caixaLivre = (v: DreValores) => resultado(v) - v.financeiro - v.deducoes - v.investimentos
const geracao = (v: DreValores) => caixaLivre(v) - v.distribuicao

/**
 * Linhas do DRE na ordem contábil das planilhas do escritório ("Resultado DL", aba DL MENSAL) até o
 * Resultado e, dali em diante, na ordem da aba FCO (caixa). É a única lista: Receita › Custos, DL e
 * Planejamento 2027 usam esta.
 *
 * O EBITDA é o Resultado Operacional de Caixa: receita − OPEX. Todas as despesas entre a Receita Bruta
 * e o EBITDA somam o OPEX.
 */
export const DRE_LINHAS: readonly DreDefinicao[] = [
  { key: 'receita_projetada', label: 'Receita projetada (meta)', tipo: 'receita', valor: (v) => v.receita_projetada ?? null, opcional: true },
  { key: 'inadimplencia', label: '(−) Inadimplência', tipo: 'saida', valor: (v) => v.inadimplencia ?? null, opcional: true },
  { key: 'receita', label: 'Receita Bruta', tipo: 'receita', valor: (v) => v.receita },
  { key: 'impostos', label: '(−) Impostos e taxas', tipo: 'saida', valor: (v) => v.impostos },
  { key: 'comissoes', label: '(−) Comissões', tipo: 'saida', valor: (v) => v.comissoes },
  {
    key: 'receita_liquida', label: '(=) Receita Líquida', tipo: 'resultado', valor: receitaLiquida,
    conta: [['receita', '+'], ['impostos', '−'], ['comissoes', '−']],
  },
  { key: 'operacionais', label: '(−) Despesas operacionais das áreas', tipo: 'saida', valor: (v) => v.operacionais, conta: [['pessoas', '+'], ['demais', '+']] },
  { key: 'pessoas', label: 'Pessoas', tipo: 'abertura', valor: (v) => v.pessoas ?? null, opcional: true },
  { key: 'demais', label: 'Demais despesas', tipo: 'abertura', valor: (v) => v.demais ?? null, opcional: true },
  { key: 'controladoria', label: '(−) Despesas da Controladoria', tipo: 'saida', valor: (v) => v.controladoria },
  {
    key: 'margem', label: '(=) Margem de Contribuição', tipo: 'resultado', margem: 'Margem de contribuição %', valor: margem,
    conta: [['receita_liquida', '+'], ['operacionais', '−'], ['controladoria', '−']],
  },
  { key: 'indiretas', label: '(−) Despesas indiretas', tipo: 'saida', valor: (v) => v.estrutura + v.socios, conta: [['estrutura', '+'], ['socios', '+']] },
  { key: 'estrutura', label: 'Estrutura (Facilities, Financeiro, RH, TI, Marketing, Comercial)', tipo: 'abertura', valor: (v) => v.estrutura },
  { key: 'socios', label: 'Pró-labore dos sócios e outros', tipo: 'abertura', valor: (v) => v.socios },
  {
    key: 'resultado_operacional', label: '(=) EBITDA (Resultado Operacional de Caixa)', tipo: 'resultado', margem: 'Margem EBITDA', valor: operacional,
    conta: [['margem', '+'], ['indiretas', '−']],
  },
  { key: 'irpj', label: '(−) Impostos – IRPJ', tipo: 'saida', valor: (v) => v.irpj ?? null },
  { key: 'csll', label: '(−) Impostos – CSLL', tipo: 'saida', valor: (v) => v.csll ?? null },
  {
    key: 'resultado', label: '(=) Resultado', tipo: 'resultado', margem: 'Margem do resultado', valor: resultado,
    conta: [['resultado_operacional', '+'], ['irpj', '−'], ['csll', '−']],
  },
  { key: 'financeiro', label: '(−) Movimentações financeiras', tipo: 'saida', valor: (v) => v.financeiro },
  { key: 'deducoes', label: '(−) Devoluções (deduções da receita)', tipo: 'saida', valor: (v) => v.deducoes },
  { key: 'investimentos', label: '(−) Investimentos (CAPEX)', tipo: 'saida', valor: (v) => v.investimentos },
  {
    key: 'fluxo_caixa_livre', label: '(=) Fluxo de Caixa Livre', tipo: 'resultado', margem: 'Margem de caixa livre', valor: caixaLivre,
    conta: [['resultado', '+'], ['financeiro', '−'], ['deducoes', '−'], ['investimentos', '−']],
  },
  { key: 'distribuicao', label: '(−) Distribuição de lucros aos sócios', tipo: 'saida', valor: (v) => v.distribuicao },
  {
    key: 'geracao_caixa_liquida', label: '(=) Geração de Caixa Líquida', tipo: 'resultado', margem: 'Margem líquida de caixa', valor: geracao,
    conta: [['fluxo_caixa_livre', '+'], ['distribuicao', '−']],
  },
]

export type DreLinha = {
  key: DreLinhaKey
  label: string
  tipo: DreTipo
  margem?: string
  conta?: DreDefinicao['conta']
  /** null = não se aplica ao período ("—"). */
  atual: number | null
  anterior: number | null
}

/** Valor de uma linha do DRE (null = não se aplica). */
export function valorDre(v: DreValores, key: DreLinhaKey): number | null {
  return DRE_LINHAS.find((l) => l.key === key)?.valor(v) ?? null
}

/** Todas as linhas do DRE, na ordem, comparando dois períodos. */
export function buildDre(atual: DreValores, anterior: DreValores): DreLinha[] {
  return DRE_LINHAS.map((l) => ({
    key: l.key,
    label: l.label,
    tipo: l.tipo,
    margem: l.margem,
    conta: l.conta,
    atual: l.valor(atual),
    anterior: l.valor(anterior),
    opcional: l.opcional,
  }))
    .filter((l) => !(l.opcional && l.atual == null && l.anterior == null))
    .map(({ opcional: _, ...l }) => l)
}

/** % sobre a Receita Líquida, a base das margens nas planilhas do DL (null sem receita). */
export function pctReceitaLiquida(valor: number | null, receitaLiquidaPeriodo: number | null): number | null {
  if (valor == null || receitaLiquidaPeriodo == null || receitaLiquidaPeriodo <= 0) return null
  return (valor / receitaLiquidaPeriodo) * 100
}

/** Nome da linha sem o sinal na frente: "(=) Receita Líquida" → "Receita Líquida". */
export function nomeLinhaDre(label: string): string {
  return label.replace(/^\([−=+-]\)\s*/, '')
}

export type DreBlocosTotais = Omit<ReceitaDreBlocosMesRow, 'ano' | 'mes'>

export function somarDreBlocos(rows: readonly ReceitaDreBlocosMesRow[], ano: number, mesIni: number, mesFim: number): DreBlocosTotais {
  const out: DreBlocosTotais = { areas: 0, controladoria: 0, estrutura: 0, outros: 0, comissoes: 0 }
  for (const r of rows) {
    if (r.ano !== ano || r.mes < mesIni || r.mes > mesFim) continue
    for (const k of Object.keys(out) as Array<keyof DreBlocosTotais>) out[k] += r[k]
  }
  return out
}

/**
 * DRE realizado: receita, OPEX e saídas do resultado de caixa; o OPEX aberto pelos blocos.
 * Os blocos não têm os impostos e taxas pagos (contas 5.14.03 e 3.3): eles são a diferença para o OPEX,
 * então a soma das linhas fecha com o OPEX do painel menos a conta corrente de clientes.
 */
export function dreRealizado(t: ResultadoCaixaTotais, b: DreBlocosTotais): DreValores {
  return {
    receita: t.receita,
    impostos: centavos(t.opex - b.areas - b.controladoria - b.estrutura - b.outros - b.comissoes),
    comissoes: b.comissoes,
    operacionais: b.areas,
    controladoria: b.controladoria,
    estrutura: b.estrutura,
    socios: b.outros,
    financeiro: t.financeiro,
    deducoes: t.deducoes,
    investimentos: t.investimentos,
    distribuicao: t.distribuicao,
  }
}

export function centavos(v: number): number {
  return Math.round(v * 100) / 100
}

const DEPARTAMENTOS_AREAS = ['Insolvência', 'Trabalhista', 'Cível', 'Contratos', 'Recuperação de Crédito', 'Distressed Deals', 'Tributário']
const DEPARTAMENTOS_ESTRUTURA = ['Facilities', 'Financeiro', 'Marketing', 'R.H.', 'T.I.', 'Comercial']

export type DreBloco = 'areas' | 'controladoria' | 'estrutura' | 'outros'

/** Bloco do DRE de um departamento do VIOS (mesma regra de `planejamento_opex_blocos_mensal`). */
export function blocoDreDoDepartamento(departamento: string): DreBloco {
  if (DEPARTAMENTOS_AREAS.includes(departamento)) return 'areas'
  if (departamento === 'Operações Legais') return 'controladoria'
  return DEPARTAMENTOS_ESTRUTURA.includes(departamento) ? 'estrutura' : 'outros'
}

/** O que define a linha do DRE de um título pago no VIOS. */
export type TituloPago = {
  departamento: string | null
  conta_numero: string | null
  plano_contas: string | null
  grupo_conta: string | null
}

/** Linha do DRE de um título; `areas` = despesas operacionais das áreas. */
export type LinhaDoTitulo =
  | 'impostos'
  | 'comissoes'
  | 'areas'
  | 'controladoria'
  | 'estrutura'
  | 'socios'
  | 'financeiro'
  | 'deducoes'
  | 'investimentos'
  | 'distribuicao'

const FORA_DO_OPEX: Record<string, LinhaDoTitulo | null> = {
  'DISTRIBUICAO DE LUCROS': 'distribuicao',
  SOCIOS: 'distribuicao',
  INVESTIMENTOS: 'investimentos',
  'SAIDAS - EMPRESTIMOS APL. E DEVOLUCOES': 'financeiro',
  'DEDUCOES DA RECEITA': 'deducoes',
  // Repasses a terceiros: fora do DRE.
  'OUTRAS RECEITAS OPERACIONAIS': null,
}

const normGrupo = (s: string | null) =>
  (s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim()
    .replace(/\s+/g, ' ')

/** Mesmas regras do banco (`receita_resultado_caixa_mensal` e `planejamento_opex_blocos_mensal`). null = repasse ou transferência entre contas. */
export function linhaDoTitulo(t: TituloPago): LinhaDoTitulo | null {
  const conta = t.conta_numero ?? ''
  const grupo = normGrupo(t.grupo_conta) || (conta.startsWith('2.4.') ? 'DISTRIBUICAO DE LUCROS' : '')
  if (grupo in FORA_DO_OPEX) return /TRANSF.*ENTRE CONTAS/i.test(t.plano_contas ?? '') ? null : FORA_DO_OPEX[grupo]
  if (conta.startsWith('5.14.03') || conta.startsWith('3.3.')) return 'impostos'
  if (conta.startsWith('4.1.')) return 'comissoes'
  const bloco = blocoDreDoDepartamento(t.departamento ?? '')
  return bloco === 'outros' ? 'socios' : bloco
}

/**
 * Conta de compensação: custas, correspondentes e adiantamentos pagos em nome de clientes e depois reembolsados.
 * Não é despesa do escritório, e a entrada (reembolso) também não está na Receita Bruta: fica fora do DRE.
 */
export const CENTRO_COMPENSACAO = 'Conta Corrente Clientes'
export const ehCompensacao = (departamento: string | null): boolean => departamento === CENTRO_COMPENSACAO

/** Pagamentos da conta corrente de clientes em um mês, pela linha do DRE em que o banco os soma. */
export type ReceitaCompensacaoRow = { ano: number; mes: number; linha: LinhaDoTitulo; valor: number }

const FORA_OPEX_KEYS = ['financeiro', 'deducoes', 'investimentos', 'distribuicao'] as const

/** Tira a conta corrente de clientes do OPEX e das saídas fora do OPEX, e guarda o total em `compensacao`. */
export function tirarCompensacao(
  rows: readonly Omit<ReceitaResultadoCaixaMesRow, 'compensacao'>[],
  compensacao: readonly ReceitaCompensacaoRow[],
): ReceitaResultadoCaixaMesRow[] {
  return rows.map((r) => {
    const out: ReceitaResultadoCaixaMesRow = { ...r, compensacao: 0 }
    for (const c of compensacao) {
      if (c.ano !== r.ano || c.mes !== r.mes) continue
      const campo = FORA_OPEX_KEYS.find((k) => k === c.linha) ?? 'opex'
      out[campo] = centavos(out[campo] - c.valor)
      out.compensacao = centavos(out.compensacao + c.valor)
    }
    return out
  })
}

/** Bloco "outros" do mês sem a conta corrente de clientes (o banco não põe os impostos nos blocos). */
export function outrosSemCompensacao(outros: number, ano: number, mes: number, compensacao: readonly ReceitaCompensacaoRow[]): number {
  let out = outros
  for (const c of compensacao) {
    if (c.ano === ano && c.mes === mes && (c.linha === 'socios' || c.linha === 'comissoes')) out -= c.valor
  }
  return centavos(out)
}

/** Comissões (contas 4.1) pagas em um mês por um departamento. */
export type ReceitaComissaoRow = { ano: number; mes: number; departamento: string; valor: number }

/** Tira as comissões dos blocos e põe em linha própria. Os blocos vêm do banco com elas dentro. */
export function separarComissoes(
  blocos: readonly Omit<ReceitaDreBlocosMesRow, 'comissoes'>[],
  comissoes: readonly ReceitaComissaoRow[],
): ReceitaDreBlocosMesRow[] {
  return blocos.map((b) => {
    const out: ReceitaDreBlocosMesRow = { ...b, comissoes: 0 }
    for (const c of comissoes) {
      if (c.ano !== b.ano || c.mes !== b.mes) continue
      const bloco = blocoDreDoDepartamento(c.departamento)
      out[bloco] = centavos(out[bloco] - c.valor)
      out.comissoes = centavos(out.comissoes + c.valor)
    }
    return out
  })
}
