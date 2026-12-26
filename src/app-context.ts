import { createContext, useContext } from 'react'
import type { Jump } from './search'
import type { Library, PageStyle, Settings } from './storage'

export type Ask = { title: string; body: string; yes: string; danger?: boolean }
export type App = {
  lib: Library
  settings: Settings
  put: (items: Partial<Library>) => void
  erase: (notebooks: string[], sections: string[]) => void
  setSettings: (s: Partial<Settings>) => void
  setStyle: (s: PageStyle) => void
  ask: (a: Ask) => Promise<boolean>
  say: (text: string, action?: { label: string; run: () => void }) => void
  go: (notebook?: string, section?: string) => void
  /** Closes the open lecture and waits until it is saved, so a restore can't be overwritten by it. */
  leave: () => Promise<void>
  jumpTo: (notebook: string, jump: Jump) => void
  openSearch: () => void
  openSettings: () => void
  /** Settings, with the window to choose a backup file already open */
  openBackup: () => void
  openBin: () => void
  /** Reads everything again after a restore. */
  reload: () => Promise<void>
}
export const AppContext = createContext<App>(null!)
export const useApp = () => useContext(AppContext)

export const COVERS = ['#9c4a32', '#2f4a6b', '#3f5f47', '#c08a2e', '#6d3f58', '#8a6a48', '#4d4a45', '#3b7477']
export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
export const byOrder = <T extends { order: number }>(a: T, b: T) => a.order - b.order
/** Moves one item to a new place and renumbers the rest. */
export function moved<T extends { order: number }>(list: T[], from: number, to: number): T[] {
  const next = [...list]
  next.splice(to, 0, ...next.splice(from, 1))
  return next.map((x, order) => ({ ...x, order }))
}
