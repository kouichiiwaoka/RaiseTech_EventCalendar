<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useEscape } from '@/composables/useEscape'
import { ApiError, restoreEvent, type CalendarEvent, type TrashItem } from '@/lib/api'
import { formatEventWhen, formatRepeat } from '@/lib/eventDetail'
import { isWholeRepeat, trashKindLabel } from '@/lib/trash'

// 予定の復元確認（画面設計書 第9.1節 MDL-09）。ゴミ箱（MDL-08）の上に重ねて表示する。
// 送信中はキャンセル・Esc を受けない（送信した復元は取り消せず、閉じても結果が分からなくなるため）
const props = defineProps<{ item: TrashItem }>()
const emit = defineEmits<{
  cancel: []
  restored: [event: CalendarEvent]
  /** 対象がゴミ箱に無かった（404） */
  missing: []
}>()

const whole = computed(() => isWholeRepeat(props.item))
const when = computed(() => formatEventWhen(props.item))
const repeatText = computed(() => (whole.value ? formatRepeat(props.item) : null))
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
  try {
    const restored = await restoreEvent(props.item.id, props.item.originalStart)
    emit('restored', restored)
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) emit('missing')
    else failed.value = true
  } finally {
    sending.value = false
  }
}

const submitButton = ref<HTMLButtonElement | null>(null)
onMounted(() => submitButton.value?.focus())
</script>

<template>
  <div class="overlay">
    <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="restore-event-title">
      <h2 id="restore-event-title">予定の復元</h2>
      <p v-if="failed" class="failed" role="alert">元に戻せませんでした。</p>
      <p class="target" data-testid="restore-target">
        <strong>{{ item.title }}</strong>{{ trashKindLabel(item) }}<br />
        <span data-testid="restore-when">{{ when }}</span>
        <template v-if="repeatText"><br /><span data-testid="restore-repeat">繰り返し：{{ repeatText }}</span></template>
      </p>
      <p class="message">この予定をカレンダーに戻しますか？</p>
      <p v-if="whole" class="note">この予定のみで変更・削除した回も、削除前のとおりに戻ります。</p>
      <div class="actions">
        <button type="button" :disabled="sending" @click="cancel">キャンセル</button>
        <button ref="submitButton" type="button" class="primary" :disabled="sending" @click="submit">
          {{ sending ? '元に戻しています…' : '元に戻す' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  z-index: 30;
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
.message {
  margin: 0 0 12px;
}
.note {
  margin: 0 0 12px;
  color: #616161;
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
.actions .primary {
  border-color: #1565c0;
  background: #1565c0;
  color: #fff;
}
.actions button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
</style>
