<template>
  <PageWrapper
    :title="answers.length > 0 ? $t('titles.finalReport') : ''"
    :loading="loading"
    :loading-text="$t('HeuristicsReport.messages.reports_loading')"
    :side-gap="true"
  >
    <!-- Subtitle Slot - only show when answers exist -->
    <template v-if="answers.length > 0" #subtitle>
      <p class="text-body-1 text-grey-darken-1">
        {{ $t('pages.finalReport.subtitle') }}
      </p>
    </template>

    <!-- Show IntroFinalReport when no answers -->
    <IntroFinalReport v-if="answers.length === 0" @go-to-coops="goToCoops" />

    <!-- Show main content when answers exist -->
    <div v-else class="finalReportView">
      <v-container>
        <v-stepper
          :model-value="step"
          style="background-color: #f5f7ff"
          class="final-report-box rounded pt-0 mb-4"
          elevation="0"
        >
          <v-stepper-header style="background-color: #f5f7ff" class="pt-2">
            <v-stepper-item :complete="step > 1" :value="1" color="orange">
              {{ $t('pages.finalReport.steps.reportConclusion') }}
            </v-stepper-item>
            <v-divider />
            <v-stepper-item :complete="step > 2" :value="2" color="orange">
              {{ $t('pages.finalReport.steps.intermediate') }}
            </v-stepper-item>
            <v-divider />
            <v-stepper-item :complete="step > 3" :value="3" color="orange">
              {{ $t('pages.finalReport.steps.generateReport') }}
            </v-stepper-item>
          </v-stepper-header>

          <v-row v-if="step < 3" class="ma-0 px-4" justify="end">
            <v-btn
              variant="text"
              size="small"
              color="blue-grey-darken-2"
              @click="step = 3"
            >
              Saltar al paso 3 (Generar informe)
            </v-btn>
          </v-row>

          <v-stepper-window style="background-color: #f5f7ff" class="mt-0">
            <v-stepper-window-item :value="1" class="align-mid pt-5 min-h-500">
              <div v-if="loading">
                {{ $t('pages.finalReport.savingConclusion') }}
              </div>
              <div v-else class="container">
                <div class="row">
                  <TextControls />
                </div>

                <div class="row">
                  <div class="col">
                    <div id="myTextarea" contenteditable class="form-control" />
                  </div>
                </div>
                <v-row class="ma-0" justify="end">
                  <v-btn
                    class="mt-4"
                    align="right"
                    color="orange"
                    elevation="0"
                    @click="handleNext"
                  >
                    {{ $t('buttons.next') }}
                  </v-btn>
                </v-row>
              </div>
            </v-stepper-window-item>

            <!-- Intermediate step: comments by heuristic -->
            <v-stepper-window-item :value="2" class="align-mid pt-5 min-h-500">
              <div class="container">
                <h3 class="mb-6">
                  {{ $t('pages.finalReport.comments.title') }}
                </h3>
                <div
                  v-for="heuristic in test?.testStructure || []"
                  :key="heuristic.id"
                  class="mb-4"
                >
                  <TextareaForm
                    v-model="heuristicComments[heuristic.id]"
                    :title="heuristic.title || heuristic.name"
                    :subtitle="$t('pages.finalReport.comments.subtitle')"
                  />
                </div>

                <div
                  class="comments-container"
                  style="max-height: 60vh; overflow-y: auto"
                >
                  <v-expansion-panels variant="accordion" multiple>
                    <v-expansion-panel
                      v-for="(heuristic, hIndex) in test?.testStructure || []"
                      :key="heuristic.id"
                      :value="heuristic.id"
                    >
                      <v-expansion-panel-title>
                        <div class="d-flex align-center ga-2">
                          <v-icon
                            :color="
                              getHeuristicCommentCount(heuristic) > 0
                                ? 'success'
                                : 'grey'
                            "
                            size="small"
                          >
                            {{
                              getHeuristicCommentCount(heuristic) > 0
                                ? 'mdi-check-circle'
                                : 'mdi-circle-outline'
                            }}
                          </v-icon>
                          <span class="font-weight-medium">
                            {{ hIndex + 1 }}. {{ heuristic.title || heuristic.name }}
                          </span>
                          <v-chip
                            v-if="getHeuristicCommentCount(heuristic) > 0"
                            size="x-small"
                            color="primary"
                            variant="tonal"
                            class="ml-2"
                          >
                            {{ getHeuristicCommentCount(heuristic) }}/{{
                              (heuristic.questions || []).length
                            }}
                          </v-chip>
                        </div>
                      </v-expansion-panel-title>
                      <v-expansion-panel-text>
                        <div class="d-flex flex-column ga-4 py-2">
                          <div
                            v-for="(question, qIndex) in heuristic.questions || []"
                            :key="question.id"
                            class="question-comment-block"
                          >
                            <p class="text-body-2 font-weight-medium text-grey-darken-3 mb-1">
                              Q{{ qIndex + 1 }} — {{ question.title || question.text }}
                            </p>
                            <TextareaForm
                              v-model="heuristicComments[heuristic.id][question.id]"
                              :title="'Comentario Q' + (qIndex + 1)"
                              :subtitle="'Escribe un comentario para esta pregunta'"
                            />
                          </div>
                        </div>
                      </v-expansion-panel-text>
                    </v-expansion-panel>
                  </v-expansion-panels>
                </div>

                <v-row class="ma-0 mt-6" justify="space-between" align-content="end">
                  <v-btn
                    color="blue-grey-darken-3"
                    elevation="0"
                    @click="step = 1"
                  >
                    {{ $t('buttons.previous') }}
                  </v-btn>
                  <v-btn
                    color="orange"
                    :loading="loading"
                    @click="handleNextFromComments"
                  >
                    {{ $t('buttons.next') }}
                  </v-btn>
                </v-row>
              </div>
            </v-stepper-window-item>

            <v-stepper-window-item :value="3" class="align-mid pt-5 min-h-500">
              <FinalReportSelectionBox
                :heuristic-comments="heuristicComments"
                @return-step="step--"
              />
            </v-stepper-window-item>
          </v-stepper-window>
        </v-stepper>
      </v-container>
    </div>
  </PageWrapper>
</template>

<script setup>
import { ref, computed, onMounted, reactive, watch } from 'vue'
import { useStore } from 'vuex'
import { useRouter } from 'vue-router'
import TextControls from '@/ux/Heuristic/components/final_report/FinalReportControls.vue'
import FinalReportSelectionBox from '@/ux/Heuristic/components/final_report/FinalReportSelectionBox.vue'
import { instantiateStudyByType } from '@/shared/constants/methodDefinitions'
import PageWrapper from '@/shared/views/template/PageWrapper.vue'
import IntroFinalReport from '@/ux/Heuristic/components/IntroFinalReport.vue'
import TextareaForm from '@/shared/components/TextareaForm.vue'
import { calculateTestTotals } from '@/ux/Heuristic/utils/statistics'

const store = useStore()
const router = useRouter()

const step = ref(1)
const subStep = ref(1)
const object = ref({})
let intro = ref(null)

const loading = ref(false)

const test = computed(() => store.getters.test)

// Comentarios por heurística, uno por pregunta: heuristicComments[heuristicId][questionId]
const heuristicComments = reactive({})

// Convierte un comentario guardado a texto plano/HTML seguro para el editor.
// Datos antiguos de Firestore pueden venir como Delta de Quill ({ ops: [...] })
// en vez de un string; si se pasa tal cual al quill-editor, este revienta
// (p. ej. "delta.slice is not a function").
const normalizeComment = (raw) => {
  if (typeof raw === 'string') return raw
  if (raw && Array.isArray(raw.ops)) {
    return raw.ops
      .map((op) => (typeof op.insert === 'string' ? op.insert : ''))
      .join('')
  }
  return ''
}

// Contador de comentarios completados (total de preguntas con comentario)
const commentsCount = computed(() => {
  let count = 0
  for (const heuComments of Object.values(heuristicComments)) {
    if (heuComments && typeof heuComments === 'object') {
      for (const text of Object.values(heuComments)) {
        if (text && text.trim().length > 0) count++
      }
    }
  }
  return count
})

// Total de preguntas del test
const totalQuestions = computed(() =>
  calculateTestTotals(test.value?.testStructure || []),
)

const getHeuristicCommentCount = (heuristic) => {
  const heuComments = heuristicComments[heuristic.id]
  if (!heuComments || typeof heuComments !== 'object') return 0
  return Object.values(heuComments).filter((t) => t && t.trim().length > 0)
    .length
}

// Cargar comentarios existentes del test
watch(
  () => test.value,
  (testValue) => {
    if (!testValue?.heuristicComments) return
    Object.entries(testValue.heuristicComments).forEach(([heuId, raw]) => {
      if (!heuristicComments[heuId]) heuristicComments[heuId] = {}
      // Formato antiguo: un Delta de Quill o un string suelto por heurística
      // (previo al modelo actual, un comentario por pregunta). No hay un
      // question.id al que asociarlo, así que no se puede migrar 1:1; se
      // descarta en vez de arriesgarse a corromper el objeto por pregunta.
      if (typeof raw === 'string' || (raw && Array.isArray(raw.ops))) return
      if (raw && typeof raw === 'object') {
        Object.entries(raw).forEach(([qId, text]) => {
          heuristicComments[heuId][qId] = normalizeComment(text)
        })
      }
    })
  },
  { immediate: true },
)

// Inicializar campos vacíos para nuevas heurísticas/preguntas
watch(
  () => test.value?.testStructure,
  (structure) => {
    if (!Array.isArray(structure)) return
    structure.forEach((heuristic) => {
      if (!heuristicComments[heuristic.id]) {
        heuristicComments[heuristic.id] = {}
      }
      ;(heuristic.questions || []).forEach((question) => {
        if (!(question.id in heuristicComments[heuristic.id])) {
          heuristicComments[heuristic.id][question.id] = ''
        }
      })
    })
  },
  { immediate: true },
)

const testAnswerDocument = computed(() => store.getters.testAnswerDocument)

const answers = computed(() => {
  if (testAnswerDocument.value && testAnswerDocument.value.heuristicAnswers) {
    return Object.values(testAnswerDocument.value.heuristicAnswers)
  }
  return []
})

const setInnerHtml = () => {
  const textarea = document.getElementById('myTextarea')
  if (textarea) {
    textarea.innerHTML = test.value.studyConclusion || ''
  }
}

const update = async () => {
  const contenteditable = document.getElementById('myTextarea')
  const text = contenteditable.innerHTML

  object.value.studyConclusion = text
  const rawData = { ...test.value, ...object.value }
  const updatedTest = instantiateStudyByType(rawData.testType, rawData)
  await store.dispatch('updateStudy', updatedTest)
  await store.dispatch('getStudy', { id: test.value.id })
}

const handleNext = async () => {
  loading.value = true
  await update()
  loading.value = false
  step.value++
}

const saveHeuristicComments = async () => {
  loading.value = true
  object.value.heuristicComments = { ...heuristicComments }
  const rawData = { ...test.value, ...object.value }
  const updatedTest = instantiateStudyByType(rawData.testType, rawData)
  await store.dispatch('updateStudy', updatedTest)
  await store.dispatch('getStudy', { id: test.value.id })
  loading.value = false
}

const handleNextFromComments = async () => {
  await saveHeuristicComments()
  step.value++
}

const goToCoops = () => {
  if (test.value?.id) {
    router.push(`/heuristic/cooperators/${test.value.id}`)
  }
}

onMounted(() => {
  setInnerHtml()
})
</script>

<style scoped>
.form-control {
  background-color: white;
  box-shadow:
    0px 0px 0px 0px rgba(0, 0, 0, 0.2),
    0px 0px 0px 0px rgba(0, 0, 0, 0.14),
    0px 0px 0px 0px rgba(0, 0, 0, 0.12) !important;
  width: 100%;
  height: 55vh;
  resize: none;
  padding: 20px;
  border-radius: 12px;
  overflow: auto;
  font-size: small;
}
</style>
