/**
 * Los proveedores esperan entre reintentos (45 s ante un 429 de Gemini,
 * 5 s ante secciones corruptas, 2 s en Ollama). Con temporizadores reales
 * los tests tardarían minutos, así que se usan los fake timers de Jest y
 * se "avanza el reloj" mientras la promesa no termine.
 *
 * Jest 27 no tiene `advanceTimersByTimeAsync`, de ahí este helper: alterna
 * vaciar la cola de microtareas (con el setTimeout REAL, capturado al
 * cargar este módulo, antes de activar los fake timers — jsdom no tiene
 * setImmediate) y avanzar el reloj simulado.
 */

const realSetTimeout = global.setTimeout

export const flushMicrotasks = () => new Promise((r) => realSetTimeout(r, 0))

export async function runWithFakeTimers(promiseOrFn, { stepMs = 1000 } = {}) {
  const promise =
    typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn
  let settled = false
  promise.then(
    () => (settled = true),
    () => (settled = true),
  )
  for (let i = 0; i < 2000 && !settled; i++) {
    await flushMicrotasks()
    if (!settled) jest.advanceTimersByTime(stepMs)
  }
  return promise
}
