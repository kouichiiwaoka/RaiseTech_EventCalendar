<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { CalendarEvent } from '@/lib/api'
import {
  dayOfWeek,
  isSameDate,
  minutesInTokyo,
  todayInTokyo,
  weekdayLabel,
  type CalendarDate,
} from '@/lib/date'
import { eventButtonLabel } from '@/lib/eventDetail'
import { allDayBars, formatMinute, timedBlocks, type EventSpan } from '@/lib/eventLayout'

/** 1時間あたりの高さ（px） */
const HOUR_HEIGHT = 48
const SCROLL_TO_HOUR = 8

const props = defineProps<{
  days: CalendarDate[]
  spans: EventSpan[]
  colorOf: (ev: CalendarEvent) => string
  now: () => Date
  /** 列の見出しの日付から日表示へ移れるか（週表示のみ） */
  dayLinks: boolean
}>()
const emit = defineEmits<{
  openDay: [date: CalendarDate]
  openEvent: [event: CalendarEvent]
  addAt: [date: CalendarDate, minute: number]
  addAllDay: [date: CalendarDate]
}>()

// 時間軸の空いている時間帯（予定の枠以外）を選んだら、列の上端からの位置を分にして追加を開く（画面設計書 第4.3節）。
// 列はスクロール領域の中にあるため、上端の位置にスクロール量が反映される
function onColumnClick(e: MouseEvent, date: CalendarDate) {
  if ((e.target as Element).closest('button')) return
  const top = (e.currentTarget as HTMLElement).getBoundingClientRect().top
  emit('addAt', date, ((e.clientY - top) / HOUR_HEIGHT) * 60)
}

// 現在時刻の線。1分ごとに位置を更新し、日付が変われば線を出す列も変わる
const current = ref(props.now())
let timer: ReturnType<typeof setInterval> | undefined
const scroller = ref<HTMLElement | null>(null)

onMounted(() => {
  timer = setInterval(() => (current.value = props.now()), 60_000)
  if (scroller.value) scroller.value.scrollTop = SCROLL_TO_HOUR * HOUR_HEIGHT
})
onUnmounted(() => clearInterval(timer))

const today = computed(() => todayInTokyo(current.value))
const nowTop = computed(() => (minutesInTokyo(current.value) / 60) * HOUR_HEIGHT)

const allDay = computed(() => allDayBars(props.spans, props.days))
const columns = computed(() =>
  props.days.map((date) => ({
    date,
    isToday: isSameDate(date, today.value),
    blocks: timedBlocks(props.spans, date),
  })),
)
const hours = Array.from({ length: 24 }, (_, h) => h)

const gridColumns = computed(() => `56px repeat(${props.days.length}, 1fr)`)

function dateKey(d: CalendarDate) {
  return `${d.year}-${d.month}-${d.day}`
}
</script>

<template>
  <div class="time-grid" :style="{ '--columns': gridColumns, '--hour': `${HOUR_HEIGHT}px` }">
    <div class="row head">
      <div></div>
      <div
        v-for="c in columns"
        :key="dateKey(c.date)"
        class="col-head"
        :class="{ today: c.isToday }"
        :data-date="dateKey(c.date)"
      >
        <button
          v-if="dayLinks"
          type="button"
          class="date-link"
          :aria-label="`${c.date.month}月${c.date.day}日の日表示`"
          @click="emit('openDay', c.date)"
        >
          {{ c.date.day }}（{{ weekdayLabel(dayOfWeek(c.date)) }}）
        </button>
        <span v-else>{{ c.date.day }}（{{ weekdayLabel(dayOfWeek(c.date)) }}）</span>
      </div>
    </div>

    <div class="row all-day">
      <div class="label">終日</div>
      <div
        class="all-day-area"
        :style="{
          gridTemplateColumns: `repeat(${days.length}, 1fr)`,
          gridTemplateRows: `repeat(${Math.max(1, allDay.laneCount)}, 22px)`,
        }"
      >
        <!-- 終日欄の各日の空き部分。帯より先に置き、帯の下に重ねる -->
        <div
          v-for="(d, i) in days"
          :key="`cell-${dateKey(d)}`"
          class="all-day-cell"
          :data-date="dateKey(d)"
          :style="{ gridColumn: i + 1, gridRow: '1 / -1' }"
          @click="emit('addAllDay', d)"
        ></div>
        <button
          v-for="bar in allDay.bars"
          :key="bar.span.key"
          type="button"
          class="bar"
          :aria-label="eventButtonLabel(bar.span.event)"
          @click="emit('openEvent', bar.span.event)"
          :style="{
            gridColumn: `${bar.column + 1} / span ${bar.columnSpan}`,
            gridRow: bar.lane + 1,
            background: colorOf(bar.span.event),
          }"
        >
          {{ bar.continued ? '（続き）' : '' }}{{ bar.span.event.title }}
        </button>
      </div>
    </div>

    <div ref="scroller" class="scroller" data-testid="time-scroller">
      <div class="row body">
        <div class="hours">
          <div v-for="h in hours" :key="h" class="hour-label">{{ h }}:00</div>
        </div>
        <div
          v-for="c in columns"
          :key="dateKey(c.date)"
          class="day-col"
          :data-date="dateKey(c.date)"
          @click="onColumnClick($event, c.date)"
        >
          <div v-for="h in hours" :key="h" class="hour-line"></div>
          <button
            v-for="b in c.blocks"
            :key="b.span.key"
            type="button"
            class="block"
            :aria-label="eventButtonLabel(b.span.event)"
            @click="emit('openEvent', b.span.event)"
            :class="{ compact: b.endMinute - b.startMinute < 45 }"
            :style="{
              top: `${(b.startMinute / 60) * HOUR_HEIGHT}px`,
              height: `${((b.endMinute - b.startMinute) / 60) * HOUR_HEIGHT}px`,
              left: `${(b.column / b.columnCount) * 100}%`,
              width: `${100 / b.columnCount}%`,
              background: colorOf(b.span.event),
            }"
          >
            <span class="title">{{ b.span.event.title }}</span>
            <span class="time">{{ formatMinute(b.startMinute) }}〜{{ formatMinute(b.endMinute) }}</span>
          </button>
          <div
            v-if="c.isToday"
            class="now-line"
            data-testid="now-line"
            :style="{ top: `${nowTop}px` }"
          ></div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.time-grid {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.row {
  display: grid;
  grid-template-columns: var(--columns);
}
.head,
.all-day {
  border-bottom: 1px solid #ddd;
  /* 下の時間軸のスクロールバー分だけ右をそろえる */
  scrollbar-gutter: stable;
  overflow-y: hidden;
}
.col-head {
  padding: 4px;
  text-align: center;
  border-left: 1px solid #ddd;
}
.col-head.today {
  color: #1565c0;
  font-weight: bold;
}
.date-link {
  padding: 2px 6px;
  border: none;
  border-radius: 4px;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.date-link:hover {
  background: #eee;
}
.label {
  padding: 4px;
  font-size: 0.8rem;
  color: #616161;
  text-align: right;
}
.all-day-area {
  grid-column: 2 / -1;
  display: grid;
  gap: 2px;
  padding: 2px 0;
  border-left: 1px solid #ddd;
}
.all-day-cell {
  min-width: 0;
}
.bar {
  min-width: 0;
  margin: 0 2px;
  padding: 0 4px;
  overflow: hidden;
  border: none;
  border-radius: 3px;
  font: inherit;
  text-align: left;
  cursor: pointer;
  font-size: 0.8rem;
  line-height: 22px;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: #fff;
}
.scroller {
  flex: 1;
  overflow-y: auto;
  scrollbar-gutter: stable;
}
.body {
  height: calc(var(--hour) * 24);
}
.hour-label {
  height: var(--hour);
  padding-right: 4px;
  font-size: 0.75rem;
  color: #616161;
  text-align: right;
  transform: translateY(-0.5em);
}
.hour-label:first-child {
  visibility: hidden;
}
.day-col {
  position: relative;
  border-left: 1px solid #ddd;
}
.hour-line {
  height: var(--hour);
  box-sizing: border-box;
  border-top: 1px solid #eee;
}
.block {
  position: absolute;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  /* 15分の予定（12px）でもタイトルの1行が切れないようにする。次の予定と少し重なってもよい */
  min-height: 20px;
  margin: 0;
  padding: 1px 4px;
  overflow: hidden;
  border: 1px solid #fff;
  border-radius: 4px;
  font: inherit;
  text-align: left;
  cursor: pointer;
  font-size: 0.75rem;
  line-height: 1.3;
  color: #fff;
}
/* 45分未満の枠は1行にし、タイトルを先に書く */
.block.compact {
  flex-direction: row;
  gap: 4px;
  align-items: flex-start;
}
.block.compact .title {
  flex-shrink: 0;
  max-width: 100%;
}
.block.compact .time {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.block .title {
  font-weight: bold;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.block .time {
  white-space: nowrap;
}
.now-line {
  position: absolute;
  left: 0;
  right: 0;
  height: 2px;
  background: #d32f2f;
  pointer-events: none;
}
</style>
