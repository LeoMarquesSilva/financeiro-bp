import { useMemo, useState, type ReactNode } from 'react'
import { BadgeCheck, ChevronsDownUp, ChevronsUpDown, Copy, Download, FilePlus2, Save, Sparkles, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { formatDateTime } from '@/shared/utils/format'
import { useFenixAlvo } from '@/shared/fenix/useFenix'
import { AREAS_2027, MESES_ABREV, areaNome, soma, variacaoPct, type AreaKey } from '../utils/areasPlanejamento'
import { taxaEfetivaEscritorio, totaisArea, somarAreas, type BaseAno } from '../utils/planejamentoBase'
import { taxaImpostoPago, totalLinhaCaixa } from '../utils/planejamentoCaixa'
import { centrosRealizados, centrosSimulados } from '../utils/planejamentoCentroCusto'
import { ALIQUOTA_INICIAL_PCT, CSLL_INICIAL_PCT, IRPJ_INICIAL_PCT, simular, type PremissaArea, type Premissas, type PremissasEscritorio, type ResultadoEscritorio, type ResultadoSimulacao } from '../utils/planejamentoCalc'
import { DESPESAS_PLANILHA } from '../utils/planejamentoDespesas'
import type { Historico, ModeloCenario } from '../utils/planejamentoModelos'
import type { PlanCenarioRow } from '../types'
import { useIndicadoresOperacionais } from '../hooks/useIndicadores'
import { usePlanPessoas } from '../hooks/usePlanejamento'
import { useBlocosAbertos } from '../hooks/useBlocosAbertos'
import { fenixSimulacaoArea } from '../fenix/planejamentoFenix'
import { NumInput } from './NumInput'
import type { ResumoInadimplencia } from '../utils/inadimplenciaResumo'
import { AreaChips, Aviso, CarregandoBloco, Etapa, PlanKpi, Secao, TabelaMeses, VarPct, moeda, moedaCurta, pct, type LinhaMeses } from './PlanUi'
import type { DadosCarteira } from '../utils/planejamentoCarteira'
import { CarteiraMetaPlan } from './CarteiraMetaPlan'
import { ResultadoCaixaPlan, type CentrosDaTabela } from './ResultadoCaixaPlan'
import { DesdobramentoAreas, MetaCrescimento } from './SimuladorReceita'
import { DespesasCentroPlan } from './DespesasCentroPlan'
import { SimuladorPessoas } from './SimuladorPessoas'
import { TabelaIndicadores } from './TabelaIndicadores'

type Props = {
  base2025: BaseAno
  base2026: BaseAno
  ultimoMesFechado: number
  premissas: Premissas
  onPremissas: (p: Premissas) => void
  resultado: ResultadoSimulacao
  carteira: { dados: DadosCarteira | null; erro: unknown }
  cenarios: PlanCenarioRow[]
  cenarioId: string | null
  nome: string
  onNome: (n: string) => void
  alterado: boolean
  ocupado: boolean
  onSelecionar: (id: string | null) => void
  onNovo: () => void
  onSalvar: () => void
  onDuplicar: () => void
  onExcluir: () => void
  onOficializar: () => void
  onExportar: () => void
  exportando: boolean
  modelos: ModeloCenario[]
  historico: Historico | null
  onAplicarModelo: (m: ModeloCenario) => void
  /** Inadimplência de 2026 (e 2025) como referência para a meta de 2027. */
  inadimplencia?: { r26: ResumoInadimplencia; r25: ResumoInadimplencia } | null
}

const sinalPct = (v: number | null | undefined) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${pct(v)}`)

/** Da receita projetada à receita líquida, na ordem do DRE. */
function receitaDre(r: Pick<ResultadoEscritorio, 'receita' | 'inadimplencia' | 'receitaBruta' | 'impostos' | 'comissoes'>): LinhaMeses[] {
  return [
    { rotulo: 'Receita projetada (meta)', valores: r.receita },
    { rotulo: '(−) Inadimplência', valores: r.inadimplencia },
    { rotulo: '(=) Receita bruta', valores: r.receitaBruta, destaque: true },
    { rotulo: '(−) Impostos', valores: r.impostos },
    { rotulo: '(−) Comissões', valores: r.comissoes },
    { rotulo: '(=) Receita líquida', valores: r.receitaBruta.map((v, i) => v - r.impostos[i] - r.comissoes[i]), destaque: true },
  ]
}

function CartaoModelo({ m, ativo, base2026, onClick }: { m: ModeloCenario; ativo: boolean; base2026: BaseAno; onClick: () => void }) {
  const r = useMemo(() => simular(base2026, m.premissas).escritorio, [base2026, m.premissas])
  const item = (rotulo: string, valor: ReactNode, tom?: string) => (
    <div>
      <p className="text-[10px] uppercase tracking-wide text-slate-400">{rotulo}</p>
      <p className={cn('text-xs font-semibold tabular-nums text-slate-800', tom)}>{valor}</p>
    </div>
  )
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={ativo}
      className={cn(
        'rounded-lg border p-3 text-left transition-colors',
        ativo ? 'border-indigo-500 bg-indigo-50/60 ring-1 ring-indigo-500' : 'border-slate-200 bg-white hover:border-indigo-300 hover:bg-indigo-50/30',
      )}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold text-slate-900">{m.rotulo}</span>
        <span className={cn('text-lg font-bold tabular-nums', m.crescimentoPct >= 0 ? 'text-indigo-700' : 'text-red-700')}>
          {m.crescimentoPct >= 0 ? '+' : ''}
          {m.crescimentoPct}%
        </span>
      </div>
      <p className="mt-0.5 min-h-[30px] text-[11px] leading-snug text-slate-500">{m.descricao}</p>
      <div className="mt-2 grid grid-cols-2 gap-2 border-t border-slate-100 pt-2">
        {item('Receita projetada', moedaCurta(r.receitaAno))}
        {item('Margem de contribuição', moedaCurta(r.margemAno))}
        {item('EBITDA (operacional)', moedaCurta(r.resultadoOperacionalAno), r.resultadoOperacionalAno < 0 ? 'text-red-700' : 'text-emerald-700')}
        {item('Geração de Caixa Líquida', moedaCurta(r.geracaoCaixaAno), r.geracaoCaixaAno < 0 ? 'text-red-700' : 'text-emerald-700')}
      </div>
    </button>
  )
}

function CelulaMeta({ area, p, e, r }: { area: AreaKey; p: PremissaArea; e: PremissasEscritorio; r: ResultadoSimulacao }) {
  const ra = r.areas[area]
  const id = useFenixAlvo(`planejamento.simulador.${area}`, () => fenixSimulacaoArea({ areaNome: areaNome(area), p, e, r: ra }))
  return (
    <span data-fenix={id} className="font-semibold tabular-nums text-slate-900">
      {moeda(ra.receitaAno)}
    </span>
  )
}

/** Inadimplência de 2026 ao lado da meta de 2027, com atalho para usar o valor. */
function ReferenciaInadimplencia({
  dados,
  onUsar,
}: {
  dados: { r26: ResumoInadimplencia; r25: ResumoInadimplencia } | null
  onUsar: (v: number) => void
}) {
  if (!dados || dados.r26.meses.length === 0) {
    return <span className="block text-[10px] text-slate-400">Carregando a inadimplência de 2026…</span>
  }
  const { r26, r25 } = dados
  const ate = (MESES_ABREV[Math.max(...r26.meses) - 1] ?? '').toLowerCase()
  const usar = (v: number | null) =>
    v == null ? null : (
      <button
        type="button"
        onClick={() => onUsar(Math.round(v * 10) / 10)}
        className="ml-1 rounded px-1 text-[10px] font-medium text-indigo-700 hover:bg-indigo-50"
        title="Usar este valor como meta de 2027"
      >
        usar
      </button>
    )
  return (
    <div className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] leading-5 text-slate-600">
      <p className="font-medium text-slate-700">Inadimplência 2026 (jan–{ate})</p>
      <p title={`Σ do que estava em aberto no fechamento de cada mês ÷ Σ previsto. Média simples dos meses: ${pct(r26.mediaSimplesPct)}.`}>
        Média no fechamento do mês: <strong className="tabular-nums text-slate-900">{pct(r26.mediaFechamentoPct)}</strong>
        {usar(r26.mediaFechamentoPct)}
      </p>
      <p title="Títulos vencidos no período que ainda não foram pagos hoje (acumulado do painel de Inadimplência). É menor porque parte do atraso é paga depois.">
        Ainda em aberto hoje: <strong className="tabular-nums text-slate-900">{pct(r26.emAbertoHojePct)}</strong>
        {usar(r26.emAbertoHojePct)}
        {r25.emAbertoHojePct != null && <span className="text-slate-400"> · 2025: {pct(r25.emAbertoHojePct)}</span>}
      </p>
    </div>
  )
}

export function SimuladorTab(props: Props) {
  const { base2025, base2026, ultimoMesFechado, premissas, onPremissas, resultado, cenarios, cenarioId } = props
  const e = premissas.escritorio
  const [selRes, setSelRes] = useState('escritorio')
  const [selOp, setSelOp] = useState('escritorio')
  const indicadores = useIndicadoresOperacionais(selOp, ultimoMesFechado)
  const pessoas26 = usePlanPessoas(2026)
  const { recolher, algumaPremissaAberta, alternarPremissas } = useBlocosAbertos()
  const metasOpDefinidas = Object.values(premissas.operacionais).filter((m) => m.escritorio != null || Object.values(m.areas).some((v) => v != null)).length
  const atual = cenarios.find((c) => c.id === cenarioId) ?? null

  const setE = <K extends keyof PremissasEscritorio>(k: K, v: PremissasEscritorio[K]) =>
    onPremissas({ ...premissas, escritorio: { ...e, [k]: v } })
  const mudarE = (mudanca: Partial<PremissasEscritorio>) => onPremissas({ ...premissas, escritorio: { ...e, ...mudanca } })
  const mudarA = (area: AreaKey, mudanca: Partial<PremissaArea>) =>
    onPremissas({ ...premissas, areas: { ...premissas.areas, [area]: { ...premissas.areas[area], ...mudanca } } })
  const soltarTodas = () =>
    onPremissas({
      ...premissas,
      areas: Object.fromEntries(
        Object.entries(premissas.areas).map(([k, v]) => [k, { ...v, crescimentoPct: null, metaReceita: null }]),
      ) as Record<AreaKey, PremissaArea>,
    })
  const setMetaOp = (indicador: string, area: string | null, valor: number | null) => {
    const atualOp = premissas.operacionais[indicador] ?? { escritorio: null, areas: {} }
    const novo = area == null ? { ...atualOp, escritorio: valor } : { ...atualOp, areas: { ...atualOp.areas, [area]: valor } }
    onPremissas({ ...premissas, operacionais: { ...premissas.operacionais, [indicador]: novo } })
  }

  const t26 = totaisArea(somarAreas(base2026))
  const centrosDre = useMemo<CentrosDaTabela>(
    () => ({
      anos: [base2026.ano],
      simulado: true,
      montar: (titulos) => {
        const { pagamentos, contasPessoas } = titulos[base2026.ano]
        const anterior = centrosRealizados(base2026, pagamentos, contasPessoas, e.naoRecorrentes)
        return { anterior, atual: centrosSimulados(anterior, resultado) }
      },
    }),
    [base2026, resultado, e.naoRecorrentes],
  )
  // O cartão da margem compara com o DRE de 2026 (imposto pago), o mesmo da tabela de resultado.
  const margemDre26 = totalLinhaCaixa(base2026.caixa, 'margem')
  const liquidaDre26 = totalLinhaCaixa(base2026.caixa, 'receita_liquida')
  const esc = resultado.escritorio
  const operacional26 = totalLinhaCaixa(base2026.caixa, 'resultado_operacional')
  const geracao26 = totalLinhaCaixa(base2026.caixa, 'geracao_caixa_liquida')
  const mesesFechados = Array.from({ length: ultimoMesFechado }, (_, i) => i + 1)
  const regrasCaixa = [
    `Despesas de 2027 por conta e centro de custo, com as regras da planilha de orçamento: folha de ${(MESES_ABREV[resultado.despesas.mesBase - 1] ?? '').toLowerCase()}/26 com ${pct(e.reajustePct)} (indiretas ${pct(e.reajusteIndiretasPct)}) e o resto pela média mensal com ${pct(e.inflacaoPct)} de inflação.`,
    `Sobre 2026: distribuição de lucros ${sinalPct(e.variacaoDistribuicaoPct)}; movimentações financeiras, devoluções e investimentos ${sinalPct(e.variacaoForaOpexPct)}${e.variacaoForaOpexPct === -100 ? ' (a planilha não projeta)' : ''}.`,
    `A Receita Bruta de 2027 é a receita projetada (meta) menos ${pct(e.inadimplenciaMetaPct)} de inadimplência; a de 2026 já é a recebida, por isso não tem desconto.`,
    `Sobre a Receita Bruta de 2027: impostos de ${pct(e.aliquotaPct, 2)} e comissões pela taxa de cada área. IRPJ (${pct(e.irpjPct, 2)}) e CSLL (${pct(e.csllPct, 2)}) incidem sobre a receita menos os impostos.`,
    'Em 2025 e 2026 o IRPJ e a CSLL estão dentro do DAS (Simples), na linha de impostos e taxas.',
  ]

  const res = selRes === 'escritorio' ? null : resultado.areas[selRes as AreaKey]
  const linhasRes: LinhaMeses[] =
    res == null
      ? [
          ...receitaDre(esc),
          { rotulo: '(−) Pessoas das áreas', valores: esc.pessoas },
          { rotulo: '(−) Demais despesas das áreas', valores: esc.demais },
          { rotulo: '(−) Controladoria', valores: esc.controladoria },
          { rotulo: '(=) Margem de contribuição', valores: esc.margem, destaque: true },
        ]
      : [
          { rotulo: 'Peso do mês', valores: res.pesos.map((w) => w * 100), formato: 'pct' as const, total: 100, sub: true },
          ...receitaDre(res),
          { rotulo: '(−) Pessoas', valores: res.pessoas },
          { rotulo: 'contratações', valores: res.contratacoes, sub: true },
          { rotulo: '(−) Demais despesas', valores: res.demais },
          { rotulo: '(−) Controladoria', valores: res.controladoria },
          { rotulo: '(=) Margem de contribuição', valores: res.margem, destaque: true },
        ]

  return (
    <div className="space-y-4">
      <Secao
        titulo="Cenário"
        subtitulo={
          atual ? (
            <>
              Criado por {atual.created_by_email ?? '—'} · última edição por {atual.updated_by_email ?? '—'} em {formatDateTime(atual.updated_at)}
              {atual.oficial && atual.oficializado_em
                ? ` · oficializado por ${atual.oficializado_por_email ?? '—'} em ${formatDateTime(atual.oficializado_em)}`
                : ''}
            </>
          ) : (
            'Cenário novo, ainda não salvo.'
          )
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={cenarioId ?? ''}
            onChange={(ev) => props.onSelecionar(ev.target.value || null)}
            className="h-8 max-w-[260px] rounded-md border border-slate-200 bg-white px-2 text-xs font-medium"
            aria-label="Cenário"
          >
            {cenarioId == null && <option value="">(novo cenário)</option>}
            {cenarios.map((c) => (
              <option key={c.id} value={c.id}>
                {c.oficial ? '★ ' : ''}
                {c.nome}
              </option>
            ))}
          </select>
          <input
            value={props.nome}
            onChange={(ev) => props.onNome(ev.target.value)}
            placeholder="Nome do cenário"
            className="h-8 w-56 rounded-md border border-slate-200 px-2 text-xs"
            aria-label="Nome do cenário"
          />
          {atual?.oficial && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
              <BadgeCheck className="h-3.5 w-3.5" aria-hidden /> Oficial 2027
            </span>
          )}
          {props.alterado && <span className="text-[11px] font-medium text-amber-700">alterações não salvas</span>}
          <div className="ml-auto flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={props.onNovo} disabled={props.ocupado}>
              <FilePlus2 className="h-4 w-4" aria-hidden /> Novo
            </Button>
            <Button type="button" size="sm" className="gap-1.5" onClick={props.onSalvar} disabled={props.ocupado || !props.nome.trim()}>
              <Save className="h-4 w-4" aria-hidden /> Salvar
            </Button>
            <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={props.onDuplicar} disabled={props.ocupado || !props.nome.trim()}>
              <Copy className="h-4 w-4" aria-hidden /> Salvar como novo
            </Button>
            <Button
              type="button"
              size="sm"
              variant="success"
              className="gap-1.5"
              onClick={props.onOficializar}
              disabled={props.ocupado || cenarioId == null || props.alterado}
              title={props.alterado ? 'Salve antes de oficializar' : undefined}
            >
              <BadgeCheck className="h-4 w-4" aria-hidden /> Oficializar
            </Button>
            <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={props.onExportar} disabled={props.exportando}>
              <Download className="h-4 w-4" aria-hidden /> {props.exportando ? 'Gerando…' : 'Exportar Excel'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="gap-1.5 text-red-600"
              onClick={props.onExcluir}
              disabled={props.ocupado || cenarioId == null || Boolean(atual?.oficial)}
              title={atual?.oficial ? 'O cenário oficial não pode ser excluído' : undefined}
            >
              <Trash2 className="h-4 w-4" aria-hidden />
            </Button>
          </div>
        </div>
        {props.modelos.length > 0 && (
          <div className="mt-4 border-t border-slate-100 pt-3">
            <p className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-700">
              <Sparkles className="h-3.5 w-3.5 text-indigo-600" aria-hidden />
              Cenários prontos
              <span className="font-normal text-slate-500">
                — a partir do crescimento de 2025 para 2026 ({sinalPct(props.historico?.receitaPct)} na receita). Clique para carregar, ajuste o que
                quiser e salve.
              </span>
            </p>
            <div className="mt-2 grid gap-2 md:grid-cols-3">
              {props.modelos.map((m) => (
                <CartaoModelo
                  key={m.id}
                  m={m}
                  base2026={base2026}
                  ativo={JSON.stringify(m.premissas) === JSON.stringify(premissas)}
                  onClick={() => props.onAplicarModelo(m)}
                />
              ))}
            </div>
            <p className="mt-2 text-[11px] text-slate-500">
              Nos três: áreas no automático e as despesas da planilha de orçamento, por conta e centro de custo (folha +{DESPESAS_PLANILHA.reajustePct}%, indiretas +
              {DESPESAS_PLANILHA.reajusteIndiretasPct}%, inflação de {DESPESAS_PLANILHA.inflacaoPct}%, 2 bônus e 1 para os sócios de área); distribuição de lucros igual a 2026. O Acelerar soma
              demais despesas +5%, Controladoria e despesas indiretas +3% e mais equipe, na proporção de 25→26 (pessoas das áreas {sinalPct(props.historico?.pessoasPct)} para receita{' '}
              {sinalPct(props.historico?.receitaPct)}).
            </p>
          </div>
        )}
      </Secao>

      <Etapa
        n={1}
        titulo="Premissas"
        descricao="Pessoas, despesas, inadimplência e impostos do cenário. Valem para a meta e para o resultado."
        acoes={
          <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={alternarPremissas}>
            {algumaPremissaAberta ? <ChevronsDownUp className="h-4 w-4" aria-hidden /> : <ChevronsUpDown className="h-4 w-4" aria-hidden />}
            {algumaPremissaAberta ? 'Minimizar todas' : 'Expandir todas'}
          </Button>
        }
      >
        <SimuladorPessoas
          resultado={resultado}
          escritorio={e}
          areas={premissas.areas}
          pessoas2026={pessoas26.data}
          folha={resultado.folha}
          ultimoMesFechado={ultimoMesFechado}
          onEscritorio={mudarE}
          onArea={mudarA}
          recolher={recolher('pessoas')}
        />

        <DespesasCentroPlan base2026={base2026} resultado={resultado} escritorio={e} ultimoMesFechado={ultimoMesFechado} onEscritorio={mudarE} recolher={recolher('despesas')} />

        <Secao
          titulo="Outras premissas"
          subtitulo="Inadimplência, impostos, comissões, ajustes em % sobre as despesas projetadas e saídas fora do OPEX. Campos em amarelo são editáveis; tudo recalcula na hora."
          recolher={recolher('outras')}
          resumo={`Inadimplência ${pct(e.inadimplenciaMetaPct)} · impostos ${pct(e.aliquotaPct, 2)} · IRPJ ${pct(e.irpjPct, 2)} · CSLL ${pct(e.csllPct, 2)} · receita ${e.distribuicao === 'linear' ? 'linear' : 'na sazonalidade de 2026'}`}
        >
          <div className="grid gap-4 lg:grid-cols-[1fr_1.1fr]">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs text-slate-600">
                <span className="block font-medium">Alíquota de imposto 2027 (sobre a receita bruta)</span>
                <NumInput value={e.aliquotaPct} onChange={(v) => setE('aliquotaPct', v)} sufixo="%" min={0} max={99} />
                <span className="block text-[10px] text-slate-400">
                  Inicial: {pct(ALIQUOTA_INICIAL_PCT, 2)}. Taxa efetiva 2026 jan–{(MESES_ABREV[ultimoMesFechado - 1] ?? '').toLowerCase()}:{' '}
                  {pct(taxaEfetivaEscritorio(base2026, mesesFechados) * 100, 2)}; imposto pago no período:{' '}
                  {pct(taxaImpostoPago(base2026.caixa, mesesFechados) * 100, 2)}.
                </span>
              </label>
              <div className="space-y-1 text-xs text-slate-600">
                <label className="block space-y-1">
                  <span className="block font-medium">Inadimplência (desconta da receita projetada)</span>
                  <NumInput value={e.inadimplenciaMetaPct} onChange={(v) => setE('inadimplenciaMetaPct', v)} sufixo="%" min={0} max={99} />
                  <span className="block text-[10px] text-slate-400">Projetado {moedaCurta(esc.receitaAno)} − {moedaCurta(soma(esc.inadimplencia))} = {moedaCurta(esc.receitaBrutaAno)} de receita bruta. Também desconta da carteira.</span>
                </label>
                <ReferenciaInadimplencia dados={props.inadimplencia ?? null} onUsar={(v) => setE('inadimplenciaMetaPct', v)} />
              </div>
              <label className="space-y-1 text-xs text-slate-600">
                <span className="block font-medium">IRPJ 2027 (% sobre receita bruta − impostos)</span>
                <NumInput value={e.irpjPct} onChange={(v) => setE('irpjPct', v)} vazioMantem sufixo="%" min={0} max={99} />
                <span className="block text-[10px] text-slate-400">
                  Inicial: {pct(IRPJ_INICIAL_PCT, 2)}, da planilha Resultado DL 2027. Entra depois do EBITDA.
                </span>
              </label>
              <label className="space-y-1 text-xs text-slate-600">
                <span className="block font-medium">CSLL 2027 (% sobre receita bruta − impostos)</span>
                <NumInput value={e.csllPct} onChange={(v) => setE('csllPct', v)} vazioMantem sufixo="%" min={0} max={99} />
                <span className="block text-[10px] text-slate-400">
                  Inicial: {pct(CSLL_INICIAL_PCT, 2)}, da planilha Resultado DL 2027. Entra depois do EBITDA.
                </span>
              </label>
              <label className="space-y-1 text-xs text-slate-600">
                <span className="block font-medium">Ajuste da Controladoria (Ops Legais)</span>
                <NumInput value={e.variacaoControladoriaPct} onChange={(v) => setE('variacaoControladoriaPct', v)} sufixo="%" />
                <span className="block text-[10px] text-slate-400">Somado às despesas por conta, que já têm reajuste e inflação. 0% = a planilha.</span>
              </label>
              <label className="space-y-1 text-xs text-slate-600">
                <span className="block font-medium">Ajuste das despesas indiretas (estrutura)</span>
                <NumInput value={e.variacaoEstruturaPct} onChange={(v) => setE('variacaoEstruturaPct', v)} sufixo="%" />
                <span className="block text-[10px] text-slate-400">Facilities, Financeiro, Marketing, RH, TI e Comercial. 0% = a planilha.</span>
              </label>
              <label className="space-y-1 text-xs text-slate-600">
                <span className="block font-medium">Ajuste do pró-labore dos sócios e outros</span>
                <NumInput value={e.variacaoSociosPct} onChange={(v) => setE('variacaoSociosPct', v)} sufixo="%" />
                <span className="block text-[10px] text-slate-400">2026: {moeda(soma(base2026.caixa.socios))}; 2027: {moeda(soma(esc.caixa.socios))}.</span>
              </label>
              <label className="space-y-1 text-xs text-slate-600">
                <span className="block font-medium">Variação da distribuição de lucros aos sócios</span>
                <NumInput value={e.variacaoDistribuicaoPct} onChange={(v) => setE('variacaoDistribuicaoPct', v)} sufixo="%" />
                <span className="block text-[10px] text-slate-400">2026: {moeda(soma(base2026.caixa.distribuicao))}. Não altera o EBITDA.</span>
              </label>
              <label className="space-y-1 text-xs text-slate-600">
                <span className="block font-medium">Variação das demais saídas fora do OPEX</span>
                <NumInput value={e.variacaoForaOpexPct} onChange={(v) => setE('variacaoForaOpexPct', v)} sufixo="%" />
                <span className="block text-[10px] text-slate-400">Movimentações financeiras, devoluções e investimentos (CAPEX). A planilha não projeta nenhuma delas: −100%. Use 0% para repetir 2026.</span>
              </label>
              <label className="space-y-1 text-xs text-slate-600 sm:col-span-2">
                <span className="block font-medium">Distribuição mensal da receita</span>
                <select
                  value={e.distribuicao}
                  onChange={(ev) => setE('distribuicao', ev.target.value === 'linear' ? 'linear' : 'sazonal')}
                  className="h-7 w-full rounded-md border border-amber-300 bg-amber-50 px-1.5 text-xs"
                >
                  <option value="sazonal">Sazonalidade de 2026 de cada área</option>
                  <option value="linear">Linear (1/12 por mês)</option>
                </select>
              </label>
            </div>
            <div>
              <p className="mb-1.5 text-xs font-medium text-slate-700">Demais despesas (tudo que não é pessoas nem comissão) e comissões por área. O ajuste entra sobre a projeção por conta.</p>
              <table className="w-full text-xs">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="px-2 py-1 text-left font-medium">Área</th>
                    <th className="px-2 py-1 text-right font-medium">2026</th>
                    <th className="px-2 py-1 text-right font-medium">Ajuste</th>
                    <th className="px-2 py-1 text-right font-medium">2027</th>
                    <th className="border-l border-slate-100 px-2 py-1 text-right font-medium" title="% da receita bruta da área. Começa na taxa dos meses fechados de 2026.">
                      Comissões (%)
                    </th>
                    <th className="px-2 py-1 text-right font-medium">Comissões 2027</th>
                  </tr>
                </thead>
                <tbody>
                  {AREAS_2027.map((a) => (
                    <tr key={a.key} className="border-b border-slate-100">
                      <td className="px-2 py-1 text-slate-800">{a.nome}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{moeda(soma(base2026.areas[a.key].demais))}</td>
                      <td className="w-24 px-1 py-1">
                        <NumInput
                          value={premissas.areas[a.key].variacaoDemaisPct}
                          onChange={(v) => mudarA(a.key, { variacaoDemaisPct: v })}
                          sufixo="%"
                          ariaLabel={`Ajuste das demais despesas ${a.nome}`}
                        />
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums">{moeda(soma(resultado.areas[a.key].demais))}</td>
                      <td className="w-28 border-l border-slate-100 px-1 py-1">
                        <NumInput
                          value={Math.round(resultado.areas[a.key].comissaoPct * 100) / 100}
                          onChange={(v) => mudarA(a.key, { comissaoPct: v })}
                          vazioMantem
                          min={0}
                          max={99}
                          sufixo="%"
                          ariaLabel={`Comissões ${a.nome}, % da receita bruta`}
                        />
                        {premissas.areas[a.key].comissaoPct == null ? (
                          <span className="block text-right text-[10px] text-slate-400">taxa de 2026</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => mudarA(a.key, { comissaoPct: null })}
                            className="block w-full text-right text-[10px] font-medium text-indigo-700 hover:underline"
                          >
                            usar a de 2026
                          </button>
                        )}
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums">{moeda(soma(resultado.areas[a.key].comissoes))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Secao>
      </Etapa>

      <Etapa n={2} titulo="Meta" descricao="Quanto o escritório e cada área querem faturar em 2027, o que a carteira já cobre e as metas operacionais.">
        <MetaCrescimento
          resultado={resultado}
          escritorio={e}
          onMeta={mudarE}
          historicoPct={props.historico?.receitaPct ?? null}
        />

        <DesdobramentoAreas resultado={resultado} base2025={base2025} areas={premissas.areas} onArea={mudarA} onTotal={(v) => mudarE({ metaReceita: v, crescimentoReceitaPct: null })} onSoltarTodas={soltarTodas} />

        <CarteiraMetaPlan resultado={resultado} escritorio={e} dados={props.carteira.dados} erro={props.carteira.erro} />

        <Secao
          titulo="Metas operacionais 2027"
          recolher={recolher('operacionais')}
          resumo={
            metasOpDefinidas === 0
              ? 'Nenhuma meta de 2027 preenchida neste cenário.'
              : `${metasOpDefinidas} ${metasOpDefinidas === 1 ? 'indicador com meta de 2027 preenchida' : 'indicadores com meta de 2027 preenchida'}.`
          }
          subtitulo="Meta do escritório por indicador; em cada área dá para pôr uma meta própria (vazio = herda a do escritório). Salve o cenário para guardar."
        >
          <div className="mb-3">
            <AreaChips value={selOp} onChange={setSelOp} areas={AREAS_2027.map((a) => ({ key: a.key, nome: a.nome }))} />
          </div>
          {selOp === 'escritorio' ? null : (
            <div className="mb-2">
              <Aviso tom="azul">Deixe vazio para a área usar a meta do escritório (aparece como sugestão no campo).</Aviso>
            </div>
          )}
          {indicadores.isLoading ? (
            <CarregandoBloco altura="h-48" />
          ) : (
            <TabelaIndicadores
              areaKey={selOp}
              areaNome={selOp === 'escritorio' ? 'Escritório' : areaNome(selOp)}
              v25={indicadores.v25}
              v26={indicadores.v26}
              rotulo26={`2026 (jan–${(MESES_ABREV[ultimoMesFechado - 1] ?? '').toLowerCase()})`}
              operacionais={premissas.operacionais}
              editavel
              onChangeMeta={setMetaOp}
            />
          )}
        </Secao>
      </Etapa>

      <Etapa n={3} titulo="Resultado" descricao="O que a meta e as premissas geram em 2027: DRE do escritório e margem de contribuição das áreas.">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <PlanKpi
            rotulo="Receita que deve entrar em 2027"
            valor={moedaCurta(esc.receitaBrutaAno)}
            sub={
              <>
                meta de {moedaCurta(esc.receitaAno)} − {pct(e.inadimplenciaMetaPct)} de inadimplência ({moedaCurta(soma(esc.inadimplencia))}) ·{' '}
                <VarPct v={variacaoPct(esc.receitaBrutaAno, esc.receitaBaseAno)} /> sobre a recebida em 2026
              </>
            }
          />
          <PlanKpi
            rotulo="Margem de contribuição 2027"
            valor={moedaCurta(esc.margemAno)}
            sub={
              <>
                {pct(esc.margemPct)} da líquida · 2026: {moedaCurta(margemDre26)} ({pct(liquidaDre26 > 0 ? (margemDre26 / liquidaDre26) * 100 : null)})
              </>
            }
          />
          <PlanKpi
            rotulo="EBITDA 2027 (Resultado Operacional de Caixa)"
            valor={moedaCurta(esc.resultadoOperacionalAno)}
            tom={esc.resultadoOperacionalAno >= 0 ? 'bom' : 'ruim'}
            sub={
              <>
                2026: {moedaCurta(operacional26)} · <VarPct v={variacaoPct(esc.resultadoOperacionalAno, operacional26)} />
              </>
            }
          />
          <PlanKpi
            rotulo="Geração de Caixa Líquida 2027"
            valor={moedaCurta(esc.geracaoCaixaAno)}
            tom={esc.geracaoCaixaAno >= 0 ? 'bom' : 'ruim'}
            sub={
              <>
                2026: {moedaCurta(geracao26)} · <VarPct v={variacaoPct(esc.geracaoCaixaAno, geracao26)} />
              </>
            }
          />
        </div>

        <ResultadoCaixaPlan
          titulo="DRE 2027 do escritório (resultado de caixa)"
          subtitulo="Na ordem das planilhas do DL, com as mesmas linhas de Receita › Custos. 2026 = realizado + projeção; 2027 = premissas do cenário."
          tela="Metas 2027"
          fenixChave="planejamento.simulador.caixa"
          anterior={{ rotulo: '2026', caixa: base2026.caixa }}
          atual={{ rotulo: '2027', caixa: esc.caixa }}
          mensal={{ ano: 2027, caixa: esc.caixa }}
          regras={regrasCaixa}
          rodape={regrasCaixa.join(' ')}
          centros={centrosDre}
        />

        <Secao titulo="Margem de contribuição 2027 por área" subtitulo="Na ordem do DRE do DL: receita projetada − inadimplência = receita bruta; − impostos − comissões = receita líquida; − pessoas − demais despesas − Controladoria = margem. Margem % sobre a receita líquida.">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1240px] text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="px-2 py-1.5 text-left font-medium">Área</th>
                  <th className="px-2 py-1.5 text-right font-medium">Receita projetada</th>
                  <th className="px-2 py-1.5 text-right font-medium">Inadimplência</th>
                  <th className="px-2 py-1.5 text-right font-medium">Receita bruta</th>
                  <th className="px-2 py-1.5 text-right font-medium">Impostos</th>
                  <th className="px-2 py-1.5 text-right font-medium">Comissões</th>
                  <th className="px-2 py-1.5 text-right font-medium">Receita líquida</th>
                  <th className="px-2 py-1.5 text-right font-medium">Pessoas</th>
                  <th className="px-2 py-1.5 text-right font-medium">Demais</th>
                  <th className="px-2 py-1.5 text-right font-medium">Controladoria</th>
                  <th className="px-2 py-1.5 text-right font-medium">Margem 2027</th>
                  <th className="px-2 py-1.5 text-right font-medium">Margem %</th>
                  <th className="px-2 py-1.5 text-right font-medium">Margem 2026</th>
                </tr>
              </thead>
              <tbody>
                {AREAS_2027.map((a) => {
                  const ra = resultado.areas[a.key]
                  const m26 = totaisArea(base2026.areas[a.key])
                  return (
                    <tr key={a.key} className="border-b border-slate-100">
                      <td className="px-2 py-1.5 text-slate-800">{a.nome}</td>
                      <td className="px-2 py-1.5 text-right">
                        <CelulaMeta area={a.key} p={premissas.areas[a.key]} e={e} r={resultado} />
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{moeda(soma(ra.inadimplencia))}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{moeda(ra.receitaBrutaAno)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{moeda(soma(ra.impostos))}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{moeda(soma(ra.comissoes))}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{moeda(ra.receitaBrutaAno - soma(ra.impostos) - soma(ra.comissoes))}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{moeda(soma(ra.pessoas))}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{moeda(soma(ra.demais))}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{moeda(soma(ra.controladoria))}</td>
                      <td className={cn('px-2 py-1.5 text-right font-semibold tabular-nums', ra.margemAno < 0 && 'text-red-700')}>{moeda(ra.margemAno)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{pct(ra.margemPct)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-slate-500">
                        {moeda(m26.margem)} <span className="text-[10px]">({pct(m26.margemPct)})</span>
                      </td>
                    </tr>
                  )
                })}
                <tr className="bg-slate-50 font-semibold">
                  <td className="px-2 py-1.5">Total das áreas</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(esc.receitaAno)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(soma(esc.inadimplencia))}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(esc.receitaBrutaAno)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(soma(esc.impostos))}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(soma(esc.comissoes))}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(esc.receitaBrutaAno - soma(esc.impostos) - soma(esc.comissoes))}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(soma(esc.pessoas))}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(soma(esc.demais))}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(soma(esc.controladoria))}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(esc.margemAno)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{pct(esc.margemPct)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-slate-500">{moeda(t26.margem)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Secao>

        <Secao titulo={`Margem de contribuição 2027 mês a mês — ${selRes === 'escritorio' ? 'Escritório' : areaNome(selRes)}`}>
          <div className="mb-3">
            <AreaChips value={selRes} onChange={setSelRes} areas={AREAS_2027.map((a) => ({ key: a.key, nome: a.nome }))} />
          </div>
          <TabelaMeses ano={2027} linhas={linhasRes} />
        </Secao>
      </Etapa>
    </div>
  )
}
