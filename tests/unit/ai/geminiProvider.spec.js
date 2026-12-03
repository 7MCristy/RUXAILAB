/**
 * Proveedor Gemini contra un SDK simulado (harness/fakeGemini): sin red,
 * sin API key real y sin consumir cuota. Cada caso reproduce una forma
 * real de fallar de la API o del modelo.
 */
import {
  makeFinalReportItem,
  geminiJsonResponse,
  wellFormedAnalysis,
} from './harness/fixtures'
import { reportProblems, range } from './harness/reportAssertions'
import { runWithFakeTimers } from './harness/timers'

// statistics.js (código de RUXAILAB) importa el store de Vuex, que importa
// el plugin de Firebase, y este lanza si faltan las variables
// VUE_APP_FIREBASE_* (en CI no hay .env). Misma convención que el resto de
// specs del proyecto.
jest.mock('@/app/plugins/firebase', () => ({
  auth: { currentUser: null },
  db: {},
  storage: {},
  database: {},
  fbFunctions: {},
}))

jest.mock('@google/genai', () => require('./harness/fakeGemini').module)
jest.mock('@/app/services/webSearchService', () => ({
  researchWebsite: jest.fn(),
}))

/**
 * aiConfig.js lee process.env al importarse, así que el proveedor se
 * carga de nuevo en cada test con el entorno que ese test necesita.
 */
function loadProvider(env = {}) {
  jest.resetModules()
  process.env.VUE_APP_GEMINI_API_KEY = 'clave-de-prueba'
  process.env.VUE_APP_GEMINI_MODEL = 'gemini-test'
  process.env.VUE_APP_ENABLE_WEB_RESEARCH = 'false'
  Object.assign(process.env, env)
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k]
  }
  const { gemini } = require('./harness/fakeGemini')
  gemini.reset()
  const provider = require('@/app/services/ai/geminiProvider')
  return { gemini, provider }
}

const ENV_KEYS = [
  'VUE_APP_GEMINI_API_KEY',
  'VUE_APP_GEMINI_MODEL',
  'VUE_APP_ENABLE_WEB_RESEARCH',
  'VUE_APP_GEMINI_TIMEOUT_MS',
]
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]))

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  jest.useRealTimers()
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
})

const N = 6
const item = () => makeFinalReportItem({ heuristics: N })

describe('generateAiReportWithGemini — configuración y petición', () => {
  it('falla con un mensaje claro si no hay API key', async () => {
    const { provider, gemini } = loadProvider({
      VUE_APP_GEMINI_API_KEY: undefined,
    })
    await expect(provider.generateAiReportWithGemini(item())).rejects.toThrow(
      /VUE_APP_GEMINI_API_KEY/,
    )
    expect(gemini.calls).toHaveLength(0)
  })

  it('rechaza un finalReportItem inválido sin llamar a la API', async () => {
    const { provider, gemini } = loadProvider()
    await expect(provider.generateAiReportWithGemini(null)).rejects.toThrow(
      /finalReportItem/,
    )
    expect(gemini.calls).toHaveLength(0)
  })

  it('pide JSON forzado con el esquema de las secciones del informe', async () => {
    const { provider, gemini } = loadProvider()
    gemini.respondWith(geminiJsonResponse(range(N)))
    await provider.generateAiReportWithGemini(item())

    const { params } = gemini.calls[0]
    expect(params.model).toBe('gemini-test')
    expect(params.config.responseMimeType).toBe('application/json')
    expect(params.config.responseSchema.required).toEqual(
      expect.arrayContaining([
        'introduccion',
        'porcentajes',
        'analisis_heuristico',
        'comparativa',
        'conclusion',
      ]),
    )
    // El prompt contiene todas las heurísticas del estudio.
    const prompt = params.contents[0].parts[0].text
    for (const h of item().testStructure) expect(prompt).toContain(h.title)
  })
})

describe('generateAiReportWithGemini — respuestas del modelo', () => {
  it('respuesta correcta: informe completo con todas las heurísticas', async () => {
    const { provider, gemini } = loadProvider()
    gemini.respondWith(geminiJsonResponse(range(N)))
    const result = await provider.generateAiReportWithGemini(item())
    expect(reportProblems(result.sections, range(N))).toEqual([])
    expect(result.userPrompt).toBeTruthy()
  })

  it('JSON truncado (corte por maxOutputTokens): recupera lo que llegó', async () => {
    const { provider, gemini } = loadProvider()
    const full = geminiJsonResponse(range(N), {
      conclusion: 'Conclusión que se corta a mitad de',
    })
    gemini.respondWith(full.slice(0, full.length - 10))
    const { sections } = await provider.generateAiReportWithGemini(item())
    expect(sections.introduccion).toBe('Introducción del informe de prueba.')
    expect(sections.analisis_heuristico_blocks).toHaveLength(N)
    expect(sections.conclusion).toMatch(/^Conclusión que se corta/)
  })

  it('un campo que repite el JSON entero dentro: se desenvuelve', async () => {
    const { provider, gemini } = loadProvider()
    const inner = geminiJsonResponse(range(N), {
      introduccion: 'Intro buena.',
    })
    gemini.respondWith(geminiJsonResponse(range(N), { introduccion: inner }))
    const { sections } = await provider.generateAiReportWithGemini(item())
    expect(sections.introduccion).toBe('Intro buena.')
  })

  it('un campo con el JSON de OTRA sección: reintenta y usa la buena', async () => {
    jest.useFakeTimers()
    const { provider, gemini } = loadProvider()
    gemini
      .respondWith(
        geminiJsonResponse(range(N), {
          introduccion: '{ "conclusion": "Texto de otra sección" }',
        }),
      )
      .respondWith(geminiJsonResponse(range(N)))
    const result = await runWithFakeTimers(() =>
      provider.generateAiReportWithGemini(item()),
    )
    expect(gemini.calls).toHaveLength(2)
    expect(result.sections.introduccion).toBe(
      'Introducción del informe de prueba.',
    )
  })

  it('secciones mezcladas en los 3 intentos: falla en vez de mostrarlas', async () => {
    jest.useFakeTimers()
    const { provider, gemini } = loadProvider()
    const bad = geminiJsonResponse(range(N), {
      comparativa: '{ "introduccion": "otra" }',
    })
    gemini.respondWith(bad).respondWith(bad).respondWith(bad)
    await expect(
      runWithFakeTimers(() => provider.generateAiReportWithGemini(item())),
    ).rejects.toThrow(/GEMINI_SECCIONES_CORRUPTAS: comparativa/)
    expect(gemini.calls).toHaveLength(3)
  })

  it('respuesta vacía (p.ej. bloqueo de seguridad): error explícito', async () => {
    const { provider, gemini } = loadProvider()
    gemini.respondWith('')
    await expect(provider.generateAiReportWithGemini(item())).rejects.toThrow(
      /Respuesta vacía/,
    )
  })

  it('el harness detecta heurísticas que Gemini se saltó', async () => {
    const { provider, gemini } = loadProvider()
    gemini.respondWith(
      geminiJsonResponse([], {
        analisis_heuristico: wellFormedAnalysis([1, 2, 4]),
      }),
    )
    const { sections } = await provider.generateAiReportWithGemini(item())
    expect(reportProblems(sections, range(N))).toEqual([
      'Faltan heurísticas: H3, H5, H6',
    ])
  })
})

describe('generateAiReportWithGemini — errores de la API', () => {
  it('429 una vez: espera, reintenta y genera el informe', async () => {
    jest.useFakeTimers()
    const { provider, gemini } = loadProvider()
    gemini
      .failWith(new Error('[429] RESOURCE_EXHAUSTED'))
      .respondWith(geminiJsonResponse(range(N)))
    const result = await runWithFakeTimers(() =>
      provider.generateAiReportWithGemini(item()),
    )
    expect(gemini.calls).toHaveLength(2)
    expect(result.sections.analisis_heuristico_blocks).toHaveLength(N)
  })

  it('503 persistente: agota los reintentos y lo dice', async () => {
    jest.useFakeTimers()
    const { provider, gemini } = loadProvider()
    for (let i = 0; i < 3; i++) gemini.failWith(new Error('[503] UNAVAILABLE'))
    await expect(
      runWithFakeTimers(() => provider.generateAiReportWithGemini(item())),
    ).rejects.toThrow(/503/)
    expect(gemini.calls).toHaveLength(3)
  })

  it('cuota agotada: mensaje de cuota tras los reintentos', async () => {
    jest.useFakeTimers()
    const { provider, gemini } = loadProvider()
    for (let i = 0; i < 3; i++) gemini.failWith(new Error('429 quota exceeded'))
    await expect(
      runWithFakeTimers(() => provider.generateAiReportWithGemini(item())),
    ).rejects.toThrow(/Límite de cuota/)
  })

  it.each([
    ['403 PERMISSION_DENIED', /API Key de Gemini inválida/],
    ['404 models/gemini-test is not found', /Modelo gemini-test no encontrado/],
    ['400 INVALID_ARGUMENT', /Gemini API error: 400/],
  ])('error "%s" → mensaje legible, sin reintentos', async (msg, expected) => {
    const { provider, gemini } = loadProvider()
    gemini.failWith(new Error(msg))
    await expect(provider.generateAiReportWithGemini(item())).rejects.toThrow(
      expected,
    )
    expect(gemini.calls).toHaveLength(1)
  })

  it('timeout: cancela la petición vía config.abortSignal y lo dice', async () => {
    jest.useFakeTimers()
    const { provider, gemini } = loadProvider({
      VUE_APP_GEMINI_TIMEOUT_MS: '5000',
    })
    gemini.hang()
    await expect(
      runWithFakeTimers(() => provider.generateAiReportWithGemini(item())),
    ).rejects.toThrow('Gemini API timeout después de 5000ms')
    const { params, rest } = gemini.calls[0]
    expect(params.config.abortSignal.aborted).toBe(true)
    expect(rest).toEqual([]) // ya no se pasa un 2º argumento que el SDK ignora
    expect(gemini.calls).toHaveLength(1) // un timeout no se reintenta
  })

  it('cada reintento usa una señal nueva (no una ya cancelada)', async () => {
    jest.useFakeTimers()
    const { provider, gemini } = loadProvider()
    gemini
      .failWith(new Error('[503] UNAVAILABLE'))
      .respondWith(geminiJsonResponse(range(N)))
    await runWithFakeTimers(() => provider.generateAiReportWithGemini(item()))
    const [s1, s2] = gemini.calls.map((c) => c.params.config.abortSignal)
    expect(s1).not.toBe(s2)
    expect(s2.aborted).toBe(false)
  })
})

describe('testGeminiConnection', () => {
  it('devuelve success:false con el motivo en vez de lanzar', async () => {
    const { provider, gemini } = loadProvider()
    gemini.failWith(new Error('403 PERMISSION_DENIED'))
    await expect(provider.testGeminiConnection()).resolves.toEqual({
      success: false,
      error: '403 PERMISSION_DENIED',
    })
  })
})
