-- Receita › Dinheiro novo: área (departamento do título) no gráfico.
--
-- Uma receita nova (cliente × tipo) pode ter títulos em mais de uma área (ex.: Grupo Nigro em
-- 5 áreas), então o valor é aberto por área do título, como nos outros gráficos por área.
-- O retorno muda (nova coluna departamento): precisa de DROP antes do CREATE.

DROP FUNCTION IF EXISTS public.receita_dinheiro_novo(integer);

CREATE FUNCTION public.receita_dinheiro_novo(p_ano integer)
RETURNS TABLE (
  grupo text,
  plano_contas text,
  departamento text,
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
    mv.departamento,
    mv.mes,
    COALESCE(sum(mv.valor) FILTER (WHERE mv.base = 'faturado'), 0),
    COALESCE(sum(mv.valor) FILTER (WHERE mv.base = 'recebido'), 0)
  FROM public.receita_dinheiro_novo_movimentos(p_ano) mv
  GROUP BY mv.grupo, mv.plano_contas, mv.departamento, mv.mes
  ORDER BY mv.mes, mv.grupo, mv.plano_contas, mv.departamento;
$function$;

COMMENT ON FUNCTION public.receita_dinheiro_novo(integer) IS
  'Receita › Dinheiro novo: faturado (vencimento) e recebido (pagamento) por grupo × plano × área × mês dos clientes cujo 1º título de honorário na cota (sem sucumbência) é do ano.';

REVOKE ALL ON FUNCTION public.receita_dinheiro_novo(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receita_dinheiro_novo(integer) TO authenticated;
