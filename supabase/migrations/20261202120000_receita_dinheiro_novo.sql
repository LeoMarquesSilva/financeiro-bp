-- Receita › Dinheiro novo: o que entrou de clientes novos no ano.
--
-- Cliente novo = grupo de cliente (mesma chave do recebido/inadimplência) cujo primeiro título de
-- honorário na cota (vencimento ou pagamento, o que vier antes) é do ano. Cada plano de contas do
-- grupo (mensal, spot, êxito…) conta como um contrato. Não há cadastro de contrato no VIOS e até
-- dez/2025 todo honorário ia para "Honorários advocatícios", então contrato novo de cliente antigo
-- não é separável de reclassificação.
--
-- Devolve, por grupo × plano × mês do ano:
--   faturado = valor_item com vencimento no mês (mesma base do Previsto da Receita);
--   recebido = recebido líquido com pagamento no mês (mesma base do Recebido da Receita).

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
  WITH base AS (
    SELECT
      public.receita_recebido_chave_cliente_lookup(i.cliente, gc.grupo_cliente) AS g,
      i.plano_contas AS plano,
      i.data_vencimento AS venc,
      i.valor_item AS valor,
      i.data_pagamento AS pag,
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
    SELECT b.g
    FROM base b
    GROUP BY b.g
    HAVING EXTRACT(YEAR FROM min(LEAST(b.venc, b.pag)))::integer = p_ano
  ),
  movimentos AS (
    SELECT b.g, b.plano, EXTRACT(MONTH FROM b.venc)::integer AS m, b.valor AS fat, 0::numeric AS rec
    FROM base b
    JOIN novos n ON n.g = b.g
    WHERE b.venc IS NOT NULL
      AND b.valor IS NOT NULL
      AND EXTRACT(YEAR FROM b.venc)::integer = p_ano
    UNION ALL
    SELECT b.g, b.plano, EXTRACT(MONTH FROM b.pag)::integer, 0::numeric, b.rec
    FROM base b
    JOIN novos n ON n.g = b.g
    WHERE b.rec <> 0
      AND EXTRACT(YEAR FROM b.pag)::integer = p_ano
  )
  SELECT mv.g, mv.plano, mv.m, sum(mv.fat), sum(mv.rec)
  FROM movimentos mv
  GROUP BY mv.g, mv.plano, mv.m
  ORDER BY mv.m, mv.g, mv.plano;
$function$;

COMMENT ON FUNCTION public.receita_dinheiro_novo(integer) IS
  'Receita › Dinheiro novo: faturado (vencimento) e recebido (pagamento) por grupo × plano × mês dos clientes cujo 1º título de honorário na cota é do ano.';

REVOKE ALL ON FUNCTION public.receita_dinheiro_novo(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receita_dinheiro_novo(integer) TO authenticated;
