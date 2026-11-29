<template>
  <div>
    <v-col class="d-flex flex-column" style="min-height: 500px">
      <h2 class="mb-4">{{ $t('pages.finalReport.selection.title') }}</h2>
      <p class="text-body-2 text-grey-darken-1 mb-6">
        {{ $t('pages.finalReport.selection.subtitle') }}
      </p>

      <v-card variant="outlined" class="mb-4">
        <v-card-text>
          <h3 class="text-h6 mb-4">
            {{ $t('pages.finalReport.selection.sections.content') }}
          </h3>

          <v-checkbox
            v-model="pdfConfig.includeDescription"
            :label="$t('pages.finalReport.selection.options.description')"
            density="comfortable"
            hide-details
            class="mb-2"
          />

          <v-checkbox
            v-model="pdfConfig.includeConclusion"
            :label="$t('pages.finalReport.selection.options.conclusion')"
            density="comfortable"
            hide-details
            class="mb-2"
          />

          <v-checkbox
            v-model="pdfConfig.includeHeuristicComments"
            :label="$t('pages.finalReport.selection.options.heuristicComments')"
            density="comfortable"
            hide-details
            class="mb-2"
          />

          <v-divider class="my-4" />

          <h3 class="text-h6 mb-4">
            {{ $t('pages.finalReport.selection.sections.statistics') }}
          </h3>

          <v-checkbox
            v-model="pdfConfig.includeGeneralStatistics"
            :label="$t('pages.finalReport.selection.options.generalStatistics')"
            density="comfortable"
            hide-details
            class="mb-2"
          />

          <v-checkbox
            v-model="pdfConfig.includeStatisticsByHeuristic"
            :label="
              $t('pages.finalReport.selection.options.statisticsByHeuristic')
            "
            density="comfortable"
            hide-details
            class="mb-2"
          />

          <v-divider class="my-4" />

          <h3 class="text-h6 mb-4">
            {{ $t('pages.finalReport.selection.sections.answers') }}
          </h3>

          <v-checkbox
            v-model="pdfConfig.includeIndividualAnswers"
            :label="$t('pages.finalReport.selection.options.individualAnswers')"
            density="comfortable"
            hide-details
            class="mb-2"
          />

          <v-checkbox
            v-model="pdfConfig.includeGroupedAnswers"
            :label="$t('pages.finalReport.selection.options.groupedAnswers')"
            density="comfortable"
            hide-details
            class="mb-2"
          />

          <v-divider class="my-4" />

          <h3 class="text-h6 mb-4">
            {{ $t('pages.finalReport.selection.sections.privacy') }}
          </h3>

          <v-checkbox
            v-model="pdfConfig.anonymizeEvaluators"
            :label="
              $t('pages.finalReport.selection.options.anonymizeEvaluators')
            "
            density="comfortable"
            hide-details
            color="warning"
          />
        </v-card-text>
      </v-card>

      <div v-if="isLoading" class="mt-4">
        <p>
          {{ $t('pages.finalReport.selection.generatingPdf') }}
        </p>
        <v-progress-linear indeterminate />
      </div>

      <!-- Espaço expansível entre o título e os botões -->
      <div class="flex-grow-1" />

      <!-- ════════════════════════════════════════════════════════════════
           SÍNTESIS DE INFORME CON IA (opcional, generada en el cliente)
           Alternativa al PDF generado por el backend de arriba: produce el
           PDF en el navegador (jsPDF) con una síntesis narrativa opcional
           mediante Gemini (o Ollama local si Gemini no tiene cuota). No
           sustituye el flujo existente — es una vía adicional.
           ════════════════════════════════════════════════════════════════ -->
      <v-row class="ma-0" justify="space-between" align="center">
        <v-btn
          color="blue-grey-darken-3"
          elevation="0"
          @click="$emit('return-step')"
        >
          {{ $t('buttons.previous') }}
        </v-btn>
        <div class="d-flex ga-2 align-center flex-wrap">
          <div class="d-flex ga-4 mr-2">
            <v-chip
              v-if="!usingOllama"
              :key="'gemini-' + tokenUsage.gemini.remaining"
              size="small"
              :color="
                tokenUsage.gemini.remaining < tokenUsage.gemini.total * 0.2
                  ? 'error'
                  : tokenUsage.gemini.remaining < tokenUsage.gemini.total * 0.5
                    ? 'warning'
                    : 'success'
              "
              variant="tonal"
              prepend-icon="mdi-robot-outline"
            >
              Gemini: {{ tokenUsage.gemini.remaining.toLocaleString() }} /
              {{ tokenUsage.gemini.total.toLocaleString() }}
            </v-chip>
            <v-chip
              v-else
              :key="'ollama-chip'"
              size="small"
              color="warning"
              variant="tonal"
              prepend-icon="mdi-desktop-tower"
            >
              Ollama: {{ ollamaModelName }} (local)
            </v-chip>
            <v-chip
              v-if="
                !usingOllama &&
                tokenUsage.readability &&
                tokenUsage.readability.total > 0
              "
              :key="'readability-chip'"
              size="small"
              color="teal"
              variant="tonal"
              prepend-icon="mdi-book-open-page-variant"
            >
              Readability: local
            </v-chip>
          </div>
          <v-btn :disabled="isLoading" color="blue-grey" @click="previewPdf">
            <span v-if="!isLoading">Preview without AI</span>
            <span v-else>{{ $t('pages.finalReport.options.loading') }}</span>
          </v-btn>
          <v-btn :disabled="isLoading" color="orange" @click="previewPdfWithAi">
            <span v-if="!isLoading">Preview with AI</span>
            <span v-else>{{ $t('pages.finalReport.options.loading') }}</span>
          </v-btn>
        </div>
      </v-row>
    </v-col>

    <v-dialog v-model="isPreviewOpen" fullscreen>
      <v-card>
        <v-toolbar color="blue-grey-darken-3" density="comfortable">
          <v-toolbar-title>{{ previewTitle }}</v-toolbar-title>
          <v-spacer />
          <v-btn
            variant="text"
            prepend-icon="mdi-download"
            :disabled="!previewUrl"
            @click="downloadPreview"
          >
            Descargar PDF
          </v-btn>
          <v-btn icon variant="text" @click="closePreview">
            <v-icon>mdi-close</v-icon>
          </v-btn>
        </v-toolbar>

        <v-card-text class="pa-0" style="height: calc(100vh - 64px)">
          <iframe
            v-if="previewUrl"
            :src="previewUrl"
            title="Vista previa del informe heuristico"
            style="width: 100%; height: 100%; border: 0"
          />
          <div
            v-else-if="previewError"
            class="d-flex flex-column align-center justify-center pa-8 text-center"
            style="height: 100%"
          >
            <v-icon color="red" size="48">mdi-alert-circle-outline</v-icon>
            <h3 class="mt-4">No se pudo generar la vista previa</h3>
            <p class="mt-2 text-grey-darken-1" style="max-width: 720px">
              {{ previewError }}
            </p>
          </div>
          <div
            v-else
            class="d-flex flex-column align-center justify-center"
            style="height: 100%"
          >
            <v-progress-circular
              indeterminate
              color="blue-grey-darken-3"
              size="48"
            />
            <p class="mt-4">{{ previewStatus }}</p>
          </div>
        </v-card-text>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup>
import {
  ref,
  computed,
  reactive,
  onBeforeUnmount,
  onMounted,
  watch,
} from 'vue'
import { useStore } from 'vuex'
import { useI18n } from 'vue-i18n'
import axios from 'axios'
import {
  buildHeuristicsEvaluator,
  buildHeuristicsStatistics,
  finalResult,
  formatTimeSpentFromMs,
  statistics,
  standardDeviation,
  getSeverityLabel,
} from '@/ux/Heuristic/utils/statistics'
import { STUDY_TYPES } from '@/shared/constants/methodDefinitions'
import { recordReportDownload } from '@/shared/services/auditTrailService'
import { generateHeuristicPdf } from '@/ux/Heuristic/utils/pdfGenerator'
import { generateHeuristicPdfWithAi } from '@/ux/Heuristic/utils/pdfGeneratorWithAi'
import {
  generateAiReportWithFallback,
  parseAiReportSections,
} from '@/app/services/geminiReportService'
import {
  getRemaining,
  hasQuota,
  getAiContext,
  setAiContext,
} from '@/app/services/tokenTracker'

// Vuex store
const store = useStore()

// Vue I18n
const { t } = useI18n()

// Emits
const emit = defineEmits(['return-step'])

// Props
const props = defineProps({
  heuristicComments: {
    type: Object,
    default: () => ({}),
  },
})

// Reactive state
const statisticsData = ref('')
const isLoading = ref(false)

// Configuración del PDF (checkboxes)
const pdfConfig = reactive({
  includeDescription: true,
  includeConclusion: true,
  includeHeuristicComments: true,
  includeGeneralStatistics: true,
  includeStatisticsByHeuristic: true,
  includeIndividualAnswers: true,
  includeGroupedAnswers: true,
  anonymizeEvaluators: false,
})

// Computed properties
const testAnswerDocument = computed(() => store.getters.testAnswerDocument)

const answers = computed(() => {
  if (testAnswerDocument.value) {
    return testAnswerDocument.value.type === STUDY_TYPES.HEURISTIC
      ? Object.values(testAnswerDocument.value.heuristicAnswers)
      : Object.values(testAnswerDocument.value.taskAnswers)
  }
  return []
})

const test = computed(() => store.getters.test)

// Statistics Results
const resultEvaluator = ref(statistics())

const heuristicsEvaluator = computed(() =>
  buildHeuristicsEvaluator(resultEvaluator.value, test.value.testOptions),
)

const heuristicsStatistics = computed(() =>
  buildHeuristicsStatistics(heuristicsEvaluator.value),
)

// Methods
const submitPdf = async () => {
  isLoading.value = true
  recordReportDownload(test.value?.id).catch(() => {})
  try {
    // Extract valid emails from cooperators
    const getCooperatorEmails = () => {
      const cooperators = test.value.cooperators || []
      if (pdfConfig.anonymizeEvaluators) {
        return []
      }
      return cooperators.filter((coop) => coop?.email).map((coop) => coop.email)
    }

    // Anonimizar respuestas si está activado
    const processAnswers = (answersArray) => {
      if (!pdfConfig.anonymizeEvaluators) {
        return answersArray
      }
      return answersArray.map((answer, index) => ({
        ...answer,
        evaluatorName: t('pages.finalReport.anonymizedEvaluator', {
          index: index + 1,
        }),
        evaluatorEmail: null,
      }))
    }

    statisticsData.value = finalResult()
    const cooperatorsEmailsList = getCooperatorEmails()

    // Construir el payload según la configuración
    const finalReportItem = {
      title: test.value.testTitle,
      creationDate: test.value.creationDate,
      testDescription: pdfConfig.includeDescription
        ? test.value.testDescription
        : null,
      cooperatorsEmail: cooperatorsEmailsList,
      creatorEmail: pdfConfig.anonymizeEvaluators
        ? null
        : test.value.testAdmin?.email || '',
      finalReport: pdfConfig.includeConclusion
        ? test.value.studyConclusion
        : null,
      allOptions: test.value.testOptions,
      allAnswers: pdfConfig.includeIndividualAnswers
        ? processAnswers(answers.value)
        : [],
      taskAnswers: pdfConfig.includeIndividualAnswers
        ? processAnswers(
            Object.values(testAnswerDocument.value?.taskAnswers || {}),
          )
        : [],
      testStructure: test.value.testStructure,
      statisticsByEvaluatorAnswer: pdfConfig.includeGroupedAnswers
        ? heuristicsEvaluator.value
        : null,
      statisticsByHeuristics: pdfConfig.includeStatisticsByHeuristic
        ? heuristicsStatistics.value
        : null,
      generalStatistics: pdfConfig.includeGeneralStatistics
        ? statisticsData.value
        : null,
      statisticsTable: pdfConfig.includeGeneralStatistics
        ? store.state.Answer.evaluatorStatistics
        : null,
      type: testAnswerDocument.value?.type || STUDY_TYPES.HEURISTIC,
      heuristicComments: pdfConfig.includeHeuristicComments
        ? props.heuristicComments
        : {},
      anonymized: pdfConfig.anonymizeEvaluators,
    }

    const payload = {
      payload: finalReportItem,
    }

    const response = await axios.post(
      `${process.env.VUE_APP_LARAVEL_PDF}/generate-pdf`,
      payload,
      { responseType: 'blob' },
    )

    // Create filename
    const slugify = (text) =>
      text
        ?.toString()
        .toLowerCase()
        .replace(/\s+/g, '_')
        .replace(/[^\w\-]+/g, '')

    const title = slugify(test.value.testTitle || 'report')
    const creationDate = slugify(
      test.value.creationDate || new Date().toISOString(),
    )
    const anonymizedSuffix = pdfConfig.anonymizeEvaluators
      ? t('pages.finalReport.anonymizedFilenameSuffix')
      : ''
    const filename = `final_report_${title}_${creationDate}${anonymizedSuffix}.pdf`

    // Trigger file download
    const blob = new Blob([response.data])
    const url = URL.createObjectURL(blob)
    const link = Object.assign(document.createElement('a'), {
      href: url,
      download: filename,
    })

    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  } catch (error) {
    console.error('PDF export failed:', error)
  } finally {
    isLoading.value = false
  }
}

// ════════════════════════════════════════════════════════════════════════
// SÍNTESIS DE INFORME CON IA (generación en el cliente, jsPDF + Gemini/Ollama)
//
// Todo lo de aquí en adelante es independiente del flujo de arriba
// (submitPdf / backend Laravel): reutiliza los mismos datos ya calculados
// (resultEvaluator, heuristicsEvaluator, heuristicsStatistics, test,
// answers) pero construye su propio objeto de informe y genera el PDF
// directamente en el navegador, con síntesis narrativa opcional mediante
// IA (Gemini primero, Ollama local como respaldo si no hay cuota).
// ════════════════════════════════════════════════════════════════════════

const isPreviewOpen = ref(false)
const previewUrl = ref('')
const previewFileName = ref('informe_heuristica_evaluacion.pdf')
const previewTitle = ref('Vista previa del informe')
const previewStatus = ref('Generando vista previa...')
const previewError = ref('')
const aiSource = ref('')
const cachedAiSections = ref(null)
const cachedAiContent = ref('')
const isPrefetchingAi = ref(false)
const prefetchError = ref('')
const lastCommentsSnapshot = ref('')
const webSearchMessage = ref('')

const detectReportLanguage = (text = '') => {
  const sample = String(text || '').toLowerCase()
  if (!sample) return 'es'

  const catalanPatterns = [
    ' per ',
    ' que ',
    ' amb ',
    ' el ',
    ' la ',
    ' dels ',
    ' les ',
    ' també ',
    ' aquest ',
  ]
  const englishPatterns = [
    ' the ',
    ' and ',
    ' for ',
    ' with ',
    ' this ',
    ' that ',
    ' from ',
    ' have ',
    ' users ',
  ]

  if (catalanPatterns.some((pattern) => sample.includes(pattern))) return 'ca'
  if (englishPatterns.some((pattern) => sample.includes(pattern))) return 'en'
  return 'es'
}

const getCurrentAiMetadata = () => {
  const context = getAiContext()
  const source = aiSource.value || context.provider || ''
  const language = context.language || 'es'
  const webSearch = !!context.webSearch

  return { source, language, webSearch }
}

const aiSourceLabel = computed(() => {
  const context = getCurrentAiMetadata()
  const labels = {
    gemini: 'Gemini AI',
    ollama: `Ollama: ${ollamaModelName.value} (local)`,
    fallback: 'Texto de respaldo',
    jina: 'Jina AI',
    tinyfish: 'TinyFish',
    none: 'Sin investigación web',
  }

  const baseLabel =
    labels[context.source] || (context.source ? context.source : '')
  const languageLabel = context.language?.toUpperCase() || 'ES'
  const webLabel = context.webSearch ? 'WebSearch' : 'Sin WebSearch'

  if (!baseLabel) return `${languageLabel} · ${webLabel}`
  return `${baseLabel} · ${languageLabel} · ${webLabel}`
})

function refreshTokenUsage() {
  return {
    jina: getRemaining('jina'),
    gemini: getRemaining('gemini'),
    tinyfish: getRemaining('tinyfish'),
    readability: getRemaining('readability'),
  }
}
const tokenUsage = ref(refreshTokenUsage())

const forceRefreshTokens = () => {
  const fresh = refreshTokenUsage()
  tokenUsage.value = { ...fresh }
}
const geminiHasQuota = computed(() => hasQuota('gemini'))
const ollamaModelName = computed(
  () => process.env.VUE_APP_OLLAMA_MODEL || 'qwen2.5:1.5b',
)
const skipGemini = ref(false)
const usingOllama = computed(
  () =>
    skipGemini.value || !geminiHasQuota.value || aiSource.value === 'ollama',
)

const getCommentsSnapshot = () => JSON.stringify(props.heuristicComments || {})

const prefetchAiSections = async () => {
  if (isPrefetchingAi.value) return

  const currentSnapshot = getCommentsSnapshot()
  if (
    cachedAiSections.value &&
    lastCommentsSnapshot.value === currentSnapshot
  ) {
    return
  }

  isPrefetchingAi.value = true
  prefetchError.value = ''

  const tokenInterval = setInterval(() => {
    forceRefreshTokens()
  }, 1500)

  try {
    const finalReportItem = buildAiReportItem()
    const aiContent = await generateAiFinalReport(finalReportItem)
    const aiSections = parseAiReportSections(aiContent.content)

    cachedAiSections.value = aiSections
    cachedAiContent.value = aiContent
    lastCommentsSnapshot.value = currentSnapshot
  } catch (error) {
    prefetchError.value = error?.message || 'Error al generar texto con IA'
  } finally {
    clearInterval(tokenInterval)
    isPrefetchingAi.value = false
    forceRefreshTokens()
  }
}

const evaluatorPercentages = computed(() => {
  const resultItems = resultEvaluator.value || []
  const cooperators = test.value?.cooperators || []
  const matchedCoopIndices = new Set()
  const evaluatorCooperatorMap = new Map()

  resultItems.forEach((item, index) => {
    const coopIndex = cooperators.findIndex(
      (c) =>
        c?.userDocId === item?.userDocId ||
        c?.uid === item?.userDocId ||
        c?.id === item?.userDocId,
    )
    if (coopIndex >= 0 && !matchedCoopIndices.has(coopIndex)) {
      matchedCoopIndices.add(coopIndex)
      evaluatorCooperatorMap.set(index, cooperators[coopIndex])
    }
  })

  let nextCoopIndex = 0
  resultItems.forEach((item, index) => {
    if (evaluatorCooperatorMap.has(index)) return
    while (
      nextCoopIndex < cooperators.length &&
      matchedCoopIndices.has(nextCoopIndex)
    ) {
      nextCoopIndex++
    }
    const coop =
      nextCoopIndex < cooperators.length ? cooperators[nextCoopIndex] : null
    if (coop) {
      matchedCoopIndices.add(nextCoopIndex)
      evaluatorCooperatorMap.set(index, coop)
      nextCoopIndex++
    }
  })

  const items = resultItems.map((item, index) => {
    const percentage = Number.parseFloat(item?.result || '0')
    const safePercentage = Number.isFinite(percentage) ? percentage : 0
    const cooperator = evaluatorCooperatorMap.get(index)

    const name =
      cooperator?.fullName ||
      cooperator?.name ||
      cooperator?.displayName ||
      cooperator?.email ||
      item?.userDocId ||
      `Ev${index + 1}`

    return {
      name,
      email: cooperator?.email || item?.email || '',
      percentage: safePercentage.toFixed(2),
      severity: getSeverityLabel(safePercentage),
    }
  })

  const validPercentages = items
    .map((item) => Number.parseFloat(item.percentage))
    .filter((value) => Number.isFinite(value))
  const globalAverage = validPercentages.length
    ? (
        validPercentages.reduce((sum, value) => sum + value, 0) /
        validPercentages.length
      ).toFixed(2)
    : '0.00'

  return { items, globalAverage }
})

const timeByHeuristics = computed(() => {
  const table = {
    header: [{ title: 'HEURISTICS', align: 'start', value: 'heuristic' }],
    items: [],
  }

  if (!Array.isArray(resultEvaluator.value) || !resultEvaluator.value.length) {
    return table
  }

  const rowsByHeuristic = {}
  const timesByHeuristic = {}

  resultEvaluator.value.forEach((evaluator, evaluatorPosition) => {
    const evaluatorKey = `Ev${evaluatorPosition + 1}`
    table.header.push({
      title: `Evaluator ${evaluatorPosition + 1}`,
      value: evaluatorKey,
      align: 'center',
    })

    if (!Array.isArray(evaluator.heuristics)) return

    evaluator.heuristics.forEach((heuristic) => {
      const heuristicId = heuristic.id
      const timeMs = Number(heuristic.timeSpentMs || 0)

      if (!rowsByHeuristic[heuristicId]) {
        rowsByHeuristic[heuristicId] = { heuristic: heuristicId }
        timesByHeuristic[heuristicId] = []
      }

      rowsByHeuristic[heuristicId][evaluatorKey] = formatTimeSpentFromMs(timeMs)
      timesByHeuristic[heuristicId].push(timeMs)
    })
  })

  table.header.push({
    title: 'Total time',
    value: 'totalTime',
    align: 'center',
  })
  table.header.push({
    title: 'Average time per evaluator',
    value: 'averageTime',
    align: 'center',
  })

  table.items = Object.values(rowsByHeuristic).map((row) => {
    const times = timesByHeuristic[row.heuristic] || []
    const totalMs = times.reduce((acc, value) => acc + value, 0)
    const averageMs = times.length ? totalMs / times.length : 0

    return {
      ...row,
      totalTime: formatTimeSpentFromMs(totalMs),
      averageTime: formatTimeSpentFromMs(averageMs),
      timeSd: formatTimeSpentFromMs(
        times.length ? standardDeviation(times) : 0,
      ),
    }
  })

  return table
})

const getAiCooperatorEmails = () => {
  const cooperators = test.value.cooperators || []
  if (pdfConfig.anonymizeEvaluators) return []
  return cooperators.filter((coop) => coop?.email).map((coop) => coop.email)
}

const getTestUrl = () =>
  test.value?.websiteUrl ||
  test.value?.siteURL ||
  test.value?.url ||
  test.value?.testUrl ||
  ''

const processAiAnswers = (answersArray) => {
  if (!pdfConfig.anonymizeEvaluators) return answersArray
  return answersArray.map((answer, index) => ({
    ...answer,
    evaluatorName: `Evaluador ${index + 1}`,
    evaluatorEmail: null,
  }))
}

/**
 * Construye el objeto de datos para el pipeline de IA/PDF cliente. Reutiliza
 * los mismos cálculos ya hechos arriba (resultEvaluator, heuristicsEvaluator,
 * heuristicsStatistics) pero con la forma de datos que espera
 * pdfGenerator.js / aiReportPrompt.js (distinta de la que espera el backend
 * Laravel de submitPdf).
 */
const buildAiReportItem = () => {
  statisticsData.value = finalResult(resultEvaluator.value)
  const heuristicRankingItems = [...(heuristicsStatistics.value?.items || [])]
    .map((item) => ({
      ...item,
      percentage: Number.parseFloat(item.percentage || '0'),
    }))
    .sort((left, right) => left.percentage - right.percentage)
    .map((item, index) => ({
      position: index + 1,
      name: item.name,
      percentage: item.percentage,
      severity: getSeverityLabel(item.percentage),
    }))

  const testTitle = test.value.testTitle || test.value.title || ''
  const testDescription =
    test.value.testDescription || test.value.description || ''

  return {
    testTitle,
    title: testTitle,
    testUrl: getTestUrl(),
    creationDate: test.value.creationDate,
    testDescription,
    cooperatorsEmail: getAiCooperatorEmails(),
    creatorEmail: pdfConfig.anonymizeEvaluators
      ? null
      : test.value.testAdmin?.email || '',
    finalReport: test.value.studyConclusion || '',
    studyConclusion: test.value.studyConclusion || '',
    allOptions: test.value.testOptions,
    allAnswers: processAiAnswers(answers.value),
    finalResult: statisticsData.value,
    finalResultData: statisticsData.value,
    taskAnswers: processAiAnswers(
      Object.values(testAnswerDocument.value?.taskAnswers || {}),
    ),
    testStructure: test.value.testStructure,
    statisticsByEvaluatorAnswer: heuristicsEvaluator.value,
    heuristicsEvaluator: heuristicsEvaluator.value,
    statisticsByHeuristics: heuristicsStatistics.value,
    heuristicsStatistics: heuristicsStatistics.value,
    timeByHeuristics: timeByHeuristics.value,
    generalStatistics: statisticsData.value,
    statisticsTable: store.state.Answer.evaluatorStatistics,
    evaluatorTimeItems: store.state.Answer.evaluatorStatistics?.items || [],
    type: testAnswerDocument.value?.type || STUDY_TYPES.HEURISTIC,
    heuristicComments: props.heuristicComments,
    evaluatorPercentages: evaluatorPercentages.value,
    heuristicRanking: { items: heuristicRankingItems },
    participants: getAiCooperatorEmails().map((email) => ({ email })),
    anonymized: pdfConfig.anonymizeEvaluators,
  }
}

const generateAiFinalReport = async (finalReportItem) => {
  const tokenInterval = setInterval(() => {
    forceRefreshTokens()
  }, 1500)

  try {
    const result = await generateAiReportWithFallback(finalReportItem, {
      skipGemini: false,
    })

    const content = String(result?.content || '').trim()
    const webResearch =
      typeof result === 'string' ? '' : result.webResearch || ''
    const source = typeof result === 'string' ? '' : result.source || ''

    webSearchMessage.value =
      typeof result === 'string' ? '' : result.message || ''
    aiSource.value =
      source || (typeof result !== 'string' ? result.source || '' : '')

    const reportLanguage = detectReportLanguage(
      finalReportItem?.testDescription ||
        finalReportItem?.title ||
        (props.heuristicComments ? JSON.stringify(props.heuristicComments) : ''),
    )
    setAiContext({
      provider: aiSource.value || 'gemini',
      language: reportLanguage,
      webSearch: Boolean(webResearch),
    })

    forceRefreshTokens()

    if (webResearch) {
      finalReportItem.webResearch = webResearch
    }

    clearInterval(tokenInterval)
    return {
      content,
      webResearch,
      source: aiSource.value || '',
      sections: result.sections || null,
    }
  } catch (error) {
    clearInterval(tokenInterval)
    aiSource.value = ''
    return { content: '', webResearch: '', source: 'fallback', sections: null }
  }
}

const slugifyAi = (text) =>
  text
    ?.toString()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^\w\-]+/g, '')

const buildPreviewFileName = (suffix = '') => {
  const title = slugifyAi(test.value.testTitle || test.value.title || 'report')
  const creationDate = slugifyAi(
    test.value.creationDate || new Date().toISOString(),
  )
  return `final_report${suffix}_${title}_${creationDate}.pdf`
}

const revokePreviewUrl = () => {
  if (previewUrl.value) {
    URL.revokeObjectURL(previewUrl.value)
    previewUrl.value = ''
  }
}

const startPreview = (title, status) => {
  revokePreviewUrl()
  previewTitle.value = title
  previewStatus.value = status
  previewError.value = ''
  isPreviewOpen.value = true
}

const showPreviewError = (error, fallbackMessage) => {
  previewError.value = error?.message || fallbackMessage
}

const closePreview = () => {
  isPreviewOpen.value = false
  revokePreviewUrl()
}

const downloadPreview = () => {
  if (!previewUrl.value) return
  const link = Object.assign(document.createElement('a'), {
    href: previewUrl.value,
    download: previewFileName.value,
  })
  document.body.appendChild(link)
  link.click()
  link.remove()
}

const openPdfPreview = async (
  finalReportItem,
  suffix = '',
  extraOptions = {},
  generator = generateHeuristicPdf,
) => {
  previewStatus.value = 'Construyendo PDF...'
  const previewResult = await generator(finalReportItem, {
    mode: 'preview',
    ...extraOptions,
  })

  previewUrl.value = previewResult?.url || ''
  previewFileName.value = suffix
    ? buildPreviewFileName(suffix)
    : previewResult?.fileName || buildPreviewFileName()

  if (!previewUrl.value) {
    throw new Error('El generador no ha devuelto una URL de previsualizacion.')
  }
}

const previewPdf = async () => {
  isLoading.value = true
  forceRefreshTokens()

  startPreview('Vista previa del informe sin IA', 'Construyendo PDF...')
  try {
    const reportItem = buildAiReportItem()
    await openPdfPreview(reportItem, '', { showQuickSummary: false })
  } catch (error) {
    showPreviewError(
      error,
      'No se pudo generar la vista previa. Verifica que el test tenga datos de evaluación.',
    )
  } finally {
    isLoading.value = false
    forceRefreshTokens()
  }
}

const previewPdfWithAi = async () => {
  isLoading.value = true
  aiSource.value = ''
  forceRefreshTokens()

  const currentSnapshot = getCommentsSnapshot()
  const useCache =
    cachedAiSections.value && lastCommentsSnapshot.value === currentSnapshot

  startPreview(
    'Vista previa del informe',
    useCache
      ? 'Generando PDF con texto de IA pre-generado...'
      : 'Generando informe con IA...',
  )
  try {
    const finalReportItem = buildAiReportItem()

    let aiSections
    if (useCache) {
      aiSections = cachedAiSections.value
    } else {
      const aiContent = await generateAiFinalReport(finalReportItem)
      aiSections =
        aiContent.sections || parseAiReportSections(aiContent.content)
      cachedAiSections.value = aiSections
      cachedAiContent.value = aiContent
      lastCommentsSnapshot.value = currentSnapshot
    }

    finalReportItem.aiSections = aiSections
    finalReportItem.finalReport = aiSections.conclusion || ''
    finalReportItem.studyConclusion = aiSections.conclusion || ''
    finalReportItem.aiIntroduccion = aiSections.introduccion || ''
    finalReportItem.aiPorcentajes = aiSections.porcentajes || ''
    finalReportItem.aiTiposRespuesta = aiSections.tipos_respuesta || ''
    finalReportItem.aiAnalisisHeuristico = aiSections.analisis_heuristico || ''
    finalReportItem.aiAnalisisHeuristicoBlocks =
      aiSections.analisis_heuristico_blocks || []
    finalReportItem.aiComparativa = aiSections.comparativa || ''
    finalReportItem.aiConclusion = aiSections.conclusion || ''

    const sourceLabel = aiSourceLabel.value
    const hasLabel = sourceLabel && sourceLabel !== 'Sin investigación web'

    previewTitle.value = hasLabel
      ? `Vista previa del informe (${sourceLabel})`
      : aiSource.value
        ? `Vista previa del informe (${aiSource.value})`
        : 'Vista previa del informe (sin IA)'

    await openPdfPreview(
      finalReportItem,
      '_ai',
      { showQuickSummary: false },
      generateHeuristicPdfWithAi,
    )
  } catch (error) {
    previewStatus.value =
      'La IA no está disponible. Generando vista previa con datos del test...'

    try {
      const fallbackItem = buildAiReportItem()
      previewTitle.value = 'Vista previa del informe (sin IA)'
      await openPdfPreview(
        fallbackItem,
        '_ai_fallback',
        { showQuickSummary: false },
        generateHeuristicPdf,
      )
    } catch (fallbackError) {
      showPreviewError(
        fallbackError,
        'No se pudo generar la vista previa. Verifica que el test tenga datos de evaluación.',
      )
    }
  } finally {
    isLoading.value = false
    forceRefreshTokens()
  }
}

onBeforeUnmount(() => {
  revokePreviewUrl()
})

onMounted(() => {
  prefetchAiSections()
})

watch(
  () => props.heuristicComments,
  () => {
    const currentSnapshot = getCommentsSnapshot()
    if (
      cachedAiSections.value &&
      lastCommentsSnapshot.value !== currentSnapshot
    ) {
      cachedAiSections.value = null
      cachedAiContent.value = ''
      prefetchAiSections()
    }
  },
  { deep: true },
)

watch(isPreviewOpen, (value) => {
  if (!value) revokePreviewUrl()
})
</script>

<style scoped>
.v-chip {
  min-width: 50px;
  justify-content: center;
}
</style>
