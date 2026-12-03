/**
 * Proveedor Gemini — todo lo específico de la API oficial de Google
 * (@google/genai): cliente, esquema JSON forzado, llamada con reintentos,
 * y las dos utilidades de IA que usan directamente el cliente de Gemini
 * (corrección de comentarios, test de conexión).
 */

import { GoogleGenAI, Type } from '@google/genai'
import {
  buildHeuristicReportPrompt,
  SYSTEM_PROMPT,
} from '@/ux/Heuristic/utils/aiReportPrompt'
import { researchWebsite } from '../webSearchService'
import {
  GEMINI_API_KEY,
  GEMINI_MODEL,
  GEMINI_TIMEOUT,
  ENABLE_WEB_RESEARCH,
} from './aiConfig'
import { cleanSectionText, parseHeuristicAnalysis } from './aiReportParsers'

export const PROVIDER_NAME = 'gemini'

// Instancia del cliente Gemini (inicialización lazy)
let geminiClient = null

/**
 * Esquema de salida forzado para Gemini (responseSchema + responseMimeType:
 * 'application/json'). Con esto la API garantiza a nivel de servidor que la
 * respuesta es un JSON válido con estas claves exactas — ya no dependemos
 * de que el modelo repita literalmente marcadores de texto libre
 * (===SECCION:X=== o ## Headers), que es donde fallaba el parseo anterior.
 */
const REPORT_JSON_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    introduccion: {
      type: Type.STRING,
      description:
        'Introducción del informe: 5-7 párrafos en prosa continua y tono formal, sin resultados ni porcentajes todavía. Ver instrucciones detalladas en el prompt.',
    },
    porcentajes: {
      type: Type.STRING,
      description:
        'Único párrafo denso (6-8 frases) que sintetiza el cumplimiento global y la madurez UX del sistema. Ver instrucciones detalladas en el prompt.',
    },
    tipos_respuesta: {
      type: Type.STRING,
      description:
        'Párrafo breve (2-3 frases) sobre los tipos de respuesta usados. Cadena vacía si no hay datos de tipos de respuesta.',
    },
    analisis_heuristico: {
      type: Type.STRING,
      description:
        'Análisis detallado por heurística, EXACTAMENTE con el formato de bloques H{numero}/[ESTADO_ACTUAL]/[IMPACTO_NEGATIVO]/[PROPUESTAS_DE_MEJORA]/[RESUMEN_EJECUTIVO] descrito en el prompt.',
    },
    comparativa: {
      type: Type.STRING,
      description:
        'Comparativa de puntuaciones entre evaluadores: consenso, dispersión y validez del estudio. Ver instrucciones detalladas en el prompt.',
    },
    conclusion: {
      type: Type.STRING,
      description:
        'Conclusión final del informe (8-12 frases): síntesis, hallazgos, potencial, roadmap y cierre, en narrativa continua sin viñetas ni etiquetas de subapartado.',
    },
  },
  required: [
    'introduccion',
    'porcentajes',
    'analisis_heuristico',
    'comparativa',
    'conclusion',
  ],
}

/**
 * Inicializa el cliente de Gemini con la API key
 */
function getGeminiClient() {
  if (!geminiClient) {
    if (!GEMINI_API_KEY) {
      throw new Error(
        'GEMINI_API_KEY no está configurada. Añade VUE_APP_GEMINI_API_KEY a tu archivo .env',
      )
    }
    geminiClient = new GoogleGenAI({ apiKey: GEMINI_API_KEY })
  }
  return geminiClient
}

/**
 * Valida que la API Key esté configurada
 */
function validateApiKey() {
  if (!GEMINI_API_KEY) {
    throw new Error(
      'GEMINI_API_KEY no está configurada. Añade VUE_APP_GEMINI_API_KEY a tu archivo .env',
    )
  }
}

export function isGeminiConfigured() {
  return Boolean(GEMINI_API_KEY)
}

const REPORT_SECTION_KEYS = [
  'introduccion',
  'porcentajes',
  'tipos_respuesta',
  'analisis_heuristico',
  'comparativa',
  'conclusion',
]

/**
 * Extrae por regex el valor en bruto de una clave JSON tipo `"key": "..."`
 * y lo desescapa (\n, \", etc.) reutilizando JSON.parse sobre la cadena
 * entrecomillada. Si el valor quedó cortado a mitad (sin comilla de
 * cierre, típico de un truncamiento por maxOutputTokens), recupera lo que
 * haya hasta el final del texto en vez de perder la clave entera.
 */
function extractJsonStringValue(content, key) {
  const closedRegex = new RegExp(
    `"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`,
    's',
  )
  const closedMatch = content.match(closedRegex)
  let raw = closedMatch ? closedMatch[1] : null
  if (raw == null) {
    const openRegex = new RegExp(
      `"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)$`,
      's',
    )
    const openMatch = content.match(openRegex)
    raw = openMatch ? openMatch[1] : null
  }
  if (raw == null) return null
  try {
    return JSON.parse(`"${raw}"`)
  } catch {
    return raw
  }
}

/**
 * Repara una respuesta JSON incompleta (típicamente truncada por
 * maxOutputTokens antes de cerrar el objeto). Extrae cada clave conocida
 * directamente por regex en vez de recurrir al parser de texto libre, que
 * busca marcadores (===SECCION:X===) que el prompt en modo JSON ya no
 * genera — usarlo aquí solo produciría basura (fragmentos de JSON mal
 * interpretados como prosa).
 */
function repairTruncatedGeminiJson(content) {
  const parsed = {}
  for (const key of REPORT_SECTION_KEYS) {
    parsed[key] = extractJsonStringValue(content, key) ?? ''
  }
  return parsed
}

/**
 * A veces el modelo, pese al responseSchema, repite el objeto JSON
 * completo (o el de OTRA sección) como VALOR de un único campo — el JSON
 * a nivel de API sigue siendo válido (por eso JSON.parse(content) no
 * lanza), pero ese valor concreto es a su vez un texto con pinta de JSON.
 * Observado en dos variantes:
 *   1) El valor contiene SU PROPIA clave embebida (p.ej. introduccion
 *      repite el objeto entero) — se recupera el fragmento correcto.
 *   2) El valor es el JSON de OTRA sección (p.ej. introduccion contiene
 *      literalmente `{ "conclusion": "..." }`) — no hay forma fiable de
 *      recuperar el texto que debía ir aquí, así que se devuelve `null`
 *      para que el llamador trate la respuesta entera como corrupta y
 *      reintente, en vez de mostrar el contenido de otra sección bajo
 *      este título.
 * @returns {string|null} El texto desenvuelto, o `null` si es irrecuperable.
 */
function unwrapIfSelfContainsJson(value, key) {
  if (!value || typeof value !== 'string') return value
  const trimmed = value.trimStart()
  if (!trimmed.startsWith('{')) return value

  const hasAnyKnownKey = REPORT_SECTION_KEYS.some((k) =>
    trimmed.includes(`"${k}"`),
  )
  if (!hasAnyKnownKey) return value

  // Intento 1: el JSON embebido es válido y completo — leer la propia
  // clave directamente.
  try {
    const embedded = JSON.parse(trimmed)
    if (embedded && typeof embedded[key] === 'string') {
      return embedded[key]
    }
  } catch {
    // JSON embebido incompleto/inválido — seguir con el fallback por regex.
  }

  // Intento 2: igual, pero tolerante a JSON incompleto/truncado.
  const ownValue = extractJsonStringValue(value, key)
  if (ownValue != null) return ownValue

  // La propia clave no aparece en el JSON embebido: es el contenido de
  // otra sección, irrecuperable para esta clave.
  return null
}

/**
 * Parsea la respuesta JSON forzada de Gemini (responseSchema) en las 6
 * secciones del informe. Como el esquema garantiza JSON válido con las
 * claves correctas, esto reemplaza la cascada frágil de parseo de texto
 * libre para el camino de Gemini.
 * @param {string} content - Texto crudo devuelto por Gemini
 * @returns {Object} Secciones: { introduccion, porcentajes, tipos_respuesta, analisis_heuristico, analisis_heuristico_blocks, comparativa, conclusion }
 */
function parseGeminiJsonSections(content) {
  let parsed
  try {
    parsed = JSON.parse(content)
  } catch (jsonError) {
    console.warn(
      '[Gemini] ⚠️ JSON incompleto/inválido pese a responseSchema (probable corte por límite de tokens), reparando por clave:',
      jsonError.message,
    )
    parsed = repairTruncatedGeminiJson(content)
  }

  const sections = {}
  const corruptedKeys = []
  for (const key of REPORT_SECTION_KEYS) {
    const unwrapped = unwrapIfSelfContainsJson(parsed?.[key] || '', key)
    if (unwrapped === null) {
      corruptedKeys.push(key)
      sections[key] = ''
    } else {
      sections[key] = cleanSectionText(unwrapped)
    }
  }
  sections.analisis_heuristico_blocks = parseHeuristicAnalysis(
    sections.analisis_heuristico,
  )

  if (corruptedKeys.length > 0) {
    // El modelo mezcló el contenido de otra sección en estas claves sin
    // forma de recuperarlo — mejor reintentar la generación entera (ver
    // retry loop en generateAiReportWithGemini) que mostrar el texto de
    // una sección bajo el título de otra.
    throw new Error(
      `GEMINI_SECCIONES_CORRUPTAS: ${corruptedKeys.join(', ')} contienen el JSON de otra sección en vez de su propio texto`,
    )
  }

  console.log('[Gemini] 📊 Secciones JSON parseadas:', {
    introduccion: sections.introduccion.length,
    porcentajes: sections.porcentajes.length,
    tipos_respuesta: sections.tipos_respuesta.length,
    analisis_heuristico: sections.analisis_heuristico.length,
    analisis_heuristico_blocks: sections.analisis_heuristico_blocks.length,
    comparativa: sections.comparativa.length,
    conclusion: sections.conclusion.length,
  })

  return sections
}

/**
 * Genera un informe con IA usando la librería oficial @google/genai
 *
 * @param {Object} finalReportItem - Datos del informe final
 * @returns {Promise<{content: string, webResearch: string, userPrompt: string, sections: Object}>}
 * @throws {Error} Si hay error en la API o configuración
 */
export async function generateAiReportWithGemini(finalReportItem) {
  // Validar configuración
  validateApiKey()

  if (!finalReportItem || typeof finalReportItem !== 'object') {
    throw new Error('finalReportItem debe ser un objeto JSON válido')
  }

  try {
    console.log('[Gemini] Iniciando generación de informe...')
    console.log('[Gemini] Configuración del modelo:', {
      model: GEMINI_MODEL,
      timeoutMs: GEMINI_TIMEOUT,
      maxOutputTokens: 16384,
      enableWebResearch: ENABLE_WEB_RESEARCH,
      hasApiKey: Boolean(GEMINI_API_KEY),
    })

    // Investigación web RAG: buscar información actualizada del sitio evaluado
    let webResearchContent = ''
    if (ENABLE_WEB_RESEARCH) {
      try {
        const webResult = await researchWebsite({
          testUrl: finalReportItem.testUrl,
          testDescription: finalReportItem.testDescription,
          testTitle: finalReportItem.title,
        })
        webResearchContent = webResult.content
      } catch (webError) {
        console.warn('[Gemini] Investigación web falló:', webError.message)
      }
    }

    const client = getGeminiClient()
    const userPrompt = buildHeuristicReportPrompt(
      finalReportItem,
      webResearchContent,
      { format: 'json' },
    )

    // Configuración de la generación. responseMimeType + responseSchema
    // fuerzan a la API a devolver JSON válido con estas claves exactas
    // (constrained decoding a nivel de servidor) — así el parseo posterior
    // ya no depende de que el modelo repita marcadores de texto libre.
    const config = {
      model: GEMINI_MODEL,
      contents: [
        {
          role: 'user',
          parts: [{ text: userPrompt }],
        },
      ],
      config: {
        temperature: 0.35,
        topP: 0.85,
        maxOutputTokens: 40384,
        systemInstruction: SYSTEM_PROMPT,
        responseMimeType: 'application/json',
        responseSchema: REPORT_JSON_SCHEMA,
      },
    }

    // Retry loop para errores 429/503
    const MAX_RETRIES = 2
    const RETRY_DELAY_MS = 45000

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        const controller = new AbortController()
        const timeoutId = setTimeout(() => {
          controller.abort()
        }, GEMINI_TIMEOUT)

        try {
          // El SDK solo lee la señal de cancelación desde config.abortSignal
          // (un 2º argumento se ignora y el timeout nunca cortaba la
          // petición). Se crea un objeto nuevo por intento para no reutilizar
          // una señal ya abortada en el siguiente reintento.
          const response = await client.models.generateContent({
            ...config,
            config: { ...config.config, abortSignal: controller.signal },
          })

          clearTimeout(timeoutId)

          const content = response?.text || ''

          if (!content || typeof content !== 'string') {
            throw new Error('Respuesta vacía o formato inválido de Gemini API')
          }

          console.log('[Gemini] 🧾 Respuesta recibida:', {
            length: content.length,
            approxTokens: Math.ceil(content.length / 3.5),
            preview: content.slice(0, 400),
          })

          const sections = parseGeminiJsonSections(content)

          return {
            content,
            webResearch: webResearchContent || '',
            userPrompt,
            sections,
          }
        } catch (fetchError) {
          clearTimeout(timeoutId)

          // Cancelado por nuestro timeout: el SDK puede envolver el
          // AbortError con otro nombre o mensaje, así que se comprueba la
          // propia señal para dar siempre el mismo error claro.
          if (controller.signal.aborted) {
            const timeoutError = new Error(
              `Gemini API timeout después de ${GEMINI_TIMEOUT}ms`,
            )
            timeoutError.name = 'AbortError'
            throw timeoutError
          }

          const errMsg = fetchError?.message || ''
          if (
            errMsg.includes('message channel closed') ||
            errMsg.includes('A listener indicated an asynchronous response') ||
            errMsg.includes('Extension context invalidated')
          ) {
            throw new Error('Error de extensión Chrome. Reintenta.')
          }

          throw fetchError
        }
      } catch (retryError) {
        const is429 =
          retryError.message.includes('429') ||
          retryError.message.includes('RESOURCE_EXHAUSTED') ||
          retryError.message.includes('quota')
        const is503 =
          retryError.message.includes('503') ||
          retryError.message.includes('UNAVAILABLE')
        const isCorruptedSections = retryError.message.includes(
          'GEMINI_SECCIONES_CORRUPTAS',
        )

        if (isCorruptedSections) {
          console.warn(
            '[Gemini] ⚠️ Respuesta con secciones mezcladas, reintentando generación:',
            retryError.message,
          )
        }

        if ((is429 || is503 || isCorruptedSections) && attempt < MAX_RETRIES) {
          const delay = is429 ? RETRY_DELAY_MS : 5000 * (attempt + 1)
          await new Promise((r) => setTimeout(r, delay))
          continue
        }

        throw retryError
      }
    }
  } catch (error) {
    if (error.message.includes('API key') || error.message.includes('403')) {
      throw new Error(
        'API Key de Gemini inválida. Verifica VUE_APP_GEMINI_API_KEY en .env',
      )
    }

    if (error.message.includes('429') || error.message.includes('quota')) {
      throw new Error(
        'Límite de cuota de Gemini API excedido. Espera 1 minuto e intenta de nuevo.',
      )
    }

    if (error.message.includes('404') || error.message.includes('not found')) {
      throw new Error(`Modelo ${GEMINI_MODEL} no encontrado.`)
    }

    if (error.name === 'AbortError') {
      throw new Error(`Gemini API timeout después de ${GEMINI_TIMEOUT}ms`)
    }

    throw new Error(`Gemini API error: ${error.message}`)
  }
}

/**
 * Corrige los comentarios del investigador usando IA
 * @param {Object} comments - Objeto con comentarios {heuristicId: {questionId: commentText}}
 * @param {string} language - Idioma de los comentarios (es, ca, en)
 * @returns {Promise<Object>} Comentarios corregidos con la misma estructura
 */
export async function correctCommentsWithAI(comments, language = 'ca') {
  if (!comments || Object.keys(comments).length === 0) {
    return comments
  }

  try {
    console.log('[AI] Corrigiendo comentarios con IA...')
    console.log('[AI] Comentarios a corregir:', comments)

    const client = getGeminiClient()

    // Construir prompt para corregir comentarios
    const langName =
      language === 'ca' ? 'catalán' : language === 'es' ? 'español' : 'inglés'

    const commentPairs = []
    Object.entries(comments).forEach(([heuristicId, questions]) => {
      Object.entries(questions).forEach(([questionId, comment]) => {
        if (comment && String(comment).trim().length > 0) {
          commentPairs.push({
            heuristicId,
            questionId,
            original: comment,
          })
        }
      })
    })

    if (commentPairs.length === 0) {
      return comments
    }

    // Procesar comentarios en grupos para no exceder el token limit
    const batchSize = 10
    const correctedComments = {}

    for (let i = 0; i < commentPairs.length; i += batchSize) {
      const batch = commentPairs.slice(i, i + batchSize)

      const prompt = `
        Eres un corrector de textos profesional.
        CORRIGE los siguientes comentarios en ${langName}, manteniendo su significado original pero mejorando la redacción, gramática y ortografía.
        Devuelve UNICAMENTE los textos corregidos en el mismo orden, uno por línea, sin números, sin explicaciones, sin formato markdown.

        Textos a corregir:
        ${batch.map((c) => `- ${c.original}`).join('\n')}
      `.trim()

      console.log(
        '[AI] Prompt de corrección:',
        prompt.substring(0, 200) + '...',
      )

      const config = {
        model: GEMINI_MODEL,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: {
          temperature: 0.2,
          topP: 0.9,
          maxOutputTokens: 2000,
        },
      }

      const response = await client.models.generateContent(config)
      const correctedText = response?.text || ''
      const correctedLines = correctedText
        .trim()
        .split('\n')
        .filter((l) => l.trim().length > 0)

      // Asignar comentarios corregidos
      correctedLines.forEach((corrected, idx) => {
        if (batch[idx]) {
          const { heuristicId, questionId } = batch[idx]
          if (!correctedComments[heuristicId]) {
            correctedComments[heuristicId] = {}
          }
          correctedComments[heuristicId][questionId] = corrected.trim()
        }
      })
    }

    console.log('[AI] ✅ Comentarios corregidos:', correctedComments)
    return correctedComments
  } catch (error) {
    console.error('[AI] ❌ Error corrigiendo comentarios:', error.message)
    console.warn('[AI] Devolviendo comentarios originales sin corregir')
    return comments
  }
}

/**
 * Función para probar la conexión con Gemini
 */
export async function testGeminiConnection() {
  try {
    console.log('[Gemini Test] Probando conexión...')
    validateApiKey()

    const client = getGeminiClient()

    // Prueba simple
    const response = await client.models.generateContent({
      model: GEMINI_MODEL,
      contents: [
        { role: 'user', parts: [{ text: 'Responde solo "OK" si funciona.' }] },
      ],
      config: {
        temperature: 0,
        maxOutputTokens: 10,
      },
    })

    console.log('[Gemini Test] ✅ Conexión exitosa:', response?.text)
    return { success: true, message: 'Conexión exitosa' }
  } catch (error) {
    console.error('[Gemini Test] ❌ Error de conexión:', error.message)
    return { success: false, error: error.message }
  }
}

export { validateApiKey }
