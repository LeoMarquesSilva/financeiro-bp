import { formatPercent } from '@/shared/utils/format'
import {
  EFICIENCIA_META_AGENDAMENTO,
  EFICIENCIA_META_EFICIENCIA_PROTOCOLO,
  EFICIENCIA_META_INDICE_INADIMPLENCIA,
  EFICIENCIA_META_PDI,
  EFICIENCIA_META_RECEITA_BRUTA,
  EFICIENCIA_META_SLA_PROTOCOLO,
  EFICIENCIA_META_VISTAGEM,
  EFICIENCIA_META_NPS,
  MESES_EFICIENCIA_ARQUIVO,
  type MesFiltroEficiencia,
} from '../constants'
import type { EficienciaOverview } from '../types/eficiencia.types'
import {
  cellApresentacaoKpi,
  cellApresentacaoNps,
  type ApresentacaoCell,
} from './apresentacaoMatrix'
import { calcularAtingimentoMetaKpi } from '@/features/receita/utils/receitaAcumuladoChart'
import type { ApresentacaoFinanceiroBundle } from './apresentacaoFinanceiro'
import { atingiuMetaKpi } from './overviewKpiMeta'

export type BonusDirecao = 'maior' | 'menor'

export type BonusIndicadorId =
  | 'receita'
  | 'inadimplencia'
  | 'sla_protocolo'
  | 'eficiencia_protocolo'
  | 'sla_ciencia'
  | 'sla_risco'
  | 'sla_comum'
  | 'retencao'
  | 'pdi'
  | 'desenvolvimento'
  | 'nps'
  | 'avaliacao_competencia'
  | 'reputacao'
  | 'exito'

export type BonusIndicadorRow = {
  id: BonusIndicadorId
  label: string
  meta: number
  resultado: number | null
  direcao: BonusDirecao
  peso: number
  contribuicao: number
  bateu: boolean | null
  /** Indicador fixo (sem fonte no SIOE) — valores do print. */
  fixo?: boolean
}

export type ApresentacaoBonusData = {
  periodoLabel: string
  mesInicio: number
  mesFim: number
  ano: number
  receitaPct: number | null
  /** Liberação de bônus: receita ≥ 95% da meta. */
  portaAberta: boolean
  notaPonderada: number
  indicadores: BonusIndicadorRow[]
  pesoTotal: number
  /** null = em branco (porta fechada). */
  bonusLabel: string | null
  parcelas: 1 | 2
  parcelaDatasLabel: string | null
}

/** Pesos do Programa de Bônus (soma 100%). */
export const BONUS_PESOS: Record<BonusIndicadorId, number> = {
  receita: 40,
  inadimplencia: 10,
  sla_protocolo: 3,
  eficiencia_protocolo: 3,
  sla_ciencia: 3,
  sla_risco: 3,
  sla_comum: 3,
  retencao: 5,
  pdi: 5,
  desenvolvimento: 5,
  nps: 10,
  avaliacao_competencia: 5,
  reputacao: 2.5,
  exito: 2.5,
}

/** Indicadores sem fonte no SIOE — valores fixos do print / combinado (Êxito: 0%, não bateu). */
const BONUS_FIXOS: BonusIndicadorRow[] = [
  {
    id: 'avaliacao_competencia',
    label: 'Avaliação de Competência',
    meta: 5,
    resultado: 100,
    direcao: 'maior',
    peso: BONUS_PESOS.avaliacao_competencia,
    contribuicao: BONUS_PESOS.avaliacao_competencia,
    bateu: true,
    fixo: true,
  },
  {
    id: 'reputacao',
    label: 'Reputação',
    meta: 0,
    resultado: 100,
    direcao: 'maior',
    peso: BONUS_PESOS.reputacao,
    contribuicao: BONUS_PESOS.reputacao,
    bateu: true,
    fixo: true,
  },
  {
    id: 'exito',
    label: 'Êxito',
    meta: 0,
    resultado: 0,
    direcao: 'maior',
    peso: BONUS_PESOS.exito,
    contribuicao: 0,
    bateu: false,
    fixo: true,
  },
]

/** Meta das linhas Reputação/Êxito no Bloco 4.1 (entrega com prazo, não percentual). */
export const EXITO_REPUTACAO_META_LABEL = 'Estruturar e apresentar, até 31/10/2026'

export type ExitoReputacaoLinha = {
  id: 'reputacao' | 'exito'
  title: string
  metaLabel: string
  cell: ApresentacaoCell
}

/**
 * Bloco 4.1 — Reputação e Êxito na faixa única (mesmo visual do NPS).
 * Usa os mesmos valores fixos do Programa de Bônus (Reputação 100%, Êxito 0%).
 */
export function linhasExitoReputacao(): ExitoReputacaoLinha[] {
  return (['reputacao', 'exito'] as const).map((id) => {
    const fixo = BONUS_FIXOS.find((r) => r.id === id)
    const value = fixo?.resultado ?? null
    return {
      id,
      title: fixo?.label ?? id,
      metaLabel: EXITO_REPUTACAO_META_LABEL,
      cell:
        value == null
          ? { label: '-', value: null, atingiu: null }
          : { value, label: formatPercent(value), atingiu: fixo?.bateu ?? null },
    }
  })
}

export const BONUS_GATILHO_RECEITA_PCT = 95

export function mesesRangeBonus(mesInicio: number, mesFim: number): number[] {
  const a = Math.min(mesInicio, mesFim)
  const b = Math.max(mesInicio, mesFim)
  return Array.from({ length: b - a + 1 }, (_, i) => a + i)
}

export function labelPeriodoBonus(mesInicio: number, mesFim: number, ano: number): string {
  const a = Math.min(mesInicio, mesFim)
  const b = Math.max(mesInicio, mesFim)
  const nome = (m: number) => {
    const raw = MESES_EFICIENCIA_ARQUIVO[m - 1] ?? String(m)
    const s = raw.toLocaleLowerCase('pt-BR')
    return s.charAt(0).toLocaleUpperCase('pt-BR') + s.slice(1)
  }
  if (a === b) return `${nome(a)}/${String(ano).slice(2)}`
  return `${nome(a)}–${nome(b)}/${String(ano).slice(2)}`
}

function rowFromValue(
  id: BonusIndicadorId,
  label: string,
  meta: number,
  resultado: number | null,
  direcao: BonusDirecao,
): BonusIndicadorRow {
  const peso = BONUS_PESOS[id]
  const comparacao = direcao === 'menor' ? 'maximo' : 'minimo'
  const bateu = atingiuMetaKpi(resultado, meta, comparacao)
  /** Bateu → contribuição = peso; senão 0,00% (sem rateio pelo % atingido). */
  const contribuicao = bateu ? peso : 0
  return {
    id,
    label,
    meta,
    resultado,
    direcao,
    peso,
    contribuicao,
    bateu,
  }
}

/**
 * Receita do bônus: recebido dos meses do período ÷ meta anual (R$ 10 mi, Jun–Dez).
 * Mesmo KPI "Atingimento da meta" da Receita — não a soma das metas só dos meses filtrados.
 */
function receitaBonusPct(
  financeiro: ApresentacaoFinanceiroBundle | null | undefined,
  ano: number,
  meses: number[],
): number | null {
  if (!financeiro?.rows.length) return null
  const atingimento = calcularAtingimentoMetaKpi(ano, financeiro.rows, new Date(), new Set(meses))
  return atingimento.metaAnual > 0 ? atingimento.pct : null
}

/**
 * Período da inadimplência no bônus: o filtro do Bloco, cortado no último mês com
 * inadimplência disponível (o mês corrente ainda não fechou). null = nada a mostrar.
 */
export function periodoInadimplenciaBonus(
  mesInicio: number,
  mesFim: number,
  mesMaxDisponivel: number,
): { mesInicio: number; mesFim: number } | null {
  const ini = Math.min(mesInicio, mesFim)
  const fim = Math.min(Math.max(mesInicio, mesFim), mesMaxDisponivel)
  return fim >= ini && fim > 0 ? { mesInicio: ini, mesFim: fim } : null
}

/**
 * Monta o Programa de Bônus consolidado no período (visão escritório).
 * NPS vem da pesquisa única do OrqestrAI (não tem série mensal).
 * Inadimplência = card "Resultado %" do período na seção Inadimplência
 * (saldo do período ÷ previsto do período, com as seleções de grupos salvas).
 */
export function buildApresentacaoBonus(
  overview: EficienciaOverview | null | undefined,
  financeiro: ApresentacaoFinanceiroBundle | null | undefined,
  ano: number,
  mesInicio: number,
  mesFim: number,
  npsScore: number | null = null,
  inadimplenciaPeriodoPct: number | null = null,
): ApresentacaoBonusData {
  const meses = mesesRangeBonus(mesInicio, mesFim)
  const mesFiltro: MesFiltroEficiencia = meses
  const periodoLabel = labelPeriodoBonus(mesInicio, mesFim, ano)

  const receitaPct = receitaBonusPct(financeiro, ano, meses)

  const kpi = (id: Parameters<typeof cellApresentacaoKpi>[0]) =>
    cellApresentacaoKpi(id, overview, '__consolidado__', mesFiltro, ano)

  const dinamicos: BonusIndicadorRow[] = [
    rowFromValue(
      'receita',
      'Receita',
      EFICIENCIA_META_RECEITA_BRUTA,
      receitaPct,
      'maior',
    ),
    rowFromValue(
      'inadimplencia',
      'Inadimplência',
      EFICIENCIA_META_INDICE_INADIMPLENCIA,
      inadimplenciaPeriodoPct,
      'menor',
    ),
    rowFromValue(
      'sla_protocolo',
      'SLA Protocolo',
      EFICIENCIA_META_SLA_PROTOCOLO,
      kpi('sla_protocolo').value,
      'maior',
    ),
    rowFromValue(
      'eficiencia_protocolo',
      'Eficiência Protocolo',
      EFICIENCIA_META_EFICIENCIA_PROTOCOLO,
      kpi('eficiencia_protocolo').value,
      'maior',
    ),
    rowFromValue(
      'sla_ciencia',
      'SLA Ciência',
      EFICIENCIA_META_AGENDAMENTO,
      kpi('sla_ciencia').value,
      'maior',
    ),
    rowFromValue(
      'sla_risco',
      'SLA Risco',
      EFICIENCIA_META_VISTAGEM,
      kpi('sla_vistagem_risco').value,
      'maior',
    ),
    rowFromValue(
      'sla_comum',
      'SLA Comum',
      EFICIENCIA_META_VISTAGEM,
      kpi('sla_vistagem_normal').value,
      'maior',
    ),
    rowFromValue(
      'retencao',
      'Retenção',
      overview?.turnover?.meta_pct_retencao_minima ?? 90,
      kpi('retencao').value,
      'maior',
    ),
    rowFromValue('pdi', 'PDI', EFICIENCIA_META_PDI, kpi('gestao_pdi').value, 'maior'),
    rowFromValue(
      'desenvolvimento',
      'Desenvolvimento',
      100,
      kpi('desenvolvimento').value,
      'maior',
    ),
    rowFromValue(
      'nps',
      'NPS',
      EFICIENCIA_META_NPS,
      cellApresentacaoNps(npsScore).value,
      'maior',
    ),
  ]

  const indicadores = [...dinamicos, ...BONUS_FIXOS]
  const notaPonderada =
    Math.round(indicadores.reduce((s, r) => s + r.contribuicao, 0) * 100) / 100
  const pesoTotal = Math.round(indicadores.reduce((s, r) => s + r.peso, 0) * 10) / 10

  const portaAberta =
    receitaPct != null && receitaPct >= BONUS_GATILHO_RECEITA_PCT

  const bateuMetaReceita =
    receitaPct != null && receitaPct >= EFICIENCIA_META_RECEITA_BRUTA

  let bonusLabel: string | null = null
  if (portaAberta) {
    bonusLabel = bateuMetaReceita ? '1 salário' : '½ salário'
  }

  const parcelas: 1 | 2 = bateuMetaReceita ? 1 : 2
  const parcelaDatasLabel =
    parcelas === 2
      ? `1ª 18/12/${ano} | 2ª 18/01/${ano + 1}`
      : `Pagamento único · 18/12/${ano}`

  return {
    periodoLabel,
    mesInicio: Math.min(mesInicio, mesFim),
    mesFim: Math.max(mesInicio, mesFim),
    ano,
    receitaPct,
    portaAberta,
    notaPonderada,
    indicadores,
    pesoTotal,
    bonusLabel,
    parcelas,
    parcelaDatasLabel,
  }
}

export function formatBonusPct(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return formatPercent(value)
}
