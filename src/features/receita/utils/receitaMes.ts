/** Mês ainda não ocorreu no calendário (ex.: julho quando estamos em junho do mesmo ano). */
export function isMesFuturo(ano: number, mes: number, ref = new Date()): boolean {
  const y = ref.getFullYear()
  const m = ref.getMonth() + 1
  if (ano > y) return true
  if (ano < y) return false
  return mes > m
}

/** Mês já encerrado (anterior ao mês corrente no calendário). */
export function isMesFechado(ano: number, mes: number, ref = new Date()): boolean {
  const y = ref.getFullYear()
  const m = ref.getMonth() + 1
  if (ano < y) return true
  if (ano > y) return false
  return mes < m
}

/** Mês corrente no calendário (ex.: julho quando estamos em jul/2026). */
export function isMesAtual(ano: number, mes: number, ref = new Date()): boolean {
  const y = ref.getFullYear()
  const m = ref.getMonth() + 1
  return ano === y && mes === m
}

export type ReceitaGraficoMesOptions = {
  /** Oculta recebido/inadimplência do mês corrente (modo Resultado). */
  omitMesAtual?: boolean
  /** Gestão à vista: inad. ao vivo no mês ainda não congelado (parcial). */
  incluirInadParcial?: boolean
  /**
   * Oculta meses anteriores ao início da meta institucional no eixo do gráfico
   * (modo % da meta: jan–mai quando a meta começa em jun).
   */
  mesInicioExibicao?: number
}

/** true se o mês entra no eixo do gráfico comparativo (modo Resultado recorta pré-meta). */
export function mesExibicaoGraficoComparativo(
  mes: number,
  options?: ReceitaGraficoMesOptions,
): boolean {
  if (options?.mesInicioExibicao != null && mes < options.mesInicioExibicao) return false
  return true
}

/** Garante jan–dez no eixo; meses ausentes em `rows` são preenchidos por `buildMissing`. */
export function completarMesesAno<T extends { mes: number }>(
  rows: T[],
  buildMissing: (mes: number) => T,
  mesMax = 12,
): T[] {
  const byMes = new Map(rows.map((r) => [r.mes, r]))
  const out: T[] = []
  for (let mes = 1; mes <= mesMax; mes++) {
    out.push(byMes.get(mes) ?? buildMissing(mes))
  }
  return out
}

/** Recebido: null em mês futuro (ainda não houve pagamento); zero mantém zero em mês passado/atual. */
export function valorRecebidoGrafico(
  valor: number,
  ano: number,
  mes: number,
  ref = new Date(),
  options?: ReceitaGraficoMesOptions,
): number | null {
  if (isMesFuturo(ano, mes, ref)) return null
  if (options?.omitMesAtual && isMesAtual(ano, mes, ref)) return null
  return valor
}

/** Inadimplência no comparativo: null se futuro, mês corrente (modo Resultado) ou sem valor congelado. */
export function inadimplenciaGraficoComparativo(
  valor: number | null | undefined,
  ano: number,
  mes: number,
  ref = new Date(),
  options?: ReceitaGraficoMesOptions,
): number | null {
  if (isMesFuturo(ano, mes, ref)) return null
  if (options?.omitMesAtual && isMesAtual(ano, mes, ref)) return null
  if (valor == null || valor <= 0) return null
  return valor
}

type MetaRow = { mes: number; meta: number; metaBase?: number; recebido: number }

/**
 * Rebalanceia a meta dos meses restantes quando um mês **fechado** não atinge a meta.
 *
 * Fórmula: cada mês futuro = metaBase + (gap do mês fechado) ÷ meses restantes.
 * Ex.: junho meta R$ 1,4 mi não atingida → julho = R$ 1,4 mi + faltou(jun) ÷ 6.
 *
 * - Meses fechados mantêm a meta que vigorou naquele mês.
 * - Gaps de vários meses fechados se acumulam nos meses futuros.
 * - Excedente (mês acima da meta) não reduz metas futuras.
 * - A meta **mensal** ajustada sobe (1,4 mi + gap rateado); a meta **acumulada** no gráfico
 *   usa recebido fechado + metas restantes e fecha em R$ 10 mi.
 *
 * Use `meta` (ajustada) para atingimento mensal e comparativo.
 * Use `metaBase` (fixa) para o teto anual em KPIs.
 */
export function aplicarMetaRebalanceada<T extends MetaRow>(
  rows: T[],
  _metaAnual: number,
  ano: number,
  ref = new Date(),
): T[] {
  const ordenados = [...rows].sort((a, b) => a.mes - b.mes)
  const comMeta = ordenados.filter((r) => r.meta > 0)
  if (comMeta.length === 0) return rows

  const metaEfetiva = new Map<number, number>(
    comMeta.map((r) => [r.mes, r.metaBase ?? r.meta]),
  )

  for (const r of comMeta) {
    if (!isMesFechado(ano, r.mes, ref)) break

    const metaMes = metaEfetiva.get(r.mes) ?? r.meta
    if (metaMes <= 0) continue

    const faltou = metaMes - r.recebido
    if (faltou <= 0) continue

    const futuros = comMeta.filter((f) => f.mes > r.mes)
    if (futuros.length === 0) continue

    const parcela = faltou / futuros.length
    for (const f of futuros) {
      metaEfetiva.set(f.mes, (metaEfetiva.get(f.mes) ?? 0) + parcela)
    }
  }

  return rows.map((r) => ({
    ...r,
    metaBase: r.metaBase ?? (r.meta > 0 ? r.meta : 0),
    meta: r.meta > 0 ? (metaEfetiva.get(r.mes) ?? r.meta) : 0,
  }))
}

/**
 * Meta de um conjunto de meses (ex.: jun–dez, out+nov) sem contar duas vezes o que faltou.
 *
 * A meta ajustada de um mês já carrega o que faltou nos meses fechados anteriores. Somar as
 * metas ajustadas de um período conta a falta de um mês **de dentro do período** duas vezes:
 * no próprio mês (que manteve a meta dele) e de novo nos meses seguintes.
 * Ex. 2026: jun–dez somava R$ 12,73 mi em vez dos R$ 10 mi da meta.
 *
 * Regra: cada mês do período entra com a `metaBase` mais só as parcelas de falta que vieram
 * de meses fechados **fora** do período.
 * - Um mês sozinho → igual à meta ajustada do mês.
 * - Todos os meses com meta (jun–dez) → soma das metas base (R$ 10 mi).
 * - Out+nov → metas base de out e nov + o que faltou de jun–set e foi empurrado para eles.
 */
export function metaDoPeriodo(
  rows: MetaRow[],
  meses: Iterable<number>,
  ano: number,
  ref = new Date(),
): number {
  const periodo = new Set(meses)
  const base = (r: MetaRow) => r.metaBase ?? r.meta
  const comMeta = [...rows].sort((a, b) => a.mes - b.mes).filter((r) => base(r) > 0)

  let total = comMeta.filter((r) => periodo.has(r.mes)).reduce((s, r) => s + base(r), 0)
  const metaEfetiva = new Map<number, number>(comMeta.map((r) => [r.mes, base(r)]))

  for (const r of comMeta) {
    if (!isMesFechado(ano, r.mes, ref)) break

    const faltou = (metaEfetiva.get(r.mes) ?? 0) - r.recebido
    if (faltou <= 0) continue

    const futuros = comMeta.filter((f) => f.mes > r.mes)
    if (futuros.length === 0) continue

    const parcela = faltou / futuros.length
    for (const f of futuros) {
      metaEfetiva.set(f.mes, (metaEfetiva.get(f.mes) ?? 0) + parcela)
      if (!periodo.has(r.mes) && periodo.has(f.mes)) total += parcela
    }
  }

  return total
}

/**
 * Meta de vários meses de uma série mensal (escritório ou área), sem contar duas vezes
 * o que faltou. Use no lugar de somar a meta ajustada de cada mês da série.
 *
 * `serie` traz a meta ajustada de cada mês. Numa área, essa meta é a fatia da área sobre a
 * meta ajustada do escritório (`rows`). A meta do período é então {@link metaDoPeriodo} do
 * escritório vezes a mesma fatia. No escritório a fatia é 1.
 * Ex. 2026, painel de Metas em jun–nov: somava R$ 9,98 mi em vez de R$ 8,57 mi.
 */
export function metaDoPeriodoDaSerie(
  serie: readonly { mes: number; meta: number | null }[],
  rows: MetaRow[],
  ano: number,
  ref = new Date(),
): number {
  const comMeta = serie.filter((m) => (m.meta ?? 0) > 0)
  const somaSerie = comMeta.reduce((s, m) => s + (m.meta ?? 0), 0)
  if (somaSerie <= 0) return 0
  const meses = new Set(comMeta.map((m) => m.mes))
  const somaEscritorio = rows.filter((r) => meses.has(r.mes)).reduce((s, r) => s + r.meta, 0)
  if (somaEscritorio <= 0) return somaSerie
  return metaDoPeriodo(rows, meses, ano, ref) * (somaSerie / somaEscritorio)
}

/**
 * @deprecated Alias legado — use {@link aplicarMetaRebalanceada}.
 */
export function aplicarMetaComRateioDeGap<T extends MetaRow>(
  rows: T[],
  metaAnual: number,
  ano: number,
  ref = new Date(),
): T[] {
  return aplicarMetaRebalanceada(rows, metaAnual, ano, ref)
}
