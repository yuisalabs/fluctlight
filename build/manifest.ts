export type ManifestBase = Record<string, unknown> & { permissions: string[] }
export type Target = 'chrome' | 'firefox'

// The panel has no other way to tell it apart from the toolbar popup, which loads the same page.
const PANEL = 'src/pages/popup.html?view=sidepanel'

export function manifestFor(base: ManifestBase, target: Target): object {
  if (target === 'chrome') {
    return {
      ...base,
      minimum_chrome_version: '127',
      permissions: [...base.permissions, 'offscreen', 'sidePanel'],
      background: { service_worker: 'background.js', type: 'module' },
      side_panel: { default_path: PANEL },
    }
  }
  return {
    ...base,
    background: { scripts: ['background.js'], type: 'module' },
    sidebar_action: {
      default_panel: PANEL,
      default_title: '__MSG_actionTitle__',
      default_icon: { '16': 'icons/16.png', '48': 'icons/48.png' },
    },
    browser_specific_settings: {
      gecko: {
        id: 'xthenticator@xthenticator.dev',
        strict_min_version: '153.0',
        data_collection_permissions: { required: ['none'] },
      },
    },
  }
}
