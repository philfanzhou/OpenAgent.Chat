import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'
import { usePanelLayout } from './usePanelLayout'

afterEach(() => vi.unstubAllGlobals())

it.each([false, true])('keeps the narrow sidebar independent of desktop collapsed=%s', async desktopCollapsed => {
  const media = Object.assign(new EventTarget(), { matches: true })
  const setItem = vi.fn()
  vi.stubGlobal('window', { matchMedia: () => media })
  vi.stubGlobal('document', { documentElement: { style: { setProperty: vi.fn() } }, body: { style: {} } })
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ sidebarCollapsed: desktopCollapsed }), setItem })
  const scope = effectScope()
  const layout = scope.run(usePanelLayout)!
  try {
    expect(layout.sidebarCollapsed.value).toBe(true)
    layout.toggleSidebar()
    expect(layout.sidebarCollapsed.value).toBe(false)
    await nextTick()
    expect(setItem).not.toHaveBeenCalled()
    layout.closeSidebarOverlay()
    expect(layout.sidebarCollapsed.value).toBe(true)

    layout.toggleContext()
    await nextTick()
    expect(JSON.parse(setItem.mock.calls[0][1]).sidebarCollapsed).toBe(desktopCollapsed)
    layout.toggleSidebar()
    media.matches = false
    media.dispatchEvent(new Event('change'))
    layout.closeSidebarOverlay()
    expect(layout.sidebarCollapsed.value).toBe(desktopCollapsed)
    media.matches = true
    media.dispatchEvent(new Event('change'))
    expect(layout.sidebarCollapsed.value).toBe(true)
  } finally {
    scope.stop()
  }
})
