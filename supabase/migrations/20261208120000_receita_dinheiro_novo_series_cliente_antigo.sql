-- Receita › Dinheiro novo: acordos parcelados de clientes antigos (decisão do usuário em 2026-12-08).
--
-- Até aqui só entrava cliente novo (1º título de honorário no ano). Um cliente antigo que fecha um
-- negócio novo ficava de fora — ex.: cliente desde 2025 com uma série nova de êxito em 10 parcelas
-- a partir de out/2026.
--
-- Regra nova, além do cliente novo:
--   cliente antigo + série de ÊXITO ou SPOT lançada em parcelas (reincidência k/N com N >= 2) cuja
--   1ª parcela (1/N) vence no ano. Cada série é uma receita nova própria; as parcelas da série são
--   identificadas pelo mesmo cliente, tipo, N e data de cadastro do título.
--   Título avulso (1/1) de cliente antigo continua fora (muito êxito pequeno de processo).
--
-- As funções passam a devolver `receita` (chave de cada receita nova) e `origem`
-- ('cliente_novo' | 'cliente_antigo'). O retorno muda: DROP + CREATE das três, numa transação.

BEGIN;

DROP FUNCTION IF EXISTS public.receita_dinheiro_novo_itens(integer, integer, text);
DROP FUNCTION IF EXISTS public.receita_dinheiro_novo(integer);
DROP FUNCTION IF EXISTS public.receita_dinheiro_novo_movimentos(integer);

CREATE FUNCTION public.receita_dinheiro_novo_movimentos(p_ano integer)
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
  valor numeric,
  receita text,
  origem text
)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  WITH itens AS (
    SELECT
      public.receita_recebido_chave_cliente_lookup(i.cliente, gc.grupo_cliente) AS g,
      public.normalize_plano_contas(i.plano_contas) AS tp,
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
      -- Sucumbência é receita extraordinária da atuação no processo, não receita nova:
      -- fica fora do valor e também da regra de cliente novo.
      AND public.normalize_plano_contas(i.plano_contas) NOT LIKE 'HONOR%SUCUMB%'
  ),
  primeiro AS (
    SELECT it.g, EXTRACT(YEAR FROM min(LEAST(it.data_vencimento, it.data_pagamento)))::integer AS ano_ini
    FROM itens it
    GROUP BY it.g
  ),
  -- 1) Cliente novo no ano: todos os títulos; receita nova = cliente × tipo.
  de_cliente_novo AS (
    SELECT
      it.g, it.cliente, it.ci_titulo, it.ci_item, it.nro_titulo, it.descricao, it.plano_contas,
      it.departamento, it.data_vencimento, it.data_pagamento, it.situacao_titulo, it.valor_item, it.rec,
      it.g || ' · ' || it.tp AS receita_id,
      'cliente_novo'::text AS origem_id
    FROM itens it
    JOIN primeiro p ON p.g = it.g
    WHERE p.ano_ini = p_ano
  ),
  -- 2) Cliente antigo: séries parceladas (k/N, N >= 2) de êxito ou spot com a 1ª parcela no ano.
  serie_itens AS (
    SELECT
      it.*,
      split_part(it.reincidencia_titulo, '/', 1)::integer AS k,
      split_part(it.reincidencia_titulo, '/', 2)::integer AS n
    FROM itens it
    JOIN primeiro p ON p.g = it.g
    WHERE p.ano_ini < p_ano
      AND it.reincidencia_titulo ~ '^[0-9]+/[0-9]+$'
      AND split_part(it.reincidencia_titulo, '/', 2)::integer >= 2
      AND (it.tp LIKE 'HONOR%XITO' OR it.tp LIKE 'HONOR%SPOT')
  ),
  inicios AS (
    SELECT DISTINCT s.g, s.tp, s.n, s.data_cadastro_titulo AS cad, s.ci_titulo AS ci_ini
    FROM serie_itens s
    WHERE s.k = 1
      AND EXTRACT(YEAR FROM s.data_vencimento)::integer = p_ano
  ),
  de_cliente_antigo AS (
    SELECT DISTINCT ON (s.ci_item)
      s.g, s.cliente, s.ci_titulo, s.ci_item, s.nro_titulo, s.descricao, s.plano_contas,
      s.departamento, s.data_vencimento, s.data_pagamento, s.situacao_titulo, s.valor_item, s.rec,
      s.g || ' · ' || s.tp || ' · série ' || ini.ci_ini AS receita_id,
      'cliente_antigo'::text AS origem_id
    FROM serie_itens s
    JOIN inicios ini
      ON ini.g = s.g
     AND ini.tp = s.tp
     AND ini.n = s.n
     AND ini.cad IS NOT DISTINCT FROM s.data_cadastro_titulo
     AND ini.ci_ini <= s.ci_titulo
    ORDER BY s.ci_item, ini.ci_ini DESC
  ),
  escolhidos AS (
    SELECT * FROM de_cliente_novo
    UNION ALL
    SELECT * FROM de_cliente_antigo
  ),
  movimentos AS (
    SELECT e.*, 'faturado'::text AS b, EXTRACT(MONTH FROM e.data_vencimento)::integer AS m,
      e.valor_item AS v
    FROM escolhidos e
    WHERE e.data_vencimento IS NOT NULL
      AND e.valor_item IS NOT NULL
      AND EXTRACT(YEAR FROM e.data_vencimento)::integer = p_ano
    UNION ALL
    SELECT e.*, 'recebido'::text, EXTRACT(MONTH FROM e.data_pagamento)::integer, e.rec
    FROM escolhidos e
    WHERE e.rec <> 0
      AND EXTRACT(YEAR FROM e.data_pagamento)::integer = p_ano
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
    mv.v,
    mv.receita_id,
    mv.origem_id
  FROM movimentos mv;
$function$;

COMMENT ON FUNCTION public.receita_dinheiro_novo_movimentos(integer) IS
  'Receita › Dinheiro novo: movimentos item a item (faturado por vencimento, recebido por pagamento) de clientes novos no ano e de séries parceladas de êxito/spot de clientes antigos iniciadas no ano. Sem sucumbência.';

REVOKE ALL ON FUNCTION public.receita_dinheiro_novo_movimentos(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receita_dinheiro_novo_movimentos(integer) TO authenticated;

-- Gráfico.
CREATE FUNCTION public.receita_dinheiro_novo(p_ano integer)
RETURNS TABLE (
  grupo text,
  plano_contas text,
  departamento text,
  mes integer,
  faturado numeric,
  recebido numeric,
  receita text,
  origem text
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    mv.grupo,
    mv.plano_contas,
    mv.departamento,
    mv.mes,
    COALESCE(sum(mv.valor) FILTER (WHERE mv.base = 'faturado'), 0),
    COALESCE(sum(mv.valor) FILTER (WHERE mv.base = 'recebido'), 0),
    mv.receita,
    mv.origem
  FROM public.receita_dinheiro_novo_movimentos(p_ano) mv
  GROUP BY mv.grupo, mv.plano_contas, mv.departamento, mv.mes, mv.receita, mv.origem
  ORDER BY mv.mes, mv.grupo, mv.plano_contas, mv.departamento;
$function$;

COMMENT ON FUNCTION public.receita_dinheiro_novo(integer) IS
  'Receita › Dinheiro novo: faturado e recebido por receita nova × plano × área × mês (clientes novos e séries parceladas de êxito/spot de clientes antigos).';

REVOKE ALL ON FUNCTION public.receita_dinheiro_novo(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receita_dinheiro_novo(integer) TO authenticated;

-- Detalhamento.
CREATE FUNCTION public.receita_dinheiro_novo_itens(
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
  valor numeric,
  receita text,
  origem text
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
    mv.valor,
    mv.receita,
    mv.origem
  FROM public.receita_dinheiro_novo_movimentos(p_ano) mv
  WHERE mv.mes = p_mes
    AND mv.base = CASE WHEN p_base = 'faturado' THEN 'faturado' ELSE 'recebido' END
  ORDER BY mv.valor DESC NULLS LAST, mv.grupo, mv.ci_titulo, mv.ci_item;
$function$;

COMMENT ON FUNCTION public.receita_dinheiro_novo_itens(integer, integer, text) IS
  'Receita › Dinheiro novo: títulos do mês (faturado por vencimento ou recebido por pagamento) das receitas novas do ano.';

REVOKE ALL ON FUNCTION public.receita_dinheiro_novo_itens(integer, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receita_dinheiro_novo_itens(integer, integer, text) TO authenticated;

COMMIT;
