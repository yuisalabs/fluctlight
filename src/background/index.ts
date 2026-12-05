import { checkAutoLock, installAutoLock } from '../vault/autolock'
import { restrictSessionStorage } from '../vault/session'
import { installSettings } from '../settings'
import { installChip } from './chip'
import { installClipboard } from './clipboard'
import { installMenus } from './menus'
import { installRouter } from './messages'
import { installOpenMode } from './open-mode'
import { installPendingFill } from './pending'
import { installViewPorts } from './ports'
import { installTrashPurge } from './purge'

// MV3 only delivers events to listeners registered synchronously during startup.
installAutoLock()
installRouter()
installViewPorts()
installTrashPurge()
installSettings()
installChip()
installClipboard()
installMenus()
installOpenMode()
installPendingFill()
restrictSessionStorage().then(() => checkAutoLock()).catch(() => {})
