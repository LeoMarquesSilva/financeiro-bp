import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeft,
  Building2,
  ChevronRight,
  Download,
  FileText,
  HandCoins,
  Loader2,
  Search,
} from 'lucide-react'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { formatCurrency, formatDate, formatPercent } from '@/shared/utils/format'
import { useDebounce } from '@/shared/hooks/useDebounce'
import { mesNome } from '../constants'
import { receitaService } from '../services/receitaService'
import { departamentoNormKey } from '../utils/receitaColunasChart'
import type { ReceitaDinheiroNovoItemRow } from '../types/receita.types'
import {
  areasDoContrato,
  chaveReceitaNova,
  tipoDinheiroNovo,
  tipoDinheiroNovoInfo,
  valorContratoAteMes,
  type DinheiroNovoBase,
  type DinheiroNovoContrato,
  type DinheiroNovoPonto,
  type DinheiroNovoTipoKey,
} from '../utils/receitaDinheiroNovo'

export type DinheiroNovoVisao = 'mes' | 'acumulado'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  ano: number
  base: DinheiroNovoBase
  ponto: DinheiroNovoPonto
  visaoInicial: DinheiroNovoVisao
  /** Área escolhida no gráfico (chave normalizada); null = todas. Os títulos são filtrados por ela. */
  areaKey?: string | null
  areaLabel?: string | null
  /** Contratos dos tipos visíveis no gráfico, na mesma base (já recortados pela área, se houver). */
  contratos: DinheiroNovoContrato[]
  tiposVisiveis: ReadonlySet<DinheiroNovoTipoKey>
}

type GrupoMes = {
  grupo: string
  total: number
  porTipo: Map<DinheiroNovoTipoKey, number>
  /** Valor por área (departamento do título), da maior para a menor. */
  porArea: Map<string, number>
  titulos: number
  /** Receitas novas do cliente que entraram no mês. */
  receitas: number
  /** Cliente antigo: entrou por série parcelada de êxito/spot, não por ser cliente novo. */
  antigo: boolean
  /** Mês em que o cliente novo entrou (1ª receita nova com valor na base). */
  entrada: number | null
}

type TituloMes = {
  ci_titulo: number
  nro_titulo: string | null
  descricao: string | null
  cliente: string | null
  tipo: DinheiroNovoTipoKey
  departamento: string
  data_vencimento: string | null
  data_pagamento: string | null
  total: number
  itens: number
}

/** "Insolvência · Contratos": áreas da maior para a menor. */
function textoAreas(areas: { area: string; valor: number }[]): string {
  return [...areas]
    .filter((a) => Math.abs(a.valor) > 0.005)
    .sort((a, b) => b.valor - a.valor)
    .map((a) => a.area)
    .join(' · ')
}

function qtdContratos(n: number): string {
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? 'receita nova' : 'receitas novas'}`
}

function qtdClientes(n: number): string {
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? 'cliente' : 'clientes'}`
}

function normalizar(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
}

/** Soma por tipo de receita (com quantidade e % do total), da maior para a menor. */
function SomaPorTipo({ linhas }: { linhas: { tipo: DinheiroNovoTipoKey; valor: number }[] }) {
  const porTipo = new Map<DinheiroNovoTipoKey, { valor: number; qtd: number }>()
  for (const l of linhas) {
    const atual = porTipo.get(l.tipo) ?? { valor: 0, qtd: 0 }
    atual.valor += l.valor
    atual.qtd += 1
    porTipo.set(l.tipo, atual)
  }
  const total = [...porTipo.values()].reduce((s, t) => s + t.valor, 0)
  const itens = [...porTipo.entries()].sort((a, b) => b[1].valor - a[1].valor)
  if (itens.length === 0) return null
  return (
    <ul className="mb-2 space-y-0.5 text-xs">
      {itens.map(([tipo, t]) => {
        const info = tipoDinheiroNovoInfo(tipo)
        return (
          <li key={tipo} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-slate-600">
              <span className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: info.color }} aria-hidden />
              {info.label}
              <span className="text-slate-400">({t.qtd})</span>
            </span>
            <span className="flex items-baseline gap-2 tabular-nums">
              <span className="font-medium text-slate-800">{formatCurrency(t.valor)}</span>
              <span className="w-14 text-right text-slate-500">
                {Math.abs(total) > 0.005 ? formatPercent((t.valor / total) * 100) : '—'}
              </span>
            </span>
          </li>
        )
      })}
    </ul>
  )
}

function TipoChip({ tipo, valor }: { tipo: DinheiroNovoTipoKey; valor?: number }) {
  const info = tipoDinheiroNovoInfo(tipo)
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
      <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: info.color }} aria-hidden />
      {info.label}
      {valor != null && <span className="tabular-nums text-slate-500">{formatCurrency(valor)}</span>}
    </span>
  )
}

export function ReceitaDinheiroNovoDetalheSheet({
  open,
  onOpenChange,
  ano,
  base,
  ponto,
  visaoInicial,
  contratos,
  tiposVisiveis,
  areaKey = null,
  areaLabel = null,
}: Props) {
  const mes = ponto.mes
  const mesTexto = mesNome(mes)
  const [visao, setVisao] = useState<DinheiroNovoVisao>(visaoInicial)
  const [grupoSelecionado, setGrupoSelecionado] = useState<string | null>(null)
  const [busca, setBusca] = useState('')
  const [exportando, setExportando] = useState(false)
  const buscaDebounced = normalizar(useDebounce(busca, 250))

  const { data, isLoading, error } = useQuery({
    queryKey: ['receita', 'dinheiro-novo-itens', ano, mes, base],
    queryFn: () => receitaService.fetchDinheiroNovoItens(ano, mes, base),
    enabled: open,
  })

  /** Só as receitas novas que entraram neste mês — a 1ª parcela da barra. */
  const entraramNoMes = useMemo(
    () => new Set(contratos.filter((c) => c.mesEntrada === mes).map((c) => c.id)),
    [contratos, mes],
  )

  const itens = useMemo(
    () =>
      ((data ?? []) as ReceitaDinheiroNovoItemRow[]).filter((i) => {
        const tipo = tipoDinheiroNovo(i.plano_contas)
        if (areaKey && departamentoNormKey(i.departamento) !== areaKey) return false
        return tiposVisiveis.has(tipo) && entraramNoMes.has(chaveReceitaNova(i))
      }),
    [data, tiposVisiveis, entraramNoMes, areaKey],
  )

  const entradaPorGrupo = useMemo(() => {
    const out = new Map<string, number>()
    for (const c of contratos) {
      if (c.origem !== 'cliente_novo') continue
      const atual = out.get(c.grupo)
      if (atual == null || c.mesEntrada < atual) out.set(c.grupo, c.mesEntrada)
    }
    return out
  }, [contratos])

  const grupos = useMemo((): GrupoMes[] => {
    const porGrupo = new Map<string, GrupoMes & { ciTitulos: Set<number>; ids: Set<string> }>()
    for (const i of itens) {
      const g =
        porGrupo.get(i.grupo) ??
        {
          grupo: i.grupo,
          total: 0,
          porTipo: new Map<DinheiroNovoTipoKey, number>(),
          porArea: new Map<string, number>(),
          titulos: 0,
          receitas: 0,
          antigo: false,
          entrada: entradaPorGrupo.get(i.grupo) ?? null,
          ciTitulos: new Set<number>(),
          ids: new Set<string>(),
        }
      const tipo = tipoDinheiroNovo(i.plano_contas)
      g.total += i.valor
      g.porTipo.set(tipo, (g.porTipo.get(tipo) ?? 0) + i.valor)
      g.porArea.set(i.departamento, (g.porArea.get(i.departamento) ?? 0) + i.valor)
      g.ciTitulos.add(i.ci_titulo)
      g.ids.add(chaveReceitaNova(i))
      if (i.origem === 'cliente_antigo') g.antigo = true
      porGrupo.set(i.grupo, g)
    }
    return [...porGrupo.values()]
      .map(({ ciTitulos, ids, ...g }) => ({ ...g, titulos: ciTitulos.size, receitas: ids.size }))
      .sort((a, b) => b.total - a.total)
  }, [itens, entradaPorGrupo])

  /** Receitas novas do mês (1ª parcela), para a soma por tipo do rodapé. */
  const receitasDoMes = useMemo(() => {
    const out = new Map<string, { grupo: string; tipo: DinheiroNovoTipoKey; valor: number }>()
    for (const i of itens) {
      const id = chaveReceitaNova(i)
      const atual = out.get(id) ?? { grupo: i.grupo, tipo: tipoDinheiroNovo(i.plano_contas), valor: 0 }
      atual.valor += i.valor
      out.set(id, atual)
    }
    return [...out.values()]
  }, [itens])

  const gruposFiltrados = useMemo(
    () => (buscaDebounced ? grupos.filter((g) => normalizar(g.grupo).includes(buscaDebounced)) : grupos),
    [grupos, buscaDebounced],
  )

  const titulos = useMemo((): TituloMes[] => {
    if (!grupoSelecionado) return []
    const porTitulo = new Map<string, TituloMes>()
    for (const i of itens) {
      if (i.grupo !== grupoSelecionado) continue
      const tipo = tipoDinheiroNovo(i.plano_contas)
      const chave = `${i.ci_titulo}-${tipo}`
      const t =
        porTitulo.get(chave) ??
        {
          ci_titulo: i.ci_titulo,
          nro_titulo: i.nro_titulo,
          descricao: i.descricao,
          cliente: i.cliente,
          tipo,
          departamento: i.departamento,
          data_vencimento: i.data_vencimento,
          data_pagamento: i.data_pagamento,
          total: 0,
          itens: 0,
        }
      t.total += i.valor
      t.itens += 1
      porTitulo.set(chave, t)
    }
    return [...porTitulo.values()].sort((a, b) => b.total - a.total)
  }, [itens, grupoSelecionado])

  const titulosFiltrados = useMemo(
    () =>
      buscaDebounced
        ? titulos.filter((t) =>
            [t.nro_titulo, t.descricao, t.cliente, t.departamento, String(t.ci_titulo)].some((v) =>
              normalizar(v).includes(buscaDebounced),
            ),
          )
        : titulos,
    [titulos, buscaDebounced],
  )

  const contratosAteMes = useMemo(
    () =>
      contratos
        .filter((c) => c.mesEntrada <= mes)
        .map((c) => ({ ...c, valorAteMes: valorContratoAteMes(c, mes) }))
        .sort((a, b) => b.valorAteMes - a.valorAteMes || a.grupo.localeCompare(b.grupo, 'pt-BR')),
    [contratos, mes],
  )

  const contratosAteMesFiltrados = useMemo(
    () =>
      buscaDebounced
        ? contratosAteMes.filter((c) => normalizar(c.grupo).includes(buscaDebounced))
        : contratosAteMes,
    [contratosAteMes, buscaDebounced],
  )

  const totalItens = itens.reduce((s, i) => s + i.valor, 0)
  const grupoAtual = grupos.find((g) => g.grupo === grupoSelecionado)
  const baseVerbo = base === 'faturado' ? 'Faturado' : 'Recebido'
  const dataColuna = base === 'faturado' ? 'Vencimento' : 'Pagamento'

  const trocarVisao = (v: DinheiroNovoVisao) => {
    setVisao(v)
    setGrupoSelecionado(null)
    setBusca('')
  }

  const handleExportar = async () => {
    setExportando(true)
    try {
      const XLSX = await import('xlsx')
      const wb = XLSX.utils.book_new()
      const clientes = grupos.map((g) => ({
        'Cliente / grupo': g.grupo,
        Áreas: textoAreas([...g.porArea.entries()].map(([area, valor]) => ({ area, valor }))),
        Origem: g.antigo ? 'Cliente antigo (acordo parcelado)' : 'Cliente novo',
        'Cliente desde': g.antigo ? '' : g.entrada ? mesNome(g.entrada) : '',
        'Cliente novo no mês': g.antigo ? 'Não' : g.entrada === mes ? 'Sim' : 'Não (tipo novo)',
        ...Object.fromEntries(
          [...tiposVisiveis].map((t) => [`${tipoDinheiroNovoInfo(t).label} (R$)`, g.porTipo.get(t) ?? 0]),
        ),
        'Total (R$)': g.total,
        Títulos: g.titulos,
      }))
      const linhasItens = itens.map((i) => ({
        'Cliente / grupo': i.grupo,
        Cliente: i.cliente ?? '',
        Tipo: tipoDinheiroNovoInfo(tipoDinheiroNovo(i.plano_contas)).label,
        'Plano de contas': i.plano_contas,
        Área: i.departamento,
        'Nº título': i.nro_titulo ?? '',
        'CI título': i.ci_titulo,
        Descrição: i.descricao ?? '',
        Vencimento: formatDate(i.data_vencimento),
        Pagamento: formatDate(i.data_pagamento),
        Situação: i.situacao_titulo ?? '',
        [`${baseVerbo} (R$)`]: i.valor,
      }))
      const linhasContratos = contratosAteMes.map((c) => ({
        'Cliente / grupo': c.grupo,
        Origem: c.origem === 'cliente_antigo' ? 'Cliente antigo (acordo parcelado)' : 'Cliente novo',
        Áreas: textoAreas(areasDoContrato(c, mes)),
        Tipo: tipoDinheiroNovoInfo(c.tipo).label,
        Entrada: mesNome(c.mesEntrada),
        [`${baseVerbo} até ${mesTexto} (R$)`]: c.valorAteMes,
      }))
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(clientes), 'Entraram no mês')
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(linhasItens), 'Títulos 1ª parcela')
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(linhasContratos), `Receitas até ${mesTexto}`.slice(0, 31))
      const sufixoArea = areaKey ? `-${areaKey}` : ''
      XLSX.writeFile(wb, `dinheiro-novo-${base}-${ano}-${String(mes).padStart(2, '0')}${sufixoArea}.xlsx`)
    } finally {
      setExportando(false)
    }
  }

  const novosNoMes = ponto.contratosNoMes ?? 0

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full max-w-2xl flex-col p-0 sm:max-w-2xl">
        <SheetHeader className="shrink-0 border-b border-slate-200 bg-gradient-to-br from-slate-700 to-slate-900 px-6 py-4 pr-16 text-left">
          <div className="flex items-start justify-between gap-3">
            {grupoSelecionado ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="-ml-2 h-8 gap-1.5 px-2 text-slate-200 hover:bg-white/10 hover:text-white"
                onClick={() => {
                  setGrupoSelecionado(null)
                  setBusca('')
                }}
              >
                <ArrowLeft className="h-4 w-4" />
                Entraram no mês
              </Button>
            ) : (
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white">
                  <HandCoins className="h-5 w-5" aria-hidden />
                </span>
                <div className="min-w-0">
                  <SheetTitle className="text-base font-semibold text-white">
                    Dinheiro novo · {mesTexto} {ano}
                    {areaLabel ? ` · ${areaLabel}` : ''}
                  </SheetTitle>
                  <SheetDescription className="mt-1 text-xs text-slate-300">
                    {baseVerbo} · clientes novos de {ano} e acordos parcelados de clientes antigos
                  </SheetDescription>
                </div>
              </div>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 shrink-0 gap-1.5 border-white/30 bg-white/10 text-xs text-white hover:bg-white/20 hover:text-white"
              disabled={isLoading || exportando || (grupos.length === 0 && contratosAteMes.length === 0)}
              onClick={() => void handleExportar()}
            >
              {exportando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              Excel
            </Button>
          </div>

          {grupoSelecionado ? (
            <>
              <SheetTitle className="mt-1 text-base font-semibold text-white">{grupoSelecionado}</SheetTitle>
              <SheetDescription className="text-xs text-slate-300">
                1ª parcela {base === 'faturado' ? 'faturada' : 'recebida'} em {mesTexto.toLowerCase()} {ano} ·{' '}
                {titulos.length} {titulos.length === 1 ? 'título' : 'títulos'}
                {grupoAtual?.entrada ? ` · cliente desde ${mesNome(grupoAtual.entrada).toLowerCase()}` : ''}
              </SheetDescription>
              <p className="mt-2 text-xl font-bold tabular-nums text-white">
                {formatCurrency(grupoAtual?.total ?? 0)}
              </p>
            </>
          ) : (
            <dl className="mt-3 flex flex-wrap gap-x-4 gap-y-3">
              {[
                {
                  rotulo: 'Entraram no mês',
                  valor: formatCurrency(ponto.total ?? 0),
                  nota:
                    novosNoMes > 0
                      ? `1ª parcela · +${novosNoMes} ${novosNoMes === 1 ? 'receita nova' : 'receitas novas'}`
                      : 'nenhuma receita nova',
                },
                {
                  rotulo: `Acumulado até ${mesTexto.toLowerCase()}`,
                  valor: formatCurrency(ponto.acumulado ?? 0),
                  nota: 'com as parcelas seguintes',
                },
                {
                  rotulo: 'Receitas novas',
                  valor: (ponto.contratosAcumulados ?? 0).toLocaleString('pt-BR'),
                  extra: novosNoMes > 0 ? `+${novosNoMes}` : undefined,
                  nota: 'acumulado no ano',
                },
                {
                  rotulo: 'Ticket médio',
                  valor: ponto.ticketMedio != null ? formatCurrency(ponto.ticketMedio) : '—',
                  nota: 'acumulado ÷ receitas novas',
                },
              ].map((k) => (
                <div key={k.rotulo} className="min-w-0 flex-1 basis-32">
                  <dt className="whitespace-nowrap text-[11px] text-slate-300">{k.rotulo}</dt>
                  <dd className="whitespace-nowrap text-base font-bold tabular-nums text-white">
                    {k.valor}
                    {'extra' in k && k.extra && (
                      <span className="ml-1.5 text-xs font-medium text-slate-400">{k.extra}</span>
                    )}
                  </dd>
                  <dd className="text-[11px] leading-tight text-slate-400">{k.nota}</dd>
                </div>
              ))}
            </dl>
          )}
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="shrink-0 space-y-3 border-b border-slate-100 px-6 py-3">
            {!grupoSelecionado && (
              <div className="inline-flex rounded-full border border-slate-200 bg-slate-50 p-0.5" role="tablist">
                {(
                  [
                    [
                      'mes',
                      `Entraram em ${mesTexto.toLowerCase()} (${qtdContratos(entraramNoMes.size)} · ${qtdClientes(grupos.length)})`,
                    ],
                    ['acumulado', `Receitas novas até ${mesTexto.toLowerCase()} (${contratosAteMes.length})`],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    role="tab"
                    aria-selected={visao === v}
                    onClick={() => trocarVisao(v)}
                    className={cn(
                      'rounded-full px-3 py-1 text-xs font-medium transition-all',
                      visao === v
                        ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200'
                        : 'text-slate-500 hover:text-slate-800',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder={grupoSelecionado ? 'Buscar título, cliente, descrição, área…' : 'Buscar cliente / grupo…'}
                className="pl-9"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-2">
            {isLoading && visao === 'mes' && (
              <div className="flex flex-col items-center gap-2 py-12 text-sm text-slate-500">
                <Loader2 className="h-5 w-5 animate-spin text-slate-500" />
                Carregando…
              </div>
            )}

            {error && visao === 'mes' && (
              <p className="rounded-lg border border-red-100 bg-red-50 px-3 py-2.5 text-sm text-red-700">
                Não foi possível carregar os títulos do mês. Verifique a função{' '}
                <code className="rounded bg-red-100/80 px-1">receita_dinheiro_novo_itens</code>.
              </p>
            )}

            {visao === 'mes' && !grupoSelecionado && !isLoading && !error && (
              gruposFiltrados.length === 0 ? (
                <p className="py-10 text-center text-sm text-slate-500">
                  {buscaDebounced
                    ? 'Nenhum cliente corresponde à busca.'
                    : `Nenhuma receita nova entrou em ${mesTexto.toLowerCase()}.`}
                </p>
              ) : (
                <ul className="space-y-2 py-2">
                  {gruposFiltrados.map((g) => (
                    <li key={g.grupo}>
                      <button
                        type="button"
                        onClick={() => {
                          setGrupoSelecionado(g.grupo)
                          setBusca('')
                        }}
                        className="group w-full rounded-xl border border-slate-200/80 bg-white p-3 text-left shadow-sm transition-colors hover:border-slate-300 hover:bg-slate-50"
                      >
                        <div className="flex items-start gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                            <Building2 className="h-4 w-4" aria-hidden />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-sm font-medium text-slate-800">{g.grupo}</span>
                              <span className="flex shrink-0 items-center gap-1 text-sm font-semibold tabular-nums text-slate-900">
                                {formatCurrency(g.total)}
                                <ChevronRight className="h-4 w-4 text-slate-400 group-hover:text-slate-600" />
                              </span>
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1">
                              {g.antigo ? (
                                <span className="rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                                  Cliente antigo · acordo parcelado
                                </span>
                              ) : g.entrada === mes ? (
                                <span className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800">
                                  Entrou em {mesTexto.toLowerCase()}
                                </span>
                              ) : g.entrada ? (
                                <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                  Cliente desde {mesNome(g.entrada).toLowerCase()}
                                </span>
                              ) : null}
                              {[...g.porTipo.entries()]
                                .sort((a, b) => b[1] - a[1])
                                .map(([tipo, valor]) => (
                                  <TipoChip key={tipo} tipo={tipo} valor={g.porTipo.size > 1 ? valor : undefined} />
                                ))}
                              <span className="text-[11px] text-slate-400">
                                · {g.receitas > 1 && `${g.receitas} receitas novas · `}
                                {g.titulos} {g.titulos === 1 ? 'título' : 'títulos'}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] text-slate-500">
                              {g.porArea.size > 1 ? 'Áreas: ' : 'Área: '}
                              {[...g.porArea.entries()]
                                .filter(([, v]) => Math.abs(v) > 0.005)
                                .sort((a, b) => b[1] - a[1])
                                .map(([area, v]) =>
                                  g.porArea.size > 1 ? `${area} ${formatCurrency(v)}` : area,
                                )
                                .join(' · ')}
                            </p>
                          </div>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )
            )}

            {visao === 'mes' && grupoSelecionado && !isLoading && !error && (
              titulosFiltrados.length === 0 ? (
                <p className="py-10 text-center text-sm text-slate-500">
                  {buscaDebounced ? 'Nenhum título corresponde à busca.' : 'Nenhum título neste cliente.'}
                </p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-slate-200/80">
                  <table className="w-full min-w-[560px] text-sm">
                    <thead>
                      <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        <th className="px-3 py-2">Título</th>
                        <th className="px-3 py-2">Tipo / área</th>
                        <th className="px-3 py-2">{dataColuna}</th>
                        <th className="px-3 py-2 text-right">Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {titulosFiltrados.map((t) => (
                        <tr key={`${t.ci_titulo}-${t.tipo}`} className="border-t border-slate-100 hover:bg-slate-50/80">
                          <td className="px-3 py-2.5 align-top">
                            <div className="flex items-start gap-2">
                              <FileText className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                              <div className="min-w-0">
                                <p className="font-medium text-slate-800">
                                  {t.nro_titulo ? `Tít. ${t.nro_titulo}` : `CI ${t.ci_titulo}`}
                                </p>
                                <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500">{t.descricao || '—'}</p>
                                {t.cliente && t.cliente !== grupoSelecionado && (
                                  <p className="mt-0.5 text-[11px] text-slate-400">{t.cliente}</p>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 align-top">
                            <TipoChip tipo={t.tipo} />
                            <p className="mt-1 text-[11px] text-slate-500">{t.departamento}</p>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 align-top tabular-nums text-slate-600">
                            {formatDate(base === 'faturado' ? t.data_vencimento : t.data_pagamento)}
                            {base === 'faturado' && (
                              <p className="text-[11px] text-slate-400">
                                {t.data_pagamento ? `pago ${formatDate(t.data_pagamento)}` : 'em aberto'}
                              </p>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right align-top font-semibold tabular-nums text-slate-900">
                            {formatCurrency(t.total)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {visao === 'acumulado' && (
              contratosAteMesFiltrados.length === 0 ? (
                <p className="py-10 text-center text-sm text-slate-500">
                  {buscaDebounced ? 'Nenhum cliente corresponde à busca.' : 'Nenhuma receita nova até este mês.'}
                </p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-slate-200/80">
                  <table className="w-full min-w-[520px] text-sm">
                    <thead>
                      <tr className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        <th className="px-3 py-2">Cliente / grupo</th>
                        <th className="px-3 py-2">Tipo / área</th>
                        <th className="px-3 py-2">Entrada</th>
                        <th className="px-3 py-2 text-right">
                          {baseVerbo} até {mesTexto.toLowerCase()}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {contratosAteMesFiltrados.map((c) => (
                        <tr key={c.id} className="border-t border-slate-100 hover:bg-slate-50/80">
                          <td className="px-3 py-2 text-slate-800">
                            {c.grupo}
                            {c.origem === 'cliente_antigo' && (
                              <p className="mt-0.5 text-[10px] font-medium text-indigo-700">
                                Cliente antigo · acordo parcelado
                              </p>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <TipoChip tipo={c.tipo} />
                            <p className="mt-1 text-[11px] text-slate-500">{textoAreas(areasDoContrato(c, mes))}</p>
                          </td>
                          <td className="px-3 py-2 text-slate-600">
                            {mesNome(c.mesEntrada)}
                            {c.mesEntrada === mes && (
                              <span className="ml-1.5 rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800">
                                novo
                              </span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums text-slate-900">
                            {formatCurrency(c.valorAteMes)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </div>

          {visao === 'mes' && !grupoSelecionado && !isLoading && gruposFiltrados.length > 0 && (
            <div className="shrink-0 border-t border-slate-200 bg-slate-50 px-6 py-3">
              <SomaPorTipo
                linhas={(() => {
                  const nomes = new Set(gruposFiltrados.map((g) => g.grupo))
                  return receitasDoMes.filter((r) => nomes.has(r.grupo))
                })()}
              />
              <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-sm font-semibold text-slate-800">
                <span>
                  {buscaDebounced
                    ? `${gruposFiltrados.length} de ${grupos.length} clientes`
                    : `${qtdContratos(entraramNoMes.size)} · ${qtdClientes(grupos.length)}`}
                </span>
                <span className="tabular-nums">
                  {formatCurrency(
                    buscaDebounced ? gruposFiltrados.reduce((s, g) => s + g.total, 0) : totalItens,
                  )}
                </span>
              </div>
            </div>
          )}

          {visao === 'mes' && grupoSelecionado && titulosFiltrados.length > 0 && (
            <div className="shrink-0 border-t border-slate-200 bg-slate-50 px-6 py-3">
              <div className="flex items-center justify-between text-sm font-semibold text-slate-800">
                <span>
                  {titulosFiltrados.length} {titulosFiltrados.length === 1 ? 'título' : 'títulos'}
                </span>
                <span className="tabular-nums">
                  {formatCurrency(titulosFiltrados.reduce((s, t) => s + t.total, 0))}
                </span>
              </div>
            </div>
          )}

          {visao === 'acumulado' && contratosAteMesFiltrados.length > 0 && (
            <div className="shrink-0 border-t border-slate-200 bg-slate-50 px-6 py-3">
              <SomaPorTipo
                linhas={contratosAteMesFiltrados.map((c) => ({ tipo: c.tipo, valor: c.valorAteMes }))}
              />
              <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-2 text-sm font-semibold text-slate-800">
                <span>
                  {contratosAteMesFiltrados.length}{' '}
                  {contratosAteMesFiltrados.length === 1 ? 'receita nova' : 'receitas novas'}
                  {contratosAteMesFiltrados.length > 0 && (
                    <span className="ml-2 text-xs font-normal text-slate-500">
                      ticket médio{' '}
                      {formatCurrency(
                        contratosAteMesFiltrados.reduce((s, c) => s + c.valorAteMes, 0) /
                          contratosAteMesFiltrados.length,
                      )}
                    </span>
                  )}
                </span>
                <span className="tabular-nums">
                  {formatCurrency(contratosAteMesFiltrados.reduce((s, c) => s + c.valorAteMes, 0))}
                </span>
              </div>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
