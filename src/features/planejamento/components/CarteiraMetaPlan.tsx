import { useState, type ReactNode } from 'react'
import { CheckCircle2, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useFenixAlvo } from '@/shared/fenix/useFenix'
import { AREAS_2027, areaNome, variacaoPct } from '../utils/areasPlanejamento'
import { carteiraMeta, temGap, type DadosCarteira, type LinhaCarteira } from '../utils/planejamentoCarteira'
import type { PremissasEscritorio, ResultadoSimulacao } from '../utils/planejamentoCalc'
import { fenixCarteiraEquilibrio, fenixCarteiraFalta, fenixCarteiraGap } from '../fenix/planejamentoFenix'
import { CarregandoBloco, ErroBloco, PlanKpi, Secao, VarPct, moeda, moedaCurta, pct } from './PlanUi'

const COR_CARTEIRA = '#4338ca'
const COR_DINHEIRO_NOVO = '#0d9488'
/** Hachura do que falta para a meta: é situação, não série. */
const HACHURA_GAP = 'repeating-linear-gradient(135deg, #fca5a5 0 2px, #fef2f2 2px 6px)'
/** Cobertura acima disso é cortada no desenho (o número continua no rótulo e na tabela). */
const ESCALA_MAX = 200

type LinhaTela = { key: string; nome: string; l: LinhaCarteira }


function GapTexto({ gap, curto }: { gap: number; curto?: boolean }) {
  const f = curto ? moedaCurta : moeda
  const falta = temGap(gap)
  const Icone = falta ? TriangleAlert : CheckCircle2
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap font-semibold tabular-nums', falta ? 'text-red-700' : 'text-emerald-700')}>
      <Icone className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {falta ? 'Gap' : 'Folga'} {f(Math.abs(gap))}
    </span>
  )
}

function ItemDica({ cor, valor, rotulo }: { cor?: string; valor: string; rotulo: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="h-0.5 w-3 shrink-0 rounded" style={{ background: cor ?? 'transparent' }} aria-hidden />
      <span className="font-semibold tabular-nums text-slate-900">{valor}</span>
      <span className="text-slate-500">{rotulo}</span>
    </div>
  )
}

/** Barra de uma área em % da meta: carteira + dinheiro novo, o que falta (hachura) e o ponto de equilíbrio. */
function BarraCobertura({ linha, escala, inadimplenciaPct }: { linha: LinhaTela; escala: number; inadimplenciaPct: number }) {
  const [aberta, setAberta] = useState(false)
  const { l } = linha
  const naEscala = (valor: number) => Math.min(100, Math.max(0, ((valor / l.metaEntra) * 100 * 100) / escala))
  const carteira = naEscala(l.carteiraLiquida)
  const novo = Math.min(100 - carteira, naEscala(l.dinheiroNovo.recebido))
  const meta = (100 * 100) / escala
  const falta = Math.max(0, meta - carteira - novo)
  const pctCarteira = (l.carteiraLiquida / l.metaEntra) * 100
  const pctNovo = (l.dinheiroNovo.recebido / l.metaEntra) * 100
  // Losango do equilíbrio em cima do início da faixa: o rótulo vai para o fim dela.
  const posLosango = l.equilibrio == null ? null : naEscala(l.equilibrio)
  const losangoNoInicio = posLosango != null && posLosango > carteira - 2 && posLosango < carteira + 6
  const rotuloDentro = (largura: number, v: number) =>
    largura >= 9 ? <span className="px-1.5 text-[11px] font-semibold tabular-nums text-white">{pct(v, 0)}</span> : null
  return (
    <div
      className="relative flex-1 py-1.5"
      tabIndex={0}
      onMouseEnter={() => setAberta(true)}
      onMouseLeave={() => setAberta(false)}
      onFocus={() => setAberta(true)}
      onBlur={() => setAberta(false)}
      aria-label={`${linha.nome}: carteira cobre ${pct(pctCarteira, 0)} da meta, dinheiro novo no ritmo de 2026 cobre ${pct(pctNovo, 0)}`}
    >
      <div className="relative h-5">
        <div className="flex h-full gap-0.5">
          {carteira > 0 && (
            <div className={cn('flex h-full items-center overflow-visible', novo <= 0 && 'rounded-r')} style={{ width: `${carteira}%`, background: COR_CARTEIRA }}>
              {rotuloDentro(carteira, pctCarteira)}
            </div>
          )}
          {novo > 0 && (
            <div className={cn('flex h-full items-center rounded-r', losangoNoInicio && 'justify-end')} style={{ width: `${novo}%`, background: COR_DINHEIRO_NOVO }}>
              {rotuloDentro(novo, pctNovo)}
            </div>
          )}
          {falta > 0 && <div className="h-full" style={{ width: `${falta}%`, background: HACHURA_GAP }} />}
        </div>
        {posLosango != null && (
          <div
            className="absolute top-1/2 h-2.5 w-2.5 rotate-45 bg-slate-900 ring-2 ring-white"
            style={{ left: `${posLosango}%`, marginLeft: -5, marginTop: -5 }}
            aria-hidden
          />
        )}
      </div>
      {aberta && (
        <div className="pointer-events-none absolute left-0 top-full z-20 w-max max-w-full space-y-1 rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-lg">
          <p className="font-semibold text-slate-900">{linha.nome}</p>
          <ItemDica valor={moeda(l.metaEntra)} rotulo={`Meta 2027 - Inadimplência (${moeda(l.meta)} − ${pct(inadimplenciaPct)})`} />
          <ItemDica cor={COR_CARTEIRA} valor={moeda(l.carteiraLiquida)} rotulo={`carteira VIOS, depois de ${pct(inadimplenciaPct)} de inadimplência`} />
          <ItemDica cor={COR_DINHEIRO_NOVO} valor={moeda(l.dinheiroNovo.recebido)} rotulo={`dinheiro novo recebido em 2026 (${l.dinheiroNovo.receitas} receitas)`} />
          <ItemDica cor={temGap(l.gap) ? '#dc2626' : '#059669'} valor={moeda(Math.abs(l.gap))} rotulo={temGap(l.gap) ? 'gap até a meta' : 'folga sobre a meta'} />
          {l.equilibrio != null && <ItemDica cor="#0f172a" valor={moeda(l.equilibrio)} rotulo="receita de equilíbrio" />}
        </div>
      )}
    </div>
  )
}

function Legenda({ children, marca }: { children: ReactNode; marca: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {marca}
      {children}
    </span>
  )
}

/** Receita de equilíbrio − (Carteira VIOS - Inadimplência): positivo = a carteira não chega ao equilíbrio. */
function EquilibrioVsCarteira({ l }: { l: LinhaCarteira }) {
  if (l.equilibrio == null) return null
  const dif = l.equilibrio - l.carteiraLiquida
  const sinal = dif > 0 ? '+' : '−'
  return (
    <span className={dif > 0 ? 'text-red-700' : 'text-emerald-700'} title={`Receita de equilíbrio − (Carteira VIOS - Inadimplência) = ${sinal}${moeda(Math.abs(dif))}`}>
      {sinal}
      {moedaCurta(Math.abs(dif))} vs. carteira
    </span>
  )
}

/** `gapComNovo`: mostra o dinheiro novo de 2026 e o desconta no Gap; sem ele, o Gap é só meta − carteira (as duas sem inadimplência). */
function LinhaTabela({ linha, e, total, gapComNovo }: { linha: LinhaTela; e: PremissasEscritorio; total?: boolean; gapComNovo?: boolean }) {
  const { l } = linha
  const gapValor = gapComNovo ? l.gap : l.faltaTrazer
  const cobertura = gapComNovo ? l.coberturaPct : l.metaEntra > 0 ? (l.carteiraLiquida / l.metaEntra) * 100 : null
  const gap = useFenixAlvo(`planejamento.simulador.carteira.${linha.key}.${gapComNovo ? 'gap' : 'falta'}`, () =>
    (gapComNovo ? fenixCarteiraGap : fenixCarteiraFalta)({ areaNome: linha.nome, l, inadimplenciaPct: e.inadimplenciaMetaPct }),
  )
  const equilibrio = useFenixAlvo(`planejamento.simulador.carteira.${linha.key}.equilibrio`, () =>
    fenixCarteiraEquilibrio({ areaNome: linha.nome, l, e, escritorio: Boolean(total) }),
  )
  const celula = 'px-2 py-1.5 text-right align-top tabular-nums'
  const sub = 'block text-[10px] font-normal text-slate-500'
  return (
    <tr className={cn('border-b border-slate-100', total && 'bg-slate-50 font-semibold')}>
      <td className="px-2 py-1.5 align-top text-slate-800">{linha.nome}</td>
      <td className={celula}>{moeda(l.receita2026)}</td>
      <td className={celula}>
        {moeda(l.carteira)}
        <span className={sub}>títulos já lançados</span>
      </td>
      <td className={celula}>
        {moeda(l.carteiraLiquida)}
        <span className={sub}>−{moedaCurta(l.inadimplencia)} de inadimplência</span>
      </td>
      <td className={celula} data-fenix={equilibrio}>
        {l.equilibrio == null ? '—' : moeda(l.equilibrio)}
        <span className={sub}>
          <EquilibrioVsCarteira l={l} />
        </span>
      </td>
      <td className={cn(celula, 'font-semibold text-slate-900')}>
        {moeda(l.meta)}
        <span className={sub}>
          <VarPct v={variacaoPct(l.meta, l.receita2026)} /> vs. 2026
        </span>
      </td>
      <td className={cn(celula, 'font-semibold text-slate-900')}>
        {moeda(l.metaEntra)}
        <span className={sub}>−{moedaCurta(l.meta - l.metaEntra)} de inadimplência</span>
      </td>
      {gapComNovo && (
        <td className={celula}>
          {moeda(l.dinheiroNovo.recebido)}
          <span className={sub}>{moedaCurta(l.dinheiroNovo.faturado)} faturado</span>
        </td>
      )}
      <td className={celula} data-fenix={gap}>
        <GapTexto gap={gapValor} />
        <span className={sub}>{cobertura == null ? '' : `${pct(cobertura, 0)} da meta ${gapComNovo ? 'coberta' : 'na carteira'}`}</span>
      </td>
    </tr>
  )
}

function TabelaCarteira({ linhas, total, e, gapComNovo }: { linhas: LinhaTela[]; total: LinhaTela; e: PremissasEscritorio; gapComNovo?: boolean }) {
  return (
    <div className="mt-5 overflow-x-auto">
      <table className={cn('w-full text-xs', gapComNovo ? 'min-w-[1060px]' : 'min-w-[940px]')}>
        <thead className="border-b border-slate-200 text-slate-500">
          <tr>
            <th className="px-2 py-1.5 text-center font-medium">Área</th>
            <th className="px-2 py-1.5 text-center font-medium">Receita 2026</th>
            <th className="px-2 py-1.5 text-center font-medium">Carteira VIOS 2027</th>
            <th className="px-2 py-1.5 text-center font-medium">Carteira VIOS - Inadimplência</th>
            <th className="px-2 py-1.5 text-center font-medium">Receita de equilíbrio</th>
            <th className="px-2 py-1.5 text-center font-medium">Meta 2027</th>
            <th className="px-2 py-1.5 text-center font-medium">Meta 2027 - Inadimplência</th>
            {gapComNovo && <th className="px-2 py-1.5 text-center font-medium">Dinheiro novo 2026</th>}
            <th className="px-2 py-1.5 text-center font-medium">{gapComNovo ? 'Gap com dinheiro novo' : 'Gap'}</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((x) => (
            <LinhaTabela key={x.key} linha={x} e={e} gapComNovo={gapComNovo} />
          ))}
          <LinhaTabela linha={total} e={e} total gapComNovo={gapComNovo} />
        </tbody>
      </table>
    </div>
  )
}

/**
 * Por área: quanto da meta já está na carteira do VIOS, quanto falta trazer e se o dinheiro novo no
 * ritmo de 2026 cobre. Mesma leitura da planilha "Resumo Projeção 2027", com as premissas do cenário.
 */
export function CarteiraMetaPlan({
  resultado,
  escritorio: e,
  dados,
  erro,
}: {
  resultado: ResultadoSimulacao
  escritorio: PremissasEscritorio
  dados: DadosCarteira | null
  erro?: unknown
}) {
  if (erro) return <ErroBloco erro={erro} contexto="a carteira 2027 e o dinheiro novo" />
  if (!dados) return <CarregandoBloco altura="h-96" />

  const c = carteiraMeta(resultado, e, dados)
  const esc = c.escritorio
  const total: LinhaTela = { key: 'escritorio', nome: 'Escritório', l: esc }
  const linhas: LinhaTela[] = AREAS_2027.map((a) => ({ key: a.key, nome: a.nome, l: c.areas[a.key]! }))
  const noGrafico = [total, ...linhas].filter((x) => x.l.metaEntra > 0)
  const alcance = Math.max(100, ...noGrafico.flatMap((x) => [x.l.coberturaPct ?? 0, x.l.equilibrio == null ? 0 : (x.l.equilibrio / x.l.metaEntra) * 100]))
  const escala = Math.min(ESCALA_MAX, Math.ceil((alcance + 5) / 20) * 20)
  const marcas = Array.from({ length: Math.floor(escala / 20) + 1 }, (_, i) => i * 20).filter((v) => escala <= 120 || v % 40 === 0 || v === 100)
  const nomesGap = c.areasComGap.map(areaNome).join(', ')

  return (
    <Secao
      titulo="Carteira já lançada + dinheiro novo × meta 2027"
      subtitulo="Quanto da meta de cada área já está nos títulos do VIOS para 2027, quanto falta trazer e se o dinheiro novo no ritmo de 2026 cobre o que falta. A inadimplência do cenário é descontada da meta e da carteira: tudo aqui é o que deve entrar."
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <PlanKpi
          rotulo="Carteira VIOS - Inadimplência"
          valor={moedaCurta(esc.carteiraLiquida)}
          sub={`${moedaCurta(esc.carteira)} lançados no VIOS − ${pct(e.inadimplenciaMetaPct)} de inadimplência`}
        />
        <PlanKpi
          rotulo="Falta trazer para a meta"
          valor={moedaCurta(Math.max(0, esc.faltaTrazer))}
          sub={`(Meta 2027 - Inadimplência: ${moedaCurta(esc.metaEntra)}) − (Carteira VIOS - Inadimplência)`}
        />
        <PlanKpi
          rotulo="Dinheiro novo em 2026"
          valor={moedaCurta(esc.dinheiroNovo.recebido)}
          sub={`recebido até hoje · ${esc.dinheiroNovo.receitas} receitas novas`}
        />
        <PlanKpi
          rotulo={temGap(esc.gap) ? 'Gap do escritório' : 'Folga do escritório'}
          valor={moedaCurta(Math.abs(esc.gap))}
          tom={temGap(esc.gap) ? 'ruim' : 'bom'}
          sub={
            c.areasComGap.length === 0
              ? 'todas as áreas fecham repetindo o dinheiro novo de 2026'
              : `${c.areasComGap.length === 1 ? 'não fecha' : 'não fecham'}: ${nomesGap} (${moedaCurta(c.gapSemCompensar)})`
          }
        />
      </div>

      <div className="mt-5">
        <p className="text-xs font-semibold text-slate-800">Quanto da meta já está coberto (% do que deve entrar em cada área)</p>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
          <Legenda marca={<span className="h-2.5 w-2.5 rounded-sm" style={{ background: COR_CARTEIRA }} aria-hidden />}>Carteira VIOS 2027 (sem a inadimplência)</Legenda>
          <Legenda marca={<span className="h-2.5 w-2.5 rounded-sm" style={{ background: COR_DINHEIRO_NOVO }} aria-hidden />}>Dinheiro novo no ritmo de 2026</Legenda>
          <Legenda marca={<span className="h-2.5 w-2.5 rounded-sm" style={{ background: HACHURA_GAP }} aria-hidden />}>Gap até a meta</Legenda>
          <Legenda marca={<span className="mx-0.5 h-2 w-2 rotate-45 bg-slate-900" aria-hidden />}>Receita de equilíbrio</Legenda>
        </div>
        <div className="mt-2 overflow-x-auto">
          <div className="min-w-[640px]">
            {noGrafico.map((x) => (
              <div key={x.key} className={cn('flex items-center gap-3', x.key === 'escritorio' && 'mb-1 border-b border-slate-200 pb-1')}>
                <span className={cn('w-40 shrink-0 text-xs text-slate-800', x.key === 'escritorio' && 'font-semibold')}>{x.nome}</span>
                <div className="relative flex flex-1">
                  {marcas.map((v) => (
                    <span
                      key={v}
                      className={cn('absolute inset-y-0', v === 100 ? 'z-10 border-l-[1.5px] border-dashed border-slate-600' : 'border-l border-slate-100')}
                      style={{ left: `${(v / escala) * 100}%` }}
                      aria-hidden
                    />
                  ))}
                  <BarraCobertura linha={x} escala={escala} inadimplenciaPct={e.inadimplenciaMetaPct} />
                </div>
                <span className="w-32 shrink-0 text-right text-xs">
                  <GapTexto gap={x.l.gap} curto />
                </span>
              </div>
            ))}
            <div className="flex gap-3">
              <span className="w-40 shrink-0" />
              <div className="relative h-4 flex-1 text-[10px] tabular-nums text-slate-500">
                {marcas.map((v) => (
                  <span key={v} className={cn('absolute -translate-x-1/2 whitespace-nowrap', v === 100 && 'font-semibold text-slate-700')} style={{ left: `${(v / escala) * 100}%` }}>
                    {v === 100 ? 'Meta 100%' : `${v}%`}
                  </span>
                ))}
              </div>
              <span className="w-32 shrink-0" />
            </div>
          </div>
        </div>
      </div>

      <TabelaCarteira linhas={linhas} total={total} e={e} />
      <TabelaCarteira linhas={linhas} total={total} e={e} gapComNovo />

      <ul className="mt-3 list-disc space-y-1 pl-4 text-[11px] text-slate-500">
        <li>
          <strong>Gap</strong> (primeira tabela) = (Meta 2027 - Inadimplência) − (Carteira VIOS - Inadimplência): o que a área ainda precisa trazer.
        </li>
        <li>
          <strong>Gap com dinheiro novo</strong> (segunda tabela, gráfico e cartão do escritório) = o Gap − dinheiro novo de 2026. O dinheiro novo é o recebido do gráfico da Receita, então já está
          sem inadimplência.
          {c.areasComGap.length > 0 && !temGap(esc.gap) ? ' No total do escritório, a folga de uma área compensa o gap de outra; por área, não.' : ''}
        </li>
        <li>
          <strong>Receita de equilíbrio</strong> = receita recebida em que a área paga impostos ({pct(e.aliquotaPct, 2)}), comissões, pessoas com reajuste, demais
          despesas, Controladoria, a parte dela nas despesas indiretas (por nº de profissionais) e no pró-labore dos sócios (pela receita), IRPJ ({pct(e.irpjPct, 2)})
          e CSLL ({pct(e.csllPct, 2)}), com resultado zero. No lucro presumido, IRPJ e CSLL incidem sobre a receita (aqui, depois dos impostos), mesmo sem lucro.
          Embaixo do valor: equilíbrio − (Carteira VIOS - Inadimplência). Com + (vermelho), a carteira não chega ao equilíbrio; com − (verde), ela passa.
        </li>
        <li>
          A receita 2026 do escritório inclui as áreas encerradas; a carteira e o dinheiro novo são só das áreas com meta em 2027.
        </li>
        <li>
          Conforme 2027 avança, contratos novos lançados no VIOS passam a contar na carteira.
          {Math.abs(dados.carteiraSemArea) >= 1 ? ` Fora da conta: ${moeda(dados.carteiraSemArea)} de carteira em departamentos sem meta.` : ''}
          {Math.abs(dados.dinheiroNovoSemArea) >= 1 ? ` Fora da conta: ${moeda(dados.dinheiroNovoSemArea)} de dinheiro novo de área encerrada (Distressed Deals).` : ''}
        </li>
      </ul>
    </Secao>
  )
}
