import type { ComposerPillView } from "@opencode/plugin/gui"
import type { DictationError, DictationPhase } from "./state"

export interface PillLabels {
  idle: string
  recording: (time: string) => string
  transcribing: string
  titleIdle: string
  titleRecording: string
  titleTranscribing: string
}

export interface PillIcons {
  mic: string
  micRecording: string
  micTranscribing: string
}

export interface PillActions {
  start(): void
  stop(): void
  cancel(): void
}

export interface PillViewInput {
  state: DictationPhase
  elapsedMs: number
  error?: DictationError
  labels: PillLabels
  icons: PillIcons
  actions: PillActions
}

export function formatElapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0:00"
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, "0")}`
}

export function buildPillView(input: PillViewInput): ComposerPillView {
  const { state, elapsedMs, error, labels, icons, actions } = input

  if (state === "recording") {
    return {
      label: labels.recording(formatElapsed(elapsedMs)),
      icon: icons.micRecording as ComposerPillView["icon"],
      tone: "danger",
      title: labels.titleRecording,
      run: actions.stop,
    }
  }

  if (state === "transcribing") {
    return {
      label: labels.transcribing,
      icon: icons.micTranscribing as ComposerPillView["icon"],
      title: labels.titleTranscribing,
      run: actions.cancel,
    }
  }

  return {
    label: labels.idle,
    icon: icons.mic as ComposerPillView["icon"],
    ...(error ? { tone: "danger" as const } : {}),
    title: labels.titleIdle,
    run: actions.start,
  }
}
