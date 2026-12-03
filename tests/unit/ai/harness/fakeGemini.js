/**
 * Doble de prueba (fake) del SDK `@google/genai`.
 *
 * Uso en un spec:
 *
 *   jest.mock('@google/genai', () => require('./harness/fakeGemini').module)
 *   const { gemini } = require('./harness/fakeGemini')
 *   gemini.respondWith('{"introduccion": "..."}')   // 1ª llamada
 *   gemini.failWith(new Error('429 RESOURCE_EXHAUSTED'))  // 2ª llamada
 *   gemini.hang()   // no responde nunca; solo termina si se cancela
 *                   // con config.abortSignal (como el SDK real)
 *
 * Cada llamada a `client.models.generateContent()` consume el siguiente
 * paso del guion, en orden. Si el guion se agota, la llamada falla con un
 * error explícito, para que un reintento inesperado no pase desapercibido.
 * `gemini.calls` guarda los parámetros recibidos (modelo, prompt, config)
 * para poder comprobar QUÉ se le envió al modelo.
 */

const script = []
const calls = []

export const gemini = {
  calls,
  respondWith(text) {
    script.push({ text })
    return this
  },
  failWith(error) {
    script.push({ error })
    return this
  },
  hang() {
    script.push({ hang: true })
    return this
  },
  reset() {
    script.length = 0
    calls.length = 0
  },
  get pending() {
    return script.length
  },
}

async function generateContent(params, ...rest) {
  calls.push({ params, rest })
  const step = script.shift()
  if (!step) {
    throw new Error(
      `[fakeGemini] Llamada nº ${calls.length} no prevista en el guion`,
    )
  }
  if (step.error) throw step.error
  if (step.hang) {
    const signal = params?.config?.abortSignal
    return new Promise((_, reject) => {
      if (!signal) return // sin señal: se queda colgada para siempre
      const abort = () => {
        const e = new Error('This operation was aborted')
        e.name = 'AbortError'
        reject(e)
      }
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort)
    })
  }
  return { text: step.text }
}

class GoogleGenAI {
  constructor(options) {
    this.options = options
    this.models = { generateContent }
  }
}

// Mismos nombres que el enum real; el valor exacto da igual para los tests.
const Type = {
  OBJECT: 'OBJECT',
  STRING: 'STRING',
  ARRAY: 'ARRAY',
  NUMBER: 'NUMBER',
  BOOLEAN: 'BOOLEAN',
}

export const module = { __esModule: true, GoogleGenAI, Type }
