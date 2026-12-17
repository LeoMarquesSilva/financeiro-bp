import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { nomeLinhaDre, pctReceitaLiquida, type DreLinhaKey } from '@/features/receita/utils/receitaResultadoCaixa'
import { useFenixAlvo } from '@/shared/fenix/useFenix'
import { variacaoPct } from '../utils/areasPlanejamento'
import { linhasCaixaAno, linhasCaixaMensais, type CaixaAno, type LinhaCaixa } from '../utils/planejamentoCaixa'
import { fenixLinhaCaixa } from '../fenix/planejamentoFenix'
import { ANO_ANTERIOR, ANO_ATUAL, usePlanPagamentos, type PlanPagamentos } from '../hooks/usePlanejamento'
import { composicaoLinha, notasCentroCusto, temCentroCusto, type CentrosAno, type NoCentro } from '../utils/planejamentoCentroCusto'
import { Secao, TabelaMeses, moeda, pct } from './PlanUi'

type Ano = { rotulo: string; caixa: CaixaAno }

/** Como abrir as linhas por centro de custo: os anos dos títulos e a conta dos dois lados da tabela. */
export type CentrosDaTabela = {
  anos: readonly number[]
  montar: (titulos: Record<number, PlanPagamentos>) => { anterior: CentrosAno; atual: CentrosAno }
  /** A coluna da direita é o cenário (2027). */
  simulado: boolean
}

type Props = {
  titulo: string
  subtitulo?: ReactNode
  /** Nome da aba, para o Fênix. */
  tela: string
  fenixChave: string
  anterior: Ano
  atual: Ano
  /** Tabela mês a mês de um dos anos. */
  mensal: { ano: number; caixa: CaixaAno; projetado?: readonly boolean[] }
  acoes?: ReactNode
  regras: string[]
  rodape?: ReactNode
  centros: CentrosDaTabela
}

/** Despesa subindo é ruim; receita e resultado subindo é bom. */
function corVariacao(v: number | null, saida: boolean): string {
  if (v == null || v === 0) return 'text-slate-500'
  return (saida ? v < 0 : v > 0) ? 'text-emerald-700' : 'text-red-700'
}

const CELULA = 'whitespace-nowrap px-2 py-1.5 text-right'

/** Células de valor de uma linha: os dois anos, o % da receita líquida e a variação. */
function Valores({ anterior, atual, liquida, saida }: {
  anterior: number | null
  atual: number | null
  liquida: LinhaCaixa | undefined
  saida: boolean
}) {
  const pctLiquida = (v: number | null, base: number | null | undefined) => {
    const x = pctReceitaLiquida(v, base ?? null)
    return x == null ? '—' : pct(x)
  }
  const valor = (v: number | null) => (v == null ? '—' : moeda(v))
  // Menos de meio centavo é resto de arredondamento, não variação.
  const igual = atual != null && anterior != null && Math.abs(atual - anterior) < 0.005
  const dif = atual == null || anterior == null ? null : igual ? 0 : atual - anterior
  const variacao = atual == null || anterior == null ? null : igual ? 0 : variacaoPct(atual, anterior)
  return (
    <>
      <td className={cn(CELULA, (anterior ?? 0) < 0 && 'text-red-700')}>{valor(anterior)}</td>
      <td className={cn(CELULA, 'text-slate-500')}>{pctLiquida(anterior, liquida?.anterior)}</td>
      <td className={cn(CELULA, (atual ?? 0) < 0 && 'text-red-700')}>{valor(atual)}</td>
      <td className={cn(CELULA, 'text-slate-500')}>{pctLiquida(atual, liquida?.atual)}</td>
      <td className={CELULA}>{dif == null ? '—' : `${dif > 0 ? '+' : dif < 0 ? '−' : ''}${moeda(Math.abs(dif))}`}</td>
      <td className={cn(CELULA, corVariacao(variacao, saida))}>{variacao == null ? '—' : `${variacao > 0 ? '+' : ''}${pct(variacao)}`}</td>
    </>
  )
}

function Abrir({ aberta, rotulo, onClick, children }: { aberta: boolean; rotulo: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-expanded={aberta}
      title={aberta ? `Fechar ${rotulo}` : `Ver o que compõe ${rotulo}`}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className="inline-flex items-center gap-1 rounded text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
    >
      <ChevronRight className={cn('h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform', aberta && 'rotate-90')} aria-hidden />
      <span>{children}</span>
    </button>
  )
}

function LinhaAno({ l, linhas, p, aberta, onAbrir }: { l: LinhaCaixa; linhas: LinhaCaixa[]; p: Props; aberta: boolean; onAbrir: () => void }) {
  const id = useFenixAlvo(`${p.fenixChave}.${l.key}`, () =>
    fenixLinhaCaixa({ tela: p.tela, linha: l, linhas, anterior: p.anterior.rotulo, atual: p.atual.rotulo, regras: p.regras }),
  )
  const abertura = l.tipo === 'abertura'
  return (
    <tr
      data-fenix={id}
      onClick={onAbrir}
      className={cn(
        'cursor-pointer border-b border-slate-100 tabular-nums hover:bg-indigo-50/50',
        l.tipo === 'resultado' && 'bg-slate-50 font-semibold text-slate-900',
        l.tipo === 'receita' && 'font-semibold text-slate-900',
        l.tipo === 'saida' && 'text-slate-700',
        abertura && 'text-slate-500',
        aberta && 'bg-indigo-50/70',
      )}
    >
      <td className={cn('whitespace-nowrap px-2 py-1.5 text-left', abertura && 'pl-6')}>
        <Abrir aberta={aberta} rotulo={nomeLinhaDre(l.label)} onClick={onAbrir}>
          {l.label}
        </Abrir>
      </td>
      <Valores anterior={l.anterior} atual={l.atual} liquida={linhas.find((x) => x.key === 'receita_liquida')} saida={l.tipo === 'saida' || abertura} />
    </tr>
  )
}

/** Um centro de custo e, quando aberto, as contas dele. */
function LinhasCentro({ no, liquida, saida, nivel = 0 }: { no: NoCentro; liquida: LinhaCaixa | undefined; saida: boolean; nivel?: number }) {
  const [aberto, setAberto] = useState(false)
  const temFilhos = no.filhos.length > 0
  return (
    <>
      <tr
        onClick={temFilhos ? () => setAberto((v) => !v) : undefined}
        className={cn('border-b border-slate-100 bg-indigo-50/30 tabular-nums', nivel === 0 ? 'text-slate-700' : 'text-slate-500', temFilhos && 'cursor-pointer hover:bg-indigo-50')}
      >
        <td className={cn('border-l-2 border-indigo-300 px-2 py-1 text-left', nivel === 0 ? 'pl-9' : 'pl-16')}>
          {temFilhos ? (
            <Abrir aberta={aberto} rotulo={no.rotulo} onClick={() => setAberto((v) => !v)}>
              {no.rotulo}
            </Abrir>
          ) : (
            <span className={cn(nivel === 0 && 'pl-[18px]')}>{no.rotulo}</span>
          )}
        </td>
        <Valores anterior={no.anterior} atual={no.atual} liquida={liquida} saida={saida} />
      </tr>
      {aberto && no.filhos.map((f) => <LinhasCentro key={f.id} no={f} liquida={liquida} saida={saida} nivel={nivel + 1} />)}
    </>
  )
}

function LinhaNota({ children, erro }: { children: ReactNode; erro?: boolean }) {
  return (
    <tr className="border-b border-slate-100 bg-indigo-50/30">
      <td colSpan={7} className={cn('border-l-2 border-indigo-300 py-1.5 pl-9 pr-2 text-[11px] leading-snug', erro ? 'text-red-700' : 'text-slate-500')}>
        {children}
      </td>
    </tr>
  )
}

/** O que aparece embaixo de uma linha aberta: centros de custo ou, nos subtotais, as linhas da conta. */
function Detalhe({ l, linhas, p, composicao, erro }: {
  l: LinhaCaixa
  linhas: LinhaCaixa[]
  p: Props
  composicao: { anterior: CentrosAno; atual: CentrosAno } | null
  erro: boolean
}) {
  const liquida = linhas.find((x) => x.key === 'receita_liquida')
  const notas = notasCentroCusto(l.key, p.centros.simulado).join(' ')
  if (!temCentroCusto(l.key)) {
    const partes = (l.conta ?? []).flatMap(([key, sinal]) => {
      const x = linhas.find((y) => y.key === key)
      return x ? [{ ...x, sinal }] : []
    })
    return (
      <>
        {partes.map((x) => (
          <LinhasCentro
            key={x.key}
            no={{ id: x.key, rotulo: `(${x.sinal}) ${nomeLinhaDre(x.label)}`, atual: x.atual, anterior: x.anterior, filhos: [] }}
            liquida={liquida}
            saida={x.sinal === '−'}
          />
        ))}
        <LinhaNota>{notas}</LinhaNota>
      </>
    )
  }
  if (erro) return <LinhaNota erro>Não foi possível carregar os títulos pagos do VIOS. Feche e abra a linha para tentar de novo.</LinhaNota>
  if (!composicao) return <LinhaNota>Carregando os centros de custo…</LinhaNota>
  const nos = composicaoLinha(l.key, composicao.atual, composicao.anterior)
  return (
    <>
      {nos.map((no) => (
        <LinhasCentro key={no.id} no={no} liquida={liquida} saida={l.tipo === 'saida' || l.tipo === 'abertura'} />
      ))}
      <LinhaNota>{nos.length === 0 ? 'Sem lançamentos nesta linha.' : notas}</LinhaNota>
    </>
  )
}

/**
 * DRE do escritório com as linhas, os nomes e a ordem do resultado real (Receita › Custos e DL), que
 * seguem as planilhas do DL, ano contra ano e mês a mês. Clicar numa linha abre os centros de custo dela.
 */
export function ResultadoCaixaPlan(p: Props) {
  const linhas = linhasCaixaAno(p.atual.caixa, p.anterior.caixa)
  const [abertas, setAbertas] = useState<ReadonlySet<DreLinhaKey>>(new Set())
  const alternar = (key: DreLinhaKey) =>
    setAbertas((s) => {
      const n = new Set(s)
      if (!n.delete(key)) n.add(key)
      return n
    })
  const { anos, montar } = p.centros
  const carregar = [...abertas].some(temCentroCusto)
  const t25 = usePlanPagamentos(ANO_ANTERIOR, carregar && anos.includes(ANO_ANTERIOR))
  const t26 = usePlanPagamentos(ANO_ATUAL, carregar && anos.includes(ANO_ATUAL))
  const composicao = useMemo(() => {
    if (!carregar) return null
    const titulos: Record<number, PlanPagamentos> = {}
    if (t25.data) titulos[ANO_ANTERIOR] = t25.data
    if (t26.data) titulos[ANO_ATUAL] = t26.data
    return anos.every((a) => titulos[a]) ? montar(titulos) : null
  }, [carregar, t25.data, t26.data, anos, montar])
  const erro = Boolean((anos.includes(ANO_ANTERIOR) && t25.error) || t26.error)
  return (
    <Secao titulo={p.titulo} subtitulo={p.subtitulo}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-xs">
          <thead className="border-b border-slate-200 text-slate-500">
            <tr>
              <th className="px-2 py-1.5 text-left font-medium">Indicador</th>
              <th className="px-2 py-1.5 text-right font-medium">{p.anterior.rotulo}</th>
              <th className="px-2 py-1.5 text-right font-medium">% rec. líquida</th>
              <th className="px-2 py-1.5 text-right font-medium">{p.atual.rotulo}</th>
              <th className="px-2 py-1.5 text-right font-medium">% rec. líquida</th>
              <th className="px-2 py-1.5 text-right font-medium">Variação</th>
              <th className="px-2 py-1.5 text-right font-medium">Var. %</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => (
              <Fragment key={l.key}>
                <LinhaAno l={l} linhas={linhas} p={p} aberta={abertas.has(l.key)} onAbrir={() => alternar(l.key)} />
                {abertas.has(l.key) && <Detalhe l={l} linhas={linhas} p={p} composicao={composicao} erro={erro} />}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">Clique numa linha para ver os centros de custo que a compõem e, em cada centro, as contas.</p>
      <div className="mb-2 mt-5 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-slate-700">Mês a mês — {p.mensal.ano}</h3>
        {p.acoes}
      </div>
      <TabelaMeses
        ano={p.mensal.ano}
        linhas={linhasCaixaMensais(p.mensal.caixa).map((l) => ({
          rotulo: l.label,
          valores: l.valores,
          destaque: l.tipo === 'resultado' || l.tipo === 'receita',
          sub: l.tipo === 'abertura',
          projetado: p.mensal.projetado,
        }))}
      />
      {p.rodape && <p className="mt-2 text-[11px] leading-snug text-slate-500">{p.rodape}</p>}
    </Secao>
  )
}
