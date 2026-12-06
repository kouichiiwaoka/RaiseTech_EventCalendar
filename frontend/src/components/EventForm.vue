<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { ApiError, createEvent, type CalendarEvent, type Category } from '@/lib/api'
import { displayColor } from '@/lib/categoryColor'
import { weekdayLabel } from '@/lib/date'
import {
  changeAllDay,
  changeStart,
  firstErrorField,
  invalidWhenParts,
  startWeekday,
  toEventInput,
  validateForm,
  WEEKDAY_CODES,
  type EventForm,
  type FormErrors,
  type RepeatType,
} from '@/lib/eventForm'

// 予定の追加モーダル（画面設計書 第6章 MDL-02 の追加の場合）
const props = defineProps<{
  initial: EventForm
  categories: Category[]
  now: () => Date
}>()
const emit = defineEmits<{ close: []; saved: [event: CalendarEvent] }>()

// 入力内容はこの部品だけが持つ。定期更新で予定やカテゴリの一覧が変わっても変えない（機能仕様書 第2.5節）
const form = ref<EventForm>({ ...props.initial, weekdays: [...props.initial.weekdays] })
const errors = ref<FormErrors>({})
const saveFailed = ref(false)
const saving = ref(false)

const SAVE_FAILED_MESSAGE = '保存できませんでした。時間をおいて再度保存してください。'

const repeatTypes: { value: RepeatType; label: string }[] = [
  { value: 'none', label: 'なし' },
  { value: 'daily', label: '毎日' },
  { value: 'weekly', label: '毎週' },
  { value: 'monthly', label: '毎月' },
  { value: 'yearly', label: '毎年' },
]

const lockedWeekday = computed(() => startWeekday(form.value))
const selectedCategory = computed(() => props.categories.find((c) => c.id === form.value.categoryId) ?? null)
const categoryMissing = computed(() => form.value.categoryId != null && selectedCategory.value == null)
const categoryColor = computed(() => displayColor(selectedCategory.value?.color))

function onStartDate(e: Event) {
  form.value = changeStart(form.value, (e.target as HTMLInputElement).value, form.value.startTime)
}
function onStartTime(e: Event) {
  form.value = changeStart(form.value, form.value.startDate, (e.target as HTMLInputElement).value)
}
function onAllDay(e: Event) {
  form.value = changeAllDay(form.value, (e.target as HTMLInputElement).checked, props.now())
}
function onCategory(e: Event) {
  const v = (e.target as HTMLSelectElement).value
  form.value.categoryId = v === '' ? null : Number(v)
}
function toggleWeekday(code: string, checked: boolean) {
  const set = new Set(form.value.weekdays)
  if (checked) set.add(code)
  else set.delete(code)
  form.value.weekdays = WEEKDAY_CODES.filter((c) => set.has(c))
}

const dialog = ref<HTMLElement | null>(null)
async function focusField(field: string | null) {
  if (!field) return
  await nextTick()
  // サーバーの誤り repeat は繰り返しの選択欄で示す
  const key = field === 'repeat' ? 'repeat.type' : field
  // 誤りを付けた欄のうち、操作できる最初の欄（日付・時刻のうち誤った方、外せない曜日を除く）
  const candidates = dialog.value?.querySelectorAll<HTMLElement>(`[data-field="${key}"]`) ?? []
  const target = [...candidates].find((el) => !(el as HTMLInputElement).disabled && el.getAttribute('aria-invalid') !== 'false')
  ;(target ?? candidates[0])?.focus()
}

/**
 * 開始・終了の誤りを付ける欄（日付・時刻）。誤りの文言と同じく保存した時点で決め、次の保存まで変えない。
 * 時刻欄が消える終日では日付欄に付ける。
 */
const NO_PARTS = { date: false, time: false }
const whenParts = ref({ start: NO_PARTS, end: NO_PARTS })
function setErrors(found: FormErrors) {
  errors.value = found
  whenParts.value = {
    start: found.start ? invalidWhenParts(form.value, 'start') : NO_PARTS,
    end: found.end ? invalidWhenParts(form.value, 'end') : NO_PARTS,
  }
}
const startInvalid = computed(() => ({
  date: whenParts.value.start.date || (form.value.allDay && !!errors.value.start),
  time: whenParts.value.start.time,
}))
const endInvalid = computed(() => ({
  date: whenParts.value.end.date || (form.value.allDay && !!errors.value.end),
  time: whenParts.value.end.time,
}))
const endTypeAria = computed(() => ({
  'aria-invalid': !!errors.value['repeat.endType'],
  'aria-describedby': errorId('repeat.endType', errors.value['repeat.endType']),
}))
/** 誤りの文言の id（表示中だけ） */
function errorId(key: string, shown: unknown): string | undefined {
  return shown ? `ef-${key.replace('.', '-')}-error` : undefined
}

async function save() {
  if (saving.value) return
  saveFailed.value = false
  const found = validateForm(form.value)
  setErrors(found)
  if (Object.keys(found).length > 0) {
    await focusField(firstErrorField(found))
    return
  }
  saving.value = true
  let failure: unknown = null
  try {
    const created = await createEvent(toEventInput(form.value))
    emit('saved', created)
    return
  } catch (e) {
    failure = e
  } finally {
    saving.value = false
  }
  // サーバーが入力の誤りを返した場合は該当する欄に表示する。それ以外は上部に失敗を表示する
  const e = failure
  if (e instanceof ApiError && e.code === 'validation_error' && e.fields && Object.keys(e.fields).length > 0) {
    setErrors(e.fields)
    if (Object.keys(e.fields).some((k) => !shownFields.has(k))) saveFailed.value = true
    await focusField(firstErrorField(e.fields))
  } else {
    saveFailed.value = true
  }
}

/** 欄の下に表示する誤りの項目（これ以外の誤りは上部の失敗表示で伝える） */
const shownFields = new Set([
  'title',
  'start',
  'end',
  'repeat',
  'repeat.type',
  'repeat.weekdays',
  'repeat.endType',
  'repeat.until',
  'repeat.count',
  'categoryId',
  'description',
])
const repeatError = computed(() => errors.value['repeat'] ?? errors.value['repeat.type'])

function onKeydown(e: KeyboardEvent) {
  // 日本語入力の確定・取り消しに使う Esc では閉じない
  if (e.key === 'Escape' && !e.isComposing) close()
}
/** 保存中は閉じない（閉じても送信は止まらず、保存の結果を画面へ反映できないため） */
function close() {
  if (!saving.value) emit('close')
}
onMounted(() => {
  dialog.value?.querySelector<HTMLElement>('[data-field="title"]')?.focus()
  document.addEventListener('keydown', onKeydown)
})
onUnmounted(() => document.removeEventListener('keydown', onKeydown))
</script>

<template>
  <!-- 入力途中の内容を誤って失わないよう、外側を選んでも閉じない -->
  <div class="overlay">
    <div ref="dialog" class="dialog" role="dialog" aria-modal="true" aria-labelledby="event-form-title">
      <div class="title-row">
        <h2 id="event-form-title">予定を追加</h2>
        <button type="button" class="close" aria-label="閉じる" :disabled="saving" @click="close">×</button>
      </div>
      <p v-if="saveFailed" class="save-failed" role="alert">{{ SAVE_FAILED_MESSAGE }}</p>
      <form novalidate @submit.prevent="save">
        <div class="field">
          <label for="ef-title">タイトル<span class="required">*</span></label>
          <div>
            <input
              id="ef-title"
              v-model="form.title"
              data-field="title"
              type="text"
              :aria-invalid="!!errors.title"
              :aria-describedby="errors.title ? 'ef-title-error' : undefined"
            />
            <p v-if="errors.title" id="ef-title-error" class="error">{{ errors.title }}</p>
          </div>
        </div>

        <div class="field">
          <span></span>
          <label class="inline"><input type="checkbox" :checked="form.allDay" @change="onAllDay" /> 終日</label>
        </div>

        <div class="field">
          <span id="ef-start-label">開始<span class="required">*</span></span>
          <div>
            <div class="when" role="group" aria-labelledby="ef-start-label">
              <input
                data-field="start"
                type="date"
                aria-label="開始日"
                :value="form.startDate"
                :aria-invalid="startInvalid.date"
                :aria-describedby="errorId('start', errors.start)"
                @change="onStartDate"
              />
              <input
                v-if="!form.allDay"
                data-field="start"
                type="time"
                step="300"
                aria-label="開始時刻"
                :value="form.startTime"
                :aria-invalid="startInvalid.time"
                :aria-describedby="errorId('start', errors.start)"
                @change="onStartTime"
              />
            </div>
            <p v-if="errors.start" id="ef-start-error" class="error">{{ errors.start }}</p>
          </div>
        </div>

        <div class="field">
          <span id="ef-end-label">終了<span class="required">*</span></span>
          <div>
            <div class="when" role="group" aria-labelledby="ef-end-label">
              <input
                v-model="form.endDate"
                data-field="end"
                type="date"
                aria-label="終了日"
                :aria-invalid="endInvalid.date"
                :aria-describedby="errorId('end', errors.end)"
              />
              <input
                v-if="!form.allDay"
                v-model="form.endTime"
                data-field="end"
                type="time"
                step="300"
                aria-label="終了時刻"
                :aria-invalid="endInvalid.time"
                :aria-describedby="errorId('end', errors.end)"
              />
            </div>
            <p v-if="errors.end" id="ef-end-error" class="error">{{ errors.end }}</p>
          </div>
        </div>

        <div class="field">
          <label for="ef-repeat">繰り返し</label>
          <div>
            <select
              id="ef-repeat"
              v-model="form.repeatType"
              data-field="repeat.type"
              :aria-invalid="!!repeatError"
              :aria-describedby="errorId('repeat', repeatError)"
            >
              <option v-for="r in repeatTypes" :key="r.value" :value="r.value">{{ r.label }}</option>
            </select>
            <p v-if="repeatError" id="ef-repeat-error" class="error">{{ repeatError }}</p>
          </div>
        </div>

        <div v-if="form.repeatType === 'weekly'" class="field">
          <span id="ef-weekdays-label">曜日<span class="required">*</span></span>
          <div>
            <div class="weekdays" role="group" aria-labelledby="ef-weekdays-label">
              <label v-for="(code, i) in WEEKDAY_CODES" :key="code" class="inline">
                <input
                  type="checkbox"
                  data-field="repeat.weekdays"
                  :checked="form.weekdays.includes(code)"
                  :disabled="code === lockedWeekday"
                  :aria-invalid="!!errors['repeat.weekdays']"
                  :aria-describedby="errorId('repeat.weekdays', errors['repeat.weekdays'])"
                  @change="toggleWeekday(code, ($event.target as HTMLInputElement).checked)"
                />{{ weekdayLabel(i) }}
              </label>
            </div>
            <p v-if="errors['repeat.weekdays']" id="ef-repeat-weekdays-error" class="error">
              {{ errors['repeat.weekdays'] }}
            </p>
          </div>
        </div>

        <div v-if="form.repeatType !== 'none'" class="field">
          <span id="ef-end-type-label">終了条件</span>
          <div>
            <div class="end-type" role="radiogroup" aria-labelledby="ef-end-type-label">
              <!-- 終了条件の誤りは各ラジオに付ける（グループに付けると内側の終了日・回数の欄にも読まれるため） -->
              <label class="inline">
                <input v-model="form.endType" v-bind="endTypeAria" data-field="repeat.endType" type="radio" value="none" />
                なし
              </label>
              <label class="inline">
                <input v-model="form.endType" v-bind="endTypeAria" data-field="repeat.endType" type="radio" value="until" />
                終了日
              </label>
              <input
                v-model="form.until"
                data-field="repeat.until"
                type="date"
                aria-label="繰り返しの終了日"
                :disabled="form.endType !== 'until'"
                :aria-invalid="!!errors['repeat.until']"
                :aria-describedby="errorId('repeat.until', errors['repeat.until'])"
              />
              <label class="inline">
                <input v-model="form.endType" v-bind="endTypeAria" data-field="repeat.endType" type="radio" value="count" />
                回数
              </label>
              <input
                v-model="form.count"
                data-field="repeat.count"
                class="count"
                type="number"
                min="1"
                max="999"
                aria-label="繰り返しの回数"
                :disabled="form.endType !== 'count'"
                :aria-invalid="!!errors['repeat.count']"
                :aria-describedby="errorId('repeat.count', errors['repeat.count'])"
              />回
            </div>
            <p v-if="errors['repeat.endType']" id="ef-repeat-endType-error" class="error">
              {{ errors['repeat.endType'] }}
            </p>
            <p v-if="errors['repeat.until']" id="ef-repeat-until-error" class="error">{{ errors['repeat.until'] }}</p>
            <p v-if="errors['repeat.count']" id="ef-repeat-count-error" class="error">{{ errors['repeat.count'] }}</p>
          </div>
        </div>

        <div class="field">
          <label for="ef-category">カテゴリ</label>
          <div>
            <div class="category">
              <span class="mark" :style="{ background: categoryColor }" aria-hidden="true"></span>
              <select
                id="ef-category"
                data-field="categoryId"
                :value="form.categoryId ?? ''"
                :aria-invalid="!!errors.categoryId"
                :aria-describedby="errorId('categoryId', errors.categoryId)"
                @change="onCategory"
              >
                <option value="">カテゴリ未設定</option>
                <option v-for="c in categories" :key="c.id" :value="c.id">{{ c.name }}</option>
                <option v-if="categoryMissing" :value="form.categoryId ?? ''">（削除されたカテゴリ）</option>
              </select>
            </div>
            <p v-if="errors.categoryId" id="ef-categoryId-error" class="error">{{ errors.categoryId }}</p>
          </div>
        </div>

        <div class="field">
          <label for="ef-description">説明</label>
          <div>
            <textarea
              id="ef-description"
              v-model="form.description"
              data-field="description"
              rows="3"
              :aria-invalid="!!errors.description"
              :aria-describedby="errorId('description', errors.description)"
            ></textarea>
            <p v-if="errors.description" id="ef-description-error" class="error">{{ errors.description }}</p>
          </div>
        </div>

        <div class="actions">
          <button type="button" :disabled="saving" @click="close">キャンセル</button>
          <button type="submit" class="primary" :disabled="saving">{{ saving ? '保存中…' : '保存' }}</button>
        </div>
      </form>
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(0 0 0 / 0.3);
}
.dialog {
  width: min(560px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  overflow: auto;
  padding: 16px 20px;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 4px 16px rgb(0 0 0 / 0.2);
}
.title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
h2 {
  margin: 0;
  font-size: 1.25rem;
}
.close {
  border: none;
  background: none;
  font-size: 1.25rem;
  cursor: pointer;
}
.save-failed {
  margin: 8px 0 0;
  padding: 8px 12px;
  border: 1px solid #ef9a9a;
  border-radius: 4px;
  background: #ffebee;
  color: #b71c1c;
}
.field {
  display: grid;
  grid-template-columns: 88px 1fr;
  gap: 8px;
  align-items: start;
  margin-top: 12px;
}
.field > label,
.field > span {
  padding-top: 4px;
}
.required {
  color: #c62828;
}
input[type='text'],
textarea {
  width: 100%;
  box-sizing: border-box;
}
.when,
.weekdays,
.end-type,
.category {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.inline {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.count {
  width: 4.5em;
}
.mark {
  display: inline-block;
  width: 12px;
  height: 12px;
  border-radius: 2px;
}
.error {
  margin: 4px 0 0;
  color: #c62828;
  font-size: 0.875rem;
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}
.actions button {
  padding: 4px 16px;
  border: 1px solid #bbb;
  border-radius: 4px;
  background: #fff;
  cursor: pointer;
}
.actions .primary {
  border-color: #1565c0;
  background: #1565c0;
  color: #fff;
}
.actions .primary:disabled {
  opacity: 0.6;
  cursor: default;
}
</style>
