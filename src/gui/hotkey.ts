import type { Command } from "@opencode/plugin/gui"
import type { ModifierState } from "./state"

export const HOTKEY_COMMAND_ID = "dictate"
export const DEFAULT_DICTATE_BIND = "mod+shift+space"

export interface KeyboardModifierSource {
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
}

export interface HoldSessionInfo {
  triggerCode?: string
  requiredModifiers?: ModifierState
}

export interface HotkeyEventTarget {
  addEventListener(type: string, listener: (event: any) => void, capture?: boolean): void
  removeEventListener(type: string, listener: (event: any) => void, capture?: boolean): void
}

export interface HotkeyHandlers {
  canStartHoldInput(): boolean
  getHoldSession(): HoldSessionInfo | undefined
  isActive(): boolean
  onHoldStart(input: { code: string; modifiers: ModifierState }): void
  onHoldRelease(): void
  onBlur(): void
  onCancel(): void
}

export interface HotkeyLabelSource {
  t(key: string): string
}

export function commandIdFor(pluginId: string): string {
  return `${pluginId}.${HOTKEY_COMMAND_ID}`
}

export function modifiersFromEvent(event: KeyboardModifierSource): ModifierState {
  return {
    ctrl: event.ctrlKey,
    shift: event.shiftKey,
    alt: event.altKey,
    meta: event.metaKey,
  }
}

export function shouldStopHoldOnRelease(
  session: HoldSessionInfo,
  release: KeyboardModifierSource & { code: string },
): boolean {
  if (!session.triggerCode) return false
  if (release.code === session.triggerCode) return true
  const required = session.requiredModifiers
  if (!required) return false
  if (required.ctrl && !release.ctrlKey) return true
  if (required.shift && !release.shiftKey) return true
  if (required.alt && !release.altKey) return true
  if (required.meta && !release.metaKey) return true
  return false
}

export function createDictateCommand(ctx: HotkeyLabelSource, onCommand: () => void): Command {
  return {
    id: HOTKEY_COMMAND_ID,
    title: ctx.t("command.dictate.title"),
    description: ctx.t("command.dictate.description"),
    section: "prompt",
    bind: DEFAULT_DICTATE_BIND,
    editable: true,
    run: () => {
      onCommand()
    },
  }
}

export function attachHotkeyListeners(
  target: HotkeyEventTarget,
  matches: (event: KeyboardEvent) => boolean,
  handlers: HotkeyHandlers,
): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (handlers.isActive() && event.key === "Escape") {
      event.preventDefault()
      event.stopImmediatePropagation()
      handlers.onCancel()
      return
    }
    if (!matches(event)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.repeat) return
    if (!handlers.canStartHoldInput()) return
    handlers.onHoldStart({ code: event.code, modifiers: modifiersFromEvent(event) })
  }

  const onKeyUp = (event: KeyboardEvent) => {
    const session = handlers.getHoldSession()
    if (!session) return
    if (shouldStopHoldOnRelease(session, event)) {
      handlers.onHoldRelease()
    }
  }

  const onBlur = () => {
    handlers.onBlur()
  }

  target.addEventListener("keydown", onKeyDown, true)
  target.addEventListener("keyup", onKeyUp, true)
  target.addEventListener("blur", onBlur)

  let cleaned = false
  return () => {
    if (cleaned) return
    cleaned = true
    target.removeEventListener("keydown", onKeyDown, true)
    target.removeEventListener("keyup", onKeyUp, true)
    target.removeEventListener("blur", onBlur)
  }
}
