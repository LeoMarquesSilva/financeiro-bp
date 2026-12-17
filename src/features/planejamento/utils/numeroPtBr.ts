/** Número em pt-BR para os campos editáveis do planejamento. `casas` = casas decimais do campo (0 = reais inteiros); `moeda` mostra sempre milhar e centavos. */
export function formatarNumero(v: number, casas: number, moeda = false): string {
  if (!Number.isFinite(v)) return ''
  return v.toLocaleString('pt-BR', {
    minimumFractionDigits: moeda ? casas : 0,
    maximumFractionDigits: casas,
    useGrouping: moeda || casas === 0,
  })
}

/**
 * Lê o que foi digitado. Com vírgula, ela é o decimal e os pontos são milhar ("1.234,5").
 * Sem vírgula, um ponto só é decimal ("6.49" = 6,49), exceto em campo de reais inteiros no formato de milhar ("9.000").
 */
export function lerNumero(texto: string, casas: number): number | null {
  const t = texto.replace(/\s|R\$|%/g, '')
  if (t === '' || t === '-') return null
  const pontos = t.split('.').length - 1
  const milhar = t.includes(',') || pontos > 1 || (casas === 0 && /^-?\d{1,3}\.\d{3}$/.test(t))
  const n = Number((milhar ? t.replace(/\./g, '') : t).replace(',', '.'))
  return Number.isFinite(n) ? n : null
}
