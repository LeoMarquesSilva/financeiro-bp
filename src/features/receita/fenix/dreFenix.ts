/**
 * Fênix do DRE: o que é cada linha e a conta dos subtotais. Usado em Receita › Custos, DL › Resultado de caixa
 * e Planejamento 2027, para a explicação ser a mesma nas três telas.
 */
import type { FenixLinha } from '../../../shared/fenix/fenix.types.ts'
import { formatCurrency } from '../../../shared/utils/format.ts'
import { nomeLinhaDre, type DreLinha, type DreLinhaKey } from '../utils/receitaResultadoCaixa.ts'

export const TEXTO_DRE: Record<DreLinhaKey, { resumo: string; formula?: string }> = {
  receita_projetada: { resumo: 'Meta de receita do ano, antes de descontar a inadimplência.' },
  inadimplencia: {
    resumo: 'Parte da receita projetada que não deve ser paga. É descontada da projeção; a receita realizada já é só o que entrou.',
    formula: 'Inadimplência = receita projetada × % da premissa',
  },
  receita: { resumo: 'Honorários recebidos, pela data de pagamento.' },
  impostos: { resumo: 'Impostos e taxas pagos. No Simples Nacional, o DAS já inclui IRPJ e CSLL.' },
  comissoes: { resumo: 'Comissões sobre vendas pagas a parceiros e à equipe (contas 4.1).' },
  receita_liquida: {
    resumo: 'O que sobra da receita depois dos impostos e das comissões. É a base das margens, como nas planilhas do DL.',
    formula: 'Receita Líquida = Receita Bruta − impostos e taxas − comissões',
  },
  operacionais: {
    resumo: 'Tudo o que as áreas jurídicas gastam, com pessoas e com o resto, sem as comissões.',
    formula: 'Despesas operacionais = pessoas + demais despesas das áreas',
  },
  pessoas: { resumo: 'Custo das pessoas das áreas jurídicas.' },
  demais: { resumo: 'Despesas das áreas jurídicas que não são de pessoas nem comissões.' },
  controladoria: { resumo: 'Despesas do departamento Operações Legais, inteiras.' },
  margem: {
    resumo: 'O que as áreas deixam para pagar as despesas indiretas, depois das despesas delas e da Controladoria.',
    formula: 'Margem de Contribuição = Receita Líquida − despesas operacionais − Controladoria; % = margem ÷ Receita Líquida',
  },
  indiretas: {
    resumo: 'Despesas que não são de uma área: a estrutura do escritório e o pró-labore dos sócios.',
    formula: 'Despesas indiretas = estrutura + pró-labore dos sócios e outros',
  },
  estrutura: { resumo: 'Facilities, Financeiro, Marketing, RH, TI e Comercial.' },
  socios: {
    resumo:
      'Pró-labore do Gustavo e do Ricardo e o que mais está lançado no nome deles no VIOS (IRRF, viagens, sistemas). A distribuição de lucros não está aqui: tem linha própria.',
  },
  resultado_operacional: {
    resumo: 'Quanto a operação gera de caixa, depois de todas as despesas (OPEX).',
    formula: 'EBITDA = Margem de Contribuição − despesas indiretas (é o mesmo que Receita Bruta − OPEX)',
  },
  irpj: { resumo: 'Imposto de renda do escritório. Em 2025 e 2026 está dentro do DAS (Simples), na linha de impostos e taxas.' },
  csll: { resumo: 'Contribuição social sobre o lucro. Em 2025 e 2026 está dentro do DAS (Simples), na linha de impostos e taxas.' },
  resultado: {
    resumo: 'Resultado do período depois do imposto de renda e da contribuição social.',
    formula: 'Resultado = EBITDA − IRPJ − CSLL',
  },
  financeiro: { resumo: 'Adiantamentos e devoluções de adiantamentos de clientes.' },
  deducoes: { resumo: 'Devoluções de honorários e despesas.' },
  investimentos: { resumo: 'Equipamentos, móveis, reformas e melhorias.' },
  fluxo_caixa_livre: {
    resumo: 'O que sobra do resultado depois das movimentações financeiras, das devoluções e dos investimentos.',
    formula: 'Fluxo de Caixa Livre = Resultado − movimentações financeiras − devoluções − investimentos',
  },
  distribuicao: { resumo: 'Distribuição de lucros, dividendos fixos e retiradas dos sócios.' },
  geracao_caixa_liquida: {
    resumo: 'O que sobra no caixa depois da distribuição de lucros aos sócios.',
    formula: 'Geração de Caixa Líquida = Fluxo de Caixa Livre − distribuição de lucros aos sócios',
  },
}

export const REGRA_COMPENSACAO =
  'A Conta Corrente Clientes fica fora: é conta de compensação (custas e despesas pagas em nome de clientes e depois reembolsadas).'

export const REGRA_ORDEM_DRE = 'Linhas na ordem das planilhas do DL; percentuais sobre a Receita Líquida.'

/** Parcelas de uma linha que é soma ou subtotal de outras (vazio = a linha não se abre). Linhas sem valor ficam fora. */
export function contaLinhaDre(l: DreLinha, linhas: readonly DreLinha[]): FenixLinha[] {
  const out: FenixLinha[] = []
  for (const [key, operador] of l.conta ?? []) {
    const x = linhas.find((y) => y.key === key)
    if (x?.atual == null) continue
    out.push({ rotulo: nomeLinhaDre(x.label), valor: formatCurrency(x.atual), numero: x.atual, operador: out.length === 0 ? undefined : operador })
  }
  return out
}
