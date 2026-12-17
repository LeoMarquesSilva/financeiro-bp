/**
 * Composição das linhas do DRE por centro de custo (o departamento do VIOS) e, dentro dele, por conta.
 *
 * - Meses realizados: títulos pagos no VIOS, com as mesmas regras de `receita_resultado_caixa_mensal`,
 *   `planejamento_opex_blocos_mensal` e `planejamento_margem_mensal`.
 * - Meses projetados de 2026: o valor da linha dividido pelo peso de cada conta nos meses que a projeção usa.
 * - 2027: as despesas vêm da projeção por conta (planejamentoDespesas) com os ajustes do cenário; contratações e bônus
 *   em linha própria. Impostos, comissões e saídas fora do OPEX, pelo peso de cada centro em 2026.
 * - O que a linha tem a mais ou a menos que os títulos aparece como ajuste: a soma sempre fecha com o DRE.
 *
 * Funções puras (imports com .ts) para rodar com `node --test`.
 */
import type { DreLinhaKey } from '../../receita/utils/receitaResultadoCaixa.ts'
import { AREAS_PLANEJAMENTO, SEM_AREA_KEY, areaNome, soma, zeros12, type AreaPlanejamento } from './areasPlanejamento.ts'
import type { BaseAno } from './planejamentoBase.ts'
import type { ResultadoSimulacao } from './planejamentoCalc.ts'
import { blocoDoPagamento, contaCurta, linhaDoPagamento, nomeCentro, termoNaDescricao, type BlocoCusto, type LinhaPaga, type PlanPagamentoRow } from './planejamentoTitulos.ts'

const PAGAS = [
  'impostos',
  'comissoes',
  'pessoas',
  'demais',
  'controladoria',
  'estrutura',
  'socios',
  'financeiro',
  'deducoes',
  'investimentos',
  'distribuicao',
] as const satisfies readonly LinhaPaga[]
type LinhaComCentro = LinhaPaga | 'receita_projetada' | 'inadimplencia' | 'receita'

/**
 * Uma conta dentro de um centro de custo, mês a mês. `conta` vazia = a linha não abre por conta (receita).
 * `naoRepete` = títulos da conta que não se repetem em 2027 (premissa).
 */
export type EntradaCentro = { centro: string; conta: string; nome: string; serie: number[]; ajuste?: boolean; naoRepete?: boolean }
export type CentrosAno = Partial<Record<LinhaComCentro, EntradaCentro[]>>

/** Linhas do DRE que abrem por centro de custo, e de quais linhas elas são a soma. */
const LINHAS: Partial<Record<DreLinhaKey, readonly LinhaComCentro[]>> = {
  receita_projetada: ['receita_projetada'],
  inadimplencia: ['inadimplencia'],
  receita: ['receita'],
  operacionais: ['pessoas', 'demais'],
  indiretas: ['estrutura', 'socios'],
  ...(Object.fromEntries(PAGAS.map((k) => [k, [k]])) as Record<LinhaPaga, [LinhaPaga]>),
}
export const temCentroCusto = (key: DreLinhaKey): boolean => LINHAS[key] != null

const CENTRO_CONTROLADORIA = nomeCentro('Operações Legais')
const CENTRO_BONUS = 'Bônus 2027 (premissa)'

/** Entradas novas cuja soma dá `alvo` em cada mês, divididas pelo peso de cada uma em `pesos(mês)`. */
function dividir(entradas: readonly EntradaCentro[], alvo: readonly number[], pesos: (serie: readonly number[], i: number) => number) {
  const resto = zeros12()
  const series = entradas.map(() => zeros12())
  alvo.forEach((v, i) => {
    const w = entradas.map((e) => pesos(e.serie, i))
    const total = soma(w)
    if (Math.abs(total) < 0.005) resto[i] = v
    else w.forEach((x, j) => (series[j][i] = (v * x) / total))
  })
  return { series, resto }
}

const relevante = (serie: readonly number[]) => serie.some((v) => Math.abs(v) >= 0.005)

/** Títulos do grupo + ajuste, mês a mês, com os meses projetados já divididos. */
function fechar(i: {
  entradas: readonly EntradaCentro[]
  alvo: readonly number[]
  projetado: readonly boolean[]
  /** Meses que a projeção usa: repete o último mês fechado ou a média dos meses fechados. */
  repete: boolean
  ajuste: Omit<EntradaCentro, 'serie'>
}): EntradaCentro[] {
  const ultimo = i.projetado.lastIndexOf(false)
  const real = i.alvo.map((v, m) => (i.projetado[m] ? 0 : v - soma(i.entradas.map((e) => e.serie[m]))))
  const comAjuste: EntradaCentro[] = relevante(real) ? [...i.entradas, { ...i.ajuste, serie: real }] : [...i.entradas]
  const proj = i.alvo.map((v, m) => (i.projetado[m] ? v : 0))
  const { series, resto } = dividir(comAjuste, proj, (s) => (i.repete ? s[ultimo] ?? 0 : soma(s)))
  const out = comAjuste.map((e, j) => ({ ...e, serie: e.serie.map((v, m) => v + series[j][m]) }))
  if (relevante(resto)) out.push({ ...i.ajuste, nome: 'Projeção', ajuste: true, serie: resto })
  return out.filter((e) => relevante(e.serie))
}

/** 2025 ou 2026: cada linha do DRE aberta por centro de custo e conta. `termos` = textos das despesas que não se repetem em 2027. */
export function centrosRealizados(
  base: BaseAno,
  pagamentos: readonly PlanPagamentoRow[],
  contasPessoas: readonly string[],
  termos: readonly string[] = [],
): CentrosAno {
  const porLinha = {} as Record<LinhaPaga, Map<string, EntradaCentro>>
  for (const k of PAGAS) porLinha[k] = new Map()
  for (const r of pagamentos) {
    const i = r.mes - 1
    if (i < 0 || i > 11 || base.projetado[i]) continue
    const linha = linhaDoPagamento(r, contasPessoas)
    if (!linha) continue
    const centro = nomeCentro(r.departamento)
    const conta = r.conta_numero ?? ''
    const naoRepete = termos.length > 0 && termoNaDescricao(r.descricao, termos) != null && blocoDoPagamento(r, contasPessoas) != null
    const id = `${centro}|${conta}|${naoRepete}`
    const nome = (r.plano_contas ?? 'Sem conta').toLocaleUpperCase('pt-BR') + (naoRepete ? ' (não se repete em 2027)' : '')
    const e = porLinha[linha].get(id) ?? { centro, conta, nome, serie: zeros12(), naoRepete }
    e.serie[i] += r.valor
    porLinha[linha].set(id, e)
  }
  // Em 2025 a folha lançada em Facilities foi para a área de cada pessoa: o DRE já tem isso, o título do VIOS não.
  const nomeAjuste = base.ano <= 2025 ? 'Folha reclassificada pela pessoa' : 'Diferença de classificação'
  const ajusteNo = (centro: string) => ({ centro, conta: '', nome: nomeAjuste, ajuste: true })
  const grupo = (linha: LinhaPaga, filtro: (e: EntradaCentro) => boolean = () => true) => [...porLinha[linha].values()].filter(filtro)
  const comum = { projetado: base.projetado }
  const deArea = (linha: 'comissoes' | 'pessoas' | 'demais') =>
    AREAS_PLANEJAMENTO.flatMap((a) =>
      fechar({ ...comum, repete: true, entradas: grupo(linha, (e) => e.centro === a.nome), alvo: base.areas[a.key][linha], ajuste: ajusteNo(a.nome) }),
    )
  const nomesAreas = new Set(AREAS_PLANEJAMENTO.map((a) => a.nome))
  const doEscritorio = (linha: Exclude<LinhaPaga, 'comissoes' | 'pessoas' | 'demais'>, repete: boolean, centroAjuste = nomeAjuste) =>
    fechar({ ...comum, repete, entradas: grupo(linha), alvo: base.caixa[linha], ajuste: ajusteNo(centroAjuste) })

  // Receita: a do DRE é a do VIOS, sem o ajuste provisório de 2025.
  const ajuste = base.ajusteReceita
  const receita: EntradaCentro[] = AREAS_PLANEJAMENTO.map((a) => ({
    centro: a.nome,
    conta: '',
    nome: '',
    serie: base.areas[a.key].receita.map((v, i) => v - (ajuste?.areas[a.key][i] ?? 0)),
  }))
  receita.push({ centro: areaNome(SEM_AREA_KEY), conta: '', nome: '', serie: base.semArea.map((v, i) => v - (ajuste?.semArea[i] ?? 0)) })
  const restoReceita = base.caixa.receita.map((v, i) => v - soma(receita.map((e) => e.serie[i])))
  if (Math.abs(soma(restoReceita)) >= 0.5) receita.push({ centro: 'Diferença entre o DRE e as áreas', conta: '', nome: '', serie: restoReceita, ajuste: true })

  return {
    receita: receita.filter((e) => relevante(e.serie)),
    impostos: doEscritorio('impostos', false),
    comissoes: [
      ...deArea('comissoes'),
      ...fechar({ ...comum, repete: true, entradas: grupo('comissoes', (e) => !nomesAreas.has(e.centro)), alvo: base.comissoesSemArea, ajuste: ajusteNo(nomeAjuste) }),
    ],
    pessoas: deArea('pessoas'),
    demais: deArea('demais'),
    controladoria: doEscritorio('controladoria', true, CENTRO_CONTROLADORIA),
    estrutura: doEscritorio('estrutura', true),
    socios: doEscritorio('socios', true),
    financeiro: doEscritorio('financeiro', false),
    deducoes: doEscritorio('deducoes', false),
    investimentos: doEscritorio('investimentos', false),
    distribuicao: doEscritorio('distribuicao', false),
  }
}

/** 2027: cada linha do DRE do cenário aberta por centro de custo e conta. */
export function centrosSimulados(c26: CentrosAno, r: ResultadoSimulacao): CentrosAno {
  const { caixa, bonusFora } = r.escritorio
  const ativas = AREAS_PLANEJAMENTO.filter((a) => !a.encerrada)
  const daArea = (serie: (a: AreaPlanejamento) => number[]): EntradaCentro[] =>
    ativas.map((a) => ({ centro: a.nome, conta: '', nome: '', serie: serie(a) })).filter((e) => relevante(e.serie))
  const doze = (ano: number) => zeros12().map(() => ano / 12)
  /** Projeção por conta do bloco, levada ao valor do DRE (o ajuste % do cenário vale igual para todas as contas). */
  const porConta = (bloco: BlocoCusto, alvo: readonly number[], centro: string, extras: EntradaCentro[] = []): EntradaCentro[] => {
    const base = r.despesas.linhas
      .filter((l) => l.bloco === bloco)
      .map((l): EntradaCentro => ({ centro: l.centro, conta: l.conta, nome: l.nome, serie: l.serie }))
    const resto = alvo.map((v, i) => v - soma(extras.map((e) => e.serie[i])))
    const { series, resto: sobra } = dividir(base, resto, (s, i) => s[i])
    const out = [...base.map((e, j) => ({ ...e, serie: series[j] })), ...extras].filter((e) => relevante(e.serie))
    if (relevante(sobra)) out.push({ centro, conta: '', nome: 'Projeção 2027', serie: sobra, ajuste: true })
    return out
  }
  /** Sem projeção por conta: pelo peso de cada centro no ano de 2026. */
  const peloPeso = (entradas: readonly EntradaCentro[], alvo: readonly number[], centro = 'Projeção 2027'): EntradaCentro[] => {
    const { series, resto } = dividir(entradas, alvo, (s) => soma(s))
    const out = entradas.map((e, j) => ({ ...e, serie: series[j] })).filter((e) => relevante(e.serie))
    if (relevante(resto)) out.push({ centro, conta: '', nome: 'Projeção 2027', serie: resto, ajuste: true })
    return out
  }
  const bonus = (centro: string, ano: number): EntradaCentro[] => [{ centro, conta: '', nome: CENTRO_BONUS, serie: doze(ano) }]
  return {
    receita_projetada: daArea((a) => r.areas[a.key].receita),
    inadimplencia: daArea((a) => r.areas[a.key].inadimplencia),
    receita: daArea((a) => r.areas[a.key].receitaBruta),
    impostos: peloPeso(c26.impostos ?? [], caixa.impostos),
    comissoes: ativas.flatMap((a) => peloPeso((c26.comissoes ?? []).filter((e) => e.centro === a.nome), r.areas[a.key].comissoes, a.nome)),
    pessoas: ativas.flatMap((a) =>
      porConta(`${a.key}.pessoas`, r.areas[a.key].pessoas, a.nome, [
        { centro: a.nome, conta: '', nome: 'Contratações 2027 (premissa)', serie: r.areas[a.key].contratacoes },
        ...bonus(a.nome, r.areas[a.key].bonus.ano),
      ]),
    ),
    demais: ativas.flatMap((a) => porConta(`${a.key}.demais`, r.areas[a.key].demais, a.nome)),
    controladoria: porConta('controladoria', caixa.controladoria, CENTRO_CONTROLADORIA, bonus(CENTRO_CONTROLADORIA, bonusFora.controladoria)),
    estrutura: porConta('estrutura', caixa.estrutura, 'Projeção 2027', bonus(CENTRO_BONUS, bonusFora.estrutura)),
    socios: porConta('socios', caixa.socios, 'Projeção 2027'),
    financeiro: peloPeso(c26.financeiro ?? [], caixa.financeiro),
    deducoes: peloPeso(c26.deducoes ?? [], caixa.deducoes),
    investimentos: peloPeso(c26.investimentos ?? [], caixa.investimentos),
    distribuicao: peloPeso(c26.distribuicao ?? [], caixa.distribuicao),
  }
}

/** Centro de custo (com as contas) ou conta, em dois anos. null = não existe no ano. */
export type NoCentro = { id: string; rotulo: string; atual: number | null; anterior: number | null; filhos: NoCentro[] }

/** Uma linha do DRE aberta em centros de custo e contas, do maior para o menor; ajustes no fim. */
export function composicaoLinha(key: DreLinhaKey, atual: CentrosAno, anterior: CentrosAno): NoCentro[] {
  type No = NoCentro & { ajuste: boolean; mapa: Map<string, No> }
  const raiz = new Map<string, No>()
  const pega = (mapa: Map<string, No>, id: string, rotulo: string, ajuste: boolean): No => {
    const no = mapa.get(id) ?? { id, rotulo, atual: null, anterior: null, filhos: [], ajuste, mapa: new Map<string, No>() }
    mapa.set(id, no)
    return no
  }
  for (const [ano, centros] of [['atual', atual], ['anterior', anterior]] as const) {
    for (const linha of LINHAS[key] ?? []) {
      for (const e of centros[linha] ?? []) {
        const v = soma(e.serie)
        const centro = pega(raiz, e.centro, e.centro, Boolean(e.ajuste) && e.centro === e.nome)
        centro[ano] = (centro[ano] ?? 0) + v
        if (!e.nome || e.nome === e.centro) continue
        const conta = pega(centro.mapa, `${e.centro}|${e.conta}|${e.conta ? Boolean(e.naoRepete) : e.nome}`, e.conta ? `${contaCurta(e.conta)} ${e.nome}` : e.nome, !e.conta)
        conta[ano] = (conta[ano] ?? 0) + v
      }
    }
  }
  const ordenar = (nos: Iterable<No>): NoCentro[] =>
    [...nos]
      .sort((a, b) => Number(a.ajuste) - Number(b.ajuste) || Math.abs(b.atual ?? b.anterior ?? 0) - Math.abs(a.atual ?? a.anterior ?? 0))
      .map(({ ajuste: _a, mapa, ...no }) => ({ ...no, filhos: ordenar(mapa.values()) }))
  return ordenar(raiz.values())
}

/** O que a pessoa precisa saber para ler a composição da linha. */
export function notasCentroCusto(key: DreLinhaKey, simulado: boolean): string[] {
  const linhas = LINHAS[key] ?? []
  const tem = (...ks: LinhaComCentro[]) => ks.some((k) => linhas.includes(k))
  const notas: string[] = []
  if (key === 'irpj' || key === 'csll') return ['Calculado pela premissa sobre a receita bruta menos os impostos: não vem de um centro de custo. Em 2025 e 2026 está dentro do DAS (Simples).']
  if (linhas.length === 0) return ['Esta linha é uma conta entre as linhas acima. Clique em cada uma delas para ver os centros de custo.']
  if (tem('receita', 'receita_projetada', 'inadimplencia')) return ['Receita por área do VIOS.']
  notas.push('Centro de custo = departamento do título pago no VIOS. Clique nele para ver as contas.')
  if (tem('socios')) notas.push('“Outros” = gastos avulsos lançados nos sócios (viagens, sistemas). A Conta Corrente Clientes não entra: é conta de compensação.')
  if (!simulado) {
    if (tem('pessoas', 'controladoria', 'estrutura')) notas.push('Em 2025, a folha lançada em Facilities foi para a área de cada pessoa: aparece como “Folha reclassificada pela pessoa”.')
    return notas
  }
  if (tem('impostos')) notas.push('2027 = alíquota × receita bruta, dividido pelo peso de cada centro em 2026.')
  else if (tem('comissoes')) notas.push('2027 = % de comissão da área × receita bruta da área.')
  else if (tem('pessoas', 'demais', 'controladoria', 'estrutura', 'socios')) notas.push('2027 = projeção por conta de “Despesas 2027 por centro de custo e conta”, com as regras da planilha de orçamento e os ajustes do cenário.')
  else notas.push('2027 = 2026 com a variação da premissa, dividido pelo peso de cada centro em 2026.')
  return notas
}
