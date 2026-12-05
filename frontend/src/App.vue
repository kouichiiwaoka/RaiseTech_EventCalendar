<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import CalendarHeader from '@/components/CalendarHeader.vue'
import EventDetail from '@/components/EventDetail.vue'
import EventForm from '@/components/EventForm.vue'
import MonthGrid from '@/components/MonthGrid.vue'
import TimeGrid from '@/components/TimeGrid.vue'
import { useCalendarView } from '@/composables/useCalendarView'
import { useEventDetail } from '@/composables/useEventDetail'
import { useEvents } from '@/composables/useEvents'
import type { CalendarEvent } from '@/lib/api'
import { displayColor } from '@/lib/categoryColor'
import { addDays, diffDays, toIsoDate, visibleRange, type CalendarDate } from '@/lib/date'
import { eventSpan } from '@/lib/eventLayout'
import {
  allDayFormOn,
  formAtMinute,
  formOnDate,
  newEventForm,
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

// 予定の追加モーダル（MDL-02）。開くたびに初期値を求め直す
const addForm = ref<EventFormValue | null>(null)
function openAddWith(form: EventFormValue) {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  addForm.value = form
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
  await restoreFocus()
}
async function onSaved() {
  await closeAdd()
  await reloadAfterSave()
}

const modalOpen = computed(() => detail.selected.value != null || addForm.value != null)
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
        @change-view="setView"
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
      :deleted="detail.deleted.value"
      @close="closeEvent"
    />
    <EventForm
      v-if="addForm"
      :initial="addForm"
      :categories="categories"
      :now="now"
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
