import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'
import { formatarNumero, lerNumero } from '../utils/numeroPtBr'

/** Campo numérico pt-BR (vírgula decimal; o ponto também é aceito). Confirma ao sair do campo ou com Enter. Fundo âmbar = premissa editável. */
export function NumInput({
  value,
  onChange,
  casas = 2,
  sufixo,
  moeda,
  vazioMantem,
  className,
  inputClassName,
  min,
  max,
  ariaLabel,
  disabled,
}: {
  value: number
  onChange: (v: number) => void
  casas?: number
  sufixo?: string
  /** Valor em R$: separador de milhar e centavos sempre à mostra. */
  moeda?: boolean
  /** Campo apagado volta ao valor atual, em vez de virar zero (metas e nº de bônus). */
  vazioMantem?: boolean
  className?: string
  inputClassName?: string
  min?: number
  max?: number
  ariaLabel?: string
  disabled?: boolean
}) {
  const [texto, setTexto] = useState(formatarNumero(value, casas, moeda))
  useEffect(() => setTexto(formatarNumero(value, casas, moeda)), [value, casas, moeda])
  const confirmar = () => {
    // Em campo de R$ com centavos, "900.000" é novecentos mil.
    let n = lerNumero(texto, moeda ? 0 : casas)
    if (n == null) {
      if (vazioMantem) {
        setTexto(formatarNumero(value, casas, moeda))
        return
      }
      n = 0
    }
    if (min != null) n = Math.max(min, n)
    if (max != null) n = Math.min(max, n)
    setTexto(formatarNumero(n, casas, moeda))
    if (n !== value) onChange(n)
  }
  return (
    <span className={cn('inline-flex items-center gap-1', className)}>
      <input
        value={texto}
        aria-label={ariaLabel}
        disabled={disabled}
        inputMode="decimal"
        onChange={(e) => setTexto(e.target.value)}
        onBlur={confirmar}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        }}
        className={cn(
          'h-7 w-full min-w-0 rounded-md border border-amber-300 bg-amber-50 px-1.5 text-right text-xs tabular-nums focus:outline-none focus:ring-1 focus:ring-amber-400 disabled:opacity-60',
          inputClassName,
        )}
      />
      {sufixo && <span className="shrink-0 text-[10px] text-slate-400">{sufixo}</span>}
    </span>
  )
}
