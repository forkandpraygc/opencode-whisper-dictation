import { Command, ComposerPill, Style, type Plugin } from "@opencode/plugin/gui"
import { createSignal } from "solid-js"
import { uint8ToBase64 } from "../shared/audio/wav"
import { VoiceBridge, type TranscribeResult } from "../shared/contract"
import { ERROR_MESSAGE_KEYS, type TranscriptionErrorCode } from "../shared/errors"
import { LIMITS, validateSettings } from "../shared/settings"
import type { definition } from "./definition"
import {
  attachHotkeyListeners,
  commandIdFor,
  createDictateCommand,
  type HotkeyEventTarget,
  type HotkeyHandlers,
} from "./hotkey"
import micSvg from "./icons/mic.svg?raw"
import micRecordingSvg from "./icons/mic-recording.svg?raw"
import micTranscribingSvg from "./icons/mic-transcribing.svg?raw"
import { buildPillView, type PillLabels } from "./pill"
import {
  installPillPlacement,
  PILL_PLACEMENT_CSS,
  type ActionButtonView,
  type PillPlacementHandle,
} from "./pill-placement"
import { RecorderError, startRecording, type ActiveRecording } from "./recorder"
import { registerSettingsPage } from "./settings-page"
import {
  createInitialDictationState,
  reduceDictation,
  type DictationEffect,
  type DictationEvent,
  type DictationState,
  type ModifierState,
} from "./state"

const MIC_ERROR_KEYS: Record<string, { title: string; description: string }> = {
  mic_denied: { title: "toast.micDenied", description: "toast.micDenied.description" },
  no_mic: { title: "toast.noMic", description: "toast.noMic.description" },
  capture_failed: { title: "toast.captureFailed", description: "toast.captureFailed.description" },
  unsupported: { title: "toast.captureFailed", description: "toast.desktopOnly.description" },
}

export const setup: Plugin.Setup<typeof definition> = (ctx) => {
  const client = ctx.main(VoiceBridge)
  const [dictation, setDictation] = createSignal<DictationState>(createInitialDictationState())

  let recorder: ActiveRecording | undefined
  let ticker: ReturnType<typeof setInterval> | undefined
  let autoStopTimer: ReturnType<typeof setTimeout> | undefined
  let abortController: AbortController | undefined
  let pillPlacement: PillPlacementHandle | undefined

  const isDesktop = () => ctx.app.platform === "desktop"

  function clearTicker() {
    if (ticker !== undefined) {
      clearInterval(ticker)
      ticker = undefined
    }
  }

  function clearAutoStop() {
    if (autoStopTimer !== undefined) {
      clearTimeout(autoStopTimer)
      autoStopTimer = undefined
    }
  }

  function cancelRecorder() {
    clearTicker()
    clearAutoStop()
    const active = recorder
    recorder = undefined
    if (active) active.cancel()
  }

  function abortActiveTranscription() {
    const controller = abortController
    abortController = undefined
    if (controller) controller.abort()
  }

  function showErrorToast(code: string, status?: number) {
    if (!(code in ERROR_MESSAGE_KEYS)) {
      ctx.toast.show({
        title: ctx.t("toast.errorTitle"),
        description: ctx.t("error.unknown.description"),
        variant: "error",
      })
      return
    }
    const key = ERROR_MESSAGE_KEYS[code as TranscriptionErrorCode]
    let description = ctx.t(`${key}.description`)
    if (status !== undefined) description = `${description} (HTTP ${status})`
    ctx.toast.show({
      title: ctx.t(key),
      description,
      variant: "error",
    })
  }

  function showMicError(code: string) {
    const keys = MIC_ERROR_KEYS[code]
    if (!keys) {
      showErrorToast("unknown")
      return
    }
    ctx.toast.show({
      title: ctx.t(keys.title),
      description: ctx.t(keys.description),
      variant: "error",
    })
  }

  function runNotify(effect: Extract<DictationEffect, { type: "notify" }>) {
    switch (effect.code) {
      case "tooShort":
        ctx.toast.show({
          title: ctx.t("toast.tooShort"),
          description: ctx.t("toast.tooShort.description"),
        })
        return
      case "noSpeech":
        ctx.toast.show({
          title: ctx.t("toast.noSpeech"),
          description: ctx.t("toast.noSpeech.description"),
        })
        return
      case "unknown":
        showErrorToast("unknown")
        return
      default:
        if (effect.code in MIC_ERROR_KEYS) {
          showMicError(effect.code)
        } else {
          showErrorToast(effect.code, effect.status)
        }
    }
  }

  function insertTranscript(effect: Extract<DictationEffect, { type: "insert" }>) {
    const routed = ctx.sessions.current()
    const screen = ctx.screen.current()
    const composer = screen?.composer
    if (composer && routed && effect.targetSessionKey && routed.key === effect.targetSessionKey) {
      composer.insert(effect.text)
      composer.focus()
      return
    }
    ctx.toast.show({
      title: ctx.t("toast.transcriptTitle"),
      description: `${ctx.t("toast.transcriptDescription")}\n${effect.text}`,
      actions: [
        {
          label: ctx.t("toast.copy"),
          run: () => {
            void ctx.system
              .copy(effect.text)
              .then(() => {
                ctx.toast.show({ title: ctx.t("toast.copied"), variant: "success" })
              })
              .catch(() => {})
          },
        },
      ],
    })
  }

  async function startCapture(effect: Extract<DictationEffect, { type: "start-capture" }>) {
    let active: ActiveRecording
    try {
      active = await startRecording()
    } catch (error) {
      const code = error instanceof RecorderError ? error.code : "capture_failed"
      if (code === "cancelled") return
      dispatch({
        type: "capture-error",
        code,
        message: error instanceof Error ? error.message : undefined,
      })
      return
    }

    const session = dictation().session
    if (session.state !== "recording" || session.id !== effect.sessionId) {
      active.cancel()
      return
    }

    recorder = active
    clearTicker()
    clearAutoStop()
    ticker = setInterval(() => {
      const current = dictation().session
      if (current.state === "recording" && current.id === effect.sessionId) {
        dispatch({ type: "tick", elapsedMs: active.elapsedMs() })
      }
    }, 250)
    autoStopTimer = setTimeout(() => {
      const current = dictation().session
      if (current.state === "recording" && current.id === effect.sessionId) {
        dispatch({ type: "stop", now: Date.now() })
      }
    }, effect.maxDurationMs)
  }

  async function transcribeAudio(wav: Uint8Array, sessionId: string) {
    const controller = new AbortController()
    abortController = controller
    try {
      const result: TranscribeResult = await client.transcribe(
        { audioBase64: uint8ToBase64(wav), mime: "audio/wav" },
        { signal: controller.signal },
      )
      if (abortController === controller) abortController = undefined
      dispatch({ type: "result", id: sessionId, result })
    } catch (error) {
      if (abortController === controller) abortController = undefined
      if (controller.signal.aborted) return
      dispatch({
        type: "unexpected-error",
        id: sessionId,
        message: error instanceof Error ? error.message : undefined,
      })
    }
  }

  async function stopCapture(effect: Extract<DictationEffect, { type: "stop-capture" }>) {
    clearTicker()
    clearAutoStop()
    const active = recorder
    recorder = undefined
    if (!active) {
      dispatch({
        type: "result",
        id: effect.sessionId,
        result: { ok: false, code: "invalid_input", message: "Recording could not be processed." },
      })
      return
    }

    let wav: Uint8Array
    try {
      wav = await active.stop()
    } catch (error) {
      if (error instanceof RecorderError && error.code === "cancelled") return
      dispatch({
        type: "result",
        id: effect.sessionId,
        result: {
          ok: false,
          code: "invalid_input",
          message: error instanceof Error ? error.message : "Recording could not be processed.",
        },
      })
      return
    }

    const session = dictation().session
    if (session.state !== "transcribing" || session.id !== effect.sessionId) return
    dispatch({ type: "attach-audio", audio: wav })
    await transcribeAudio(wav, effect.sessionId)
  }

  function runEffect(effect: DictationEffect) {
    switch (effect.type) {
      case "start-capture":
        void startCapture(effect)
        return
      case "stop-capture":
        void stopCapture(effect)
        return
      case "discard-short":
      case "cancel-capture":
        cancelRecorder()
        return
      case "abort-transcription":
        abortActiveTranscription()
        return
      case "insert":
        insertTranscript(effect)
        return
      case "notify":
        runNotify(effect)
        return
    }
  }

  function dispatch(event: DictationEvent) {
    const reduced = reduceDictation(dictation(), event)
    setDictation(reduced.state)
    pillPlacement?.sync()
    for (const effect of reduced.effects) runEffect(effect)
  }

  function showNotConfigured() {
    ctx.toast.show({
      title: ctx.t("toast.notConfigured"),
      description: ctx.t("toast.notConfigured.description"),
      variant: "error",
    })
  }

  function startDictation(trigger: "hold" | "toggle", meta?: { code: string; modifiers: ModifierState }) {
    if (!isDesktop()) {
      ctx.toast.show({
        title: ctx.t("toast.desktopOnly"),
        description: ctx.t("toast.desktopOnly.description"),
        variant: "error",
      })
      return
    }
    if (dictation().session.state !== "idle") return
    const snapshot = client.state()
    const validation = validateSettings(snapshot)
    if (!validation.ok || !validation.settings.serverUrl) {
      showNotConfigured()
      return
    }
    const routed = ctx.sessions.current()
    const screen = ctx.screen.current()
    if (!routed || !screen) return
    if (trigger === "hold" && !screen.composer.focused()) return
    dispatch({
      type: "start",
      trigger,
      now: Date.now(),
      targetSessionKey: routed.key,
      maxDurationMs: validation.settings.maxDurationMs,
      minDurationMs: LIMITS.minRecordingMs,
      code: meta?.code,
      modifiers: meta?.modifiers,
    })
  }

  function stopRecording() {
    if (dictation().session.state === "recording") {
      dispatch({ type: "stop", now: Date.now() })
    }
  }

  function onCommand() {
    const phase = dictation().session.state
    if (phase === "idle") {
      startDictation("toggle")
    } else if (phase === "recording") {
      stopRecording()
    } else {
      dispatch({ type: "cancel" })
    }
  }

  const hotkeyHandlers: HotkeyHandlers = {
    canStartHoldInput: () =>
      isDesktop() && dictation().session.state === "idle" && !!ctx.screen.current()?.composer.focused(),
    getHoldSession: () => {
      const session = dictation().session
      return session.state === "recording" && session.trigger === "hold"
        ? { triggerCode: session.triggerCode, requiredModifiers: session.requiredModifiers }
        : undefined
    },
    isActive: () => dictation().session.state !== "idle",
    onHoldStart: ({ code, modifiers }) => startDictation("hold", { code, modifiers }),
    onHoldRelease: () => stopRecording(),
    onBlur: () => stopRecording(),
    onCancel: () => dispatch({ type: "cancel" }),
  }

  function pillLabels(): PillLabels {
    return {
      idle: ctx.t("pill.idle"),
      recording: (time) => ctx.t("pill.recording", { time }),
      transcribing: ctx.t("pill.transcribing"),
      titleIdle: ctx.t("pill.title.idle"),
      titleRecording: ctx.t("pill.title.recording"),
      titleTranscribing: ctx.t("pill.title.transcribing"),
    }
  }

  const withdrawCommand = ctx.add(Command, () => createDictateCommand(ctx, onCommand))
  const withdrawPill = ctx.add(ComposerPill, {
    id: "mic",
    order: 0,
    show: () => {
      const session = dictation().session
      return buildPillView({
        state: session.state,
        elapsedMs: session.elapsedMs,
        error: session.error,
        labels: pillLabels(),
        icons: {
          mic: ctx.icons.mic,
          micRecording: ctx.icons.micRecording,
          micTranscribing: ctx.icons.micTranscribing,
        },
        actions: {
          start: () => startDictation("toggle"),
          stop: stopRecording,
          cancel: () => dispatch({ type: "cancel" }),
        },
      })
    },
  })
  const withdrawSettings = registerSettingsPage(ctx)
  const withdrawStyle = ctx.add(Style, PILL_PLACEMENT_CSS)
  pillPlacement = installPillPlacement({
    getHostTitles: () => [
      ctx.t("pill.title.idle"),
      ctx.t("pill.title.recording"),
      ctx.t("pill.title.transcribing"),
    ],
    getButtonView: (): ActionButtonView => {
      const session = dictation().session
      if (session.state === "recording") {
        return {
          title: ctx.t("pill.title.recording"),
          icon: micRecordingSvg,
          tone: "danger",
          run: stopRecording,
        }
      }
      if (session.state === "transcribing") {
        return {
          title: ctx.t("pill.title.transcribing"),
          icon: micTranscribingSvg,
          run: () => dispatch({ type: "cancel" }),
        }
      }
      return {
        title: ctx.t("pill.title.idle"),
        icon: micSvg,
        ...(session.error ? { tone: "danger" as const } : {}),
        run: () => startDictation("toggle"),
      }
    },
  })
  const detachHotkey = attachHotkeyListeners(
    window as unknown as HotkeyEventTarget,
    (event) => isDesktop() && ctx.keybinds.matches(commandIdFor(ctx.id), event),
    hotkeyHandlers,
  )

  return () => {
    detachHotkey()
    pillPlacement?.dispose()
    pillPlacement = undefined
    withdrawStyle()
    withdrawCommand()
    withdrawPill()
    withdrawSettings()
    cancelRecorder()
    abortActiveTranscription()
  }
}
