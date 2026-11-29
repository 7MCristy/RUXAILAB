/**
 * Datos de prueba del harness de IA.
 *
 * - makeFinalReportItem(): construye un `finalReportItem` mínimo pero
 *   realista (la misma forma que FinalReportSelectionBox.vue le pasa a la
 *   cadena Gemini → Ollama), con N heurísticas y porcentajes conocidos de
 *   antemano para poder comprobar después qué heurísticas aparecen en el
 *   informe y con qué cifras.
 * - Respuestas "grabadas" de los modelos: tanto bien formadas como las
 *   variantes defectuosas que se observaron en ejecuciones reales y que
 *   motivaron los fixes del parser (etiquetas sin corchetes, negritas,
 *   lista numerada, JSON truncado, JSON autoembebido...).
 */

const DEFAULT_HEURISTIC_TITLES = [
  'Visibilidad del estado del sistema',
  'Relación entre el sistema y el mundo real',
  'Control y libertad del usuario',
  'Consistencia y estándares',
  'Prevención de errores',
  'Reconocimiento antes que recuerdo',
  'Flexibilidad y eficiencia de uso',
  'Estética y diseño minimalista',
  'Ayuda a reconocer y recuperarse de errores',
  'Ayuda y documentación',
]

// Porcentajes fijos (no aleatorios) para que los tests sean deterministas.
// Mezcla a propósito heurísticas críticas (<75%), intermedias y óptimas.
const DEFAULT_PERCENTAGES = [42.5, 91, 68.25, 95, 55, 80, 73.5, 88, 97.5, 60]

/**
 * @param {Object} [opts]
 * @param {number} [opts.heuristics=6] Número de heurísticas del estudio.
 * @param {number[]} [opts.percentages] Cumplimiento (%) por heurística.
 * @param {string} [opts.title]
 */
export function makeFinalReportItem({
  heuristics = 6,
  percentages = DEFAULT_PERCENTAGES,
  title = 'Estudio de prueba',
} = {}) {
  const titles = Array.from(
    { length: heuristics },
    (_, i) => DEFAULT_HEURISTIC_TITLES[i] || `Heurística extra ${i + 1}`,
  )
  const pct = (i) => percentages[i % percentages.length]

  const testStructure = titles.map((t, i) => ({
    id: i + 1,
    title: t,
    questions: [
      { id: 0, title: `Pregunta 1 de ${t}` },
      { id: 1, title: `Pregunta 2 de ${t}` },
    ],
  }))

  const statisticsByHeuristics = {
    items: titles.map((t, i) => ({
      name: t,
      percentage: pct(i),
      sd: 0.3 + (i % 3) * 0.2,
      average: (pct(i) / 100) * 4,
      max: 4,
      min: 1,
    })),
  }

  const globalAverage =
    titles.reduce((s, _, i) => s + pct(i), 0) / Math.max(titles.length, 1)

  return {
    title,
    testUrl: 'https://ejemplo.test',
    testDescription: '<p>Portal web de prueba para el harness de IA.</p>',
    testStructure,
    statisticsByHeuristics,
    generalStatistics: { average: globalAverage },
    statisticsTable: {
      items: [{ result: globalAverage - 5 }, { result: globalAverage + 5 }],
    },
    allAnswers: [],
    allOptions: [],
    heuristicComments: {},
  }
}

/** Lista de { position, title, compliance } tal como la espera el parser. */
export function heuristicsMeta(finalReportItem) {
  return finalReportItem.statisticsByHeuristics.items.map((h, i) => ({
    position: i + 1,
    title: h.name,
    compliance: h.percentage,
  }))
}

// ─── Bloques de análisis heurístico (texto) ────────────────────────────

/** Bloque bien formado, con las 4 etiquetas abiertas y cerradas. */
export function wellFormedBlock(position) {
  return `H${position}
[ESTADO_ACTUAL]
Estado de H${position}.
[/ESTADO_ACTUAL]
[IMPACTO_NEGATIVO]
Impacto de H${position}.
[/IMPACTO_NEGATIVO]
[PROPUESTAS_DE_MEJORA]
Propuesta de H${position}.
[/PROPUESTAS_DE_MEJORA]
[RESUMEN_EJECUTIVO]
Resumen de H${position}.
[/RESUMEN_EJECUTIVO]`
}

export function wellFormedAnalysis(positions) {
  return positions.map(wellFormedBlock).join('\n\n')
}

/** Variante observada en Gemini: cierre sin corchetes ("/ESTADO_ACTUAL"). */
export function bracketlessCloseBlock(position) {
  return `H${position}
[ESTADO_ACTUAL] Estado de H${position}. /ESTADO_ACTUAL
[IMPACTO_NEGATIVO] Impacto de H${position}. /IMPACTO_NEGATIVO
[PROPUESTAS_DE_MEJORA] Propuesta de H${position}. /PROPUESTAS_DE_MEJORA
[RESUMEN_EJECUTIVO] Resumen de H${position}. /RESUMEN_EJECUTIVO`
}

/** Variante habitual en Qwen: viñetas + negrita + dos puntos, sin corchetes. */
export function boldColonBlock(position) {
  return `H${position} — Título libre
- **Estado actual:** Estado de H${position}.
- **Impacto negativo:** Impacto de H${position}.
- **Propuestas de mejora:** Propuesta de H${position}.
- **Resumen ejecutivo:** Resumen de H${position}.`
}

// ─── Respuestas completas de Gemini (JSON forzado por responseSchema) ──

export function geminiJsonResponse(positions, overrides = {}) {
  return JSON.stringify({
    introduccion: 'Introducción del informe de prueba.',
    porcentajes: 'El cumplimiento global es moderado.',
    tipos_respuesta: '',
    analisis_heuristico: wellFormedAnalysis(positions),
    comparativa: 'Los evaluadores muestran consenso.',
    conclusion: 'Conclusión del informe de prueba.',
    ...overrides,
  })
}

// ─── Respuestas de Ollama/Qwen, una por tipo de llamada del plan ───────

export const QWEN_INTRO_PORCENTAJES = `## Introducción
El sistema evaluado es un portal web de prueba.

Su objetivo es facilitar la gestión de trámites.

## Porcentajes
El cumplimiento global se sitúa en un nivel moderado con margen de mejora.`

export const QWEN_CONCLUSION = `1. Síntesis: El sistema presenta una base sólida.
Roadmap: Priorizar las heurísticas críticas.`
