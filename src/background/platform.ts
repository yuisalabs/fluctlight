export const isFirefox = (): boolean => chrome.runtime.getURL('').startsWith('moz-extension:')

export const UI_PAGE = 'src/pages/popup.html'

export type Sidebar = { open: () => Promise<void> }
export const sidebar = (): Sidebar | undefined =>
  ((globalThis as { browser?: { sidebarAction?: Sidebar } }).browser ?? (chrome as unknown as { sidebarAction?: Sidebar })).sidebarAction
export const hasPanel = (): boolean => !!chrome.sidePanel || !!sidebar()
