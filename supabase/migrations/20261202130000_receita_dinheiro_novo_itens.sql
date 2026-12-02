-- Receita › Dinheiro novo: detalhamento por título ao clicar no mês.
--
-- A regra de cliente novo passa a viver só em receita_dinheiro_novo_movimentos (item a item);
-- o gráfico (receita_dinheiro_novo) e o detalhamento (receita_dinheiro_novo_itens) leem dela.
--
-- Cada item gera até dois movimentos: 'faturado' no mês do vencimento (valor_item) e
-- 'recebido' no mês do pagamento (recebido líquido), como no Previsto e no Recebido da Receita.

CREATE OR REPLACE FUNCTION public.receita_dinheiro_novo_movimentos(p_ano integer)
RETURNS TABLE (
  grupo text,
  cliente text,
  ci_titulo integer,
  ci_item integer,
  nro_titulo text,
  descricao text,
  plano_contas text,
  departamento text,
  data_vencimento date,
  data_pagamento date,
  situacao_titulo text,
  base text,
  mes integer,
  valor numeric
)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  WITH itens AS (
    SELECT
      public.receita_recebido_chave_cliente_lookup(i.cliente, gc.grupo_cliente) AS g,
      i.*,
      CASE
        WHEN i.data_pagamento IS NOT NULL
          AND i.valor_pago_item IS NOT NULL
          AND i.valor_pago_item <> 0
        THEN public.receita_item_recebido_liquido(i)
        ELSE 0::numeric
      END AS rec
    FROM financeiro_parcelas_itens i
    LEFT JOIN public.receita_grupo_por_nome_cliente gc
      ON gc.cliente_norm = lower(trim(COALESCE(i.cliente, '')))
    WHERE (i.tipo IS NULL OR i.tipo = 'RECEBER')
      AND i.plano_contas IS NOT NULL
      AND public.plano_contas_na_cota(i.plano_contas)
  ),
  novos AS (
    SELECT it.g
    FROM itens it
    GROUP BY it.g
    HAVING EXTRACT(YEAR FROM min(LEAST(it.data_vencimento, it.data_pagamento)))::integer = p_ano
  ),
  do_grupo AS (
    SELECT it.*
    FROM itens it
    JOIN novos n ON n.g = it.g
  ),
  movimentos AS (
    SELECT d.*, 'faturado'::text AS b, EXTRACT(MONTH FROM d.data_vencimento)::integer AS m,
      d.valor_item AS v
    FROM do_grupo d
    WHERE d.data_vencimento IS NOT NULL
      AND d.valor_item IS NOT NULL
      AND EXTRACT(YEAR FROM d.data_vencimento)::integer = p_ano
    UNION ALL
    SELECT d.*, 'recebido'::text, EXTRACT(MONTH FROM d.data_pagamento)::integer, d.rec
    FROM do_grupo d
    WHERE d.rec <> 0
      AND EXTRACT(YEAR FROM d.data_pagamento)::integer = p_ano
  )
  SELECT
    mv.g,
    NULLIF(trim(mv.cliente), ''),
    mv.ci_titulo,
    mv.ci_item,
    COALESCE(
      NULLIF(trim(mv.nro_titulo), ''),
      (SELECT NULLIF(trim(fp.nro_titulo), '') FROM financeiro_parcelas fp
        WHERE fp.ci_titulo = mv.ci_titulo LIMIT 1)
    ),
    NULLIF(trim(mv.descricao), ''),
    mv.plano_contas,
    COALESCE(NULLIF(trim(mv.departamento), ''), 'Sem departamento'),
    mv.data_vencimento,
    mv.data_pagamento,
    NULLIF(trim(mv.situacao_titulo), ''),
    mv.b,
    mv.m,
    mv.v
  FROM movimentos mv;
$function$;

COMMENT ON FUNCTION public.receita_dinheiro_novo_movimentos(integer) IS
  'Receita › Dinheiro novo: movimentos item a item (faturado por vencimento, recebido por pagamento) dos clientes cujo 1º título de honorário na cota é do ano.';

REVOKE ALL ON FUNCTION public.receita_dinheiro_novo_movimentos(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receita_dinheiro_novo_movimentos(integer) TO authenticated;

-- Gráfico: mesmo retorno de antes, agora a partir dos movimentos.
CREATE OR REPLACE FUNCTION public.receita_dinheiro_novo(p_ano integer)
RETURNS TABLE (
  grupo text,
  plano_contas text,
  mes integer,
  faturado numeric,
  recebido numeric
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    mv.grupo,
    mv.plano_contas,
    mv.mes,
    COALESCE(sum(mv.valor) FILTER (WHERE mv.base = 'faturado'), 0),
    COALESCE(sum(mv.valor) FILTER (WHERE mv.base = 'recebido'), 0)
  FROM public.receita_dinheiro_novo_movimentos(p_ano) mv
  GROUP BY mv.grupo, mv.plano_contas, mv.mes
  ORDER BY mv.mes, mv.grupo, mv.plano_contas;
$function$;

-- Detalhamento: títulos do mês na base escolhida ('faturado' ou 'recebido').
CREATE OR REPLACE FUNCTION public.receita_dinheiro_novo_itens(
  p_ano integer,
  p_mes integer,
  p_base text DEFAULT 'recebido'
)
RETURNS TABLE (
  grupo text,
  cliente text,
  ci_titulo integer,
  ci_item integer,
  nro_titulo text,
  descricao text,
  plano_contas text,
  departamento text,
  data_vencimento date,
  data_pagamento date,
  situacao_titulo text,
  valor numeric
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    mv.grupo,
    mv.cliente,
    mv.ci_titulo,
    mv.ci_item,
    mv.nro_titulo,
    mv.descricao,
    mv.plano_contas,
    mv.departamento,
    mv.data_vencimento,
    mv.data_pagamento,
    mv.situacao_titulo,
    mv.valor
  FROM public.receita_dinheiro_novo_movimentos(p_ano) mv
  WHERE mv.mes = p_mes
    AND mv.base = CASE WHEN p_base = 'faturado' THEN 'faturado' ELSE 'recebido' END
  ORDER BY mv.valor DESC NULLS LAST, mv.grupo, mv.ci_titulo, mv.ci_item;
$function$;

COMMENT ON FUNCTION public.receita_dinheiro_novo_itens(integer, integer, text) IS
  'Receita › Dinheiro novo: títulos do mês (faturado por vencimento ou recebido por pagamento) dos clientes novos no ano.';

REVOKE ALL ON FUNCTION public.receita_dinheiro_novo_itens(integer, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receita_dinheiro_novo_itens(integer, integer, text) TO authenticated;
