<script setup lang="ts">
import { computed } from 'vue'
import { isSameDate, monthGridDates, weekdayLabel, type CalendarDate } from '@/lib/date'

const props = defineProps<{ year: number; month: number; today: CalendarDate }>()

const weeks = computed(() => monthGridDates(props.year, props.month))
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
          v-for="d in week"
          :key="dateKey(d)"
          :class="{ outside: d.month !== month }"
          :data-date="dateKey(d)"
        >
          <span
            class="day"
            :class="{ today: isSameDate(d, today) }"
            :aria-current="isSameDate(d, today) ? 'date' : undefined"
          >
            {{ d.day }}
          </span>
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
}
.day.today {
  border-radius: 50%;
  background: #1565c0;
  color: #fff;
  font-weight: bold;
}
</style>
