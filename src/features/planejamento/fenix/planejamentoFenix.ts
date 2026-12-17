/**
 * Fênix no Planejamento 2027: memória de cálculo dos números do módulo.
 * Funções puras (imports com .ts) — recebem os mesmos valores que a tela mostra.
 */
import type { FenixExplicacao, FenixLinha } from '../../../shared/fenix/fenix.types.ts'
import { AREAS_2027, mesRotulo, soma, variacaoPct } from '../utils/areasPlanejamento.ts'
import { REGRA_ORDEM_DRE, TEXTO_DRE, contaLinhaDre } from '../../receita/fenix/dreFenix.ts'
import { pctReceitaLiquida } from '../../receita/utils/receitaResultadoCaixa.ts'
import { nomeLinhaCaixa, type LinhaCaixa } from '../utils/planejamentoCaixa.ts'
import type { LinhaCarteira } from '../utils/planejamentoCarteira.ts'
import type { TotaisArea } from '../utils/planejamentoBase.ts'
import type {
  PremissaArea,
  PremissasEscritorio,
  ResultadoArea,
  ResultadoSimulacao,
} from '../utils/planejamentoCalc.ts'

const TELA = 'Planejamento 2027'

export function moeda(v: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)
}

export function pct(v: number | null | undefined, casas = 1): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return `${v.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })}%`
}

export const FONTE_RECEITA =
  'Títulos de honorários recebidos no VIOS (regra da Receita: plano de contas de honorários, sem juros, pela data de pagamento).'
export const FONTE_RECEITA_TEC = 'planejamento_receita_mensal → planejamento_receita_itens (financeiro_parcelas_itens)'
export const FONTE_MARGEM_TEC = 'planejamento_margem_mensal (regras do DL: dl_aliquota, opex, legal_ops_rateio_mensal)'

function linhasMes(ano: number, porMes: readonly number[], projetado?: readonly boolean[]): FenixLinha[] {
  return porMes
    .map((v, i) => ({ v, i }))
    .filter(({ v }) => v !== 0)
    .map(({ v, i }, idx) => ({
      rotulo: `${mesRotulo(ano, i + 1)}${projetado?.[i] ? ' (Melhor Estimativa)' : ''}`,
      valor: moeda(v),
      numero: v,
      operador: idx === 0 ? undefined : ('+' as const),
    }))
}

export function fenixReceitaAno(i: {
  tela?: string
  titulo: string
  ano: number
  areaNome: string
  porMes: readonly number[]
  projetado?: readonly boolean[]
  meses?: readonly number[]
  /** Ajuste provisório (controle financeiro − VIOS) já incluído em `porMes`. */
  ajuste?: readonly number[] | null
}): FenixExplicacao {
  const meses = i.meses ?? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
  const ajuste = i.ajuste ? soma(i.ajuste.map((v, idx) => (meses.includes(idx + 1) ? v : 0))) : 0
  const valores = i.porMes.map((v, idx) => (meses.includes(idx + 1) ? v : 0))
  const total = soma(valores)
  const temMe = (i.projetado ?? []).some((p, idx) => p && meses.includes(idx + 1) && valores[idx] !== 0)
  return {
    tela: i.tela ?? `${TELA} › Receita`,
    titulo: i.titulo,
    valor: moeda(total),
    resumo: `Receita de honorários recebida por ${i.areaNome} em ${i.ano}${temMe ? ', com a Melhor Estimativa nos meses ainda abertos' : ''}.`,
    formula: temMe ? 'Receita = recebido nos meses fechados + Melhor Estimativa dos meses abertos' : 'Receita = soma do recebido nos meses',
    conta: [...linhasMes(i.ano, valores, i.projetado), { rotulo: 'Total', valor: moeda(total), numero: total, operador: '=', tipo: 'total' }],
    filtros: [
      { rotulo: 'Ano', valor: String(i.ano) },
      { rotulo: 'Área', valor: i.areaNome },
    ],
    regras: [
      'Base caixa: conta pela data de pagamento.',
      'Juros e encargos de atraso ficam fora (por isso pode diferir alguns reais do DL).',
      ...(temMe
        ? ['Meses abertos usam a Melhor Estimativa da área (caixa do mês + carteira em aberto + novas receitas com chance alta/média).']
        : []),
      ...(i.ano === 2025
        ? ['Em 2025, títulos lançados em Facilities, Financeiro ou BP entram na área escolhida na classificação por cliente.']
        : []),
      ...(i.ajuste
        ? [
            `Provisório: inclui ${moeda(ajuste)} de ajuste do controle financeiro (o VIOS ainda não tem toda a receita de ${i.ano}). O total do escritório por mês é o do controle; a diferença foi para a área de cada recebimento.`,
          ]
        : []),
    ],
    fonte: FONTE_RECEITA,
    fonteTecnica: FONTE_RECEITA_TEC,
  }
}

export function fenixCrescimento(i: {
  titulo: string
  areaNome: string
  anterior: number
  atual: number
  rotuloAnterior: string
  rotuloAtual: string
}): FenixExplicacao {
  const v = i.anterior ? ((i.atual - i.anterior) / Math.abs(i.anterior)) * 100 : null
  return {
    tela: `${TELA} › Receita › Crescimento por área`,
    titulo: i.titulo,
    valor: pct(v),
    resumo: `Quanto a receita de ${i.areaNome} cresceu de ${i.rotuloAnterior} para ${i.rotuloAtual}.`,
    formula: 'Crescimento = (atual − anterior) ÷ anterior × 100',
    conta: [
      { rotulo: i.rotuloAtual, valor: moeda(i.atual), numero: i.atual },
      { rotulo: i.rotuloAnterior, valor: moeda(i.anterior), numero: i.anterior, operador: '−' },
      { rotulo: 'Diferença', valor: moeda(i.atual - i.anterior), numero: i.atual - i.anterior, operador: '=' },
      { rotulo: 'Crescimento', valor: pct(v), numero: v ?? undefined, operador: '÷', tipo: 'total', detalhe: `÷ ${moeda(i.anterior)}` },
    ],
    regras: v == null ? ['Sem receita no período anterior: a área não existia ou não tinha receita.'] : [],
    fonte: FONTE_RECEITA,
    fonteTecnica: FONTE_RECEITA_TEC,
  }
}

export function fenixMargem(i: {
  titulo: string
  areaNome: string
  ano: number
  periodo: string
  t: TotaisArea
  impostoEstimado: boolean
  avisos: string[]
}): FenixExplicacao {
  const { t } = i
  return {
    tela: `${TELA} › Margem de contribuição`,
    titulo: i.titulo,
    valor: moeda(t.margem),
    resumo: `Quanto ${i.areaNome} sobrou para pagar a estrutura do escritório em ${i.periodo}, depois dos impostos, das comissões, das próprias despesas e do rateio da Controladoria.`,
    formula: 'Margem = receita líquida − pessoas − demais despesas da área − Controladoria; receita líquida = receita bruta − impostos − comissões; Margem % = margem ÷ receita líquida',
    conta: [
      { rotulo: 'Receita bruta', valor: moeda(t.receita), numero: t.receita },
      {
        rotulo: i.impostoEstimado ? 'Impostos (estimados pela taxa efetiva de 2026)' : 'Impostos (alíquota do DL × receita com NF)',
        valor: moeda(t.impostos),
        numero: t.impostos,
        operador: '−',
      },
      { rotulo: 'Comissões', valor: moeda(t.comissoes), numero: t.comissoes, operador: '−' },
      { rotulo: 'Receita líquida', valor: moeda(t.liquida), numero: t.liquida, operador: '=', tipo: 'total' },
      { rotulo: 'Pessoas da área', valor: moeda(t.pessoas), numero: t.pessoas, operador: '−' },
      { rotulo: 'Demais despesas da área', valor: moeda(t.demais), numero: t.demais, operador: '−' },
      { rotulo: 'Rateio da Controladoria (Ops Legais)', valor: moeda(t.controladoria), numero: t.controladoria, operador: '−' },
      { rotulo: 'Margem de contribuição', valor: moeda(t.margem), numero: t.margem, operador: '=', tipo: 'total' },
      { rotulo: 'Margem %', valor: pct(t.margemPct), numero: t.margemPct ?? undefined, tipo: 'info', detalhe: 'margem ÷ receita líquida' },
    ],
    filtros: [
      { rotulo: 'Ano', valor: String(i.ano) },
      { rotulo: 'Período', valor: i.periodo },
      { rotulo: 'Área', valor: i.areaNome },
    ],
    regras: [
      'Mesmas regras do módulo DL: despesas pelo departamento do VIOS (sem impostos sobre faturamento) e Controladoria = OPEX de Operações Legais × % de horas da Ops na área.',
      'Comissões (contas 4.1) em linha própria, antes da receita líquida, como na planilha "Resultado DL 2027".',
      ...i.avisos,
    ],
    fonte: 'VIOS (títulos pagos e recebidos) e Fechamento Legal Ops (rateio da Controladoria).',
    fonteTecnica: FONTE_MARGEM_TEC,
  }
}

export function fenixMetaEscritorio(i: {
  resultado: ResultadoSimulacao
  escritorio: Pick<PremissasEscritorio, 'crescimentoReceitaPct' | 'metaReceita'>
}): FenixExplicacao {
  const d = i.resultado.desdobramento
  const esc = i.resultado.escritorio
  const fixadas = AREAS_2027.filter((a) => !i.resultado.areas[a.key].automatico)
  const conta: FenixLinha[] = [
    { rotulo: 'Receita 2026 de todas as áreas (realizado + ME)', valor: moeda(d.receitaBase), numero: d.receitaBase },
  ]
  const emReais = i.escritorio.metaReceita != null
  if (d.metaReceita != null) {
    const cresc = emReais ? variacaoPct(d.metaReceita, d.receitaBase) : i.escritorio.crescimentoReceitaPct
    conta.push({ rotulo: emReais ? `Crescimento que a meta em R$ representa (${pct(cresc)})` : `Meta de crescimento ${pct(cresc)}`, valor: moeda(d.metaReceita - d.receitaBase), operador: '+' })
    conta.push({ rotulo: 'Meta de receita 2027', valor: moeda(d.metaReceita), numero: d.metaReceita, operador: '=', tipo: 'total' })
  }
  for (const a of AREAS_2027) {
    const ra = i.resultado.areas[a.key]
    conta.push({
      rotulo: `${a.nome} (${pct(ra.crescimentoOrganicoPct)}, ${ra.automatico ? 'automático' : ra.metaEmReais ? 'fixado em R$' : 'fixado em %'})`,
      valor: moeda(ra.receitaAno),
      tipo: 'info',
    })
  }
  conta.push({ rotulo: 'Soma das áreas', valor: moeda(esc.receitaAno), numero: esc.receitaAno, tipo: 'total' })
  return {
    tela: `${TELA} › Metas 2027`,
    titulo: 'Meta de crescimento da receita 2027',
    valor: d.metaReceita == null ? moeda(esc.receitaAno) : moeda(d.metaReceita),
    resumo:
      d.metaReceita == null
        ? 'Cenário sem meta do escritório: a receita 2027 é a soma das metas das áreas.'
        : 'Meta do escritório desdobrada nas áreas: as áreas fixadas (em % ou em R$) ficam com a meta delas; as automáticas crescem o mesmo % para a soma bater a meta.',
    formula: emReais
      ? 'Meta = valor em R$ definido no cenário; automático = (meta − metas fixadas − receita nova das automáticas) ÷ receita 2026 das automáticas − 1'
      : 'Meta = receita 2026 × (1 + crescimento %); automático = (meta − metas fixadas − receita nova das automáticas) ÷ receita 2026 das automáticas − 1',
    conta,
    regras: [
      d.areasAutomaticas.length
        ? `Áreas no automático crescem ${pct(d.crescimentoAutomaticoPct)}.`
        : 'Nenhuma área no automático: a soma das áreas pode não bater a meta.',
      ...(emReais ? ['A meta está definida em R$: não muda se a receita de 2026 mudar.'] : []),
      ...(fixadas.length ? [`Áreas com meta fixada: ${fixadas.map((a) => a.nome).join(', ')}.`] : []),
      ...(Math.abs(d.diferenca) >= 1 ? [`Diferença entre a soma das áreas e a meta: ${moeda(d.diferenca)}.`] : []),
      'A receita 2026 inclui as áreas encerradas (Distressed Deals); em 2027 elas não têm receita, então as outras áreas cobrem esse valor.',
    ],
    fonte: 'Base 2026 do planejamento e premissas do cenário.',
    fonteTecnica: 'src/features/planejamento/utils/planejamentoCalc.ts (desdobrarCrescimento)',
  }
}

export function fenixSimulacaoArea(i: {
  areaNome: string
  p: PremissaArea
  e: PremissasEscritorio
  r: ResultadoArea
}): FenixExplicacao {
  const { p, e, r } = i
  const pessoas = soma(r.pessoas)
  const contrat = soma(r.contratacoes)
  return {
    tela: `${TELA} › Metas 2027`,
    titulo: `Meta de receita 2027 — ${i.areaNome}`,
    valor: moeda(r.receitaAno),
    resumo: `Meta de receita de ${i.areaNome} para 2027 a partir de 2026 (realizado + Melhor Estimativa) e das premissas do cenário.`,
    formula: r.metaEmReais
      ? 'Meta 2027 = valor em R$ definido na área (já com a receita nova)'
      : 'Meta 2027 = receita 2026 × (1 + crescimento %) + receita nova',
    conta: [
      { rotulo: 'Receita 2026 (realizado + ME)', valor: moeda(r.receitaBaseAno), numero: r.receitaBaseAno },
      {
        rotulo: `Crescimento ${pct(r.crescimentoOrganicoPct)}${r.automatico ? ' (automático)' : ''}`,
        valor: moeda(r.receitaAno - r.receitaBaseAno - p.receitaNova),
        operador: '+',
      },
      { rotulo: 'Receita nova', valor: moeda(p.receitaNova), numero: p.receitaNova, operador: '+' },
      { rotulo: 'Meta de receita 2027', valor: moeda(r.receitaAno), numero: r.receitaAno, operador: '=', tipo: 'total' },
      { rotulo: `Inadimplência (${pct(e.inadimplenciaMetaPct)})`, valor: moeda(soma(r.inadimplencia)), numero: soma(r.inadimplencia), operador: '−' },
      { rotulo: 'Receita bruta (o que deve entrar)', valor: moeda(r.receitaBrutaAno), numero: r.receitaBrutaAno, operador: '=', tipo: 'total' },
      { rotulo: `Impostos (${pct(e.aliquotaPct, 2)} da receita bruta)`, valor: moeda(soma(r.impostos)), operador: '−' },
      {
        rotulo: `Comissões (${pct(r.comissaoPct, 2)} da receita bruta)`,
        valor: moeda(soma(r.comissoes)),
        operador: '−',
        detalhe: p.comissaoPct == null ? 'taxa dos meses fechados de 2026' : 'definida no cenário',
      },
      {
        rotulo: e.bonusPorAno == null ? 'Pessoas (com reajuste, ajustes e contratações)' : 'Pessoas (com reajuste, ajustes, bônus e contratações)',
        valor: moeda(pessoas),
        operador: '−',
        detalhe: contrat ? `inclui ${moeda(contrat)} de contratações` : undefined,
      },
      { rotulo: 'Demais despesas', valor: moeda(soma(r.demais)), operador: '−' },
      { rotulo: 'Controladoria', valor: moeda(soma(r.controladoria)), operador: '−' },
      { rotulo: 'Margem 2027', valor: moeda(r.margemAno), numero: r.margemAno, operador: '=', tipo: 'total' },
    ],
    regras: [
      'A inadimplência é descontada da receita projetada; impostos e comissões incidem só sobre o que deve entrar.',
      'A Controladoria de 2027 é dividida entre as áreas ativas na proporção do rateio de 2026.',
      r.automatico
        ? 'Crescimento automático: as áreas sem % fixado crescem o mesmo %, calculado para a soma das áreas bater a meta de crescimento do escritório.'
        : r.metaEmReais
          ? 'Meta fixada em R$: não muda se a receita de 2026 mudar; o crescimento % é só o que esse valor representa.'
          : 'Crescimento fixado na área.',
      e.distribuicao === 'sazonal'
        ? 'Distribuição mensal pela sazonalidade da receita 2026 da área (peso de cada mês no ano).'
        : 'Distribuição mensal linear (1/12 por mês).',
      `Pessoas e demais despesas: projeção por conta, com as regras da planilha de orçamento. Folha paga em ${mesRotulo(2026, e.mesBase)}; o resto pela média mensal de janeiro a ${mesRotulo(2026, e.mesBase)} com ${pct(e.inflacaoPct)} de inflação.`,
      `Reajuste salarial da equipe atual de ${pct(e.reajustePct)} a partir de ${mesRotulo(2027, e.mesReajuste)}.`,
      e.bonusPorAno == null
        ? 'Bônus: repete o que foi pago em 2026, com o reajuste.'
        : `Bônus: ${e.bonusPorAno.toLocaleString('pt-BR')} por ano × folha mensal dos colaboradores${
            e.bonusSocioArea ? ` + ${e.bonusSocioAreaQtd.toLocaleString('pt-BR')} para os sócios de área` : ', sem os sócios de área'
          } = ${moeda(r.bonus.ano)}, no lugar do bônus pago em 2026.`,
      ...(p.contratacoes.length
        ? p.contratacoes.map(
            (c) =>
              `Contratação: ${c.qtd} × ${c.descricao || 'pessoa'} de ${moeda(c.custoMensal)}/mês a partir de ${mesRotulo(2027, c.mesInicio)}.`,
          )
        : ['Sem contratações previstas.']),
    ],
    fonte: 'Base 2026 do planejamento e premissas do cenário.',
    fonteTecnica: 'src/features/planejamento/utils/planejamentoCalc.ts (simular)',
  }
}

const FONTE_CARTEIRA =
  'Títulos de honorários com vencimento em 2027 já lançados no VIOS; dinheiro novo de 2026 do gráfico da Receita; premissas do cenário.'
const FONTE_CARTEIRA_TEC =
  'receita_previsto_por_departamento_mensal + receita_dinheiro_novo (planejamento/utils/planejamentoCarteira.ts)'

/** Gap (ou folga) entre a meta e a carteira já lançada, as duas sem a inadimplência. */
export function fenixCarteiraFalta(i: { areaNome: string; l: LinhaCarteira; inadimplenciaPct: number }): FenixExplicacao {
  const { l } = i
  const falta = l.faltaTrazer > 0
  return {
    tela: `${TELA} › Metas 2027`,
    titulo: `${falta ? 'Gap' : 'Folga'} da carteira para a meta 2027 — ${i.areaNome}`,
    valor: moeda(Math.abs(l.faltaTrazer)),
    resumo: falta
      ? `A carteira já lançada no VIOS deixa ${i.areaNome} ${moeda(l.faltaTrazer)} abaixo da meta: é o que ainda precisa ser trazido.`
      : `Só com a carteira já lançada no VIOS, ${i.areaNome} passa da meta em ${moeda(-l.faltaTrazer)}.`,
    formula: 'Gap = (Meta 2027 - Inadimplência) − (Carteira VIOS - Inadimplência)',
    conta: [
      { rotulo: 'Meta de receita 2027', valor: moeda(l.meta), numero: l.meta },
      { rotulo: `Inadimplência da meta (${pct(i.inadimplenciaPct)})`, valor: moeda(l.meta - l.metaEntra), numero: l.meta - l.metaEntra, operador: '−' },
      { rotulo: 'Meta 2027 - Inadimplência', valor: moeda(l.metaEntra), numero: l.metaEntra, operador: '=', tipo: 'info' },
      { rotulo: 'Carteira 2027 lançada no VIOS', valor: moeda(l.carteira), numero: l.carteira, operador: '−' },
      { rotulo: `Inadimplência (${pct(i.inadimplenciaPct)} da carteira)`, valor: moeda(l.inadimplencia), numero: l.inadimplencia, operador: '+' },
      { rotulo: falta ? 'Gap' : 'Folga (negativo)', valor: moeda(l.faltaTrazer), numero: l.faltaTrazer, operador: '=', tipo: 'total' },
    ],
    regras: [
      'Não conta com o dinheiro novo: mostra tudo o que falta para a meta além dos títulos já lançados. A segunda tabela desconta também o dinheiro novo no ritmo de 2026.',
      'A carteira é o valor dos títulos como estão no VIOS, sem reajuste de contrato que ainda não foi lançado.',
    ],
    fonte: FONTE_CARTEIRA,
    fonteTecnica: FONTE_CARTEIRA_TEC,
  }
}

/** Gap (ou folga) entre a meta e o que a carteira e o dinheiro novo devem trazer. */
export function fenixCarteiraGap(i: { areaNome: string; l: LinhaCarteira; inadimplenciaPct: number }): FenixExplicacao {
  const { l } = i
  const falta = l.gap > 0
  return {
    tela: `${TELA} › Metas 2027`,
    titulo: `${falta ? 'Gap' : 'Folga'} para a meta 2027 — ${i.areaNome}`,
    valor: moeda(Math.abs(l.gap)),
    resumo: falta
      ? `Mesmo repetindo o dinheiro novo de 2026, ${i.areaNome} ainda fica ${moeda(l.gap)} abaixo da meta.`
      : `Com a carteira já lançada e o dinheiro novo no ritmo de 2026, ${i.areaNome} passa da meta em ${moeda(-l.gap)}.`,
    formula: 'Gap = (meta 2027 − carteira) × (1 − inadimplência) − dinheiro novo recebido em 2026',
    conta: [
      { rotulo: 'Meta de receita 2027', valor: moeda(l.meta), numero: l.meta },
      { rotulo: `Inadimplência da meta (${pct(i.inadimplenciaPct)})`, valor: moeda(l.meta - l.metaEntra), numero: l.meta - l.metaEntra, operador: '−' },
      { rotulo: 'Meta 2027 - Inadimplência', valor: moeda(l.metaEntra), numero: l.metaEntra, operador: '=', tipo: 'info' },
      { rotulo: 'Carteira 2027 lançada no VIOS', valor: moeda(l.carteira), numero: l.carteira, operador: '−' },
      { rotulo: `Inadimplência (${pct(i.inadimplenciaPct)} da carteira)`, valor: moeda(l.inadimplencia), numero: l.inadimplencia, operador: '+' },
      { rotulo: 'Falta trazer', valor: moeda(l.faltaTrazer), numero: l.faltaTrazer, operador: '=', tipo: 'info' },
      {
        rotulo: 'Dinheiro novo recebido em 2026',
        valor: moeda(l.dinheiroNovo.recebido),
        numero: l.dinheiroNovo.recebido,
        operador: '−',
        detalhe: `${l.dinheiroNovo.receitas} receitas novas; ${moeda(l.dinheiroNovo.faturado)} faturado`,
      },
      { rotulo: falta ? 'Gap' : 'Folga (negativo)', valor: moeda(l.gap), numero: l.gap, operador: '=', tipo: 'total' },
    ],
    regras: [
      'Mesma leitura da planilha "Resumo Projeção 2027": dinheiro novo necessário = meta − carteira, comparado com o dinheiro novo de 2026. Aqui a inadimplência da premissa é descontada da meta e da carteira, porque o dinheiro novo já é o recebido.',
      'Dinheiro novo = clientes novos no ano e séries parceladas novas de êxito ou spot de clientes antigos, sem sucumbência. É o valor recebido, por isso não desconta inadimplência de novo.',
      'A carteira é o valor dos títulos como estão no VIOS, sem reajuste de contrato que ainda não foi lançado.',
    ],
    fonte: FONTE_CARTEIRA,
    fonteTecnica: FONTE_CARTEIRA_TEC,
  }
}

/** Receita em que a área paga o próprio custo e a parte dela no escritório. */
export function fenixCarteiraEquilibrio(i: {
  areaNome: string
  l: LinhaCarteira
  e: Pick<PremissasEscritorio, 'aliquotaPct' | 'irpjPct' | 'csllPct' | 'reajustePct'>
  escritorio: boolean
}): FenixExplicacao {
  const { l } = i
  const c = l.custos
  const eq = l.equilibrio ?? 0
  const comissoes = (eq * l.comissaoPct) / 100
  const irpj = (eq * l.irpjReceitaPct) / 100
  const csll = (eq * l.csllReceitaPct) / 100
  const imposto = c ? eq - c.total - comissoes - irpj - csll : 0
  return {
    tela: `${TELA} › Metas 2027`,
    titulo: `Receita de equilíbrio 2027 — ${i.areaNome}`,
    valor: l.equilibrio == null ? '—' : moeda(l.equilibrio),
    resumo: `Receita bruta (recebida) mínima para ${i.areaNome} pagar todos os custos e impostos de 2027, com resultado zero depois de IRPJ e CSLL.`,
    formula: 'Equilíbrio = (pessoas + demais + Controladoria + indiretas + pró-labore) ÷ (1 − alíquota − % de comissões − (1 − alíquota) × (IRPJ + CSLL))',
    conta: c
      ? [
          { rotulo: 'Pessoas e demais despesas das áreas', valor: moeda(c.diretos), numero: c.diretos },
          { rotulo: 'Controladoria rateada', valor: moeda(c.controladoria), numero: c.controladoria, operador: '+' },
          {
            rotulo: 'Despesas indiretas',
            valor: moeda(c.indiretas),
            numero: c.indiretas,
            operador: '+',
            detalhe: i.escritorio || l.profissionais == null ? undefined : `pela parte de ${l.profissionais.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} profissionais`,
          },
          { rotulo: 'Pró-labore dos sócios e outros', valor: moeda(c.socios), numero: c.socios, operador: '+', detalhe: i.escritorio ? undefined : 'pela participação na meta de receita' },
          { rotulo: `Impostos (${pct(i.e.aliquotaPct, 2)} da receita)`, valor: moeda(imposto), numero: imposto, operador: '+' },
          { rotulo: `Comissões (${pct(l.comissaoPct, 2)} da receita)`, valor: moeda(comissoes), numero: comissoes, operador: '+' },
          { rotulo: `IRPJ (${pct(i.e.irpjPct, 2)} da receita − impostos)`, valor: moeda(irpj), numero: irpj, operador: '+' },
          { rotulo: `CSLL (${pct(i.e.csllPct, 2)} da receita − impostos)`, valor: moeda(csll), numero: csll, operador: '+' },
          { rotulo: 'Receita de equilíbrio', valor: moeda(eq), numero: eq, operador: '=', tipo: 'total' },
        ]
      : [],
    regras: [
      ...(c ? [] : ['Sem o nº de profissionais por área não dá para ratear as despesas indiretas.']),
      `Custos de 2027 com as premissas do cenário: projeção das despesas por conta, reajuste salarial de ${pct(i.e.reajustePct)}, bônus e contratações.`,
      'Rateio como na planilha "Resultado DL 2027": indiretas pelo nº de profissionais (hoje + média das contratações) e pró-labore dos sócios pela receita.',
      'Compare com o que deve entrar (meta e carteira depois da inadimplência), não com a receita projetada.',
      'IRPJ e CSLL entram porque no lucro presumido incidem sobre a receita, mesmo sem lucro. É o critério da planilha de hipóteses: a receita que zera o resultado depois de IR e CSLL.',
      'Não inclui distribuição de lucros, investimentos nem movimentações financeiras.',
    ],
    fonte: FONTE_CARTEIRA,
    fonteTecnica: FONTE_CARTEIRA_TEC,
  }
}

/** Qualquer linha do DRE do planejamento. */
export function fenixLinhaCaixa(i: {
  tela: string
  linha: LinhaCaixa
  linhas: readonly LinhaCaixa[]
  anterior: string
  atual: string
  regras: string[]
}): FenixExplicacao {
  const { linha: l } = i
  const nome = nomeLinhaCaixa(l.label)
  const texto = TEXTO_DRE[l.key]
  const valor = (v: number | null) => (v == null ? '—' : moeda(v))
  const conta: FenixLinha[] = contaLinhaDre(l, i.linhas)
  if (l.atual != null) {
    conta.push({
      rotulo: conta.length > 0 ? nome : `${nome} em ${i.atual}`,
      valor: moeda(l.atual),
      numero: l.atual,
      operador: conta.length > 0 ? '=' : undefined,
      tipo: 'total',
    })
  }
  const p = pctReceitaLiquida(l.atual, i.linhas.find((x) => x.key === 'receita_liquida')?.atual ?? null)
  if (p != null && l.key !== 'receita_liquida') {
    conta.push({ rotulo: l.margem ?? '% da Receita Líquida', valor: pct(p), numero: p, tipo: 'info', detalhe: `${nome} ÷ Receita Líquida × 100` })
  }
  const v = l.atual == null || l.anterior == null ? null : variacaoPct(l.atual, l.anterior)
  conta.push({
    rotulo: `${nome} em ${i.anterior}`,
    valor: valor(l.anterior),
    numero: l.anterior ?? undefined,
    tipo: 'info',
    detalhe: v == null ? undefined : `variação de ${v > 0 ? '+' : ''}${pct(v)}`,
  })
  return {
    tela: `${TELA} › ${i.tela}`,
    titulo: `${nome} — ${i.atual}`,
    valor: valor(l.atual),
    resumo: texto.resumo,
    formula: texto.formula,
    conta,
    regras: [
      REGRA_ORDEM_DRE,
      'Mesmas linhas do DRE de Receita › Custos e DL. Base caixa: data de pagamento.',
      'Repasses a terceiros e transferências entre contas do próprio escritório ficam fora da conta.',
      ...i.regras,
    ],
    fonte: 'Títulos recebidos e pagos no VIOS; em 2027, premissas do cenário.',
    fonteTecnica: 'receita_resultado_caixa_mensal + planejamento_opex_blocos_mensal (planejamento/utils/planejamentoCaixa.ts)',
  }
}

export function fenixValor(i: {
  tela: string
  titulo: string
  valor: string
  resumo: string
  formula?: string
  conta?: FenixLinha[]
  regras?: string[]
  fonte?: string
  fonteTecnica?: string
}): FenixExplicacao {
  return { ...i, tela: `${TELA} › ${i.tela}` }
}
