import { onMounted, onUnmounted } from 'vue'

// 開いているダイアログの順（後に開いたものが上）。Esc は一番上のダイアログだけが受ける（画面設計書 第3章）
const stack: symbol[] = []

/**
 * ダイアログを開いている間、Esc キーで onEscape を呼ぶ。上に別のダイアログが重なっている間は呼ばない。
 * 戻り値の isTop で、一番上かどうかを確かめられる（外側のクリックの判定などに使う）。
 */
export function useEscape(onEscape: () => void) {
  const id = Symbol('dialog')
  const isTop = () => stack[stack.length - 1] === id
  function onKeydown(e: KeyboardEvent) {
    // 日本語入力の確定・取り消しに使う Esc では閉じない
    // 1回の Esc で閉じるのは1つだけ（上を閉じた後に、下が一番上になって続けて閉じないようにする）
    if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || !isTop()) return
    e.preventDefault()
    onEscape()
  }
  onMounted(() => {
    stack.push(id)
    document.addEventListener('keydown', onKeydown)
  })
  onUnmounted(() => {
    const i = stack.indexOf(id)
    if (i >= 0) stack.splice(i, 1)
    document.removeEventListener('keydown', onKeydown)
  })
  return { isTop }
}
