<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import RestoreEventDialog from '@/components/RestoreEventDialog.vue'
import { useEscape } from '@/composables/useEscape'
import { fetchTrash, type CalendarEvent, type Category, type TrashItem } from '@/lib/api'
import { displayColor } from '@/lib/categoryColor'
import type { CalendarDate } from '@/lib/date'
import { formatEventWhen, formatRepeat } from '@/lib/eventDetail'
import { isWholeRepeat, trashDatesLabel, trashKindLabel } from '@/lib/trash'

// ゴミ箱（画面設計書 第9章 MDL-08）。開いたときにゴミ箱を取得し、「元に戻す」で復元確認（MDL-09）を開く。
// 一覧は定期更新しない（開いたとき・復元の後・再読み込みで取得する）。
// 復元の後は、繰り返し全体の復元で前に消した回が新しく現れることがあるため、一覧を取り直す
const props = defineProps<{ categories: Category[]; today: CalendarDate }>()
const emit = defineEmits<{
  close: []
  restored: [event: CalendarEvent]
  /** 対象がゴミ箱に無かった（404）。カレンダーも取り直す */
  missing: []
}>()

const items = ref<TrashItem[]>([])
const status = ref<'loading' | 'ready' | 'error'>('loading')
/** 一覧の上に出す知らせ（復元の対象がゴミ箱に無かったとき） */
const notice = ref('')

let latest = 0
let controller: AbortController | null = null
/** 取得して一覧を置き換える。quiet なら取得中も今の一覧を表示したままにする。最後の要求の結果だけを使う */
async function load(quiet = false) {
  const id = ++latest
  controller?.abort()
  controller = new AbortController()
  if (!quiet) status.value = 'loading'
  try {
    const list = await fetchTrash(controller.signal)
    if (id !== latest) return
    items.value = list
    status.value = 'ready'
  } catch {
    if (id !== latest) return
    status.value = 'error'
  }
}
function reload() {
  notice.value = ''
  void load()
}
onMounted(() => void load())
onUnmounted(() => {
  latest++
  controller?.abort()
})

const colorByCategory = computed(() => new Map(props.categories.map((c) => [c.id, c.color])))
function colorOf(item: TrashItem) {
  return displayColor(item.categoryId == null ? null : colorByCategory.value.get(item.categoryId))
}
const keyOf = (item: TrashItem) => `${item.id}-${item.originalStart ?? ''}`

// 復元確認（MDL-09）。対象は開いた時点の行に固定する
const restoreTarget = ref<TrashItem | null>(null)
function startRestore(item: TrashItem) {
  notice.value = ''
  restoreTarget.value = item
}
async function cancelRestore() {
  const key = restoreTarget.value ? keyOf(restoreTarget.value) : ''
  restoreTarget.value = null
  await nextTick()
  document.querySelector<HTMLElement>(`[data-restore-key="${key}"]`)?.focus()
}

const closeButton = ref<HTMLButtonElement | null>(null)
const dialog = ref<HTMLElement | null>(null)
/** 行を一覧から消し、入力位置を同じ位置の行（無ければ前の行、行が無ければ×）の「元に戻す」へ移す */
async function removeRow(target: TrashItem) {
  const key = keyOf(target)
  const index = items.value.findIndex((x) => keyOf(x) === key)
  items.value = items.value.filter((x) => keyOf(x) !== key)
  restoreTarget.value = null
  await nextTick()
  focusRowAt(index)
}
function focusRowAt(index: number) {
  const buttons = dialog.value?.querySelectorAll<HTMLElement>('[data-restore-key]') ?? []
  const el = buttons[Math.min(Math.max(index, 0), buttons.length - 1)]
  ;(el ?? closeButton.value)?.focus()
}
/** 取り直しで入力位置の要素が無くなったら×へ移す */
function keepFocusInDialog() {
  // 取り直しの間に次の復元確認を開いていたら、そちらの入力位置を動かさない
  if (restoreTarget.value) return
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || !dialog.value?.contains(active)) closeButton.value?.focus()
}

async function onRestored(ev: CalendarEvent) {
  const target = restoreTarget.value!
  emit('restored', ev)
  await removeRow(target)
  await load(true)
  await nextTick()
  keepFocusInDialog()
}
async function onMissing() {
  const target = restoreTarget.value!
  emit('missing')
  await removeRow(target)
  notice.value = 'この予定はゴミ箱にありません。'
  await load(true)
  await nextTick()
  keepFocusInDialog()
}

function close() {
  // 復元確認を開いている間は、復元確認が Esc を受ける（useEscape は一番上のダイアログだけ呼ぶ）
  if (restoreTarget.value == null) emit('close')
}
useEscape(close)
onMounted(() => closeButton.value?.focus())
</script>

<template>
  <div class="overlay">
    <div ref="dialog" class="dialog" role="dialog" aria-modal="true" aria-labelledby="trash-title" :inert="restoreTarget != null || undefined">
      <div class="title">
        <h2 id="trash-title">ゴミ箱</h2>
        <button ref="closeButton" type="button" class="close" aria-label="閉じる" @click="close">×</button>
      </div>
      <p class="note">削除した予定は30日後に完全に削除されます。</p>
      <p v-if="notice" class="failed" role="alert">{{ notice }}</p>
      <p v-if="status === 'loading'" class="message" role="status">読み込み中</p>
      <div v-else-if="status === 'error'" class="message" role="alert">
        <p>ゴミ箱を読み込めませんでした</p>
        <button type="button" @click="reload">再読み込み</button>
      </div>
      <p v-else-if="items.length === 0" class="message">ゴミ箱は空です</p>
      <ul v-else class="list">
        <li v-for="item in items" :key="keyOf(item)" :data-testid="`trash-${keyOf(item)}`">
          <div class="line">
            <span class="mark" :style="{ background: colorOf(item) }" aria-hidden="true"></span>
            <span class="name"><strong>{{ item.title }}</strong>{{ trashKindLabel(item) }}</span>
          </div>
          <div class="when" data-testid="trash-when">
            {{ formatEventWhen(item) }}<template v-if="isWholeRepeat(item)">（{{ formatRepeat(item) }}）</template>
          </div>
          <div class="line">
            <span class="dates" data-testid="trash-dates">{{ trashDatesLabel(item, today) }}</span>
            <button
              type="button"
              :data-restore-key="keyOf(item)"
              :aria-label="`${item.title}${trashKindLabel(item)}を元に戻す`"
              @click="startRestore(item)"
            >
              元に戻す
            </button>
          </div>
        </li>
      </ul>
    </div>
    <RestoreEventDialog v-if="restoreTarget" :item="restoreTarget" @cancel="cancelRestore" @restored="onRestored" @missing="onMissing" />
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(0 0 0 / 20%);
}
.dialog {
  box-sizing: border-box;
  width: min(520px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  overflow: auto;
  padding: 16px 20px;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 8px 24px rgb(0 0 0 / 20%);
}
.title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}
h2 {
  margin: 0;
  font-size: 1.1rem;
}
.note,
.message {
  margin: 0 0 12px;
  color: #616161;
}
.message p {
  margin: 0 0 8px;
}
.failed {
  margin: 0 0 12px;
  padding: 6px 10px;
  border-radius: 4px;
  background: #ffebee;
  color: #b71c1c;
}
.list {
  margin: 0;
  padding: 0;
  border-top: 1px solid #ddd;
  list-style: none;
}
.list li {
  padding: 8px 0;
  border-bottom: 1px solid #eee;
}
.line {
  display: flex;
  align-items: center;
  gap: 8px;
}
.name {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.when {
  margin: 2px 0 2px 22px;
}
.dates {
  flex: 1;
  margin-left: 22px;
  color: #616161;
  font-size: 0.9rem;
}
.mark {
  display: inline-block;
  flex: none;
  width: 14px;
  height: 14px;
  border-radius: 3px;
}
button {
  padding: 4px 12px;
  border: 1px solid #bbb;
  border-radius: 4px;
  background: #fff;
  cursor: pointer;
}
.close {
  padding: 0 8px;
  font-size: 1.2rem;
}
</style>
