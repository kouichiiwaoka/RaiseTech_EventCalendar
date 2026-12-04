import { computed, ref } from 'vue'
import {
  formatPeriod,
  shiftPeriod,
  todayInTokyo,
  type CalendarDate,
  type ViewType,
} from '@/lib/date'

/** 表示中の期間（表示の種類と基準日）を管理する。now はテストで現在時刻を差し替えるために受け取る。 */
export function useCalendarView(now: () => Date = () => new Date()) {
  const view = ref<ViewType>('month')
  const baseDate = ref(todayInTokyo(now()))

  const today = computed(() => todayInTokyo(now()))
  const periodLabel = computed(() => formatPeriod(baseDate.value, view.value))

  function goToday() {
    baseDate.value = todayInTokyo(now())
  }
  function goPrev() {
    baseDate.value = shiftPeriod(baseDate.value, view.value, -1)
  }
  function goNext() {
    baseDate.value = shiftPeriod(baseDate.value, view.value, 1)
  }
  function setView(next: ViewType) {
    view.value = next
  }

  /** 指定した日の日表示へ移る */
  function goToDay(date: CalendarDate) {
    baseDate.value = date
    view.value = 'day'
  }

  return { view, baseDate, today, periodLabel, goToday, goPrev, goNext, setView, goToDay }
}
