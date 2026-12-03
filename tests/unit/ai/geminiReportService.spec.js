/**
 * Cadena de respaldo Gemini → Ollama → informe vacío.
 *
 * Parte 1: el orquestador con los dos proveedores sustituidos por mocks
 * (solo se prueba QUÉ eslabón se usa y cuándo).
 * Parte 2: integración real de extremo a extremo — orquestador y
 * proveedores de verdad, con el SDK de Gemini y el servidor Ollama
 * simulados por el harness. Es exactamente el escenario del TFG: Gemini
 * cae y el informe tiene que salir completo desde el modelo local.
 */
import { makeFinalReportItem, geminiJsonResponse } from './harness/fixtures'
import { installFakeOllama } from './harness/fakeOllama'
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

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
  jest.spyOn(console, 'error').mockImplementation(() => {})
  localStorage.clear()
  process.env.VUE_APP_GEMINI_API_KEY = 'clave-de-prueba'
  process.env.VUE_APP_ENABLE_WEB_RESEARCH = 'false'
})

afterEach(() => {
  jest.useRealTimers()
  jest.dontMock('@/app/services/ai/geminiProvider')
  jest.dontMock('@/app/services/ai/ollamaProvider')
  delete process.env.VUE_APP_GEMINI_API_KEY
  delete process.env.VUE_APP_ENABLE_WEB_RESEARCH
})

const N = 5
const item = () => makeFinalReportItem({ heuristics: N })
const okSections = { introduccion: 'x', analisis_heuristico_blocks: [] }

describe('orquestador (proveedores simulados)', () => {
  function load() {
    jest.resetModules()
    jest.doMock('@/app/services/ai/geminiProvider', () => ({
      generateAiReportWithGemini: jest.fn(),
      correctCommentsWithAI: jest.fn(),
      testGeminiConnection: jest.fn(),
      validateApiKey: jest.fn(),
      isGeminiConfigured: jest.fn(() => true),
    }))
    jest.doMock('@/app/services/ai/ollamaProvider', () => ({
      generateAiReportWithOllama: jest.fn(),
    }))
    return {
      service: require('@/app/services/geminiReportService'),
      gemini: require('@/app/services/ai/geminiProvider'),
      ollama: require('@/app/services/ai/ollamaProvider'),
      tokens: require('@/app/services/tokenTracker'),
    }
  }

  it('Gemini responde: usa Gemini, no toca Ollama y cuenta tokens', async () => {
    const { service, gemini, ollama, tokens } = load()
    gemini.generateAiReportWithGemini.mockResolvedValue({
      content: 'a'.repeat(400),
      userPrompt: 'b'.repeat(400),
      sections: okSections,
    })
    const r = await service.generateAiReportWithFallback(item())
    expect(r.source).toBe('gemini')
    expect(ollama.generateAiReportWithOllama).not.toHaveBeenCalled()
    expect(tokens.getRemaining('gemini').used).toBe(200)
  })

  it('Gemini falla: registra el motivo real y pasa a Ollama', async () => {
    const { service, gemini, ollama } = load()
    gemini.generateAiReportWithGemini.mockRejectedValue(
      new Error('Modelo gemini-x no encontrado.'),
    )
    ollama.generateAiReportWithOllama.mockResolvedValue({
      content: 'ok',
      sections: okSections,
    })
    const r = await service.generateAiReportWithFallback(item())
    expect(r.source).toBe('ollama')
    expect(console.error).toHaveBeenCalledWith(
      '[AI] ❌ Gemini falló:',
      'Modelo gemini-x no encontrado.',
    )
  })

  it('fallan los dos: devuelve el informe vacío (textos de respaldo del PDF)', async () => {
    const { service, gemini, ollama } = load()
    gemini.generateAiReportWithGemini.mockRejectedValue(new Error('503'))
    ollama.generateAiReportWithOllama.mockRejectedValue(
      new Error('Ollama no está disponible'),
    )
    const r = await service.generateAiReportWithFallback(item())
    expect(r.source).toBe('fallback')
    expect(r.sections.analisis_heuristico_blocks).toEqual([])
  })

  it('skipOllama: si Gemini falla, propaga el error', async () => {
    const { service, gemini, ollama } = load()
    gemini.generateAiReportWithGemini.mockRejectedValue(new Error('boom'))
    await expect(
      service.generateAiReportWithFallback(item(), { skipOllama: true }),
    ).rejects.toThrow('boom')
    expect(ollama.generateAiReportWithOllama).not.toHaveBeenCalled()
  })

  it('skipGemini o cuota local agotada: va directo a Ollama', async () => {
    const { service, gemini, ollama, tokens } = load()
    ollama.generateAiReportWithOllama.mockResolvedValue({
      content: 'ok',
      sections: okSections,
    })
    await service.generateAiReportWithFallback(item(), { skipGemini: true })
    tokens.trackTokens('gemini', 10_000_000_000)
    await service.generateAiReportWithFallback(item())
    expect(gemini.generateAiReportWithGemini).not.toHaveBeenCalled()
    expect(ollama.generateAiReportWithOllama).toHaveBeenCalledTimes(2)
  })
})

describe('integración: Gemini → Ollama con el harness', () => {
  let ollamaServer
  beforeEach(() => {
    jest.resetModules()
    ollamaServer = installFakeOllama()
  })
  afterEach(() => ollamaServer.uninstall())

  const load = () => ({
    service: require('@/app/services/geminiReportService'),
    gemini: require('./harness/fakeGemini').gemini,
  })

  it('Gemini saturado (503 x3) → el informe sale completo desde Ollama', async () => {
    jest.useFakeTimers()
    const { service, gemini } = load()
    gemini.reset()
    for (let i = 0; i < 3; i++) gemini.failWith(new Error('[503] UNAVAILABLE'))

    const r = await runWithFakeTimers(() =>
      service.generateAiReportWithFallback(item(), {
        ollamaUrl: 'http://ollama.test/api/chat',
      }),
    )
    expect(r.source).toBe('ollama')
    expect(reportProblems(r.sections, range(N))).toEqual([])
  })

  it('Gemini responde bien → no se llega a llamar a Ollama', async () => {
    const { service, gemini } = load()
    gemini.reset()
    gemini.respondWith(geminiJsonResponse(range(N)))
    const r = await service.generateAiReportWithFallback(item())
    expect(r.source).toBe('gemini')
    expect(reportProblems(r.sections, range(N))).toEqual([])
    expect(ollamaServer.fetch).not.toHaveBeenCalled()
  })
})
