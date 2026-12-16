import type { TranscribeResult } from "../shared/contract"
import { LIMITS } from "../shared/settings"

export const DEFAULT_MIN_RECORDING_MS = LIMITS.minRecordingMs

export type DictationTrigger = "hold" | "toggle"
export type DictationPhase = "idle" | "recording" | "transcribing"

export interface ModifierState {
  ctrl: boolean
  shift: boolean
  alt: boolean
  meta: boolean
}

export interface DictationError {
  code: string
  message?: string
}

export interface DictationSession {
  id: string
  state: DictationPhase
  trigger?: DictationTrigger
  targetSessionKey?: string
  startedAt?: number
  maxDurationMs?: number
  triggerCode?: string
  requiredModifiers?: ModifierState
  audio?: Uint8Array
  elapsedMs: number
  error?: DictationError
  minDurationMs: number
}

export interface DictationState {
  session: DictationSession
}

export type DictationEvent =
  | {
      type: "start"
      trigger: DictationTrigger
      now: number
      id?: string
      targetSessionKey?: string
      maxDurationMs: number
      minDurationMs?: number
      code?: string
      modifiers?: ModifierState
    }
  | { type: "stop"; now: number }
  | { type: "cancel" }
  | { type: "tick"; elapsedMs: number }
  | { type: "attach-audio"; audio: Uint8Array }
  | { type: "result"; id: string; result: TranscribeResult }
  | { type: "unexpected-error"; id: string; message?: string }
  | { type: "capture-error"; code: string; message?: string }

export type DictationEffect =
  | { type: "start-capture"; sessionId: string; maxDurationMs: number }
  | { type: "stop-capture"; sessionId: string }
  | { type: "discard-short"; sessionId: string }
  | { type: "cancel-capture"; sessionId: string }
  | { type: "abort-transcription"; sessionId: string }
  | { type: "insert"; sessionId: string; targetSessionKey?: string; text: string }
  | { type: "notify"; level: "info" | "error"; code: string; message?: string; status?: number }

export interface DictationReduction {
  state: DictationState
  effects: DictationEffect[]
}

function makeId(): string {
  const cryptoObj = globalThis.crypto as Crypto | undefined
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") return cryptoObj.randomUUID()
  return `dictation-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function idleSession(previous: DictationSession, error?: DictationError): DictationSession {
  return {
    id: "",
    state: "idle",
    elapsedMs: 0,
    minDurationMs: previous.minDurationMs,
    ...(error ? { error } : {}),
  }
}

function errorObject(code: string, message?: string): DictationError {
  return message === undefined ? { code } : { code, message }
}

export function createInitialDictationState(): DictationState {
  return {
    session: {
      id: "",
      state: "idle",
      elapsedMs: 0,
      minDurationMs: DEFAULT_MIN_RECORDING_MS,
    },
  }
}

export function reduceDictation(state: DictationState, event: DictationEvent): DictationReduction {
  const session = state.session

  switch (event.type) {
    case "start": {
      if (session.state !== "idle") return { state, effects: [] }
      const id = event.id ?? makeId()
      const next: DictationSession = {
        id,
        state: "recording",
        trigger: event.trigger,
        targetSessionKey: event.targetSessionKey,
        startedAt: event.now,
        maxDurationMs: event.maxDurationMs,
        triggerCode: event.code,
        requiredModifiers: event.modifiers,
        elapsedMs: 0,
        minDurationMs: event.minDurationMs ?? DEFAULT_MIN_RECORDING_MS,
      }
      return {
        state: { session: next },
        effects: [{ type: "start-capture", sessionId: id, maxDurationMs: event.maxDurationMs }],
      }
    }

    case "stop": {
      if (session.state !== "recording") return { state, effects: [] }
      const duration = Math.max(0, event.now - (session.startedAt ?? event.now))
      if (duration < session.minDurationMs) {
        const id = session.id
        return {
          state: { session: idleSession(session) },
          effects: [
            { type: "discard-short", sessionId: id },
            { type: "notify", level: "info", code: "tooShort" },
          ],
        }
      }
      const next: DictationSession = {
        ...session,
        state: "transcribing",
        elapsedMs: duration,
      }
      return {
        state: { session: next },
        effects: [{ type: "stop-capture", sessionId: session.id }],
      }
    }

    case "cancel": {
      if (session.state === "recording") {
        return {
          state: { session: idleSession(session) },
          effects: [{ type: "cancel-capture", sessionId: session.id }],
        }
      }
      if (session.state === "transcribing") {
        return {
          state: { session: idleSession(session) },
          effects: [{ type: "abort-transcription", sessionId: session.id }],
        }
      }
      return { state, effects: [] }
    }

    case "tick": {
      if (session.state !== "recording") return { state, effects: [] }
      const elapsedMs = Math.max(0, event.elapsedMs)
      if (elapsedMs === session.elapsedMs) return { state, effects: [] }
      return { state: { session: { ...session, elapsedMs } }, effects: [] }
    }

    case "attach-audio": {
      if (session.state !== "transcribing") return { state, effects: [] }
      return { state: { session: { ...session, audio: event.audio } }, effects: [] }
    }

    case "result": {
      if (session.state !== "transcribing" || event.id !== session.id) return { state, effects: [] }
      const result = event.result
      if (result.ok) {
        const text = result.text.trim()
        if (!text) {
          return {
            state: { session: idleSession(session) },
            effects: [{ type: "notify", level: "info", code: "noSpeech" }],
          }
        }
        return {
          state: { session: idleSession(session) },
          effects: [
            {
              type: "insert",
              sessionId: session.id,
              targetSessionKey: session.targetSessionKey,
              text,
            },
          ],
        }
      }
      if (result.code === "aborted") {
        return { state: { session: idleSession(session) }, effects: [] }
      }
      const error = errorObject(result.code, result.message)
      return {
        state: { session: idleSession(session, error) },
        effects: [
          {
            type: "notify",
            level: "error",
            code: result.code,
            message: result.message,
            ...(result.status !== undefined ? { status: result.status } : {}),
          },
        ],
      }
    }

    case "unexpected-error": {
      if (session.state !== "transcribing" || event.id !== session.id) return { state, effects: [] }
      const error = errorObject("unknown", event.message)
      return {
        state: { session: idleSession(session, error) },
        effects: [
          {
            type: "notify",
            level: "error",
            code: "unknown",
            ...(event.message !== undefined ? { message: event.message } : {}),
          },
        ],
      }
    }

    case "capture-error": {
      if (session.state !== "recording") return { state, effects: [] }
      const error = errorObject(event.code, event.message)
      return {
        state: { session: idleSession(session, error) },
        effects: [
          {
            type: "notify",
            level: "error",
            code: event.code,
            ...(event.message !== undefined ? { message: event.message } : {}),
          },
        ],
      }
    }

    default:
      return { state, effects: [] }
  }
}
