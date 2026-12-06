import { onScopeDispose, ref, watch, type Ref } from 'vue'
import { ApiError, fetchEvent, fetchTrash, type CalendarEvent } from '@/lib/api'
import { eventKey } from '@/lib/eventLayout'

/**
 * 予定詳細（MDL-01）で開いている予定。
 * 一覧の取得に成功するたびに、開いている予定を一覧から探し、見つかれば表示を新しい内容にする（画面設計書 第10章）。
 * 一覧から消えた場合は、削除されたのか、表示中の期間の外へ移ったのかをAPIで確かめる。
 * - 単発の予定：予定の取得が404なら削除。取得できれば、その内容で表示を更新する
 * - 繰り返しの回：元の予定の取得が404か、その回がゴミ箱にあれば削除。どちらでもなければ前の表示を保つ
 *   （期間の外へ移した回や、規則の変更で無くなった回は、ここでは区別できない）
 * 確かめている間に閉じた・別の予定を開いた・次の取得が成功した場合は、その結果を使わない。
 */
export function useEventDetail(events: Ref<CalendarEvent[]>, fetchCount: Ref<number>) {
  const selected = ref<CalendarEvent | null>(null)
  const deleted = ref(false)
  let key = ''
  let controller: AbortController | null = null

  function cancelCheck() {
    controller?.abort()
    controller = null
  }

  function open(ev: CalendarEvent) {
    cancelCheck()
    selected.value = ev
    key = eventKey(ev)
    deleted.value = false
  }

  function close() {
    cancelCheck()
    selected.value = null
    key = ''
    deleted.value = false
  }

  async function confirmMissing(ev: CalendarEvent) {
    cancelCheck()
    const c = new AbortController()
    controller = c
    const isCurrent = () => controller === c && !c.signal.aborted
    try {
      let parent: CalendarEvent
      try {
        parent = await fetchEvent(ev.id, c.signal)
      } catch (e) {
        if (isCurrent() && e instanceof ApiError && e.status === 404) deleted.value = true
        return
      }
      if (!isCurrent()) return
      if (ev.originalStart == null) {
        // 期間の外へ移った予定は一覧に戻らないため、開いている間は取得のたびに確かめ直す
        // （後から削除された場合にも気付ける）。単発から繰り返しに変えた場合は初回の日時と規則を表示する
        selected.value = parent
        return
      }
      const trash = await fetchTrash(c.signal)
      if (!isCurrent()) return
      if (trash.some((t) => t.id === ev.id && t.originalStart === ev.originalStart)) deleted.value = true
    } catch {
      // 通信の失敗・中断では表示を変えない（次の取得で改めて確かめる）
    } finally {
      if (controller === c) controller = null
    }
  }

  watch(fetchCount, () => {
    const current = selected.value
    if (!current || deleted.value) return
    const found = events.value.find((e) => eventKey(e) === key)
    if (found) {
      cancelCheck()
      selected.value = found
    } else {
      void confirmMissing(current)
    }
  })

  onScopeDispose(cancelCheck)

  /** 削除の送信で、予定が既に無いと分かったとき（404） */
  function markDeleted() {
    cancelCheck()
    if (selected.value) deleted.value = true
  }

  return { selected, deleted, open, close, markDeleted }
}
