<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import CalendarHeader from '@/components/CalendarHeader.vue'
import CategoryManager from '@/components/CategoryManager.vue'
import DeleteEventDialog from '@/components/DeleteEventDialog.vue'
import EventDetail from '@/components/EventDetail.vue'
import EventForm from '@/components/EventForm.vue'
import MonthGrid from '@/components/MonthGrid.vue'
import RepeatScopeDialog from '@/components/RepeatScopeDialog.vue'
import TimeGrid from '@/components/TimeGrid.vue'
import TrashManager from '@/components/TrashManager.vue'
import { useCalendarView } from '@/composables/useCalendarView'
import { useEventDetail } from '@/composables/useEventDetail'
import { useEvents } from '@/composables/useEvents'
import type { CalendarEvent, Category } from '@/lib/api'
import { displayColor } from '@/lib/categoryColor'
import { addDays, diffDays, toIsoDate, visibleRange, type CalendarDate } from '@/lib/date'
import { eventSpan } from '@/lib/eventLayout'
import {
  allDayFormOn,
  eventToForm,
  formAtMinute,
  formOnDate,
  newEventForm,
  type EditTarget,
  type EventForm as EventFormValue,
} from '@/lib/eventForm'

const props = defineProps<{ now?: () => Date }>()
const now = props.now ?? (() => new Date())

const { view, baseDate, today, periodLabel, goToday, goPrev, goNext, setView, goToDay } =
  useCalendarView(now)

const range = computed(() => visibleRange(baseDate.value, view.value))
const query = computed(() => ({
  from: toIsoDate(range.value.start),
  to: toIsoDate(range.value.end),
}))
const { events, categories, status, refreshError, fetchCount, reload, retry, reloadAfterSave } =
  useEvents(query)
const detail = useEventDetail(events, fetchCount)

const spans = computed(() => events.value.map(eventSpan))
const days = computed(() => {
  const { start, end } = range.value
  return Array.from({ length: diffDays(start, end) + 1 }, (_, i) => addDays(start, i))
})

const colorByCategory = computed(() => new Map(categories.value.map((c) => [c.id, c.color])))
function colorOf(ev: CalendarEvent) {
  return displayColor(ev.categoryId == null ? null : colorByCategory.value.get(ev.categoryId))
}
function categoryNameOf(ev: CalendarEvent) {
  if (ev.categoryId == null) return null
  return categories.value.find((c) => c.id === ev.categoryId)?.name ?? null
}

// 閉じたら、開く前にフォーカスがあった要素へ戻す（再取得で作り直されて無くなった場合は戻さない）
let returnFocus: HTMLElement | null = null
function openEvent(ev: CalendarEvent) {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  detail.open(ev)
}
async function restoreFocus() {
  const el = returnFocus
  returnFocus = null
  await nextTick()
  if (el?.isConnected) el.focus()
}
async function closeEvent() {
  detail.close()
  await restoreFocus()
}

// 予定の追加・編集モーダル（MDL-02）。開くたびに初期値を求め直す。editTarget があれば編集
const addForm = ref<EventFormValue | null>(null)
const editTarget = ref<EditTarget | null>(null)
function openAddWith(form: EventFormValue) {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  editTarget.value = null
  addForm.value = form
}

// 予定詳細の「編集」（画面設計書 第5章）。繰り返しの回は対象範囲の選択（MDL-03）を挟む。
// 一覧の外から取得した繰り返し予定（originalStart が無い）は「すべての予定」として編集する
// MDL-03 は開いている予定詳細の予定（定期更新で新しい内容になる）を対象にする
const scopeOpen = ref(false)
const detailRef = ref<InstanceType<typeof EventDetail> | null>(null)
function startEdit() {
  const ev = detail.selected.value
  if (!ev) return
  if (ev.originalStart != null) scopeOpen.value = true
  else openEdit({ scope: ev.repeat ? 'all' : 'single', event: ev })
}
async function cancelScope() {
  scopeOpen.value = false
  await nextTick()
  detailRef.value?.focusEdit()
}
function onScopeNext(scope: 'occurrence' | 'all', target: CalendarEvent) {
  scopeOpen.value = false
  openEdit({ scope, event: target })
}
// 予定詳細の「削除」（画面設計書 第7.3節 MDL-05）
// 削除する対象は開いた時点の予定に固定する（確認中に定期更新で詳細の予定が差し替わっても、確認した対象を送る）
const deleteTarget = ref<CalendarEvent | null>(null)
const deleteOpen = computed(() => deleteTarget.value != null)
const deleteDialogRef = ref<InstanceType<typeof DeleteEventDialog> | null>(null)
function startDelete() {
  deleteTarget.value = detail.selected.value
}
async function cancelDelete() {
  deleteTarget.value = null
  await nextTick()
  detailRef.value?.focusDelete()
}
/** 削除に成功したら、MDL-05 と予定詳細を閉じてカレンダーへ反映する */
async function onDeleted() {
  deleteTarget.value = null
  await closeEvent()
  await reloadAfterSave()
}
/** 予定が既に無かった（404）。MDL-05 を閉じて予定詳細の「この予定は削除されました」を見せ、一覧を取り直す */
async function onDeleteMissing() {
  detail.markDeleted()
  await cancelDelete()
  await reloadAfterSave()
}

// MDL-03・MDL-05 の間に予定の削除が分かったら、閉じて予定詳細の「この予定は削除されました」を見せる。
// 削除の送信中は自分の削除による可能性があるため閉じない（結果は送信の応答で扱う）
watch(detail.deleted, (deleted) => {
  if (!deleted) return
  if (scopeOpen.value) void cancelScope()
  if (deleteOpen.value && !deleteDialogRef.value?.isSending()) void cancelDelete()
})
/** 編集モーダルを開き、予定詳細は閉じる。閉じた後は詳細を開く前の要素へ入力位置を戻す（returnFocus は変えない） */
function openEdit(target: EditTarget) {
  detail.close()
  editTarget.value = target
  addForm.value = eventToForm(target.event, target.scope !== 'occurrence')
}
function openAdd() {
  openAddWith(newEventForm(baseDate.value, view.value, now()))
}
// 空いている日付・時間帯を選んだとき（画面設計書 第4.2・4.3節）
const addOnDate = (d: CalendarDate) => openAddWith(formOnDate(d, now()))
const addAtMinute = (d: CalendarDate, minute: number) => openAddWith(formAtMinute(d, minute))
const addAllDay = (d: CalendarDate) => openAddWith(allDayFormOn(d))
async function closeAdd() {
  addForm.value = null
  editTarget.value = null
  await restoreFocus()
}
async function onSaved() {
  await closeAdd()
  await reloadAfterSave()
}

// カテゴリ管理（画面設計書 第8章 MDL-06）。成功したら一覧をその場で置き換え、続けて予定とカテゴリを取り直す
// （カレンダーの色と予定の追加・編集の選択肢は categories から求めるため、ここで反映される）
const categoryOpen = ref(false)
function openCategories() {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  categoryOpen.value = true
}
async function closeCategories() {
  categoryOpen.value = false
  await restoreFocus()
}
function onCategoryAdded(c: Category) {
  categories.value = [...categories.value, c]
  void reloadAfterSave()
}
function onCategoryUpdated(c: Category) {
  categories.value = categories.value.map((x) => (x.id === c.id ? c : x))
  void reloadAfterSave()
}
function onCategoryDeleted(id: number) {
  categories.value = categories.value.filter((x) => x.id !== id)
  // 予定はカテゴリ未設定になる（取り直すまでの間も灰色で表示する）
  events.value = events.value.map((ev) => (ev.categoryId === id ? { ...ev, categoryId: null } : ev))
  void reloadAfterSave()
}

// ゴミ箱（画面設計書 第9章 MDL-08）。復元・対象が無かったときは、カレンダーの予定を取り直す
const trashOpen = ref(false)
function openTrash() {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  trashOpen.value = true
}
async function closeTrash() {
  trashOpen.value = false
  await restoreFocus()
}

const modalOpen = computed(
  () => detail.selected.value != null || addForm.value != null || categoryOpen.value || trashOpen.value,
)
</script>

<template>
  <div class="app">
    <!-- モーダルを開いている間は、背面をクリック・Tabキーで操作できないようにする。false では属性を出さない（inert="false" も有効になるため） -->
    <div class="calendar" :inert="modalOpen || undefined">
      <CalendarHeader
        :view="view"
        :period-label="periodLabel"
        @today="goToday"
        @prev="goPrev"
        @next="goNext"
        :categories-ready="status === 'ready'"
        @change-view="setView"
        @categories="openCategories"
        @trash="openTrash"
        @add="openAdd"
      />
      <div v-if="status === 'ready' && refreshError" class="refresh-error" role="status">
        <span>⚠ 最新の予定を取得できませんでした。表示が最新でない可能性があります。</span>
        <button type="button" @click="retry">再試行</button>
      </div>
      <main class="body">
        <p v-if="status === 'loading'" class="message" role="status">読み込み中</p>
        <div v-else-if="status === 'error'" class="message" role="alert">
          <p>予定を読み込めませんでした</p>
          <button type="button" @click="reload">再読み込み</button>
        </div>
        <MonthGrid
          v-else-if="view === 'month'"
          :year="baseDate.year"
          :month="baseDate.month"
          :today="today"
          :spans="spans"
          :color-of="colorOf"
          @open-day="goToDay"
          @open-event="openEvent"
          @add-on="addOnDate"
        />
        <TimeGrid
          v-else
          :key="view"
          :days="days"
          :spans="spans"
          :color-of="colorOf"
          :now="now"
          :day-links="view === 'week'"
          @open-day="goToDay"
          @open-event="openEvent"
          @add-at="addAtMinute"
          @add-all-day="addAllDay"
        />
      </main>
    </div>
    <EventDetail
      v-if="detail.selected.value"
      :event="detail.selected.value"
      :category-name="categoryNameOf(detail.selected.value)"
      :color="colorOf(detail.selected.value)"
      ref="detailRef"
      :deleted="detail.deleted.value"
      :covered="scopeOpen || deleteOpen"
      @close="closeEvent"
      @edit="startEdit"
      @delete="startDelete"
    />
    <DeleteEventDialog
      v-if="deleteTarget && detail.selected.value"
      ref="deleteDialogRef"
      :event="deleteTarget"
      :already-deleted="detail.deleted.value"
      @cancel="cancelDelete"
      @deleted="onDeleted"
      @missing="onDeleteMissing"
    />
    <RepeatScopeDialog
      v-if="scopeOpen && detail.selected.value"
      :event="detail.selected.value"
      @cancel="cancelScope"
      @next="onScopeNext"
    />
    <CategoryManager
      v-if="categoryOpen"
      :categories="categories"
      @close="closeCategories"
      @added="onCategoryAdded"
      @updated="onCategoryUpdated"
      @deleted="onCategoryDeleted"
      @missing="reloadAfterSave"
    />
    <TrashManager
      v-if="trashOpen"
      :categories="categories"
      :today="today"
      @close="closeTrash"
      @restored="reloadAfterSave"
      @missing="reloadAfterSave"
    />
    <EventForm
      v-if="addForm"
      :initial="addForm"
      :categories="categories"
      :now="now"
      :edit="editTarget ?? undefined"
      @close="closeAdd"
      @saved="onSaved"
    />
  </div>
</template>

<style scoped>
.app {
  height: 100vh;
  font-family: system-ui, sans-serif;
  color: #212121;
}
.calendar {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.body {
  flex: 1;
  min-height: 0;
  overflow: auto;
}
.message {
  padding: 24px;
  color: #616161;
}
.refresh-error {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 16px;
  background: #fff8e1;
  border-bottom: 1px solid #ffe082;
  color: #5d4037;
}
.message p {
  margin: 0 0 8px;
}
.message button,
.refresh-error button {
  padding: 4px 12px;
  border: 1px solid #bbb;
  border-radius: 4px;
  background: #fff;
  cursor: pointer;
}
</style>
