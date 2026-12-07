import { useMemo, useState } from 'react'
import { Download, Loader2, Target } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/shared/components/Avatar'
import { formatPercent } from '@/shared/utils/format'
import { Button } from '@/components/ui/button'
import { useTeamMembers } from '@/features/inadimplencia/hooks/useTeamMembers'
import {
  EFICIENCIA_META_PDI,
  filtrarMensalGestaoAVista,
  filtrarMensalPorMesFiltro,
  filtroEfetivoGestaoAVista,
  MESES_EFICIENCIA,
  mesNoFiltro,
  type MesFiltroEficiencia,
} from '../constants'
import { useGestaoPdi } from '../hooks/useEficiencia'
import { useEvolucaoPorResponsavel } from '../hooks/useEvolucaoPorResponsavel'
import { useEficienciaAreaFilter } from '../hooks/useEficienciaAreaFilter'
import { useBpUsuariosAvatar } from '../hooks/useBpUsuariosAvatar'
import {
  acumuladoGestaoPdi,
  buildGestaoPdiPessoasMatrix,
  mesesColunasGestaoPdiPessoas,
} from '../utils/gestaoPdiCalc'
import { exportGestaoPdiDesviosExcel } from '../utils/gestaoPdiExport'
import { formatPessoaNome, resolvePessoaDisplayNome } from '../utils/formatPessoaNome'
import { resolvePessoaAvatarUrl } from '../utils/resolvePessoaAvatar'
import { filtrarPorResponsavel, normalizeResponsavelChave } from '../utils/responsavelMatch'
import type { ResponsavelOption } from '../hooks/useResponsaveisOptions'
import { toPriMaiuscula } from '../utils/textFormat'
import { GestaoPdiPessoasTable } from './GestaoPdiPessoasTable'
import { EficienciaKpiCard } from './EficienciaKpiCard'
import { EficienciaEvolucaoChart } from './EficienciaEvolucaoChart'
import { explicarGraficoGestaoPdi } from '../fenix/eficienciaGraficosFenix'
import { EficienciaDetailFilters } from './EficienciaDetailFilters'
import { RacionalSheet } from './RacionalSheet'
import type { HeatCell } from './OverviewKpiHeatRow'
import {
  explicarGestaoPdiAptas,
  explicarGestaoPdiDesvios,
  explicarGestaoPdiGestaoVista,
  explicarGestaoPdiPeriodo,
  periodoMeses,
  rotuloPeriodoEficiencia,
  TELA_EFICIENCIA_PESSOAS,
  type GestaoPdiFenixCtx,
} from '../fenix/eficienciaPessoasFinanceiroFenix'

type Props = {
  ano: number
  mesFiltro: MesFiltroEficiencia
  /**
   * Trava a área (ex.: Operações Legais) e esconde o slicer —
   * reaproveita a mesma base do módulo jurídico.
   */
  areaFixa?: string
  responsavel?: string | null
  onResponsavelChange?: (nome: string | null) => void
  responsavelEnabled?: boolean
  responsavelHintDisabled?: string
}

export function GestaoPdiTab({
  ano,
  mesFiltro,
  areaFixa,
  responsavel = null,
  onResponsavelChange,
  responsavelEnabled,
  responsavelHintDisabled,
}: Props) {
  const { area: areaSlicer, setArea, allowedAreas, allowTodas } =
    useEficienciaAreaFilter()
  const area = areaFixa ?? areaSlicer
  const [exportando, setExportando] = useState(false)
  const [racionalAberto, setRacionalAberto] = useState(false)
  const { mensal, detalhe, loading } = useGestaoPdi(ano, mesFiltro, area)
  const { teamMembers } = useTeamMembers()
  const { usuarios: avatarCatalog } = useBpUsuariosAvatar()
  const mensalFiltrado = filtrarMensalPorMesFiltro(mensal, mesFiltro, ano)
  const detalhePeriodo = detalhe.filter((d) => mesNoFiltro(d.mes, mesFiltro, ano))
  const detalheFiltrado = filtrarPorResponsavel(detalhePeriodo, (d) => d.colaborador, responsavel)
  const mesesPessoas = useMemo(() => mesesColunasGestaoPdiPessoas(ano), [ano])
  const detalheGrade = filtrarPorResponsavel(detalhe, (d) => d.colaborador, responsavel)
  const pessoasLinhas = useMemo(
    () => buildGestaoPdiPessoasMatrix(detalheGrade, mesesPessoas),
    [detalheGrade, mesesPessoas],
  )
  const mesesEmDestaque = useMemo(() => {
    if (mesFiltro == null) return undefined
    return new Set(mesesPessoas.filter((m) => mesNoFiltro(m, mesFiltro, ano)))
  }, [mesFiltro, mesesPessoas, ano])
  const responsavelOptions = useMemo((): ResponsavelOption[] => {
    const byKey = new Map<string, ResponsavelOption>()
    for (const row of detalhe) {
      const nome = String(row.colaborador ?? '').trim()
      const chave = normalizeResponsavelChave(nome)
      if (!chave || byKey.has(chave)) continue
      byKey.set(chave, {
        nome: formatPessoaNome(nome),
        area: row.area,
        nomeChave: chave,
      })
    }
    return [...byKey.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
  }, [detalhe])
  const {
    chartData: evolucaoResp,
    acumulado: acumResp,
    loading: loadingEvol,
  } = useEvolucaoPorResponsavel('gestao_pdi', ano, area, responsavel, mesFiltro)
  const acumulado = acumuladoGestaoPdi(mensal, mesFiltro, ano)
  const acumuladoGestaoVista = acumuladoGestaoPdi(
    mensal,
    filtroEfetivoGestaoAVista(ano),
    ano,
  )

  const aptas = responsavel
    ? acumResp.ok
    : mensalFiltrado.reduce((s, m) => s + m.aptas, 0)
  const desvios = responsavel
    ? Math.max(0, acumResp.total - acumResp.ok)
    : mensalFiltrado.reduce((s, m) => s + m.desvios, 0)
  const desviosLista = detalheFiltrado.filter((d) => !d.apta)
  const pctPeriodo = responsavel
    ? acumResp.pct
    : acumulado.value
  const resultadoRacional: HeatCell | null =
    pctPeriodo != null ? { value: pctPeriodo, label: formatPercent(pctPeriodo) } : null
  const chartData = responsavel
    ? evolucaoResp.map((p) => ({ ...p, meta: EFICIENCIA_META_PDI }))
    : mensalFiltrado
        .filter((m) => m.pct_aptas != null)
        .map((m) => ({ mes: m.mes, valor: m.pct_aptas!, meta: EFICIENCIA_META_PDI }))
  const loadingPeriodo = loading || Boolean(responsavel && loadingEvol)

  const fenixTela = areaFixa ? TELA_EFICIENCIA_PESSOAS.pdiOps : TELA_EFICIENCIA_PESSOAS.pdi
  const fenixPeriodo = (): GestaoPdiFenixCtx => ({
    tela: fenixTela,
    ano,
    area,
    periodo: rotuloPeriodoEficiencia(mesFiltro, ano),
    meses: mensalFiltrado,
    pct: pctPeriodo,
    aptas,
    desvios,
    pessoa: responsavel ? formatPessoaNome(responsavel) || responsavel : null,
  })
  const fenixGestaoVista = (): GestaoPdiFenixCtx => {
    const meses = filtrarMensalGestaoAVista(mensal, ano)
    return {
      tela: fenixTela,
      ano,
      area,
      periodo: periodoMeses(ano, filtroEfetivoGestaoAVista(ano)),
      meses,
      pct: acumuladoGestaoVista.value,
      aptas: meses.reduce((s, m) => s + m.aptas, 0),
      desvios: meses.reduce((s, m) => s + m.desvios, 0),
      pessoa: null,
    }
  }

  const handleExportarExcel = async () => {
    if (desviosLista.length === 0) return
    setExportando(true)
    try {
      await exportGestaoPdiDesviosExcel(desviosLista, {
        ano,
        areaLabel: area,
      })
      toast.success('Excel baixado')
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Não foi possível gerar o Excel'
      toast.error(message)
    } finally {
      setExportando(false)
    }
  }

  return (
    <div className="space-y-5">
      <EficienciaDetailFilters
        ano={ano}
        mesFiltro={mesFiltro}
        area={areaSlicer}
        onAreaChange={setArea}
        allowedAreas={allowedAreas}
        allowTodas={allowTodas}
        showArea={areaFixa == null}
        responsavel={responsavel}
        onResponsavelChange={onResponsavelChange ?? (() => undefined)}
        responsavelEnabled={responsavelEnabled}
        responsavelHintDisabled={responsavelHintDisabled}
        responsavelOptions={responsavelOptions}
        responsavelOptionsLoading={loading}
      />

      <GestaoPdiPessoasTable
        linhas={pessoasLinhas}
        meses={mesesPessoas}
        loading={loading}
        mesesEmDestaque={mesesEmDestaque}
        pessoaAtiva={responsavel}
        onPessoaClick={
          onResponsavelChange
            ? (nome) =>
                onResponsavelChange(responsavel === nome ? null : nome)
            : undefined
        }
      />

      <EficienciaEvolucaoChart
        title="Gestão de PDI"
        subtitle={
          responsavel
            ? `% aptas · ${responsavel}`
            : 'Junho = 100% (baseline). Julho+ = % só de quem tem evidência, 1:1 e progresso preenchidos.'
        }
        data={chartData}
        fenix={{
          chave: areaFixa ? 'eficiencia.ops-legais.gestao-pdi.grafico' : 'eficiencia.gestao-pdi.grafico',
          explicar: (ponto) =>
            explicarGraficoGestaoPdi(
              {
                tela: fenixTela,
                ano,
                area,
                mesFiltro,
                responsavel,
                data: chartData,
                meses: mensal,
              },
              ponto,
            ),
        }}
        color="#059669"
        metaFixa={EFICIENCIA_META_PDI}
        onRacionalClick={() => setRacionalAberto(true)}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <EficienciaKpiCard
          title="Gestão de PDI Gestão a Vista"
          value={
            acumuladoGestaoVista.value != null
              ? formatPercent(acumuladoGestaoVista.value)
              : '—'
          }
          hint="Aptas ÷ elegíveis com evidência, 1:1 e progresso preenchidos · jun→hoje"
          icon={Target}
          accentClass="bg-slate-100 text-slate-700"
          loading={loading}
          fenix={{
            chave: 'eficiencia.gestao-pdi.gestao-vista',
            explicar: () => explicarGestaoPdiGestaoVista(fenixGestaoVista()),
          }}
        />
        <EficienciaKpiCard
          title="Gestão de PDI no período selecionado"
          value={pctPeriodo != null ? formatPercent(pctPeriodo) : '—'}
          hint="Aptas ÷ elegíveis com evidência, 1:1 e progresso preenchidos · meses filtrados"
          meta="Meta 100%"
          atingiuMeta={pctPeriodo != null ? pctPeriodo >= 100 : null}
          icon={Target}
          accentClass="bg-emerald-100 text-emerald-700"
          loading={loadingPeriodo}
          fenix={{
            chave: 'eficiencia.gestao-pdi.periodo',
            explicar: () => explicarGestaoPdiPeriodo(fenixPeriodo()),
          }}
        />
        <EficienciaKpiCard
          title="Aptas"
          value={String(aptas)}
          hint="Progresso alterou (ou está em 100%) + evidência Sim + 1:1 ≥ 1"
          icon={Target}
          accentClass="bg-slate-100 text-slate-700"
          loading={loadingPeriodo}
          fenix={{
            chave: 'eficiencia.gestao-pdi.aptas',
            explicar: () => explicarGestaoPdiAptas(fenixPeriodo()),
          }}
        />
        <EficienciaKpiCard
          title="Desvios"
          value={String(desvios)}
          hint="Critérios preenchidos e faltou ao menos 1 (progresso, evidência ou 1:1)"
          icon={Target}
          accentClass="bg-rose-100 text-rose-700"
          loading={loadingPeriodo}
          fenix={{
            chave: 'eficiencia.gestao-pdi.desvios',
            explicar: () => explicarGestaoPdiDesvios(fenixPeriodo()),
          }}
        />
      </div>

      <section className="rounded-xl border border-slate-200/60 bg-white p-4 shadow-sm sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-center gap-2">
          <h2 className="text-center text-sm font-semibold text-slate-900">
            {toPriMaiuscula('Desvios no período selecionado')}
            {!loading && desviosLista.length > 0 ? (
              <span className="ml-2 font-normal text-slate-400">({desviosLista.length})</span>
            ) : null}
          </h2>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 text-xs"
            disabled={loading || exportando || desviosLista.length === 0}
            onClick={() => void handleExportarExcel()}
          >
            {exportando ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            Excel
          </Button>
        </div>
        {loading ? (
          <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
        ) : desviosLista.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-400">Nenhum desvio no período.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-xs text-slate-500">
                  <th className="w-14 px-2 py-2 text-left font-medium">
                    {toPriMaiuscula('Mês')}
                  </th>
                  <th className="min-w-[10rem] px-2 py-2 text-left font-medium">
                    {toPriMaiuscula('Colaborador')}
                  </th>
                  <th className="min-w-[7rem] px-2 py-2 text-left font-medium">
                    {toPriMaiuscula('Área')}
                  </th>
                  <th className="px-2 py-2 text-right font-medium">
                    {toPriMaiuscula('Progresso anterior')}
                  </th>
                  <th className="px-2 py-2 text-right font-medium">
                    {toPriMaiuscula('Progresso')}
                  </th>
                  <th className="px-2 py-2 text-center font-medium">
                    {toPriMaiuscula('Evidências')}
                  </th>
                  <th className="w-12 px-2 py-2 text-center font-medium">1:1</th>
                  <th className="min-w-[14rem] px-2 py-2 text-left font-medium">
                    {toPriMaiuscula('Desvio Critério de Apuração')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {desviosLista.map((d) => {
                  const nome = resolvePessoaDisplayNome(
                    d.colaborador,
                    teamMembers,
                    avatarCatalog,
                  )
                  const avatarUrl = resolvePessoaAvatarUrl(
                    d.colaborador,
                    teamMembers,
                    avatarCatalog,
                  )
                  return (
                    <tr key={`${d.mes}-${d.colaborador}`} className="text-slate-700">
                      <td className="px-2 py-2 align-middle text-left tabular-nums">
                        {MESES_EFICIENCIA[d.mes - 1]}
                      </td>
                      <td className="px-2 py-2 align-middle">
                        <div className="flex items-center gap-2">
                          <Avatar
                            src={avatarUrl}
                            fallbackSrc={avatarUrl?.replace(/\.jpg$/i, '.png')}
                            fullName={nome}
                            size="sm"
                            className="h-8 w-8 shrink-0 text-[10px]"
                          />
                          <span className="font-medium text-slate-900">{nome}</span>
                        </div>
                      </td>
                      <td className="px-2 py-2 align-middle text-left">{d.area ?? '—'}</td>
                      <td className="px-2 py-2 align-middle text-right tabular-nums">
                        {d.progresso_anterior != null
                          ? formatPercent(d.progresso_anterior)
                          : '—'}
                      </td>
                      <td className="px-2 py-2 align-middle text-right tabular-nums">
                        {d.progresso != null ? formatPercent(d.progresso) : '—'}
                      </td>
                      <td className="px-2 py-2 align-middle text-center">
                        {d.evidencias_execucao ?? '—'}
                      </td>
                      <td className="px-2 py-2 align-middle text-center tabular-nums">
                        {d.one_a_one != null ? d.one_a_one : '—'}
                      </td>
                      <td className="max-w-md whitespace-pre-line px-2 py-2 align-middle text-left text-xs text-slate-600">
                        {d.desvio_criterio_apuracao?.trim() || '—'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <RacionalSheet
        indicador={racionalAberto ? 'gestao_pdi' : null}
        titulo="Gestão de PDI"
        ano={ano}
        mes={mesFiltro}
        area={area}
        responsavel={responsavel}
        resultado={resultadoRacional}
        metaAcumulado={EFICIENCIA_META_PDI}
        onClose={() => setRacionalAberto(false)}
      />
    </div>
  )
}
