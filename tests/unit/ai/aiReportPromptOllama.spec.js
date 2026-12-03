/**
 * Plan de llamadas a Ollama. Estos tests fijan las decisiones de diseño
 * que resolvieron el fallo del modelo local: dividir la generación en
 * varias peticiones pequeñas, que cada heurística vaya en exactamente un
 * lote, y que cada prompt quepa en la ventana de contexto configurada
 * (si no, Ollama trunca la entrada en silencio y se pierden datos).
 */
import { buildOllamaPlan } from '@/ux/Heuristic/utils/aiReportPromptOllama'
import { makeFinalReportItem } from './harness/fixtures'
import { classifyPrompt, batchPositions } from './harness/fakeOllama'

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

// Estimación conservadora: ~3 caracteres por token en español con cifras
// (más pesimista que los 3.5 que usa el propio código en sus logs).
const CHARS_PER_TOKEN = 3

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {})
})

const userPrompt = (call) =>
  call.requestBody.messages.find((m) => m.role === 'user').content
const systemPrompt = (call) =>
  call.requestBody.messages.find((m) => m.role === 'system').content

describe('buildOllamaPlan', () => {
  it.each([
    [1, 1],
    [3, 1],
    [4, 2],
    [10, 4],
    [15, 5],
  ])('con %i heurísticas hace intro + %i lote(s) + conclusión', (n, lotes) => {
    const plan = buildOllamaPlan(makeFinalReportItem({ heuristics: n }), 'm')
    expect(plan.calls.map((c) => c.key)).toEqual([
      'intro_porcentajes',
      ...Array.from({ length: lotes }, (_, i) => `analisis_lote_${i + 1}`),
      'conclusion',
    ])
    expect(plan.meta.totalBatches).toBe(lotes)
  })

  it('cada heurística aparece en exactamente un lote (ninguna se pierde)', () => {
    const n = 15
    const plan = buildOllamaPlan(makeFinalReportItem({ heuristics: n }), 'm')
    const positions = plan.calls
      .filter((c) => c.key.startsWith('analisis_lote_'))
      .flatMap((c) => batchPositions(userPrompt(c)))
    expect([...positions].sort((a, b) => a - b)).toEqual(
      Array.from({ length: n }, (_, i) => i + 1),
    )
  })

  it('cada lote declara qué heurísticas debe devolver (para el reintento)', () => {
    const plan = buildOllamaPlan(makeFinalReportItem({ heuristics: 10 }), 'm')
    for (const call of plan.calls) {
      if (call.key.startsWith('analisis_lote_')) {
        expect(call.expectedPositions).toEqual(batchPositions(userPrompt(call)))
        expect(call.expectedPositions.length).toBeLessThanOrEqual(3)
      } else {
        expect(call.expectedPositions).toBeUndefined()
      }
    }
  })

  it('los lotes van de la heurística más crítica a la menos crítica', () => {
    const item = makeFinalReportItem({ heuristics: 8 })
    const plan = buildOllamaPlan(item, 'm')
    const compliances = plan.meta.sortedByImpact.map((h) => h.compliance)
    expect(compliances).toEqual([...compliances].sort((a, b) => a - b))
    // La primera del primer lote es la de menor cumplimiento.
    const firstBatch = batchPositions(userPrompt(plan.calls[1]))
    expect(firstBatch[0]).toBe(plan.meta.sortedByImpact[0].position)
  })

  it('cada prompt (system + user + respuesta) cabe en num_ctx', () => {
    const plan = buildOllamaPlan(
      makeFinalReportItem({ heuristics: 15 }),
      'm',
      'Contexto web de prueba. '.repeat(100),
    )
    for (const call of plan.calls) {
      const { num_ctx: numCtx, num_predict: numPredict } =
        call.requestBody.options
      const promptTokens = Math.ceil(
        (systemPrompt(call).length + userPrompt(call).length) / CHARS_PER_TOKEN,
      )
      expect({
        key: call.key,
        fits: promptTokens + numPredict <= numCtx,
      }).toEqual({ key: call.key, fits: true })
    }
  })

  it('el harness reconoce el tipo de cada prompt del plan', () => {
    const plan = buildOllamaPlan(makeFinalReportItem({ heuristics: 5 }), 'm')
    expect(plan.calls.map((c) => classifyPrompt(userPrompt(c)))).toEqual([
      'intro',
      'batch',
      'batch',
      'conclusion',
    ])
  })

  it('usa el modelo pedido y no pide streaming', () => {
    const plan = buildOllamaPlan(makeFinalReportItem(), 'qwen-test')
    for (const call of plan.calls) {
      expect(call.requestBody.model).toBe('qwen-test')
      expect(call.requestBody.stream).toBe(false)
    }
  })

  it('solo incluye el contexto web si existe', () => {
    const item = makeFinalReportItem()
    const sin = buildOllamaPlan(item, 'm', '')
    const con = buildOllamaPlan(item, 'm', 'INFO-WEB-UNICA')
    expect(userPrompt(sin.calls[0])).not.toContain('INFO-WEB-UNICA')
    expect(userPrompt(con.calls[0])).toContain('INFO-WEB-UNICA')
    expect(con.meta.hasWebResearch).toBe(true)
  })
})
