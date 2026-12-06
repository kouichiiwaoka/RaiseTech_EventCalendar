<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useEscape } from '@/composables/useEscape'
import type { CalendarEvent } from '@/lib/api'
import { formatEventWhen, formatRepeat } from '@/lib/eventDetail'

// 予定詳細（画面設計書 第5章 MDL-01）
const props = defineProps<{
  event: CalendarEvent
  /** カテゴリ名。未設定・一覧にないカテゴリは null */
  categoryName: string | null
  color: string
  /** 開いている間に予定が削除されたことが分かった */
  deleted: boolean
  /** 上に確認ダイアログ（MDL-03・MDL-05）が重なっている。重なっている間は操作できなくする */
  covered?: boolean
}>()
const emit = defineEmits<{ close: []; edit: []; delete: [] }>()

const when = computed(() => formatEventWhen(props.event))
const repeat = computed(() => formatRepeat(props.event))

const closeButton = ref<HTMLButtonElement | null>(null)
const editButton = ref<HTMLButtonElement | null>(null)
const deleteButton = ref<HTMLButtonElement | null>(null)
// 上に確認ダイアログ（MDL-03・MDL-05）が重なっている間は、Esc・外側のクリックで閉じない
const { isTop } = useEscape(() => emit('close'))

// 外側で押し始めて外側で離した場合だけ閉じる（ダイアログ内で文字を選びながら外へ出た場合は閉じない）
let pressedOnOverlay = false
function onOverlayMousedown(e: MouseEvent) {
  pressedOnOverlay = e.target === e.currentTarget
}
function onOverlayClick(e: MouseEvent) {
  if (pressedOnOverlay && e.target === e.currentTarget && isTop()) emit('close')
  pressedOnOverlay = false
}
onMounted(() => closeButton.value?.focus())

/** 対象範囲の選択から戻ったとき、「編集」へ入力位置を戻す（削除されて押せない場合は「×」へ） */
function focusEdit() {
  focusOr(editButton.value)
}
/** 削除確認から戻ったとき、「削除」へ入力位置を戻す（削除されて押せない場合は「×」へ） */
function focusDelete() {
  focusOr(deleteButton.value)
}
function focusOr(button: HTMLButtonElement | null) {
  if (button && !button.disabled) button.focus()
  else closeButton.value?.focus()
}
defineExpose({ focusEdit, focusDelete })
</script>

<template>
  <div class="overlay" data-testid="modal-overlay" @mousedown="onOverlayMousedown" @click="onOverlayClick">
    <div
      class="dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="event-detail-title"
      :inert="covered || undefined"
    >
      <div class="title-row">
        <h2 id="event-detail-title">{{ event.title }}</h2>
        <button ref="closeButton" type="button" class="close" aria-label="閉じる" @click="emit('close')">×</button>
      </div>
      <p v-if="deleted" class="deleted" role="status">この予定は削除されました</p>
      <dl>
        <dt>日時</dt>
        <dd data-testid="detail-when">{{ when }}</dd>
        <template v-if="repeat">
          <dt>繰り返し</dt>
          <dd data-testid="detail-repeat">{{ repeat }}</dd>
        </template>
        <dt>カテゴリ</dt>
        <dd data-testid="detail-category">
          <span class="mark" :style="{ background: color }" aria-hidden="true"></span>
          {{ categoryName ?? 'カテゴリ未設定' }}
        </dd>
        <template v-if="event.description">
          <dt>説明</dt>
          <dd class="description" data-testid="detail-description">{{ event.description }}</dd>
        </template>
      </dl>
      <div class="actions">
        <button ref="editButton" type="button" :disabled="deleted" @click="emit('edit')">編集</button>
        <button ref="deleteButton" type="button" :disabled="deleted" @click="emit('delete')">削除</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(0 0 0 / 35%);
}
.dialog {
  box-sizing: border-box;
  width: min(480px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  overflow: auto;
  padding: 16px 20px;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 8px 24px rgb(0 0 0 / 20%);
}
.title-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
h2 {
  flex: 1;
  margin: 0;
  font-size: 1.2rem;
  overflow-wrap: anywhere;
}
.close {
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: none;
  font-size: 1.4rem;
  line-height: 1.4;
  cursor: pointer;
}
.close:hover {
  background: #eee;
}
.deleted {
  margin: 12px 0 0;
  padding: 6px 10px;
  border-radius: 4px;
  background: #ffebee;
  color: #b71c1c;
}
dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 8px 12px;
  margin: 16px 0;
}
dt {
  color: #616161;
}
dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.mark {
  display: inline-block;
  width: 10px;
  height: 10px;
  margin-right: 4px;
  border-radius: 2px;
}
.description {
  white-space: pre-wrap;
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.actions button {
  padding: 4px 16px;
  border: 1px solid #bbb;
  border-radius: 4px;
  background: #fff;
  cursor: pointer;
}
.actions button:disabled {
  color: #9e9e9e;
  cursor: not-allowed;
}
</style>
