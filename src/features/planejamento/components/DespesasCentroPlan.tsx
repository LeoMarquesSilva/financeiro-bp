import { useMemo, useState } from 'react'
import { Plus, RotateCcw, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { MESES_ABREV, soma, variacaoPct } from '../utils/areasPlanejamento'
import type { BaseAno } from '../utils/planejamentoBase'
import { totalLinhaCaixa } from '../utils/planejamentoCaixa'
import type { PremissasEscritorio, ResultadoSimulacao } from '../utils/planejamentoCalc'
import { REGRAS_DESPESA, despesasPorCentro, type DefinicaoDespesa, type LinhaDespesa, type RegraDespesa } from '../utils/planejamentoDespesas'
import { TERMO_MINIMO, contaCurta, limparTermos, naoRecorrentes } from '../utils/planejamentoTitulos'
import { NumInput } from './NumInput'
import { AreaChips, Aviso, Secao, VarPct, moeda, moedaCurta, pct, type Recolher } from './PlanUi'
import { SeletorMes } from './SimuladorPessoas'

const mesCurto = (m: number) => (MESES_ABREV[m - 1] ?? '').toLowerCase()
const TODOS = 'todos'

/** Textos que tiram títulos de 2026 da base de 2027, com a lista do que saiu. */
function NaoRepete({ base, termos, mesBase, onChange }: { base: BaseAno; termos: string[]; mesBase: number; onChange: (t: string[]) => void }) {
  const [novo, setNovo] = useState('')
  const [aberto, setAberto] = useState(false)
  const titulos = useMemo(() => naoRecorrentes((base.titulos ?? []).filter((t) => t.mes <= mesBase), termos), [base.titulos, termos, mesBase])
  const curto = novo.trim().length > 0 && novo.trim().length < TERMO_MINIMO
  const incluir = () => {
    const lista = limparTermos([...termos, novo])
    if (lista.length > termos.length) onChange(lista)
    if (!curto) setNovo('')
  }
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3">
      <p className="text-xs font-semibold text-slate-800">Despesas que não se repetem em 2027</p>
      <p className="mt-0.5 text-[11px] text-slate-500">Título de 2026 com um destes textos na descrição sai da base de 2027. Continua no resultado de 2026.</p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {termos.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-white px-2 py-0.5 text-xs text-slate-700">
            {t}
            <button
              type="button"
              onClick={() => onChange(termos.filter((x) => x !== t))}
              className="rounded-full text-slate-400 hover:text-red-600"
              aria-label={`Voltar a projetar despesas com “${t}”`}
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          </span>
        ))}
        <input
          value={novo}
          onChange={(ev) => setNovo(ev.target.value)}
          onKeyDown={(ev) => ev.key === 'Enter' && incluir()}
          placeholder="texto da descrição"
          className="h-7 w-44 rounded-md border border-amber-300 bg-amber-50 px-1.5 text-xs"
          aria-label="Texto da descrição da despesa que não se repete"
        />
        <button
          type="button"
          onClick={incluir}
          disabled={!novo.trim() || curto}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:border-indigo-300 disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden /> Incluir
        </button>
      </div>
      {curto && <p className="mt-1 text-[11px] text-amber-800">Use pelo menos {TERMO_MINIMO} letras.</p>}
      <button type="button" onClick={() => setAberto(!aberto)} aria-expanded={aberto} className="mt-2 text-[11px] font-medium text-indigo-700 hover:underline">
        {titulos.length} {titulos.length === 1 ? 'título' : 'títulos'} fora de 2027: {moeda(soma(titulos.map((t) => t.valor)))} {aberto ? '(ocultar)' : '(ver)'}
      </button>
      {aberto && (
        <ul className="mt-1 max-h-44 space-y-0.5 overflow-y-auto text-[11px] text-slate-600">
          {titulos.map((t, i) => (
            <li key={i} className="flex justify-between gap-3">
              <span className="min-w-0 truncate" title={t.descricao}>
                {mesCurto(t.mes)}/26 · {t.centro} · {t.descricao}
              </span>
              <span className="shrink-0 tabular-nums">{moeda(t.valor)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function CelulaConta({ l, mesBase }: { l: LinhaDespesa; mesBase: number }) {
  return (
    <td className="px-2 py-1 text-slate-800">
      <span className="text-[10px] text-slate-400">{contaCurta(l.conta)}</span> {l.nome}
      {l.fora > 0 && (
        <span className="block text-[10px] text-amber-800">
          {moeda(l.fora)} de jan a {mesCurto(mesBase)} não se repete
        </span>
      )}
    </td>
  )
}

/**
 * Despesas de 2027 por centro de custo e conta: a mesma leitura da planilha de orçamento (uma aba por centro),
 * com a regra de cada conta editável no cenário.
 */
export function DespesasCentroPlan({
  base2026,
  resultado,
  escritorio: e,
  ultimoMesFechado,
  onEscritorio,
  recolher,
}: {
  base2026: BaseAno
  resultado: ResultadoSimulacao
  escritorio: PremissasEscritorio
  ultimoMesFechado: number
  onEscritorio: (mudanca: Partial<PremissasEscritorio>) => void
  recolher?: Recolher
}) {
  const [sel, setSel] = useState(TODOS)
  const { despesas } = resultado
  const centros = useMemo(() => despesasPorCentro(despesas), [despesas])
  const mesBase = despesas.mesBase
  const periodo = `jan–${mesCurto(mesBase)}/26`
  const centro = centros.find((c) => c.centro === sel) ?? null
  const trocadas = Object.keys(e.regrasDespesas).length

  const definir = (id: string, d: DefinicaoDespesa | null) => {
    const regrasDespesas = { ...e.regrasDespesas }
    if (d) regrasDespesas[id] = d
    else delete regrasDespesas[id]
    onEscritorio({ regrasDespesas })
  }
  const trocarRegra = (l: LinhaDespesa, regra: RegraDespesa) => {
    if (regra === l.planilha.regra && regra !== 'valor') definir(l.id, null)
    else definir(l.id, { regra, valorAno: regra === 'valor' ? Math.round(soma(l.serie) * 100) / 100 : null })
  }

  const contas27 = soma(centros.map((c) => c.ano))
  const bonusAreas = soma(Object.values(resultado.areas).map((a) => a.bonus.ano))
  const bonus27 = bonusAreas + resultado.escritorio.bonusFora.controladoria + resultado.escritorio.bonusFora.estrutura
  const contratacoes27 = soma(Object.values(resultado.areas).map((a) => soma(a.contratacoes)))
  const totalDre = totalLinhaCaixa(resultado.escritorio.caixa, 'operacionais') + totalLinhaCaixa(resultado.escritorio.caixa, 'controladoria') + totalLinhaCaixa(resultado.escritorio.caixa, 'indiretas')
  const ajustes27 = totalDre - contas27 - bonus27 - contratacoes27
  const linhaResumo = (rotulo: string, valor: number, dica?: string) =>
    Math.abs(valor) >= 0.005 && (
      <tr className="border-b border-slate-100 text-slate-600" title={dica}>
        <td className="px-2 py-1.5">{rotulo}</td>
        <td colSpan={3} />
        <td className="px-2 py-1.5 text-right tabular-nums">{moeda(valor / 12)}</td>
        <td className="px-2 py-1.5 text-right tabular-nums">{moeda(valor)}</td>
        <td />
      </tr>
    )

  return (
    <Secao
      titulo="Despesas 2027 por centro de custo e conta"
      recolher={recolher}
      resumo={
        <>
          Mês-base {mesCurto(mesBase)}/26 · inflação de {pct(e.inflacaoPct)} · folha das áreas {pct(e.reajustePct)} e das indiretas {pct(e.reajusteIndiretasPct)}
          {trocadas > 0 ? ` · ${trocadas} ${trocadas === 1 ? 'regra trocada' : 'regras trocadas'}` : ''} · total 2027: <strong className="text-slate-700">{moedaCurta(totalDre)}</strong>
          {!despesas.porConta && <span className="text-amber-700"> · sem os títulos do VIOS (repete 2026)</span>}
        </>
      }
      subtitulo="Mesmas regras da planilha de orçamento de 2027 (BASE CP ORÇTO_2027), aplicadas aos títulos pagos no VIOS. O que foi em 2026 e como fica em 2027, conta por conta; a regra de cada uma pode ser trocada aqui."
    >
      {!despesas.porConta && (
        <div className="mb-3">
          <Aviso>Não foi possível ler os títulos do VIOS: cada bloco repete 2026 com o reajuste, sem abrir por conta e sem tirar as despesas pontuais. Clique em Atualizar.</Aviso>
        </div>
      )}
      <div className="mb-4 grid gap-3 lg:grid-cols-2">
        <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3">
          <p className="text-xs font-semibold text-slate-800">Mês-base e reajustes</p>
          <div className="mt-2 grid gap-2 text-xs text-slate-600 sm:grid-cols-2">
            <label className="flex items-center justify-between gap-2">
              Mês-base (2026)
              <SeletorMes value={e.mesBase} onChange={(m) => onEscritorio({ mesBase: m })} ariaLabel="Mês-base das despesas" />
            </label>
            <label className="flex items-center justify-between gap-2">
              Inflação das despesas
              <NumInput value={e.inflacaoPct} onChange={(v) => onEscritorio({ inflacaoPct: v })} sufixo="%" className="w-20" ariaLabel="Inflação das despesas" />
            </label>
            <label className="flex items-center justify-between gap-2">
              Folha das áreas e Controladoria
              <NumInput value={e.reajustePct} onChange={(v) => onEscritorio({ reajustePct: v })} sufixo="%" className="w-20" ariaLabel="Reajuste da folha das áreas e da Controladoria" />
            </label>
            <label className="flex items-center justify-between gap-2">
              Folha das indiretas (dissídio)
              <NumInput value={e.reajusteIndiretasPct} onChange={(v) => onEscritorio({ reajusteIndiretasPct: v })} sufixo="%" className="w-20" ariaLabel="Reajuste da folha das despesas indiretas" />
            </label>
          </div>
          <p className="mt-2 text-[11px] text-slate-500">
            A média vai de janeiro a {mesCurto(mesBase)}/26 e a folha é a paga em {mesCurto(mesBase)}/26.
            {e.mesBase > ultimoMesFechado && ` ${MESES_ABREV[e.mesBase - 1]} ainda não fechou: a conta usa ${mesCurto(mesBase)}.`} Folha reajustada a partir de{' '}
            {mesCurto(e.mesReajuste)}/27; aluguel, a partir de julho.
          </p>
        </div>
        <NaoRepete base={base2026} termos={e.naoRecorrentes} mesBase={mesBase} onChange={(naoRecorrentes) => onEscritorio({ naoRecorrentes })} />
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <AreaChips
          value={centro ? sel : TODOS}
          onChange={setSel}
          incluirEscritorio={false}
          areas={[{ key: TODOS, nome: 'Todos' }, ...centros.map((c) => ({ key: c.centro, nome: c.centro }))]}
        />
        {trocadas > 0 && (
          <button type="button" onClick={() => onEscritorio({ regrasDespesas: {} })} className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 hover:underline">
            <RotateCcw className="h-3 w-3" aria-hidden /> Voltar {trocadas === 1 ? 'a conta trocada' : `as ${trocadas} contas trocadas`} para a regra da planilha
          </button>
        )}
      </div>

      {centro == null ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="px-2 py-1.5 text-left font-medium">Centro de custo</th>
                <th className="px-2 py-1.5 text-right font-medium">Pago {periodo}</th>
                <th className="px-2 py-1.5 text-right font-medium">Não se repete</th>
                <th className="px-2 py-1.5 text-right font-medium" title="Pago no período, sem o que não se repete, dividido pelos meses.">Média mensal 2026</th>
                <th className="px-2 py-1.5 text-right font-medium">Média mensal 2027</th>
                <th className="px-2 py-1.5 text-right font-medium">2027 (ano)</th>
                <th className="px-2 py-1.5 text-right font-medium">Var. mensal</th>
              </tr>
            </thead>
            <tbody>
              {centros.map((c) => {
                const media26 = (c.pago - c.fora) / mesBase
                return (
                  <tr key={c.centro} className="border-b border-slate-100">
                    <td className="px-2 py-1.5">
                      <button type="button" onClick={() => setSel(c.centro)} className="text-left font-medium text-indigo-700 hover:underline">
                        {c.centro}
                      </button>
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{moeda(c.pago)}</td>
                    <td className={cn('px-2 py-1.5 text-right tabular-nums', c.fora === 0 && 'text-slate-400')}>{moeda(c.fora)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{moeda(media26)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{moeda(c.ano / 12)}</td>
                    <td className="px-2 py-1.5 text-right font-semibold tabular-nums text-slate-900">{moeda(c.ano)}</td>
                    <td className="px-2 py-1.5 text-right">
                      <VarPct v={variacaoPct(c.ano / 12, media26)} />
                    </td>
                  </tr>
                )
              })}
              {linhaResumo('Bônus (premissa de pessoas)', bonus27)}
              {linhaResumo('Contratações novas', contratacoes27)}
              {linhaResumo('Ajustes em % do cenário', ajustes27, 'Ajustes na equipe atual, demais despesas, Controladoria, despesas indiretas e sócios')}
              <tr className="bg-slate-50 font-semibold">
                <td className="px-2 py-1.5">Total no DRE, sem impostos e comissões</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{moeda(soma(centros.map((c) => c.pago)))}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{moeda(soma(centros.map((c) => c.fora)))}</td>
                <td />
                <td className="px-2 py-1.5 text-right tabular-nums">{moeda(totalDre / 12)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{moeda(totalDre)}</td>
                <td />
              </tr>
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-slate-500">
            O pago em 2026 não inclui o bônus, que tem premissa própria, nem a Conta Corrente Clientes, que é conta de compensação. Clique no centro de custo para ver as contas.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="px-2 py-1.5 text-left font-medium">Conta</th>
                <th className="px-2 py-1.5 text-right font-medium">Pago {periodo}</th>
                <th className="px-2 py-1.5 text-right font-medium">{mesCurto(mesBase)}/26</th>
                <th className="px-2 py-1.5 text-left font-medium">Regra de 2027</th>
                <th className="px-2 py-1.5 text-right font-medium">Reajuste</th>
                <th className="px-2 py-1.5 text-right font-medium">2027 (mês)</th>
                <th className="px-2 py-1.5 text-right font-medium">2027 (ano)</th>
              </tr>
            </thead>
            <tbody>
              {centro.linhas.map((l) => {
                const ano = soma(l.serie)
                return (
                  <tr key={`${l.bloco}|${l.id}`} className={cn('border-b border-slate-100', l.regra === 'nao' && 'text-slate-400')}>
                    <CelulaConta l={l} mesBase={mesBase} />
                    <td className="px-2 py-1 text-right tabular-nums">{moeda(l.pago)}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{moeda(l.referencia)}</td>
                    <td className="px-2 py-1">
                      {despesas.porConta ? (
                        <span className="flex items-center gap-1">
                          <select
                            value={l.regra}
                            onChange={(ev) => trocarRegra(l, ev.target.value as RegraDespesa)}
                            className="h-7 rounded-md border border-amber-300 bg-amber-50 px-1 text-xs text-slate-800"
                            aria-label={`Regra de 2027 de ${l.nome}`}
                          >
                            {Object.entries(REGRAS_DESPESA).map(([k, rotulo]) => (
                              <option key={k} value={k}>
                                {rotulo}
                              </option>
                            ))}
                          </select>
                          {l.alterada && (
                            <button
                              type="button"
                              onClick={() => definir(l.id, null)}
                              className="rounded p-1 text-indigo-700 hover:bg-indigo-50"
                              title={`Voltar para a regra da planilha: ${REGRAS_DESPESA[l.planilha.regra]}`}
                              aria-label={`Voltar ${l.nome} para a regra da planilha`}
                            >
                              <RotateCcw className="h-3 w-3" aria-hidden />
                            </button>
                          )}
                        </span>
                      ) : (
                        REGRAS_DESPESA[l.regra]
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1 text-right tabular-nums">{l.reajustePct ? `${pct(l.reajustePct)}${l.mesReajuste > 1 ? ` de ${mesCurto(l.mesReajuste)}` : ''}` : '—'}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{moeda(ano / 12)}</td>
                    <td className="px-2 py-1 text-right">
                      {despesas.porConta ? (
                        <NumInput
                          value={Math.round(ano * 100) / 100}
                          onChange={(v) => definir(l.id, { regra: 'valor', valorAno: v })}
                          moeda
                          vazioMantem
                          min={0}
                          className="w-32"
                          ariaLabel={`Valor de 2027 de ${l.nome}`}
                        />
                      ) : (
                        <span className="tabular-nums">{moeda(ano)}</span>
                      )}
                    </td>
                  </tr>
                )
              })}
              <tr className="bg-slate-50 font-semibold">
                <td className="px-2 py-1.5">Total {centro.centro}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{moeda(centro.pago)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{moeda(soma(centro.linhas.map((l) => l.referencia)))}</td>
                <td colSpan={2} />
                <td className="px-2 py-1.5 text-right tabular-nums">{moeda(centro.ano / 12)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{moeda(centro.ano)}</td>
              </tr>
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-slate-500">
            Digite o valor do ano para fixar uma conta. Comissões, impostos e bônus têm premissa própria. Os ajustes em % do cenário entram depois, no DRE.
          </p>
        </div>
      )}
    </Secao>
  )
}
