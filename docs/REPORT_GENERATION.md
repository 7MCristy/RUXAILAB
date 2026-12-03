# Generación de informes de evaluación heurística con IA

Documentación de arquitectura del sistema que genera el PDF del informe
de evaluación heurística, con síntesis narrativa opcional mediante IA
(Gemini en la nube, con Ollama local como respaldo). Describe el estado
**actual** del código en la rama `feat/ai-report-generation` (basada en
`upstream/develop`), tras portar y endurecer la feature original de
`feat/heuristic-ai-report`.

## 1. Visión general

El informe se genera en dos fases independientes:

1. **Datos y estadísticas** (siempre, sin IA): se calculan los
   porcentajes de cumplimiento, desviaciones típicas, warnings y
   evidencia por heurística a partir de las respuestas de los
   evaluadores.
2. **Síntesis narrativa con IA** (opcional): un LLM redacta la
   introducción, el análisis por heurística, la comparativa y la
   conclusión en prosa, a partir de esos mismos datos. Si la IA falla o
   no está disponible, el PDF usa sus propios textos de respaldo
   generados por reglas.

Ambas fases alimentan el mismo motor de renderizado de PDF
(`pdfGenerator.js`), que es idéntico se use IA o no.

Desde el paso 3 del informe final (`FinalReportSelectionBox.vue`), el
investigador puede generar el PDF con dos botones — **"Preview without
AI"** (solo datos/estadísticas, sin llamar a ningún proveedor) y
**"Preview with AI"** (dispara la cadena Gemini → Ollama → respaldo
descrita más abajo). El botón original de upstream que generaba el PDF
vía un backend Laravel (`submitPdf()`, llamado `${VUE_APP_LARAVEL_PDF}/
generate-pdf`) se retiró de la interfaz en esta rama — la función sigue
en el código por si se quiere restaurar, pero no tiene ningún botón que
la llame.

## 2. Flujo de datos de extremo a extremo

```
FinalReportView.vue (paso 2: comentarios por heurística)
        │
        │ heuristicComments[heurísticaId][preguntaId] = texto
        │ (acordeón con ticks verdes/grises por heurística completada;
        │  usa TextareaForm.vue → @vueup/vue-quill como editor)
        ▼
FinalReportSelectionBox.vue (paso 3, UI)
        │
        │ construye finalReportItem (título, testStructure, allAnswers,
        │ heuristicComments, estadísticas ya calculadas por statistics.js...)
        ▼
generateAiReportWithFallback()          ← geminiReportService.js (orquestador)
        │
        ├─ 1er eslabón: Gemini ──────── geminiProvider.js
        │     │                              │
        │     │                     buildHeuristicReportPrompt() ← aiReportPrompt.js
        │     │                              │
        │     │                   prepareReportData() ← promptDataHelpers.js
        │     │                              │
        │     │              buildHeuristicEvidence() + researchWebsite()
        │     │
        │     └─ respuesta JSON → parseGeminiJsonSections() (interno a
        │           geminiProvider.js) → unwrapIfSelfContainsJson() por
        │           cada clave (ver §3.1) → si alguna es irrecuperable,
        │           reintenta la generación completa antes de rendirse
        │
        ├─ 2º eslabón (si falla/sin cuota Gemini): Ollama ── ollamaProvider.js
        │     │
        │     │                   buildOllamaPlan() ← aiReportPromptOllama.js
        │     │                              │
        │     │                   prepareReportData() ← promptDataHelpers.js (la MISMA función)
        │     │
        │     └─ respuestas de texto → assembleOllamaReport() ← ollamaResponseParser.js
        │
        └─ 3er eslabón (si ambas fallan): secciones vacías
                   │
                   ▼
        resultado = { content, sections, source }
        │
        ▼
generateHeuristicPdf(reportData)        ← pdfGenerator.js
        │
        ├─ usa createPdfLayout() ← pdf/layout.js  (paginación, párrafos, tablas)
        │
        └─ carga el logo (/brand/logo_full.png) y las imágenes de los
           evaluadores vía loadImageAsBase64() — en local, a través del
           proxy /storage-proxy configurado en vue.config.js (ver §5)
                   │
                   ▼
              informe.pdf
```

## 3. Estructura de ficheros

### 3.1 Orquestación y proveedores de IA — `src/app/services/`

| Fichero | Líneas | Responsabilidad | Funciones exportadas |
|---|---:|---|---|
| `geminiReportService.js` | ~180 | Orquestador: cadena de responsabilidad Gemini → Ollama → vacío. No sabe nada de cómo habla cada proveedor con su API. Si Gemini falla, ahora registra el motivo real con `console.error` en vez de tragárselo en silencio. | `generateAiReportWithFallback()`, `useAiReport()`, más re-exports de los proveedores para no romper imports externos |
| `ai/geminiProvider.js` | ~560 | Todo lo específico de la API oficial de Gemini (`@google/genai`): cliente, esquema JSON forzado (`responseSchema` + `responseMimeType: 'application/json'`), reintentos ante 429/503, timeout real (la señal de cancelación se pasa en `config.abortSignal`, que es donde la lee el SDK), parseo de la respuesta JSON. Además de `JSON.parse(content)`, **sanea cada una de las 6 claves** con `unwrapIfSelfContainsJson()`: pese al esquema forzado, el modelo a veces mete el JSON de **otra** sección como valor de una clave (p.ej. `introduccion` conteniendo literalmente `{ "conclusion": "..." }`). Si el valor contiene su propia clave embebida se recupera el fragmento correcto; si contiene la de otra sección sin la propia, se marca como irrecuperable y se **reintenta la generación completa** (mismo mecanismo que los reintentos por 429/503, delay corto) en vez de mostrar contenido de una sección bajo el título de otra. | `generateAiReportWithGemini()`, `correctCommentsWithAI()`, `testGeminiConnection()`, `isGeminiConfigured()` |
| `ai/ollamaProvider.js` | ~370 | Todo lo específico del fallback local: comprobación de disponibilidad, pool de llamadas en paralelo (máx. 3 a la vez, con reintentos). Cada lote declara qué heurísticas debe devolver (`expectedPositions`); si el modelo se salta alguna o la deja vacía, **se reintenta solo ese lote** y la respuesta nueva se combina con la anterior. Si tras los reintentos sigue incompleto, se usa la respuesta más completa | `generateAiReportWithOllama()` |
| `ai/aiReportParsers.js` | ~360 | Parseo de texto libre en las 6 secciones del informe (delimitadores `===SECCION:X===` → headers `## X` → keywords), usado como respaldo cuando un proveedor no devuelve ya secciones estructuradas | `parseAiReportSections()`, `parseHeuristicAnalysis()` |
| `ai/aiConfig.js` | ~35 | Variables de entorno centralizadas (modelo, timeouts, flag de investigación web) | `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_TIMEOUT`, `OLLAMA_TIMEOUT_MS`, `ENABLE_WEB_RESEARCH`, `normalizeGeminiModel()` |
| `webSearchService.js` | ~710 | Investigación web (RAG) sobre el sitio evaluado: Readability.js local (gratis) → Jina AI → TinyFish, en cascada | `researchWebsite()` |
| `tokenTracker.js` | ~145 | Control de cuota de Gemini/Jina en `localStorage` | `hasQuota()`, `trackTokens()`, `estimateTokens()`, `getRemaining()`, `getAiContext()`, `setAiContext()`, `clearAiContext()`, `resetUsage()` |

**Patrones aplicados**: *Strategy* (cada proveedor es intercambiable, mismo contrato de entrada/salida) + *Chain of Responsibility* (el orquestador decide el orden y qué hacer si un eslabón falla, sin que los proveedores se conozcan entre sí).

### 3.2 Construcción de prompts y preparación de datos — `src/ux/Heuristic/utils/`

| Fichero | Líneas | Responsabilidad | Funciones exportadas |
|---|---:|---|---|
| `aiReportPrompt.js` | ~315 | Redacción del prompt para **Gemini** (JSON forzado) | `SYSTEM_PROMPT`, `buildHeuristicReportPrompt()` |
| `aiReportPromptOllama.js` | ~310 | Redacción del plan de llamadas para **Ollama/Qwen** (varias peticiones pequeñas: intro+porcentajes, lotes de **3** heurísticas, conclusión; con 4 el prompt casi llenaba `num_ctx` y Ollama recortaba la entrada) | `buildOllamaPlan()` |
| `promptDataHelpers.js` | ~430 | Preparación de datos **compartida** por ambos: estadísticas, evidencia, clasificación por severidad, textos auxiliares. Único lugar donde se calculan estos valores | `prepareReportData()`, `sectionMarker()`, `classifyHeuristics()`, `buildHeuristicDetailData()`, `buildHeuristicsDetailText()`, `formatEvaluatorsSummary()`, `getQuestionSummaries()`, `toFiniteNumber()` |
| `nielsenTognazziniDetector.js` | ~70 | Detecta si las heurísticas del test coinciden con las 15 de Nielsen + Tognazzini (autocontenido, sin relación con la redacción del prompt) | `detectNielsenTognazziniMethodology()` |
| `ollamaResponseParser.js` | ~525 | Parseo y ensamblaje de lo que Ollama responde: bloques `H{n}/[ETIQUETA]`, fallback por lista numerada, separación intro/porcentajes. `LABEL_TOKEN_REGEX` tolera tres formatos de etiqueta distintos para abrir un subapartado y **dos** para cerrarlo: con corchetes (`[/ESTADO_ACTUAL]`) y, el caso que se observó con Gemini, sin ellos (`/ESTADO_ACTUAL` a secas) | `parseHeuristicBlocksGeneric()`, `parseOllamaHeuristicBatch()`, `parseIntroPorcentajes()`, `assembleOllamaReport()` |

**Patrón aplicado**: *Template Method* — `prepareReportData()` es el "paso fijo" del algoritmo (igual para cualquier proveedor); lo que varía por proveedor es solo la redacción final del texto del prompt, que queda en cada fichero por separado porque está afinada empíricamente por modelo (forzarla a ser idéntica degradaría la calidad de uno de los dos informes).

### 3.3 Generación del PDF — `src/ux/Heuristic/utils/`

| Fichero | Líneas | Responsabilidad | Funciones exportadas |
|---|---:|---|---|
| `pdfGenerator.js` | ~1810 | Motor de renderizado: portada (con logo, `/brand/logo_full.png`), índice, 6 secciones con tablas (`jspdf-autotable`), imágenes embebidas de los evaluadores. `generateHeuristicPdf()` es una única función de ~1300 líneas, organizada internamente por comentarios de sección (candidata natural a una futura extracción por secciones, ver nota al final) | `generateHeuristicPdf()`, `generateHeuristicPdfWithAi` (alias), más ~15 helpers de formato específicos del PDF (colores de celda, severidad cualitativa, impacto positivo/negativo...) |
| `pdf/layout.js` | ~140 | *Builder* de paginación: cabecera/pie, salto de página, títulos de sección (con entrada automática al índice), párrafos justificados | `createPdfLayout()`, `addFooter()` |
| `pdf/constants.js` | ~35 | Constantes de layout y color (márgenes, tamaño de página, paleta) | `FONT`, `M`, `PAGE_W`, `PAGE_H`, `CONTENT_W`, `LH`, `COLORS`, `SEVERITY_COLORS` |
| `pdfGeneratorWithAi.js` | 17 | *Shim* de compatibilidad: re-exporta `generateHeuristicPdf` bajo el nombre antiguo, para no romper imports existentes | — |

**Patrón aplicado**: *Builder* — `createPdfLayout(doc, state, testTitle)` encapsula la lógica de "cuándo saltar de página y cómo dibujar un título/párrafo", y `generateHeuristicPdf()` solo decide **qué** contenido va en cada sección, delegando el **cómo** maquetarlo.

### 3.4 Utilidades compartidas — `src/ux/Heuristic/utils/`

| Fichero | Responsabilidad | Funciones clave |
|---|---|---|
| `reportHelpers.js` | Formato de texto puro, sin dependencias de jsPDF ni de Firestore: strip de HTML/Markdown, normalización, parsing numérico | `stripHtml()`, `stripMarkdown()`, `normalizeText()`, `getNumber()`, `normalizeForFuzzyMatch()` |
| `statistics.js` | Cálculo estadístico: porcentajes, desviación típica, 3 escenarios de warnings, severidad, totales de preguntas/respuestas usados por el acordeón del paso 2 | `calcFinalResult()`, `standardDeviation()`, `getSeverityLabel()`, `buildHeuristicsStatistics()`, `buildEvaluatorPercentages()`, `calculateTestTotals()`, `calculateResponseTotals()` |
| `buildHeuristicEvidence.js` | Transforma las respuestas crudas de Firestore en evidencia por heurística (medias, warnings, comentarios, imágenes) — la capa de datos que consumen tanto el PDF como los prompts de IA. `findHeuristicComments()` tolera que `heuristicComments` llegue tanto en el formato antiguo (string por heurística) como en el actual (objeto por pregunta) | `buildHeuristicEvidence()`, `findHeuristicComments()` |

Estos tres ficheros no dependen unos de otros en ciclo — `buildHeuristicEvidence.js` no importa de vuelta desde `pdfGenerator.js`; todo pasa por `reportHelpers.js`/`statistics.js`.

### 3.5 Interfaz de usuario — `src/ux/Heuristic/`

| Fichero | Responsabilidad |
|---|---|
| `views/FinalReportView.vue` | Contenedor del stepper del informe final. Paso 2: comentarios por heurística, uno **por pregunta** (`heuristicComments[heurísticaId][preguntaId]`), mostrados en un acordeón (`v-expansion-panels`) con un icono verde (`mdi-check-circle`) o gris (`mdi-circle-outline`) por heurística según tenga o no comentarios, y un contador global de progreso. Normaliza datos antiguos corruptos (Delta de Quill guardado por error en vez de texto) al cargar el test. |
| `components/final_report/FinalReportSelectionBox.vue` | Configura y dispara la generación en el paso 3: decide si se pide síntesis con IA, llama a `generateAiReportWithFallback()` y después a `generateHeuristicPdf()`, muestra el estado de cuota de Gemini/Ollama. Botones "Preview without AI" / "Preview with AI" (el botón heredado de upstream que generaba el PDF vía backend Laravel se retiró de esta vista). |
| `components/statistics/StatisticsSummaryCard.vue` | Tarjeta resumen en pantalla (no en el PDF): promedio global, panel de warnings, imágenes por heurística, cobertura de la evaluación, distribución de tipos de respuesta |

`shared/components/TextareaForm.vue` (fuera de `Heuristic/`, pero usado por el acordeón del paso 2 y 7 sitios más del proyecto) es el editor de texto enriquecido que alimenta `heuristicComments`: usa `@vueup/vue-quill` (Quill 2.x). El wrapper anterior, `vue3-quill` (Quill 1.3.7, sin mantenimiento desde 2023), se sigue usando en `TaskBasicInfo.vue` y `CardSortingForm.vue` — deuda técnica conocida, no migrada en esta rama por estar fuera de alcance.

## 4. Resumen de patrones de diseño aplicados

| Patrón | Dónde | Por qué |
|---|---|---|
| **Strategy** | `geminiProvider.js` / `ollamaProvider.js` | Proveedores de IA intercambiables con el mismo contrato de entrada/salida |
| **Chain of Responsibility** | `generateAiReportWithFallback()` en `geminiReportService.js` | Cadena Gemini → Ollama → vacío, cada eslabón decide si pasa al siguiente |
| **Template Method** | `prepareReportData()` en `promptDataHelpers.js` | Paso de datos fijo y compartido; solo la redacción final varía por proveedor |
| **Builder** | `createPdfLayout()` en `pdf/layout.js` | Encapsula el "cómo" de la paginación, separado del "qué" del contenido |

## 5. Carga de imágenes de evaluadores y del logo

`loadImageAsBase64()` (en `pdfGenerator.js`) descarga cada imagen desde
Firebase Storage y la convierte a base64 para incrustarla con
`jsPDF.addImage()`. Dos caminos, en orden:

1. **Proxy del dev server** (`/storage-proxy`, configurado en
   `vue.config.js` → reenvía a `firebasestorage.googleapis.com`): evita
   CORS en desarrollo local, sirviendo la imagen como same-origin. Solo
   existe en `npm run serve`; requiere reiniciar el dev server tras
   cualquier cambio en `vue.config.js`, ya que no se recarga en caliente.
2. **Fetch directo** al bucket, como último recurso: solo funciona si el
   bucket tiene CORS configurado para el origen de la app (`gsutil cors
   set ...`) — esto es infraestructura de Google Cloud, fuera de este
   repositorio.

Ambos intentos verifican el `content-type` de la respuesta antes de
aceptarla (debe empezar por `image/`), para no confundir un fallback de
SPA (`index.html` servido con 200 en vez de 404) con una imagen real. Si
los dos fallan, se registra un único `console.warn` con la URL — nunca en
silencio.

El logo de portada se carga igual, desde `/brand/logo_full.png` (la ruta
real del asset en `public/brand/`, no `/logo_full.png`).

## 6. Verificación realizada

- **Tests unitarios**: 647/647 (suite completa de `upstream/develop`, no
  solo los ficheros de esta feature) tras cada commit de esta rama.
- **Lint**: 0 errores de ESLint en todos los ficheros tocados; los
  warnings restantes son preexistentes de upstream o de estilo
  (`no-console`, claves i18n sin traducir).
- **Build**: `npm run serve` compila sin errores tras cada cambio.
- **PDF**: verificado manualmente generando informes reales con datos de
  prueba, incluyendo los casos límite que motivaron los fixes de este
  documento (comentarios con formato Delta antiguo, logo con ruta
  incorrecta, respuestas de Gemini con una sección autoembebida).

## 7. Deuda técnica conocida (no resuelta en esta rama)

- `pdfGenerator.js` sigue teniendo una única función de ~1300 líneas
  (`generateHeuristicPdf`) con secciones ya delimitadas por comentarios,
  candidata natural a extraerse en funciones/ficheros por sección
  (mismo patrón Builder que `pdf/layout.js`), pero deliberadamente fuera
  de alcance de este PR para no mezclar refactor con corrección de bugs.
- `buildHeuristicEvidence.js`: los campos `comments` y
  `perQuestionComments` llaman dos veces a `findHeuristicComments()` con
  los mismos argumentos y casi duplican la misma lógica de ramificación
  por tipo — unificable en una sola pasada.
- `TaskBasicInfo.vue` y `CardSortingForm.vue` siguen en `vue3-quill`
  (ver §3.5), con el mismo riesgo de crash ante datos Delta corruptos
  que ya se arregló en `TextareaForm.vue`.
