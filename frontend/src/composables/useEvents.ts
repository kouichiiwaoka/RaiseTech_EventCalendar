import { onScopeDispose, ref, watch, type Ref } from 'vue'
import { fetchCategories, fetchEvents, type CalendarEvent, type Category } from '@/lib/api'

export type LoadStatus = 'loading' | 'ready' | 'error'

/** 定期更新の間隔（F-16） */
export const REFRESH_INTERVAL_MS = 30_000

/** ok: 反映した / failed: 取得に失敗した / stale: より新しい要求が出たため反映しない */
type FetchResult = 'ok' | 'failed' | 'stale'

/**
 * 表示中の期間の予定とカテゴリを取得する。期間が変わるたびに取り直す。
 * 期間を続けて移動したときは、最後に出した要求の応答だけを反映する。
 * 表示中は30秒ごとと、タブが再び表示されたときに、表示を変えずに再取得する（F-16）。
 */
export function useEvents(range: Ref<{ from: string; to: string }>) {
  const events = ref<CalendarEvent[]>([])
  const categories = ref<Category[]>([])
  const status = ref<LoadStatus>('loading')
  /** 再取得に失敗し、表示が最新でない可能性がある */
  const refreshError = ref(false)
  /** 取得に成功して一覧を置き換えた回数。予定詳細が、開いている予定の更新・削除を確かめる契機に使う */
  const fetchCount = ref(0)

  let latest = 0
  let controller: AbortController | null = null
  /** 進行中の再取得の番号。0 なら進行中の再取得は無い */
  let refreshing = 0
  let refreshSeq = 0

  /** 取得して反映する。表示の状態（読み込み中など）は変えない */
  async function fetchPeriod(): Promise<FetchResult> {
    const id = ++latest
    controller?.abort()
    controller = new AbortController()
    const { from, to } = range.value
    try {
      const [evs, cats] = await Promise.all([
        fetchEvents(from, to, controller.signal),
        fetchCategories(controller.signal),
      ])
      if (id !== latest) return 'stale'
      events.value = evs
      categories.value = cats
      fetchCount.value++
      return 'ok'
    } catch {
      // 新しい要求に中断された場合は失敗として扱わない
      return id !== latest ? 'stale' : 'failed'
    }
  }

  /** 「読み込み中」を表示して取得する（起動時・期間の移動・再読み込み） */
  async function load() {
    const id = latest + 1
    status.value = 'loading'
    refreshError.value = false
    const result = await fetchPeriod()
    if (id !== latest) return // より新しい要求が出ている
    status.value = result === 'ok' ? 'ready' : 'error'
  }

  /** 表示を変えずに再取得する。予定を表示しているときだけ行う */
  async function runRefresh() {
    if (status.value !== 'ready') return
    const seq = ++refreshSeq
    refreshing = seq
    try {
      const result = await fetchPeriod()
      if (result === 'ok') refreshError.value = false
      else if (result === 'failed') refreshError.value = true
    } finally {
      // 後から割り込んだ再取得が進行中なら、その終了まで進行中のままにする
      if (refreshing === seq) refreshing = 0
    }
  }

  /** 定期更新・タブ再表示。再取得の進行中は重ねて出さない */
  async function refresh() {
    if (refreshing) return
    await runRefresh()
  }

  /** 「再試行」。進行中の再取得があれば中断して直ちに取り直す（画面設計書 第3章） */
  async function retry() {
    await runRefresh()
  }

  /**
   * 保存の後に取り直す。予定を表示しているときは表示を変えずに再取得し、
   * 読み込み中・取得失敗のときは「読み込み中」を表示して取り直す。
   * 進行中の取得は中断する（保存より前に出した取得の結果を反映しないため）。
   */
  async function reloadAfterSave() {
    if (status.value === 'ready') await runRefresh()
    else await load()
  }

  // 同じ期間のまま基準日だけ変わった場合は取り直さない
  watch(() => `${range.value.from}|${range.value.to}`, load, { immediate: true })

  const timer = setInterval(() => {
    if (document.visibilityState === 'visible') void refresh()
  }, REFRESH_INTERVAL_MS)
  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') void refresh()
  }
  document.addEventListener('visibilitychange', onVisibilityChange)
  onScopeDispose(() => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    controller?.abort()
  })

  return { events, categories, status, refreshError, fetchCount, reload: load, retry, reloadAfterSave }
}
