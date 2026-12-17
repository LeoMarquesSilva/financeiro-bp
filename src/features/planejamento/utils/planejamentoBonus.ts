/**
 * Bônus 2027: nº de bônus por ano × folha mensal, com ou sem os sócios de área.
 *
 * Mesma regra da aba "Bônus" da planilha de base de despesas 2027:
 *   bônus do ano = (folha dos colaboradores × nº de bônus + folha dos sócios de área × nº deles) × (1 + reajuste), em 12 partes
 *
 * - 1 bônus = 1 folha mensal. Folha = honorários de associados e salários (contas 8.1.01 e 8.1.02)
 *   pagos no mês-base das despesas (outubro, como na planilha). Centro cuja folha não continua em 2027 fica fora.
 * - Sócio de área = gestor cadastrado no módulo DL no mês da folha.
 * - O bônus pago em 2026 (conta 8.2.01) já está no custo de pessoas da base; quando a premissa define
 *   o nº de bônus, ele sai da base para não contar duas vezes. Sem definir, 2027 repete o pago em 2026 com o reajuste.
 *
 * Funções puras (imports com .ts) para rodar com `node --test`.
 */
import { AREAS_PLANEJAMENTO, AREA_KEYS, soma, zeros12, type AreaKey } from './areasPlanejamento.ts'
import { regraPlanilha } from './planejamentoDespesas.ts'
import { nomeCentro } from './planejamentoTitulos.ts'

export type BlocoBonus = AreaKey | 'operacoes_legais' | 'estrutura'
export const BLOCOS_BONUS: readonly BlocoBonus[] = [...AREA_KEYS, 'operacoes_legais', 'estrutura']

export type FolhaBloco = {
  /** Folha mensal sem os sócios de área. */
  colaboradores: number
  /** Folha mensal dos sócios de área. */
  socios: number
  /** Bônus já incluído na base 2026, por mês. */
  pago: number[]
}

export type FolhaBonus = {
  /** Mês de 2026 da folha usada. */
  mes: number
  blocos: Record<BlocoBonus, FolhaBloco>
}

export type PremissasBonus = {
  /** null = como em 2026 (repete o que foi pago). */
  bonusPorAno: number | null
  bonusSocioArea: boolean
  bonusSocioAreaQtd: number
}

export type LancamentoPessoa = {
  conta_numero: string
  departamento: string
  fornecedor: string
  mes_pagamento: number | null
  valor_realizado: number
}

const DEPARTAMENTOS_ESTRUTURA = ['Facilities', 'Financeiro', 'Marketing', 'R.H.', 'T.I.', 'Comercial']

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')

function blocoDoDepartamento(departamento: string): BlocoBonus | null {
  const area = AREAS_PLANEJAMENTO.find((a) => a.departamento === departamento)
  if (area) return area.key
  if (departamento === 'Operações Legais') return 'operacoes_legais'
  return DEPARTAMENTOS_ESTRUTURA.includes(departamento) ? 'estrutura' : null
}

const ehFolha = (conta: string) => conta.startsWith('8.1.01') || conta.startsWith('8.1.02')
const ehBonus = (conta: string) => conta.startsWith('8.2.01')

export function montarFolhaBonus(i: {
  lancamentos: readonly LancamentoPessoa[]
  gestores: readonly { nome: string; mes_inicio: number; mes_fim: number }[]
  ultimoMesFechado: number
  /** Mês da folha (sem informar, o último com folha paga). */
  mes?: number
  /** Áreas sem ninguém no cadastro de RH (só parceiro): sem bônus, como na planilha. */
  areasSemEquipe?: readonly string[]
}): FolhaBonus | null {
  const pagos = i.lancamentos.filter((l) => l.mes_pagamento != null && l.mes_pagamento <= i.ultimoMesFechado)
  const folha = pagos.filter(
    (l) =>
      ehFolha(l.conta_numero) && blocoDoDepartamento(l.departamento) != null && regraPlanilha(nomeCentro(l.departamento), l.conta_numero).regra !== 'nao',
  )
  if (folha.length === 0) return null
  const mes = i.mes ?? Math.max(...folha.map((l) => l.mes_pagamento ?? 0))
  const socios = i.gestores.filter((g) => g.mes_inicio <= mes && mes <= g.mes_fim).map((g) => norm(g.nome))
  // O DL guarda o nome curto do gestor; no VIOS a pessoa vem com o nome completo.
  const ehSocio = (nome: string) => socios.some((s) => s !== '' && (norm(nome) === s || norm(nome).startsWith(`${s} `)))
  const blocos = Object.fromEntries(
    BLOCOS_BONUS.map((k) => [k, { colaboradores: 0, socios: 0, pago: zeros12() }]),
  ) as unknown as Record<BlocoBonus, FolhaBloco>
  for (const l of folha) {
    if (l.mes_pagamento !== mes) continue
    const k = blocoDoDepartamento(l.departamento)!
    if (i.areasSemEquipe?.includes(k)) continue
    blocos[k][ehSocio(l.fornecedor) ? 'socios' : 'colaboradores'] += l.valor_realizado
  }
  for (const l of pagos) {
    const k = blocoDoDepartamento(l.departamento)
    if (k && ehBonus(l.conta_numero)) blocos[k].pago[(l.mes_pagamento ?? 1) - 1] += l.valor_realizado
  }
  // A base repete o último mês fechado nos meses projetados; o bônus daquele mês vai junto.
  for (const k of BLOCOS_BONUS) {
    const p = blocos[k].pago
    blocos[k].pago = p.map((v, idx) => (idx + 1 > i.ultimoMesFechado ? p[Math.max(0, i.ultimoMesFechado - 1)] : v))
  }
  return { mes, blocos }
}

export type BonusBloco = {
  colaboradores: number
  socios: number
  /** Bônus do ano (colaboradores + sócios de área), já com o reajuste. */
  ano: number
  /** Bônus de 2026 que sai da base, por mês. */
  pago: number[]
}

const SEM_BONUS: BonusBloco = { colaboradores: 0, socios: 0, ano: 0, pago: zeros12() }

/** Bônus 2027 de um bloco: nº de bônus × folha ou, "como em 2026", o que foi pago. Sem a folha do VIOS, zero. */
export function bonusBloco(folha: FolhaBonus | null | undefined, bloco: BlocoBonus, e: PremissasBonus, variacaoPct: number): BonusBloco {
  if (!folha) return SEM_BONUS
  const f = folha.blocos[bloco]
  const fator = 1 + variacaoPct / 100
  if (e.bonusPorAno == null) {
    const ano = soma(f.pago) * fator
    return { colaboradores: ano, socios: 0, ano, pago: f.pago }
  }
  const colaboradores = f.colaboradores * e.bonusPorAno * fator
  const socios = e.bonusSocioArea ? f.socios * e.bonusSocioAreaQtd * fator : 0
  return { colaboradores, socios, ano: colaboradores + socios, pago: f.pago }
}

/** Nº de bônus que o valor já pago em 2026 representa sobre a folha atual dos colaboradores. */
export function bonusEmbutido2026(folha: FolhaBonus, blocos: readonly BlocoBonus[]): { pago: number; equivalente: number | null } {
  const pago = soma(blocos.map((k) => soma(folha.blocos[k].pago)))
  const mensal = soma(blocos.map((k) => folha.blocos[k].colaboradores))
  return { pago, equivalente: mensal > 0 ? pago / mensal : null }
}
