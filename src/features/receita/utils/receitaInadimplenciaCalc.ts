import type {
  ReceitaInadimplenciaDashboard,
  ReceitaInadimplenciaEvolucaoMes,
  ReceitaInadimplenciaGrupoMes,
  ReceitaInadimplenciaGrupoPeriodo,
} from '../types/receitaInadimplencia.types'

/**
 * REGRAS FIXAS — ver `.cursor/rules/receita-inadimplencia-agregacao.mdc`
 *
 * - Evolução: valorExibicaoEvolucao (congelado = histórico).
 * - KPI período: finalizarKpiPeriodo → grupos_periodo (saldo líquido do intervalo).
 * - Nunca somar evolução mensal no KPI acumulado.
 */

/** Grupos incluídos por mês (chave = número do mês). Ausente = usa valor original do servidor. */
export type SelecaoGruposPorMes = Record<number, Set<string>>

export function previstoMesEvolucao(m: ReceitaInadimplenciaEvolucaoMes): number {
  if (m.previsto != null && m.previsto > 0) return m.previsto
  if (m.pct > 0 && m.valor > 0) return m.valor / (m.pct / 100)
  return 0
}

export function calcularPctInadimplencia(valor: number, previstoMes: number): number {
  if (previstoMes <= 0) return 0
  return Math.round((valor / previstoMes) * 10000) / 100
}

export function calcularMesAjustado(
  grupos: ReceitaInadimplenciaGrupoMes[],
  incluidos: Set<string>,
  previstoMes: number,
): { valor: number; pct: number } {
  const selected = grupos.filter((g) => incluidos.has(g.grupo_cliente))
  const valor = selected.reduce((s, g) => s + g.inadimplencia, 0)
  const pct = calcularPctInadimplencia(valor, previstoMes)
  return { valor, pct }
}

export function gruposInadimplentesPadrao(grupos: ReceitaInadimplenciaGrupoMes[]): Set<string> {
  return new Set(grupos.filter((g) => g.inadimplencia > 0).map((g) => g.grupo_cliente))
}

export function valorCalculadoMes(m: ReceitaInadimplenciaEvolucaoMes): number {
  if (m.ajustado) return m.valor
  return m.valor_calculado ?? m.valor
}

/** Valor/pct efetivos: seleção manual > cálculo ao vivo (nunca snapshot congelado no acumulado). */
export function valorEfetivoMes(m: ReceitaInadimplenciaEvolucaoMes): { valor: number; pct: number } {
  if (m.ajustado) return { valor: m.valor, pct: m.pct }
  const valor = m.valor_calculado ?? m.valor
  const previsto = previstoMesEvolucao(m)
  return { valor, pct: calcularPctInadimplencia(valor, previsto) }
}

/**
 * Valor/% da tabela de evolução. Mês congelado = snapshot oficial do fechamento,
 * mesmo se houver seleção de grupos (a seleção afeta só o KPI do período).
 */
export function valorExibicaoEvolucao(m: ReceitaInadimplenciaEvolucaoMes): { valor: number; pct: number } {
  if (m.congelado) {
    const valor = m.valor_congelado ?? m.valor
    const pct =
      m.pct_congelado != null && m.pct_congelado > 0
        ? m.pct_congelado
        : calcularPctInadimplencia(valor, previstoMesEvolucao(m))
    return { valor, pct }
  }
  if (m.ajustado) return { valor: m.valor, pct: m.pct }
  return valorEfetivoMes(m)
}

/** Recalcula meses ainda não congelados (mês corrente). Congelados ficam no snapshot oficial. */
export function normalizarEvolucaoCalculada(
  dashboard: ReceitaInadimplenciaDashboard,
): ReceitaInadimplenciaDashboard {
  let alterou = false
  const evolucao = dashboard.evolucao.map((m) => {
    if (m.congelado || m.ajustado) return m
    const { valor, pct } = valorEfetivoMes(m)
    if (Math.abs(valor - m.valor) < 0.01 && Math.abs(pct - m.pct) < 0.01) return m
    alterou = true
    return { ...m, valor, pct }
  })
  if (!alterou) return dashboard
  return { ...dashboard, evolucao }
}

export function aplicarSelecaoGrupos(
  dashboard: ReceitaInadimplenciaDashboard,
  gruposPorMes: Record<number, ReceitaInadimplenciaGrupoMes[]>,
  selecaoPorMes: SelecaoGruposPorMes,
): ReceitaInadimplenciaDashboard {
  let algumMesAjustado = false
  const evolucao: ReceitaInadimplenciaEvolucaoMes[] = dashboard.evolucao.map((m) => {
    const grupos = gruposPorMes[m.mes]
    const incluidos = selecaoPorMes[m.mes]
    if (!grupos?.length || !incluidos) return m
    // Seleção de mês congelado não substitui o snapshot da evolução — só o KPI do período.
    if (m.congelado) return m

    algumMesAjustado = true
    const previsto = previstoMesEvolucao(m)
    const { valor, pct } = calcularMesAjustado(grupos, incluidos, previsto)
    const ajustado = Math.abs(valor - (m.valor_calculado ?? m.valor)) > 0.01
    return { ...m, valor, pct, ajustado }
  })

  if (!algumMesAjustado) {
    return dashboard
  }

  return {
    ...dashboard,
    evolucao,
  }
}

export function gruposPeriodoPadrao(grupos: ReceitaInadimplenciaGrupoPeriodo[]): Set<string> {
  return new Set(grupos.map((g) => g.grupo_cliente))
}

/** Grupos do período após exclusões feitas na seleção mensal (por mês). */
export function incluidosPeriodoDeSelecoesMensais(
  mesInicio: number,
  mesFim: number,
  gruposPeriodo: ReceitaInadimplenciaGrupoPeriodo[],
  gruposPorMes: Record<number, ReceitaInadimplenciaGrupoMes[]>,
  selecaoPorMes: SelecaoGruposPorMes,
): Set<string> | null {
  const mesesComSelecao = Object.keys(selecaoPorMes)
    .map(Number)
    .filter((m) => m >= mesInicio && m <= mesFim)
  if (mesesComSelecao.length === 0 || gruposPeriodo.length === 0) return null

  const incluidos = new Set(gruposPeriodo.map((g) => g.grupo_cliente))
  for (const mes of mesesComSelecao) {
    const sel = selecaoPorMes[mes]
    const grupos = gruposPorMes[mes] ?? []
    for (const g of grupos) {
      if (g.inadimplencia > 0 && !sel.has(g.grupo_cliente)) {
        incluidos.delete(g.grupo_cliente)
      }
    }
  }
  return incluidos
}

export function mesclarIncluidosPeriodo(
  manual: Set<string> | null,
  derivadoMensal: Set<string> | null,
): Set<string> | null {
  if (manual && derivadoMensal) {
    return new Set([...manual].filter((g) => derivadoMensal.has(g)))
  }
  return manual ?? derivadoMensal
}

export function calcularIncluidosEfetivosPeriodo(
  mesInicio: number,
  mesFim: number,
  gruposPeriodo: ReceitaInadimplenciaGrupoPeriodo[] | null,
  gruposPorMes: Record<number, ReceitaInadimplenciaGrupoMes[]>,
  selecaoPorMes: SelecaoGruposPorMes,
  gruposIncluidos: Set<string> | null,
): Set<string> | null {
  const incluidosMensal =
    gruposPeriodo != null
      ? incluidosPeriodoDeSelecoesMensais(
          mesInicio,
          mesFim,
          gruposPeriodo,
          gruposPorMes,
          selecaoPorMes,
        )
      : null
  return mesclarIncluidosPeriodo(gruposIncluidos, incluidosMensal)
}

export function calcularValorTotalPeriodo(
  grupos: ReceitaInadimplenciaGrupoPeriodo[],
  incluidos: Set<string>,
): number {
  return grupos.filter((g) => incluidos.has(g.grupo_cliente)).reduce((s, g) => s + g.valor, 0)
}

/**
 * KPI acumulado = saldo líquido do intervalo (grupos_periodo), não soma da evolução mensal.
 * A evolução pode exibir snapshots congelados mês a mês; o card Resultado R$ reflete o período ao vivo.
 */
export function calcularValorTotalPeriodoFromGrupos(
  grupos: ReceitaInadimplenciaGrupoPeriodo[],
  incluidos: Set<string> | null,
): number {
  const base = incluidos ?? gruposPeriodoPadrao(grupos)
  return calcularValorTotalPeriodo(grupos, base)
}

export function finalizarKpiPeriodo(
  dashboard: ReceitaInadimplenciaDashboard,
  grupos: ReceitaInadimplenciaGrupoPeriodo[] | null,
  incluidos: Set<string> | null,
): ReceitaInadimplenciaDashboard {
  const valor_total_periodo =
    grupos?.length && grupos.length > 0
      ? calcularValorTotalPeriodoFromGrupos(grupos, incluidos)
      : dashboard.valor_total_periodo

  const previsto_periodo = dashboard.evolucao.reduce((s, m) => s + previstoMesEvolucao(m), 0)
  const pct_periodo =
    previsto_periodo > 0
      ? calcularPctInadimplencia(valor_total_periodo, previsto_periodo)
      : dashboard.pct_periodo

  const top5_pct =
    valor_total_periodo > 0
      ? calcularPctInadimplencia(dashboard.top5_total, valor_total_periodo)
      : dashboard.top5_pct

  return {
    ...dashboard,
    valor_total_periodo,
    pct_periodo,
    top5_pct,
  }
}

export function aplicarSelecaoGruposPeriodo(
  dashboard: ReceitaInadimplenciaDashboard,
  grupos: ReceitaInadimplenciaGrupoPeriodo[] | null,
  incluidos: Set<string> | null,
): ReceitaInadimplenciaDashboard {
  if (!grupos?.length || !incluidos) return finalizarKpiPeriodo(dashboard, grupos, incluidos)

  const todosIncluidos =
    grupos.length === incluidos.size && grupos.every((g) => incluidos.has(g.grupo_cliente))

  return finalizarKpiPeriodo(
    {
      ...dashboard,
      clientes_ajustado: !todosIncluidos,
    },
    grupos,
    incluidos,
  )
}

/**
 * Cards "Resultado R$ / Resultado %" do período com as seleções de grupos salvas
 * (mensais e do período). Mesma conta da seção Inadimplência e do Programa de Bônus.
 */
export function montarDashboardInadimplenciaPeriodo(
  data: ReceitaInadimplenciaDashboard,
  gruposPeriodo: ReceitaInadimplenciaGrupoPeriodo[] | null,
  gruposPorMes: Record<number, ReceitaInadimplenciaGrupoMes[]>,
  selecaoPorMes: SelecaoGruposPorMes,
  gruposIncluidos: Set<string> | null,
): ReceitaInadimplenciaDashboard {
  const incluidos = calcularIncluidosEfetivosPeriodo(
    data.mes_inicio,
    data.mes_fim,
    gruposPeriodo,
    gruposPorMes,
    selecaoPorMes,
    gruposIncluidos,
  )
  const comGrupos = aplicarSelecaoGrupos(data, gruposPorMes, selecaoPorMes)
  const comCalculo = normalizarEvolucaoCalculada(comGrupos)
  const comPeriodo = aplicarSelecaoGruposPeriodo(comCalculo, gruposPeriodo, incluidos)
  if (comGrupos.evolucao.some((m) => m.ajustado) && !comPeriodo.clientes_ajustado) {
    return { ...comPeriodo, clientes_ajustado: true }
  }
  return comPeriodo
}
