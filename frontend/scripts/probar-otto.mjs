// Mide qué tan bien OTTO entiende preguntas escritas, sin navegador: carga faq-bot.js, el contenido de la
// app (FAQS, SINONIMOS, pasos del recorrido) y una lista de frases como las escribiría un usuario real.
//
//   node probar-busqueda.mjs <faq-bot.js> <ayuda.js> <frases.mjs> [-v]
//
// frases.mjs exporta:
//   FRASES = [['olvide mi nip', '7'], ['donde subo un pdf', '3|T:Archivo'], ['que hora es', 'none'], ...]
//     esperado: índice de la FAQ, 'T:<título del paso>' o 'none' (fuera de tema). Varias válidas con |.
//   pasos(contenido)  (opcional) → pasos del recorrido; por defecto contenido.TOUR.
//
// Meta (sale con error si no se cumple): ≥ 90 % de las frases del tema con la respuesta correcta directa o
// entre las sugerencias, y ≥ 90 % de las frases fuera de tema sin una respuesta directa inventada. Mide también con frases NUEVAS que no usaste para ajustar.
import fs from 'node:fs'
import vm from 'node:vm'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const [bot, ayuda, frasesPath, flag] = process.argv.slice(2)
if (!frasesPath) {
  console.log('Uso: node probar-busqueda.mjs <faq-bot.js> <ayuda.js> <frases.mjs> [-v]')
  process.exit(2)
}
const ctx = { document: { documentElement: { lang: 'es' } } }
ctx.window = ctx
vm.createContext(ctx)
vm.runInContext(fs.readFileSync(bot, 'utf8'), ctx)
const contenido = await import(pathToFileURL(path.resolve(ayuda)).href)
const prueba = await import(pathToFileURL(path.resolve(frasesPath)).href)
const pasos = prueba.pasos ? prueba.pasos(contenido) : contenido.TOUR || []
const buscador = ctx.FaqBot.crearBuscador(contenido.FAQS, pasos, contenido.SINONIMOS || [])

let n = 0, directo = 0, bien = 0, fuera = 0, fueraBien = 0
const fallas = []
for (const [frase, esperado] of prueba.FRASES) {
  const d = buscador.decidir(frase)
  const validas = esperado.split('|')
  const paso = d.paso != null ? 'T:' + pasos[d.paso].title : null
  const resumen = (d.tipo === 'respuesta' ? `respuesta ${d.faq}` : d.tipo === 'sugerencias' ? `sugerencias ${d.faqs.join(',')}` : 'nada') + (paso ? ` + ${paso}` : '')
  if (flag === '-v') console.log(`"${frase}" → ${resumen}`)
  if (esperado === 'none') {
    fuera++
    if (d.tipo !== 'respuesta') fueraBien++
    else fallas.push(`FUERA DE TEMA  "${frase}" → ${resumen}`)
    continue
  }
  n++
  const top = d.tipo === 'respuesta' && validas.includes(String(d.faq))
  const enSugerencias = d.tipo === 'sugerencias' && d.faqs.some((i) => validas.includes(String(i)))
  const enPaso = paso && validas.includes(paso)
  if (top || (enPaso && d.tipo !== 'respuesta')) directo++
  if (top || enSugerencias || enPaso) bien++
  else fallas.push(`FALLA  "${frase}" (esperado ${esperado}) → ${resumen}`)
}
if (fallas.length) console.log(fallas.join('\n') + '\n')
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 100)
console.log(`Del tema: ${n} frases · correcta directa ${pct(directo, n)} % · correcta directa o entre sugerencias ${pct(bien, n)} %`)
console.log(`Fuera de tema: ${fuera} frases · sin respuesta directa inventada ${pct(fueraBien, fuera)} %`)
process.exit(pct(bien, n) >= 90 && pct(fueraBien, fuera) >= 90 ? 0 : 1)
