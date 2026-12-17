import { useQuery } from '@tanstack/react-query'
import { receitaService } from '../services/receitaService'

export function useReceitaResultadoCaixa(ano: number) {
  return useQuery({
    queryKey: ['receita', 'resultado-caixa', ano],
    queryFn: () => receitaService.fetchResultadoCaixaMensal(ano),
  })
}

/** Despesas do DRE por bloco (ano e ano anterior). */
export function useReceitaDreBlocos(ano: number) {
  return useQuery({
    queryKey: ['receita', 'dre-blocos', ano],
    queryFn: () => receitaService.fetchDreBlocosMensais(ano),
  })
}
