-- Clientes inativos — espelho da aba "CLIENTES INATIVOS" da planilha
-- "Núcleo de Cadastro/Clientes Inativos/CLIENTES INATIVOS.xlsx" (SharePoint Controladoria).
-- Sync: scripts/sharepoint/sync-sharepoint.mjs (fonte clientes_inativos).
-- Substitui a cópia fixa public/team/CLIENTES INATIVOS.xlsx, que parou em ago/2026.
-- CNPJ/CPF não é copiado: a apresentação só usa grupo, categoria e data de saída.

CREATE TABLE public.sp_clientes_inativos (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  data_saida     DATE,
  grupo_cliente  TEXT,
  nome           TEXT,
  tipo_saida     TEXT,
  categoria      TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX sp_clientes_inativos_data_saida_idx
  ON public.sp_clientes_inativos (data_saida);

COMMENT ON TABLE public.sp_clientes_inativos IS
  'Espelho da aba CLIENTES INATIVOS de CLIENTES INATIVOS.xlsx (site Controladoria, Núcleo de Cadastro). Uma linha por linha da planilha. Bloco Controladoria da apresentação: 1 grupo por ano, no mês da 1ª data de saída.';

CREATE TRIGGER sp_clientes_inativos_updated_at
  BEFORE UPDATE ON public.sp_clientes_inativos
  FOR EACH ROW EXECUTE FUNCTION public.set_sp_updated_at();

-- Leitura para quem está logado; a gravação é só da sync (service role, fora do RLS).
ALTER TABLE public.sp_clientes_inativos ENABLE ROW LEVEL SECURITY;

CREATE POLICY sp_clientes_inativos_leitura ON public.sp_clientes_inativos
  FOR SELECT TO authenticated USING (true);

GRANT SELECT ON public.sp_clientes_inativos TO authenticated;
