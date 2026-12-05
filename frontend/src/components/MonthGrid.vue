<script setup lang="ts">
import { computed } from 'vue'
import type { CalendarEvent } from '@/lib/api'
import { isSameDate, monthGridDates, weekdayLabel, type CalendarDate } from '@/lib/date'
import { eventButtonLabel } from '@/lib/eventDetail'
import { monthCell, type EventSpan } from '@/lib/eventLayout'

const props = defineProps<{
  year: number
  month: number
  today: CalendarDate
  spans: EventSpan[]
  colorOf: (ev: CalendarEvent) => string
}>()
const emit = defineEmits<{
  openDay: [date: CalendarDate]
  openEvent: [event: CalendarEvent]
  addOn: [date: CalendarDate]
}>()

// 日付の空いている部分（ボタン以外）を選んだら追加を開く（画面設計書 第4.2節）
function onCellClick(e: MouseEvent, date: CalendarDate) {
  if ((e.target as Element).closest('button')) return
  emit('addOn', date)
}

const weeks = computed(() =>
  monthGridDates(props.year, props.month).map((week) =>
    week.map((date) => ({ date, cell: monthCell(props.spans, date) })),
  ),
)
const weekdays = [0, 1, 2, 3, 4, 5, 6].map(weekdayLabel)

function dateKey(d: CalendarDate) {
  return `${d.year}-${d.month}-${d.day}`
}
</script>

<template>
  <table class="grid">
    <thead>
      <tr>
        <th v-for="w in weekdays" :key="w" scope="col">{{ w }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="(week, i) in weeks" :key="i">
        <td
          v-for="{ date: d, cell } in week"
          :key="dateKey(d)"
          :class="{ outside: d.month !== month }"
          :data-date="dateKey(d)"
          @click="onCellClick($event, d)"
        >
          <button
            type="button"
            class="day"
            :class="{ today: isSameDate(d, today) }"
            :aria-current="isSameDate(d, today) ? 'date' : undefined"
            :aria-label="`${d.month}月${d.day}日の日表示`"
            @click="emit('openDay', d)"
          >
            {{ d.day }}
          </button>
          <ul class="events">
            <li
              v-for="item in cell.items"
              :key="item.span.key"
              :class="item.kind"
              :style="
                item.kind === 'band'
                  ? { background: colorOf(item.span.event) }
                  : { '--mark': colorOf(item.span.event) }
              "
            >
              <button
                type="button"
                class="event"
                :aria-label="eventButtonLabel(item.span.event)"
                @click="emit('openEvent', item.span.event)"
              >
                <template v-if="item.kind === 'band'">
                  {{ item.continued ? '（続き）' : '' }}{{ item.span.event.title }}
                </template>
                <template v-else>
                  <span class="mark" aria-hidden="true"></span>
                  <span class="time">{{ item.time }}</span>
                  {{ item.span.event.title }}
                </template>
              </button>
            </li>
          </ul>
          <button
            v-if="cell.hiddenCount > 0"
            type="button"
            class="more"
            @click="emit('openDay', d)"
          >
            他{{ cell.hiddenCount }}件
          </button>
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
.grid {
  width: 100%;
  height: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}
th {
  padding: 4px;
  font-weight: normal;
  border: 1px solid #ddd;
}
td {
  height: 110px;
  padding: 4px;
  vertical-align: top;
  border: 1px solid #ddd;
}
td.outside {
  color: #9e9e9e;
  background: #fafafa;
}
.day {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.day:hover {
  background: #eee;
}
.day.today {
  background: #1565c0;
  color: #fff;
  font-weight: bold;
}
.events {
  margin: 2px 0 0;
  padding: 0;
  list-style: none;
}
.events li {
  margin-bottom: 2px;
  color: #212121;
}
.events li.band {
  border-radius: 3px;
  color: #fff;
}
.event {
  display: block;
  width: 100%;
  padding: 0 4px;
  overflow: hidden;
  border: none;
  border-radius: 3px;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 0.8rem;
  line-height: 1.4;
  text-align: left;
  white-space: nowrap;
  text-overflow: ellipsis;
  cursor: pointer;
}
.events li.timed .event:hover {
  background: #eee;
}
.events li.band .event:hover {
  background: rgb(255 255 255 / 15%);
}
.mark {
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-right: 4px;
  border-radius: 50%;
  background: var(--mark);
}
.time {
  margin-right: 4px;
}
.more {
  padding: 0 4px;
  border: none;
  background: none;
  font-size: 0.8rem;
  color: #424242;
  cursor: pointer;
}
.more:hover {
  text-decoration: underline;
}
</style>
