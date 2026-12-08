<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

defineProps<{
  showcase: boolean
  canSwitchWallpaper: boolean
}>()

const emit = defineEmits<{
  prevWallpaper: []
  nextWallpaper: []
  toggleShowcase: []
}>()

function formatClock(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${hours}:${minutes}`
}

const clockText = ref(formatClock(new Date()))
let alignTimer: number | null = null
let minuteTimer: number | null = null

function tick(): void {
  clockText.value = formatClock(new Date())
}

function onVisibilityChange(): void {
  if (!document.hidden) tick()
}

// 对齐到整分钟刷新，避免每秒重绘消耗主线程；切回前台时顺带校准休眠漂移
onMounted(() => {
  tick()
  document.addEventListener('visibilitychange', onVisibilityChange)
  const now = new Date()
  const delayToNextMinute = (60 - now.getSeconds()) * 1000 - now.getMilliseconds() + 50
  alignTimer = window.setTimeout(() => {
    tick()
    minuteTimer = window.setInterval(tick, 60_000)
  }, Math.max(50, delayToNextMinute))
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibilityChange)
  if (alignTimer !== null) window.clearTimeout(alignTimer)
  if (minuteTimer !== null) window.clearInterval(minuteTimer)
})
</script>

<template>
  <!-- 位于 .launcher 外部（z-index: 15），不被启动器裁剪，也低于 SlidePanel(30) 与 Toast(40) -->
  <aside class="showcase-pill" :class="{ 'is-showcase': showcase }" aria-label="壁纸与赏图控制">
    <!-- 桌面端右下角：时间 + 壁纸主题上下切 + 赏图态开关 -->
    <div class="pill__desktop">
      <time class="pill__clock">{{ clockText }}</time>

      <span class="pill__sep" aria-hidden="true" />

      <button
        class="pill__icon"
        type="button"
        aria-label="上一张壁纸"
        title="上一张壁纸"
        :disabled="!canSwitchWallpaper"
        @click="emit('prevWallpaper')"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="m14.5 6-6 6 6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>

      <button
        class="pill__icon"
        type="button"
        aria-label="下一张壁纸"
        title="下一张壁纸 (W)"
        :disabled="!canSwitchWallpaper"
        @click="emit('nextWallpaper')"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="m9.5 6 6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>

      <span class="pill__sep" aria-hidden="true" />

      <button
        class="pill__icon"
        :class="{ 'is-active': showcase }"
        type="button"
        :aria-label="showcase ? '退出赏图模式' : '进入赏图模式'"
        :title="showcase ? '退出赏图模式 (H)' : '进入赏图模式 (H)'"
        :aria-pressed="showcase"
        @click="emit('toggleShowcase')"
      >
        <svg v-if="showcase" width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="3" stroke="currentColor" stroke-width="1.8" />
          <path d="M9 4v16" stroke="currentColor" stroke-width="1.8" />
          <path d="m13 9 3 3-3 3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <svg v-else width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="5" width="18" height="14" rx="3" stroke="currentColor" stroke-width="1.8" />
          <circle cx="9" cy="10" r="1.5" fill="currentColor" />
          <path d="m6 17 5-5 3.5 3.5 2.5-2.5 3 4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
    </div>

    <!-- 移动端赏图态底部居中悬浮胶囊 -->
    <div class="pill__mobile">
      <button class="pill__text pill__text--primary" type="button" @click="emit('toggleShowcase')">
        展开书签
      </button>

      <span class="pill__sep" aria-hidden="true" />

      <button
        class="pill__text"
        type="button"
        :disabled="!canSwitchWallpaper"
        @click="emit('nextWallpaper')"
      >
        切换壁纸
      </button>
    </div>
  </aside>
</template>

<style scoped>
/* 弹出/浮层类毛玻璃胶囊：使用 --blur-panel 令牌，窄屏自动降档 */
.showcase-pill {
  position: fixed;
  right: 22px;
  bottom: 22px;
  z-index: 15;
  padding: 5px 8px;
  background: var(--glass-launcher);
  border: 1px solid var(--stroke);
  border-radius: var(--r-pill);
  backdrop-filter: blur(var(--blur-panel)) saturate(1.2);
  box-shadow: 0 12px 32px rgb(0 0 0 / 0.3);
}

.pill__desktop {
  display: flex;
  align-items: center;
  gap: 4px;
}

.pill__mobile {
  display: none;
  align-items: center;
  gap: 4px;
}

.pill__clock {
  padding: 0 6px;
  font-size: 13px;
  font-weight: 500;
  letter-spacing: 0.04em;
  color: var(--text);
  font-variant-numeric: tabular-nums;
  user-select: none;
}

.pill__sep {
  width: 1px;
  height: 14px;
  background: var(--stroke);
}

.pill__icon {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: var(--r-pill);
  color: var(--text-2);
  transition: background var(--dur) var(--ease), color var(--dur) var(--ease);
}

.pill__icon:hover:not(:disabled) {
  background: var(--glass-card-hover);
  color: var(--text);
}

.pill__icon.is-active {
  color: var(--accent);
}

.pill__icon:disabled,
.pill__text:disabled {
  cursor: default;
  opacity: 0.38;
}

.pill__text {
  height: 34px;
  padding: 0 14px;
  font-size: 13px;
  font-weight: 500;
  color: var(--text);
  border-radius: var(--r-pill);
  white-space: nowrap;
  transition: background var(--dur) var(--ease), filter var(--dur) var(--ease);
}

.pill__text:hover:not(:disabled) {
  background: var(--glass-card-hover);
}

.pill__text--primary {
  font-weight: 600;
  color: #10131a;
  background: var(--accent);
}

.pill__text--primary:hover:not(:disabled) {
  background: var(--accent);
  filter: brightness(1.08);
}

/* 移动端：展开态隐藏不遮挡书签；赏图态于视口底部居中浮出 */
@media (max-width: 640px) {
  .showcase-pill:not(.is-showcase) {
    display: none;
  }

  .showcase-pill.is-showcase {
    left: 50%;
    right: auto;
    bottom: max(18px, env(safe-area-inset-bottom));
    transform: translateX(-50%);
    padding: 5px 6px;
  }

  .pill__desktop {
    display: none;
  }

  .pill__mobile {
    display: flex;
  }
}
</style>
