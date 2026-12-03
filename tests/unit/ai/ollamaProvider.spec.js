/**
 * Proveedor Ollama contra un servidor simulado (harness/fakeOllama).
 * Comprueba el flujo completo: disponibilidad → plan de llamadas →
 * ejecución en paralelo con reintentos → ensamblaje del informe.
 */
import { makeFinalReportItem, wellFormedAnalysis } from './harness/fixtures'
import { installFakeOllama, obedientModel } from './harness/fakeOllama'
import { reportProblems, range } from './harness/reportAssertions'
import { runWithFakeTimers, flushMicrotasks } from './harness/timers'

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

jest.mock('@/app/services/webSearchService', () => ({
  researchWebsite: jest.fn(),
}))

const URL = 'http://ollama.test/api/chat'
let ollama
let generateAiReportWithOllama

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
  jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.resetModules()
  process.env.VUE_APP_ENABLE_WEB_RESEARCH = 'false'
  ;({
    generateAiReportWithOllama,
  } = require('@/app/services/ai/ollamaProvider'))
  ollama = installFakeOllama()
})

afterEach(() => {
  jest.useRealTimers()
  ollama?.uninstall()
  delete process.env.VUE_APP_ENABLE_WEB_RESEARCH
})

const N = 10 // → intro + 3 lotes (4+4+2) + conclusión
const item = () => makeFinalReportItem({ heuristics: N })

it('modelo obediente: informe completo, sin heurísticas perdidas', async () => {
  const result = await generateAiReportWithOllama(item(), URL)
  expect(result.source).toBe('ollama')
  expect(reportProblems(result.sections, range(N))).toEqual([])
  expect(ollama.chatRequests.map((r) => r.kind).sort()).toEqual([
    'batch',
    'batch',
    'batch',
    'conclusion',
    'intro',
  ])
})

it('nunca lanza más de 3 peticiones a la vez', async () => {
  let inFlight = 0
  let maxInFlight = 0
  ollama.onChat(async (req) => {
    inFlight++
    maxInFlight = Math.max(maxInFlight, inFlight)
    await flushMicrotasks()
    inFlight--
    return obedientModel(req)
  })
  await generateAiReportWithOllama(item(), URL)
  expect(maxInFlight).toBe(3)
})

it('Ollama apagado: error claro y ninguna petición de generación', async () => {
  ollama.setAvailable(false)
  await expect(generateAiReportWithOllama(item(), URL)).rejects.toThrow(
    'Ollama no está disponible',
  )
  expect(ollama.chatRequests).toHaveLength(0)
})

it('descarta heurísticas inventadas por el modelo', async () => {
  ollama.onChat((req) =>
    req.kind === 'batch'
      ? wellFormedAnalysis([...req.positions, 99])
      : obedientModel(req),
  )
  const { sections } = await generateAiReportWithOllama(item(), URL)
  expect(reportProblems(sections, range(N))).toEqual([])
})

it('el harness detecta la heurística que el modelo se saltó en un lote', async () => {
  // Reproduce el fallo original: Qwen omitía heurísticas del lote.
  ollama.onChat((req) =>
    req.kind === 'batch'
      ? wellFormedAnalysis(req.positions.slice(1))
      : obedientModel(req),
  )
  const { sections } = await generateAiReportWithOllama(item(), URL)
  const problems = reportProblems(sections, range(N))
  expect(problems).toHaveLength(1)
  expect(problems[0]).toMatch(/^Faltan heurísticas: H\d+, H\d+, H\d+$/)
})

it('un lote falla una vez (HTTP 500): reintenta y completa el informe', async () => {
  jest.useFakeTimers()
  ollama.onChat((req) =>
    req.kind === 'batch' && req.attempt === 1 && req.positions.length === 2
      ? { status: 500, body: 'model runner crashed' }
      : obedientModel(req),
  )
  const result = await runWithFakeTimers(() =>
    generateAiReportWithOllama(item(), URL),
  )
  expect(reportProblems(result.sections, range(N))).toEqual([])
  expect(ollama.chatRequests.filter((r) => r.attempt === 2)).toHaveLength(1)
})

it('un lote falla en todos los intentos: no genera un PDF incompleto', async () => {
  jest.useFakeTimers()
  ollama.onChat((req) =>
    req.kind === 'conclusion' ? { status: 500, body: 'OOM' } : obedientModel(req),
  )
  await expect(
    runWithFakeTimers(() => generateAiReportWithOllama(item(), URL)),
  ).rejects.toThrow(/Faltan respuestas de Ollama \(1\/5\): conclusion/)
})

it('respuesta vacía del modelo se trata como fallo y se reintenta', async () => {
  jest.useFakeTimers()
  ollama.onChat((req) =>
    req.kind === 'intro' && req.attempt === 1 ? '' : obedientModel(req),
  )
  const result = await runWithFakeTimers(() =>
    generateAiReportWithOllama(item(), URL),
  )
  expect(result.sections.introduccion).not.toBe('')
})

it('envía cada lote con su modelo, sin streaming y con num_ctx fijado', async () => {
  process.env.VUE_APP_OLLAMA_MODEL = 'qwen-test'
  try {
    await generateAiReportWithOllama(item(), URL)
  } finally {
    delete process.env.VUE_APP_OLLAMA_MODEL
  }
  for (const { body } of ollama.chatRequests) {
    expect(body.model).toBe('qwen-test')
    expect(body.stream).toBe(false)
    expect(body.options.num_ctx).toBeGreaterThan(0)
  }
})
