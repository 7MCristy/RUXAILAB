/**
 * Parser de las respuestas de texto de los modelos (Qwen y Gemini).
 * Cada caso reproduce un formato que se observó en ejecuciones reales.
 */
import {
  parseHeuristicBlocksGeneric,
  parseOllamaHeuristicBatch,
  parseIntroPorcentajes,
  assembleOllamaReport,
} from '@/ux/Heuristic/utils/ollamaResponseParser'
import {
  wellFormedAnalysis,
  wellFormedBlock,
  bracketlessCloseBlock,
  boldColonBlock,
  QWEN_INTRO_PORCENTAJES,
  QWEN_CONCLUSION,
  makeFinalReportItem,
  heuristicsMeta,
} from './harness/fixtures'
import {
  heuristicCoverageProblems,
  leakProblems,
  reportProblems,
} from './harness/reportAssertions'

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

describe('parseHeuristicBlocksGeneric — formatos de etiqueta', () => {
  it('extrae los 4 subapartados de un bloque bien formado', () => {
    const [block] = parseHeuristicBlocksGeneric(wellFormedBlock(3))
    expect(block).toMatchObject({
      id: 'H3',
      index: 2,
      estadoActual: 'Estado de H3.',
      impactoExperiencia: 'Impacto de H3.',
      planAccion: 'Propuesta de H3.',
      resumenEjecutivo: 'Resumen de H3.',
    })
  })

  it.each([
    [
      'cierre sin corchetes (/ETIQUETA, visto en Gemini)',
      bracketlessCloseBlock,
    ],
    ['viñeta + negrita + dos puntos (visto en Qwen)', boldColonBlock],
  ])('tolera %s sin perder contenido ni dejar restos', (_, builder) => {
    const blocks = parseHeuristicBlocksGeneric(builder(1) + '\n\n' + builder(2))
    expect(heuristicCoverageProblems(blocks, [1, 2])).toEqual([])
    expect(blocks[0].estadoActual).toBe('Estado de H1.')
    expect(blocks[1].resumenEjecutivo).toBe('Resumen de H2.')
    expect(leakProblems({ analisis_heuristico_blocks: blocks })).toEqual([])
  })

  it('tolera etiquetas sin guion bajo ([ESTADOACTUAL]) y en singular', () => {
    const text = `H1
[ESTADOACTUAL] Estado.
[PROPUESTA DE MEJORA] Propuesta.`
    const [block] = parseHeuristicBlocksGeneric(text)
    expect(block.estadoActual).toBe('Estado.')
    expect(block.planAccion).toBe('Propuesta.')
  })

  it('descarta una heurística repetida más adelante en la respuesta', () => {
    const text = wellFormedAnalysis([1, 2]) + '\n\n' + wellFormedBlock(1)
    const blocks = parseHeuristicBlocksGeneric(text)
    expect(blocks.map((b) => b.id)).toEqual(['H1', 'H2'])
  })

  it('si la primera aparición está vacía, usa la repetición con contenido', () => {
    const text = 'H1\n\n' + wellFormedBlock(2) + '\n\n' + wellFormedBlock(1)
    const blocks = parseHeuristicBlocksGeneric(text)
    expect(blocks.map((b) => b.id)).toEqual(['H1', 'H2'])
    expect(blocks[0].estadoActual).toBe('Estado de H1.')
  })

  it('si no hay etiquetas, conserva el texto como análisis general', () => {
    const [block] = parseHeuristicBlocksGeneric(
      'H4 — Consistencia\nEl sistema es incoherente entre pantallas.',
    )
    expect(block.planAccion).toBe('El sistema es incoherente entre pantallas.')
  })

  it('rescata el texto escrito antes de la primera etiqueta', () => {
    const text = `H2
El estado es aceptable.
[IMPACTO_NEGATIVO] Impacto.`
    const [block] = parseHeuristicBlocksGeneric(text)
    expect(block.estadoActual).toBe('El estado es aceptable.')
    expect(block.impactoExperiencia).toBe('Impacto.')
  })

  it('retira las frases de instrucción copiadas literalmente del prompt', () => {
    const text = `H1
[ESTADO_ACTUAL]
Máximo 2 frases interpretando el estado cualitativo.
Estado real.
[/ESTADO_ACTUAL]`
    const [block] = parseHeuristicBlocksGeneric(text)
    expect(block.estadoActual).toBe('Estado real.')
  })

  it('devuelve [] si no hay ningún encabezado H{n}', () => {
    expect(parseHeuristicBlocksGeneric('Texto sin estructura')).toEqual([])
  })
})

describe('parseOllamaHeuristicBatch — validación contra los datos reales', () => {
  const meta = heuristicsMeta(makeFinalReportItem({ heuristics: 4 }))

  it('descarta heurísticas inventadas que no están en el estudio', () => {
    const text = wellFormedAnalysis([1, 2, 9])
    const blocks = parseOllamaHeuristicBatch(text, meta)
    expect(blocks.map((b) => b.id)).toEqual(['H1', 'H2'])
  })

  it('rellena título y cumplimiento desde los datos, no desde el modelo', () => {
    const [block] = parseOllamaHeuristicBatch(wellFormedBlock(1), meta)
    expect(block.title).toBe(meta[0].title)
    expect(block.compliance).toBe(`${meta[0].compliance.toFixed(1)}%`)
  })

  it('fallback: empareja una lista numerada por título de heurística', () => {
    const text = `1. **${meta[2].title}**: Falta un botón de deshacer.
2. **${meta[2].title}**: Repetido, se descarta.
3. **Algo que no existe en el estudio**: Se descarta.`
    const blocks = parseOllamaHeuristicBatch(text, meta)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]).toMatchObject({
      id: 'H3',
      planAccion: 'Falta un botón de deshacer.',
    })
  })
})

describe('parseIntroPorcentajes', () => {
  it('separa por los encabezados ## Introducción / ## Porcentajes', () => {
    const r = parseIntroPorcentajes(QWEN_INTRO_PORCENTAJES)
    expect(r.introduccion).toMatch(/^El sistema evaluado/)
    expect(r.introduccion).toMatch(/trámites\.$/)
    expect(r.porcentajes).toMatch(/^El cumplimiento global/)
  })

  it('sin encabezados, el último párrafo se toma como Porcentajes', () => {
    const r = parseIntroPorcentajes('Párrafo A.\n\nPárrafo B.\n\nPárrafo C.')
    expect(r.introduccion).toBe('Párrafo A.\n\nPárrafo B.')
    expect(r.porcentajes).toBe('Párrafo C.')
  })

  it('con un único párrafo no inventa la sección Porcentajes', () => {
    expect(parseIntroPorcentajes('Solo intro.')).toEqual({
      introduccion: 'Solo intro.',
      porcentajes: '',
    })
  })

  it('tolera null', () => {
    expect(parseIntroPorcentajes(null)).toEqual({
      introduccion: '',
      porcentajes: '',
    })
  })
})

describe('assembleOllamaReport', () => {
  const item = makeFinalReportItem({ heuristics: 6 })
  const meta = heuristicsMeta(item)

  it('une los lotes en orden H1..Hn aunque lleguen desordenados', () => {
    const sections = assembleOllamaReport(
      {
        intro_porcentajes: QWEN_INTRO_PORCENTAJES,
        analisis_lote_1: wellFormedAnalysis([5, 1, 3, 6]),
        analisis_lote_2: wellFormedAnalysis([4, 2]),
        conclusion: QWEN_CONCLUSION,
      },
      meta,
    )
    expect(sections.analisis_heuristico_blocks.map((b) => b.id)).toEqual([
      'H1',
      'H2',
      'H3',
      'H4',
      'H5',
      'H6',
    ])
    expect(reportProblems(sections, [1, 2, 3, 4, 5, 6])).toEqual([])
  })

  it('quita las etiquetas "Síntesis:"/"Roadmap:" de la conclusión', () => {
    const sections = assembleOllamaReport({ conclusion: QWEN_CONCLUSION }, meta)
    expect(sections.conclusion).toBe(
      'El sistema presenta una base sólida.\nPriorizar las heurísticas críticas.',
    )
  })

  it('el harness detecta un lote perdido (heurísticas que faltan)', () => {
    const sections = assembleOllamaReport(
      {
        intro_porcentajes: QWEN_INTRO_PORCENTAJES,
        analisis_lote_1: wellFormedAnalysis([1, 2, 3, 4]),
        analisis_lote_2: null,
        conclusion: QWEN_CONCLUSION,
      },
      meta,
    )
    expect(reportProblems(sections, [1, 2, 3, 4, 5, 6])).toEqual([
      'Faltan heurísticas: H5, H6',
    ])
  })
})
