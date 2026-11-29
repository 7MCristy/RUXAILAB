/**
 * Servidor Ollama simulado: sustituye `global.fetch` y responde a
 * `/api/tags` (comprobación de disponibilidad) y `/api/chat` (generación).
 *
 * Cada petición a /api/chat se clasifica según el prompt que lleva, igual
 * que las construye buildOllamaPlan():
 *   - 'intro'      → prompt con "DATOS DEL SISTEMA EVALUADO"
 *   - 'batch'      → prompt con "--- Heurística H{n} ---" (un lote)
 *   - 'conclusion' → prompt que empieza por "Datos globales:"
 *
 * Por defecto se comporta como un modelo "obediente" (respeta el formato
 * y analiza exactamente las heurísticas del lote). Cada caso de prueba
 * puede sustituir el comportamiento con `ollama.onChat(fn)`, donde
 * `fn({ kind, positions, body, attempt })` devuelve el texto del modelo,
 * o un objeto { status, body } para simular un error HTTP, o lanza.
 */

import {
  QWEN_INTRO_PORCENTAJES,
  QWEN_CONCLUSION,
  wellFormedAnalysis,
} from './fixtures'

export function classifyPrompt(userContent = '') {
  if (userContent.includes('--- Heurística H')) return 'batch'
  if (userContent.includes('DATOS DEL SISTEMA EVALUADO')) return 'intro'
  if (userContent.startsWith('Datos globales:')) return 'conclusion'
  return 'unknown'
}

export function batchPositions(userContent = '') {
  return [...userContent.matchAll(/--- Heurística H(\d+) ---/g)].map((m) =>
    Number(m[1]),
  )
}

export function obedientModel({ kind, positions }) {
  if (kind === 'intro') return QWEN_INTRO_PORCENTAJES
  if (kind === 'conclusion') return QWEN_CONCLUSION
  if (kind === 'batch') return wellFormedAnalysis(positions)
  throw new Error(`[fakeOllama] Prompt no reconocido`)
}

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () =>
      typeof payload === 'string' ? payload : JSON.stringify(payload),
  }
}

export function installFakeOllama({ available = true } = {}) {
  const state = {
    available,
    handler: obedientModel,
    chatRequests: [],
    attemptsByKey: new Map(),
  }

  const fetchMock = jest.fn(async (url, init = {}) => {
    if (String(url).endsWith('/api/tags')) {
      if (!state.available) throw new TypeError('Failed to fetch')
      return jsonResponse(200, { models: [{ name: 'qwen2.5:3b' }] })
    }

    if (String(url).endsWith('/api/chat')) {
      const body = JSON.parse(init.body)
      const userContent =
        body.messages.find((m) => m.role === 'user')?.content || ''
      const kind = classifyPrompt(userContent)
      const positions = batchPositions(userContent)
      const key = `${kind}:${positions.join(',')}`
      const attempt = (state.attemptsByKey.get(key) || 0) + 1
      state.attemptsByKey.set(key, attempt)
      state.chatRequests.push({ kind, positions, body, attempt })

      const out = await state.handler({ kind, positions, body, attempt })
      if (out && typeof out === 'object' && 'status' in out) {
        return jsonResponse(out.status, out.body ?? '')
      }
      return jsonResponse(200, {
        done: true,
        eval_count: String(out).length,
        message: { role: 'assistant', content: out },
      })
    }

    throw new Error(`[fakeOllama] URL inesperada: ${url}`)
  })

  global.fetch = fetchMock
  // jsdom no implementa AbortSignal.timeout(), que ollamaProvider usa en
  // cada fetch; sin esto la comprobación de disponibilidad fallaría
  // siempre antes de llegar al servidor simulado.
  if (typeof AbortSignal.timeout !== 'function') {
    AbortSignal.timeout = () => new AbortController().signal
  }

  return {
    fetch: fetchMock,
    get chatRequests() {
      return state.chatRequests
    },
    onChat(fn) {
      state.handler = fn
    },
    setAvailable(value) {
      state.available = value
    },
    uninstall() {
      delete global.fetch
    },
  }
}
