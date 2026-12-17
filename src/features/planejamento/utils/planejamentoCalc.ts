/**
 * Simulador de metas 2027 (funções puras; a tela e o Excel usam as mesmas regras).
 *
 * Base = 2026 por área e mês (realizado até o último mês fechado + Melhor Estimativa/projeção).
 *
 * Desdobramento da meta (desdobrarCrescimento):
 *   meta do escritório = valor em R$ definido, ou receita 2026 de todas as áreas (inclusive encerradas) × (1 + crescimento%)
 *   área definida em R$: a meta do ano é esse valor (já com a receita nova) e não muda se a receita 2026 mudar;
 *   área definida em %: usa o % dela; áreas no automático crescem todas o mesmo % x, que fecha a meta:
 *   x = (meta − Σ metas das áreas definidas − Σ receita nova das automáticas) ÷ Σ receita 2026 das automáticas − 1
 *   (mínimo −100%). Sem área no automático, a diferença para a meta aparece em `diferenca`.
 *   Sem meta do escritório (cenário antigo): áreas no automático ficam em 0%.
 *
 * Por área, mês m, na ordem do DRE do DL:
 *   receita_m   = receita projetada = meta do ano × peso_m; meta do ano = receita2026_ano × (1 + crescimento%) + receita_nova,
 *                 ou o valor em R$; peso_m = receita2026_m ÷ receita2026_ano (sazonalidade 2026) ou 1/12 (linear)
 *   inadimpl_m  = receita_m × inadimplência%
 *   bruta_m     = receita_m − inadimpl_m: o que deve entrar, comparável com a receita 2026 (recebida)
 *   imposto_m   = bruta_m × alíquota 2027
 *   comissões_m = bruta_m × comissões% da área (a taxa de 2026 ou a definida no cenário)
 *   líquida_m   = bruta − imposto − comissões
 *   pessoas_m   = despesas de pessoal da área × (1 + ajustes na equipe atual%) + bônus ÷ 12
 *                 + Σ contratações (quantidade × custo mensal por pessoa, a partir do mês de início)
 *   demais_m    = demais despesas da área × (1 + ajuste demais%)
 *   As despesas de 2027 (pessoas, demais, Controladoria, estrutura e sócios) vêm por conta e centro de custo, com as
 *   regras da planilha de orçamento e já com o reajuste ou a inflação (planejamentoDespesas). Os % daqui são ajustes sobre elas.
 *   ctrl_m      = Controladoria 2027 do escritório × parte da área no rateio de 2026 (só as áreas ativas: soma 100%)
 *   margem_m    = líquida − pessoas − demais − ctrl   (margem % = margem ÷ receita líquida, como no DL)
 * Área encerrada (ex.: Distressed Deals): sem projeção em 2027 (tudo zero); a receita 2026 dela continua na
 * base do escritório, então o crescimento 27/26 do escritório já reflete a saída.
 * Escritório = o DRE (mesmas linhas do resultado real; ver planejamentoCaixa), com os totais das áreas e:
 *   margem      = Σ margem das áreas
 *   EBITDA_m    = margem − estrutura_m × (1 + ajuste%) − sócios e outros_m × (1 + ajuste%)
 *   IRPJ e CSLL = (receita bruta − impostos) × % efetivo de cada um
 *   resultado_m = EBITDA − IRPJ − CSLL
 *   Fluxo de Caixa Livre_m     = resultado − (movimentações + devoluções + investimentos)2026_m × (1 + variação%)
 *   Geração de Caixa Líquida_m = caixa livre − distribuição2026_m × (1 + variação distribuição%)
 */
import { AREA_KEYS, AREA_KEYS_2027, areaEncerrada, soma, zeros12, type AreaKey } from './areasPlanejamento.ts'
import { taxaComissao, type BaseAno } from './planejamentoBase.ts'
import { bonusBloco, type BonusBloco, type FolhaBonus } from './planejamentoBonus.ts'
import { totalLinhaCaixa, type CaixaAno } from './planejamentoCaixa.ts'
import { DESPESAS_PLANILHA, lerRegrasDespesas, projetarDespesas, type DefinicaoDespesa, type DespesasProjetadas } from './planejamentoDespesas.ts'
import { limparTermos } from './planejamentoTitulos.ts'

export type Distribuicao = 'sazonal' | 'linear'

export type Contratacao = {
  /** Cargo ou descrição livre (ex.: "Advogado pleno"). */
  descricao: string
  qtd: number
  /** Custo mensal por pessoa (salário, encargos e benefícios), já no valor de 2027. */
  custoMensal: number
  /** Mês de 2027 em que a pessoa começa (1 a 12). */
  mesInicio: number
}

export type PremissaArea = {
  /** Crescimento da receita fixado para a área (%); null = automático (a área se ajusta para fechar a meta do escritório). */
  crescimentoPct: number | null
  /** Meta de receita do ano definida em R$; quando existe, vale no lugar do %. Já inclui a receita nova. */
  metaReceita: number | null
  receitaNova: number
  /** Ajustes na equipe atual (%): promoções, mérito, saídas — além do reajuste do escritório. */
  variacaoPessoasPct: number
  /** Ajuste (%) sobre as demais despesas projetadas por conta, que já têm a inflação. */
  variacaoDemaisPct: number
  /** Comissões em % da receita bruta; null = a mesma taxa dos meses fechados de 2026. */
  comissaoPct: number | null
  contratacoes: Contratacao[]
}

export type PremissasEscritorio = {
  /** Meta de crescimento da receita do escritório sobre 2026 (%); null = sem meta (total = soma das áreas). */
  crescimentoReceitaPct: number | null
  /** Meta de receita do escritório definida em R$; quando existe, vale no lugar do %. */
  metaReceita: number | null
  aliquotaPct: number
  reajustePct: number
  mesReajuste: number
  /** Reajuste da folha das despesas indiretas (dissídio), no mesmo mês. */
  reajusteIndiretasPct: number
  /** Inflação das despesas que não são folha. */
  inflacaoPct: number
  /** Último mês de 2026 usado na média e na folha de 2027. */
  mesBase: number
  /** Regras de despesa trocadas no cenário, por "centro|conta"; as outras seguem a planilha. */
  regrasDespesas: Record<string, DefinicaoDespesa>
  /** Bônus por ano para os colaboradores, em folhas mensais (null = como em 2026: repete o que foi pago). */
  bonusPorAno: number | null
  /** Inclui os sócios de área na conta do bônus. */
  bonusSocioArea: boolean
  /** Bônus por ano dos sócios de área, quando incluídos. */
  bonusSocioAreaQtd: number
  /** Ajustes (%) sobre a projeção por conta, que já tem o reajuste e a inflação. */
  variacaoControladoriaPct: number
  variacaoEstruturaPct: number
  /** Pró-labore dos sócios e outros (IRRF dos sócios, gastos avulsos). */
  variacaoSociosPct: number
  /** Investimentos (CAPEX), movimentações financeiras e deduções da receita. */
  variacaoForaOpexPct: number
  /** Distribuição de lucros aos sócios. */
  variacaoDistribuicaoPct: number
  /** Descontada da receita projetada: o que sobra é a Receita Bruta do DRE. */
  inadimplenciaMetaPct: number
  /** IRPJ e CSLL em % efetivo sobre (receita bruta − impostos). Entram depois do EBITDA. */
  irpjPct: number
  csllPct: number
  /** Textos que identificam, na descrição do título, as despesas de 2026 que não se repetem em 2027. */
  naoRecorrentes: string[]
  distribuicao: Distribuicao
}

export type MetaOperacionalPremissa = {
  /** Meta 2027 do escritório (null = sem meta definida). */
  escritorio: number | null
  /** Meta própria por área (ausente/null = herda a do escritório). */
  areas: Record<string, number | null>
}

export type Premissas = {
  versao: 3
  escritorio: PremissasEscritorio
  areas: Record<AreaKey, PremissaArea>
  operacionais: Record<string, MetaOperacionalPremissa>
}

export const PREMISSA_AREA_PADRAO: PremissaArea = {
  crescimentoPct: null,
  metaReceita: null,
  receitaNova: 0,
  variacaoPessoasPct: 0,
  variacaoDemaisPct: 0,
  comissaoPct: null,
  contratacoes: [],
}

export function novaContratacao(mesInicio = 1): Contratacao {
  return { descricao: '', qtd: 1, custoMensal: 0, mesInicio }
}

/** Alíquota de imposto inicial de 2027 (% da receita), definida pela Controladoria em 16/12/2026. Editável no cenário. */
export const ALIQUOTA_INICIAL_PCT = 6.49

/**
 * IRPJ e CSLL iniciais de 2027: % efetivo da planilha "Resultado DL 2027" (lucro presumido) sobre a receita
 * menos os impostos. Editáveis no cenário.
 */
export const IRPJ_INICIAL_PCT = 8.9
export const CSLL_INICIAL_PCT = 3.26

/** Textos na descrição dos gastos só de 2026, que a planilha de orçamento tira de 2027. */
export const NAO_RECORRENTES_INICIAL: readonly string[] = ['10 anos', 'multa ref']

/** A planilha não projeta devoluções, investimentos nem movimentações financeiras em 2027. */
export const FORA_OPEX_INICIAL_PCT = -100

export function premissasPadrao(opts: { aliquotaPct: number; inadimplenciaMetaPct: number }): Premissas {
  return {
    versao: 3,
    escritorio: {
      crescimentoReceitaPct: 0,
      metaReceita: null,
      aliquotaPct: arred(opts.aliquotaPct, 2),
      reajustePct: DESPESAS_PLANILHA.reajustePct,
      mesReajuste: 1,
      reajusteIndiretasPct: DESPESAS_PLANILHA.reajusteIndiretasPct,
      inflacaoPct: DESPESAS_PLANILHA.inflacaoPct,
      mesBase: DESPESAS_PLANILHA.mesBase,
      regrasDespesas: {},
      bonusPorAno: 2,
      bonusSocioArea: true,
      bonusSocioAreaQtd: 1,
      variacaoControladoriaPct: 0,
      variacaoEstruturaPct: 0,
      variacaoSociosPct: 0,
      variacaoForaOpexPct: FORA_OPEX_INICIAL_PCT,
      variacaoDistribuicaoPct: 0,
      inadimplenciaMetaPct: opts.inadimplenciaMetaPct,
      irpjPct: IRPJ_INICIAL_PCT,
      csllPct: CSLL_INICIAL_PCT,
      naoRecorrentes: [...NAO_RECORRENTES_INICIAL],
      distribuicao: 'sazonal',
    },
    areas: Object.fromEntries(
      AREA_KEYS.map((k): [AreaKey, PremissaArea] => [k, { ...PREMISSA_AREA_PADRAO, contratacoes: [] }]),
    ) as Record<AreaKey, PremissaArea>,
    operacionais: {},
  }
}

function num(v: unknown, padrao: number): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : padrao
}

function mes(v: unknown): number {
  const n = Math.round(num(v, 1))
  return Math.min(12, Math.max(1, n))
}

/** Meta em R$ (nunca negativa) ou null quando não definida. */
function valorOuNulo(v: unknown): number | null {
  const n = numOuNulo(v, null)
  return n == null ? null : Math.max(0, n)
}

/** % entre 0 e 99 (99: a receita nunca zera na conta). */
function pctOuNulo(v: unknown, padrao: number | null): number | null {
  const n = numOuNulo(v, padrao)
  return n == null ? null : Math.min(99, Math.max(0, n))
}

/** Área com meta própria (em % ou em R$); as outras ficam no automático. */
export function areaDefinida(p: Pick<PremissaArea, 'crescimentoPct' | 'metaReceita'>): boolean {
  return p.metaReceita != null || p.crescimentoPct != null
}

/** Número ou null (vazio/null = null; ausente = padrão). */
function numOuNulo(v: unknown, padrao: number | null): number | null {
  if (v === undefined) return padrao
  if (v === null || v === '') return null
  return num(v, padrao ?? 0)
}

function lerContratacoes(a: Record<string, unknown>, padrao: readonly Contratacao[]): Contratacao[] {
  if (Array.isArray(a.contratacoes)) {
    return a.contratacoes
      .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object')
      .map((c) => ({
        descricao: typeof c.descricao === 'string' ? c.descricao : '',
        qtd: Math.max(0, Math.round(num(c.qtd, 0))),
        custoMensal: Math.max(0, num(c.custoMensal, 0)),
        mesInicio: mes(c.mesInicio),
      }))
  }
  // Formato antigo (versão 1): uma contratação por área (quantidade, custo e mês de início).
  if (a.contratacoes !== undefined || a.custoContratacao !== undefined) {
    const qtd = Math.max(0, Math.round(num(a.contratacoes, 0)))
    return qtd > 0
      ? [{ descricao: '', qtd, custoMensal: Math.max(0, num(a.custoContratacao, 0)), mesInicio: mes(a.mesInicioContratacao) }]
      : []
  }
  return padrao.map((c) => ({ ...c }))
}

/**
 * Lê premissas salvas (jsonb) completando o que faltar com o padrão.
 * Até a versão 2 a alíquota gravada era a sugestão automática da época (taxa efetiva de 2026);
 * esses cenários abrem com a alíquota padrão da Controladoria. Da versão 3 em diante vale a gravada.
 */
export function normalizarPremissas(raw: unknown, padrao: Premissas): Premissas {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const e = (r.escritorio && typeof r.escritorio === 'object' ? r.escritorio : {}) as Record<string, unknown>
  const aliquotaGravada = num(r.versao, 1) >= 3 ? e.aliquotaPct : undefined
  const areasRaw = (r.areas && typeof r.areas === 'object' ? r.areas : {}) as Record<string, Record<string, unknown>>
  const opsRaw = (r.operacionais && typeof r.operacionais === 'object' ? r.operacionais : {}) as Record<
    string,
    Record<string, unknown>
  >
  const areas = {} as Record<AreaKey, PremissaArea>
  for (const k of AREA_KEYS) {
    const a = areasRaw[k] ?? {}
    const p = padrao.areas[k]
    areas[k] = {
      crescimentoPct: numOuNulo(a.crescimentoPct, p.crescimentoPct),
      metaReceita: valorOuNulo(a.metaReceita),
      receitaNova: num(a.receitaNova, p.receitaNova),
      variacaoPessoasPct: num(a.variacaoPessoasPct, p.variacaoPessoasPct),
      variacaoDemaisPct: num(a.variacaoDemaisPct, p.variacaoDemaisPct),
      comissaoPct: pctOuNulo(a.comissaoPct, p.comissaoPct),
      contratacoes: lerContratacoes(a, p.contratacoes),
    }
  }
  // Cenário antigo (sem meta do escritório) com % por área: o total continua sendo a soma das áreas.
  const temPctArea = Object.values(areasRaw).some((a) => a && a.crescimentoPct != null && a.crescimentoPct !== '')
  const crescimentoReceitaPct =
    e.crescimentoReceitaPct === undefined
      ? temPctArea
        ? null
        : padrao.escritorio.crescimentoReceitaPct
      : numOuNulo(e.crescimentoReceitaPct, null)
  const operacionais: Record<string, MetaOperacionalPremissa> = {}
  for (const [id, o] of Object.entries(opsRaw)) {
    const areasMeta: Record<string, number | null> = {}
    const ar = (o.areas && typeof o.areas === 'object' ? o.areas : {}) as Record<string, unknown>
    for (const [ak, v] of Object.entries(ar)) {
      areasMeta[ak] = v == null || v === '' ? null : num(v, 0)
    }
    operacionais[id] = {
      escritorio: o.escritorio == null || o.escritorio === '' ? null : num(o.escritorio, 0),
      areas: areasMeta,
    }
  }
  return {
    versao: 3,
    escritorio: {
      crescimentoReceitaPct,
      metaReceita: valorOuNulo(e.metaReceita),
      aliquotaPct: num(aliquotaGravada, padrao.escritorio.aliquotaPct),
      reajustePct: num(e.reajustePct, padrao.escritorio.reajustePct),
      mesReajuste: mes(e.mesReajuste ?? padrao.escritorio.mesReajuste),
      reajusteIndiretasPct: num(e.reajusteIndiretasPct, padrao.escritorio.reajusteIndiretasPct),
      inflacaoPct: num(e.inflacaoPct, padrao.escritorio.inflacaoPct),
      mesBase: mes(e.mesBase ?? padrao.escritorio.mesBase),
      regrasDespesas: lerRegrasDespesas(e.regrasDespesas),
      bonusPorAno: e.bonusPorAno === undefined ? padrao.escritorio.bonusPorAno : valorOuNulo(e.bonusPorAno),
      bonusSocioArea: typeof e.bonusSocioArea === 'boolean' ? e.bonusSocioArea : padrao.escritorio.bonusSocioArea,
      bonusSocioAreaQtd: Math.max(0, num(e.bonusSocioAreaQtd, padrao.escritorio.bonusSocioAreaQtd)),
      variacaoControladoriaPct: num(e.variacaoControladoriaPct, padrao.escritorio.variacaoControladoriaPct),
      variacaoEstruturaPct: num(e.variacaoEstruturaPct, padrao.escritorio.variacaoEstruturaPct),
      variacaoSociosPct: num(e.variacaoSociosPct, padrao.escritorio.variacaoSociosPct),
      variacaoForaOpexPct: num(e.variacaoForaOpexPct, padrao.escritorio.variacaoForaOpexPct),
      variacaoDistribuicaoPct: num(e.variacaoDistribuicaoPct, padrao.escritorio.variacaoDistribuicaoPct),
      inadimplenciaMetaPct: pctOuNulo(e.inadimplenciaMetaPct, null) ?? padrao.escritorio.inadimplenciaMetaPct,
      irpjPct: pctOuNulo(e.irpjPct, null) ?? padrao.escritorio.irpjPct,
      csllPct: pctOuNulo(e.csllPct, null) ?? padrao.escritorio.csllPct,
      naoRecorrentes: Array.isArray(e.naoRecorrentes) ? limparTermos(e.naoRecorrentes) : [...padrao.escritorio.naoRecorrentes],
      distribuicao: e.distribuicao === 'linear' ? 'linear' : 'sazonal',
    },
    areas,
    operacionais,
  }
}

export type ResultadoArea = {
  /** Receita projetada (meta), antes da inadimplência. */
  receita: number[]
  inadimplencia: number[]
  /** Receita Bruta do DRE: projetada − inadimplência. */
  receitaBruta: number[]
  impostos: number[]
  comissoes: number[]
  pessoas: number[]
  contratacoes: number[]
  /** Pessoas contratadas acumuladas no mês (headcount novo). */
  novasPessoas: number[]
  /**
   * Custo de pessoas 2027 aberto: custo 2026 + efeito da folha do mês-base e das contas que não continuam + ajustes
   * na equipe + reajuste + contratações + bônus = Σ pessoas.
   * `bonus` é a diferença entre o bônus de 2027 e o pago em 2026, que já está na base.
   */
  pontePessoas: { base: number; projecao: number; ajustes: number; reajuste: number; contratacoes: number; bonus: number }
  /** Bônus 2027: pela premissa ou, "como em 2026", o que foi pago. */
  bonus: BonusBloco
  demais: number[]
  controladoria: number[]
  margem: number[]
  pesos: number[]
  /** Receita 2026 do ano (base) e meta 2027 do ano. */
  receitaBaseAno: number
  receitaAno: number
  /** Receita Bruta do ano (o que deve entrar). */
  receitaBrutaAno: number
  margemAno: number
  margemPct: number | null
  /** Comissões usadas na conta (% da receita bruta). */
  comissaoPct: number
  crescimentoReceitaPct: number | null
  /** Crescimento usado sobre a receita 2026 (sem a receita nova); null em área encerrada. */
  crescimentoOrganicoPct: number | null
  /** % calculado pelo desdobramento da meta (não fixado na área). */
  automatico: boolean
  /** Meta definida em R$ na área. */
  metaEmReais: boolean
}

export type ResultadoEscritorio = {
  /** Receita projetada (meta), antes da inadimplência. */
  receita: number[]
  inadimplencia: number[]
  receitaBruta: number[]
  impostos: number[]
  comissoes: number[]
  pessoas: number[]
  demais: number[]
  controladoria: number[]
  margem: number[]
  /** Resultado de caixa 2027 (mesmas linhas do resultado real). */
  caixa: CaixaAno
  receitaAno: number
  /** Receita Bruta do ano: o que deve entrar, depois da inadimplência. */
  receitaBrutaAno: number
  receitaBaseAno: number
  margemAno: number
  margemPct: number | null
  /** EBITDA (Resultado Operacional de Caixa) do ano. */
  resultadoOperacionalAno: number
  /** Resultado do ano, depois de IRPJ e CSLL. */
  resultadoAno: number
  /** Geração de Caixa Líquida do ano. */
  geracaoCaixaAno: number
  /** Bônus 2027 pela premissa: áreas, Controladoria e estrutura (null = como em 2026). */
  bonus: { areas: number; controladoria: number; estrutura: number; colaboradores: number; socios: number; total: number } | null
  /** Bônus do ano dentro da Controladoria e das despesas indiretas, também quando é "como em 2026". */
  bonusFora: { controladoria: number; estrutura: number }
}

export type Desdobramento = {
  /** Receita 2026 de todas as áreas, inclusive as encerradas. */
  receitaBase: number
  /** Meta de receita do escritório (null = sem meta: total = soma das áreas). */
  metaReceita: number | null
  /** % aplicado às áreas no automático. */
  crescimentoAutomaticoPct: number
  areasAutomaticas: AreaKey[]
  /** Crescimento usado por área ativa (sem a receita nova). */
  crescimentoPct: Partial<Record<AreaKey, number>>
  /** Meta de receita do ano por área ativa. */
  receitaAno: Partial<Record<AreaKey, number>>
  /** Soma das metas das áreas − meta do escritório (0 quando as áreas no automático fecham a meta). */
  diferenca: number
}

export type ResultadoSimulacao = {
  areas: Record<AreaKey, ResultadoArea>
  escritorio: ResultadoEscritorio
  desdobramento: Desdobramento
  /** Despesas de 2027 por centro de custo e conta, antes dos ajustes, do bônus e das contratações. */
  despesas: DespesasProjetadas
  /** Folha do mês-base, usada no bônus. */
  folha: FolhaBonus | null
}

/**
 * Desdobra a meta do escritório nas áreas: as definidas (em % ou em R$) ficam com a meta delas; as
 * automáticas crescem o mesmo %, calculado para a soma das áreas bater a meta.
 */
export function desdobrarCrescimento(base2026: BaseAno, premissas: Premissas): Desdobramento {
  const meta0 = premissas.escritorio.crescimentoReceitaPct
  const receitaBase = soma(AREA_KEYS.map((k) => soma(base2026.areas[k].receita)))
  const metaReceita = premissas.escritorio.metaReceita ?? (meta0 == null ? null : receitaBase * (1 + meta0 / 100))
  const p = (k: AreaKey) => premissas.areas[k] ?? PREMISSA_AREA_PADRAO
  const b = (k: AreaKey) => soma(base2026.areas[k].receita)
  const fixas = AREA_KEYS_2027.filter((k) => areaDefinida(p(k)))
  const automaticas = AREA_KEYS_2027.filter((k) => !areaDefinida(p(k)))
  const metaFixa = (k: AreaKey) => p(k).metaReceita ?? b(k) * (1 + (p(k).crescimentoPct ?? 0) / 100) + p(k).receitaNova
  const metaFixas = soma(fixas.map(metaFixa))
  const novaAuto = soma(automaticas.map((k) => p(k).receitaNova))
  const baseAuto = soma(automaticas.map((k) => b(k)))
  let x = 0
  if (metaReceita != null && baseAuto > 0) x = Math.max(-100, ((metaReceita - metaFixas - novaAuto) / baseAuto - 1) * 100)
  const crescimentoPct: Partial<Record<AreaKey, number>> = {}
  const receitaAno: Partial<Record<AreaKey, number>> = {}
  for (const k of AREA_KEYS_2027) {
    const valor = p(k).metaReceita
    if (valor != null) crescimentoPct[k] = b(k) > 0 ? ((valor - p(k).receitaNova) / b(k) - 1) * 100 : 0
    else crescimentoPct[k] = p(k).crescimentoPct ?? x
    receitaAno[k] = areaDefinida(p(k)) ? metaFixa(k) : b(k) * (1 + x / 100) + p(k).receitaNova
  }
  const somaAreas = metaFixas + novaAuto + baseAuto * (1 + x / 100)
  return {
    receitaBase,
    metaReceita,
    crescimentoAutomaticoPct: x,
    areasAutomaticas: automaticas,
    crescimentoPct,
    receitaAno,
    diferenca: metaReceita == null ? 0 : somaAreas - metaReceita,
  }
}

/** Custo e pessoas novas por mês de uma lista de contratações. */
export function contratacoesMensais(lista: readonly Contratacao[]): { custo: number[]; pessoas: number[] } {
  const custo = zeros12()
  const pessoas = zeros12()
  for (const c of lista) {
    for (let m = c.mesInicio; m <= 12; m++) {
      custo[m - 1] += c.qtd * c.custoMensal
      pessoas[m - 1] += c.qtd
    }
  }
  return { custo, pessoas }
}

/** Peso de cada mês: sazonalidade da receita 2026 da área (ou 1/12). */
export function pesosMensais(receita2026: readonly number[], distribuicao: Distribuicao): number[] {
  const total = soma(receita2026)
  if (distribuicao === 'linear' || total <= 0) return Array.from({ length: 12 }, () => 1 / 12)
  return receita2026.map((v) => v / total)
}

export function simular(base2026: BaseAno, premissas: Premissas): ResultadoSimulacao {
  const e = premissas.escritorio
  const desdobramento = desdobrarCrescimento(base2026, premissas)
  const despesas = projetarDespesas(base2026, e)
  const folha = base2026.folhas?.find((f) => f.mes === despesas.mesBase) ?? base2026.folha ?? null
  const juntar = (a: number, b: number) => ((1 + a / 100) * (1 + b / 100) - 1) * 100
  // Controladoria e estrutura também têm bônus; o reajuste e o ajuste delas valem para a folha do bônus.
  const bonusControladoria = bonusBloco(folha, 'operacoes_legais', e, juntar(e.reajustePct, e.variacaoControladoriaPct))
  const bonusEstrutura = bonusBloco(folha, 'estrutura', e, juntar(e.reajusteIndiretasPct, e.variacaoEstruturaPct))
  const varia = (serie: readonly number[], variacaoPct: number) => serie.map((v) => v * (1 + variacaoPct / 100))
  const comBonus = (serie: readonly number[], variacaoPct: number, bonus: BonusBloco) => varia(serie, variacaoPct).map((v) => v + bonus.ano / 12)
  const controladoria27 = comBonus(despesas.serie('controladoria'), e.variacaoControladoriaPct, bonusControladoria)
  // Rateio da Controladoria: a parte de cada área em 2026, entre as áreas ativas (a encerrada sai e a soma volta a 100%).
  const parteControladoria = (k: AreaKey, i: number) => {
    const noMes = soma(AREA_KEYS_2027.map((x) => base2026.areas[x].controladoria[i]))
    if (noMes > 0) return base2026.areas[k].controladoria[i] / noMes
    const noAno = soma(AREA_KEYS_2027.map((x) => soma(base2026.areas[x].controladoria)))
    return noAno > 0 ? soma(base2026.areas[k].controladoria) / noAno : 1 / AREA_KEYS_2027.length
  }
  const areas = {} as Record<AreaKey, ResultadoArea>
  for (const k of AREA_KEYS) {
    const b = base2026.areas[k]
    const p = premissas.areas[k] ?? PREMISSA_AREA_PADRAO
    const receitaBaseAno = soma(b.receita)
    if (areaEncerrada(k)) {
      areas[k] = {
        receita: zeros12(),
        inadimplencia: zeros12(),
        receitaBruta: zeros12(),
        impostos: zeros12(),
        comissoes: zeros12(),
        pessoas: zeros12(),
        contratacoes: zeros12(),
        novasPessoas: zeros12(),
        pontePessoas: { base: 0, projecao: 0, ajustes: 0, reajuste: 0, contratacoes: 0, bonus: 0 },
        bonus: { colaboradores: 0, socios: 0, ano: 0, pago: zeros12() },
        demais: zeros12(),
        controladoria: zeros12(),
        margem: zeros12(),
        pesos: zeros12(),
        receitaBaseAno,
        receitaAno: 0,
        receitaBrutaAno: 0,
        margemAno: 0,
        margemPct: null,
        comissaoPct: 0,
        crescimentoReceitaPct: null,
        crescimentoOrganicoPct: null,
        automatico: false,
        metaEmReais: false,
      }
      continue
    }
    const pesos = pesosMensais(b.receita, e.distribuicao)
    const crescimentoOrganicoPct = desdobramento.crescimentoPct[k] ?? 0
    const receitaAno = desdobramento.receitaAno[k] ?? 0
    const receita = pesos.map((w) => receitaAno * w)
    const inadimplencia = receita.map((r) => (r * e.inadimplenciaMetaPct) / 100)
    const receitaBruta = receita.map((r, i) => r - inadimplencia[i])
    const impostos = receitaBruta.map((r) => (r * e.aliquotaPct) / 100)
    const comissaoPct = p.comissaoPct ?? taxaComissao(base2026, k) * 100
    const comissoes = receitaBruta.map((r) => (r * comissaoPct) / 100)
    const { custo: contratacoes, pessoas: novasPessoas } = contratacoesMensais(p.contratacoes)
    const bonus = bonusBloco(folha, k, e, juntar(e.reajustePct, p.variacaoPessoasPct))
    const comReajuste = varia(despesas.serie(`${k}.pessoas`), p.variacaoPessoasPct)
    const semReajuste = despesas.semReajuste(`${k}.pessoas`)
    const ajustada = varia(semReajuste, p.variacaoPessoasPct)
    const pessoas = comReajuste.map((v, i) => v + contratacoes[i] + bonus.ano / 12)
    const pontePessoas = {
      base: soma(b.pessoas),
      projecao: soma(semReajuste) + soma(bonus.pago) - soma(b.pessoas),
      ajustes: soma(ajustada) - soma(semReajuste),
      reajuste: soma(comReajuste) - soma(ajustada),
      contratacoes: soma(contratacoes),
      bonus: bonus.ano - soma(bonus.pago),
    }
    const demais = varia(despesas.serie(`${k}.demais`), p.variacaoDemaisPct)
    const controladoria = controladoria27.map((v, i) => v * parteControladoria(k, i))
    const margem = receitaBruta.map((r, i) => r - impostos[i] - comissoes[i] - pessoas[i] - demais[i] - controladoria[i])
    const margemAno = soma(margem)
    const receitaBrutaAno = soma(receitaBruta)
    const liquidaAno = receitaBrutaAno - soma(impostos) - soma(comissoes)
    areas[k] = {
      receita,
      inadimplencia,
      receitaBruta,
      impostos,
      comissoes,
      pessoas,
      contratacoes,
      novasPessoas,
      pontePessoas,
      bonus,
      demais,
      controladoria,
      margem,
      pesos,
      receitaBaseAno,
      receitaAno,
      receitaBrutaAno,
      margemAno,
      comissaoPct,
      // Igual ao DL: margem ÷ receita líquida.
      margemPct: liquidaAno > 0 ? (margemAno / liquidaAno) * 100 : null,
      crescimentoReceitaPct: receitaBaseAno > 0 ? ((receitaAno - receitaBaseAno) / receitaBaseAno) * 100 : null,
      crescimentoOrganicoPct,
      automatico: desdobramento.areasAutomaticas.includes(k),
      metaEmReais: p.metaReceita != null,
    }
  }
  type Campo = 'receita' | 'inadimplencia' | 'receitaBruta' | 'impostos' | 'comissoes' | 'pessoas' | 'demais' | 'controladoria' | 'margem'
  const somaMes = (campo: Campo) => zeros12().map((_, i) => soma(AREA_KEYS.map((k) => areas[k][campo][i])))
  const receita = somaMes('receita')
  const inadimplencia = somaMes('inadimplencia')
  const receitaBruta = somaMes('receitaBruta')
  const impostos = somaMes('impostos')
  const comissoes = somaMes('comissoes')
  const pessoas = somaMes('pessoas')
  const demais = somaMes('demais')
  const controladoria = somaMes('controladoria')
  const margem = somaMes('margem')
  const sobreLucroPresumido = (aliquotaPct: number) => receitaBruta.map((v, i) => ((v - impostos[i]) * aliquotaPct) / 100)
  const caixa: CaixaAno = {
    receita_projetada: receita,
    inadimplencia,
    receita: receitaBruta,
    impostos,
    comissoes,
    pessoas,
    demais,
    controladoria,
    estrutura: comBonus(despesas.serie('estrutura'), e.variacaoEstruturaPct, bonusEstrutura),
    socios: varia(despesas.serie('socios'), e.variacaoSociosPct),
    irpj: sobreLucroPresumido(e.irpjPct),
    csll: sobreLucroPresumido(e.csllPct),
    financeiro: varia(base2026.caixa.financeiro, e.variacaoForaOpexPct),
    deducoes: varia(base2026.caixa.deducoes, e.variacaoForaOpexPct),
    investimentos: varia(base2026.caixa.investimentos, e.variacaoForaOpexPct),
    distribuicao: varia(base2026.caixa.distribuicao, e.variacaoDistribuicaoPct),
  }
  const receitaBrutaAno = soma(receitaBruta)
  const liquidaAno = receitaBrutaAno - soma(impostos) - soma(comissoes)
  return {
    areas,
    desdobramento,
    despesas,
    folha,
    escritorio: {
      receita,
      inadimplencia,
      receitaBruta,
      impostos,
      comissoes,
      pessoas,
      demais,
      controladoria,
      margem,
      caixa,
      receitaAno: soma(receita),
      receitaBrutaAno,
      receitaBaseAno: soma(AREA_KEYS.map((k) => areas[k].receitaBaseAno)),
      margemAno: soma(margem),
      margemPct: liquidaAno > 0 ? (soma(margem) / liquidaAno) * 100 : null,
      resultadoOperacionalAno: totalLinhaCaixa(caixa, 'resultado_operacional'),
      resultadoAno: totalLinhaCaixa(caixa, 'resultado'),
      geracaoCaixaAno: totalLinhaCaixa(caixa, 'geracao_caixa_liquida'),
      bonusFora: { controladoria: bonusControladoria.ano, estrutura: bonusEstrutura.ano },
      bonus:
        folha && e.bonusPorAno != null
          ? (() => {
              const lista = [...AREA_KEYS.map((k) => areas[k].bonus), bonusControladoria, bonusEstrutura]
              const daAreas = soma(AREA_KEYS.map((k) => areas[k].bonus.ano))
              return {
                areas: daAreas,
                controladoria: bonusControladoria.ano,
                estrutura: bonusEstrutura.ano,
                colaboradores: soma(lista.map((x) => x.colaboradores)),
                socios: soma(lista.map((x) => x.socios)),
                total: daAreas + bonusControladoria.ano + bonusEstrutura.ano,
              }
            })()
          : null,
    },
  }
}

/**
 * Linhas para `planejamento_metas_oficiais` (uma por área e mês). `receita_bruta` é a meta de receita (antes da
 * inadimplência, que vai em `inadimplencia_pct`); `opex_area` inclui as comissões, como no OPEX da área.
 */
export function linhasMetasOficiais(r: ResultadoSimulacao, inadimplenciaMetaPct: number) {
  const linhas: {
    mes: number
    area_key: string
    receita_bruta: number
    impostos: number
    opex_area: number
    controladoria: number
    margem: number
    inadimplencia_pct: number
  }[] = []
  for (const k of AREA_KEYS_2027) {
    const a = r.areas[k]
    for (let i = 0; i < 12; i++) {
      linhas.push({
        mes: i + 1,
        area_key: k,
        receita_bruta: arred(a.receita[i], 2),
        impostos: arred(a.impostos[i], 2),
        opex_area: arred(a.comissoes[i] + a.pessoas[i] + a.demais[i], 2),
        controladoria: arred(a.controladoria[i], 2),
        margem: arred(a.margem[i], 2),
        inadimplencia_pct: inadimplenciaMetaPct,
      })
    }
  }
  return linhas
}

function arred(v: number, casas: number): number {
  const f = 10 ** casas
  return Math.round((v + Number.EPSILON) * f) / f
}
