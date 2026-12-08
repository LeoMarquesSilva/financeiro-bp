// Substitui src/lib/supabaseClient.ts nos testes (sem import.meta.env do Vite).
// Só serve para importar módulos que usam o cliente sem chamá-lo; qualquer uso falha.
export const supabase = new Proxy(
  {},
  {
    get(_alvo, prop) {
      throw new Error(`supabase.${String(prop)} não está disponível nos testes`)
    },
  },
)
