import { describe, expect, it, vi } from "vitest"
import { buildPillView, formatElapsed, type PillLabels } from "../../src/gui/pill"

const labels: PillLabels = {
  idle: "Dictate",
  recording: (time) => `Stop · ${time}`,
  transcribing: "Transcribing…",
  titleIdle: "Start voice dictation",
  titleRecording: "Stop voice dictation",
  titleTranscribing: "Cancel transcription (Esc)",
}

function setup(overrides: Partial<Parameters<typeof buildPillView>[0]> = {}) {
  const actions = { start: vi.fn(), stop: vi.fn(), cancel: vi.fn() }
  const view = buildPillView({
    state: "idle",
    elapsedMs: 0,
    labels,
    icons: { mic: "plugin:mic", micRecording: "plugin:mic-recording", micTranscribing: "plugin:mic-transcribing" },
    actions,
    ...overrides,
  })
  return { view, actions }
}

describe("formatElapsed", () => {
  it("formats seconds with a zero-padded seconds field", () => {
    expect(formatElapsed(0)).toBe("0:00")
    expect(formatElapsed(999)).toBe("0:00")
    expect(formatElapsed(1000)).toBe("0:01")
    expect(formatElapsed(9000)).toBe("0:09")
    expect(formatElapsed(59_000)).toBe("0:59")
    expect(formatElapsed(60_000)).toBe("1:00")
    expect(formatElapsed(61_500)).toBe("1:01")
    expect(formatElapsed(125_000)).toBe("2:05")
    expect(formatElapsed(600_000)).toBe("10:00")
  })

  it("clamps negative or non-finite values to 0:00", () => {
    expect(formatElapsed(-500)).toBe("0:00")
    expect(formatElapsed(Number.NaN)).toBe("0:00")
    expect(formatElapsed(Number.POSITIVE_INFINITY)).toBe("0:00")
  })
})

describe("buildPillView", () => {
  it("shows the idle pill with the start action", () => {
    const { view, actions } = setup()
    expect(view.label).toBe("Dictate")
    expect(view.icon).toBe("plugin:mic")
    expect(view.tone).toBeUndefined()
    expect(view.title).toBe("Start voice dictation")
    expect(view.rows).toBeUndefined()
    view.run?.()
    expect(actions.start).toHaveBeenCalledTimes(1)
    expect(actions.stop).not.toHaveBeenCalled()
    expect(actions.cancel).not.toHaveBeenCalled()
  })

  it("shows recording state with elapsed time, animated icon, danger tone and stop action", () => {
    const { view, actions } = setup({ state: "recording", elapsedMs: 12_400 })
    expect(view.label).toBe("Stop · 0:12")
    expect(view.icon).toBe("plugin:mic-recording")
    expect(view.tone).toBe("danger")
    expect(view.title).toBe("Stop voice dictation")
    view.run?.()
    expect(actions.stop).toHaveBeenCalledTimes(1)
    expect(actions.start).not.toHaveBeenCalled()
  })

  it("shows transcribing state with the transcribing icon and cancel action", () => {
    const { view, actions } = setup({ state: "transcribing", elapsedMs: 5000 })
    expect(view.label).toBe("Transcribing…")
    expect(view.icon).toBe("plugin:mic-transcribing")
    expect(view.tone).toBeUndefined()
    expect(view.title).toBe("Cancel transcription (Esc)")
    view.run?.()
    expect(actions.cancel).toHaveBeenCalledTimes(1)
    expect(actions.start).not.toHaveBeenCalled()
    expect(actions.stop).not.toHaveBeenCalled()
  })

  it("shows the danger tone on an idle pill after an error", () => {
    const { view } = setup({ state: "idle", error: { code: "auth", message: "rejected" } })
    expect(view.tone).toBe("danger")
    expect(view.label).toBe("Dictate")
    expect(view.icon).toBe("plugin:mic")
  })

  it("always returns a view with a defined title and no menu rows", () => {
    for (const state of ["idle", "recording", "transcribing"] as const) {
      const { view } = setup({ state, elapsedMs: 3000 })
      expect(typeof view.title).toBe("string")
      expect(view.title!.length).toBeGreaterThan(0)
      expect(view.rows).toBeUndefined()
    }
  })
})
