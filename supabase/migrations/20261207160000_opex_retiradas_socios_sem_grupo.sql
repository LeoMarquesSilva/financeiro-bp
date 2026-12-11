-- Retiradas dos sócios sem grupo de conta fora do OPEX.
--
-- No plano de contas de 2025, as contas 2.4.01 (Ricardo Pires) e 2.4.02 (Gustavo Bismarchi)
-- registram o que foi pago aos sócios: 84,6% é distribuição de lucros ("DISTR. LUCROS", "DL")
-- e o resto são despesas pessoais dos sócios pagas pelo escritório (aluguel, condomínio,
-- convênio médico, multas). O VIOS manda esses itens sem grupo de conta, e item sem grupo
-- entrava no OPEX: R$ 1.528.466,07 a mais em jan–set/2025 no painel OPEX, no Resultado de
-- caixa da Receita, no Planejamento e no DL.
--
-- opex_grupo_efetivo trata conta 2.4.x sem grupo como DISTRIBUIÇÃO DE LUCROS. Item que já
-- vem com grupo não muda. Todas as regras que decidem o que é OPEX passam a usar o grupo efetivo.

CREATE OR REPLACE FUNCTION public.opex_grupo_efetivo(p_grupo text, p_conta text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE
    WHEN nullif(trim(coalesce(p_grupo, '')), '') IS NULL
      AND coalesce(p_conta, '') LIKE '2.4.%'
      THEN 'DISTRIBUICAO DE LUCROS'
    ELSE p_grupo
  END;
$function$;

CREATE OR REPLACE FUNCTION public.opex_item_elegivel(i financeiro_parcelas_itens)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT public.financeiro_titulo_eh_pagar(i.tipo)
    AND NOT public.opex_grupo_excluido(public.opex_grupo_efetivo(i.grupo_conta, i.conta_numero));
$function$;

CREATE OR REPLACE FUNCTION public.opex_item_elegivel_departamento(i financeiro_parcelas_itens)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT public.financeiro_titulo_eh_pagar(i.tipo)
    AND NOT public.opex_norm_grupo(public.opex_grupo_efetivo(i.grupo_conta, i.conta_numero)) = ANY(ARRAY[
      'DISTRIBUICAO DE LUCROS',
      'SOCIOS',
      'OUTRAS RECEITAS OPERACIONAIS',
      'SAIDAS - EMPRESTIMOS APL. E DEVOLUCOES',
      'DEDUCOES DA RECEITA'
    ]);
$function$;

-- Resultado de caixa: as retiradas passam da coluna OPEX para Distribuição.
CREATE OR REPLACE FUNCTION public.receita_resultado_caixa_mensal(p_ano integer)
 RETURNS TABLE(ano integer, mes integer, receita numeric, opex numeric, distribuicao numeric, investimentos numeric, financeiro numeric, deducoes numeric, repasses numeric, transferencias numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH anos AS (
    SELECT unnest(ARRAY[p_ano - 1, p_ano]) AS ano
  ),
  saidas AS (
    SELECT
      extract(year FROM i.data_pagamento)::integer AS ano,
      extract(month FROM i.data_pagamento)::integer AS mes,
      CASE
        WHEN NOT public.opex_grupo_excluido(public.opex_grupo_efetivo(i.grupo_conta, i.conta_numero)) THEN 'opex'
        WHEN i.plano_contas ILIKE '%TRANSF%ENTRE CONTAS%' THEN 'transferencias'
        WHEN public.opex_norm_grupo(public.opex_grupo_efetivo(i.grupo_conta, i.conta_numero)) IN ('DISTRIBUICAO DE LUCROS', 'SOCIOS') THEN 'distribuicao'
        WHEN public.opex_norm_grupo(public.opex_grupo_efetivo(i.grupo_conta, i.conta_numero)) = 'INVESTIMENTOS' THEN 'investimentos'
        WHEN public.opex_norm_grupo(public.opex_grupo_efetivo(i.grupo_conta, i.conta_numero)) = 'SAIDAS - EMPRESTIMOS APL. E DEVOLUCOES' THEN 'financeiro'
        WHEN public.opex_norm_grupo(public.opex_grupo_efetivo(i.grupo_conta, i.conta_numero)) = 'DEDUCOES DA RECEITA' THEN 'deducoes'
        WHEN public.opex_norm_grupo(public.opex_grupo_efetivo(i.grupo_conta, i.conta_numero)) = 'OUTRAS RECEITAS OPERACIONAIS' THEN 'repasses'
      END AS categoria,
      public.opex_valor_pago(i) AS valor
    FROM financeiro_parcelas_itens i
    WHERE public.financeiro_titulo_eh_pagar(i.tipo)
      AND i.data_pagamento >= make_date(p_ano - 1, 1, 1)
      AND i.data_pagamento < make_date(p_ano + 1, 1, 1)
  ),
  saidas_mes AS (
    SELECT
      s.ano,
      s.mes,
      sum(s.valor) FILTER (WHERE s.categoria = 'opex') AS opex,
      sum(s.valor) FILTER (WHERE s.categoria = 'distribuicao') AS distribuicao,
      sum(s.valor) FILTER (WHERE s.categoria = 'investimentos') AS investimentos,
      sum(s.valor) FILTER (WHERE s.categoria = 'financeiro') AS financeiro,
      sum(s.valor) FILTER (WHERE s.categoria = 'deducoes') AS deducoes,
      sum(s.valor) FILTER (WHERE s.categoria = 'repasses') AS repasses,
      sum(s.valor) FILTER (WHERE s.categoria = 'transferencias') AS transferencias
    FROM saidas s
    GROUP BY 1, 2
  )
  SELECT
    a.ano,
    r.mes,
    round(coalesce(r.recebido, 0)::numeric, 2),
    round(coalesce(s.opex, 0)::numeric, 2),
    round(coalesce(s.distribuicao, 0)::numeric, 2),
    round(coalesce(s.investimentos, 0)::numeric, 2),
    round(coalesce(s.financeiro, 0)::numeric, 2),
    round(coalesce(s.deducoes, 0)::numeric, 2),
    round(coalesce(s.repasses, 0)::numeric, 2),
    round(coalesce(s.transferencias, 0)::numeric, 2)
  FROM anos a
  CROSS JOIN LATERAL public.receita_totais_mensais(a.ano) r
  LEFT JOIN saidas_mes s ON s.ano = a.ano AND s.mes = r.mes
  ORDER BY a.ano, r.mes;
$function$;

CREATE OR REPLACE FUNCTION public.dl_resultado_mensal_vivo(p_ano integer)
 RETURNS TABLE(area_key text, mes integer, receita_bruta numeric, liberacao_recursos numeric, impostos numeric, aliquota numeric, aliquota_herdada boolean, desp_operacionais numeric, desp_controladoria numeric, desp_indiretas numeric, profissionais numeric, pct_controladoria numeric, origem_profissionais text, origem_controladoria text, socios_prolabore numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.current_user_is_admin() THEN
    RAISE EXCEPTION 'Acesso restrito a administradores';
  END IF;

  RETURN QUERY
  WITH meses AS (
    SELECT g AS mes, make_date(p_ano, g, 1) AS ini, (make_date(p_ano, g, 1) + interval '1 month - 1 day')::date AS fim
    FROM generate_series(1, 12) AS g
  ),
  aliq AS (
    SELECT ms.mes, a.aliquota, a.herdada FROM meses ms CROSS JOIN LATERAL public.dl_aliquota(p_ano, ms.mes) a
  ),
  itens AS (
    SELECT i.*, extract(month FROM i.data_pagamento)::integer AS m
    FROM financeiro_parcelas_itens i
    WHERE i.data_pagamento >= make_date(p_ano, 1, 1)
      AND i.data_pagamento < make_date(p_ano + 1, 1, 1)
  ),
  rec AS (
    SELECT a.area_key, i.m,
      sum(i.valor_pago_item) AS bruto,
      sum(i.valor_pago_item) FILTER (WHERE i.cliente ILIKE 'banco do brasil%') AS lib,
      sum(i.valor_pago_item) FILTER (WHERE trim(i.nfse_titulo) ~ '^[0-9]+$') AS base_nf
    FROM itens i
    JOIN dl_areas a ON a.departamento = i.departamento
    WHERE i.tipo = 'RECEBER'
      AND i.plano_contas IN (
        'HONORÁRIOS ADVOCATÍCIOS', 'HONORÁRIOS DE ÊXITO', 'HONORÁRIOS DE MANUTENÇÃO',
        'HONORÁRIOS DE SUCUMBÊNCIA', 'HONORÁRIOS MENSAIS', 'HONORÁRIOS SPOT',
        'HONORÁRIOS POR HORA TRABALHADA'
      )
    GROUP BY 1, 2
  ),
  pag AS (
    -- OPEX, menos impostos sobre faturamento (já descontados na receita líquida).
    SELECT i.departamento, i.m, abs(coalesce(i.valor_pago_item, 0)) AS v
    FROM itens i
    WHERE public.financeiro_titulo_eh_pagar(i.tipo)
      AND NOT public.opex_grupo_excluido(public.opex_grupo_efetivo(i.grupo_conta, i.conta_numero))
      AND coalesce(i.conta_numero, '') NOT LIKE '5.14.03%'
      AND coalesce(i.conta_numero, '') NOT LIKE '3.3.%'
  ),
  desp_area AS (
    SELECT a.area_key, p.m, sum(p.v) AS v
    FROM pag p JOIN dl_areas a ON a.departamento = p.departamento
    GROUP BY 1, 2
  ),
  ctrl AS (
    SELECT p.m, sum(p.v) AS v FROM pag p WHERE p.departamento = 'Operações Legais' GROUP BY 1
  ),
  indir AS (
    SELECT p.m, sum(p.v) AS v
    FROM pag p
    WHERE p.departamento IN ('Facilities', 'Financeiro', 'Marketing', 'R.H.', 'T.I.', 'Comercial')
    GROUP BY 1
  ),
  socios AS (
    SELECT i.m, sum(abs(coalesce(i.valor_pago_item, 0))) AS v
    FROM itens i
    WHERE public.financeiro_titulo_eh_pagar(i.tipo) AND i.plano_contas = 'PRÓ-LABORE'
    GROUP BY 1
  ),
  rh AS (
    -- Trabalhou ao menos um dia no mês na área (quem entra no último dia conta no mês seguinte).
    SELECT a.area_key, ms.mes, count(t.id)::numeric AS n
    FROM dl_areas a
    CROSS JOIN meses ms
    LEFT JOIN sp_turnover t
      ON t.area = ANY (a.areas_rh)
     AND coalesce(t.cargo, '') NOT ILIKE '%parceiro%'
     AND t.admissao < ms.fim
     AND (t.desligamento IS NULL OR t.desligamento >= ms.ini)
    GROUP BY 1, 2
  ),
  lo_mes AS (
    SELECT ms.mes, (SELECT max(x.mes) FROM legal_ops_rateio_mensal x WHERE x.ano = p_ano AND x.mes <= ms.mes) AS mes_fonte
    FROM meses ms
  ),
  lo AS (
    SELECT a.area_key, l.mes, l.mes_fonte, r.pct
    FROM dl_areas a
    CROSS JOIN lo_mes l
    LEFT JOIN legal_ops_rateio_mensal r ON r.ano = p_ano AND r.mes = l.mes_fonte AND r.area = a.area_legal_ops
  ),
  params AS (
    SELECT a.area_key, ms.mes,
      coalesce(pm.profissionais, rh.n, 0) AS prof,
      CASE WHEN pm.profissionais IS NOT NULL THEN 'manual' ELSE 'cadastro_rh' END AS origem_prof,
      coalesce(pm.pct_controladoria, CASE WHEN lo.mes_fonte IS NOT NULL THEN coalesce(lo.pct, 0) END, 0) AS pct,
      CASE
        WHEN pm.pct_controladoria IS NOT NULL THEN 'manual'
        WHEN lo.mes_fonte = ms.mes THEN 'legal_ops'
        WHEN lo.mes_fonte IS NOT NULL THEN 'legal_ops_herdado'
        ELSE 'sem_dado'
      END AS origem_pct
    FROM dl_areas a
    CROSS JOIN meses ms
    LEFT JOIN dl_parametros_mensais pm ON pm.ano = p_ano AND pm.mes = ms.mes AND pm.area_key = a.area_key
    LEFT JOIN rh ON rh.area_key = a.area_key AND rh.mes = ms.mes
    LEFT JOIN lo ON lo.area_key = a.area_key AND lo.mes = ms.mes
  ),
  hc AS (
    SELECT p.mes, sum(p.prof) AS total FROM params p GROUP BY 1
  )
  SELECT
    p.area_key,
    p.mes,
    round(coalesce(r.bruto, 0)::numeric, 2),
    round(coalesce(r.lib, 0)::numeric, 2),
    round((coalesce(r.base_nf, 0) * al.aliquota / 100)::numeric, 2),
    al.aliquota,
    al.herdada,
    round(coalesce(da.v, 0)::numeric, 2),
    round((coalesce(c.v, 0) * p.pct / 100)::numeric, 2),
    round(CASE
      WHEN coalesce(h.total, 0) > 0 AND (ix.v IS NOT NULL OR r.bruto IS NOT NULL)
        THEN (coalesce(ix.v, 0) + coalesce(s.v, 0)) / h.total * p.prof
      ELSE 0
    END::numeric, 2),
    p.prof,
    p.pct,
    p.origem_prof,
    p.origem_pct,
    round(coalesce(s.v, 0)::numeric, 2)
  FROM params p
  JOIN hc h ON h.mes = p.mes
  JOIN aliq al ON al.mes = p.mes
  LEFT JOIN socios s ON s.m = p.mes
  LEFT JOIN rec r ON r.area_key = p.area_key AND r.m = p.mes
  LEFT JOIN desp_area da ON da.area_key = p.area_key AND da.m = p.mes
  LEFT JOIN ctrl c ON c.m = p.mes
  LEFT JOIN indir ix ON ix.m = p.mes
  ORDER BY p.area_key, p.mes;
END;
$function$;

CREATE OR REPLACE FUNCTION public.planejamento_pagos_ano(p_ano integer)
 RETURNS TABLE(mes integer, departamento_vios text, departamento text, valor numeric, subgrupo_pessoas text, folha boolean, data_pagamento date, reclassificado boolean, pessoa_sem_match boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH pessoas AS (SELECT * FROM public.planejamento_pessoa_departamento()),
  itens AS (
    SELECT
      i.*,
      public.planejamento_subgrupo_pessoas(i.conta_numero) AS sub,
      coalesce(i.descricao, '') ILIKE '%folha%' AS desc_folha,
      coalesce(i.departamento IN (SELECT a.departamento FROM dl_areas a) OR i.departamento = 'Operações Legais', false) AS dep_operacional
    FROM financeiro_parcelas_itens i
    WHERE public.financeiro_titulo_eh_pagar(i.tipo)
      AND NOT public.opex_grupo_excluido(public.opex_grupo_efetivo(i.grupo_conta, i.conta_numero))
      AND coalesce(i.conta_numero, '') NOT LIKE '5.14.03%'
      AND coalesce(i.conta_numero, '') NOT LIKE '3.3.%'
      AND i.data_pagamento >= make_date(p_ano, 1, 1) - interval '1 month'
      AND i.data_pagamento < make_date(p_ano + 1, 1, 1) + interval '1 month'
  ),
  marcados AS (
    SELECT
      i.*,
      (i.sub IS NOT NULL OR i.desc_folha) AS de_pessoas,
      p.departamento AS dep_pessoa
    FROM itens i
    LEFT JOIN pessoas p ON p.nome_norm = public.planejamento_norm_nome(i.cliente)
  )
  SELECT
    extract(month FROM m.data_pagamento)::integer,
    m.departamento,
    CASE
      WHEN p_ano <= 2025 AND m.de_pessoas AND NOT m.dep_operacional AND m.dep_pessoa IS NOT NULL THEN m.dep_pessoa
      ELSE m.departamento
    END,
    abs(coalesce(m.valor_pago_item, 0)),
    m.sub,
    coalesce(m.sub IN ('Associados', 'CLT'), false) OR (m.desc_folha AND m.dep_pessoa IS NOT NULL),
    m.data_pagamento,
    p_ano <= 2025 AND m.de_pessoas AND NOT m.dep_operacional AND m.dep_pessoa IS NOT NULL
      AND m.dep_pessoa IS DISTINCT FROM m.departamento,
    p_ano <= 2025 AND m.de_pessoas AND NOT m.dep_operacional AND m.dep_pessoa IS NULL
  FROM marcados m;
$function$;
