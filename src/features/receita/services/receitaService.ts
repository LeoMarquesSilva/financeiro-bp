import { supabase } from '@/lib/supabaseClient'
import { collectPaginatedRows } from '@/lib/supabasePaginate'
import { mesAbrev } from '../constants'
import { aplicarMetaRebalanceada } from '../utils/receitaMes'
import {
  CENTRO_COMPENSACAO,
  ehCompensacao,
  linhaDoTitulo,
  outrosSemCompensacao,
  separarComissoes,
  tirarCompensacao,
  type ReceitaComissaoRow,
  type ReceitaCompensacaoRow,
  type TituloPago,
} from '../utils/receitaResultadoCaixa'
import type {
  ReceitaDashboardData,
  ReceitaDinheiroNovoItemRow,
  ReceitaDinheiroNovoRow,
  ReceitaMetasConfig,
  ReceitaMesRow,
  ReceitaRecebidoDepartamentoRow,
  ReceitaRecebidoPlanoMensalRow,
  ReceitaRecebidoItemRow,
  ReceitaRecebidoPlanoRow,
  ReceitaPrevistoItemRow,
  ReceitaEncargosItemRow,
  ReceitaRecebidoSemAreaItemRow,
  ReceitaRecebidoClassificacaoItemRow,
  ReceitaRecebidoCategoriaKey,
  ReceitaPrevistoFechamentoMes,
  ReceitaPrevistoFechamentoBucket,
  ReceitaPrevistoFechamentoItemRow,
  ReceitaDreBlocosMesRow,
  ReceitaResultadoCaixaMesRow,
} from '../types/receita.types'

type TotaisMensaisRow = {
  mes: number
  recebido: number
  previsto: number
  encargos: number
}

function mapRecebidoItensRows(data: unknown): ReceitaRecebidoItemRow[] {
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    ci_item: Number(row.ci_item) || 0,
    ci_titulo: Number(row.ci_titulo) || 0,
    cliente: row.cliente != null ? String(row.cliente) : null,
    descricao: row.descricao != null ? String(row.descricao) : null,
    nro_titulo: row.nro_titulo != null ? String(row.nro_titulo) : null,
    data_pagamento: row.data_pagamento != null ? String(row.data_pagamento) : null,
    valor_recebido: Number(row.valor_recebido ?? row.valor_pago_item) || 0,
    valor_encargos: Number(row.valor_encargos) || 0,
    valor_pago_item: Number(row.valor_pago_item) || 0,
    valor_fluxo_item:
      row.valor_fluxo_item != null && row.valor_fluxo_item !== ''
        ? Number(row.valor_fluxo_item)
        : null,
    plano_contas: String(row.plano_contas ?? ''),
    situacao_titulo: row.situacao_titulo != null ? String(row.situacao_titulo) : null,
    departamento: row.departamento != null ? String(row.departamento) : null,
  }))
}

export const receitaService = {
  /** Pagamentos da conta corrente de clientes (conta de compensação) no ano e no ano anterior. */
  async fetchCompensacaoMensal(ano: number): Promise<ReceitaCompensacaoRow[]> {
    const rows = await collectPaginatedRows<TituloPago & { data_pagamento: string; valor_pago_item: number | null }>(async (from, to) =>
      supabase
        .from('financeiro_parcelas_itens')
        .select('id, data_pagamento, departamento, conta_numero, plano_contas, grupo_conta, valor_pago_item')
        .eq('tipo', 'PAGAR')
        .eq('departamento', CENTRO_COMPENSACAO)
        .gte('data_pagamento', `${ano - 1}-01-01`)
        .lt('data_pagamento', `${ano + 1}-01-01`)
        .order('id', { ascending: true })
        .range(from, to),
    )
    return rows.flatMap((r) => {
      const linha = linhaDoTitulo(r)
      const [a, m] = r.data_pagamento.split('-').map(Number)
      return linha ? [{ ano: a, mes: m, linha, valor: Math.abs(Number(r.valor_pago_item) || 0) }] : []
    })
  },

  /** Receita, OPEX e saídas fora do OPEX mês a mês — ano e ano anterior. Sem a conta corrente de clientes. */
  async fetchResultadoCaixaMensal(ano: number): Promise<ReceitaResultadoCaixaMesRow[]> {
    const [{ data, error }, compensacao] = await Promise.all([
      supabase.rpc('receita_resultado_caixa_mensal' as never, { p_ano: ano } as never),
      receitaService.fetchCompensacaoMensal(ano),
    ])
    if (error) throw error
    const rows = ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      ano: Number(row.ano) || 0,
      mes: Number(row.mes) || 0,
      receita: Number(row.receita) || 0,
      opex: Number(row.opex) || 0,
      distribuicao: Number(row.distribuicao) || 0,
      investimentos: Number(row.investimentos) || 0,
      financeiro: Number(row.financeiro) || 0,
      deducoes: Number(row.deducoes) || 0,
      repasses: Number(row.repasses) || 0,
      transferencias: Number(row.transferencias) || 0,
    }))
    return tirarCompensacao(rows, compensacao)
  },

  /** Comissões pagas (contas 4.1) no ano e no ano anterior, por mês e departamento. */
  async fetchComissoesMensais(ano: number): Promise<ReceitaComissaoRow[]> {
    const rows = await collectPaginatedRows<{ data_pagamento: string; departamento: string | null; valor_pago_item: number | null }>(
      async (from, to) =>
        supabase
          .from('financeiro_parcelas_itens')
          .select('id, data_pagamento, departamento, valor_pago_item')
          .eq('tipo', 'PAGAR')
          .like('conta_numero', '4.1.%')
          .gte('data_pagamento', `${ano - 1}-01-01`)
          .lt('data_pagamento', `${ano + 1}-01-01`)
          .order('id', { ascending: true })
          .range(from, to),
    )
    const out = new Map<string, ReceitaComissaoRow>()
    for (const r of rows) {
      const [a, m] = r.data_pagamento.split('-').map(Number)
      const departamento = r.departamento ?? ''
      if (ehCompensacao(departamento)) continue
      const chave = `${a}|${m}|${departamento}`
      const atual = out.get(chave) ?? { ano: a, mes: m, departamento, valor: 0 }
      atual.valor += Math.abs(Number(r.valor_pago_item) || 0)
      out.set(chave, atual)
    }
    return [...out.values()].map((r) => ({ ...r, valor: Math.round(r.valor * 100) / 100 }))
  },

  /** Despesas do DRE por bloco, mês a mês: ano e ano anterior, com as comissões em linha própria. */
  async fetchDreBlocosMensais(ano: number): Promise<ReceitaDreBlocosMesRow[]> {
    const blocosAno = async (p_ano: number) => {
      const { data, error } = await supabase.rpc('planejamento_opex_blocos_mensal' as never, { p_ano } as never)
      if (error) throw error
      return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
        ano: p_ano,
        mes: Number(row.mes) || 0,
        areas: Number(row.areas) || 0,
        controladoria: Number(row.controladoria) || 0,
        estrutura: Number(row.estrutura) || 0,
        outros: Number(row.outros) || 0,
      }))
    }
    const [anterior, atual, comissoes, compensacao] = await Promise.all([
      blocosAno(ano - 1),
      blocosAno(ano),
      receitaService.fetchComissoesMensais(ano),
      receitaService.fetchCompensacaoMensal(ano),
    ])
    const blocos = [...anterior, ...atual].map((b) => ({ ...b, outros: outrosSemCompensacao(b.outros, b.ano, b.mes, compensacao) }))
    return separarComissoes(blocos, comissoes)
  },

  async fetchUltimaAtualizacao(): Promise<string | null> {
    const { data, error } = await supabase.rpc(
      'receita_ultima_atualizacao' as never,
      {} as never,
    )
    if (error) throw error
    if (data == null) return null
    return String(data)
  },

  async fetchTotaisMensais(
    ano: number,
  ): Promise<Map<number, { recebido: number; previsto: number; encargos: number }>> {
    const { data, error } = await supabase.rpc(
      'receita_totais_mensais' as never,
      { p_ano: ano } as never,
    )
    if (error) throw error
    const map = new Map<number, { recebido: number; previsto: number; encargos: number }>()
    for (const row of (data ?? []) as TotaisMensaisRow[]) {
      map.set(row.mes, {
        recebido: Number(row.recebido) || 0,
        previsto: Number(row.previsto) || 0,
        encargos: Number(row.encargos) || 0,
      })
    }
    return map
  },

  async buildDashboard(metas: ReceitaMetasConfig): Promise<ReceitaDashboardData> {
    const totais = await this.fetchTotaisMensais(metas.ano)
    const mesesOrdenados = [...metas.meses].sort((a, b) => a - b)
    const mesesComMeta = new Set(metas.meses_meta ?? metas.meses)
    const metaMensalBase = metas.meta
    const metaAnual = metaMensalBase * mesesComMeta.size

    const rowsBase: ReceitaMesRow[] = mesesOrdenados.map((mes) => {
      const t = totais.get(mes)
      const key = String(mes)
      const possuiMeta = mesesComMeta.has(mes)
      return {
        mes,
        mesLabel: mesAbrev(mes),
        meta: possuiMeta ? metaMensalBase : 0,
        metaBase: possuiMeta ? metaMensalBase : 0,
        projetadoBaseAbril: metas.projetado_base_abril,
        projetadoReal: metas.projetado_real[key] ?? 0,
        recebido: t?.recebido ?? 0,
        previsto: t?.previsto ?? 0,
        encargos: t?.encargos ?? 0,
      }
    })

    const rows = aplicarMetaRebalanceada(rowsBase, metaAnual, metas.ano)

    return { ano: metas.ano, rows }
  },

  async fetchRecebidoPorPlano(ano: number, mes: number): Promise<ReceitaRecebidoPlanoRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_recebido_por_plano' as never,
      { p_ano: ano, p_mes: mes } as never,
    )
    if (error) throw error
    return ((data ?? []) as Array<{ plano_contas: string; quantidade: number; total: number }>).map(
      (row) => ({
        plano_contas: row.plano_contas,
        quantidade: Number(row.quantidade) || 0,
        total: Number(row.total) || 0,
      }),
    )
  },

  async fetchRecebidoPorPlanoMensal(ano: number): Promise<ReceitaRecebidoPlanoMensalRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_recebido_por_plano_mensal' as never,
      { p_ano: ano } as never,
    )
    if (error) throw error
    return ((data ?? []) as Array<{ mes: number; plano_contas: string; total: number }>).map(
      (row) => ({
        mes: Number(row.mes) || 0,
        plano_contas: String(row.plano_contas ?? ''),
        total: Number(row.total) || 0,
      }),
    )
  },

  async fetchRecebidoPorDepartamento(ano: number): Promise<ReceitaRecebidoDepartamentoRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_recebido_por_departamento_mensal' as never,
      { p_ano: ano } as never,
    )
    if (error) throw error
    return ((data ?? []) as Array<{ mes: number; departamento: string; total: number }>).map(
      (row) => ({
        mes: Number(row.mes) || 0,
        departamento: String(row.departamento ?? 'Sem departamento'),
        total: Number(row.total) || 0,
      }),
    )
  },

  /** Dinheiro novo: faturado e recebido por grupo × plano × mês dos clientes novos no ano. */
  async fetchDinheiroNovo(ano: number): Promise<ReceitaDinheiroNovoRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_dinheiro_novo' as never,
      { p_ano: ano } as never,
    )
    if (error) throw error
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      grupo: String(row.grupo ?? 'Sem cliente'),
      plano_contas: String(row.plano_contas ?? ''),
      departamento: String(row.departamento ?? 'Sem departamento'),
      mes: Number(row.mes) || 0,
      faturado: Number(row.faturado) || 0,
      recebido: Number(row.recebido) || 0,
      receita: String(row.receita ?? ''),
      origem: row.origem === 'cliente_antigo' ? 'cliente_antigo' : 'cliente_novo',
    }))
  },

  /** Dinheiro novo: títulos do mês dos clientes novos, na base faturado ou recebido. */
  async fetchDinheiroNovoItens(
    ano: number,
    mes: number,
    base: 'faturado' | 'recebido',
  ): Promise<ReceitaDinheiroNovoItemRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_dinheiro_novo_itens' as never,
      { p_ano: ano, p_mes: mes, p_base: base } as never,
    )
    if (error) throw error
    const texto = (v: unknown) => (v != null && v !== '' ? String(v) : null)
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      grupo: String(row.grupo ?? 'Sem cliente'),
      cliente: texto(row.cliente),
      ci_titulo: Number(row.ci_titulo) || 0,
      ci_item: Number(row.ci_item) || 0,
      nro_titulo: texto(row.nro_titulo),
      descricao: texto(row.descricao),
      plano_contas: String(row.plano_contas ?? ''),
      departamento: String(row.departamento ?? 'Sem departamento'),
      data_vencimento: texto(row.data_vencimento),
      data_pagamento: texto(row.data_pagamento),
      situacao_titulo: texto(row.situacao_titulo),
      valor: Number(row.valor) || 0,
      receita: String(row.receita ?? ''),
      origem: row.origem === 'cliente_antigo' ? 'cliente_antigo' : 'cliente_novo',
    }))
  },

  /** Previsto mensal por área (departamento) — usado no gráfico de linha por área da Receita. */
  async fetchPrevistoPorDepartamento(
    ano: number,
    incluirInativos = true,
  ): Promise<ReceitaRecebidoDepartamentoRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_previsto_por_departamento_mensal' as never,
      { p_ano: ano, p_incluir_inativos: incluirInativos } as never,
    )
    if (error) throw error
    return ((data ?? []) as Array<{ mes: number; departamento: string; total: number }>).map(
      (row) => ({
        mes: Number(row.mes) || 0,
        departamento: String(row.departamento ?? 'Sem departamento'),
        total: Number(row.total) || 0,
      }),
    )
  },

  /** Nome normalizado + grupo canônico (prioriza Cliente ativo sobre Prospecção). */
  async fetchEmpresasNomeGrupo(): Promise<Array<{ nome: string; grupo_cliente: string | null }>> {
    const rows = await collectPaginatedRows<{ cliente_norm: string; grupo_cliente: string | null }>(
      async (from, to) =>
        supabase
          .from('receita_grupo_por_nome_cliente' as never)
          .select('cliente_norm, grupo_cliente')
          .order('cliente_norm', { ascending: true })
          .range(from, to),
    )
    return rows.map((row) => ({
      nome: row.cliente_norm,
      grupo_cliente: row.grupo_cliente,
    }))
  },

  /** Itens recebidos no mês filtrados por área (chave normalizada do departamento). */
  async fetchRecebidoItensPorArea(
    ano: number,
    mes: number,
    areaKey: string,
    somenteEntradaNova = false,
  ): Promise<ReceitaRecebidoItemRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_recebido_itens_area' as never,
      {
        p_ano: ano,
        p_mes: mes,
        p_area_key: areaKey,
        p_somente_entrada_nova: somenteEntradaNova,
      } as never,
    )
    if (error) throw error
    return mapRecebidoItensRows(data)
  },

  /** Itens recebidos no mês (cota), sem filtro de área. */
  async fetchRecebidoItensMes(
    ano: number,
    mes: number,
    somenteEntradaNova = false,
  ): Promise<ReceitaRecebidoItemRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_recebido_itens_mes' as never,
      {
        p_ano: ano,
        p_mes: mes,
        p_somente_entrada_nova: somenteEntradaNova,
      } as never,
    )
    if (error) throw error
    return mapRecebidoItensRows(data)
  },

  /** Itens recebidos no mês classificados (inadimplência, novos contratos, receita do mês). */
  async fetchRecebidoClassificacaoMes(
    ano: number,
    mes: number,
  ): Promise<ReceitaRecebidoClassificacaoItemRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_recebido_classificacao_mes' as never,
      { p_ano: ano, p_mes: mes } as never,
    )
    if (error) throw error
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      ci_item: Number(row.ci_item) || 0,
      ci_titulo: Number(row.ci_titulo) || 0,
      cliente: row.cliente != null ? String(row.cliente) : null,
      descricao: row.descricao != null ? String(row.descricao) : null,
      nro_titulo: row.nro_titulo != null ? String(row.nro_titulo) : null,
      data_pagamento: row.data_pagamento != null ? String(row.data_pagamento) : null,
      data_vencimento: row.data_vencimento != null ? String(row.data_vencimento) : null,
      valor_recebido: Number(row.valor_recebido ?? row.valor_pago_item) || 0,
      valor_encargos: Number(row.valor_encargos) || 0,
      valor_pago_item: Number(row.valor_pago_item) || 0,
      valor_fluxo_item:
        row.valor_fluxo_item != null && row.valor_fluxo_item !== ''
          ? Number(row.valor_fluxo_item)
          : null,
      plano_contas: String(row.plano_contas ?? ''),
      situacao_titulo: row.situacao_titulo != null ? String(row.situacao_titulo) : null,
      departamento: row.departamento != null ? String(row.departamento) : null,
      categoria: String(row.categoria ?? 'receita_mes') as ReceitaRecebidoCategoriaKey,
    }))
  },

  async fetchPrevistoFechamentoMes(
    ano: number,
    mes: number,
  ): Promise<ReceitaPrevistoFechamentoMes> {
    const { data, error } = await supabase.rpc(
      'receita_previsto_fechamento_mes' as never,
      { p_ano: ano, p_mes: mes } as never,
    )
    if (error) throw error
    const raw = (data ?? {}) as Record<string, unknown>
    const num = (k: string) => Number(raw[k]) || 0
    return {
      previsto: num('previsto'),
      quitado_no_mes: num('quitado_no_mes'),
      quitado_antecipado: num('quitado_antecipado'),
      quitado_pago_depois: num('quitado_pago_depois'),
      quitado_outro_mes: num('quitado_outro_mes'),
      em_aberto: num('em_aberto'),
      inadimplencia_kpi: num('inadimplencia_kpi'),
      receita_mes_caixa: num('receita_mes_caixa'),
      inad_recebida: num('inad_recebida'),
      novos_total: num('novos_total'),
      novos_vencimento_mes: num('novos_vencimento_mes'),
      novos_vencimento_anterior: num('novos_vencimento_anterior'),
      recebido_previsto_caixa: num('recebido_previsto_caixa'),
      recebido_classificado: num('recebido_classificado'),
    }
  },

  async fetchPrevistoFechamentoItens(
    ano: number,
    mes: number,
    bucket: ReceitaPrevistoFechamentoBucket,
  ): Promise<ReceitaPrevistoFechamentoItemRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_previsto_fechamento_itens' as never,
      { p_ano: ano, p_mes: mes, p_bucket: bucket } as never,
    )
    if (error) throw error
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      ci_item: Number(row.ci_item) || 0,
      ci_titulo: Number(row.ci_titulo) || 0,
      cliente: row.cliente != null ? String(row.cliente) : null,
      descricao: row.descricao != null ? String(row.descricao) : null,
      nro_titulo: row.nro_titulo != null ? String(row.nro_titulo) : null,
      data_vencimento: row.data_vencimento != null ? String(row.data_vencimento) : null,
      data_pagamento: row.data_pagamento != null ? String(row.data_pagamento) : null,
      valor_item: Number(row.valor_item) || 0,
      plano_contas: row.plano_contas != null ? String(row.plano_contas) : '',
      situacao_titulo: row.situacao_titulo != null ? String(row.situacao_titulo) : null,
    }))
  },

  async fetchPrevistoMesItens(
    ano: number,
    mes: number,
  ): Promise<ReceitaPrevistoFechamentoItemRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_previsto_mes_itens' as never,
      { p_ano: ano, p_mes: mes } as never,
    )
    if (error) throw error
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      ci_item: Number(row.ci_item) || 0,
      ci_titulo: Number(row.ci_titulo) || 0,
      cliente: row.cliente != null ? String(row.cliente) : null,
      descricao: row.descricao != null ? String(row.descricao) : null,
      nro_titulo: row.nro_titulo != null ? String(row.nro_titulo) : null,
      data_vencimento: row.data_vencimento != null ? String(row.data_vencimento) : null,
      data_pagamento: row.data_pagamento != null ? String(row.data_pagamento) : null,
      valor_item: Number(row.valor_item) || 0,
      plano_contas: row.plano_contas != null ? String(row.plano_contas) : '',
      situacao_titulo: row.situacao_titulo != null ? String(row.situacao_titulo) : null,
      departamento: row.departamento != null ? String(row.departamento) : null,
      contrato_novo: row.contrato_novo === true,
    }))
  },

  async fetchRecebidoItens(
    ano: number,
    mes: number,
    planoContas: string,
  ): Promise<ReceitaRecebidoItemRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_recebido_itens' as never,
      { p_ano: ano, p_mes: mes, p_plano_contas: planoContas } as never,
    )
    if (error) throw error
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      ci_item: Number(row.ci_item) || 0,
      ci_titulo: Number(row.ci_titulo) || 0,
      cliente: row.cliente != null ? String(row.cliente) : null,
      descricao: row.descricao != null ? String(row.descricao) : null,
      nro_titulo: row.nro_titulo != null ? String(row.nro_titulo) : null,
      data_pagamento: row.data_pagamento != null ? String(row.data_pagamento) : null,
      valor_recebido: Number(row.valor_recebido ?? row.valor_pago_item) || 0,
      valor_encargos: Number(row.valor_encargos) || 0,
      valor_pago_item: Number(row.valor_pago_item) || 0,
      valor_fluxo_item:
        row.valor_fluxo_item != null && row.valor_fluxo_item !== ''
          ? Number(row.valor_fluxo_item)
          : null,
      plano_contas: String(row.plano_contas ?? planoContas),
      situacao_titulo: row.situacao_titulo != null ? String(row.situacao_titulo) : null,
    }))
  },

  /** Títulos recebidos sem departamento mapeado em uma das áreas do rateio; mes=null → ano todo. */
  async fetchRecebidoItensSemArea(
    ano: number,
    mes: number | null,
  ): Promise<ReceitaRecebidoSemAreaItemRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_recebido_itens_sem_area' as never,
      { p_ano: ano, p_mes: mes } as never,
    )
    if (error) throw error
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      ci_item: Number(row.ci_item) || 0,
      ci_titulo: Number(row.ci_titulo) || 0,
      cliente: row.cliente != null ? String(row.cliente) : null,
      descricao: row.descricao != null ? String(row.descricao) : null,
      nro_titulo: row.nro_titulo != null ? String(row.nro_titulo) : null,
      data_pagamento: row.data_pagamento != null ? String(row.data_pagamento) : null,
      valor_recebido: Number(row.valor_recebido) || 0,
      valor_pago_item: Number(row.valor_pago_item) || 0,
      plano_contas: String(row.plano_contas ?? ''),
      departamento: String(row.departamento ?? 'Sem departamento'),
      situacao_titulo: row.situacao_titulo != null ? String(row.situacao_titulo) : null,
    }))
  },

  async fetchEncargosPorPlano(ano: number, mes: number): Promise<ReceitaRecebidoPlanoRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_encargos_por_plano' as never,
      { p_ano: ano, p_mes: mes } as never,
    )
    if (error) throw error
    return ((data ?? []) as Array<{ plano_contas: string; quantidade: number; total: number }>).map(
      (row) => ({
        plano_contas: row.plano_contas,
        quantidade: Number(row.quantidade) || 0,
        total: Number(row.total) || 0,
      }),
    )
  },

  async fetchEncargosItens(
    ano: number,
    mes: number,
    planoContas: string,
  ): Promise<ReceitaEncargosItemRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_encargos_itens' as never,
      { p_ano: ano, p_mes: mes, p_plano_contas: planoContas } as never,
    )
    if (error) throw error
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      ci_item: Number(row.ci_item) || 0,
      ci_titulo: Number(row.ci_titulo) || 0,
      cliente: row.cliente != null ? String(row.cliente) : null,
      descricao: row.descricao != null ? String(row.descricao) : null,
      nro_titulo: row.nro_titulo != null ? String(row.nro_titulo) : null,
      data_pagamento: row.data_pagamento != null ? String(row.data_pagamento) : null,
      valor_encargos: Number(row.valor_encargos) || 0,
      valor_pago_item: Number(row.valor_pago_item) || 0,
      valor_fluxo_item:
        row.valor_fluxo_item != null && row.valor_fluxo_item !== ''
          ? Number(row.valor_fluxo_item)
          : null,
      plano_contas: String(row.plano_contas ?? planoContas),
      situacao_titulo: row.situacao_titulo != null ? String(row.situacao_titulo) : null,
    }))
  },

  async fetchPrevistoPorPlano(ano: number, mes: number): Promise<ReceitaRecebidoPlanoRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_previsto_por_plano' as never,
      { p_ano: ano, p_mes: mes, p_incluir_inativos: true } as never,
    )
    if (error) throw error
    return ((data ?? []) as Array<{ plano_contas: string; quantidade: number; total: number }>).map(
      (row) => ({
        plano_contas: row.plano_contas,
        quantidade: Number(row.quantidade) || 0,
        total: Number(row.total) || 0,
      }),
    )
  },

  /** Itens previstos no mês filtrados por área (chave normalizada do departamento). */
  async fetchPrevistoItensPorArea(
    ano: number,
    mes: number,
    areaKey: string,
    incluirInativos = true,
  ): Promise<ReceitaPrevistoItemRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_previsto_itens_area' as never,
      {
        p_ano: ano,
        p_mes: mes,
        p_area_key: areaKey,
        p_incluir_inativos: incluirInativos,
      } as never,
    )
    if (error) throw error
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      ci_item: Number(row.ci_item) || 0,
      ci_titulo: Number(row.ci_titulo) || 0,
      cliente: row.cliente != null ? String(row.cliente) : null,
      descricao: row.descricao != null ? String(row.descricao) : null,
      nro_titulo: row.nro_titulo != null ? String(row.nro_titulo) : null,
      data_vencimento: row.data_vencimento != null ? String(row.data_vencimento) : null,
      valor_item: Number(row.valor_item) || 0,
      plano_contas: String(row.plano_contas ?? ''),
      situacao_titulo: row.situacao_titulo != null ? String(row.situacao_titulo) : null,
    }))
  },

  async fetchPrevistoItens(
    ano: number,
    mes: number,
    planoContas: string,
  ): Promise<ReceitaPrevistoItemRow[]> {
    const { data, error } = await supabase.rpc(
      'receita_previsto_itens' as never,
      { p_ano: ano, p_mes: mes, p_plano_contas: planoContas, p_incluir_inativos: true } as never,
    )
    if (error) throw error
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      ci_item: Number(row.ci_item) || 0,
      ci_titulo: Number(row.ci_titulo) || 0,
      cliente: row.cliente != null ? String(row.cliente) : null,
      descricao: row.descricao != null ? String(row.descricao) : null,
      nro_titulo: row.nro_titulo != null ? String(row.nro_titulo) : null,
      data_vencimento: row.data_vencimento != null ? String(row.data_vencimento) : null,
      valor_item: Number(row.valor_item) || 0,
      plano_contas: String(row.plano_contas ?? planoContas),
      situacao_titulo: row.situacao_titulo != null ? String(row.situacao_titulo) : null,
    }))
  },
}
