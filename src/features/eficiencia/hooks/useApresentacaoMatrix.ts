import { useQueries, useQuery } from '@tanstack/react-query'
import { eficienciaService } from '../services/eficienciaService'
import type {
  EficienciaOverview,
  OpsLegaisIniciativasDashboard,
} from '../types/eficiencia.types'
import type { MesFiltroEficiencia } from '../constants'
import {
  APRESENTACAO_COLUNAS,
  APRESENTACAO_KPIS,
  areaKeyFromColuna,
  cellApresentacaoKpi,
  cellApresentacaoNps,
  metaDesenvolvimentoApresentacao,
  rodapeDesenvolvimentoApresentacao,
  type ApresentacaoCell,
  type ApresentacaoColunaKey,
  type ApresentacaoKpiId,
} from '../utils/apresentacaoMatrix'
import {
  cellApresentacaoCrescimentoReceita,
  cellApresentacaoIndiceInadimplencia,
  fetchApresentacaoFinanceiroBundle,
} from '../utils/apresentacaoFinanceiro'
import {
  fetchApresentacaoComposicao,
  mesReferenciaComposicao,
} from '../utils/apresentacaoComposicao'
import {
  fetchApresentacaoTopContratos,
  mesReferenciaTopContratos,
} from '../utils/apresentacaoTopContratos'
import { fetchApresentacaoBigNumber } from '../utils/apresentacaoBigNumber'
import { fetchApresentacaoControladoria } from '../utils/apresentacaoControladoria'
import { buildApresentacaoIniciativas } from '../utils/apresentacaoIniciativas'
import { buildApresentacaoMarketing } from '../utils/apresentacaoMarketing'
import { buildMarketingPautas } from '@/features/operacoes-legais/marketing/marketingPautas'
import { buildApresentacaoFinanceiroOps } from '../utils/apresentacaoFinanceiroOps'
import { fetchApresentacaoLideranca } from '../utils/apresentacaoLideranca'
import { buildApresentacaoBonus, periodoInadimplenciaBonus } from '../utils/apresentacaoBonus'
import { mesMaxDisponivelInadimplencia } from '@/features/receita/constants'
import { receitaInadimplenciaService } from '@/features/receita/services/receitaInadimplenciaService'
import { instagramService } from '@/features/operacoes-legais/marketing/instagramService'
import { cobrancaService } from '@/features/cobranca/services/cobrancaService'

export type ApresentacaoMatrixRow = {
  kpiId: ApresentacaoKpiId
  secao: (typeof APRESENTACAO_KPIS)[number]['secao']
  title: string
  metaLabel: string
  cells: ApresentacaoCell[]
}

/**
 * Carrega overview por coluna + financeiro + composição + Big Numbers.
 * Loading é por bloco — o slide não fica bloqueado no Big Numbers.
 * `bigNumberMeses` = período próprio do Bloco 4.
 * `iniciativasMesFiltro` = período próprio do Bloco 6 (não usa o filtro global).
 * `marketingMesFiltro` = período próprio do Bloco 7.
 * `financeiroOpsMesFiltro` = período próprio do Bloco 8.
 */
export function useApresentacaoMatrix(
  ano: number,
  mesFiltro: MesFiltroEficiencia,
  enabled: boolean,
  bigNumberMeses: number[] = [1, 2, 3, 4, 5, 6],
  iniciativasMesFiltro: MesFiltroEficiencia = null,
  marketingMesFiltro: MesFiltroEficiencia = null,
  financeiroOpsMesFiltro: MesFiltroEficiencia = null,
  bonusMesInicio = 6,
  bonusMesFim = 12,
) {
  const queries = useQueries({
    queries: APRESENTACAO_COLUNAS.map((col, index) => {
      const area = areaKeyFromColuna(col)
      return {
        queryKey: ['eficiencia', 'apresentacao-overview', ano, area] as const,
        queryFn: async (): Promise<EficienciaOverview> => {
          if (index > 0) {
            await new Promise((r) => setTimeout(r, index * 180))
          }
          return eficienciaService.getOverview(ano, area)
        },
        enabled,
        staleTime: 1000 * 60,
        retry: 2,
      }
    }),
  })

  const financeiroQuery = useQuery({
    queryKey: ['eficiencia', 'apresentacao-financeiro', ano] as const,
    queryFn: () => fetchApresentacaoFinanceiroBundle(ano),
    enabled,
    staleTime: 60_000,
  })

  const mesComposicao = mesReferenciaComposicao(ano, mesFiltro)
  const composicaoQuery = useQuery({
    queryKey: ['eficiencia', 'apresentacao-composicao', ano, mesComposicao] as const,
    queryFn: () => {
      const rows = financeiroQuery.data?.rows
      if (!rows) throw new Error('Dashboard financeiro indisponível')
      return fetchApresentacaoComposicao(ano, mesComposicao, rows)
    },
    enabled: enabled && !!financeiroQuery.data?.rows,
    staleTime: 60_000,
  })

  const mesTopContratos = mesReferenciaTopContratos(ano, mesFiltro)
  const topContratosQuery = useQuery({
    queryKey: ['eficiencia', 'apresentacao-top-contratos', ano, mesTopContratos] as const,
    queryFn: () => fetchApresentacaoTopContratos(ano, mesTopContratos, 5),
    enabled,
    staleTime: 60_000,
  })

  const mesesBnKey = bigNumberMeses.join(',')
  const bigNumberQuery = useQuery({
    queryKey: ['eficiencia', 'apresentacao-bignumber', ano, mesesBnKey] as const,
    queryFn: () => fetchApresentacaoBigNumber(ano, bigNumberMeses),
    enabled: enabled && bigNumberMeses.length > 0,
    staleTime: 60_000,
    retry: 1,
  })

  const controladoriaQuery = useQuery({
    queryKey: ['eficiencia', 'apresentacao-controladoria', ano] as const,
    queryFn: () => fetchApresentacaoControladoria(ano),
    enabled,
    staleTime: 60_000,
    retry: 1,
  })

  const liderancaQuery = useQuery({
    queryKey: ['eficiencia', 'apresentacao-lideranca', ano, mesFiltro] as const,
    queryFn: () => fetchApresentacaoLideranca(ano, mesFiltro),
    enabled,
    staleTime: 60_000,
    retry: 1,
  })

  const npsQuery = useQuery({
    queryKey: ['eficiencia', 'nps', ano] as const,
    queryFn: () => eficienciaService.fetchNpsKpi(ano),
    enabled,
    staleTime: 5 * 60 * 1000,
  })

  /** Bônus: Resultado % do período (mesma conta do card da seção Inadimplência). */
  const bonusInadPeriodo = periodoInadimplenciaBonus(
    bonusMesInicio,
    bonusMesFim,
    mesMaxDisponivelInadimplencia(ano),
  )
  const bonusInadQuery = useQuery({
    queryKey: [
      'eficiencia',
      'apresentacao-bonus-inadimplencia',
      ano,
      bonusInadPeriodo?.mesInicio ?? 0,
      bonusInadPeriodo?.mesFim ?? 0,
    ] as const,
    queryFn: () =>
      receitaInadimplenciaService.fetchDashboardPeriodoComSelecoes(
        ano,
        bonusInadPeriodo!.mesInicio,
        bonusInadPeriodo!.mesFim,
      ),
    enabled: enabled && bonusInadPeriodo != null,
    staleTime: 60_000,
    retry: 1,
  })

  /** Mesmo cache da aba Ops Legais — ClickUp uma vez por ano. */
  const iniciativasAnoQuery = useQuery({
    queryKey: ['eficiencia', 'ops-legais-iniciativas', ano] as const,
    queryFn: (): Promise<OpsLegaisIniciativasDashboard> =>
      eficienciaService.fetchOpsLegaisIniciativas(ano, null),
    enabled,
    staleTime: 5 * 60_000,
    retry: 1,
  })

  /** Mesmo cache da aba Marketing Instagram. */
  const marketingQuery = useQuery({
    queryKey: ['operacoes-legais', 'marketing', 'instagram'] as const,
    queryFn: () => instagramService.getDashboard(),
    enabled,
    staleTime: 5 * 60_000,
    retry: 1,
  })

  const marketingPautasQuery = useQuery({
    queryKey: ['operacoes-legais', 'marketing', 'pautas'] as const,
    queryFn: () => instagramService.listMarketingTasks(),
    enabled,
    staleTime: 5 * 60_000,
    retry: 1,
  })

  const antecipacaoQuery = useQuery({
    queryKey: ['eficiencia', 'ops-antecipacao-mensal', ano] as const,
    queryFn: () => eficienciaService.fetchOpsLegaisAntecipacaoMensal(ano),
    enabled,
    staleTime: 60_000,
    retry: 1,
  })

  const fechamentoQuery = useQuery({
    queryKey: ['eficiencia', 'ops-fechamento-mensal', ano] as const,
    queryFn: () => eficienciaService.fetchOpsLegaisFechamentoMensal(ano),
    enabled,
    staleTime: 60_000,
    retry: 1,
  })

  const cobrancaKpiQuery = useQuery({
    queryKey: ['cobranca', 'kpi-rows'] as const,
    queryFn: () => cobrancaService.listPainelKpi(),
    enabled,
    staleTime: 60_000,
    retry: 1,
  })

  const loadingMatrix =
    enabled &&
    (queries.some(
      (q: { isLoading: boolean; isPending: boolean }) => q.isLoading || q.isPending,
    ) ||
      financeiroQuery.isLoading ||
      financeiroQuery.isPending)

  const loadingComposicao =
    enabled &&
    (financeiroQuery.isLoading ||
      financeiroQuery.isPending ||
      composicaoQuery.isLoading ||
      composicaoQuery.isPending)

  const loadingBigNumber =
    enabled && (bigNumberQuery.isLoading || bigNumberQuery.isPending)

  const loadingControladoria =
    enabled && (controladoriaQuery.isLoading || controladoriaQuery.isPending)

  const loadingLideranca =
    enabled && (liderancaQuery.isLoading || liderancaQuery.isPending)

  const loadingIniciativas =
    enabled && (iniciativasAnoQuery.isLoading || iniciativasAnoQuery.isPending)

  const loadingMarketing =
    enabled &&
    (marketingQuery.isLoading ||
      marketingQuery.isPending ||
      marketingPautasQuery.isLoading ||
      marketingPautasQuery.isPending)

  const loadingFinanceiroOps =
    enabled &&
    (antecipacaoQuery.isLoading ||
      antecipacaoQuery.isPending ||
      fechamentoQuery.isLoading ||
      fechamentoQuery.isPending ||
      cobrancaKpiQuery.isLoading ||
      cobrancaKpiQuery.isPending)

  /** Compat: cópia dos blocos 1–2 exige a grade pronta. */
  const loading = loadingMatrix

  const error =
    queries.find((q: { error: Error | null }) => q.error)?.error ??
    (financeiroQuery.error instanceof Error
      ? financeiroQuery.error
      : financeiroQuery.error
        ? new Error(String(financeiroQuery.error))
        : null)

  const bigNumberError =
    bigNumberQuery.error instanceof Error
      ? bigNumberQuery.error
      : bigNumberQuery.error
        ? new Error(String(bigNumberQuery.error))
        : null

  const controladoriaError =
    controladoriaQuery.error instanceof Error
      ? controladoriaQuery.error
      : controladoriaQuery.error
        ? new Error(String(controladoriaQuery.error))
        : null

  const liderancaError =
    liderancaQuery.error instanceof Error
      ? liderancaQuery.error
      : liderancaQuery.error
        ? new Error(String(liderancaQuery.error))
        : null

  const iniciativasError =
    iniciativasAnoQuery.error instanceof Error
      ? iniciativasAnoQuery.error
      : iniciativasAnoQuery.error
        ? new Error(String(iniciativasAnoQuery.error))
        : null

  const marketingError =
    marketingQuery.error instanceof Error
      ? marketingQuery.error
      : marketingQuery.error
        ? new Error(String(marketingQuery.error))
        : null

  const financeiroOpsError =
    antecipacaoQuery.error instanceof Error
      ? antecipacaoQuery.error
      : fechamentoQuery.error instanceof Error
        ? fechamentoQuery.error
        : cobrancaKpiQuery.error instanceof Error
          ? cobrancaKpiQuery.error
          : antecipacaoQuery.error || fechamentoQuery.error || cobrancaKpiQuery.error
            ? new Error(
                String(
                  antecipacaoQuery.error || fechamentoQuery.error || cobrancaKpiQuery.error,
                ),
              )
            : null

  const iniciativas = iniciativasAnoQuery.data
    ? buildApresentacaoIniciativas(
        iniciativasAnoQuery.data,
        ano,
        iniciativasMesFiltro,
      )
    : null

  const marketing = marketingQuery.data
    ? buildApresentacaoMarketing(
        marketingQuery.data.posts ?? [],
        ano,
        marketingMesFiltro,
        buildMarketingPautas(marketingPautasQuery.data ?? []),
      )
    : null

  const financeiroOps =
    antecipacaoQuery.data != null &&
    fechamentoQuery.data != null &&
    cobrancaKpiQuery.data != null
      ? buildApresentacaoFinanceiroOps(
          antecipacaoQuery.data,
          fechamentoQuery.data,
          cobrancaKpiQuery.data,
          ano,
          financeiroOpsMesFiltro,
        )
      : null

  const byKey = new Map<ApresentacaoColunaKey, EficienciaOverview | null>()
  APRESENTACAO_COLUNAS.forEach((col, i) => {
    byKey.set(col.key, (queries[i]?.data as EficienciaOverview | undefined) ?? null)
  })

  const consolidado = byKey.get('__consolidado__')
  const consolidadoQuery = queries[APRESENTACAO_COLUNAS.findIndex((c) => c.key === '__consolidado__')]
  const metaDev = metaDesenvolvimentoApresentacao(consolidado)
  const financeiro = financeiroQuery.data

  const bonus =
    consolidado != null || financeiro != null
      ? buildApresentacaoBonus(
          consolidado,
          financeiro,
          ano,
          bonusMesInicio,
          bonusMesFim,
          npsQuery.data?.nps ?? null,
          bonusInadQuery.data?.pct_periodo ?? null,
        )
      : null

  const loadingBonus =
    enabled &&
    (Boolean(consolidadoQuery?.isLoading || consolidadoQuery?.isPending) ||
      financeiroQuery.isLoading ||
      financeiroQuery.isPending ||
      npsQuery.isLoading ||
      npsQuery.isPending ||
      (bonusInadPeriodo != null && bonusInadQuery.isPending))

  const rows: ApresentacaoMatrixRow[] = APRESENTACAO_KPIS.map((kpi) => {
    const metaLabel =
      kpi.id === 'desenvolvimento' ? metaDev : kpi.metaLabel
    const cells = APRESENTACAO_COLUNAS.map((col) => {
      if (kpi.id === 'crescimento_receita') {
        return cellApresentacaoCrescimentoReceita(col.key, financeiro, mesFiltro, ano)
      }
      if (kpi.id === 'indice_inadimplencia') {
        return cellApresentacaoIndiceInadimplencia(col.key, financeiro, mesFiltro, ano)
      }
      if (kpi.id === 'nps') {
        return cellApresentacaoNps(npsQuery.data?.nps)
      }
      return cellApresentacaoKpi(
        kpi.id,
        byKey.get(col.key),
        col.key,
        mesFiltro,
        ano,
      )
    })
    return {
      kpiId: kpi.id,
      secao: kpi.secao,
      title: kpi.title,
      metaLabel,
      cells,
    }
  })

  return {
    rows,
    colunas: APRESENTACAO_COLUNAS,
    composicao: composicaoQuery.data ?? null,
    receitaRows: financeiroQuery.data?.rows ?? null,
    topContratos: topContratosQuery.data ?? [],
    bigNumber: bigNumberQuery.data ?? null,
    controladoria: controladoriaQuery.data ?? null,
    lideranca: liderancaQuery.data ?? null,
    iniciativas,
    marketing,
    financeiroOps,
    bonus,
    loadingBonus,
    loading,
    loadingMatrix,
    loadingComposicao,
    loadingBigNumber,
    loadingControladoria,
    loadingLideranca,
    loadingIniciativas,
    loadingMarketing,
    loadingFinanceiroOps,
    error,
    bigNumberError,
    controladoriaError,
    liderancaError,
    iniciativasError,
    marketingError,
    financeiroOpsError,
    rodape: rodapeDesenvolvimentoApresentacao(consolidado),
  }
}
