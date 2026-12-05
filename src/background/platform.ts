export const isFirefox = (): boolean => chrome.runtime.getURL('').startsWith('moz-extension:')

export const UI_PAGE = 'src/pages/popup.html'
