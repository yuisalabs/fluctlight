import { createContext, useContext } from 'solid-js'
import type { ViewEvent } from '../background/protocol'
import type { ViewKind } from './router'

export type Changes = Record<ViewEvent['what'], number>
export const ViewContext = createContext<{ kind: ViewKind; changes: Changes }>()

// Screens re-fetch their data by tracking the counter for what they show.
export const useView = () => useContext(ViewContext)!
