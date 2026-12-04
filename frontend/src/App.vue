<script setup lang="ts">
import CalendarHeader from '@/components/CalendarHeader.vue'
import MonthGrid from '@/components/MonthGrid.vue'
import { useCalendarView } from '@/composables/useCalendarView'

const props = defineProps<{ now?: () => Date }>()

const { view, baseDate, today, periodLabel, goToday, goPrev, goNext, setView } = useCalendarView(
  props.now,
)
</script>

<template>
  <div class="app">
    <CalendarHeader
      :view="view"
      :period-label="periodLabel"
      @today="goToday"
      @prev="goPrev"
      @next="goNext"
      @change-view="setView"
    />
    <main class="body">
      <MonthGrid
        v-if="view === 'month'"
        :year="baseDate.year"
        :month="baseDate.month"
        :today="today"
      />
      <p v-else class="placeholder">準備中</p>
    </main>
  </div>
</template>

<style scoped>
.app {
  display: flex;
  flex-direction: column;
  height: 100vh;
  font-family: system-ui, sans-serif;
  color: #212121;
}
.body {
  flex: 1;
  overflow: auto;
}
.placeholder {
  padding: 24px;
  color: #616161;
}
</style>
