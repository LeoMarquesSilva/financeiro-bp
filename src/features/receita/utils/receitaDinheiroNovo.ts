import { RECEITA_DEPARTAMENTO_CORES, mesAbrev } from '../constants'
import type {
  ReceitaAreaChartSlice,
  ReceitaDinheiroNovoOrigem,
  ReceitaDinheiroNovoRow,
} from '../types/receita.types'
import { labelPlanoContas } from './planoContasLabel'
import { departamentoAreaColor, departamentoDataKey, departamentoNormKey } from './receitaColunasChart'
import { isMesFuturo } from './receitaMes'

/**
 * Dinheiro novo: clientes (grupos) cujo 1º título de honorário é do ano, mais as séries parceladas
 * de êxito/spot de clientes antigos iniciadas no ano — ver `receita_dinheiro_novo`. Cada plano de contas do grupo conta como uma "receita nova" (nome na
 * tela; no código ficou `contrato`). Sem base de contratos, só a de recebimentos, não dá para
 * afirmar que é contrato.
 */
export type DinheiroNovoBase = 'faturado' | 'recebido'

/**
 * Ordem e cor fixas por tipo (a cor segue o tipo, nunca a posição).
 * Sucumbência não entra: é receita extraordinária da atuação no processo, não contrato novo —
 * `receita_dinheiro_novo_movimentos` já a exclui.
 */
export const DINHEIRO_NOVO_TIPOS = [
  { key: 'mensal', label: 'Mensal', plano: 'HONORÁRIOS MENSAIS', color: '#2563eb' },
  { key: 'spot', label: 'Spot', plano: 'HONORÁRIOS SPOT', color: '#d97706' },
  { key: 'exito', label: 'Êxito', plano: 'HONORÁRIOS DE ÊXITO', color: '#059669' },
  { key: 'manutencao', label: 'Manutenção', plano: 'HONORÁRIOS DE MANUTENÇÃO', color: '#9333ea' },
  { key: 'hora', label: 'Hora trabalhada', plano: 'HONORÁRIOS POR HORA TRABALHADA', color: '#db2777' },
  { key: 'advocaticios', label: 'Advocatícios', plano: 'HONORÁRIOS ADVOCATÍCIOS', color: '#65a30d' },
] as const

export type DinheiroNovoTipoKey = (typeof DINHEIRO_NOVO_TIPOS)[number]['key']

export function tipoDinheiroNovo(planoContas: string): DinheiroNovoTipoKey {
  const label = labelPlanoContas(planoContas)
  return DINHEIRO_NOVO_TIPOS.find((t) => t.plano === label)?.key ?? 'advocaticios'
}

/**
 * Chave de uma receita nova. Cliente novo: cliente × tipo (planos com grafia diferente do mesmo
 * tipo viram uma só). Cliente antigo: cada série parcelada é uma receita (chave vinda do banco).
 */
export function chaveReceitaNova(row: {
  grupo: string
  plano_contas: string
  receita: string
  origem: ReceitaDinheiroNovoOrigem
}): string {
  if (row.origem === 'cliente_antigo' && row.receita) return row.receita
  return `${row.grupo}\u0000${tipoDinheiroNovo(row.plano_contas)}`
}

export type DinheiroNovoContrato = {
  /** Chave da receita nova (`chaveReceitaNova`). */
  id: string
  origem: ReceitaDinheiroNovoOrigem
  grupo: string
  tipo: DinheiroNovoTipoKey
  /** 1º mês do ano com valor na base escolhida. */
  mesEntrada: number
  /** 1ª parcela: valor do contrato no mês de entrada (é o que vai para a barra). */
  valorEntrada: number
  /** Tudo o que o contrato gerou no ano (entra no valor acumulado mês a mês). */
  valorAno: number
  valorPorMes: Map<number, number>
  /** Valor do mês aberto pela área (departamento) de cada título. */
  areaPorMes: Map<number, Map<string, number>>
}

const VALOR_MINIMO = 0.005

/** Receitas novas com valor na base; entrada = 1º mês com valor. */
export function buildDinheiroNovoContratos(
  rows: ReceitaDinheiroNovoRow[],
  base: DinheiroNovoBase,
): DinheiroNovoContrato[] {
  const porChave = new Map<
    string,
    {
      id: string
      origem: ReceitaDinheiroNovoOrigem
      grupo: string
      tipo: DinheiroNovoTipoKey
      valorPorMes: Map<number, number>
      areaPorMes: Map<number, Map<string, number>>
    }
  >()
  for (const r of rows) {
    const valor = base === 'faturado' ? r.faturado : r.recebido
    if (!valor || r.mes < 1 || r.mes > 12) continue
    const tipo = tipoDinheiroNovo(r.plano_contas)
    const chave = chaveReceitaNova(r)
    const atual = porChave.get(chave) ?? {
      id: chave,
      origem: r.origem,
      grupo: r.grupo,
      tipo,
      valorPorMes: new Map<number, number>(),
      areaPorMes: new Map<number, Map<string, number>>(),
    }
    atual.valorPorMes.set(r.mes, (atual.valorPorMes.get(r.mes) ?? 0) + valor)
    const areas = atual.areaPorMes.get(r.mes) ?? new Map<string, number>()
    areas.set(r.departamento, (areas.get(r.departamento) ?? 0) + valor)
    atual.areaPorMes.set(r.mes, areas)
    porChave.set(chave, atual)
  }

  const contratos: DinheiroNovoContrato[] = []
  for (const c of porChave.values()) {
    const mesesComValor = [...c.valorPorMes.entries()]
      .filter(([, v]) => v > VALOR_MINIMO)
      .map(([m]) => m)
    if (mesesComValor.length === 0) continue
    const valorAno = [...c.valorPorMes.values()].reduce((s, v) => s + v, 0)
    const mesEntrada = Math.min(...mesesComValor)
    contratos.push({ ...c, mesEntrada, valorEntrada: c.valorPorMes.get(mesEntrada) ?? 0, valorAno })
  }
  return contratos.sort((a, b) => b.valorAno - a.valorAno || a.grupo.localeCompare(b.grupo, 'pt-BR'))
}

/**
 * Só a parte de uma área (chave normalizada, ex.: `insolvencia`) de cada receita nova. A receita
 * dividida entre áreas entra em cada área com a sua parte, e a entrada na área é o 1º mês com
 * valor nela. Receita sem valor na área sai.
 */
export function restringirContratosArea(
  contratos: DinheiroNovoContrato[],
  areaKey: string,
): DinheiroNovoContrato[] {
  const out: DinheiroNovoContrato[] = []
  for (const c of contratos) {
    const valorPorMes = new Map<number, number>()
    const areaPorMes = new Map<number, Map<string, number>>()
    for (const [m, areas] of c.areaPorMes) {
      const daArea = new Map<string, number>()
      for (const [area, v] of areas) {
        if (departamentoNormKey(area) === areaKey) daArea.set(area, (daArea.get(area) ?? 0) + v)
      }
      if (daArea.size === 0) continue
      areaPorMes.set(m, daArea)
      valorPorMes.set(m, [...daArea.values()].reduce((s, v) => s + v, 0))
    }
    const mesesComValor = [...valorPorMes.entries()].filter(([, v]) => v > VALOR_MINIMO).map(([m]) => m)
    if (mesesComValor.length === 0) continue
    const mesEntrada = Math.min(...mesesComValor)
    out.push({
      ...c,
      valorPorMes,
      areaPorMes,
      mesEntrada,
      valorEntrada: valorPorMes.get(mesEntrada) ?? 0,
      valorAno: [...valorPorMes.values()].reduce((s, v) => s + v, 0),
    })
  }
  return out
}

/** Áreas com valor nas receitas novas (chave normalizada → nome como vem do VIOS), da maior para a menor. */
export function areasComDinheiroNovo(contratos: DinheiroNovoContrato[]): { key: string; nome: string }[] {
  const tot = new Map<string, { nome: string; valor: number }>()
  for (const c of contratos) {
    for (const areas of c.areaPorMes.values()) {
      for (const [area, v] of areas) {
        const key = departamentoNormKey(area)
        const atual = tot.get(key) ?? { nome: area, valor: 0 }
        atual.valor += v
        tot.set(key, atual)
      }
    }
  }
  return [...tot.entries()]
    .filter(([, a]) => a.valor > VALOR_MINIMO)
    .sort((a, b) => b[1].valor - a[1].valor)
    .map(([key, a]) => ({ key, nome: a.nome }))
}

export type DinheiroNovoPonto = {
  mes: number
  mesLabel: string
  /** 1ª parcela dos contratos que entraram no mês (soma dos tipos visíveis). */
  total: number | null
  /** Tudo o que os clientes novos geraram no mês (1ª parcela + parcelas de quem entrou antes). */
  movimentoMes: number | null
  /** Soma de `movimentoMes` até o mês. */
  acumulado: number | null
  contratosNoMes: number | null
  contratosAcumulados: number | null
  /** Valor acumulado ÷ contratos acumulados. */
  ticketMedio: number | null
  /** 1ª parcela por tipo (`mensal`, `spot`…) e contratos que entraram (`novos_mensal`…). */
  [tipoKey: string]: number | string | null
}

export function novosKey(tipo: DinheiroNovoTipoKey): string {
  return `novos_${tipo}`
}

/** Chave do "+N" por área no ponto (receitas novas com valor na área no mês de entrada). */
export function novosAreaKey(areaDataKey: string): string {
  return `novos_${areaDataKey}`
}

/** Áreas do contrato até o mês (inclusive), da maior para a menor. */
export function areasDoContrato(
  contrato: DinheiroNovoContrato,
  ateMes = 12,
): { area: string; valor: number }[] {
  const tot = new Map<string, number>()
  for (const [m, areas] of contrato.areaPorMes) {
    if (m > ateMes) continue
    for (const [area, v] of areas) tot.set(area, (tot.get(area) ?? 0) + v)
  }
  return [...tot.entries()]
    .filter(([, v]) => Math.abs(v) > VALOR_MINIMO)
    .map(([area, valor]) => ({ area, valor }))
    .sort((a, b) => b.valor - a.valor)
}

/**
 * Fatias por área para as barras: 1ª parcela das receitas novas (tipos visíveis) aberta pela área
 * do título, da área com mais valor para a com menos. Cores = as mesmas da Receita.
 */
export function buildDinheiroNovoAreaSlices(
  contratos: DinheiroNovoContrato[],
  tiposVisiveis: ReadonlySet<DinheiroNovoTipoKey>,
  coresConfig: Record<string, string> = RECEITA_DEPARTAMENTO_CORES,
): ReceitaAreaChartSlice[] {
  const totais = new Map<string, number>()
  for (const c of contratos) {
    if (!tiposVisiveis.has(c.tipo)) continue
    for (const [area, v] of c.areaPorMes.get(c.mesEntrada) ?? []) {
      totais.set(area, (totais.get(area) ?? 0) + v)
    }
  }
  const usadas = new Set<string>()
  return [...totais.entries()]
    .filter(([, v]) => v > VALOR_MINIMO)
    .sort((a, b) => b[1] - a[1])
    .map(([departamento]) => ({
      departamento,
      dataKey: departamentoDataKey(departamento),
      color: departamentoAreaColor(departamento, usadas, coresConfig),
    }))
}

/**
 * Série mês a mês (jan–dez). Barra = 1ª parcela de quem entrou no mês (cada contrato aparece
 * só no mês de entrada); valor acumulado = tudo o que os clientes novos geraram até o mês.
 * No recebido, mês futuro fica vazio; no faturado entram os vencimentos já lançados do ano.
 */
export function buildDinheiroNovoChartData(
  contratos: DinheiroNovoContrato[],
  ano: number,
  base: DinheiroNovoBase,
  tiposVisiveis: ReadonlySet<DinheiroNovoTipoKey>,
  ref = new Date(),
): DinheiroNovoPonto[] {
  const visiveis = contratos.filter((c) => tiposVisiveis.has(c.tipo))
  let acumulado = 0
  let contratosAcumulados = 0

  return Array.from({ length: 12 }, (_, i) => {
    const mes = i + 1
    const ponto: DinheiroNovoPonto = {
      mes,
      mesLabel: mesAbrev(mes),
      total: null,
      movimentoMes: null,
      acumulado: null,
      contratosNoMes: null,
      contratosAcumulados: null,
      ticketMedio: null,
    }
    if (base === 'recebido' && isMesFuturo(ano, mes, ref)) {
      for (const t of DINHEIRO_NOVO_TIPOS) ponto[t.key] = null
      return ponto
    }

    let total = 0
    let novos = 0
    for (const t of DINHEIRO_NOVO_TIPOS) {
      if (!tiposVisiveis.has(t.key)) {
        ponto[t.key] = null
        continue
      }
      const entraram = visiveis.filter((c) => c.tipo === t.key && c.mesEntrada === mes)
      const valor = entraram.reduce((s, c) => s + c.valorEntrada, 0)
      ponto[t.key] = valor
      ponto[novosKey(t.key)] = entraram.length
      total += valor
      novos += entraram.length
    }

    // Mesma 1ª parcela aberta por área (barras no modo "por área").
    for (const c of visiveis) {
      if (c.mesEntrada !== mes) continue
      for (const [area, v] of c.areaPorMes.get(mes) ?? []) {
        const key = departamentoDataKey(area)
        ponto[key] = (Number(ponto[key]) || 0) + v
        if (v > VALOR_MINIMO) ponto[novosAreaKey(key)] = (Number(ponto[novosAreaKey(key)]) || 0) + 1
      }
    }

    const movimentoMes = visiveis.reduce((s, c) => s + (c.valorPorMes.get(mes) ?? 0), 0)
    acumulado += movimentoMes
    contratosAcumulados += novos
    ponto.total = total
    ponto.movimentoMes = movimentoMes
    ponto.acumulado = acumulado
    ponto.contratosNoMes = novos
    ponto.contratosAcumulados = contratosAcumulados
    ponto.ticketMedio = contratosAcumulados > 0 ? acumulado / contratosAcumulados : null
    return ponto
  })
}

export function tipoDinheiroNovoInfo(tipo: DinheiroNovoTipoKey) {
  return DINHEIRO_NOVO_TIPOS.find((t) => t.key === tipo) ?? DINHEIRO_NOVO_TIPOS[0]
}

/** Valor do contrato do início do ano até o mês (inclusive). */
export function valorContratoAteMes(contrato: DinheiroNovoContrato, mes: number): number {
  let total = 0
  for (const [m, v] of contrato.valorPorMes) if (m <= mes) total += v
  return total
}

export type DinheiroNovoResumo = {
  valor: number
  contratos: number
  clientes: number
  ticketMedio: number
}

export function resumoDinheiroNovo(
  contratos: DinheiroNovoContrato[],
  tiposVisiveis: ReadonlySet<DinheiroNovoTipoKey>,
): DinheiroNovoResumo {
  const visiveis = contratos.filter((c) => tiposVisiveis.has(c.tipo))
  const valor = visiveis.reduce((s, c) => s + c.valorAno, 0)
  const clientes = new Set(visiveis.map((c) => c.grupo)).size
  return {
    valor,
    contratos: visiveis.length,
    clientes,
    ticketMedio: visiveis.length > 0 ? valor / visiveis.length : 0,
  }
}

/**
 * Domínio de um eixo oculto que põe a série numa faixa da altura do gráfico
 * (0 = base, 1 = topo): o zero cai em `de` e o máximo em `ate`.
 * As linhas ganham rótulo de valor, então a altura só serve para separá-las.
 */
export function dominioFaixa(maximo: number, de: number, ate: number): [number, number] {
  const max = maximo > 0 ? maximo : 1
  const amplitude = max / (ate - de)
  const min = -de * amplitude
  return [min, min + amplitude]
}
