import { MESES_NOME } from '@/features/receita/constants'

export type ClienteInativoMesRow = {
  mes: number
  mesLabel: string
  qtd: number
  /** Nomes curtos do grupo (sem prefixo "Grupo "). */
  grupos: string[]
}

export type ClientesInativosAno = {
  ano: number
  mensal: ClienteInativoMesRow[]
  mensalAtivo: ClienteInativoMesRow[]
  total: number
}

/** Linha de sp_clientes_inativos (espelho de CLIENTES INATIVOS.xlsx no SharePoint). */
export type ClienteInativoLinha = {
  data_saida: string | null
  grupo_cliente: string | null
  categoria: string | null
}

function shortGrupo(g: string): string {
  return g.replace(/^Grupo\s+/i, '').trim()
}

/**
 * Clientes inativados no ano: conta 1× por grupo_cliente, no mês da 1ª data de saída
 * do ano (só categoria "Cliente inativo"; categoria vazia também conta).
 */
export function agruparClientesInativos(
  linhas: ClienteInativoLinha[],
  ano: number,
): ClientesInativosAno {
  /** chave grupo → 1ª saída no ano (YYYY-MM-DD) */
  const byGrupo = new Map<string, { label: string; data: string }>()
  for (const r of linhas) {
    const grupo = String(r.grupo_cliente ?? '').trim()
    if (!grupo) continue
    const cat = String(r.categoria ?? '')
      .trim()
      .toLowerCase()
    if (cat && cat !== 'cliente inativo') continue
    const data = String(r.data_saida ?? '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || Number(data.slice(0, 4)) !== ano) continue
    const key = grupo.toLowerCase()
    const prev = byGrupo.get(key)
    if (!prev || data < prev.data) {
      byGrupo.set(key, { label: shortGrupo(grupo), data })
    }
  }

  const buckets = new Map<number, string[]>()
  for (const { label, data } of byGrupo.values()) {
    const mes = Number(data.slice(5, 7))
    const list = buckets.get(mes) ?? []
    list.push(label)
    buckets.set(mes, list)
  }

  const mensal: ClienteInativoMesRow[] = Array.from({ length: 12 }, (_, i) => {
    const mes = i + 1
    const grupos = (buckets.get(mes) ?? []).slice().sort((a, b) => a.localeCompare(b, 'pt-BR'))
    return {
      mes,
      mesLabel: MESES_NOME[i] ?? String(mes),
      qtd: grupos.length,
      grupos,
    }
  })

  const mensalAtivo = mensal.filter((m) => m.qtd > 0)
  const total = mensal.reduce((s, m) => s + m.qtd, 0)

  return { ano, mensal, mensalAtivo, total }
}
