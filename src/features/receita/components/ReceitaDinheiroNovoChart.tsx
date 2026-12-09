import { useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, HandCoins, Loader2 } from 'lucide-react'
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  DefaultZIndexes,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  ZIndexLayer,
  usePlotArea,
  useXAxisScale,
  useYAxisScale,
} from 'recharts'
import { cn } from '@/lib/utils'
import { formatCurrency, formatPercent } from '@/shared/utils/format'
import { ChartCopyButton } from '@/shared/components/ChartCopyButton'
import {
  RECEITA_CHART_AXIS,
  RECEITA_CHART_LABEL,
  RECEITA_CHART_LAYOUT,
  RECEITA_DEPARTAMENTO_CORES,
  mesNome,
} from '../constants'
import { receitaService } from '../services/receitaService'
import type { ReceitaDepartamentoCoresConfig, ReceitaDinheiroNovoRow } from '../types/receita.types'
import { formatColunaLabel } from '../utils/receitaColunasChart'
import {
  buildReceitaMetaAreaSlices,
  resolveDepartamentoAreaColor,
} from '../utils/departamentoAreaCores'
import { chartLabelBoxHeight } from '../utils/chartLabelPlacement'
import {
  DINHEIRO_NOVO_TIPOS,
  buildDinheiroNovoChartData,
  areasComDinheiroNovo,
  areasDoContrato,
  buildDinheiroNovoAreaSlices,
  buildDinheiroNovoContratos,
  dominioFaixa,
  novosAreaKey,
  novosKey,
  restringirContratosArea,
  resumoDinheiroNovo,
  type DinheiroNovoBase,
  type DinheiroNovoPonto,
  type DinheiroNovoTipoKey,
} from '../utils/receitaDinheiroNovo'
import {
  ReceitaDinheiroNovoDetalheSheet,
  type DinheiroNovoVisao,
} from './ReceitaDinheiroNovoDetalheSheet'

/**
 * Cada linha corre numa faixa própria da altura do gráfico (0 = base, 1 = topo), sem cruzar
 * com as outras: em todo mês a ordem de cima para baixo é sempre valor acumulado, qtd. de
 * receitas novas e ticket médio. A altura só separa as linhas — o valor vem no rótulo.
 * Entre as faixas fica a folga de um rótulo (~5% da altura).
 */
const LINHAS = [
  {
    key: 'acumulado' as const,
    legend: 'Valor acumulado',
    color: '#0f172a',
    dash: undefined,
    yAxisId: 'acumulado',
    faixa: [0.86, 1] as const,
  },
  {
    key: 'contratosAcumulados' as const,
    legend: 'Qtd. de receitas novas (acumulada)',
    color: '#0f766e',
    dash: '6 4',
    yAxisId: 'qtd',
    faixa: [0.64, 0.8] as const,
  },
  {
    key: 'ticketMedio' as const,
    legend: 'Ticket médio (acumulado)',
    color: '#6d28d9',
    dash: '2 4',
    yAxisId: 'ticket',
    faixa: [0.44, 0.58] as const,
  },
]

type LinhaKey = (typeof LINHAS)[number]['key']

/** Barras ocupam os 36% de baixo; o total do mês fica logo acima, abaixo da faixa do ticket. */
const FAIXA_BARRAS_TOPO = 0.36

const PLOT_HEIGHT = 460

/** Folga no topo do eixo para o rótulo do valor acumulado no ponto mais alto. */
const Y_PADDING = { top: 22, bottom: 0 }

const ROTULO_FONT = RECEITA_CHART_LABEL.linePointCluster
const ROTULO_GAP = 5

const BASE_TEXTO: Record<DinheiroNovoBase, { botao: string; curta: string }> = {
  faturado: { botao: 'Faturado', curta: 'por vencimento, pago ou não' },
  recebido: { botao: 'Recebido', curta: 'por pagamento' },
}

function formatYAxis(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value)
}

/** Marcas do eixo de R$ só na faixa das barras (as linhas acima têm escala própria). */
function ticksValor(maximo: number): number[] {
  if (maximo <= 0) return [0]
  const bruto = maximo / 3
  const pot = 10 ** Math.floor(Math.log10(bruto))
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * pot).find((p) => p >= bruto) ?? 10 * pot
  const out: number[] = []
  for (let t = 0; t < maximo + passo; t += passo) out.push(t)
  return out
}

function textoLinha(key: LinhaKey, v: number): string {
  return key === 'contratosAcumulados' ? v.toLocaleString('pt-BR') : formatColunaLabel(v)
}

/** Rótulo com fundo na cor da série (visual dos gráficos da Receita) e um "+X" opcional mais claro. */
function RotuloPonto({
  text,
  extra,
  x,
  boxTop,
  color,
}: {
  text: string
  extra?: string
  x: number
  boxTop: number
  color: string
}) {
  const charW = ROTULO_FONT * 0.54
  const boxW = larguraRotulo(text, extra)
  const boxH = chartLabelBoxHeight(undefined, ROTULO_FONT)
  return (
    <g pointerEvents="none">
      <rect
        x={x - boxW / 2}
        y={boxTop}
        width={boxW}
        height={boxH}
        rx={3}
        fill={color}
        fillOpacity={0.12}
        stroke={color}
        strokeOpacity={0.32}
        strokeWidth={0.75}
        style={{ fill: color, stroke: color }}
      />
      <text
        x={x}
        y={boxTop + 2}
        fill={color}
        style={{ fill: color }}
        textAnchor="middle"
        dominantBaseline="hanging"
        fontSize={ROTULO_FONT}
        fontWeight={600}
      >
        {text}
        {extra && (
          <tspan dx={charW} fillOpacity={0.55} fontWeight={500} style={{ fillOpacity: 0.55 }}>
            {extra}
          </tspan>
        )}
      </text>
    </g>
  )
}

function larguraRotulo(text: string, extra?: string): number {
  const chars = text.length + (extra ? extra.length + 1 : 0)
  return chars * ROTULO_FONT * 0.54 + 8
}

/**
 * Rótulo logo acima de cada ponto (e do topo de cada barra), cada série na escala do seu eixo.
 * Como as faixas não se cruzam, a ordem vertical dos rótulos é a mesma em todos os meses.
 */
function DinheiroNovoRotulos({
  data,
  linhasVisiveis,
}: {
  data: DinheiroNovoPonto[]
  linhasVisiveis: ReadonlySet<LinhaKey>
}) {
  const xScale = useXAxisScale()
  const plotArea = usePlotArea()
  const escalas: Record<string, ReturnType<typeof useYAxisScale>> = {
    valor: useYAxisScale('valor'),
    acumulado: useYAxisScale('acumulado'),
    qtd: useYAxisScale('qtd'),
    ticket: useYAxisScale('ticket'),
  }
  if (!xScale || !plotArea) return null

  const series: {
    key: string
    color: string
    scale: ReturnType<typeof useYAxisScale>
    valor: (p: DinheiroNovoPonto) => number | null
    texto: (v: number) => string
    /** "+X" ao lado do valor (contratos que entraram no mês). */
    extra?: (p: DinheiroNovoPonto) => string | undefined
  }[] = [
    {
      key: 'total',
      color: RECEITA_CHART_AXIS.label,
      scale: escalas.valor,
      valor: (p) => p.total,
      texto: (v) => formatColunaLabel(v),
    },
    ...LINHAS.filter((l) => linhasVisiveis.has(l.key)).map((l) => ({
      key: l.key,
      color: l.color,
      scale: escalas[l.yAxisId],
      valor: (p: DinheiroNovoPonto) => p[l.key],
      texto: (v: number) => textoLinha(l.key, v),
      extra:
        l.key === 'contratosAcumulados'
          ? (p: DinheiroNovoPonto) =>
              (p.contratosNoMes ?? 0) > 0 ? `+${p.contratosNoMes}` : undefined
          : undefined,
    })),
  ]
  const boxH = chartLabelBoxHeight(undefined, ROTULO_FONT)

  return (
    <ZIndexLayer zIndex={DefaultZIndexes.label}>
      <g pointerEvents="none">
        {data.flatMap((row) => {
          const rawX = xScale(row.mesLabel, { position: 'middle' }) ?? xScale(row.mesLabel)
          if (rawX == null || !Number.isFinite(rawX)) return []
          return series.flatMap((s) => {
            const v = s.valor(row)
            if (!s.scale || v == null || !Number.isFinite(v) || v <= 0.005) return []
            const y = s.scale(v)
            if (y == null || !Number.isFinite(y)) return []
            const text = s.texto(v)
            const extra = s.extra?.(row)
            const boxW = larguraRotulo(text, extra)
            const x = Math.min(
              Math.max(rawX, plotArea.x + boxW / 2),
              plotArea.x + plotArea.width - boxW / 2,
            )
            const boxTop = Math.max(RECEITA_CHART_LAYOUT.labelMinY, y - ROTULO_GAP - boxH)
            return [
              <RotuloPonto
                key={`${row.mes}-${s.key}`}
                text={text}
                extra={extra}
                x={x}
                boxTop={boxTop}
                color={s.color}
              />,
            ]
          })
        })}
      </g>
    </ZIndexLayer>
  )
}

type TooltipPayload = { payload?: DinheiroNovoPonto }

type Quebra = 'tipo' | 'area'

/** Uma fatia da barra: um tipo de receita ou uma área. */
type Segmento = { key: string; label: string; color: string; novos: string }

function DinheiroNovoTooltip({
  active,
  payload,
  ano,
  base,
  quebra,
  segmentos,
}: {
  active?: boolean
  payload?: TooltipPayload[]
  ano: number
  base: DinheiroNovoBase
  quebra: Quebra
  segmentos: Segmento[]
}) {
  const ponto = payload?.[0]?.payload
  if (!active || !ponto || ponto.total == null) return null

  const tipos = segmentos.map((seg) => ({
    ...seg,
    valor: Number(ponto[seg.key]) || 0,
    novos: Number(ponto[seg.novos]) || 0,
  }))
  /** No modo área uma receita dividida entre áreas soma +1 em cada uma. */
  const somaNovos = tipos.reduce((s, t) => s + t.novos, 0)

  return (
    <div
      className="pointer-events-auto z-50 min-w-[240px] rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm shadow-lg"
      onWheel={(e) => e.stopPropagation()}
    >
      <p className="mb-1.5 font-semibold text-slate-800">
        {mesNome(ponto.mes)} {ano}
      </p>
      <p className="mb-1 text-[11px] uppercase tracking-wide text-slate-400">
        Entraram no mês · 1ª parcela {base === 'faturado' ? 'faturada' : 'recebida'}
      </p>
      <ul className="space-y-1">
        {(ponto.contratosNoMes ?? 0) === 0 && (
          <li className="text-xs text-slate-500">Nenhuma receita nova no mês</li>
        )}
        {tipos
          .filter((t) => Math.abs(t.valor) > 0.005 || t.novos > 0)
          .sort((a, b) => (quebra === 'area' ? b.valor - a.valor : 0))
          .map((t) => (
            <li key={t.key} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-slate-600">
                <span className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: t.color }} />
                {t.label}
                {t.novos > 0 && <span className="text-xs text-slate-400">+{t.novos}</span>}
              </span>
              <span className="flex items-baseline gap-2 tabular-nums">
                <span className="font-semibold text-slate-900">{formatCurrency(t.valor)}</span>
                <span className="w-14 text-right text-xs text-slate-500">
                  {(ponto.total ?? 0) > 0.005 ? formatPercent((t.valor / (ponto.total ?? 1)) * 100) : '—'}
                </span>
              </span>
            </li>
          ))}
        <li className="flex items-center justify-between gap-4 border-t border-slate-100 pt-1">
          <span className="text-slate-600">Total que entrou no mês</span>
          <span className="flex items-baseline gap-2 tabular-nums">
            <span className="font-semibold text-slate-900">{formatCurrency(ponto.total)}</span>
            <span className="w-14 text-right text-xs text-slate-500">
              {(ponto.total ?? 0) > 0.005 ? formatPercent(100) : '—'}
            </span>
          </span>
        </li>
        {(ponto.movimentoMes ?? 0) - (ponto.total ?? 0) > 0.005 && (
          <li className="flex items-center justify-between gap-4 text-xs">
            <span className="text-slate-500">+ parcelas de quem entrou antes</span>
            <span className="tabular-nums text-slate-600">
              {formatCurrency((ponto.movimentoMes ?? 0) - (ponto.total ?? 0))}
            </span>
          </li>
        )}
        {quebra === 'area' && somaNovos > (ponto.contratosNoMes ?? 0) && (
          <li className="max-w-[260px] pt-0.5 text-[11px] leading-snug text-slate-400">
            O +N por área soma mais que as {ponto.contratosNoMes} receitas do mês porque há receita
            dividida entre áreas.
          </li>
        )}
      </ul>
      <ul className="mt-2 space-y-1 border-t border-slate-100 pt-2">
        <li className="flex items-center justify-between gap-4">
          <span className="text-slate-600">Valor acumulado</span>
          <span className="font-semibold tabular-nums text-slate-900">
            {formatCurrency(ponto.acumulado ?? 0)}
          </span>
        </li>
        <li className="flex items-center justify-between gap-4">
          <span className="text-slate-600">Receitas novas (acumulado)</span>
          <span className="font-semibold tabular-nums text-slate-900">
            {(ponto.contratosAcumulados ?? 0).toLocaleString('pt-BR')}
            {(ponto.contratosNoMes ?? 0) > 0 && (
              <span className="ml-1 text-xs font-normal text-slate-500">
                (+{ponto.contratosNoMes} no mês)
              </span>
            )}
          </span>
        </li>
        <li className="flex items-center justify-between gap-4">
          <span className="text-slate-600">Ticket médio</span>
          <span className="font-semibold tabular-nums text-slate-900">
            {ponto.ticketMedio != null ? formatCurrency(ponto.ticketMedio) : '—'}
          </span>
        </li>
      </ul>
    </div>
  )
}

const CHIP =
  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-all'
const CHIP_ON = 'border-slate-200 bg-white text-slate-700 shadow-sm'
const CHIP_OFF = 'border-transparent bg-slate-100/80 text-slate-400 line-through'

type Props = {
  ano: number
  /** Cores por área configuradas na Receita (as mesmas dos outros gráficos por área). */
  departamentoCores?: ReceitaDepartamentoCoresConfig
}

export function ReceitaDinheiroNovoChart({
  ano,
  departamentoCores = RECEITA_DEPARTAMENTO_CORES,
}: Props) {
  const [base, setBase] = useState<DinheiroNovoBase>('recebido')
  const [quebra, setQuebra] = useState<Quebra>('tipo')
  /** Área escolhida nos botões (chave normalizada, ex.: `insolvencia`); null = todas. */
  const [areaSelecionada, setAreaSelecionada] = useState<string | null>(null)
  const [tiposVisiveis, setTiposVisiveis] = useState<Set<DinheiroNovoTipoKey>>(
    () => new Set(DINHEIRO_NOVO_TIPOS.map((t) => t.key)),
  )
  const [linhasVisiveis, setLinhasVisiveis] = useState<Set<LinhaKey>>(
    () => new Set(LINHAS.map((l) => l.key)),
  )
  const chartExportRef = useRef<HTMLDivElement>(null)

  const { data, isLoading, error } = useQuery({
    queryKey: ['receita', 'dinheiro-novo', ano],
    queryFn: () => receitaService.fetchDinheiroNovo(ano),
  })
  const rows: ReceitaDinheiroNovoRow[] = data ?? []

  const contratosTodos = useMemo(() => buildDinheiroNovoContratos(rows, base), [rows, base])

  /** Botões de área: as 5 áreas da meta (como no Recebido por área) e, depois, outras com valor. */
  const areasBotoes = useMemo(() => {
    const meta = buildReceitaMetaAreaSlices(departamentoCores).map((a) => ({
      key: a.key,
      label: a.label,
      color: a.color,
    }))
    const chavesMeta = new Set(meta.map((a) => a.key))
    const extras = areasComDinheiroNovo(contratosTodos)
      .filter((a) => !chavesMeta.has(a.key) && a.key !== 'sem_departamento')
      .map((a) => ({ key: a.key, label: a.nome, color: resolveDepartamentoAreaColor(a.key, departamentoCores) }))
    return [...meta, ...extras]
  }, [contratosTodos, departamentoCores])
  const areaAtual = areasBotoes.find((a) => a.key === areaSelecionada) ?? null

  /** Com área escolhida, cada receita entra só com a parte daquela área. */
  const contratos = useMemo(
    () => (areaSelecionada ? restringirContratosArea(contratosTodos, areaSelecionada) : contratosTodos),
    [contratosTodos, areaSelecionada],
  )
  /** Com uma área escolhida, as barras só fazem sentido por tipo. */
  const quebraEfetiva: Quebra = areaSelecionada ? 'tipo' : quebra

  /** Tipos que têm contrato na base escolhida (os demais nem aparecem na legenda). */
  const tiposComDados = useMemo(
    () => DINHEIRO_NOVO_TIPOS.filter((t) => contratos.some((c) => c.tipo === t.key)),
    [contratos],
  )

  const chartData = useMemo(
    () => buildDinheiroNovoChartData(contratos, ano, base, tiposVisiveis),
    [contratos, ano, base, tiposVisiveis],
  )
  const resumo = useMemo(() => resumoDinheiroNovo(contratos, tiposVisiveis), [contratos, tiposVisiveis])

  const contratosVisiveis = useMemo(
    () => contratos.filter((c) => tiposVisiveis.has(c.tipo)),
    [contratos, tiposVisiveis],
  )

  const maximos = useMemo(() => {
    const max = (pick: (p: DinheiroNovoPonto) => number | null) =>
      Math.max(0, ...chartData.map((p) => pick(p) ?? 0))
    return {
      total: max((p) => p.total),
      acumulado: max((p) => p.acumulado),
      contratosAcumulados: max((p) => p.contratosAcumulados),
      ticketMedio: max((p) => p.ticketMedio),
    }
  }, [chartData])

  const tiposNoGrafico = tiposComDados.filter((t) => tiposVisiveis.has(t.key))

  const areaSlices = useMemo(
    () => buildDinheiroNovoAreaSlices(contratos, tiposVisiveis, departamentoCores),
    [contratos, tiposVisiveis, departamentoCores],
  )

  /** Fatias das barras: por tipo (cor fixa do tipo) ou por área (cor da área na Receita). */
  const segmentos: Segmento[] =
    quebraEfetiva === 'tipo'
      ? tiposNoGrafico.map((t) => ({ key: t.key, label: t.label, color: t.color, novos: novosKey(t.key) }))
      : areaSlices.map((a) => ({
          key: a.dataKey,
          label: a.departamento,
          color: a.color,
          novos: novosAreaKey(a.dataKey),
        }))
  const ultimoSegmento = segmentos[segmentos.length - 1]?.key

  const toggleTipo = (key: DinheiroNovoTipoKey) => {
    setTiposVisiveis((prev) => {
      const next = new Set(prev)
      if (next.has(key)) {
        const restantes = tiposComDados.filter((t) => next.has(t.key))
        if (restantes.length <= 1) return prev
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  const toggleLinha = (key: LinhaKey) => {
    setLinhasVisiveis((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const [detalhe, setDetalhe] = useState<{ mes: number; visao: DinheiroNovoVisao } | null>(null)

  const abrirDetalhe = (index: number | null | undefined, visao: DinheiroNovoVisao) => {
    if (index == null || !Number.isFinite(index)) return
    const ponto = chartData[index]
    if (!ponto || ponto.total == null) return
    if ((ponto.acumulado ?? 0) <= 0.005) return
    setDetalhe({ mes: ponto.mes, visao })
  }

  /** Ponto das linhas: maior área de clique e abre direto a visão acumulada. */
  const pontoClicavel =
    (color: string, ativo: boolean) =>
    (props: { cx?: number; cy?: number; index?: number; value?: unknown }) => {
      const { cx, cy, index, value } = props
      if (cx == null || cy == null || value == null) return <g key={`vazio-${index}`} />
      return (
        <g
          key={`ponto-${index}`}
          className="cursor-pointer"
          role="button"
          tabIndex={0}
          aria-label={`Ver receitas novas até ${mesNome((index ?? 0) + 1)}`}
          onClick={(e) => {
            e.stopPropagation()
            abrirDetalhe(index, 'acumulado')
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              abrirDetalhe(index, 'acumulado')
            }
          }}
        >
          <circle cx={cx} cy={cy} r={10} fill="transparent" />
          <circle
            cx={cx}
            cy={cy}
            r={ativo ? 5 : 3.5}
            fill={color}
            stroke="#fff"
            strokeWidth={ativo ? 2 : 1.5}
          />
        </g>
      )
    }

  const pontoDetalhe = detalhe ? chartData.find((p) => p.mes === detalhe.mes) : undefined

  return (
    <section className="rounded-xl border border-slate-200/60 bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
            <HandCoins className="h-4 w-4" aria-hidden />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Dinheiro novo{areaAtual ? ` · ${areaAtual.label}` : ''}
            </h2>
            <p className="text-xs text-slate-500">
              Clientes com 1º título de honorário em {ano} (sem sucumbência) e acordos parcelados de êxito/spot de
              clientes antigos · barra: 1ª parcela no mês de entrada · acumulado: com as parcelas seguintes
              {` (${BASE_TEXTO[base].curta})`}
            </p>
          </div>
        </div>
        <ChartCopyButton containerRef={chartExportRef} />
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-center gap-2">
        <div
          className="inline-flex rounded-full border border-slate-200 bg-slate-50 p-0.5"
          role="group"
          aria-label="Base do valor"
        >
          {(['faturado', 'recebido'] as const).map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => setBase(b)}
              aria-pressed={base === b}
              className={cn(
                'rounded-full px-3 py-1 text-[11px] font-medium transition-all',
                base === b
                  ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200'
                  : 'text-slate-500 hover:text-slate-800',
              )}
            >
              {BASE_TEXTO[b].botao}
            </button>
          ))}
        </div>
        <div
          className="inline-flex rounded-full border border-slate-200 bg-slate-50 p-0.5"
          role="group"
          aria-label="Barras por"
        >
          {(
            [
              ['tipo', 'Por tipo'],
              ['area', 'Por área'],
            ] as const
          ).map(([q, label]) => (
            <button
              key={q}
              type="button"
              onClick={() => setQuebra(q)}
              disabled={q === 'area' && !!areaSelecionada}
              title={q === 'area' && areaSelecionada ? 'Com uma área escolhida, as barras ficam por tipo' : undefined}
              aria-pressed={quebraEfetiva === q}
              className={cn(
                'rounded-full px-3 py-1 text-[11px] font-medium transition-all disabled:cursor-not-allowed disabled:opacity-40',
                quebraEfetiva === q
                  ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200'
                  : 'text-slate-500 hover:text-slate-800',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-center gap-2" role="group" aria-label="Área">
        <span className="text-[11px] font-medium text-slate-500">Área:</span>
        {areasBotoes.map((area) => {
          const ativo = areaSelecionada === area.key
          return (
            <button
              key={area.key}
              type="button"
              onClick={() => setAreaSelecionada((atual) => (atual === area.key ? null : area.key))}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-all',
                ativo
                  ? 'border-transparent text-white shadow-sm'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300',
              )}
              style={ativo ? { backgroundColor: area.color } : undefined}
              aria-pressed={ativo}
            >
              <span
                className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: ativo ? '#fff' : area.color }}
              />
              {area.label}
            </button>
          )
        })}
      </div>

      <div ref={chartExportRef} className="flex flex-col">
        {!isLoading && !error && contratos.length > 0 && (
          <div className="mb-2 flex flex-wrap items-baseline justify-center gap-x-5 gap-y-1 text-xs text-slate-500">
            <span>
              <span className="text-base font-semibold tabular-nums text-slate-900">
                {formatCurrency(resumo.valor)}
              </span>{' '}
              {base === 'faturado' ? 'faturado' : 'recebido'} em {ano}
            </span>
            <span>
              <span className="text-base font-semibold tabular-nums text-slate-900">
                {resumo.contratos.toLocaleString('pt-BR')}
              </span>{' '}
              receitas novas · {resumo.clientes.toLocaleString('pt-BR')} clientes
            </span>
            <span>
              ticket médio{' '}
              <span className="text-base font-semibold tabular-nums text-slate-900">
                {formatCurrency(resumo.ticketMedio)}
              </span>
            </span>
          </div>
        )}

        {error && (
          <p className="mb-3 rounded-lg border border-amber-100 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            Não foi possível carregar o dinheiro novo. Verifique a função{' '}
            <code className="rounded bg-amber-100/80 px-1">receita_dinheiro_novo</code>.
          </p>
        )}

        <div
          data-chart-plot
          // Clique com o mouse foca camadas internas do Recharts (borda laranja); teclado mantém o foco visível.
          className="relative w-full min-w-0 [&_:focus:not(:focus-visible)]:outline-none"
          style={{ height: PLOT_HEIGHT, minHeight: PLOT_HEIGHT }}
        >
          {isLoading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center rounded-lg bg-white/70">
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden />
            </div>
          )}
          {!isLoading && !error && contratos.length === 0 && (
            <div className="absolute inset-0 z-10 flex items-center justify-center text-sm text-slate-500">
              Nenhum cliente novo em {ano} nesta base.
            </div>
          )}
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={PLOT_HEIGHT}>
            <ComposedChart
              data={chartData}
              margin={{ ...RECEITA_CHART_LAYOUT.marginWithPointLabels, right: 20 }}
              barCategoryGap="28%"
              className="cursor-pointer"
              onClick={(state: { activeTooltipIndex?: number | string | null } | null) =>
                abrirDetalhe(
                  state?.activeTooltipIndex == null ? null : Number(state.activeTooltipIndex),
                  'mes',
                )
              }
            >
              <CartesianGrid
                vertical={false}
                strokeDasharray="3 3"
                stroke="rgba(148,163,184,0.35)"
                yAxisId="valor"
              />
              <XAxis
                dataKey="mesLabel"
                tick={{ fontSize: 12, fill: RECEITA_CHART_AXIS.tick }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                yAxisId="valor"
                tickFormatter={formatYAxis}
                tick={{ fontSize: 11, fill: RECEITA_CHART_AXIS.tick }}
                axisLine={false}
                tickLine={false}
                width={60}
                domain={[0, (maximos.total || 1) / FAIXA_BARRAS_TOPO]}
                ticks={ticksValor(maximos.total)}
                allowDataOverflow
                padding={Y_PADDING}
              />
              {LINHAS.map((l) => (
                <YAxis
                  key={l.yAxisId}
                  yAxisId={l.yAxisId}
                  hide
                  // Eixo oculto à direita e sem largura: senão empurra o eixo de R$ para fora.
                  orientation="right"
                  width={0}
                  allowDataOverflow
                  domain={dominioFaixa(maximos[l.key], l.faixa[0], l.faixa[1])}
                  padding={Y_PADDING}
                />
              ))}

              <Tooltip
                shared
                wrapperStyle={{ pointerEvents: 'auto', zIndex: 60 }}
                allowEscapeViewBox={{ x: false, y: true }}
                reverseDirection={{ x: true, y: true }}
                offset={12}
                content={
                  <DinheiroNovoTooltip ano={ano} base={base} quebra={quebraEfetiva} segmentos={segmentos} />
                }
                cursor={{ fill: 'rgba(148,163,184,0.1)' }}
              />

              {segmentos.map((seg) => (
                <Bar
                  key={`${quebraEfetiva}-${seg.key}`}
                  dataKey={seg.key}
                  name={seg.label}
                  yAxisId="valor"
                  stackId="dinheiro-novo"
                  fill={seg.color}
                  stroke="#fff"
                  strokeWidth={1}
                  maxBarSize={44}
                  radius={seg.key === ultimoSegmento ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                  isAnimationActive={false}
                />
              ))}

              {LINHAS.filter((l) => linhasVisiveis.has(l.key)).map((l) => (
                <Line
                  key={l.key}
                  yAxisId={l.yAxisId}
                  type="linear"
                  dataKey={l.key}
                  name={l.legend}
                  stroke={l.color}
                  strokeWidth={2}
                  strokeDasharray={l.dash}
                  dot={pontoClicavel(l.color, false)}
                  activeDot={pontoClicavel(l.color, true)}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              ))}

              <DinheiroNovoRotulos data={chartData} linhasVisiveis={linhasVisiveis} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        <p className="mt-1 text-center text-[11px] text-slate-400" data-chart-export-ignore>
          Clique num mês para ver clientes, tipos e títulos · no ponto de uma linha, as receitas novas acumuladas até ali
        </p>

        <div data-chart-legend className="mt-3 flex flex-wrap items-center justify-center gap-2">
          {quebraEfetiva === 'tipo'
            ? tiposComDados.map((t) => {
                const on = tiposVisiveis.has(t.key)
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => toggleTipo(t.key)}
                    className={cn(CHIP, on ? CHIP_ON : CHIP_OFF)}
                    aria-pressed={on}
                  >
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-sm"
                      style={{ backgroundColor: t.color }}
                      aria-hidden
                    />
                    {t.label}
                  </button>
                )
              })
            : areaSlices.map((a) => (
                <span key={a.dataKey} className={cn(CHIP, CHIP_ON)}>
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-sm"
                    style={{ backgroundColor: a.color }}
                    aria-hidden
                  />
                  {a.departamento}
                </span>
              ))}
          <span className="mx-1 hidden h-5 w-px bg-slate-200 sm:block" aria-hidden />
          {LINHAS.map((l) => {
            const on = linhasVisiveis.has(l.key)
            return (
              <button
                key={l.key}
                type="button"
                onClick={() => toggleLinha(l.key)}
                className={cn(CHIP, on ? CHIP_ON : CHIP_OFF)}
                aria-pressed={on}
              >
                <svg width="14" height="4" aria-hidden className="shrink-0">
                  <line
                    x1="0"
                    y1="2"
                    x2="14"
                    y2="2"
                    stroke={l.color}
                    strokeWidth="2"
                    strokeDasharray={l.dash}
                  />
                </svg>
                {l.legend}
              </button>
            )
          })}
        </div>
      </div>

        {quebraEfetiva === 'area' && (
          <div
            className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-[11px] text-slate-500"
            data-chart-export-ignore
          >
            <span>Tipos considerados:</span>
            {tiposComDados.map((t) => {
              const on = tiposVisiveis.has(t.key)
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => toggleTipo(t.key)}
                  className={cn(CHIP, 'py-0.5', on ? CHIP_ON : CHIP_OFF)}
                  aria-pressed={on}
                >
                  {t.label}
                </button>
              )
            })}
          </div>
        )}

      {contratosVisiveis.length > 0 && (
        <details className="group mt-3 rounded-lg border border-slate-100 bg-slate-50/60">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900">
            <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden />
            Ver as {contratosVisiveis.length.toLocaleString('pt-BR')} receitas novas (cliente × tipo)
          </summary>
          <div className="max-h-80 overflow-auto border-t border-slate-100 bg-white">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-white text-left text-slate-500 shadow-[0_1px_0_rgba(15,23,42,0.06)]">
                <tr>
                  <th className="px-3 py-1.5 font-medium">Cliente / grupo</th>
                  <th className="px-3 py-1.5 font-medium">Tipo</th>
                  <th className="px-3 py-1.5 font-medium">Área</th>
                  <th className="px-3 py-1.5 font-medium">Entrada</th>
                  <th className="px-3 py-1.5 text-right font-medium">1ª parcela</th>
                  <th className="px-3 py-1.5 text-right font-medium">
                    {base === 'faturado' ? 'Faturado' : 'Recebido'} em {ano}
                  </th>
                </tr>
              </thead>
              <tbody>
                {contratosVisiveis.map((c) => {
                  const tipo = DINHEIRO_NOVO_TIPOS.find((t) => t.key === c.tipo)
                  return (
                    <tr key={c.id} className="border-t border-slate-50">
                      <td className="px-3 py-1.5 text-slate-800">
                        {c.grupo}
                        {c.origem === 'cliente_antigo' && (
                          <span className="ml-1.5 text-[10px] font-medium text-indigo-700">
                            cliente antigo · acordo parcelado
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-slate-600">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className="h-2 w-2 rounded-sm"
                            style={{ backgroundColor: tipo?.color }}
                            aria-hidden
                          />
                          {tipo?.label}
                        </span>
                      </td>
                      <td className="px-3 py-1.5 text-slate-600">
                        {areasDoContrato(c)
                          .map((a) => a.area)
                          .join(' · ')}
                      </td>
                      <td className="px-3 py-1.5 capitalize text-slate-600">{mesNome(c.mesEntrada)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-slate-600">
                        {formatCurrency(c.valorEntrada)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-medium tabular-nums text-slate-900">
                        {formatCurrency(c.valorAno)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {detalhe && pontoDetalhe && (
        <ReceitaDinheiroNovoDetalheSheet
          open
          onOpenChange={(open) => {
            if (!open) setDetalhe(null)
          }}
          ano={ano}
          base={base}
          ponto={pontoDetalhe}
          visaoInicial={detalhe.visao}
          contratos={contratosVisiveis}
          tiposVisiveis={tiposVisiveis}
          areaKey={areaSelecionada}
          areaLabel={areaAtual?.label ?? null}
        />
      )}
    </section>
  )
}
