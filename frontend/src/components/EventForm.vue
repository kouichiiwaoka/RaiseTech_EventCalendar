<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { useEscape } from '@/composables/useEscape'
import { ApiError, createEvent, updateEvent, type CalendarEvent, type Category } from '@/lib/api'
import { displayColor } from '@/lib/categoryColor'
import { weekdayLabel } from '@/lib/date'
import {
  changeAllDay,
  changeStart,
  firstErrorField,
  invalidWhenParts,
  needsDiscardConfirm,
  startWeekday,
  toEventInput,
  toOccurrenceInput,
  validateForm,
  WEEKDAY_CODES,
  type EditTarget,
  type EventForm,
  type FormErrors,
  type RepeatType,
} from '@/lib/eventForm'

// 予定の追加・編集モーダル（画面設計書 第6章 MDL-02）。edit が無ければ追加
const props = defineProps<{
  initial: EventForm
  categories: Category[]
  now: () => Date
  edit?: EditTarget
}>()
const emit = defineEmits<{ close: []; saved: [event: CalendarEvent] }>()

// 入力内容はこの部品だけが持つ。定期更新で予定やカテゴリの一覧が変わっても変えない（機能仕様書 第2.5節）
const form = ref<EventForm>({ ...props.initial, weekdays: [...props.initial.weekdays] })
const errors = ref<FormErrors>({})
const saveFailed = ref(false)
const saving = ref(false)

const SAVE_FAILED_MESSAGE = '保存できませんでした。時間をおいて再度保存してください。'
const DELETED_MESSAGE = 'この予定は削除されたため保存できません。'
const failureMessage = ref(SAVE_FAILED_MESSAGE)
/** 「この予定のみ」の編集では、繰り返し・曜日・終了条件の欄を表示しない（画面設計書 第6.1節） */
const showRepeat = computed(() => props.edit?.scope !== 'occurrence')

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

/** 保存の送信先（追加・単発や「すべての予定」の変更・「この予定のみ」の変更） */
function send(): Promise<CalendarEvent> {
  const edit = props.edit
  if (!edit) return createEvent(toEventInput(form.value))
  if (edit.scope === 'occurrence') return updateEvent(edit.event.id, toOccurrenceInput(form.value), edit.event.originalStart)
  return updateEvent(edit.event.id, toEventInput(form.value))
}

// 1回分の変更の破棄の確認（MDL-04）。件数はAPIで分からないため示さない
const DISCARD_MESSAGE =
  '繰り返しの設定・開始日時・終日の有無を変更すると、この繰り返しで個別に変更・削除した回がある場合、その内容が元に戻ります。ゴミ箱にあるこの繰り返しの回も復元できなくなります。保存しますか？'
const confirmingDiscard = ref(false)
/** 確認を開いたとき「キャンセル」へ入力位置を置く */
const vFocus = { mounted: (el: HTMLElement) => el.focus() }
const saveButton = ref<HTMLButtonElement | null>(null)
async function cancelDiscard() {
  confirmingDiscard.value = false
  await nextTick()
  saveButton.value?.focus()
}
function confirmDiscard() {
  confirmingDiscard.value = false
  void submit()
}

async function save() {
  if (saving.value || confirmingDiscard.value) return
  saveFailed.value = false
  failureMessage.value = SAVE_FAILED_MESSAGE
  const found = validateForm(form.value)
  setErrors(found)
  if (Object.keys(found).length > 0) {
    await focusField(firstErrorField(found))
    return
  }
  if (props.edit?.scope === 'all' && needsDiscardConfirm(props.edit.event, form.value)) {
    confirmingDiscard.value = true
    return
  }
  await submit()
}

async function submit() {
  if (saving.value) return
  saving.value = true
  let failure: unknown = null
  try {
    const saved = await send()
    emit('saved', saved)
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
    const hidden = Object.keys(e.fields).some((k) => !shownFields.value.has(k))
    if (hidden) saveFailed.value = true
    await focusField(firstErrorField(e.fields))
    if (hidden) await focusSaveIfLost()
  } else {
    // 編集中に予定（回）が削除された場合は、再度保存しても成功しないため別の文言にする
    if (props.edit && e instanceof ApiError && e.status === 404) failureMessage.value = DELETED_MESSAGE
    saveFailed.value = true
    await focusSaveIfLost()
  }
}

/** MDL-04 の「保存する」が消えて入力位置を失った場合は「保存」へ置く */
async function focusSaveIfLost() {
  await nextTick()
  if (!dialog.value?.contains(document.activeElement)) saveButton.value?.focus()
}

/** 欄の下に表示する誤りの項目（これ以外の誤りは上部の失敗表示で伝える）。「この予定のみ」では繰り返しの欄を出さない */
const REPEAT_FIELDS = ['repeat', 'repeat.type', 'repeat.weekdays', 'repeat.endType', 'repeat.until', 'repeat.count']
const shownFields = computed(
  () => new Set(['title', 'start', 'end', 'categoryId', 'description', ...(showRepeat.value ? REPEAT_FIELDS : [])]),
)
const repeatError = computed(() => errors.value['repeat'] ?? errors.value['repeat.type'])

// MDL-04 を開いている間の Esc は MDL-04 のキャンセル（編集モーダルは閉じない）
useEscape(() => (confirmingDiscard.value ? void cancelDiscard() : close()))
/** 保存中は閉じない（閉じても送信は止まらず、保存の結果を画面へ反映できないため） */
function close() {
  if (!saving.value) emit('close')
}
onMounted(() => {
  dialog.value?.querySelector<HTMLElement>('[data-field="title"]')?.focus()
})
</script>

<template>
  <!-- 入力途中の内容を誤って失わないよう、外側を選んでも閉じない -->
  <div class="overlay">
    <div
      ref="dialog"
      class="dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="event-form-title"
      :inert="confirmingDiscard || undefined"
    >
      <div class="title-row">
        <h2 id="event-form-title">{{ edit ? '予定を編集' : '予定を追加' }}</h2>
        <button type="button" class="close" aria-label="閉じる" :disabled="saving" @click="close">×</button>
      </div>
      <p v-if="!showRepeat" class="note">この回の予定だけを変更します</p>
      <p v-if="saveFailed" class="save-failed" role="alert">{{ failureMessage }}</p>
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

        <div v-if="showRepeat" class="field">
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

        <div v-if="showRepeat && form.repeatType === 'weekly'" class="field">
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

        <div v-if="showRepeat && form.repeatType !== 'none'" class="field">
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
          <button ref="saveButton" type="submit" class="primary" :disabled="saving">{{ saving ? '保存中…' : '保存' }}</button>
        </div>
      </form>
    </div>
    <!-- 1回分の変更の破棄の確認（画面設計書 第7.2節 MDL-04）。編集モーダルの上に重ねる -->
    <div v-if="confirmingDiscard" class="overlay confirm-overlay">
      <div class="dialog confirm" role="alertdialog" aria-modal="true" aria-labelledby="discard-title" aria-describedby="discard-text">
        <h2 id="discard-title">予定の保存</h2>
        <p id="discard-text">{{ DISCARD_MESSAGE }}</p>
        <div class="actions">
          <button v-focus type="button" @click="cancelDiscard">キャンセル</button>
          <button type="button" class="primary" @click="confirmDiscard">保存する</button>
        </div>
      </div>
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
.note {
  margin: 8px 0 0;
  color: #616161;
}
.confirm-overlay {
  z-index: 20;
}
.confirm {
  width: min(400px, calc(100vw - 32px));
}
.confirm h2 {
  font-size: 1.1rem;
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
