/**
 * Cenários prontos do simulador 2027, ancorados no crescimento de 2025 para 2026. Meta em R$ por área fica em cenário
 * salvo no banco, nunca aqui: este repositório é público.
 *
 * - Receita: meta do escritório = fator × crescimento 25→26 (Consolidar 0,6×; Manter o ritmo 1×; Acelerar 1,3×),
 *   arredondada para o % inteiro. Todas as áreas no automático (crescem o mesmo % e fecham a meta).
 * - Despesas e pessoas: as da planilha de orçamento, por conta e centro de custo, sem ajuste.
 * - Só o Acelerar passa disso: demais despesas +5%, estrutura e Controladoria +3% e mais equipe. Em 25→26 o custo de
 *   pessoas das áreas que continuam cresceu uma fração (k) do crescimento da receita; o cenário mantém essa proporção e
 *   o que a planilha não cobrir vira "ajustes na equipe atual" (capacidade), nunca negativo.
 *
 * Funções puras (imports com .ts) para rodar com `node --test`.
 */
import { AREA_KEYS, AREA_KEYS_2027, soma } from './areasPlanejamento.ts'
import type { BaseAno } from './planejamentoBase.ts'
import { simular, type Premissas } from './planejamentoCalc.ts'

export type ModeloId = 'consolidar' | 'ritmo' | 'acelerar'


export type ModeloCenario = {
  id: ModeloId
  /** Nome curto (ex.: "Acelerar"). */
  rotulo: string
  /** Nome do cenário com o % (ex.: "Acelerar (+35%)"). */
  nome: string
  crescimentoPct: number
  descricao: string
  /** Múltiplo do crescimento 25→26. */
  fator: number
  premissas: Premissas
}

export type Historico = {
  /** Crescimento da receita do escritório 2025→2026 (áreas + sem área), em %. */
  receitaPct: number | null
  /** Crescimento do custo de pessoas das áreas que continuam em 2027, 2025→2026, em %. */
  pessoasPct: number | null
  /** Quanto do crescimento da receita virou custo de pessoas (pessoas% ÷ receita%), entre 0 e 1. */
  proporcaoPessoas: number
}

const totalReceita = (b: BaseAno) => soma(AREA_KEYS.map((k) => soma(b.areas[k].receita))) + soma(b.semArea)
const totalPessoas = (b: BaseAno) => soma(AREA_KEYS_2027.map((k) => soma(b.areas[k].pessoas)))
const arred = (v: number, passo: number) => Math.round(v / passo) * passo

export function historico25a26(base2025: BaseAno, base2026: BaseAno): Historico {
  const r25 = totalReceita(base2025)
  const p25 = totalPessoas(base2025)
  const receitaPct = r25 > 0 ? (totalReceita(base2026) / r25 - 1) * 100 : null
  const pessoasPct = p25 > 0 ? (totalPessoas(base2026) / p25 - 1) * 100 : null
  const proporcaoPessoas =
    receitaPct != null && pessoasPct != null && receitaPct > 0 ? Math.min(1, Math.max(0, pessoasPct / receitaPct)) : 0.5
  return { receitaPct, pessoasPct, proporcaoPessoas }
}

const DEF: { id: ModeloId; nome: string; fator: number; maisEquipe?: boolean; despesas: { demais: number; estrutura: number; controladoria: number }; descricao: string }[] = [
  {
    id: 'consolidar',
    nome: 'Consolidar',
    fator: 0.6,
    despesas: { demais: 0, estrutura: 0, controladoria: 0 },
    descricao: '60% do ritmo de 25→26: consolida a carteira de 2026, com as despesas da planilha de orçamento.',
  },
  {
    id: 'ritmo',
    nome: 'Manter o ritmo',
    fator: 1,
    despesas: { demais: 0, estrutura: 0, controladoria: 0 },
    descricao: 'Repete o crescimento de 25→26 na receita, com as despesas da planilha de orçamento.',
  },
  {
    id: 'acelerar',
    nome: 'Acelerar',
    fator: 1.3,
    maisEquipe: true,
    despesas: { demais: 5, estrutura: 3, controladoria: 3 },
    descricao: '30% acima do ritmo de 25→26: mais equipe, despesas e estrutura do que a planilha de orçamento prevê.',
  },
]

/** Os três cenários prontos, montados sobre as premissas padrão (alíquota e inadimplência do escritório). */
export function modelosCenario(h: Historico, padrao: Premissas, base2026: BaseAno): ModeloCenario[] {
  const base = h.receitaPct ?? 0
  const pessoas26 = totalPessoas(base2026)
  return DEF.map((d) => {
    const cresc = Math.round(base * d.fator)
    const p: Premissas = structuredClone(padrao)
    p.escritorio = {
      ...p.escritorio,
      crescimentoReceitaPct: cresc,
      metaReceita: null,
      variacaoControladoriaPct: d.despesas.controladoria,
      variacaoEstruturaPct: d.despesas.estrutura,
      distribuicao: 'sazonal',
    }
    for (const k of AREA_KEYS) {
      p.areas[k] = {
        crescimentoPct: null,
        metaReceita: null,
        receitaNova: 0,
        variacaoPessoasPct: 0,
        variacaoDemaisPct: d.despesas.demais,
        comissaoPct: null,
        contratacoes: [],
      }
    }
    if (d.maisEquipe) {
      // Custo de pessoas sobe k × crescimento; o que a projeção por conta não cobre é capacidade da equipe.
      const projetado = soma(simular(base2026, p).escritorio.pessoas)
      const alvo = pessoas26 * (1 + (h.proporcaoPessoas * cresc) / 100)
      const capacidade = projetado > 0 ? Math.max(0, arred((alvo / projetado - 1) * 100, 0.5)) : 0
      for (const k of AREA_KEYS) p.areas[k].variacaoPessoasPct = capacidade
    }
    const sinal = cresc >= 0 ? '+' : ''
    return {
      id: d.id,
      rotulo: d.nome,
      nome: `${d.nome} (${sinal}${cresc}%)`,
      crescimentoPct: cresc,
      descricao: d.descricao,
      fator: d.fator,
      premissas: p,
    }
  })
}
