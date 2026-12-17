import { useCallback, useState } from 'react'

/** Como cada bloco da aba Metas 2027 começa: premissas abertas, metas operacionais minimizadas. */
const PADRAO = { pessoas: true, despesas: true, outras: true, operacionais: false }
export type BlocoMetas = keyof typeof PADRAO
type Abertos = Record<BlocoMetas, boolean>

const PREMISSAS: readonly BlocoMetas[] = ['pessoas', 'despesas', 'outras']
const CHAVE = 'sioe:planejamento:blocos-abertos'

function ler(): Abertos {
  const abertos: Abertos = { ...PADRAO }
  try {
    const v = JSON.parse(localStorage.getItem(CHAVE) ?? '{}') as Partial<Record<BlocoMetas, unknown>> | null
    for (const b of Object.keys(PADRAO) as BlocoMetas[]) {
      const x = v?.[b]
      if (typeof x === 'boolean') abertos[b] = x
    }
  } catch {
    // Valor inválido ou navegador sem armazenamento: fica no padrão.
  }
  return abertos
}

/** Blocos da aba Metas 2027 que abrem e minimizam. A escolha fica guardada neste navegador. */
export function useBlocosAbertos() {
  const [abertos, setAbertos] = useState<Abertos>(ler)
  const mudar = useCallback((novos: Abertos) => {
    setAbertos(novos)
    try {
      localStorage.setItem(CHAVE, JSON.stringify(novos))
    } catch {
      // Sem armazenamento no navegador: vale só até fechar a página.
    }
  }, [])
  const algumaPremissaAberta = PREMISSAS.some((b) => abertos[b])
  return {
    algumaPremissaAberta,
    alternarPremissas: () => mudar({ ...abertos, ...Object.fromEntries(PREMISSAS.map((b) => [b, !algumaPremissaAberta])) }),
    recolher: (b: BlocoMetas) => ({ aberta: abertos[b], onAlternar: () => mudar({ ...abertos, [b]: !abertos[b] }) }),
  }
}
