import type { ReactNode } from 'react'
import { Plus, Trash2, Users } from 'lucide-react'
import { cn } from '@/lib/utils'
import { AREAS_2027, MESES_ABREV, soma, variacaoPct, type AreaKey } from '../utils/areasPlanejamento'
import { novaContratacao, type Contratacao, type PremissaArea, type PremissasEscritorio, type ResultadoSimulacao } from '../utils/planejamentoCalc'
import { headcountAtual } from '../utils/planejamentoBase'
import { bonusEmbutido2026, type FolhaBonus } from '../utils/planejamentoBonus'
import type { PlanPessoasRow } from '../types'
import { NumInput } from './NumInput'
import { Secao, VarPct, moeda, moedaCurta, pct, type Recolher } from './PlanUi'

const MESES_OPC = MESES_ABREV.map((m, i) => ({ v: i + 1, l: m }))

export function SeletorMes({ value, onChange, ariaLabel, prefixo = '' }: { value: number; onChange: (m: number) => void; ariaLabel: string; prefixo?: string }) {
  return (
    <select
      value={value}
      onChange={(ev) => onChange(Number(ev.target.value))}
      className="h-7 rounded-md border border-amber-300 bg-amber-50 px-1 text-xs"
      aria-label={ariaLabel}
    >
      {MESES_OPC.map((m) => (
        <option key={m.v} value={m.v}>
          {prefixo}
          {m.l}
        </option>
      ))}
    </select>
  )
}

function Linha({ rotulo, valor, sinal, forte, children }: { rotulo: ReactNode; valor: number; sinal?: '+' | '='; forte?: boolean; children?: ReactNode }) {
  return (
    <div className={cn('flex items-center justify-between gap-2 py-1 text-xs', forte && 'border-t border-slate-200 pt-1.5 font-semibold text-slate-900')}>
      <span className="flex min-w-0 items-center gap-1.5 text-slate-600">
        {sinal && <span className="w-3 shrink-0 text-center text-slate-400">{sinal}</span>}
        {rotulo}
        {children}
      </span>
      <span className={cn('shrink-0 tabular-nums', !forte && valor === 0 && 'text-slate-400')}>{moeda(valor)}</span>
    </div>
  )
}

function ContratacaoLinha({ c, onChange, onRemover, area }: { c: Contratacao; onChange: (c: Contratacao) => void; onRemover: () => void; area: string }) {
  return (
    <div className="space-y-1 rounded-md border border-slate-200 bg-white p-1.5">
      <div className="flex items-center gap-1.5">
        <NumInput value={c.qtd} onChange={(v) => onChange({ ...c, qtd: Math.max(0, Math.round(v)) })} casas={0} min={0} className="w-12" ariaLabel={`Quantidade ${area}`} />
        <span className="text-xs text-slate-400">×</span>
        <input
          value={c.descricao}
          onChange={(ev) => onChange({ ...c, descricao: ev.target.value })}
          placeholder="cargo (ex.: advogado pleno)"
          className="h-7 min-w-0 flex-1 rounded-md border border-amber-300 bg-amber-50 px-1.5 text-xs"
          aria-label={`Cargo ${area}`}
        />
        <button type="button" onClick={onRemover} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Remover contratação ${area}`}>
          <Trash2 className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
        <span>custo/mês por pessoa</span>
        <NumInput value={c.custoMensal} onChange={(v) => onChange({ ...c, custoMensal: v })} casas={0} min={0} className="w-24" ariaLabel={`Custo mensal por pessoa ${area}`} />
        <span>início</span>
        <SeletorMes value={c.mesInicio} onChange={(m) => onChange({ ...c, mesInicio: m })} ariaLabel={`Mês de início ${area}`} />
        <span className="ml-auto tabular-nums text-slate-600">= {moeda(c.qtd * c.custoMensal)}/mês</span>
      </div>
    </div>
  )
}

const OPCOES_BONUS = [1, 2, 3]

/** Premissa de bônus: quantos por ano e se os sócios de área entram na conta. */
function PremissaBonus({
  escritorio: e,
  resultado,
  folha,
  onEscritorio,
}: {
  escritorio: PremissasEscritorio
  resultado: ResultadoSimulacao
  folha: FolhaBonus | null
  onEscritorio: (mudanca: Partial<PremissasEscritorio>) => void
}) {
  const b = resultado.escritorio.bonus
  const emb = folha ? bonusEmbutido2026(folha, [...AREAS_2027.map((a) => a.key), 'operacoes_legais', 'estrutura']) : null
  const num = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })
  const botao = (ativo: boolean) =>
    cn(
      'h-7 rounded-md border px-2.5 text-xs font-medium transition-colors',
      ativo ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300',
    )
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3">
      <p className="text-xs font-semibold text-slate-800">Bônus por ano (1 bônus = 1 folha mensal)</p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
        <button type="button" aria-pressed={e.bonusPorAno == null} className={botao(e.bonusPorAno == null)} onClick={() => onEscritorio({ bonusPorAno: null })}>
          Como em 2026
        </button>
        {OPCOES_BONUS.map((v) => (
          <button key={v} type="button" aria-pressed={e.bonusPorAno === v} className={botao(e.bonusPorAno === v)} onClick={() => onEscritorio({ bonusPorAno: v })}>
            {v} bônus
          </button>
        ))}
        <label className="ml-1 flex items-center gap-1.5">
          outro:
          <NumInput value={e.bonusPorAno ?? Number.NaN} onChange={(v) => onEscritorio({ bonusPorAno: v })} vazioMantem min={0} className="w-14" ariaLabel="Número de bônus por ano dos colaboradores" />
        </label>
      </div>
      <div className="mt-2 flex min-h-7 flex-wrap items-center gap-2 text-xs text-slate-600">
        <label className={cn('flex items-center gap-1.5', e.bonusPorAno == null && 'opacity-50')}>
          <input
            type="checkbox"
            checked={e.bonusSocioArea}
            disabled={e.bonusPorAno == null}
            onChange={(ev) => onEscritorio({ bonusSocioArea: ev.target.checked })}
            className="h-3.5 w-3.5 accent-indigo-600"
          />
          Incluir os sócios de área
        </label>
        {e.bonusPorAno != null && e.bonusSocioArea && (
          <label className="flex items-center gap-1.5">
            com
            <NumInput value={e.bonusSocioAreaQtd} onChange={(v) => onEscritorio({ bonusSocioAreaQtd: v })} vazioMantem min={0} className="w-14" ariaLabel="Número de bônus por ano dos sócios de área" />
            bônus por ano
          </label>
        )}
      </div>
      {!folha ? (
        <p className="mt-2 text-[11px] font-medium text-amber-800">Não foi possível ler a folha do VIOS: o bônus não entra na conta até ela carregar.</p>
      ) : b == null ? (
        <p className="mt-2 text-[11px] text-slate-600">
          O custo de 2027 repete o bônus pago em 2026, com o reajuste: {moeda(emb?.pago ?? 0)}
          {emb?.equivalente != null && `, o equivalente a ${num(emb.equivalente)} bônus da folha de hoje`}. Escolha o nº de bônus para calcular o de 2027.
        </p>
      ) : (
        <p className="mt-2 text-[11px] text-slate-600">
          Bônus 2027: <strong className="tabular-nums text-slate-900">{moeda(b.total)}</strong> (colaboradores {moeda(b.colaboradores)}
          {e.bonusSocioArea ? `, sócios de área ${moeda(b.socios)}` : ''}) no lugar dos {moeda(emb?.pago ?? 0)} pagos em 2026. Inclui{' '}
          {moeda(b.controladoria)} na Controladoria e {moeda(b.estrutura)} nas despesas indiretas.
        </p>
      )}
      <p className="mt-1 text-[10px] text-slate-500">
        {folha ? `Folha de ${(MESES_ABREV[folha.mes - 1] ?? '').toLowerCase()}/26 no VIOS` : 'Folha do VIOS'} com o reajuste e os ajustes na equipe, dividida em 12 meses. Sócio de área = gestor cadastrado no DL. Contratações novas não entram: some o bônus no custo mensal delas.
      </p>
    </div>
  )
}

/**
 * Pessoas por área no simulador: custo 2026 → 2027 aberto em reajuste, ajustes na equipe atual e
 * contratações (uma linha por cargo), com o headcount de hoje e o de dez/27.
 */
export function SimuladorPessoas({
  resultado,
  escritorio,
  areas,
  pessoas2026,
  folha,
  ultimoMesFechado,
  onEscritorio,
  onArea,
  recolher,
}: {
  resultado: ResultadoSimulacao
  escritorio: PremissasEscritorio
  areas: Record<AreaKey, PremissaArea>
  pessoas2026: readonly PlanPessoasRow[] | undefined
  folha: FolhaBonus | null
  ultimoMesFechado: number
  onEscritorio: (mudanca: Partial<PremissasEscritorio>) => void
  onArea: (area: AreaKey, mudanca: Partial<PremissaArea>) => void
  recolher?: Recolher
}) {
  const mesReaj = (MESES_ABREV[escritorio.mesReajuste - 1] ?? '').toLowerCase()
  const rotuloHoje = (MESES_ABREV[ultimoMesFechado - 1] ?? '').toLowerCase()
  const linhas = AREAS_2027.map((a) => {
    const ra = resultado.areas[a.key]
    const hoje = headcountAtual(pessoas2026, a.key, ultimoMesFechado)
    const novos = ra.novasPessoas[11] ?? 0
    return { a, ra, hoje, novos, custo27: soma(ra.pessoas) }
  })
  const tot26 = soma(linhas.map((l) => l.ra.pontePessoas.base))
  const tot27 = soma(linhas.map((l) => l.custo27))
  const hojeTot = linhas.every((l) => l.hoje == null) ? null : soma(linhas.map((l) => l.hoje ?? 0))
  const novosTot = soma(linhas.map((l) => l.novos))

  return (
    <Secao
      titulo="Pessoas por área"
      recolher={recolher}
      resumo={
        <>
          Reajuste de {pct(escritorio.reajustePct)} a partir de {mesReaj}/27 · {escritorio.bonusPorAno} bônus por ano
          {escritorio.bonusSocioArea ? ` (sócios de área: ${escritorio.bonusSocioAreaQtd})` : ' (sem os sócios de área)'}
          {novosTot > 0 ? ` · ${novosTot} contratações` : ''} · custo 2027: <strong className="text-slate-700">{moedaCurta(tot27)}</strong>
        </>
      }
      subtitulo={
        <>
          Custo de pessoas 2027 = folha do mês-base, encargos e benefícios da área, por conta (regras da planilha de orçamento), com o reajuste, os ajustes na
          equipe atual, o bônus e as contratações novas.
        </>
      }
    >
      <div className="mb-4 grid gap-3 lg:grid-cols-2">
        <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3">
          <p className="text-xs font-semibold text-slate-800">Reajuste salarial (equipe atual das áreas e da Controladoria)</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <NumInput value={escritorio.reajustePct} onChange={(v) => onEscritorio({ reajustePct: v })} sufixo="%" className="w-24" ariaLabel="Reajuste salarial" />
            <SeletorMes value={escritorio.mesReajuste} onChange={(m) => onEscritorio({ mesReajuste: m })} ariaLabel="Mês do reajuste" prefixo="a partir de " />
            <span className="text-[11px] text-slate-500">Contratações novas não recebem o reajuste: informe o custo já no valor de 2027.</span>
          </div>
        </div>
        <PremissaBonus escritorio={escritorio} resultado={resultado} folha={folha} onEscritorio={onEscritorio} />
        <div className="grid grid-cols-3 gap-2 text-center lg:col-span-2">
          <div className="rounded-lg border border-slate-200 bg-white p-2">
            <p className="text-[10px] uppercase tracking-wide text-slate-500">Custo 2026</p>
            <p className="text-sm font-bold tabular-nums text-slate-900">{moedaCurta(tot26)}</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-2">
            <p className="text-[10px] uppercase tracking-wide text-slate-500">Custo 2027</p>
            <p className="text-sm font-bold tabular-nums text-slate-900">{moedaCurta(tot27)}</p>
            <p className="text-[10px]">
              <VarPct v={variacaoPct(tot27, tot26)} />
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-2">
            <p className="text-[10px] uppercase tracking-wide text-slate-500">Pessoas</p>
            <p className="text-sm font-bold tabular-nums text-slate-900">
              {hojeTot ?? '—'} → {hojeTot == null ? `+${novosTot}` : hojeTot + novosTot}
            </p>
            <p className="text-[10px] text-slate-500">
              {rotuloHoje}/26 → dez/27
            </p>
          </div>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
        {linhas.map(({ a, ra, hoje, novos, custo27 }) => {
          const p = areas[a.key]
          const ponte = ra.pontePessoas
          const pctReceita26 = ra.receitaBaseAno > 0 ? (ponte.base / ra.receitaBaseAno) * 100 : null
          const pctReceita27 = ra.receitaAno > 0 ? (custo27 / ra.receitaAno) * 100 : null
          const setContratacoes = (lista: Contratacao[]) => onArea(a.key, { contratacoes: lista })
          return (
            <div key={a.key} className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="mb-2 flex items-start justify-between gap-2">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: a.cor }} aria-hidden />
                  {a.nome}
                </p>
                <p className="flex items-center gap-1 text-[11px] text-slate-500" title={`Headcount de ${rotuloHoje}/26 e em dez/27 com as contratações`}>
                  <Users className="h-3.5 w-3.5" aria-hidden />
                  {hoje == null ? '—' : hoje} hoje
                  {novos > 0 && (
                    <>
                      {' '}
                      → <span className="font-semibold text-slate-800">{hoje == null ? `+${novos}` : hoje + novos}</span> em dez/27
                    </>
                  )}
                </p>
              </div>

              <div className="rounded-md bg-slate-50 px-2.5 py-1.5">
                <Linha rotulo="Custo de pessoas 2026" valor={ponte.base}>
                  <span className="text-[10px] text-slate-400">({pct(pctReceita26)} da receita)</span>
                </Linha>
                {Math.abs(ponte.projecao) >= 0.005 && (
                  <Linha rotulo="Folha do mês-base e contas que não continuam" valor={ponte.projecao} sinal="+" />
                )}
                <Linha rotulo={`Reajuste ${pct(escritorio.reajustePct)} a partir de ${mesReaj}`} valor={ponte.reajuste} sinal="+" />
                <Linha rotulo="Ajustes na equipe atual" valor={ponte.ajustes} sinal="+">
                  <NumInput
                    value={p.variacaoPessoasPct}
                    onChange={(v) => onArea(a.key, { variacaoPessoasPct: v })}
                    sufixo="%"
                    className="w-20"
                    ariaLabel={`Ajustes na equipe atual ${a.nome}`}
                  />
                </Linha>
                {escritorio.bonusPorAno != null && folha && (
                  <Linha rotulo="Bônus" valor={ponte.bonus} sinal="+">
                    <span className="text-[10px] text-slate-400" title="Diferença entre o bônus de 2027 e o pago em 2026, que já está no custo de 2026.">
                      ({moedaCurta(ra.bonus.ano)} em 2027 − {moedaCurta(soma(ra.bonus.pago))} em 2026)
                    </span>
                  </Linha>
                )}
                <Linha rotulo={`Contratações (${novos} ${novos === 1 ? 'pessoa' : 'pessoas'})`} valor={ponte.contratacoes} sinal="+" />
                <Linha rotulo="Custo de pessoas 2027" valor={custo27} sinal="=" forte>
                  <span className="text-[10px] font-normal">
                    <VarPct v={variacaoPct(custo27, ponte.base)} /> · {pct(pctReceita27)} da receita
                  </span>
                </Linha>
              </div>
              <p className="mt-1 text-[10px] text-slate-400">Ajustes na equipe atual: promoções, mérito ou saídas, além do reajuste (negativo reduz o custo).</p>

              <div className="mt-2.5 space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-700">Contratações 2027</p>
                {p.contratacoes.length === 0 && <p className="text-[11px] text-slate-400">Nenhuma contratação prevista.</p>}
                {p.contratacoes.map((c, idx) => (
                  <ContratacaoLinha
                    key={idx}
                    c={c}
                    area={a.nome}
                    onChange={(nova) => setContratacoes(p.contratacoes.map((x, j) => (j === idx ? nova : x)))}
                    onRemover={() => setContratacoes(p.contratacoes.filter((_, j) => j !== idx))}
                  />
                ))}
                <button
                  type="button"
                  onClick={() => setContratacoes([...p.contratacoes, novaContratacao(1)])}
                  className="inline-flex items-center gap-1 rounded-md border border-dashed border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-600 hover:border-indigo-400 hover:text-indigo-700"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden /> Adicionar contratação
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </Secao>
  )
}
