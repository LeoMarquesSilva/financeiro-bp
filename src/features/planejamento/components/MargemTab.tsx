import { useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { useFenixAlvo } from '@/shared/fenix/useFenix'
import { AREAS_PLANEJAMENTO, MESES_ABREV, areaNome, rotuloMesesProjetados, soma, type AreaKey } from '../utils/areasPlanejamento'
import { margemArea, somarAreas, totaisArea, type BaseAno, type BaseArea, type TotaisArea } from '../utils/planejamentoBase'
import { fenixMargem } from '../fenix/planejamentoFenix'
import type { PlanPagamentos } from '../hooks/usePlanejamento'
import { AreaChips, Aviso, Secao, TabelaMeses, VarPct, moeda, pct } from './PlanUi'
import { ResultadoCaixaPlan, type CentrosDaTabela } from './ResultadoCaixaPlan'
import { centrosRealizados } from '../utils/planejamentoCentroCusto'

/** Colunas de cada ano, na ordem do DRE. */
const COLUNAS = ['Receita bruta', 'Impostos', 'Comissões', 'Desp. operacionais', 'Controladoria', 'Margem', 'Margem %']

type Props = { base2025: BaseAno; base2026: BaseAno; ultimoMesFechado: number }

function areaDe(base: BaseAno, sel: string): BaseArea {
  return sel === 'escritorio' ? somarAreas(base) : base.areas[sel as AreaKey]
}

function CelulaMargem({ t, rotulo, area, ano, impostoEstimado, avisos }: {
  t: TotaisArea
  rotulo: string
  area: string
  ano: number
  impostoEstimado: boolean
  avisos: string[]
}) {
  const id = useFenixAlvo(`planejamento.margem.${ano}.${area}`, () =>
    fenixMargem({ titulo: `Margem de contribuição ${rotulo} — ${area}`, areaNome: area, ano, periodo: rotulo, t, impostoEstimado, avisos }),
  )
  return (
    <span data-fenix={id} className={cn('tabular-nums', t.margem < 0 && 'text-red-700')}>
      {moeda(t.margem)}
    </span>
  )
}

export function MargemTab({ base2025, base2026, ultimoMesFechado }: Props) {
  const [sel, setSel] = useState('escritorio')
  const [anoMes, setAnoMes] = useState<2025 | 2026>(2026)
  const nomeSel = sel === 'escritorio' ? 'Escritório (áreas)' : areaNome(sel)
  const rotuloFechado = (MESES_ABREV[ultimoMesFechado - 1] ?? '').toLowerCase()
  const projetados = rotuloMesesProjetados(ultimoMesFechado)

  const reclass2025 = soma(somarAreas(base2025).reclassificado)
  const semMatch2025 = soma(base2025.pessoasSemMatch)
  const herdados2025 = [...new Set(base2025.origemControladoria.filter((o) => o.startsWith('herdado')))]
  const herdados2026 = base2026.origemControladoria
    .map((o, i) => (o.startsWith('herdado') && i + 1 <= ultimoMesFechado ? `${MESES_ABREV[i]} (${o.replace('herdado ', 'usa ')})` : null))
    .filter(Boolean)

  const avisos2025 = [
    'Imposto de 2025 estimado: o VIOS não tem número de NF em 2025 (99% dos títulos com "N/A"), então aplica-se a taxa efetiva de 2026 da área (imposto ÷ receita).',
    `Folha e custos de pessoas de 2025 lançados em Facilities foram para a área de cada pessoa (${moeda(reclass2025)}), pelo departamento da folha de 2026 ou pelo cadastro de RH.`,
    ...(herdados2025.length ? [`Rateio da Controladoria em 2025: não existe Fechamento Legal Ops; ${herdados2025.join(', ')}.`] : []),
  ]
  const avisos2026 = [
    ...(projetados
      ? [`Projetado em ${projetados}/26: receita pela Melhor Estimativa, imposto pela taxa efetiva do ano e despesas repetindo ${rotuloFechado}/26.`]
      : []),
    ...(herdados2026.length ? [`Rateio da Controladoria herdado em: ${herdados2026.join(', ')}.`] : []),
  ]

  const linhas = useMemo(
    () =>
      [...AREAS_PLANEJAMENTO.map((a) => ({ key: a.key as string, nome: a.nome })), { key: 'escritorio', nome: 'Total das áreas' }].map((a) => ({
        ...a,
        t25: totaisArea(areaDe(base2025, a.key)),
        t26: totaisArea(areaDe(base2026, a.key)),
      })),
    [base2025, base2026],
  )

  const centrosDre = useMemo<CentrosDaTabela>(() => {
    const abrir = (base: BaseAno, t: PlanPagamentos) => centrosRealizados(base, t.pagamentos, t.contasPessoas)
    return {
      anos: [base2025.ano, base2026.ano],
      simulado: false,
      montar: (titulos) => ({ anterior: abrir(base2025, titulos[base2025.ano]), atual: abrir(base2026, titulos[base2026.ano]) }),
    }
  }, [base2025, base2026])

  const baseMes = anoMes === 2025 ? base2025 : base2026
  const a = areaDe(baseMes, sel)
  const margem = margemArea(a)
  const liquida = a.receita.map((r, i) => r - a.impostos[i] - a.comissoes[i])
  const seletorAno = (
    <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
      {([2025, 2026] as const).map((y) => (
        <button
          key={y}
          type="button"
          onClick={() => setAnoMes(y)}
          className={cn('rounded-md px-3 py-1 text-xs font-medium', anoMes === y ? 'bg-indigo-600 text-white' : 'text-slate-600')}
        >
          {y}
        </button>
      ))}
    </div>
  )
  const ajuste2025 = base2025.ajusteReceita ? soma(base2025.ajusteReceita.total) : 0
  const regrasCaixa = [
    ...(projetados
      ? [
          `Projetado em ${projetados}/26: receita pela Melhor Estimativa, despesas repetindo ${rotuloFechado}/26, impostos pela proporção paga no ano e saídas fora do OPEX pela média de jan–${rotuloFechado}.`,
        ]
      : []),
    ...(ajuste2025
      ? [`A receita de 2025 aqui é a do VIOS, igual à do resultado real: não inclui ${moeda(ajuste2025)} do ajuste do controle financeiro.`]
      : []),
    'Os impostos do DRE são os pagos no mês; os da margem por área são calculados sobre a receita. Por isso a margem do DRE não é igual à soma das áreas.',
    'IRPJ e CSLL de 2025 e 2026 estão dentro do DAS (Simples), na linha de impostos e taxas.',
  ]

  return (
    <div className="space-y-4">
      <Aviso tom="azul">
        Na ordem do DRE do DL: receita bruta − impostos − comissões = receita líquida; receita líquida − despesas operacionais da área (pessoas e
        demais) − Controladoria (rateio) = margem de contribuição. Margem % = margem ÷ receita líquida. As despesas indiretas, o pró-labore dos sócios,
        o EBITDA e a distribuição de lucros aparecem no DRE do escritório, no fim desta aba.
      </Aviso>
      {base2025.ajusteReceita && (
        <Aviso>
          Receita 2025 provisória: inclui {moeda(soma(base2025.ajusteReceita.total))} do controle financeiro que ainda não está no VIOS
          (detalhe na aba Receita). O imposto de 2025 é estimado sobre a receita ajustada.
        </Aviso>
      )}

      <Secao titulo="Margem de contribuição por área — 2025 × 2026" subtitulo={`2026 = realizado até ${rotuloFechado}${projetados ? ` + projeção de ${projetados}` : ''}.`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1320px] text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th rowSpan={2} className="px-2 py-1.5 text-left font-medium">
                  Área
                </th>
                <th colSpan={COLUNAS.length} className="border-l border-slate-100 px-2 py-1 text-center font-medium">
                  2025
                </th>
                <th colSpan={COLUNAS.length} className="border-l border-slate-100 px-2 py-1 text-center font-medium">
                  2026 (com projeção)
                </th>
                <th rowSpan={2} className="border-l border-slate-100 px-2 py-1.5 text-right font-medium">
                  Var. margem
                </th>
              </tr>
              <tr>
                {[...COLUNAS, ...COLUNAS].map((h, i) => (
                  <th key={i} className={cn('px-2 py-1 text-right font-medium', i % COLUNAS.length === 0 && 'border-l border-slate-100')}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {linhas.map((l) => (
                <tr key={l.key} className={cn('border-b border-slate-100', l.key === 'escritorio' && 'bg-slate-50 font-semibold')}>
                  <td className="px-2 py-1.5 text-slate-800">{l.nome}</td>
                  <td className="border-l border-slate-100 px-2 py-1.5 text-right tabular-nums">{moeda(l.t25.receita)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(l.t25.impostos)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(l.t25.comissoes)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(l.t25.operacionais)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(l.t25.controladoria)}</td>
                  <td className="px-2 py-1.5 text-right">
                    <CelulaMargem t={l.t25} rotulo="2025" area={l.nome} ano={2025} impostoEstimado avisos={avisos2025} />
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{pct(l.t25.margemPct)}</td>
                  <td className="border-l border-slate-100 px-2 py-1.5 text-right tabular-nums">{moeda(l.t26.receita)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(l.t26.impostos)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(l.t26.comissoes)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(l.t26.operacionais)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{moeda(l.t26.controladoria)}</td>
                  <td className="px-2 py-1.5 text-right">
                    <CelulaMargem t={l.t26} rotulo="2026 (com projeção)" area={l.nome} ano={2026} impostoEstimado={false} avisos={avisos2026} />
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{pct(l.t26.margemPct)}</td>
                  <td className="border-l border-slate-100 px-2 py-1.5 text-right">
                    {l.t25.receita <= 0 ? (
                      <span className="text-slate-400">nova em 2026</span>
                    ) : (
                      <VarPct v={l.t25.margem ? ((l.t26.margem - l.t25.margem) / Math.abs(l.t25.margem)) * 100 : null} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-slate-500">“Desp. operacionais” = pessoas + demais despesas da área. Clique no valor da margem com o Fênix para ver a conta.</p>
      </Secao>

      <div className="space-y-2">
        <Aviso>
          <strong>2025:</strong> {avisos2025.join(' ')}
          {semMatch2025 > 0 && (
            <>
              {' '}
              Custos de pessoas sem nome de colaborador (encargos, guias) continuam na estrutura: {moeda(semMatch2025)}.
            </>
          )}
        </Aviso>
        <Aviso>
          <strong>2026:</strong> {avisos2026.join(' ')}
        </Aviso>
      </div>

      <Secao
        titulo={`Demonstrativo mês a mês — ${nomeSel}`}
        acoes={seletorAno}
      >
        <div className="mb-3">
          <AreaChips value={sel} onChange={setSel} />
        </div>
        <TabelaMeses
          ano={anoMes}
          linhas={[
            { rotulo: 'Receita bruta', valores: a.receita, projetado: baseMes.projetado },
            { rotulo: anoMes === 2025 ? '(−) Impostos (estimados)' : '(−) Impostos', valores: a.impostos, projetado: baseMes.projetado },
            { rotulo: '(−) Comissões', valores: a.comissoes, projetado: baseMes.projetado },
            { rotulo: '(=) Receita líquida', valores: liquida, destaque: true, projetado: baseMes.projetado },
            { rotulo: '(−) Pessoas da área', valores: a.pessoas, projetado: baseMes.projetado },
            ...(anoMes === 2025 ? [{ rotulo: 'reclassificado de Facilities', valores: a.reclassificado, sub: true }] : []),
            { rotulo: '(−) Demais despesas da área', valores: a.demais, projetado: baseMes.projetado },
            { rotulo: '(−) Controladoria (rateio)', valores: a.controladoria, projetado: baseMes.projetado },
            { rotulo: '(=) Margem de contribuição', valores: margem, destaque: true, projetado: baseMes.projetado },
            {
              rotulo: 'Margem %',
              valores: margem.map((m, i) => (liquida[i] > 0 ? (m / liquida[i]) * 100 : null)),
              formato: 'pct',
              total: totaisArea(a).margemPct,
            },
          ]}
        />
      </Secao>

      <ResultadoCaixaPlan
        titulo="DRE do escritório (resultado de caixa)"
        subtitulo="Na ordem das planilhas do DL, com as mesmas linhas de Receita › Custos. Aqui entram as despesas indiretas e o pró-labore dos sócios."
        tela="Margem de contribuição"
        fenixChave="planejamento.margem.caixa"
        anterior={{ rotulo: '2025', caixa: base2025.caixa }}
        atual={{ rotulo: projetados ? '2026 (com projeção)' : '2026', caixa: base2026.caixa }}
        mensal={{ ano: anoMes, caixa: baseMes.caixa, projetado: baseMes.projetado }}
        centros={centrosDre}
        acoes={seletorAno}
        regras={regrasCaixa}
        rodape={regrasCaixa.join(' ')}
      />
    </div>
  )
}
