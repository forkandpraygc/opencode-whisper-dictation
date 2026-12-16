import { describe, expect, it, vi } from "vitest"
import {
  attachHotkeyListeners,
  createDictateCommand,
  DEFAULT_DICTATE_BIND,
  HOTKEY_COMMAND_ID,
  commandIdFor,
  modifiersFromEvent,
  shouldStopHoldOnRelease,
  type HotkeyEventTarget,
  type HotkeyHandlers,
} from "../../src/gui/hotkey"
import type { ModifierState } from "../../src/gui/state"

function keyEvent(overrides: Record<string, unknown> = {}) {
  return {
    type: "keydown",
    key: " ",
    code: "Space",
    repeat: false,
    ctrlKey: true,
    shiftKey: true,
    altKey: false,
    metaKey: false,
    preventDefault: vi.fn(),
    stopImmediatePropagation: vi.fn(),
    ...overrides,
  }
}

function fakeTarget() {
  const listeners = new Map<string, Set<Function>>()
  const target: HotkeyEventTarget & { emit(type: string, event: any): void; count(): number } = {
    addEventListener(type, listener, _capture) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(listener)
    },
    removeEventListener(type, listener, _capture) {
      listeners.get(type)?.delete(listener)
    },
    emit(type, event) {
      for (const listener of [...(listeners.get(type) ?? [])]) listener(event)
    },
    count() {
      let total = 0
      for (const set of listeners.values()) total += set.size
      return total
    },
  }
  return target
}

function handlers(overrides: Partial<HotkeyHandlers> = {}): HotkeyHandlers {
  return {
    canStartHoldInput: () => true,
    getHoldSession: () => undefined,
    isActive: () => false,
    onHoldStart: vi.fn(),
    onHoldRelease: vi.fn(),
    onBlur: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  }
}

const mods: ModifierState = { ctrl: true, shift: true, alt: false, meta: false }

describe("modifiersFromEvent", () => {
  it("maps keyboard modifier flags", () => {
    expect(modifiersFromEvent({ ctrlKey: true, shiftKey: false, altKey: true, metaKey: false })).toEqual({
      ctrl: true,
      shift: false,
      alt: true,
      meta: false,
    })
  })
})

describe("shouldStopHoldOnRelease", () => {
  const session = { triggerCode: "Space", requiredModifiers: mods }

  it("stops when the trigger key is released", () => {
    expect(
      shouldStopHoldOnRelease(session, {
        code: "Space",
        ctrlKey: true,
        shiftKey: true,
        altKey: false,
        metaKey: false,
      }),
    ).toBe(true)
    expect(
      shouldStopHoldOnRelease(session, {
        code: "Space",
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        metaKey: false,
      }),
    ).toBe(true)
  })

  it("stops when a required modifier is released while the trigger key is still held", () => {
    expect(
      shouldStopHoldOnRelease(session, {
        code: "ControlLeft",
        ctrlKey: false,
        shiftKey: true,
        altKey: false,
        metaKey: false,
      }),
    ).toBe(true)
    expect(
      shouldStopHoldOnRelease(session, {
        code: "ShiftLeft",
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
        metaKey: false,
      }),
    ).toBe(true)
    expect(
      shouldStopHoldOnRelease(
        { triggerCode: "KeyD", requiredModifiers: { ctrl: false, shift: false, alt: false, meta: true } },
        { code: "MetaLeft", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false },
      ),
    ).toBe(true)
  })

  it("does not stop on unrelated keys while required modifiers remain held", () => {
    expect(
      shouldStopHoldOnRelease(session, {
        code: "KeyA",
        ctrlKey: true,
        shiftKey: true,
        altKey: false,
        metaKey: false,
      }),
    ).toBe(false)
    expect(
      shouldStopHoldOnRelease(session, {
        code: "AltLeft",
        ctrlKey: true,
        shiftKey: true,
        altKey: false,
        metaKey: false,
      }),
    ).toBe(false)
  })

  it("returns false when there is no hold trigger metadata", () => {
    expect(
      shouldStopHoldOnRelease({}, { code: "Space", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false }),
    ).toBe(false)
    expect(
      shouldStopHoldOnRelease(
        { triggerCode: "" },
        { code: "Space", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false },
      ),
    ).toBe(false)
  })
})

describe("attachHotkeyListeners", () => {
  it("intercepts matching keydown, suppresses the chord and starts hold-to-talk", () => {
    const target = fakeTarget()
    const h = handlers()
    const matches = vi.fn(() => true)
    const cleanup = attachHotkeyListeners(target, matches, h)
    const event = keyEvent()
    target.emit("keydown", event)
    expect(matches).toHaveBeenCalledWith(event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(event.stopImmediatePropagation).toHaveBeenCalled()
    expect(h.onHoldStart).toHaveBeenCalledWith({ code: "Space", modifiers: mods })
    cleanup()
  })

  it("suppresses the chord even when the composer cannot start a hold session", () => {
    const target = fakeTarget()
    const h = handlers({ canStartHoldInput: () => false })
    attachHotkeyListeners(target, () => true, h)
    const event = keyEvent()
    target.emit("keydown", event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(event.stopImmediatePropagation).toHaveBeenCalled()
    expect(h.onHoldStart).not.toHaveBeenCalled()
  })

  it("ignores repeated keydown events for hold start", () => {
    const target = fakeTarget()
    const h = handlers()
    attachHotkeyListeners(target, () => true, h)
    const event = keyEvent({ repeat: true })
    target.emit("keydown", event)
    expect(h.onHoldStart).not.toHaveBeenCalled()
    expect(event.preventDefault).toHaveBeenCalled()
  })

  it("does not intercept non-matching keys", () => {
    const target = fakeTarget()
    const h = handlers()
    attachHotkeyListeners(target, () => false, h)
    const event = keyEvent({ code: "KeyX" })
    target.emit("keydown", event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(event.stopImmediatePropagation).not.toHaveBeenCalled()
    expect(h.onHoldStart).not.toHaveBeenCalled()
  })

  it("releases a hold session when the trigger key or a required modifier is released", () => {
    const target = fakeTarget()
    const h = handlers({ getHoldSession: () => ({ triggerCode: "Space", requiredModifiers: mods }) })
    attachHotkeyListeners(target, () => true, h)
    target.emit("keyup", { code: "KeyA", ctrlKey: true, shiftKey: true, altKey: false, metaKey: false })
    expect(h.onHoldRelease).not.toHaveBeenCalled()
    target.emit("keyup", { code: "Space", ctrlKey: true, shiftKey: true, altKey: false, metaKey: false })
    expect(h.onHoldRelease).toHaveBeenCalledTimes(1)
    target.emit("keyup", { code: "ControlLeft", ctrlKey: false, shiftKey: true, altKey: false, metaKey: false })
    expect(h.onHoldRelease).toHaveBeenCalledTimes(2)
  })

  it("does not release when no hold session is active", () => {
    const target = fakeTarget()
    const h = handlers()
    attachHotkeyListeners(target, () => true, h)
    target.emit("keyup", { code: "Space", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false })
    expect(h.onHoldRelease).not.toHaveBeenCalled()
  })

  it("cancels with Escape only while a session is active", () => {
    const target = fakeTarget()
    let active = false
    const h = handlers({ isActive: () => active })
    attachHotkeyListeners(target, () => false, h)

    const inactive = keyEvent({ key: "Escape", code: "Escape", ctrlKey: false, shiftKey: false })
    target.emit("keydown", inactive)
    expect(inactive.preventDefault).not.toHaveBeenCalled()
    expect(h.onCancel).not.toHaveBeenCalled()

    active = true
    const activeEvent = keyEvent({ key: "Escape", code: "Escape", ctrlKey: false, shiftKey: false })
    target.emit("keydown", activeEvent)
    expect(activeEvent.preventDefault).toHaveBeenCalled()
    expect(activeEvent.stopImmediatePropagation).toHaveBeenCalled()
    expect(h.onCancel).toHaveBeenCalledTimes(1)
  })

  it("calls onBlur when the window loses focus", () => {
    const target = fakeTarget()
    const h = handlers()
    attachHotkeyListeners(target, () => true, h)
    target.emit("blur", {})
    expect(h.onBlur).toHaveBeenCalledTimes(1)
  })

  it("removes every listener on cleanup", () => {
    const target = fakeTarget()
    const cleanup = attachHotkeyListeners(target, () => true, handlers())
    expect(target.count()).toBeGreaterThan(0)
    cleanup()
    expect(target.count()).toBe(0)
    cleanup()
    expect(target.count()).toBe(0)
  })
})

describe("createDictateCommand", () => {
  it("registers the documented command shape and toggles via run", () => {
    const onCommand = vi.fn()
    const command = createDictateCommand({ t: (key) => `t:${key}` }, onCommand)
    expect(HOTKEY_COMMAND_ID).toBe("dictate")
    expect(DEFAULT_DICTATE_BIND).toBe("mod+shift+space")
    expect(commandIdFor("my-plugin")).toBe("my-plugin.dictate")
    expect(command).toMatchObject({
      id: "dictate",
      title: "t:command.dictate.title",
      description: "t:command.dictate.description",
      section: "prompt",
      bind: "mod+shift+space",
      editable: true,
    })
    command.run?.()
    expect(onCommand).toHaveBeenCalledTimes(1)
  })
})
