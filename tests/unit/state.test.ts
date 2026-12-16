import { describe, expect, it } from "vitest"
import {
  createInitialDictationState,
  reduceDictation,
  type DictationEvent,
  type DictationState,
} from "../../src/gui/state"

function start(overrides: Partial<Extract<DictationEvent, { type: "start" }>> = {}): DictationEvent {
  return {
    type: "start",
    trigger: "hold",
    now: 1000,
    id: "s1",
    targetSessionKey: "server\nsession",
    maxDurationMs: 300_000,
    minDurationMs: 300,
    code: "Space",
    modifiers: { ctrl: true, shift: true, alt: false, meta: false },
    ...overrides,
  }
}

function recording(overrides: Partial<Extract<DictationEvent, { type: "start" }>> = {}) {
  const out = reduceDictation(createInitialDictationState(), start(overrides))
  expect(out.state.session.state).toBe("recording")
  return out
}

function transcribing() {
  const { state } = recording()
  const out = reduceDictation(state, { type: "stop", now: 2500 })
  expect(out.state.session.state).toBe("transcribing")
  return out
}

describe("initial state", () => {
  it("is idle with no target", () => {
    const state = createInitialDictationState()
    expect(state.session.state).toBe("idle")
    expect(state.session.id).toBe("")
    expect(state.session.elapsedMs).toBe(0)
    expect(state.session.trigger).toBeUndefined()
    expect(state.session.audio).toBeUndefined()
  })
})

describe("start transitions", () => {
  it("starts a hold session with trigger metadata and emits start-capture", () => {
    const out = reduceDictation(createInitialDictationState(), start())
    expect(out.effects).toEqual([{ type: "start-capture", sessionId: "s1", maxDurationMs: 300_000 }])
    expect(out.state.session).toMatchObject({
      id: "s1",
      state: "recording",
      trigger: "hold",
      targetSessionKey: "server\nsession",
      startedAt: 1000,
      maxDurationMs: 300_000,
      triggerCode: "Space",
      requiredModifiers: { ctrl: true, shift: true, alt: false, meta: false },
      elapsedMs: 0,
    })
    expect(out.state.session.audio).toBeUndefined()
    expect(out.state.session.error).toBeUndefined()
  })

  it("starts a toggle session without key metadata", () => {
    const out = reduceDictation(
      createInitialDictationState(),
      start({ trigger: "toggle", id: "s2", code: undefined, modifiers: undefined }),
    )
    expect(out.state.session.trigger).toBe("toggle")
    expect(out.state.session.triggerCode).toBeUndefined()
    expect(out.state.session.requiredModifiers).toBeUndefined()
    expect(out.effects).toHaveLength(1)
  })

  it("generates an id when none is supplied", () => {
    const out = reduceDictation(createInitialDictationState(), start({ id: undefined }))
    expect(out.state.session.id.length).toBeGreaterThan(0)
  })

  it("clears a previous error on a new session", () => {
    const withError: DictationState = {
      session: { ...createInitialDictationState().session, error: { code: "timeout", message: "late" } },
    }
    const out = reduceDictation(withError, start())
    expect(out.state.session.error).toBeUndefined()
  })

  it("ignores start while recording or transcribing", () => {
    const rec = recording()
    const again = reduceDictation(rec.state, start({ id: "other", now: 1500 }))
    expect(again.effects).toEqual([])
    expect(again.state).toBe(rec.state)

    const trans = transcribing()
    const busy = reduceDictation(trans.state, start({ id: "other", now: 3000 }))
    expect(busy.effects).toEqual([])
    expect(busy.state).toBe(trans.state)
  })
})

describe("stop transitions", () => {
  it("moves to transcribing and emits stop-capture when the clip is long enough", () => {
    const { state } = recording()
    const out = reduceDictation(state, { type: "stop", now: 1300 })
    expect(out.state.session.state).toBe("transcribing")
    expect(out.state.session.id).toBe("s1")
    expect(out.effects).toEqual([{ type: "stop-capture", sessionId: "s1" }])
  })

  it("accepts exactly the minimum duration", () => {
    const { state } = recording()
    const out = reduceDictation(state, { type: "stop", now: 1300 })
    expect(out.state.session.state).toBe("transcribing")
  })

  it("discards clips shorter than the minimum with feedback and no transcription", () => {
    const { state } = recording()
    const out = reduceDictation(state, { type: "stop", now: 1299 })
    expect(out.state.session.state).toBe("idle")
    expect(out.state.session.id).toBe("")
    expect(out.state.session.audio).toBeUndefined()
    expect(out.effects).toEqual([
      { type: "discard-short", sessionId: "s1" },
      { type: "notify", level: "info", code: "tooShort" },
    ])
  })

  it("uses the default 300 ms minimum when not provided", () => {
    const { state } = recording({ minDurationMs: undefined })
    const short = reduceDictation(state, { type: "stop", now: 1299 })
    expect(short.state.session.state).toBe("idle")
    const ok = reduceDictation(recording({ minDurationMs: undefined }).state, { type: "stop", now: 1300 })
    expect(ok.state.session.state).toBe("transcribing")
  })

  it("handles max-duration auto-stop through the same stop event", () => {
    const { state } = recording({ maxDurationMs: 5000 })
    const out = reduceDictation(state, { type: "stop", now: 6000 })
    expect(out.state.session.state).toBe("transcribing")
    expect(out.effects).toContainEqual({ type: "stop-capture", sessionId: "s1" })
  })

  it("ignores stop while idle or transcribing", () => {
    const idle = createInitialDictationState()
    expect(reduceDictation(idle, { type: "stop", now: 10 }).effects).toEqual([])
    expect(reduceDictation(idle, { type: "stop", now: 10 }).state).toBe(idle)

    const trans = transcribing()
    const out = reduceDictation(trans.state, { type: "stop", now: 3000 })
    expect(out.effects).toEqual([])
    expect(out.state).toBe(trans.state)
  })
})

describe("cancel transitions", () => {
  it("cancels recording and emits cancel-capture", () => {
    const { state } = recording()
    const out = reduceDictation(state, { type: "cancel" })
    expect(out.state.session.state).toBe("idle")
    expect(out.state.session.id).toBe("")
    expect(out.state.session.audio).toBeUndefined()
    expect(out.effects).toEqual([{ type: "cancel-capture", sessionId: "s1" }])
  })

  it("cancels transcribing and emits abort-transcription", () => {
    const { state } = transcribing()
    const out = reduceDictation(state, { type: "cancel" })
    expect(out.state.session.state).toBe("idle")
    expect(out.state.session.id).toBe("")
    expect(out.effects).toEqual([{ type: "abort-transcription", sessionId: "s1" }])
  })

  it("ignores cancel while idle", () => {
    const idle = createInitialDictationState()
    const out = reduceDictation(idle, { type: "cancel" })
    expect(out.effects).toEqual([])
    expect(out.state).toBe(idle)
  })
})

describe("tick and audio", () => {
  it("updates elapsedMs only while recording", () => {
    const { state } = recording()
    const ticked = reduceDictation(state, { type: "tick", elapsedMs: 1250 })
    expect(ticked.state.session.elapsedMs).toBe(1250)
    expect(ticked.effects).toEqual([])

    const idle = createInitialDictationState()
    expect(reduceDictation(idle, { type: "tick", elapsedMs: 999 }).state.session.elapsedMs).toBe(0)

    const trans = transcribing()
    expect(reduceDictation(trans.state, { type: "tick", elapsedMs: 999 }).state.session.elapsedMs).toBe(1500)
  })

  it("ignores negative tick values", () => {
    const { state } = recording()
    expect(reduceDictation(state, { type: "tick", elapsedMs: -5 }).state.session.elapsedMs).toBe(0)
  })

  it("attaches transient audio while transcribing and clears it when the session ends", () => {
    const { state } = transcribing()
    const audio = new Uint8Array([1, 2, 3])
    const attached = reduceDictation(state, { type: "attach-audio", audio })
    expect(attached.state.session.audio).toBe(audio)
    expect(attached.effects).toEqual([])

    const done = reduceDictation(attached.state, {
      type: "result",
      id: "s1",
      result: { ok: true, text: "hello" },
    })
    expect(done.state.session.audio).toBeUndefined()

    const cancelled = reduceDictation(attached.state, { type: "cancel" })
    expect(cancelled.state.session.audio).toBeUndefined()
  })

  it("ignores attach-audio while idle or recording", () => {
    const idle = createInitialDictationState()
    expect(reduceDictation(idle, { type: "attach-audio", audio: new Uint8Array([1]) }).state).toBe(idle)
    const rec = recording()
    expect(reduceDictation(rec.state, { type: "attach-audio", audio: new Uint8Array([1]) }).state).toBe(rec.state)
  })
})

describe("result handling", () => {
  it("inserts a non-empty transcript and returns to idle", () => {
    const { state } = transcribing()
    const out = reduceDictation(state, {
      type: "result",
      id: "s1",
      result: { ok: true, text: "  hello world  " },
    })
    expect(out.state.session.state).toBe("idle")
    expect(out.state.session.id).toBe("")
    expect(out.state.session.error).toBeUndefined()
    expect(out.effects).toEqual([
      {
        type: "insert",
        sessionId: "s1",
        targetSessionKey: "server\nsession",
        text: "hello world",
      },
    ])
  })

  it("reports no-speech for an empty or whitespace transcript and inserts nothing", () => {
    for (const text of ["", "   \n\t "]) {
      const { state } = transcribing()
      const out = reduceDictation(state, { type: "result", id: "s1", result: { ok: true, text } })
      expect(out.state.session.state).toBe("idle")
      expect(out.effects).toEqual([{ type: "notify", level: "info", code: "noSpeech" }])
    }
  })

  it("surfaces transcription failures as an error effect and stores the error", () => {
    const { state } = transcribing()
    const out = reduceDictation(state, {
      type: "result",
      id: "s1",
      result: { ok: false, code: "timeout", message: "late", status: 504 },
    })
    expect(out.state.session.state).toBe("idle")
    expect(out.state.session.error).toEqual({ code: "timeout", message: "late" })
    expect(out.effects).toEqual([
      { type: "notify", level: "error", code: "timeout", message: "late", status: 504 },
    ])
  })

  it("drops results for a stale session id", () => {
    const { state } = transcribing()
    const stale = reduceDictation(state, {
      type: "result",
      id: "older-session",
      result: { ok: true, text: "nope" },
    })
    expect(stale.state).toBe(state)
    expect(stale.effects).toEqual([])
  })

  it("ignores results while idle", () => {
    const idle = createInitialDictationState()
    const out = reduceDictation(idle, { type: "result", id: "s1", result: { ok: true, text: "nope" } })
    expect(out.state).toBe(idle)
    expect(out.effects).toEqual([])
  })

  it("treats an aborted error result as silent", () => {
    const { state } = transcribing()
    const out = reduceDictation(state, {
      type: "result",
      id: "s1",
      result: { ok: false, code: "aborted", message: "cancelled" },
    })
    expect(out.state.session.state).toBe("idle")
    expect(out.effects).toEqual([])
  })
})

describe("capture errors", () => {
  it("returns to idle from recording with an error notification", () => {
    const { state } = recording()
    const out = reduceDictation(state, { type: "capture-error", code: "mic_denied", message: "denied" })
    expect(out.state.session.state).toBe("idle")
    expect(out.state.session.error).toEqual({ code: "mic_denied", message: "denied" })
    expect(out.effects).toEqual([
      { type: "notify", level: "error", code: "mic_denied", message: "denied" },
    ])
  })

  it("is ignored when not recording", () => {
    const idle = createInitialDictationState()
    expect(reduceDictation(idle, { type: "capture-error", code: "mic_denied" }).effects).toEqual([])
  })
})
