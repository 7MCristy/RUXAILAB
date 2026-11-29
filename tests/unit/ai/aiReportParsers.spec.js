/**
 * Parser de texto libre (cascada de 3 estrategias) que se usa cuando el
 * proveedor no devuelve ya las secciones estructuradas.
 */
import {
  parseAiReportSections,
  cleanAiOutput,
  cleanSectionText,
} from '@/app/services/ai/aiReportParsers'
import { wellFormedAnalysis } from './harness/fixtures'
import { reportProblems } from './harness/reportAssertions'

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {})
})

describe('parseAiReportSections', () => {
  it('estrategia 1: delimitadores ===SECCION:X===', () => {
    const text = `===SECCION:INTRODUCCION===
Intro.
===SECCION:PORCENTAJES===
Porcentajes.
===SECCION:ANALISIS_HEURISTICO===
${wellFormedAnalysis([1, 2])}
===SECCION:COMPARATIVA===
Comparativa.
===SECCION:CONCLUSION===
Conclusión.`
    const s = parseAiReportSections(text)
    expect(s.introduccion).toBe('Intro.')
    expect(s.porcentajes).toBe('Porcentajes.')
    expect(s.comparativa).toBe('Comparativa.')
    expect(s.conclusion).toBe('Conclusión.')
    expect(reportProblems(s, [1, 2])).toEqual([])
  })

  it('estrategia 2: encabezados markdown ## cuando no hay delimitadores', () => {
    const text = `## Introducción
Intro.

## Porcentajes
Porcentajes.

## Conclusión
Conclusión.`
    const s = parseAiReportSections(text)
    expect(s).toMatchObject({
      introduccion: 'Intro.',
      porcentajes: 'Porcentajes.',
      conclusion: 'Conclusión.',
    })
  })

  it('estrategia 3: reparte por palabras clave si no hay ningún marcador', () => {
    const text = `Este informe presenta la evaluación heurística del portal.
El cumplimiento global es del 70%.
En conclusión, el sistema necesita mejoras.`
    const s = parseAiReportSections(text)
    expect(s.introduccion).toMatch(/evaluación heurística/)
    expect(s.porcentajes).toMatch(/cumplimiento global/)
    expect(s.conclusion).toMatch(/conclusión/i)
  })

  it('acepta { content } y devuelve secciones vacías ante entrada vacía', () => {
    expect(
      parseAiReportSections({ content: '===SECCION:CONCLUSION===\nFin.' })
        .conclusion,
    ).toBe('Fin.')
    const empty = parseAiReportSections('')
    expect(empty.analisis_heuristico_blocks).toEqual([])
    expect(empty.introduccion).toBe('')
  })
})

describe('limpieza de restos del prompt', () => {
  it('cleanAiOutput quita indicadores de longitud copiados del prompt', () => {
    expect(cleanAiOutput('Texto (2-3 frases) final.')).toBe('Texto  final.')
    expect(cleanAiOutput('[PROPUESTASDEMEJORA] Hacer X')).toBe('Hacer X')
  })

  it('cleanSectionText no fusiona párrafos al quitar un título', () => {
    expect(cleanSectionText('Párrafo 1.\n\nSECCION: Intro\nPárrafo 2.')).toBe(
      'Párrafo 1.\n\nPárrafo 2.',
    )
  })

  it('cleanSectionText quita las etiquetas de subapartado de la conclusión', () => {
    expect(cleanSectionText('Síntesis: Todo bien.')).toBe('Todo bien.')
  })
})
