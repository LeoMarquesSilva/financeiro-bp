/**
 * Carteira já lançada + dinheiro novo × meta 2027, por área: quanto da meta já está nos títulos do
 * VIOS, quanto falta trazer e se a área tem mostrado capacidade de trazer isso.
 *
 * Mesma lógica da planilha "Resumo Projeção 2027" (dinheiro novo necessário = meta − carteira;
 * comparado com o dinheiro novo recebido em 2026), com as premissas do cenário:
 *
 * Meta e carteira são o que será faturado; a inadimplência do cenário é descontada das duas, e a conta
 * toda é feita no que deve entrar em caixa (o dinheiro novo de 2026 já é o recebido):
 *
 *   meta que deve entrar     = meta 2027 × (1 − inadimplência)
 *   carteira que deve entrar = carteira VIOS 2027 × (1 − inadimplência)
 *   falta trazer             = meta que deve entrar − carteira que deve entrar
 *   gap                      = falta trazer − dinheiro novo recebido em 2026 (negativo = folga)
 *
 * Receita de equilíbrio = receita recebida em que a área paga o próprio custo, a parte dela no escritório e
 * todos os impostos, com resultado zero depois de IRPJ e CSLL:
 *
 *   (pessoas + demais + Controladoria + indiretas por nº de profissionais + pró-labore por receita)
 *   ÷ (1 − alíquota − % de comissões da área − (1 − alíquota) × (IRPJ + CSLL))
 *
 * IRPJ e CSLL entram porque no lucro presumido incidem sobre a receita, com ou sem lucro. É o mesmo critério da
 * planilha de hipóteses, em que a receita de equilíbrio é a que zera o resultado depois de IR e CSLL.
 *
 * Os custos já vêm com reajuste e inflação das premissas (`simular`). Rateio igual ao da planilha
 * "Resultado DL 2027": indiretas pelo nº de profissionais e parcela dos sócios pela receita.
 *
 * Funções puras (imports com .ts) para rodar com `node --test`.
 */
import { AREA_KEYS_2027, soma, type AreaKey } from './areasPlanejamento.ts'
import type { ResultadoSimulacao } from './planejamentoCalc.ts'

export type DinheiroNovoArea = {
  /** Recebido no ano (já sem inadimplência): é a capacidade usada na conta. */
  recebido: number
  faturado: number
  /** Receitas novas com valor recebido. */
  receitas: number
}

export type DadosCarteira = {
  /** Títulos de honorários com vencimento em 2027 já lançados no VIOS. */
  carteira: Partial<Record<AreaKey, number>>
  /** Carteira de departamentos sem meta em 2027 (fica fora da conta das áreas). */
  carteiraSemArea: number
  dinheiroNovo: Partial<Record<AreaKey, DinheiroNovoArea>>
  /** Dinheiro novo de áreas sem meta em 2027 (encerradas). */
  dinheiroNovoSemArea: number
  /** Profissionais de hoje por área (null = sem dado). */
  profissionais: Partial<Record<AreaKey, number | null>>
}

export type CustosEquilibrio = {
  diretos: number
  controladoria: number
  indiretas: number
  socios: number
  total: number
}

export type LinhaCarteira = {
  receita2026: number
  /** Meta de receita projetada e o que deve entrar dela, depois da inadimplência. */
  meta: number
  metaEntra: number
  carteira: number
  /** Inadimplência descontada da carteira. */
  inadimplencia: number
  /** Carteira que deve entrar, depois da inadimplência. */
  carteiraLiquida: number
  /** Meta que deve entrar − carteira que deve entrar (negativo = a carteira já passa da meta). */
  faltaTrazer: number
  dinheiroNovo: DinheiroNovoArea
  /** Falta trazer − dinheiro novo de 2026: positivo = gap; negativo = folga. */
  gap: number
  /** Quanto a carteira e o dinheiro novo cobrem da meta que deve entrar (%). */
  coberturaPct: number | null
  custos: CustosEquilibrio | null
  /** Comissões usadas no equilíbrio (% da receita). */
  comissaoPct: number
  /** IRPJ e CSLL usados no equilíbrio, em % da receita recebida: (1 − alíquota) × % efetivo. */
  irpjReceitaPct: number
  csllReceitaPct: number
  /** null = sem nº de profissionais para ratear as indiretas. */
  equilibrio: number | null
  /** Profissionais 2027 (hoje + média das contratações no ano). */
  profissionais: number | null
}

export type CarteiraMeta = {
  areas: Partial<Record<AreaKey, LinhaCarteira>>
  escritorio: LinhaCarteira
  /** Soma só dos gaps das áreas que não fecham (a folga de uma área não cobre a outra). */
  gapSemCompensar: number
  areasComGap: AreaKey[]
}

const SEM_DINHEIRO_NOVO: DinheiroNovoArea = { recebido: 0, faturado: 0, receitas: 0 }

/** Diferença menor que R$ 1 conta como meta fechada. */
export const temGap = (gap: number) => gap >= 1

type ImpostosEquilibrio = { aliquotaPct: number; irpjPct: number; csllPct: number }

function montarLinha(i: {
  receita2026: number
  meta: number
  carteira: number
  inadimplenciaPct: number
  dinheiroNovo: DinheiroNovoArea
  custos: CustosEquilibrio | null
  impostos: ImpostosEquilibrio
  comissaoPct: number
  profissionais: number | null
}): LinhaCarteira {
  const inadimplencia = (i.carteira * i.inadimplenciaPct) / 100
  const carteiraLiquida = i.carteira - inadimplencia
  const metaEntra = i.meta * (1 - i.inadimplenciaPct / 100)
  const faltaTrazer = metaEntra - carteiraLiquida
  // IRPJ e CSLL são % efetivos sobre receita bruta − impostos (mesma base do DRE).
  const base = 1 - i.impostos.aliquotaPct / 100
  const irpjReceitaPct = base * i.impostos.irpjPct
  const csllReceitaPct = base * i.impostos.csllPct
  const liquido = 1 - (i.impostos.aliquotaPct + i.comissaoPct + irpjReceitaPct + csllReceitaPct) / 100
  return {
    receita2026: i.receita2026,
    meta: i.meta,
    metaEntra,
    carteira: i.carteira,
    inadimplencia,
    carteiraLiquida,
    faltaTrazer,
    dinheiroNovo: i.dinheiroNovo,
    gap: faltaTrazer - i.dinheiroNovo.recebido,
    coberturaPct: metaEntra > 0 ? ((carteiraLiquida + i.dinheiroNovo.recebido) / metaEntra) * 100 : null,
    custos: i.custos,
    comissaoPct: i.comissaoPct,
    irpjReceitaPct,
    csllReceitaPct,
    equilibrio: i.custos && liquido > 0 ? i.custos.total / liquido : null,
    profissionais: i.profissionais,
  }
}

export function carteiraMeta(
  resultado: ResultadoSimulacao,
  premissas: { inadimplenciaMetaPct: number } & ImpostosEquilibrio,
  dados: DadosCarteira,
): CarteiraMeta {
  const esc = resultado.escritorio
  const r = (k: AreaKey) => resultado.areas[k]
  const profissionais = (k: AreaKey): number | null => {
    const hoje = dados.profissionais[k]
    const novos = soma(r(k).novasPessoas) / 12
    return hoje == null ? (novos > 0 ? novos : null) : hoje + novos
  }
  const totalProf = soma(AREA_KEYS_2027.map((k) => profissionais(k) ?? 0))
  const totalSocios = soma(esc.caixa.socios)
  const totalIndiretas = soma(esc.caixa.estrutura)

  const custosDe = (diretos: number, controladoria: number, indiretas: number, socios: number): CustosEquilibrio => ({
    diretos,
    controladoria,
    indiretas,
    socios,
    total: diretos + controladoria + indiretas + socios,
  })

  const areas: Partial<Record<AreaKey, LinhaCarteira>> = {}
  for (const k of AREA_KEYS_2027) {
    const a = r(k)
    const prof = profissionais(k)
    areas[k] = montarLinha({
      receita2026: a.receitaBaseAno,
      meta: a.receitaAno,
      carteira: dados.carteira[k] ?? 0,
      inadimplenciaPct: premissas.inadimplenciaMetaPct,
      dinheiroNovo: dados.dinheiroNovo[k] ?? SEM_DINHEIRO_NOVO,
      custos:
        totalProf > 0
          ? custosDe(
              soma(a.pessoas) + soma(a.demais),
              soma(a.controladoria),
              (totalIndiretas * (prof ?? 0)) / totalProf,
              esc.receitaAno > 0 ? (totalSocios * a.receitaAno) / esc.receitaAno : 0,
            )
          : null,
      impostos: premissas,
      comissaoPct: a.comissaoPct,
      profissionais: prof,
    })
  }
  const linhas = AREA_KEYS_2027.map((k) => areas[k]!)
  const dn = (campo: keyof DinheiroNovoArea) => soma(linhas.map((l) => l.dinheiroNovo[campo]))
  const escritorio = montarLinha({
    receita2026: resultado.desdobramento.receitaBase,
    meta: esc.receitaAno,
    carteira: soma(linhas.map((l) => l.carteira)),
    inadimplenciaPct: premissas.inadimplenciaMetaPct,
    dinheiroNovo: { recebido: dn('recebido'), faturado: dn('faturado'), receitas: dn('receitas') },
    custos: custosDe(soma(esc.pessoas) + soma(esc.demais), soma(esc.controladoria), totalIndiretas, totalSocios),
    impostos: premissas,
    comissaoPct: esc.receitaBrutaAno > 0 ? (soma(esc.comissoes) / esc.receitaBrutaAno) * 100 : 0,
    profissionais: totalProf > 0 ? totalProf : null,
  })
  const areasComGap = AREA_KEYS_2027.filter((k) => temGap(areas[k]!.gap))
  return { areas, escritorio, gapSemCompensar: soma(areasComGap.map((k) => areas[k]!.gap)), areasComGap }
}
