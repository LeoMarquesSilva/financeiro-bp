/**
 * DRE do escritório no Planejamento 2027: as mesmas linhas, nomes e ordem do resultado real
 * (`DRE_LINHAS`, em Receita › Custos e DL), que seguem a ordem das planilhas do DL.
 *
 * - Meses realizados: exatamente os valores do resultado real (`receita_resultado_caixa_mensal`).
 * - As despesas do OPEX entram abertas nos blocos do planejamento. Como os blocos não têm os impostos e
 *   taxas pagos, a diferença entre o OPEX real e os blocos é a linha de impostos (confere com as contas
 *   5.14.03 e 3.3).
 *
 * Funções puras (imports com .ts) para rodar com `node --test`.
 */
import {
  DRE_LINHAS,
  buildDre,
  centavos,
  nomeLinhaDre,
  valorDre,
  type DreLinha,
  type DreLinhaKey,
  type DreValores,
} from '../../receita/utils/receitaResultadoCaixa.ts'
import type { ReceitaResultadoCaixaMesRow } from '../../receita/types/receita.types.ts'
import { soma, zeros12 } from './areasPlanejamento.ts'

/** Despesas que formam o OPEX, na ordem do DRE. */
const OPEX = ['impostos', 'comissoes', 'pessoas', 'demais', 'controladoria', 'estrutura', 'socios'] as const
type OpexKey = (typeof OPEX)[number]

const FORA_OPEX = ['financeiro', 'deducoes', 'investimentos', 'distribuicao'] as const
export type SaidaForaOpexKey = (typeof FORA_OPEX)[number]

/** Um ano do DRE, mês a mês. `null` = a linha não existe no ano. */
export type CaixaAno = Record<'receita' | OpexKey | SaidaForaOpexKey, number[]> & {
  /** Só em projeção: meta de receita e o desconto da inadimplência; a Receita Bruta é o que sobra. */
  receita_projetada: number[] | null
  inadimplencia: number[] | null
  /** Em 2025 e 2026 estão dentro do DAS (Simples), na linha de impostos. */
  irpj: number[] | null
  csll: number[] | null
}

type Blocos = Pick<CaixaAno, 'comissoes' | 'pessoas' | 'demais' | 'controladoria' | 'estrutura' | 'socios'>

const SEM_LINHAS_DE_PROJECAO = { receita_projetada: null, inadimplencia: null, irpj: null, csll: null }

/** OPEX do mês: todas as despesas entre a Receita Bruta e o EBITDA. */
export function opexMensal(c: CaixaAno): number[] {
  return zeros12().map((_, i) => soma(OPEX.map((k) => c[k][i] ?? 0)))
}

/** Ano realizado: receita e saídas do resultado real; OPEX aberto nos blocos + impostos. */
export function caixaRealizada(ano: number, rows: readonly ReceitaResultadoCaixaMesRow[], blocos: Blocos): CaixaAno {
  const serie = (campo: 'receita' | 'opex' | SaidaForaOpexKey) => {
    const out = zeros12()
    for (const r of rows) if (r.ano === ano && r.mes >= 1 && r.mes <= 12) out[r.mes - 1] = Number(r[campo]) || 0
    return out
  }
  const opex = serie('opex')
  const temReal = rows.some((r) => r.ano === ano)
  const somaBlocos = (i: number) => soma(OPEX.map((k) => (k === 'impostos' ? 0 : blocos[k][i])))
  return {
    ...SEM_LINHAS_DE_PROJECAO,
    receita: serie('receita'),
    ...blocos,
    impostos: opex.map((v, i) => (temReal ? centavos(v - somaBlocos(i)) : 0)),
    financeiro: serie('financeiro'),
    deducoes: serie('deducoes'),
    investimentos: serie('investimentos'),
    distribuicao: serie('distribuicao'),
  }
}

/** Impostos e taxas pagos ÷ Receita Bruta nos meses informados (fração). */
export function taxaImpostoPago(c: CaixaAno, meses: readonly number[]): number {
  const receita = soma(meses.map((m) => c.receita[m - 1] ?? 0))
  return receita > 0 ? soma(meses.map((m) => c.impostos[m - 1] ?? 0)) / receita : 0
}

/**
 * Meses depois do último fechado: receita = Melhor Estimativa; blocos do OPEX já projetados
 * (repetem o último mês fechado); impostos pela taxa paga no ano; saídas fora do OPEX pela média
 * dos meses fechados (variam muito de um mês para outro).
 */
export function projetarCaixa(real: CaixaAno, ultimoMesFechado: number, receitaProjetada: readonly number[], blocos: Blocos): CaixaAno {
  const fechados = Array.from({ length: Math.max(0, ultimoMesFechado) }, (_, i) => i + 1)
  const taxa = taxaImpostoPago(real, fechados)
  const proj = (i: number) => i + 1 > ultimoMesFechado
  const receita = real.receita.map((v, i) => (proj(i) ? receitaProjetada[i] ?? 0 : v))
  const fora = {} as Record<SaidaForaOpexKey, number[]>
  for (const k of FORA_OPEX) {
    const media = fechados.length > 0 ? soma(fechados.map((m) => real[k][m - 1])) / fechados.length : 0
    fora[k] = real[k].map((v, i) => (proj(i) ? media : v))
  }
  const impostos = real.impostos.map((v, i) => (proj(i) ? receita[i] * taxa : v))
  return { ...SEM_LINHAS_DE_PROJECAO, receita, ...blocos, impostos, ...fora }
}

function valoresDre(c: CaixaAno, f: (serie: readonly number[]) => number): DreValores {
  const opcional = (serie: readonly number[] | null) => (serie ? f(serie) : null)
  return {
    receita_projetada: opcional(c.receita_projetada),
    inadimplencia: opcional(c.inadimplencia),
    receita: f(c.receita),
    impostos: f(c.impostos),
    comissoes: f(c.comissoes),
    operacionais: f(c.pessoas) + f(c.demais),
    pessoas: f(c.pessoas),
    demais: f(c.demais),
    controladoria: f(c.controladoria),
    estrutura: f(c.estrutura),
    socios: f(c.socios),
    irpj: opcional(c.irpj),
    csll: opcional(c.csll),
    financeiro: f(c.financeiro),
    deducoes: f(c.deducoes),
    investimentos: f(c.investimentos),
    distribuicao: f(c.distribuicao),
  }
}

export type LinhaCaixa = DreLinha

/** Linhas do DRE do ano inteiro, comparando dois anos. */
export function linhasCaixaAno(atual: CaixaAno, anterior: CaixaAno): LinhaCaixa[] {
  return buildDre(valoresDre(atual, soma), valoresDre(anterior, soma))
}

export type LinhaCaixaMensal = { key: DreLinhaKey; label: string; tipo: DreLinha['tipo']; valores: (number | null)[] }

/** As mesmas linhas, mês a mês. */
export function linhasCaixaMensais(c: CaixaAno): LinhaCaixaMensal[] {
  const meses = zeros12().map((_, i) => {
    const t = valoresDre(c, (s) => s[i] ?? 0)
    return buildDre(t, t)
  })
  return meses[0].map((l, j) => ({ key: l.key, label: l.label, tipo: l.tipo, valores: meses.map((m) => m[j].atual) }))
}

/** Chaves das linhas na ordem do DRE: em projeção (2027) e no realizado (as planilhas acham a linha por elas). */
export const CHAVES_DRE_PROJECAO: readonly DreLinhaKey[] = DRE_LINHAS.map((l) => l.key)
export const CHAVES_DRE_REALIZADO: readonly DreLinhaKey[] = CHAVES_DRE_PROJECAO.filter((k) => k !== 'receita_projetada' && k !== 'inadimplencia')

/** Valor do ano de uma linha do DRE (ex.: `resultado_operacional`, `geracao_caixa_liquida`). */
export function totalLinhaCaixa(c: CaixaAno, key: DreLinhaKey): number {
  return valorDre(valoresDre(c, soma), key) ?? 0
}

export { nomeLinhaDre as nomeLinhaCaixa }
