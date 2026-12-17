<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import type { Wallpaper } from '@/types'

interface WallpaperLayer {
  key: string
  base: Wallpaper
  portrait: Wallpaper | null
}

const settings = useSettingsStore()

/**
 * 屏幕方向。LQIP 只渲染需要的那一层：
 * 渲染两层再用 CSS 的 display:none 隐藏是不行的——内联的 background-image
 * 会在样式计算之前就发起加载，横版占位图照样会被请求（实测过）。
 * display:none 只挡住绘制，挡不住网络请求。
 */
const orientationQuery = window.matchMedia('(orientation: portrait)')
const portraitNow = ref(orientationQuery.matches)

function syncOrientation(event: MediaQueryList | MediaQueryListEvent): void {
  portraitNow.value = event.matches
}
onMounted(() => orientationQuery.addEventListener('change', syncOrientation))

const current = computed(() => settings.currentWallpaper)

/** 默认源：有横版就用横版，否则就是选中项本身（比如没有配对的竖版上传图） */
const base = computed(() => settings.landscapeWallpaper ?? current.value)

/** 竖屏专用源：只在竖版与默认源不是同一张时才需要 */
const portrait = computed(() => {
  const candidate = settings.portraitWallpaper
  return candidate !== null && candidate.id !== base.value?.id ? candidate : null
})

/** 档位缺失（脏数据）时只留 LQIP，不发出坏请求 */
const hasTiers = computed(() => (base.value?.widths.length ?? 0) > 0)

const currentLayer = computed<WallpaperLayer | null>(() => {
  if (base.value === null || !hasTiers.value) return null
  return {
    key: `${base.value.id}:${portrait.value?.id ?? ''}`,
    base: base.value,
    portrait: portrait.value,
  }
})

/** 大图加载完之前先显示 LQIP 或上一张已加载壁纸，避免背景闪一下 */
const loaded = ref(false)
/** 上一张已加载完成的壁纸层：切换时垫在底层，待新图淡入完成后再撤掉 */
const previousLayer = ref<WallpaperLayer | null>(null)
/** 首次加载出清晰壁纸并进入交叉淡入后，不再退回 LQIP（脏数据无档位时仍回落 LQIP） */
const hasCrossFaded = ref(false)
const currentImg = ref<HTMLImageElement | null>(null)

let clearPrevTimer: number | null = null
let fadeRaf1: number | null = null
let fadeRaf2: number | null = null

function clearPendingTimers(): void {
  if (clearPrevTimer !== null) {
    window.clearTimeout(clearPrevTimer)
    clearPrevTimer = null
  }
  if (fadeRaf1 !== null) {
    window.cancelAnimationFrame(fadeRaf1)
    fadeRaf1 = null
  }
  if (fadeRaf2 !== null) {
    window.cancelAnimationFrame(fadeRaf2)
    fadeRaf2 = null
  }
}

function finalizeCrossFade(): void {
  clearPendingTimers()
  previousLayer.value = null
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function commitLoaded(expectedKey: string): void {
  if (currentLayer.value?.key !== expectedKey || loaded.value) return
  loaded.value = true

  if (previousLayer.value === null) return

  if (prefersReducedMotion()) {
    finalizeCrossFade()
    return
  }

  // transitionend 在后台标签页或极少数场景下可能不触发，加 500ms 兜底确保旧层及时卸载
  if (clearPrevTimer !== null) window.clearTimeout(clearPrevTimer)
  clearPrevTimer = window.setTimeout(finalizeCrossFade, 500)
}

function onCurrentLoad(expectedKey: string): void {
  if (currentLayer.value?.key !== expectedKey || loaded.value) return

  // 首次加载、减少动效或后台标签页：立刻显示，不拖慢首屏也不被后台暂停的 rAF 阻塞
  if (previousLayer.value === null || document.hidden || prefersReducedMotion()) {
    commitLoaded(expectedKey)
    return
  }

  // 已排期交叉淡入时忽略重复的 load / complete 补查，避免推迟过渡
  if (fadeRaf1 !== null || fadeRaf2 !== null) return

  // 强缓存命中时新图在首帧绘制前就已解码；让浏览器先提交一帧 opacity: 0 再淡入
  fadeRaf1 = window.requestAnimationFrame(() => {
    fadeRaf1 = null
    fadeRaf2 = window.requestAnimationFrame(() => {
      fadeRaf2 = null
      commitLoaded(expectedKey)
    })
  })
}

function onCurrentTransitionEnd(event: TransitionEvent): void {
  if (event.propertyName === 'opacity' && loaded.value && previousLayer.value !== null) {
    finalizeCrossFade()
  }
}

watch(currentLayer, (next, prev) => {
  if (next?.key === prev?.key) return

  clearPendingTimers()

  if (next === null) {
    previousLayer.value = null
    hasCrossFaded.value = false
    loaded.value = false
    return
  }

  // 仅当上一张已完整加载时才接管为底层；快速连切时保留最初那张清晰的旧图
  if (loaded.value && prev !== null) {
    previousLayer.value = prev
    hasCrossFaded.value = true
  }

  loaded.value = false
})

// 浏览器强缓存命中时新 <img> 可能同步完成解码，渲染后补查一次避免错过 load
watch(
  currentLayer,
  (layer) => {
    if (layer === null) return
    const img = currentImg.value
    if (img !== null && img.complete && img.naturalWidth > 0) {
      onCurrentLoad(layer.key)
    }
  },
  { flush: 'post', immediate: true },
)

onBeforeUnmount(() => {
  orientationQuery.removeEventListener('change', syncOrientation)
  clearPendingTimers()
})

function sortedWidths(wallpaper: Wallpaper): number[] {
  return [...wallpaper.widths].sort((a, b) => b - a)
}

/** 先 avif 后 webp，各档用宽度描述符交给浏览器按视口和 DPR 挑 */
function srcsetOf(wallpaper: Wallpaper, format: 'avif' | 'webp'): string {
  return sortedWidths(wallpaper)
    .map((width) => `/wallpapers/${wallpaper.id}-${width}.${format} ${width}w`)
    .join(', ')
}

/** <img> 的兜底用最小档 webp：只有不认识 <source> 的浏览器才会用到 */
function fallbackSrcOf(wallpaper: Wallpaper): string {
  if (wallpaper.widths.length === 0) return ''
  const smallest = Math.min(...wallpaper.widths)
  return `/wallpapers/${wallpaper.id}-${smallest}.webp`
}

/**
 * 占位图必须跟着主图的方向走。
 * 之前只有一层、固定用 base（横版）的 LQIP，竖屏下就出现「模糊底是横版、
 * 主图是竖版」的方向错配——32px 模糊看不出来，但确实是错的，
 * 而且会白白多发一个横版请求。
 */
function lqipUrl(wallpaper: Wallpaper | null): string {
  return wallpaper === null ? '' : `url(/wallpapers/${wallpaper.id}-lqip.webp)`
}

/** 竖屏且有竖版配对时用竖版的占位图，否则用默认源那层 */
const usePortraitLqip = computed(() => portraitNow.value && portrait.value !== null)

const showLqip = computed(() => !hasCrossFaded.value || currentLayer.value === null)

const lqipStyle = computed(() => {
  const target = usePortraitLqip.value ? portrait.value : base.value
  const url = lqipUrl(target)
  return url === '' ? {} : { backgroundImage: url }
})
</script>

<template>
  <div class="wallpaper">
    <div
      v-if="showLqip"
      class="wallpaper__lqip"
      :class="{ 'is-builtin': base?.builtin }"
      :data-theme="base?.pairId"
      :style="lqipStyle"
      aria-hidden="true"
    />

    <!-- 旧壁纸层：在切换期间垫底，待新层完全淡入后卸载 -->
    <picture
      v-if="previousLayer !== null"
      :key="`prev-${previousLayer.key}`"
      class="wallpaper__layer wallpaper__layer--prev"
    >
      <source
        v-if="previousLayer.portrait"
        media="(orientation: portrait)"
        type="image/avif"
        :srcset="srcsetOf(previousLayer.portrait, 'avif')"
        sizes="100vw"
      />
      <source
        v-if="previousLayer.portrait"
        media="(orientation: portrait)"
        type="image/webp"
        :srcset="srcsetOf(previousLayer.portrait, 'webp')"
        sizes="100vw"
      />
      <source type="image/avif" :srcset="srcsetOf(previousLayer.base, 'avif')" sizes="100vw" />
      <source type="image/webp" :srcset="srcsetOf(previousLayer.base, 'webp')" sizes="100vw" />
      <img
        class="wallpaper__prev-img"
        :class="{ 'is-builtin': previousLayer.base.builtin }"
        :data-theme="previousLayer.base.pairId"
        :src="fallbackSrcOf(previousLayer.base)"
        alt=""
        decoding="sync"
      />
    </picture>

    <!-- 当前壁纸层：onload 后平滑淡入 -->
    <picture
      v-if="currentLayer !== null"
      :key="`curr-${currentLayer.key}`"
      class="wallpaper__layer wallpaper__layer--curr"
    >
      <!-- 竖版源放在前面：媒体查询命中时优先于后面的默认源 -->
      <source
        v-if="currentLayer.portrait"
        media="(orientation: portrait)"
        type="image/avif"
        :srcset="srcsetOf(currentLayer.portrait, 'avif')"
        sizes="100vw"
      />
      <source
        v-if="currentLayer.portrait"
        media="(orientation: portrait)"
        type="image/webp"
        :srcset="srcsetOf(currentLayer.portrait, 'webp')"
        sizes="100vw"
      />
      <!-- 默认源必须始终存在：<img> 只有兜底 src、没有 srcset，落到它就只剩最小档 -->
      <source type="image/avif" :srcset="srcsetOf(currentLayer.base, 'avif')" sizes="100vw" />
      <source type="image/webp" :srcset="srcsetOf(currentLayer.base, 'webp')" sizes="100vw" />
      <img
        ref="currentImg"
        class="wallpaper__img"
        :class="{ 'is-loaded': loaded, 'is-builtin': currentLayer.base.builtin }"
        :data-theme="currentLayer.base.pairId"
        :src="fallbackSrcOf(currentLayer.base)"
        alt=""
        decoding="async"
        fetchpriority="high"
        @load="onCurrentLoad(currentLayer.key)"
        @transitionend="onCurrentTransitionEnd"
      />
    </picture>

    <div class="wallpaper__scrim" aria-hidden="true" />
  </div>
</template>

<style scoped>
.wallpaper {
  position: fixed;
  inset: 0;
  z-index: 0;
  background: #0b0d12;
}

.wallpaper__lqip,
.wallpaper__layer,
.wallpaper__img,
.wallpaper__prev-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.wallpaper__img,
.wallpaper__prev-img {
  object-position: var(--wallpaper-focus, center);
}

/* 32px 的低清图直接拉伸，再用 blur 抹掉像素块 */
.wallpaper__lqip {
  background-position: var(--wallpaper-focus, center);
  background-size: cover;
  filter: blur(20px);
  transform: scale(1.1);
}

/* 横版人物在右上方。窄窗保留右侧面部，超宽屏从下方裁切；上传图仍居中。 */
@media (orientation: landscape) {
  .is-builtin {
    --wallpaper-focus: 60% top;
  }

  /* 冷眼训练场的坐姿人物靠右，横向裁切从留白一侧开始。 */
  [data-theme="nav-06-attitude"] {
    --wallpaper-focus: right top;
  }
}

@media (orientation: portrait) {
  /* 窄手机屏横向裁切时，优先保留右侧抬起的手臂。 */
  [data-theme="nav-06-attitude"] {
    --wallpaper-focus: 90% 12%;
  }
}

/* 近方窗口横向裁切更多。两组新图靠右，用同一焦点对齐低清图和两层大图。 */
@media (orientation: landscape) and (max-aspect-ratio: 4 / 3) {
  [data-theme="nav-04-gym"] {
    --wallpaper-focus: 94% top;
  }

  [data-theme="nav-05-coast"] {
    --wallpaper-focus: 82% top;
  }
}

/* 近方竖屏会裁掉较多上下留白，优先保住人的发梢和腹部。 */
@media (orientation: portrait) and (min-aspect-ratio: 3 / 4) {
  [data-theme="nav-04-gym"] {
    --wallpaper-focus: center 13%;
  }

  [data-theme="nav-05-coast"] {
    --wallpaper-focus: center 28%;
  }
}

.wallpaper__img {
  opacity: 0;
  transition: opacity 420ms var(--ease);
}

.wallpaper__img.is-loaded,
.wallpaper__prev-img {
  opacity: 1;
}

@media (prefers-reduced-motion: reduce) {
  .wallpaper__img {
    transition: none;
  }
}

/* 保证任何壁纸下文字都可读 */
.wallpaper__scrim {
  position: absolute;
  inset: 0;
  background: var(--scrim);
}
</style>
