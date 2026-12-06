<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useEscape } from '@/composables/useEscape'
import { ApiError, deleteEvent, type CalendarEvent } from '@/lib/api'
import { formatEventWhen } from '@/lib/eventDetail'

// 予定の削除確認（画面設計書 第7.3節 MDL-05）。予定詳細の上に重ねて表示する。
// 送信中はキャンセル・Esc を受けない（送信した削除は取り消せず、閉じても結果が分からなくなるため）。
// 送信中に閉じる経路は無い前提で、応答の扱いを親へ渡す
const props = defineProps<{
  event: CalendarEvent
  /** 予定詳細で、既に削除されたと分かっている。送信が失敗しても再試行させず missing として扱う */
  alreadyDeleted?: boolean
}>()
const emit = defineEmits<{
  cancel: []
  deleted: []
  /** 予定や回が既に無かった（404） */
  missing: []
}>()

/** 繰り返しの回（一覧から開いたもの）だけ範囲を選ぶ。一覧の外から取得した繰り返し予定は全体を削除する */
const isOccurrence = computed(() => props.event.originalStart != null)
const isWholeRepeat = computed(() => !isOccurrence.value && props.event.repeat != null)
const scope = ref<'occurrence' | 'all'>('occurrence')
const when = computed(() => formatEventWhen(props.event))
const sending = ref(false)
const failed = ref(false)

useEscape(cancel)

function cancel() {
  if (!sending.value) emit('cancel')
}

async function submit() {
  if (sending.value) return
  sending.value = true
  failed.value = false
  const occurrence = isOccurrence.value && scope.value === 'occurrence' ? props.event.originalStart : null
  try {
    await deleteEvent(props.event.id, occurrence)
    emit('deleted')
  } catch (e) {
    if ((e instanceof ApiError && e.status === 404) || props.alreadyDeleted) emit('missing')
    else failed.value = true
  } finally {
    sending.value = false
  }
}

/** 送信中か。送信中に一覧の再取得で予定が消えても、自分の削除によるものなので閉じない */
defineExpose({ isSending: () => sending.value })

const dialog = ref<HTMLElement | null>(null)
onMounted(() => {
  const first = dialog.value?.querySelector<HTMLElement>('input:checked') ?? dialog.value?.querySelector<HTMLElement>('.danger')
  first?.focus()
})
</script>

<template>
  <div class="overlay">
    <div ref="dialog" class="dialog" role="dialog" aria-modal="true" aria-labelledby="delete-event-title">
      <h2 id="delete-event-title">予定の削除</h2>
      <p v-if="failed" class="failed" role="alert">削除できませんでした。</p>
      <p class="target" data-testid="delete-target">
        <strong>{{ event.title }}</strong><br />
        <span data-testid="delete-when">{{ when }}</span>
      </p>
      <p class="note">削除した予定はゴミ箱に移り、30日後に完全に削除されます。</p>
      <p v-if="isWholeRepeat" class="note">繰り返しのすべての予定を削除します。</p>
      <div v-if="isOccurrence" class="options" role="radiogroup" aria-label="削除する範囲">
        <label><input v-model="scope" type="radio" value="occurrence" :disabled="sending" /> この予定のみ</label>
        <label><input v-model="scope" type="radio" value="all" :disabled="sending" /> すべての予定</label>
      </div>
      <div class="actions">
        <button type="button" :disabled="sending" @click="cancel">キャンセル</button>
        <button type="button" class="danger" :disabled="sending" @click="submit">
          {{ sending ? '削除中…' : '削除' }}
        </button>
      </div>
    </div>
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
  width: min(400px, calc(100vw - 32px));
  padding: 16px 20px;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 8px 24px rgb(0 0 0 / 20%);
}
h2 {
  margin: 0 0 12px;
  font-size: 1.1rem;
}
.failed {
  margin: 0 0 12px;
  padding: 6px 10px;
  border-radius: 4px;
  background: #ffebee;
  color: #b71c1c;
}
.target {
  margin: 0 0 12px;
  overflow-wrap: anywhere;
}
.note {
  margin: 0 0 12px;
  color: #616161;
}
.options {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 16px;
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
.actions .danger {
  border-color: #c62828;
  background: #c62828;
  color: #fff;
}
.actions button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
</style>
