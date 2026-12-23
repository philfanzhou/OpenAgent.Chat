import { browserStorage } from '../shared/sessionStorageKeys'
import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'

/**
 * Panel layout controller — makes the sidebar and context panel
 * hideable (collapse) and draggable (resize), with persistence.
 *
 * Widths are written to CSS variables on :root so the layout cascades;
 * the collapsed state is exposed as refs for the host to bind classes.
 */
const STORAGE_KEY = 'openagent.ui.panelLayout.v3'

interface PanelLayoutState {
  sidebarWidth: number
  sidebarCollapsed: boolean
  contextWidth: number
  contextCollapsed: boolean
}

const DEFAULTS: PanelLayoutState = {
  sidebarWidth: 300,
  sidebarCollapsed: false,
  contextWidth: 300,
  contextCollapsed: false,
}

const MIN_SIDEBAR = 240
const MAX_SIDEBAR = 380
const MIN_CONTEXT = 200
const MAX_CONTEXT = 360

function loadState(): PanelLayoutState {
  try {
    const raw = browserStorage.getItem(STORAGE_KEY)
    if (raw) {
      const state = { ...DEFAULTS, ...JSON.parse(raw) }
      if (state.sidebarWidth === 240 || state.sidebarWidth === 280) state.sidebarWidth = DEFAULTS.sidebarWidth
      if (state.contextWidth === 244) state.contextWidth = DEFAULTS.contextWidth
      return state
    }
  } catch {
    /* ignore malformed storage */
  }
  return { ...DEFAULTS }
}

export interface PanelLayout {
  sidebarWidth: Ref<number>
  sidebarCollapsed: Ref<boolean>
  contextWidth: Ref<number>
  contextCollapsed: Ref<boolean>
  toggleSidebar: () => void
  closeSidebarOverlay: () => void
  toggleContext: () => void
  startSidebarResize: (event: PointerEvent) => void
  startContextResize: (event: PointerEvent) => void
}

/**
 * Panel layout composable: exposes sidebar/context widths, collapse toggles,
 * and resize handlers persisted to localStorage and mirrored to :root CSS vars.
 */
export function usePanelLayout(): PanelLayout {
  const initialState = loadState()
  const sidebarWidth = ref(initialState.sidebarWidth)
  // The narrow overlay must never overwrite the saved desktop preference.
  const desktopCollapsed = ref(initialState.sidebarCollapsed)
  const media = window.matchMedia('(max-width: 640px)')
  const narrow = ref(media.matches)
  const overlayOpen = ref(false)
  const sidebarCollapsed = computed(() => narrow.value ? !overlayOpen.value : desktopCollapsed.value)

  function closeSidebarOverlay() {
    overlayOpen.value = false
  }

  function onBreakpointChange() {
    narrow.value = media.matches
    closeSidebarOverlay()
  }
  media.addEventListener('change', onBreakpointChange)

  const contextWidth = ref(initialState.contextWidth)
  const contextCollapsed = ref(initialState.contextCollapsed)

  function persist(): void {
    browserStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        sidebarWidth: sidebarWidth.value,
        sidebarCollapsed: desktopCollapsed.value,
        contextWidth: contextWidth.value,
        contextCollapsed: contextCollapsed.value,
      }),
    )
  }

  function applyVars(): void {
    const root = document.documentElement
    root.style.setProperty(
      '--workspace-sidebar',
      `${sidebarCollapsed.value ? 0 : sidebarWidth.value}px`,
    )
    root.style.setProperty(
      '--workspace-context',
      `${contextCollapsed.value ? 0 : contextWidth.value}px`,
    )
  }

  function toggleSidebar(): void {
    if (narrow.value) overlayOpen.value = !overlayOpen.value
    else desktopCollapsed.value = !desktopCollapsed.value
  }

  function toggleContext(): void {
    contextCollapsed.value = !contextCollapsed.value
  }

  function startPanelResize(
    event: PointerEvent,
    collapsed: Ref<boolean>,
    width: Ref<number>,
    minWidth: number,
    maxWidth: number,
    direction: 1 | -1,
  ): void {
    if (collapsed.value) return
    event.preventDefault()
    const startX = event.clientX
    const startWidth = width.value

    function onMove(moveEvent: PointerEvent): void {
      const delta = direction * (moveEvent.clientX - startX)
      width.value = Math.min(maxWidth, Math.max(minWidth, startWidth + delta))
    }
    function onUp(): void {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      persist()
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }

  function startSidebarResize(event: PointerEvent): void {
    startPanelResize(event, sidebarCollapsed, sidebarWidth, MIN_SIDEBAR, MAX_SIDEBAR, 1)
  }

  function startContextResize(event: PointerEvent): void {
    // Dragging the left edge leftward grows the panel.
    startPanelResize(event, contextCollapsed, contextWidth, MIN_CONTEXT, MAX_CONTEXT, -1)
  }

  watch([sidebarWidth, sidebarCollapsed, contextWidth, contextCollapsed], applyVars, {
    immediate: true,
  })
  watch([desktopCollapsed, contextCollapsed], persist)

  onScopeDispose(() => {
    media.removeEventListener('change', onBreakpointChange)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
  })

  return {
    sidebarWidth,
    sidebarCollapsed,
    contextWidth,
    contextCollapsed,
    toggleSidebar,
    closeSidebarOverlay,
    toggleContext,
    startSidebarResize,
    startContextResize,
  }
}
