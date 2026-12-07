// Para testes com `node --test` que importam módulos de src/: resolve o alias "@/" e os
// imports sem extensão (padrão do Vite). Importe este arquivo antes de um `await import()`
// do módulo testado (imports estáticos são resolvidos antes do registro do hook).
import fs from 'node:fs'
import path from 'node:path'
import { registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src')

registerHooks({
  resolve(specifier, context, nextResolve) {
    const alias = specifier.startsWith('@/')
    const relativo = specifier.startsWith('.') && context.parentURL?.includes('/src/')
    if ((alias || relativo) && !path.extname(specifier)) {
      const base = alias
        ? path.join(SRC, specifier.slice(2))
        : path.resolve(path.dirname(fileURLToPath(context.parentURL!)), specifier)
      const achado = [`${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')].find((p) =>
        fs.existsSync(p),
      )
      if (achado) return nextResolve(pathToFileURL(achado).href, context)
    }
    return nextResolve(specifier, context)
  },
})
