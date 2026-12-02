-- Receita › Dinheiro novo: sucumbência fora (decisão do usuário em 2026-12-02).
-- Sucumbência não é contrato novo: é receita extraordinária, que vem da atuação no processo
-- (costuma vir junto com o êxito). Sai do valor e da regra de cliente novo (1º título de
-- honorário do grupo). receita_dinheiro_novo e receita_dinheiro_novo_itens leem desta função,
-- então só ela muda.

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
      -- Sucumbência é receita extraordinária da atuação no processo, não contrato novo:
      -- fica fora do valor e também da regra de cliente novo.
      AND public.normalize_plano_contas(i.plano_contas) NOT LIKE 'HONOR%SUCUMB%'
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
