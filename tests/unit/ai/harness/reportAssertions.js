/**
 * Comprobaciones de CALIDAD del informe generado, independientes del
 * proveedor (Gemini u Ollama). Automatizan la revisión que antes se hacía
 * a mano contrastando el PDF con los datos originales del estudio:
 *
 *   - ¿Aparecen TODAS las heurísticas del estudio? (el fallo original:
 *     el modelo local se saltaba heurísticas críticas)
 *   - ¿Aparece alguna heurística que NO existe en el estudio? (alucinación)
 *   - ¿Hay heurísticas repetidas?
 *   - ¿Cada heurística tiene contenido, o quedó un bloque vacío?
 *   - ¿Se cuela texto de instrucciones del prompt o etiquetas sin limpiar?
 *
 * Devuelven una lista de problemas (vacía = informe correcto) en vez de
 * lanzar directamente, para que el mensaje de fallo de Jest los muestre
 * todos a la vez.
 */

const SUBSECTION_KEYS = [
  'estadoActual',
  'impactoExperiencia',
  'planAccion',
  'resumenEjecutivo',
]

const LEAK_PATTERNS = [
  /\[\/?(ESTADO_ACTUAL|IMPACTO_NEGATIVO|PROPUESTAS_DE_MEJORA|RESUMEN_EJECUTIVO)\]/,
  /(^|\s)\/(ESTADO_ACTUAL|IMPACTO_NEGATIVO|PROPUESTAS_DE_MEJORA|RESUMEN_EJECUTIVO)\b/,
  /Máximo 2 frases/,
  /Exactamente 1 frase/,
  /===SECCION:/,
]

export function heuristicCoverageProblems(blocks, expectedPositions) {
  const problems = []
  const ids = blocks.map((b) => b.id)
  const expected = expectedPositions.map((p) => `H${p}`)

  const missing = expected.filter((id) => !ids.includes(id))
  if (missing.length) problems.push(`Faltan heurísticas: ${missing.join(', ')}`)

  const invented = ids.filter((id) => !expected.includes(id))
  if (invented.length)
    problems.push(`Heurísticas inventadas: ${invented.join(', ')}`)

  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i)
  if (dupes.length) problems.push(`Heurísticas repetidas: ${dupes.join(', ')}`)

  for (const b of blocks) {
    const hasContent = SUBSECTION_KEYS.some((k) => (b[k] || '').trim())
    if (!hasContent) problems.push(`${b.id} no tiene contenido`)
  }
  return problems
}

export function leakProblems(sections) {
  const problems = []
  const texts = {
    ...Object.fromEntries(
      Object.entries(sections).filter(([, v]) => typeof v === 'string'),
    ),
  }
  // analisis_heuristico (texto) lleva las etiquetas a propósito: lo
  // consume el PDF a través de los bloques ya parseados.
  delete texts.analisis_heuristico
  for (const b of sections.analisis_heuristico_blocks || []) {
    for (const k of SUBSECTION_KEYS) texts[`${b.id}.${k}`] = b[k] || ''
  }
  for (const [where, text] of Object.entries(texts)) {
    for (const re of LEAK_PATTERNS) {
      if (re.test(text)) problems.push(`${where} contiene "${re.source}"`)
    }
  }
  return problems
}

/**
 * Comprobación completa de un informe: secciones obligatorias no vacías,
 * cobertura de heurísticas y ausencia de restos del prompt.
 */
export function reportProblems(
  sections,
  expectedPositions,
  { requiredSections = ['introduccion', 'porcentajes', 'conclusion'] } = {},
) {
  const problems = []
  for (const key of requiredSections) {
    if (!(sections[key] || '').trim()) problems.push(`Sección vacía: ${key}`)
  }
  problems.push(
    ...heuristicCoverageProblems(
      sections.analisis_heuristico_blocks || [],
      expectedPositions,
    ),
  )
  problems.push(...leakProblems(sections))
  return problems
}

export const range = (n) => Array.from({ length: n }, (_, i) => i + 1)
