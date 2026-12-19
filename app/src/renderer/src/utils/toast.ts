import { reactive } from 'vue'

interface ToastState {
  show: boolean
  text: string
  timer: ReturnType<typeof setTimeout> | null
}

export const toastState = reactive<ToastState>({
  show: false,
  text: '',
  timer: null
})

export function toast(text: string): void {
  toastState.text = text
  toastState.show = true
  if (toastState.timer) clearTimeout(toastState.timer)
  toastState.timer = setTimeout(() => {
    toastState.show = false
  }, 2400)
}
