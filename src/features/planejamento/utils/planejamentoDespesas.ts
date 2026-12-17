/**
 * Despesas de 2027 por centro de custo e conta, com as regras da planilha "BASE CP ORÇTO_2027" da Controladoria.
 *
 * Base: títulos pagos no VIOS de janeiro até o mês-base (outubro, como na planilha), sem as despesas que não se
 * repetem. Cada conta segue uma regra:
 *   - Média mensal + inflação: total do período ÷ meses × (1 + inflação). É a regra geral.
 *   - Média mensal, sem reajuste: custas judiciais; tarifas e IOF de Facilities.
 *   - Folha do mês-base + reajuste: honorários e salários. Áreas e Controladoria usam o reajuste; indiretas, o dissídio.
 *   - Encargo: a mesma proporção sobre a folha do centro (INSS, FGTS e IRRF).
 *   - Mês-base, sem reajuste: pró-labore dos sócios. Mês-base com reajuste em julho: aluguel.
 *   - Valor fixo no ano: auxílio educacional e o que a pessoa definir.
 *   - Não continua em 2027: rescisões, saldos, férias, reconhecimento, permutas e as exceções de cada centro.
 * O bônus fica fora daqui: tem premissa própria (planejamentoBonus).
 *
 * Sem os títulos do VIOS, cada bloco repete 2026 mês a mês com o reajuste (`porConta` = false; a tela avisa).
 *
 * Funções puras (imports com .ts) para rodar com `node --test`.
 */
import { AREAS_2027, soma, zeros12 } from './areasPlanejamento.ts'
import type { BaseAno } from './planejamentoBase.ts'
import { contaCurta, nomeCentro, termoNaDescricao, type BlocoCusto } from './planejamentoTitulos.ts'

export const REGRAS_DESPESA = {
  media: 'Média mensal + inflação',
  media_sem: 'Média mensal, sem reajuste',
  folha: 'Folha do mês-base + reajuste',
  encargo: 'Encargo: % sobre a folha',
  repete: 'Mês-base, sem reajuste',
  aluguel: 'Mês-base, reajuste em julho',
  valor: 'Valor fixo no ano',
  nao: 'Não continua em 2027',
} as const
export type RegraDespesa = keyof typeof REGRAS_DESPESA
export const ehRegra = (v: unknown): v is RegraDespesa => typeof v === 'string' && v in REGRAS_DESPESA

/** Regra de uma conta; `valorAno` só vale em "valor fixo no ano". */
export type DefinicaoDespesa = { regra: RegraDespesa; valorAno: number | null }

/** Premissas que a projeção das despesas usa. */
export type PremissasDespesas = {
  reajustePct: number
  mesReajuste: number
  /** Reajuste da folha das despesas indiretas (dissídio). */
  reajusteIndiretasPct: number
  inflacaoPct: number
  /** Último mês de 2026 usado na média e na folha. */
  mesBase: number
  naoRecorrentes: readonly string[]
  /** Regras trocadas no cenário, por `centro|conta`. */
  regrasDespesas: Readonly<Record<string, DefinicaoDespesa>>
}

/** Mês-base e percentuais da planilha de orçamento de 2027. */
export const DESPESAS_PLANILHA = { mesBase: 10, inflacaoPct: 5, reajustePct: 5, reajusteIndiretasPct: 6 } as const
const MES_REAJUSTE_ALUGUEL = 7

const r = (regra: RegraDespesa, valorAno: number | null = null): DefinicaoDespesa => ({ regra, valorAno })

/** Contas com regra diferente da geral, em qualquer centro (a primeira que casar vale). */
const POR_CONTA: readonly (readonly [string, DefinicaoDespesa])[] = [
  ['8.1.03', r('repete')],
  ['8.1.', r('folha')],
  ['8.3.01', r('encargo')],
  ['8.3.02', r('encargo')],
  ['8.3.03', r('encargo')],
  ['5.6.02', r('media_sem')],
  ['5.13.01', r('aluguel')],
  // Pontuais: férias e 13º pagos à parte, rescisões, saldos, reconhecimento, permutas; e o que não é despesa.
  ...['8.2.04', '8.2.05', '8.7.', '8.8.03', '5.16.09', '1.', '3.', '4.', '7.', '10.'].map((c) => [c, r('nao')] as const),
]

const AUXILIO = '8.4.05'
const AUXILIO_AREA = 12_000
const AUXILIO_INDIRETAS = 3_000
/** Centros com verba de auxílio educacional em 2027, mesmo sem gasto em 2026. */
const VERBA_AUXILIO: readonly { centro: string; bloco: BlocoCusto; valor: number }[] = [
  ...AREAS_2027.filter((a) => a.key !== 'tributario').map((a) => ({ centro: a.nome, bloco: `${a.key}.pessoas` as const, valor: AUXILIO_AREA })),
  { centro: nomeCentro('Operações Legais'), bloco: 'controladoria', valor: AUXILIO_AREA },
  ...['Facilities', 'Financeiro', 'Marketing', 'R.H.'].map((centro) => ({ centro, bloco: 'estrutura' as const, valor: AUXILIO_INDIRETAS })),
]

/** Exceções da planilha para uma conta de um centro de custo. */
const POR_CENTRO: Readonly<Record<string, DefinicaoDespesa>> = {
  'Insolvência|8.4.06': r('nao'),
  'Trabalhista|8.4.06': r('nao'),
  'Contratos|5.8.07': r('nao'),
  'Cível|8.5.01': r('nao'),
  'Financeiro|5.8.20': r('nao'),
  'Tributário|8.1.01': r('nao'),
  'Marketing|8.1.01': r('nao'),
  'Marketing|8.4.04': r('nao'),
  'Marketing|8.5.01': r('nao'),
  'Marketing|8.8.03': r('media'),
  'T.I.|5.18.02': r('nao'),
  'Facilities|5.15.04': r('nao'),
  'Facilities|5.18.01': r('media_sem'),
  'Facilities|5.18.02': r('media_sem'),
  'Comercial|5.15.04': r('valor', 6_300),
  ...Object.fromEntries(VERBA_AUXILIO.map((v) => [`${v.centro}|${AUXILIO}`, r('valor', v.valor)])),
}

export const idDespesa = (centro: string, conta: string) => `${centro}|${contaCurta(conta)}`

/** Regra da planilha para a conta de um centro de custo. */
export function regraPlanilha(centro: string, conta: string, socios = false): DefinicaoDespesa {
  const curta = contaCurta(conta)
  // Custas pagas pelos sócios não continuam na planilha.
  if (socios && curta.startsWith('5.6.02')) return r('nao')
  return POR_CENTRO[`${centro}|${curta}`] ?? POR_CONTA.find(([c]) => curta.startsWith(c))?.[1] ?? r('media')
}

export type LinhaDespesa = {
  id: string
  bloco: BlocoCusto
  centro: string
  conta: string
  nome: string
  /** Pago em 2026 até o mês-base. */
  pago: number
  /** Parte do pago que não se repete em 2027 (textos da premissa). */
  fora: number
  /** Pago no mês-base, sem o que não se repete. */
  referencia: number
  regra: RegraDespesa
  valorAno: number | null
  /** Regra da planilha e se o cenário trocou. */
  planilha: DefinicaoDespesa
  alterada: boolean
  /** Valor de cada mês de 2027 antes do reajuste. */
  mensais: number[]
  reajustePct: number
  /** Mês de 2027 em que o reajuste começa. */
  mesReajuste: number
  /** 2027, mês a mês, já com o reajuste. */
  serie: number[]
}

export type DespesasProjetadas = {
  /** false = sem os títulos do VIOS: uma linha por bloco, repetindo 2026. */
  porConta: boolean
  mesBase: number
  linhas: LinhaDespesa[]
  /** 2027 de um bloco, mês a mês. */
  serie: (bloco: BlocoCusto) => number[]
  semReajuste: (bloco: BlocoCusto) => number[]
}

const ehFolha = (conta: string) => conta.startsWith('8.1.')

function reajusteDa(regra: RegraDespesa, bloco: BlocoCusto, e: PremissasDespesas): { pct: number; mes: number } {
  if (regra === 'media') return { pct: e.inflacaoPct, mes: 1 }
  if (regra === 'aluguel') return { pct: e.inflacaoPct, mes: MES_REAJUSTE_ALUGUEL }
  if (regra === 'folha' || regra === 'encargo') {
    return { pct: bloco === 'socios' ? 0 : bloco === 'estrutura' ? e.reajusteIndiretasPct : e.reajustePct, mes: e.mesReajuste }
  }
  return { pct: 0, mes: 1 }
}

const comReajuste = (mensais: readonly number[], pct: number, mes: number) => mensais.map((v, i) => (i + 1 >= mes ? v * (1 + pct / 100) : v))

function resultado(linhas: LinhaDespesa[], porConta: boolean, mesBase: number): DespesasProjetadas {
  const somar = (campo: 'serie' | 'mensais') => {
    const out = new Map<BlocoCusto, number[]>()
    for (const l of linhas) {
      const s = out.get(l.bloco) ?? zeros12()
      l[campo].forEach((v, i) => (s[i] += v))
      out.set(l.bloco, s)
    }
    return (bloco: BlocoCusto) => out.get(bloco) ?? zeros12()
  }
  return { porConta, mesBase, linhas, serie: somar('serie'), semReajuste: somar('mensais') }
}

/** Mês-base do cenário, limitado ao último mês fechado. */
export function mesBaseValido(base: Pick<BaseAno, 'projetado'>, mesBase: number): number {
  return Math.max(1, Math.min(mesBase, base.projetado.lastIndexOf(false) + 1))
}

/** Sem os títulos do VIOS: cada bloco repete 2026 (sem o bônus pago), mês a mês, com o reajuste da folha ou a inflação. */
function porBloco(base: BaseAno, e: PremissasDespesas, mesBase: number): DespesasProjetadas {
  const pagoBonus = (bloco: 'operacoes_legais' | 'estrutura' | (typeof AREAS_2027)[number]['key']) => base.folha?.blocos[bloco].pago ?? zeros12()
  const linha = (bloco: BlocoCusto, centro: string, nome: string, serie: readonly number[], bonus: readonly number[], regra: RegraDespesa): LinhaDespesa => {
    const mensais = serie.map((v, i) => v - bonus[i])
    const { pct, mes } = bloco === 'socios' ? { pct: 0, mes: 1 } : reajusteDa(regra, bloco, e)
    return {
      id: `${centro}|${nome}`, bloco, centro, conta: '', nome, pago: soma(serie.slice(0, mesBase)), fora: 0, referencia: mensais[mesBase - 1], regra, valorAno: null,
      planilha: { regra, valorAno: null }, alterada: false, mensais, reajustePct: pct, mesReajuste: mes, serie: comReajuste(mensais, pct, mes),
    }
  }
  return resultado(
    [
      ...AREAS_2027.flatMap((a) => [
        linha(`${a.key}.pessoas`, a.nome, 'Pessoas (repete 2026)', base.areas[a.key].pessoas, pagoBonus(a.key), 'folha'),
        linha(`${a.key}.demais`, a.nome, 'Demais despesas (repete 2026)', base.areas[a.key].demais, zeros12(), 'media'),
      ]),
      linha('controladoria', nomeCentro('Operações Legais'), 'Controladoria (repete 2026)', base.controladoriaTotal, pagoBonus('operacoes_legais'), 'media'),
      linha('estrutura', 'Despesas indiretas', 'Estrutura (repete 2026)', base.estrutura, pagoBonus('estrutura'), 'media'),
      linha('socios', 'Sócios', 'Pró-labore e outros (repete 2026)', base.outros, zeros12(), 'repete'),
    ],
    false,
    mesBase,
  )
}

export function projetarDespesas(base: BaseAno, e: PremissasDespesas): DespesasProjetadas {
  const mesBase = mesBaseValido(base, e.mesBase)
  if (!base.titulos) return porBloco(base, e, mesBase)
  type Conta = Pick<LinhaDespesa, 'bloco' | 'centro' | 'conta' | 'nome' | 'pago' | 'fora' | 'referencia'>
  const contas = new Map<string, Conta>()
  const pega = (bloco: BlocoCusto, centro: string, conta: string, nome: string): Conta => {
    const k = `${bloco}|${idDespesa(centro, conta)}`
    const c = contas.get(k) ?? { bloco, centro, conta, nome: nome.toLocaleUpperCase('pt-BR') || 'SEM CONTA', pago: 0, fora: 0, referencia: 0 }
    contas.set(k, c)
    return c
  }
  for (const t of base.titulos) {
    const c = pega(t.bloco, t.centro, t.conta, t.nomeConta)
    if (t.mes > mesBase) continue
    c.pago += t.valor
    if (termoNaDescricao(t.descricao, e.naoRecorrentes)) c.fora += t.valor
    else if (t.mes === mesBase) c.referencia += t.valor
  }
  for (const v of VERBA_AUXILIO) pega(v.bloco, v.centro, `${AUXILIO}.000`, 'Auxílio educacional')

  // Conta com títulos em dois blocos (pessoas e demais) tem uma regra só: o valor fixo entra uma vez.
  const comValor = new Set<string>()
  // Primeiro tudo menos os encargos, que dependem da folha projetada do centro.
  const linhas = [...contas.values()].map((c): LinhaDespesa => {
    const id = idDespesa(c.centro, c.conta)
    const planilha = regraPlanilha(c.centro, c.conta, c.bloco === 'socios')
    const trocada = e.regrasDespesas[id]
    const { regra, valorAno } = trocada ?? planilha
    const valorFixo = regra === 'valor' && !comValor.has(id) ? (valorAno ?? 0) / 12 : 0
    if (regra === 'valor') comValor.add(id)
    const mensal =
      regra === 'media' || regra === 'media_sem'
        ? (c.pago - c.fora) / mesBase
        : regra === 'folha' || regra === 'repete' || regra === 'aluguel'
          ? c.referencia
          : valorFixo
    const { pct, mes } = reajusteDa(regra, c.bloco, e)
    const mensais = zeros12().map(() => mensal)
    return { ...c, id, regra, valorAno, planilha, alterada: trocada != null, mensais, reajustePct: pct, mesReajuste: mes, serie: comReajuste(mensais, pct, mes) }
  })
  const folhaDo = (centro: string, f: (l: LinhaDespesa) => number) => soma(linhas.filter((l) => l.centro === centro && ehFolha(l.conta)).map(f))
  const encargos = linhas
    .filter((l) => l.regra === 'encargo')
    .map((l) => {
      const paga = folhaDo(l.centro, (x) => x.pago)
      return { l, mensal: paga > 0 ? ((l.pago - l.fora) / paga) * folhaDo(l.centro, (x) => x.mensais[0]) : 0 }
    })
  for (const { l, mensal } of encargos) {
    l.mensais = zeros12().map(() => mensal)
    l.serie = comReajuste(l.mensais, l.reajustePct, l.mesReajuste)
  }
  return resultado(linhas, true, mesBase)
}

/** Lê as regras salvas no cenário, sem as inválidas. */
export function lerRegrasDespesas(raw: unknown): Record<string, DefinicaoDespesa> {
  const out: Record<string, DefinicaoDespesa> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const d = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    if (!ehRegra(d.regra)) continue
    const valor = d.valorAno == null || d.valorAno === '' ? null : Number(d.valorAno)
    out[id] = { regra: d.regra, valorAno: valor != null && Number.isFinite(valor) ? Math.max(0, valor) : null }
  }
  return out
}

export type CentroDespesa = { centro: string; linhas: LinhaDespesa[]; pago: number; fora: number; ano: number }

/** Linhas agrupadas por centro de custo, na ordem das abas da planilha: áreas, Controladoria, indiretas e sócios. */
export function despesasPorCentro(d: DespesasProjetadas): CentroDespesa[] {
  const ordem = (b: BlocoCusto) => (b === 'controladoria' ? 100 : b === 'estrutura' ? 200 : b === 'socios' ? 300 : AREAS_2027.findIndex((a) => b.startsWith(`${a.key}.`)))
  const centros = new Map<string, CentroDespesa & { ordem: number }>()
  for (const l of d.linhas) {
    const c = centros.get(l.centro) ?? { centro: l.centro, linhas: [], pago: 0, fora: 0, ano: 0, ordem: ordem(l.bloco) }
    c.linhas.push(l)
    c.pago += l.pago
    c.fora += l.fora
    c.ano += soma(l.serie)
    centros.set(l.centro, c)
  }
  return [...centros.values()]
    .sort((a, b) => a.ordem - b.ordem || a.centro.localeCompare(b.centro, 'pt-BR'))
    .map(({ ordem: _o, ...c }) => ({ ...c, linhas: c.linhas.sort((a, b) => soma(b.serie) - soma(a.serie) || b.pago - a.pago) }))
}

