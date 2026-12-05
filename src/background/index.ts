import { checkAutoLock, installAutoLock } from '../vault/autolock'
import { restrictSessionStorage } from '../vault/session'
import { installSettings } from '../settings'
import { installRouter } from './messages'
import { installViewPorts } from './ports'
import { installTrashPurge } from './purge'

// MV3 only delivers events to listeners registered synchronously during startup.
installAutoLock()
installRouter()
installViewPorts()
installTrashPurge()
installSettings()
restrictSessionStorage().then(() => checkAutoLock()).catch(() => {})
