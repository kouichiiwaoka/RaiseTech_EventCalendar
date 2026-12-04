import { ref, watch, type Ref } from 'vue'
import { fetchCategories, fetchEvents, type CalendarEvent, type Category } from '@/lib/api'

export type LoadStatus = 'loading' | 'ready' | 'error'

/**
 * 表示中の期間の予定とカテゴリを取得する。期間が変わるたびに取り直す。
 * 期間を続けて移動したときは、最後に出した要求の応答だけを反映する。
 */
export function useEvents(range: Ref<{ from: string; to: string }>) {
  const events = ref<CalendarEvent[]>([])
  const categories = ref<Category[]>([])
  const status = ref<LoadStatus>('loading')

  let latest = 0
  let controller: AbortController | null = null

  /** 取得して反映する。成功したら true。表示の状態（読み込み中など）は変えない */
  async function fetchPeriod(): Promise<boolean> {
    const id = ++latest
    controller?.abort()
    controller = new AbortController()
    const { from, to } = range.value
    try {
      const [evs, cats] = await Promise.all([
        fetchEvents(from, to, controller.signal),
        fetchCategories(controller.signal),
      ])
      if (id !== latest) return false
      events.value = evs
      categories.value = cats
      return true
    } catch {
      return false
    }
  }

  /** 「読み込み中」を表示して取得する（起動時・期間の移動・再読み込み） */
  async function load() {
    const id = latest + 1
    status.value = 'loading'
    const ok = await fetchPeriod()
    if (id !== latest) return // より新しい要求が出ている
    status.value = ok ? 'ready' : 'error'
  }

  // 同じ期間のまま基準日だけ変わった場合は取り直さない
  watch(() => `${range.value.from}|${range.value.to}`, load, { immediate: true })

  return { events, categories, status, reload: load }
}
