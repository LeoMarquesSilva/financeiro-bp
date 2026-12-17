/**
 * Títulos pagos no VIOS: a linha do DRE de cada um e as despesas de 2026 que não se repetem em 2027.
 *
 * Despesa que não se repete = título de 2026 com um dos textos da premissa na descrição (ex.: "10 anos", a festa
 * do escritório). Continua no resultado de 2026 e sai da base da projeção de 2027 (planejamentoDespesas).
 *
 * Funções puras (imports com .ts) para rodar com `node --test`.
 */
import { ehCompensacao, linhaDoTitulo, type LinhaDoTitulo, type TituloPago } from '../../receita/utils/receitaResultadoCaixa.ts'
import { AREAS_PLANEJAMENTO, type AreaKey } from './areasPlanejamento.ts'

/** Título pago, como vem do VIOS. */
export type PlanPagamentoRow = TituloPago & { mes: number; descricao: string | null; valor: number }

export type LinhaPaga = Exclude<LinhaDoTitulo, 'areas'> | 'pessoas' | 'demais'

/** Linha do DRE de um título pago; null = fora do DRE (repasses, transferências entre contas e conta corrente de clientes). */
export function linhaDoPagamento(r: Omit<PlanPagamentoRow, 'mes' | 'valor'>, contasPessoas: readonly string[]): LinhaPaga | null {
  if (ehCompensacao(r.departamento)) return null
  const linha = linhaDoTitulo(r)
  if (linha !== 'areas') return linha
  return contasPessoas.some((p) => (r.conta_numero ?? '').startsWith(p)) || /folha/i.test(r.descricao ?? '') ? 'pessoas' : 'demais'
}

export const nomeCentro = (departamento: string | null): string => {
  if (!departamento) return 'Sem departamento'
  const area = AREAS_PLANEJAMENTO.find((a) => a.departamento === departamento)
  return area ? area.nome : departamento === 'Operações Legais' ? 'Operações Legais (Controladoria)' : departamento
}

/** "5.6.02.000" → "5.6.02". */
export const contaCurta = (conta: string) => conta.trim().replace(/(\.000)+$/, '')

/** Bloco de custo que a projeção de 2027 calcula a partir de 2026. */
export type BlocoCusto = 'controladoria' | 'estrutura' | 'socios' | `${AreaKey}.${'pessoas' | 'demais'}`

const CONTA_BONUS = '8.2.01'

/** Bloco de custo do título; null = não é projetado a partir de 2026 (impostos e comissões são % da receita; o bônus tem premissa própria). */
export function blocoDoPagamento(r: Omit<PlanPagamentoRow, 'mes' | 'valor'>, contasPessoas: readonly string[]): BlocoCusto | null {
  if ((r.conta_numero ?? '').startsWith(CONTA_BONUS)) return null
  const linha = linhaDoPagamento(r, contasPessoas)
  if (linha === 'controladoria' || linha === 'estrutura' || linha === 'socios') return linha
  if (linha !== 'pessoas' && linha !== 'demais') return null
  const area = AREAS_PLANEJAMENTO.find((a) => a.departamento === r.departamento)
  return area && !area.encerrada ? `${area.key}.${linha}` : null
}

export type TituloCusto = { mes: number; bloco: BlocoCusto; centro: string; conta: string; nomeConta: string; descricao: string; valor: number }

/** Títulos dos meses fechados que entram na base da projeção. */
export function montarTitulosCusto(pagamentos: readonly PlanPagamentoRow[], ultimoMesFechado: number, contasPessoas: readonly string[]): TituloCusto[] {
  return pagamentos.flatMap((r) => {
    const bloco = r.mes >= 1 && r.mes <= ultimoMesFechado ? blocoDoPagamento(r, contasPessoas) : null
    if (!bloco) return []
    return [{ mes: r.mes, bloco, centro: nomeCentro(r.departamento), conta: r.conta_numero ?? '', nomeConta: r.plano_contas ?? '', descricao: r.descricao ?? '', valor: r.valor }]
  })
}

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')

/** Textos curtos demais pegariam despesa recorrente sem querer. */
export const TERMO_MINIMO = 3

/** Textos da premissa sem vazios, curtos demais nem repetidos. */
export function limparTermos(termos: readonly unknown[]): string[] {
  const out: string[] = []
  for (const t of termos) {
    const texto = typeof t === 'string' ? t.trim().replace(/\s+/g, ' ') : ''
    if (norm(texto).length >= TERMO_MINIMO && !out.some((x) => norm(x) === norm(texto))) out.push(texto)
  }
  return out
}

/** O texto da premissa que aparece na descrição, como palavra inteira no começo ("10 anos" não pega "110 anos"). */
export function termoNaDescricao(descricao: string | null, termos: readonly string[]): string | null {
  if (termos.length === 0) return null
  const d = norm(descricao ?? '')
  return (
    termos.find((t) => {
      const alvo = norm(t)
      for (let i = d.indexOf(alvo); i >= 0; i = d.indexOf(alvo, i + 1)) if (i === 0 || !/[a-z0-9]/.test(d[i - 1])) return true
      return false
    }) ?? null
  )
}

export type TituloNaoRecorrente = TituloCusto & { termo: string }

/** Títulos de 2026 que os textos da premissa tiram da base de 2027. */
export function naoRecorrentes(titulos: readonly TituloCusto[], termos: readonly string[]): TituloNaoRecorrente[] {
  return titulos.flatMap((t) => {
    const termo = termoNaDescricao(t.descricao, termos)
    return termo ? [{ ...t, termo }] : []
  })
}
